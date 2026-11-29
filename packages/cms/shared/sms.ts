/**
 * SMS : numéros, textes et comptage, sans dépendance, partagés par le serveur, le back-office et leurs tests.
 * L'envoi lui-même passe par un module qui sait le faire (Brevo) : voir `server/utils/sms.ts`.
 *
 * ── Les choix ──
 * - **Un SMS se paie à l'unité**, et un texte long en vaut plusieurs : les textes sont ramenés à l'alphabet des SMS
 *   (160 caractères par message ; un seul caractère hors de cet alphabet ferait tomber la limite à 70) et coupés
 *   au-delà de `SMS.maxSegments` messages.
 * - **Un numéro est écrit comme les gens l'écrivent** (« 06 12 34 56 78 ») : il est mis en forme internationale
 *   avec l'indicatif réglé pour le site. Un numéro qu'on ne sait pas lire n'est pas deviné : rien ne part.
 * - **Pas de SMS vers un fixe** quand on sait le reconnaître (France : seuls les 06 et 07 sont des portables).
 * - **Pas de SMS hors des pays réglés pour le site** (la France, sans réglage). Un numéro vient souvent d'un visiteur :
 *   sans cette règle, un formulaire public suffirait à faire envoyer, aux frais du site, des SMS vers des numéros
 *   surtaxés à l'autre bout du monde.
 */

export const SMS = {
  /** Caractères d'un message seul, et de chaque message d'un texte qui en demande plusieurs. */
  single: 160,
  part: 153,
  /** Messages au plus par envoi : au-delà, le texte est coupé. */
  maxSegments: 3,
  /** Destinataires au plus pour une action de workflow. */
  maxRecipients: 5,
  /** Indicatif utilisé tant qu'aucun n'est réglé : la France. */
  defaultCountry: '33',
} as const

// ───────────────────────── Numéros ─────────────────────────

/** « +33 », « 0033 », « 33 » → « 33 » ; null si ce n'est pas un indicatif. */
export function cleanCountryCode(input: unknown): string | null {
  const digits = String(input ?? '').trim().replace(/^(\+|00)/, '')
  return /^[1-9]\d{0,3}$/.test(digits) ? digits : null
}

/**
 * Un numéro tel qu'il est saisi → sa forme internationale, en chiffres seuls (« 33612345678 ») ; null s'il est
 * illisible. `country` : l'indicatif des numéros écrits sans indicatif (« 06 12 34 56 78 » → 33…).
 */
export function normalizePhone(input: unknown, country: string = SMS.defaultCountry): string | null {
  if (typeof input !== 'string') return null
  // « +33 (0)6 12 34 56 78 » : le zéro entre parenthèses ne se compose pas depuis l'étranger.
  const compact = input.trim().replace(/\(0\)/g, '').replace(/[\s().\-/  ]/g, '')
  let digits: string
  if (compact.startsWith('+')) digits = compact.slice(1)
  else if (compact.startsWith('00')) digits = compact.slice(2)
  else if (compact.startsWith('0')) digits = country + compact.slice(1)
  // Sans zéro ni indicatif : seule l'Amérique du Nord écrit ainsi ses numéros (dix chiffres).
  else if (country === '1' && /^\d{10}$/.test(compact)) digits = country + compact
  else return null
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null
}

/**
 * « 33, 32, 41 » → ['33', '32', '41'] : les pays vers lesquels le site envoie des SMS. Le premier est celui des
 * numéros écrits sans indicatif. Null si la liste est mal écrite ; la France si elle est vide.
 */
export function cleanCountryCodes(input: unknown): string[] | null {
  const items = String(input ?? '').split(/[\s,;]+/).filter(Boolean)
  if (!items.length) return [SMS.defaultCountry]
  const codes = items.map(cleanCountryCode)
  return codes.every((code): code is string => !!code) && codes.length <= 10 ? [...new Set(codes)] : null
}

/** Ce numéro (forme internationale) est-il dans un des pays desservis ? */
export const inCountries = (digits: string, countries: readonly string[]) => countries.some(code => digits.startsWith(code))

/** Ce numéro (forme internationale) peut-il recevoir un SMS ? Faux seulement quand on sait que c'est un fixe. */
export const canReceiveSms = (digits: string) => (digits.startsWith('33') ? /^33[67]\d{8}$/.test(digits) : true)

/** « 33612345678 » → « +33 6 12 34 56 78 » pour la France, « +32… » sinon : pour un journal ou un écran. */
export const formatPhone = (digits: string) => (/^33\d{9}$/.test(digits) ? `+33 ${digits[2]} ${digits.slice(3).replace(/(\d{2})(?=\d)/g, '$1 ')}` : `+${digits}`)

/**
 * Nom d'expéditeur d'un SMS : ce que le téléphone affiche à la place d'un numéro. Les opérateurs acceptent onze
 * lettres ou chiffres, sans espace ni accent, ou un numéro de quinze chiffres au plus. Null si le nom convient.
 */
export function smsSenderError(sender: string): string | null {
  if (/^\d{1,15}$/.test(sender)) return null
  if (!/^[A-Za-z0-9]{1,11}$/.test(sender)) return 'onze lettres ou chiffres au plus, sans espace, accent ni ponctuation (« CabDurand »)'
  return null
}

// ───────────────────────── Textes ─────────────────────────

/** L'alphabet des SMS (GSM 03.38). Ceux de la seconde liste comptent pour deux caractères. */
const GSM = new Set('@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà')
const GSM_DOUBLE = new Set('^{}\\[~]|€')
const REPLACED: Record<string, string> = {
  '«': '"', '»': '"', '“': '"', '”': '"', '„': '"', '’': '\'', '‘': '\'', '–': '-', '—': '-', '…': '...',
  'œ': 'oe', 'Œ': 'OE', ' ': ' ', ' ': ' ', ' ': ' ', '\t': ' ', '•': '-', '°': 'o', '²': '2', '³': '3',
}

/**
 * Un texte ramené à l'alphabet des SMS : guillemets et tirets typographiques remplacés, accents absents de cet
 * alphabet retirés (« ê » devient « e », « ç » devient « c » ; « é », « è », « à » et « ù » y sont et restent),
 * le reste (émoticônes…) supprimé. Les espaces en trop disparaissent.
 */
export function smsText(text: string): string {
  let out = ''
  // Les guillemets français s'écrivent avec une espace à l'intérieur, pas les guillemets droits qui les remplacent.
  for (const char of text.replace(/\r\n?/g, '\n').replace(/«[   ]*/g, '"').replace(/[   ]*»/g, '"')) {
    if (GSM.has(char) || GSM_DOUBLE.has(char)) { out += char; continue }
    const replaced = REPLACED[char] ?? char.normalize('NFD').replace(/[̀-ͯ]/g, '')
    for (const c of replaced) if (GSM.has(c) || GSM_DOUBLE.has(c)) out += c
  }
  return out.replace(/ +(?=\n)|(?<=\n) +/g, '').replace(/ {2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
}

/** Longueur d'un texte déjà ramené à l'alphabet des SMS, telle que l'opérateur la compte. */
export const smsLength = (text: string) => [...text].reduce((n, c) => n + (GSM_DOUBLE.has(c) ? 2 : 1), 0)

/** Nombre de messages que ce texte demande. */
export function smsSegments(text: string) {
  const length = smsLength(text)
  return length <= SMS.single ? 1 : Math.ceil(length / SMS.part)
}

/** Le texte, coupé pour tenir dans `max` messages (trois points à la fin s'il a fallu couper). */
export function fitSms(text: string, max: number = SMS.maxSegments): string {
  if (smsSegments(text) <= max) return text
  const room = (max === 1 ? SMS.single : SMS.part * max) - 3
  let out = '', length = 0
  for (const c of text) {
    length += GSM_DOUBLE.has(c) ? 2 : 1
    if (length > room) break
    out += c
  }
  return `${out.trimEnd()}...`
}

/** Ce qui part : le texte ramené à l'alphabet des SMS et coupé à la longueur permise. */
export const prepareSms = (text: string, max: number = SMS.maxSegments) => fitSms(smsText(text), max)

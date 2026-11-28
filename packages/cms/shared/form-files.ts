/**
 * Pièces jointes des formulaires du site : un champ `f.file()` dans `forms({ … })` laisse le visiteur joindre une
 * photo, un PDF, un document. Règles et textes, sans dépendance, partagés par le serveur, le back-office et leurs tests.
 *
 * ── Les choix ──
 * - **Un fichier envoyé par un inconnu n'est jamais servi au public** : il est rangé dans un dossier que l'adresse
 *   des fichiers du site refuse (`FORM_FILES.prefix`, voir `isPrivateKey`), et ne se télécharge que depuis le
 *   back-office, par une personne qui a le droit de lire les messages.
 * - **Le type est lu dans le fichier**, pas dans ce qu'annonce le navigateur : un programme renommé en `.pdf` est refusé.
 * - **Une liste fermée de types** (images, PDF, documents de bureau, texte) : ni page HTML, ni SVG, ni archive.
 * - **Rien n'est enregistré tant que tout le message n'est pas valable** : les fichiers arrivent avec le formulaire,
 *   en un seul envoi, et sont contrôlés avec lui.
 * - **Les fichiers suivent leur message** : supprimé ou arrivé au bout de sa durée de conservation, il les emporte.
 */
import { slugify } from './content'

export const FORM_FILES = {
  /** Dossier du stockage où vont les pièces jointes. Jamais servi par l'adresse publique des fichiers. */
  prefix: '_formulaires/',
  /** Taille d'un fichier, en mégaoctets : sans réglage, et au plus. */
  defaultMaxSize: 5,
  maxSize: 10,
  /** Fichiers d'un champ `multiple` : sans réglage, et au plus. */
  defaultMaxFiles: 5,
  maxFiles: 10,
  /** Poids d'un envoi entier (tous les fichiers d'un message). */
  maxRequestBytes: 30 * 1024 * 1024,
  /** Envois de fichiers tentés par visiteur (adresse IP) et par fenêtre de dix minutes, réussis ou non. */
  maxAttempts: 20,
} as const

/** Les types acceptés : leur extension, et le nom dit au visiteur. */
export const FORM_FILE_TYPES: Record<string, { ext: string; label: string }> = {
  'image/jpeg': { ext: 'jpg', label: 'JPEG' },
  'image/png': { ext: 'png', label: 'PNG' },
  'image/webp': { ext: 'webp', label: 'WebP' },
  'image/gif': { ext: 'gif', label: 'GIF' },
  'image/heic': { ext: 'heic', label: 'HEIC' },
  'image/avif': { ext: 'avif', label: 'AVIF' },
  'application/pdf': { ext: 'pdf', label: 'PDF' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { ext: 'docx', label: 'Word' },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { ext: 'xlsx', label: 'Excel' },
  'application/vnd.oasis.opendocument.text': { ext: 'odt', label: 'OpenDocument' },
  'application/vnd.oasis.opendocument.spreadsheet': { ext: 'ods', label: 'OpenDocument' },
  'application/msword': { ext: 'doc', label: 'Word' },
  'application/vnd.ms-excel': { ext: 'xls', label: 'Excel' },
  'text/plain': { ext: 'txt', label: 'texte' },
  'text/csv': { ext: 'csv', label: 'CSV' },
}

/** Sans `accept` : des photos et des PDF, ce qu'on joint à une demande de devis. */
export const FORM_FILE_DEFAULT_ACCEPT = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']

/** Une pièce jointe enregistrée avec son message. `key` : où elle est rangée dans le stockage. */
export type FormAttachment = { key: string; name: string; type: string; size: number }
/** Un fichier reçu, avant d'être rangé. `type` : celui reconnu dans le fichier, ou null s'il n'est pas de ceux qu'on connaît. */
export type UploadedFile = { name: string; size: number; type: string | null }

type FileField = { type: string; required?: boolean; multiple?: unknown; min?: unknown; max?: unknown; accept?: unknown; maxSize?: unknown; captions?: unknown }

// ───────────────────────── Types de fichier ─────────────────────────

const ascii = (bytes: Uint8Array, from: number, length: number) => String.fromCharCode(...bytes.subarray(from, from + length))
const startsWith = (bytes: Uint8Array, signature: number[]) => signature.every((byte, i) => bytes[i] === byte)
const extensionOf = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name.trim())?.[1]?.toLowerCase() ?? ''

/** Les documents de bureau sont des archives : seule l'extension dit lequel c'est. Hors de cette liste, une archive est refusée. */
const ZIPPED: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet',
}
const OLE: Record<string, string> = { doc: 'application/msword', xls: 'application/vnd.ms-excel' }

/**
 * Le type d'un fichier d'après son début (quelques kilo-octets suffisent) et, pour les formats qui se ressemblent,
 * son extension. Null : ce n'est pas un des types de `FORM_FILE_TYPES`.
 */
export function sniffFileType(head: Uint8Array, name: string): string | null {
  const ext = extensionOf(name)
  if (startsWith(head, [0xFF, 0xD8, 0xFF])) return 'image/jpeg'
  if (startsWith(head, [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])) return 'image/png'
  if (/^GIF8[79]a$/.test(ascii(head, 0, 6))) return 'image/gif'
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WEBP') return 'image/webp'
  if (ascii(head, 4, 4) === 'ftyp') {
    const brand = ascii(head, 8, 4)
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
    return ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'].includes(brand) ? 'image/heic' : null
  }
  if (ascii(head, 0, 5) === '%PDF-') return 'application/pdf'
  if (startsWith(head, [0x50, 0x4B, 0x03, 0x04])) return ZIPPED[ext] ?? null
  if (startsWith(head, [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1])) return OLE[ext] ?? null
  // Du texte : rien ne le signe. L'extension le dit, et le début du fichier ne doit contenir aucun octet de commande.
  if ((ext === 'txt' || ext === 'csv') && head.length > 0 && !head.some(byte => byte < 9 || (byte > 13 && byte < 32))) return ext === 'csv' ? 'text/csv' : 'text/plain'
  return null
}

// ───────────────────────── Règles d'un champ ─────────────────────────

/** `accept` d'un champ → la liste des types : `'image/*'` désigne toutes les images de la liste. */
function acceptedTypes(accept: unknown): string[] {
  const list = Array.isArray(accept) && accept.length ? accept.map(String) : FORM_FILE_DEFAULT_ACCEPT
  return [...new Set(list.flatMap(item => (item.endsWith('/*') ? Object.keys(FORM_FILE_TYPES).filter(type => type.startsWith(item.slice(0, -1))) : [item])))]
}

/** Ce qu'un champ fichier d'un formulaire accepte, réglages par défaut compris. */
export function fileFieldRules(field: FileField) {
  const multiple = !!field.multiple
  return {
    multiple,
    min: multiple && typeof field.min === 'number' ? field.min : 0,
    max: multiple ? (typeof field.max === 'number' ? field.max : FORM_FILES.defaultMaxFiles) : 1,
    maxBytes: (typeof field.maxSize === 'number' ? field.maxSize : FORM_FILES.defaultMaxSize) * 1024 * 1024,
    accept: acceptedTypes(field.accept),
  }
}

/** Erreurs d'écriture d'un champ fichier dans `forms({ … })` : une phrase par problème. */
export function fileFieldConfigErrors(field: FileField): string[] {
  const errors: string[] = []
  const whole = (value: unknown) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= FORM_FILES.maxFiles
  if (field.captions) errors.push('captions ne s\'applique pas à un formulaire du site')
  if (!field.multiple && (field.min !== undefined || field.max !== undefined)) errors.push('min et max demandent multiple: true')
  else if ((field.min !== undefined && !whole(field.min)) || (field.max !== undefined && !whole(field.max))) errors.push(`min et max sont des nombres entiers entre 1 et ${FORM_FILES.maxFiles}`)
  else if (field.min !== undefined && (field.min as number) > ((field.max as number | undefined) ?? FORM_FILES.defaultMaxFiles)) errors.push('min est plus grand que max')
  if (field.maxSize !== undefined && !(typeof field.maxSize === 'number' && field.maxSize > 0 && field.maxSize <= FORM_FILES.maxSize)) errors.push(`maxSize est un nombre de mégaoctets, ${FORM_FILES.maxSize} au plus`)
  if (field.accept !== undefined) {
    if (!Array.isArray(field.accept) || !field.accept.length) errors.push('accept est une liste de types de fichier')
    else {
      const unknown = acceptedTypes(field.accept).filter(type => !FORM_FILE_TYPES[type])
      if (unknown.length || field.accept.some(item => String(item).endsWith('/*') && !acceptedTypes([item]).length))
        errors.push(`accept : type non accepté dans un formulaire (${unknown.join(', ') || field.accept.join(', ')}). Types possibles : ${Object.keys(FORM_FILE_TYPES).join(', ')}, ou image/*`)
    }
  }
  return errors
}

const labelsOf = (types: string[]) => [...new Set(types.map(type => FORM_FILE_TYPES[type]?.label ?? type))].join(', ')

/** « 1,2 Mo », « 340 Ko », « 12 octets ». */
export function formatBytes(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} Ko`
  return `${bytes} octet${bytes > 1 ? 's' : ''}`
}

/** Les fichiers reçus pour un champ conviennent-ils ? Null si oui, sinon la phrase à dire au visiteur. */
export function formFilesError(field: FileField, files: UploadedFile[]): string | null {
  const rules = fileFieldRules(field)
  if (files.length > rules.max) return rules.multiple ? `${rules.max} fichiers au maximum.` : 'Un seul fichier.'
  if (files.length < rules.min) return `${rules.min} fichiers au minimum.`
  for (const file of files) {
    const name = `« ${file.name.slice(0, 80)} »`
    if (!file.size) return `${name} est vide.`
    if (file.size > rules.maxBytes) return `${name} est trop lourd (${formatBytes(file.size)}) : ${formatBytes(rules.maxBytes)} au maximum par fichier.`
    if (!file.type || !rules.accept.includes(file.type)) return `${name} : ce type de fichier n'est pas accepté. Formats possibles : ${labelsOf(rules.accept)}.`
  }
  return null
}

// ───────────────────────── Rangement ─────────────────────────

/**
 * Où ranger une pièce jointe : dans le dossier du message, sous un nom sans danger (le nom d'origine, lui, est gardé
 * à part pour être affiché). L'extension est celle du type reconnu, jamais celle que le visiteur a écrite.
 */
export function attachmentKey(submissionId: string, index: number, name: string, type: string) {
  const dot = name.lastIndexOf('.')
  const base = slugify(dot > 0 ? name.slice(0, dot) : name).slice(0, 60) || 'fichier'
  return `${FORM_FILES.prefix}${submissionId}/${index}-${base}.${FORM_FILE_TYPES[type]?.ext ?? 'bin'}`
}

/** Nom d'origine d'un fichier, gardé pour l'affichage : sans chemin ni caractère de commande, et d'une longueur raisonnable. */
export const cleanFileName = (name: string) => (name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 150) || 'fichier'

const isAttachment = (item: unknown): item is FormAttachment => !!item && typeof item === 'object'
  && typeof (item as FormAttachment).key === 'string' && (item as FormAttachment).key.startsWith(FORM_FILES.prefix)
  && typeof (item as FormAttachment).name === 'string' && typeof (item as FormAttachment).size === 'number'

/** Les pièces jointes d'une valeur enregistrée ; une liste vide pour toute autre valeur. */
export const attachmentsOf = (value: unknown): FormAttachment[] => (Array.isArray(value) ? value.filter(isAttachment) : [])

/** Toutes les pièces jointes d'un message, tous champs confondus. */
export const allAttachments = (values: unknown): FormAttachment[] =>
  (values && typeof values === 'object' ? Object.values(values as Record<string, unknown>).flatMap(attachmentsOf) : [])

/** « devis.pdf (1,2 Mo), plan.jpg (340 Ko) » : pour une liste, un export, un e-mail de notification. */
export const attachmentsText = (value: unknown) => attachmentsOf(value).map(a => `${a.name} (${formatBytes(a.size)})`).join(', ')

/** En-tête `content-disposition` d'un téléchargement : le nom d'origine, y compris ses accents. */
export const downloadDisposition = (name: string) =>
  `attachment; filename="${name.normalize('NFD').replace(/[^\x20-\x7E]/g, '').replace(/["\\]/g, '') || 'fichier'}"; filename*=UTF-8''${encodeURIComponent(name)}`

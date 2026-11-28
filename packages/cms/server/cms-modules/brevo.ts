import type { H3Event } from 'h3'
import { SMS, cleanCountryCodes, smsSenderError } from '../../shared/sms'
import type { CmsModuleDefinition, ModuleSettings } from '../utils/modules'

/** Adresse de l'API Brevo. Ne se change que pour les tests (variable NUXT_BREVO_API_URL). */
const apiUrl = (event: H3Event) => String(useRuntimeConfig(event).brevoApiUrl).replace(/\/$/, '')

async function brevoError(response: Response) {
  const detail = await response.text().then(t => (JSON.parse(t) as { message?: string }).message ?? t).catch(() => '')
  return detail ? ` : ${String(detail).slice(0, 200)}` : ''
}

const jsonHeaders = (settings: ModuleSettings) => ({ 'api-key': settings.apiKey ?? '', 'content-type': 'application/json', 'accept': 'application/json' })

/** Numéro d'une liste Brevo, tel que saisi dans les réglages de la lettre d'information. */
function listNumber(list: string) {
  const id = Number(list.replace(/^#/, ''))
  if (!Number.isInteger(id) || id < 1) throw new Error('Une liste Brevo est désignée par son numéro (Contacts → Listes, colonne « ID »).')
  return id
}

/** Nom d'expéditeur des SMS, s'il est réglé et bien écrit : c'est lui qui met les SMS en service. */
const smsSender = (settings: ModuleSettings) => {
  const sender = (settings.smsSender ?? '').trim()
  return settings.apiKey && sender && !smsSenderError(sender) ? sender : null
}

/** Envoi d'e-mails, et de SMS si leur expéditeur est réglé, par Brevo (https://www.brevo.com). */
export const brevoModule: CmsModuleDefinition = {
  id: 'brevo',
  category: 'email',
  label: 'Brevo',
  // Logo officiel de Brevo et sa couleur (tracé : Simple Icons).
  logo: { style: 'fill', color: '#0B996E', paths: ['M12 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0zM7.2 4.8h5.747c2.34 0 3.895 1.406 3.895 3.516 0 1.022-.348 1.862-1.09 2.588C17.189 11.812 18 13.22 18 14.785c0 2.86-2.64 5.016-6.164 5.016H7.199v-15zm2.085 1.952v5.537h.07c.233-.432.858-.796 2.249-1.226 2.039-.659 3.037-1.52 3.037-2.655 0-.998-.766-1.656-1.924-1.656H9.285zm4.87 5.266c-.766.385-1.67.748-2.76 1.11-1.229.387-2.11 1.386-2.11 2.407v2.315h2.365c2.387 0 4.149-1.34 4.149-3.155 0-1.067-.625-2.087-1.645-2.677z'] },
  description: 'Envoi des e-mails du site : workflows, lien de nouveau mot de passe, notifications des formulaires. Et des SMS, si leur expéditeur est réglé : rappel des rendez-vous, action d\'un workflow.',
  settings: [
    {
      key: 'apiKey', label: 'Clé d\'API', type: 'secret', required: true,
      help: 'Dans Brevo : menu du compte → « SMTP et API » → « Clés API ». Elle commence par « xkeysib- ».',
      env: { key: 'brevoApiKey', name: 'NUXT_BREVO_API_KEY' },
    },
    {
      key: 'from', label: 'Expéditeur', type: 'text', required: true, placeholder: 'Cabinet Durand <contact@cabinet-durand.fr>',
      help: 'Le nom et l\'adresse que voient les destinataires. L\'adresse doit être validée dans Brevo (« Expéditeurs, domaines et IP dédiées »).',
      env: { key: 'emailFrom', name: 'NUXT_EMAIL_FROM' },
    },
    {
      key: 'smsSender', label: 'Expéditeur des SMS', type: 'text', placeholder: 'CabDurand',
      help: 'Facultatif : tant qu\'il est vide, le site n\'envoie aucun SMS. C\'est le nom que le téléphone affiche à la place d\'un numéro : onze lettres ou chiffres au plus, sans espace ni accent. Les SMS se paient à l\'unité, en crédits achetés dans Brevo (« SMS transactionnels »).',
    },
    {
      key: 'smsCountry', label: 'Indicatifs des pays desservis par SMS', type: 'text', placeholder: SMS.defaultCountry,
      help: 'Les SMS ne partent que vers ces pays : un numéro laissé par un visiteur ne peut pas faire envoyer, à vos frais, un SMS à l\'autre bout du monde. Le premier indicatif est celui des numéros écrits sans indicatif (« 06 12 34 56 78 »). Rien de saisi : 33, la France métropolitaine. Exemple : « 33, 32, 41 » pour la France, la Belgique et la Suisse ; « 33, 262, 590, 596 » avec La Réunion et les Antilles.',
    },
  ],

  validate(values) {
    const errors: Record<string, string> = {}
    if (values.smsSender && smsSenderError(values.smsSender)) errors.smsSender = `Expéditeur des SMS : ${smsSenderError(values.smsSender)}.`
    if (values.smsCountry && !cleanCountryCodes(values.smsCountry)) errors.smsCountry = 'Indicatifs : un à quatre chiffres chacun, séparés par des virgules (« 33, 32 »), dix au plus.'
    return errors
  },

  async test(event, settings) {
    if (!parseSender(settings.from ?? '')) throw new Error('L\'expéditeur doit être une adresse e-mail, ou « Nom <adresse> ».')
    const response = await fetch(`${apiUrl(event)}/account`, {
      headers: { 'api-key': settings.apiKey ?? '', 'accept': 'application/json' },
      signal: AbortSignal.timeout(10_000),
    })
    if (response.status === 401) throw new Error('Brevo ne reconnaît pas cette clé d\'API.')
    if (!response.ok) throw new Error(`Brevo a répondu ${response.status}${await brevoError(response)}`)
    const account = await response.json().catch(() => ({})) as { companyName?: string; email?: string; plan?: { type?: string; credits?: number }[] }
    const name = account.companyName || account.email
    const connected = name ? `Connexion réussie au compte Brevo « ${name} ».` : 'Connexion à Brevo réussie.'
    const sender = smsSender(settings)
    if (!sender) return connected
    // Les SMS se paient en crédits : le compte dit ce qu'il en reste.
    const credits = account.plan?.find(p => p.type === 'sms')?.credits
    return `${connected} SMS envoyés sous le nom « ${sender} » : ${typeof credits === 'number' ? `${Math.floor(credits)} crédit${credits >= 2 ? 's' : ''} restant${credits >= 2 ? 's' : ''}` : 'aucun crédit SMS trouvé sur ce compte'}${credits ? '' : ' (ils s\'achètent dans Brevo, « SMS transactionnels »)'}.`
  },

  sms: {
    sender: smsSender,
    countries: settings => cleanCountryCodes(settings.smsCountry) ?? [SMS.defaultCountry],
    async send(event, settings, message) {
      const response = await fetch(`${apiUrl(event)}/transactionalSMS/send`, {
        method: 'POST', headers: jsonHeaders(settings), signal: AbortSignal.timeout(10_000),
        // `unicodeEnabled: false` : le texte est déjà ramené à l'alphabet des SMS (160 caractères par message, pas 70).
        body: JSON.stringify({ sender: smsSender(settings), recipient: message.to, content: message.text, type: 'transactional', unicodeEnabled: false }),
      })
      if (!response.ok) throw new Error(`Brevo a refusé le SMS (${response.status})${await brevoError(response)}`)
    },
  },

  // Listes de contacts : pour la lettre d'information. Une liste Brevo est désignée par son numéro.
  contacts: {
    async add(event, settings, list, email) {
      const response = await fetch(`${apiUrl(event)}/contacts`, {
        method: 'POST', headers: jsonHeaders(settings), signal: AbortSignal.timeout(10_000),
        // `updateEnabled` : une adresse déjà connue de Brevo est ajoutée à la liste au lieu d'être refusée.
        body: JSON.stringify({ email, listIds: [listNumber(list)], updateEnabled: true }),
      })
      if (!response.ok) throw new Error(`Brevo a refusé l'ajout à la liste (${response.status})${await brevoError(response)}`)
    },
    async remove(event, settings, list, email) {
      const response = await fetch(`${apiUrl(event)}/contacts/lists/${listNumber(list)}/contacts/remove`, {
        method: 'POST', headers: jsonHeaders(settings), signal: AbortSignal.timeout(10_000), body: JSON.stringify({ emails: [email] }),
      })
      // 400 : l'adresse n'était pas (ou plus) dans la liste. Le résultat voulu est atteint.
      if (!response.ok && response.status !== 400) throw new Error(`Brevo a refusé le retrait de la liste (${response.status})${await brevoError(response)}`)
    },
    async check(event, settings, list) {
      const response = await fetch(`${apiUrl(event)}/contacts/lists/${listNumber(list)}`, { headers: jsonHeaders(settings), signal: AbortSignal.timeout(10_000) })
      if (response.status === 404) throw new Error(`Brevo ne connaît pas la liste nº ${list} (Contacts → Listes, colonne « ID »).`)
      if (!response.ok) throw new Error(`Brevo a répondu ${response.status}${await brevoError(response)}`)
      const found = await response.json().catch(() => ({})) as { name?: string }
      return found.name || `nº ${list}`
    },
  },

  mail: {
    sender: (settings: ModuleSettings) => (settings.apiKey ? parseSender(settings.from ?? '') : null),
    async send(event, settings, message) {
      const response = await fetch(`${apiUrl(event)}/smtp/email`, {
        method: 'POST',
        headers: { 'api-key': settings.apiKey ?? '', 'content-type': 'application/json', 'accept': 'application/json' },
        body: JSON.stringify({
          sender: parseSender(settings.from ?? ''),
          to: message.to.map(email => ({ email })),
          subject: message.subject,
          htmlContent: message.html,
          ...(message.replyTo ? { replyTo: { email: message.replyTo } } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) throw new Error(`Brevo a refusé l'envoi (${response.status})${await brevoError(response)}`)
    },
  },
}

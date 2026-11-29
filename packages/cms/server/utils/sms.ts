import type { H3Event } from 'h3'
import { canReceiveSms, formatPhone, inCountries, normalizePhone, prepareSms, smsSegments } from '../../shared/sms'
import type { CmsModuleDefinition, ModuleSettings } from './modules'

/**
 * Envoi de SMS. Comme pour les e-mails, le core n'en envoie pas lui-même : il passe par un module actif qui sait le
 * faire (Brevo), une fois son expéditeur de SMS réglé. Sans cela, le site n'envoie pas de SMS et le back-office le dit
 * là où c'est utile (rappel des rendez-vous, action d'un workflow). Numéros et textes : `shared/sms.ts`.
 */
async function smsProvider(event: H3Event) {
  let first: { definition: CmsModuleDefinition; settings: ModuleSettings; sender: null } | null = null
  for (const definition of await activeModules(event)) {
    if (!definition.sms) continue
    const settings = await moduleSettings(event, definition.id)
    const sender = definition.sms.sender(settings)
    if (sender) return { definition, settings, sender }
    first ??= { definition, settings, sender: null }
  }
  return first
}

/** Ce site sait-il envoyer des SMS ? `module` : le module qui les enverrait, s'il y en a un d'actif. */
export async function smsStatus(event: H3Event) {
  const provider = await smsProvider(event)
  return { configured: !!provider?.sender, module: provider ? { id: provider.definition.id, label: provider.definition.label } : null }
}

/** Levée quand le numéro ne peut pas recevoir de SMS (illisible, un fixe, hors des pays desservis) : rien n'est parti, rien n'est à corriger côté site. */
export class SmsNumberError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SmsNumberError'
  }
}

/**
 * Envoie un SMS à un numéro écrit comme on l'écrit (« 06 12 34 56 78 »). Le texte est ramené à l'alphabet des SMS et
 * coupé à la longueur permise. Lève une erreur lisible en cas d'échec ; renvoie ce qui est parti.
 */
export async function sendSms(event: H3Event, message: { to: string; text: string }) {
  const provider = await smsProvider(event)
  if (!provider?.sender) throw new Error('L\'envoi de SMS n\'est pas configuré sur ce site.')
  const countries = provider.definition.sms!.countries(provider.settings)
  const to = normalizePhone(message.to, countries[0])
  if (!to) throw new SmsNumberError(`Numéro de téléphone illisible : ${message.to.slice(0, 40)}`)
  // Un numéro vient souvent d'un visiteur : hors des pays réglés pour le site, rien ne part (numéros surtaxés lointains).
  if (!inCountries(to, countries)) throw new SmsNumberError(`${formatPhone(to)} est hors des pays vers lesquels ce site envoie des SMS (indicatif${countries.length > 1 ? 's' : ''} ${countries.map(c => `+${c}`).join(', ')}).`)
  if (!canReceiveSms(to)) throw new SmsNumberError(`${formatPhone(to)} n'est pas un numéro de portable.`)
  const text = prepareSms(message.text)
  if (!text) throw new Error('Le SMS est vide.')
  await provider.definition.sms!.send(event, provider.settings, { to, text })
  return { to, segments: smsSegments(text) }
}

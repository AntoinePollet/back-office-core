import { and, count, eq, inArray, lt } from 'drizzle-orm'
import type { H3Event } from 'h3'
import { CHANNELS, type StoredOrigin, channelOfRow } from '../../shared/attribution'
import { FORM_FILES, type FormAttachment, allAttachments, attachmentKey, attachmentsOf, cleanFileName } from '../../shared/form-files'
import { isPlainKey } from '../../shared/media'
import { type FormDefinition, formDefinitions, formSummary, formatFormValue } from '../../shared/modules'
import type { CmsModuleDefinition } from '../utils/modules'
import { conversionForLead } from './google-conversions'

const definitions = () => formDefinitions(cmsConfig)

/** Formulaires du site : messages enregistrés, consultables dans le back-office, et déclencheur de workflow. */
export const formsModule: CmsModuleDefinition = {
  id: 'forms',
  category: 'forms',
  needsCode: 'forms({ contact: { label: \'Contact\', fields: { … } } })',
  label: 'Formulaires',
  // Icône « boîte de réception » de Lucide.
  logo: { style: 'stroke', color: 'currentColor', paths: ['M22 12h-6l-2 3h-4l-2-3H2', 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z'] },
  description: 'Formulaires du site (contact, devis…) : chaque message est enregistré, avec ses pièces jointes s\'il y en a, visible dans « Messages reçus », et peut déclencher un workflow.',
  adminPage: { to: '/admin/forms', label: 'Messages reçus' },

  workflowEvents: () => {
    const forms = Object.entries(definitions())
    // Les champs de tous les formulaires, sans doublon : {{ fields.email }} vaut pour chaque formulaire qui a ce champ.
    const fields = new Map<string, string>()
    for (const [, def] of forms) for (const [key, field] of Object.entries(def.fields)) if (!fields.has(key)) fields.set(key, field.label)
    return [{
      name: 'form.submitted',
      label: 'Un formulaire du site est envoyé',
      targets: forms.map(([key, def]) => ({ key, label: def.label })),
      targetsLabel: 'Pour quels formulaires',
      variables: [
        { key: 'form.name', label: 'Nom du formulaire' },
        { key: 'form.summary', label: 'Tout le message : une ligne par champ rempli' },
        { key: 'form.adminUrl', label: 'Adresse du message dans le back-office' },
        { key: 'origin.channel', label: 'Provenance : canal (Google Ads, e-mail, moteur de recherche…)' },
        { key: 'origin.campaign', label: 'Provenance : nom de la campagne' },
        { key: 'origin.term', label: 'Provenance : mot-clé de l\'annonce' },
        { key: 'origin.source', label: 'Provenance : source (utm_source ou site d\'où vient le visiteur)' },
        ...[...fields].map(([key, label]) => ({ key: `fields.${key}`, label: `Champ « ${label} »` })),
      ],
      sample: (target) => {
        const [id, def] = forms.find(([key]) => key === target) ?? forms[0]!
        const values = Object.fromEntries(Object.entries(def.fields).map(([key, field]) => [key,
          field.type === 'boolean' ? true
          : field.type === 'number' ? 3
          : field.type === 'select' ? (field.options as { value: string }[])[0]!.value
          : field.type === 'date' ? '2026-01-15'
          : field.type === 'file' ? [{ key: `${FORM_FILES.prefix}exemple/0-exemple.pdf`, name: 'exemple.pdf', type: 'application/pdf', size: 245_000 }]
          : field.format === 'email' ? 'visiteur@example.com'
          : field.type === 'textarea' ? 'Bonjour,\nceci est un message d\'exemple.' : 'Exemple']))
        return formEvent(id, def, 'exemple', values, '', { channel: 'google-ads', source: 'google', medium: 'cpc', campaign: 'printemps', term: 'avocat lyon' })
      },
    }]
  },
}

/** L'événement « formulaire envoyé », avec les variables proposées aux workflows. */
function formEvent(id: string, def: FormDefinition, submissionId: string, values: Record<string, unknown>, origin: string, from: StoredOrigin | null) {
  return {
    summary: `Formulaire « ${def.label} » envoyé`,
    target: id,
    context: {
      form: { name: def.label, summary: formSummary(def, values), adminUrl: `${origin}/admin/forms?message=${submissionId}` },
      fields: Object.fromEntries(Object.entries(def.fields).map(([key, field]) => [key, formatFormValue(field, values[key])])),
      origin: { channel: CHANNELS[channelOfRow(from)], campaign: from?.campaign ?? '', term: from?.term ?? '', source: from?.source ?? from?.referrer ?? '' },
    },
  }
}

/** Un fichier reçu avec un message, déjà contrôlé : son nom d'origine, le type reconnu dans le fichier, ses octets. */
export type ReceivedFile = { name: string; type: string; data: Uint8Array }

/**
 * Range les pièces jointes d'un message dans le dossier privé du stockage et renvoie, par champ, ce qui s'enregistre
 * avec le message. Si un fichier ne peut pas être écrit, ceux déjà écrits sont retirés : pas de fichier sans message.
 */
export async function storeAttachments(event: H3Event, submissionId: string, files: Record<string, ReceivedFile[]>) {
  const bucket = useBucket(event)
  const stored: Record<string, FormAttachment[]> = {}
  const keys: string[] = []
  try {
    for (const [field, list] of Object.entries(files)) {
      stored[field] = []
      for (const file of list) {
        const key = attachmentKey(submissionId, keys.length, file.name, file.type)
        await bucket.put(key, file.data, { httpMetadata: { contentType: file.type } })
        keys.push(key)
        stored[field].push({ key, name: cleanFileName(file.name), type: file.type, size: file.data.length })
      }
    }
    return stored
  }
  catch (error) {
    if (keys.length) await bucket.delete(keys).catch(() => {})
    throw error
  }
}

/** Les clés des pièces jointes de ces messages : seulement celles du dossier privé, bien formées. */
const attachmentKeys = (rows: { values: unknown }[]) => rows.flatMap(row => allAttachments(row.values)).map(a => a.key).filter(key => isPlainKey(key) && key.startsWith(FORM_FILES.prefix))

/** Retire du stockage les pièces jointes de ces messages. Un fichier déjà absent n'est pas une erreur. */
export async function deleteAttachments(event: H3Event, rows: { values: unknown }[]) {
  const keys = attachmentKeys(rows)
  for (let i = 0; i < keys.length; i += 500) await useBucket(event).delete(keys.slice(i, i + 500))
}

/** Supprime définitivement un message et ses pièces jointes. Faux s'il n'existe pas. */
export async function deleteSubmission(event: H3Event, id: string) {
  const db = useDb(event)
  const [row] = await db.select().from(schema.formSubmissions).where(eq(schema.formSubmissions.id, id))
  if (!row) return false
  // Le message d'abord : un fichier resté sans message ne se voit nulle part, un message sans son fichier, si.
  await db.delete(schema.formSubmissions).where(eq(schema.formSubmissions.id, id))
  await deleteAttachments(event, [row]).catch(error => console.error('[cms] formulaires : une pièce jointe n\'a pas pu être retirée du stockage', error))
  return true
}

/** Efface les messages arrivés au bout de leur durée de conservation, pièces jointes comprises (deux cents par passage). */
async function purgeOldSubmissions(event: H3Event) {
  const db = useDb(event)
  const { formSubmissions: t } = schema
  const { retentionDays } = moduleOptions<{ retentionDays: number }>('forms')
  const expired = await db.select({ id: t.id, values: t.values }).from(t).where(lt(t.createdAt, new Date(Date.now() - retentionDays * 86_400_000))).limit(200)
  if (!expired.length) return
  // Une requête D1 porte cent valeurs au plus.
  for (let i = 0; i < expired.length; i += 50) await db.delete(t).where(inArray(t.id, expired.slice(i, i + 50).map(row => row.id)))
  await deleteAttachments(event, expired)
}

/**
 * Enregistre un message validé, fait le ménage des messages trop anciens et prévient les workflows. `submissionId` :
 * l'identifiant sous lequel ses pièces jointes ont déjà été rangées (`storeAttachments`).
 */
export async function storeSubmission(event: H3Event, id: string, def: FormDefinition, values: Record<string, unknown>, from: StoredOrigin | null = null, submissionId: string = crypto.randomUUID()) {
  const db = useDb(event)
  // Contact venu d'une annonce Google, avec l'accord du visiteur : à signaler à Google Ads (module Google Ads).
  const conversion = await conversionForLead(event, 'message', from)
  const row = { id: submissionId, form: id, values, origin: from, conversion, read: false, createdAt: new Date() }
  await db.insert(schema.formSubmissions).values(row)
  await purgeOldSubmissions(event).catch(error => console.error('[cms] formulaires : le ménage des anciens messages a échoué', error))
  emitCmsEvents(event, [{ name: 'form.submitted', module: 'forms', ...formEvent(id, def, row.id, values, linkBase(event), from) }])
  return row
}

/**
 * La pièce jointe d'un message, pour son téléchargement depuis le back-office. Elle est désignée par son champ et son
 * rang, jamais par une clé du stockage venue de la requête : on ne lit que ce que le message a enregistré.
 */
export async function submissionAttachment(event: H3Event, id: string, field: string, index: number) {
  const [row] = await useDb(event).select().from(schema.formSubmissions).where(eq(schema.formSubmissions.id, id))
  const attachment = row ? attachmentsOf((row.values as Record<string, unknown>)[field])[index] : undefined
  // Le fichier d'un autre message, ou d'un autre dossier du stockage, ne se lit pas par ici.
  if (!attachment || !isPlainKey(attachment.key) || !attachment.key.startsWith(`${FORM_FILES.prefix}${id}/`)) throw createError({ statusCode: 404, message: 'Pièce jointe introuvable.' })
  const object = await useBucket(event).get(attachment.key)
  if (!object) throw createError({ statusCode: 404, message: 'Ce fichier n\'est plus dans le stockage du site.' })
  return { attachment, object }
}

/** Les messages reçus sont des données personnelles : seuls l'administrateur et l'éditeur les lisent. */
export const canReadSubmissions = (user: { role: string }) => user.role === 'admin' || user.role === 'editor'

export async function requireSubmissionsAccess(event: H3Event) {
  await requireModule(event, 'forms')
  const user = await requireUser(event)
  if (!canReadSubmissions(user)) throw createError({ statusCode: 403, message: 'Les messages reçus sont réservés aux administrateurs et aux éditeurs.' })
  return user
}

export async function unreadSubmissions(event: H3Event) {
  const [row] = await useDb(event).select({ n: count() }).from(schema.formSubmissions)
    .where(and(eq(schema.formSubmissions.read, false)))
  return row?.n ?? 0
}

import { cleanOrigin } from '../../../shared/attribution'
import { FORM_FILES, type UploadedFile, formatBytes, sniffFileType } from '../../../shared/form-files'
import { formDefinitions, validateSubmission } from '../../../shared/modules'
import { type ReceivedFile, storeAttachments, storeSubmission } from '../../cms-modules/forms'
import { requireHuman } from '../../cms-modules/turnstile'

/** Messages acceptés par visiteur (adresse IP) et par fenêtre de dix minutes. */
const MAX_PER_WINDOW = 5
const WINDOW_MS = 10 * 60_000
/** Un formulaire sans fichier pèse quelques kilo-octets : au-delà, ce n'en est pas un. */
const MAX_TEXT_BYTES = 100_000

type Body = { values?: unknown; website?: unknown; turnstile?: unknown; origin?: unknown }
type Received = UploadedFile & { data: Uint8Array }

/**
 * Reçoit un formulaire du site (module `forms`). Route publique : tout ce qui arrive est validé
 * d'après la définition du formulaire, et le nombre d'envois par visiteur est limité.
 *
 * Deux formes d'envoi : du JSON (`{ values, … }`), ou, quand le visiteur joint des fichiers, un envoi en plusieurs
 * parties (`multipart/form-data`) : une partie `payload` qui porte le même JSON, et une partie `file:<champ>` par
 * fichier. Les fichiers sont contrôlés avec le reste du message (shared/form-files.ts) et ne sont rangés dans le
 * stockage qu'une fois tout accepté : un envoi refusé ne laisse rien derrière lui.
 */
export default defineEventHandler(async (event) => {
  await requireModule(event, 'forms')
  const id = getRouterParam(event, 'id')!
  const def = formDefinitions(cmsConfig)[id]
  if (!def) throw createError({ statusCode: 404, message: 'Formulaire introuvable.' })

  const multipart = (getRequestHeader(event, 'content-type') ?? '').toLowerCase().startsWith('multipart/form-data')
  const fileFields = Object.entries(def.fields).filter(([, field]) => field.type === 'file').map(([key]) => key)
  if (multipart && !fileFields.length) throw createError({ statusCode: 400, message: 'Ce formulaire n\'accepte pas de fichier.' })
  // Sans poids annoncé, rien ne dit combien il faudrait lire avant de pouvoir refuser : un navigateur l'annonce toujours.
  if (multipart && !getRequestHeader(event, 'content-length')) throw createError({ statusCode: 411, message: 'Envoi illisible : son poids n\'est pas annoncé.' })
  if (Number(getRequestHeader(event, 'content-length') ?? 0) > (multipart ? FORM_FILES.maxRequestBytes : MAX_TEXT_BYTES))
    throw createError({ statusCode: 413, message: multipart ? `Fichiers trop lourds : ${formatBytes(FORM_FILES.maxRequestBytes)} au plus par envoi.` : 'Message trop long.' })

  const ip = clientIp(event)
  const limit = { key: `form:${ip}`, max: MAX_PER_WINDOW }
  // Un envoi de fichiers coûte à recevoir, même refusé : chaque tentative est comptée avant d'être lue.
  const uploads = { key: `form-files:${ip}`, max: FORM_FILES.maxAttempts }
  await assertRateLimit(event, multipart ? [limit, uploads] : [limit], minutes => `Trop de messages envoyés. Réessayez dans ${minutes} minute${minutes > 1 ? 's' : ''}.`)
  if (multipart) await hitRateLimit(event, [uploads.key], WINDOW_MS)

  let body: Body | null = null
  const received: Record<string, Received[]> = {}
  if (multipart) {
    const parts = await readMultipartFormData(event).catch(() => null) ?? []
    let total = 0
    for (const part of parts) {
      if (part.name === 'payload' && part.filename === undefined) {
        if (part.data.length > MAX_TEXT_BYTES) throw createError({ statusCode: 413, message: 'Message trop long.' })
        try { body = JSON.parse(part.data.toString('utf8')) as Body }
        catch { /* message illisible : traité comme un message vide, donc refusé champ par champ */ }
        continue
      }
      const field = part.filename !== undefined && part.name?.startsWith('file:') ? part.name.slice(5) : null
      // Un champ de fichier laissé vide arrive comme un fichier sans nom et sans contenu : ce n'est pas un fichier.
      if (!field || !fileFields.includes(field) || (!part.filename && !part.data.length)) continue
      total += part.data.length
      // L'en-tête `content-length` peut manquer ou mentir : le poids réel fait foi.
      if (total > FORM_FILES.maxRequestBytes) throw createError({ statusCode: 413, message: `Fichiers trop lourds : ${formatBytes(FORM_FILES.maxRequestBytes)} au plus par envoi.` })
      const name = part.filename || 'fichier'
      // Le type vient du contenu du fichier, pas de ce qu'annonce le navigateur.
      ;(received[field] ??= []).push({ name, size: part.data.length, type: sniffFileType(part.data.subarray(0, 4096), name), data: part.data })
    }
  }
  else {
    body = await readBody<Body>(event).catch(() => null)
  }
  // Champ piège, invisible pour une personne : un robot qui le remplit reçoit une réponse normale, mais rien n'est enregistré.
  if (body?.website) return { ok: true }

  const files = Object.fromEntries(Object.entries(received).map(([field, list]) => [field, list.map(({ name, size, type }) => ({ name, size, type }))]))
  const { values, errors } = validateSubmission(def, body?.values, files)
  if (Object.keys(errors).length) throw createError({ statusCode: 422, message: 'Certains champs sont à corriger.', data: { errors } })

  // Anti-robots (module `turnstile`, s'il est actif et réglé) : vérifié après les champs, car un jeton ne sert qu'une fois.
  await requireHuman(event, body?.turnstile)

  await hitRateLimit(event, [limit.key], WINDOW_MS)
  // Les fichiers des champs gardés (un champ masqué ne garde rien) sont rangés, puis le message est enregistré avec eux.
  const kept: Record<string, ReceivedFile[]> = {}
  for (const field of fileFields) if (values[field]) kept[field] = (received[field] ?? []).map(file => ({ name: file.name, type: file.type!, data: file.data }))
  const submissionId = crypto.randomUUID()
  const attachments = await storeAttachments(event, submissionId, kept)
  for (const field of fileFields) values[field] = attachments[field]?.length ? attachments[field] : null
  // Provenance du visiteur : contrôlée, et classée dans un canal ici ; une provenance mal formée est simplement ignorée.
  await storeSubmission(event, id, def, values, cleanOrigin(body?.origin), submissionId).catch(async (error) => {
    // Sans message enregistré, ses fichiers ne servent à rien.
    await useBucket(event).delete(Object.values(attachments).flat().map(a => a.key)).catch(() => {})
    throw error
  })
  return { ok: true }
})

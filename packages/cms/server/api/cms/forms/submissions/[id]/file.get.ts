import { downloadDisposition } from '../../../../../../shared/form-files'
import { requireSubmissionsAccess, submissionAttachment } from '../../../../../cms-modules/forms'

/**
 * Télécharge une pièce jointe d'un message reçu : `?field=photos&n=0` (le champ, et le rang du fichier dans ce champ).
 * Réservé à qui lit les messages. Le fichier vient d'un inconnu : il est toujours proposé en téléchargement, jamais
 * affiché dans le back-office, et sans mise en cache.
 */
export default defineEventHandler(async (event) => {
  await requireSubmissionsAccess(event)
  const query = getQuery(event)
  const index = Number(query.n ?? 0)
  if (typeof query.field !== 'string' || !Number.isInteger(index) || index < 0) throw createError({ statusCode: 400, message: 'Pièce jointe mal désignée.' })
  const { attachment, object } = await submissionAttachment(event, getRouterParam(event, 'id')!, query.field, index)
  setResponseHeaders(event, {
    'content-type': attachment.type || 'application/octet-stream',
    'content-length': object.size,
    'content-disposition': downloadDisposition(attachment.name),
    'cache-control': NO_CACHE,
    'x-content-type-options': 'nosniff',
    'content-security-policy': 'default-src \'none\'; sandbox',
  })
  return object.body
})

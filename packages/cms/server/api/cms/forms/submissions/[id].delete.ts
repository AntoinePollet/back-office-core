import { deleteSubmission, requireSubmissionsAccess } from '../../../../cms-modules/forms'

/** Supprime définitivement un message reçu, et ses pièces jointes. */
export default defineEventHandler(async (event) => {
  await requireSubmissionsAccess(event)
  await deleteSubmission(event, getRouterParam(event, 'id')!)
  return { ok: true }
})

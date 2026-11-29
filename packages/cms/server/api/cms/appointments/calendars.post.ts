import { describeCalendars, refreshCalendars } from '../../../cms-modules/appointments'

/**
 * Relit tout de suite les agendas externes (bouton « Relire maintenant » de l'écran « Rendez-vous ») et renvoie leur
 * état. Administrateur seulement, comme les réglages.
 */
export default defineEventHandler(async (event) => {
  await requireModule(event, 'appointments')
  await requireAdmin(event)
  await refreshCalendars(event)
  return describeCalendars(event)
})

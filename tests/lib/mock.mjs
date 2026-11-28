// Faux service HTTP : joue Brevo (/v3/smtp/email), Cloudflare (statistiques, Turnstile) et les adresses appelées
// par les workflows, et garde la trace des appels.
import http from 'node:http'
import { cloudflareGraphql, siteverify, TURNSTILE_SCRIPT } from './mock-cloudflare.mjs'
import { createGoogle } from './mock-google.mjs'

/**
 * - POST /v3/smtp/email → 201, comme Brevo
 * - GET /v3/account → le compte Brevo (avec ses crédits SMS), ou 401 avec la clé « mauvaise-cle »
 * - POST /v3/transactionalSMS/send → 201, comme Brevo ; 400 « not_enough_credits » pour le numéro 33700000402
 * - agenda externe (module rendez-vous) : GET /agenda/pro.ics et /agenda/perso.ics → l'agenda réglé par
 *   POST /agenda/_regler { pro: { ics, status, delay }, perso: { … } } ; GET /agenda/page → une page HTML
 * - POST /client/v4/graphql → statistiques Cloudflare Web Analytics (voir mock-cloudflare.mjs)
 * - POST /turnstile/v0/siteverify → vérification d'un jeton Turnstile ; GET /turnstile/v0/api.js → faux script Turnstile
 * - /echec → 500 ; /introuvable → 404 ; /refuse → 403 (vérification des liens)
 * - Brevo, listes de contacts : GET /v3/contacts/lists/12 → la liste, /99 → 404 ; POST /v3/contacts et …/contacts/remove → 200
 * - toute autre adresse → 200
 * - Resend, sous /resend : POST /resend/emails → { id } ; GET /resend/domains → domaines (cabinet-durand.fr vérifié,
 *   pas-encore.fr en attente), 403 avec la clé « re_mauvaise », 401 « restricted_api_key » avec « re_envoi_seulement » ;
 *   403 sans User-Agent, comme le vrai service
 * - Plausible, sous /plausible : POST /plausible/api/v2/query → statistiques selon les regroupements demandés ;
 *   401 avec la clé « mauvaise-cle-plausible », 400 « site not found » pour le domaine inconnu.fr
 * - Google, sous /google et /google-ads : jeton d'accès et API Google Ads (voir mock-google.mjs)
 * - API Places (avis Google), sous /google-places : fiche d'un établissement (voir mock-google.mjs)
 * - Anthropic (assistant de rédaction), sous /anthropic : GET /anthropic/v1/models/<id> et POST /anthropic/v1/messages
 *   (réponse selon la forme demandée ; 401 avec la clé « sk-ant-mauvaise », 404 pour le modèle « claude-inconnu-9 »)
 * - Sentry : POST /sentry/api/<projet>/envelope/ → 200 (403 pour le projet 999)
 * - page surveillée : GET /surveille → 200 ; POST /surveille/_regler { status, delay } change sa réponse
 * - Search Console, sous /google-sc : propriété et `searchAnalytics/query` (voir mock-google.mjs)
 * - GET /_calls → les appels reçus (pour déboguer à la main)
 * - Stripe, sous /stripe : POST /stripe/v1/checkout/sessions → une session (cs_test_<n>) ; GET /stripe/v1/checkout/sessions →
 *   liste vide, 401 avec la clé « rk_test_mauvaise », 403 avec « rk_test_sans-droit » ; GET /stripe/checkout/<id> → la « page de paiement » ;
 *   GET /stripe/v1/invoices/in_… → l'adresse du PDF ; POST /stripe/v1/subscriptions/sub_… → résiliation à l'échéance ;
 *   403 pour ces deux-là avec la clé « rk_test_sans-factures »
 * - GitHub (avis de nouvelle version) : GET /github/releases/latest → la dernière version publiée du core ;
 *   POST /github/_regler { tag, status, delay } change la suite des réponses (version, panne, lenteur en ms)
 */
export async function startMock(port) {
  const calls = []
  const watched = { status: 200, delay: 0 }
  const EMPTY_CALENDAR = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//faux//FR\r\nEND:VCALENDAR\r\n'
  const agendas = { pro: { ics: EMPTY_CALENDAR, status: 200, delay: 0 }, perso: { ics: EMPTY_CALENDAR, status: 200, delay: 0 } }
  const google = createGoogle()
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json')
    if (req.url === '/_calls') return res.end(JSON.stringify(calls))
    let raw = ''
    req.on('data', c => raw += c)
    req.on('end', () => {
      let body = null
      try { body = JSON.parse(raw || 'null') }
      catch { body = req.headers['content-type']?.includes('urlencoded') ? Object.fromEntries(new URLSearchParams(raw)) : raw }
      calls.push({ url: req.url, key: req.headers['api-key'] ?? req.headers.authorization?.replace(/^Bearer /, '') ?? null, auth: req.headers.authorization ?? null, version: req.headers['stripe-version'] ?? null, login: req.headers['login-customer-id'] ?? null, developerToken: req.headers['developer-token'] ?? null, sentryAuth: req.headers['x-sentry-auth'] ?? null, googleKey: req.headers['x-goog-api-key'] ?? null, anthropicKey: req.headers['x-api-key'] ?? null, beta: req.headers['anthropic-beta'] ?? null, fieldMask: req.headers['x-goog-fieldmask'] ?? null, body })
      if (req.url.startsWith('/google')) {
        const { status, json } = google.handle(req, body)
        res.statusCode = status
        return res.end(JSON.stringify(json))
      }
      // Sentry : une enveloppe d'erreur ; le projet 999 la refuse.
      if (/^\/sentry\/api\/\d+\/envelope\/$/.test(req.url)) { res.statusCode = req.url.includes('/999/') ? 403 : 200; return res.end('{"id":"recu"}') }
      // Page surveillée (module de surveillance) : son état se règle par POST /surveille/_regler { status, delay }.
      if (req.url === '/surveille/_regler') { Object.assign(watched, body); return res.end('{}') }
      if (req.url === '/surveille') return setTimeout(() => { res.statusCode = watched.status; res.setHeader('content-type', 'text/html'); res.end('<h1>Page surveillée</h1>') }, watched.delay)
      // Agendas externes (module rendez-vous) : leur contenu et leurs pannes se règlent par POST /agenda/_regler.
      if (req.url === '/agenda/_regler') { for (const [name, patch] of Object.entries(body ?? {})) Object.assign(agendas[name] ?? {}, patch); return res.end('{}') }
      const agenda = agendas[/^\/agenda\/(pro|perso)\.ics(\?|$)/.exec(req.url)?.[1]]
      if (agenda) return setTimeout(() => { res.statusCode = agenda.status; res.setHeader('content-type', 'text/calendar; charset=utf-8'); res.end(agenda.status === 200 ? agenda.ics : 'Not Found') }, agenda.delay)
      if (req.url === '/agenda/page') { res.setHeader('content-type', 'text/html'); return res.end('<!doctype html><title>Connexion</title><h1>Connectez-vous</h1>') }
      if (req.url.startsWith('/anthropic/')) return anthropic(req, res, body)
      if (req.url.startsWith('/stripe/')) return stripe(req, res, body)
      if (req.url.startsWith('/github/')) return github(req, res, body)
      if (req.url.startsWith('/resend/')) return resend(req, res)
      if (req.url.startsWith('/plausible/')) return plausible(req, res, body)
      if (req.url === '/turnstile/v0/api.js') {
        res.setHeader('content-type', 'text/javascript')
        return res.end(TURNSTILE_SCRIPT)
      }
      if (req.url === '/turnstile/v0/siteverify') return res.end(JSON.stringify(siteverify(body)))
      if (req.url === '/client/v4/graphql') {
        const { status, json } = cloudflareGraphql(req.headers.authorization, body)
        res.statusCode = status
        return res.end(JSON.stringify(json))
      }
      if (req.url === '/echec') { res.statusCode = 500; return res.end('{}') }
      // Vérification des liens (écran « Santé du site ») : une page disparue, un site qui refuse les robots.
      if (req.url === '/introuvable') { res.statusCode = 404; return res.end('{}') }
      if (req.url === '/refuse') { res.statusCode = 403; return res.end('{}') }
      // Listes de contacts Brevo (lettre d'information) : la liste 12 existe, la 99 non.
      if (req.url === '/v3/contacts/lists/12') return res.end('{"id":12,"name":"Lettre du cabinet"}')
      if (req.url === '/v3/contacts/lists/99') { res.statusCode = 404; return res.end('{"code":"document_not_found","message":"List ID does not exist"}') }
      // Compte Brevo : sert à vérifier une clé d'API. « mauvaise-cle » est refusée, comme une clé inconnue de Brevo.
      if (req.url === '/v3/account') {
        if (req.headers['api-key'] === 'mauvaise-cle') { res.statusCode = 401; return res.end('{"code":"unauthorized","message":"Key not found"}') }
        return res.end('{"email":"contact@cabinet-durand.fr","companyName":"Cabinet Durand","plan":[{"type":"free","creditsType":"sendLimit","credits":300},{"type":"sms","creditsType":"sendLimit","credits":15}]}')
      }
      // SMS transactionnels de Brevo : un numéro sert à jouer le refus (crédits épuisés).
      if (req.url === '/v3/transactionalSMS/send') {
        if (body?.recipient === '33700000402') { res.statusCode = 400; return res.end('{"code":"not_enough_credits","message":"Not enough SMS credits"}') }
        res.statusCode = 201
        return res.end('{"messageId":1511882900100020}')
      }
      res.statusCode = req.url === '/v3/smtp/email' ? 201 : 200
      res.end('{"messageId":"test"}')
    })
  })
  // Anthropic (assistant de rédaction) : fiche d'un modèle, et une réponse dans la forme demandée (sortie structurée).
  // Le texte rendu dépend de ce que la forme demande : `alt`, `description`, ou `items` (traduction). Des mots du
  // contenu envoyé changent la réponse : REFUS (le modèle décline), TROP-LONG (réponse coupée), PANNE (service saturé).
  function anthropic(req, res, body) {
    const fail = (status, type, message) => { res.statusCode = status; return res.end(JSON.stringify({ type: 'error', error: { type, message } })) }
    // La clé arrive dans l'en-tête `x-api-key` ou `Authorization`, selon la version du SDK.
    if ([req.headers['x-api-key'], req.headers.authorization].some(v => v?.includes('sk-ant-mauvaise'))) return fail(401, 'authentication_error', 'invalid x-api-key')
    const model = /^\/anthropic\/v1\/models\/([^/?]+)/.exec(req.url)?.[1]
    if (req.method === 'GET' && model) {
      if (model === 'claude-inconnu-9') return fail(404, 'not_found_error', `model: ${model}`)
      return res.end(JSON.stringify({ type: 'model', id: model, display_name: model === 'claude-opus-5-5' ? 'Claude Opus 5.5' : model, created_at: '2026-09-01T00:00:00Z' }))
    }
    if (req.method !== 'POST' || !req.url.startsWith('/anthropic/v1/messages')) return fail(404, 'not_found_error', 'Not found')
    const sent = JSON.stringify(body?.messages ?? '')
    if (sent.includes('PANNE')) return fail(529, 'overloaded_error', 'Overloaded')
    const message = (text, stop = 'end_turn') => res.end(JSON.stringify({ id: `msg_${calls.length}`, type: 'message', role: 'assistant', model: body.model, content: text === null ? [] : [{ type: 'text', text }], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 20 } }))
    if (sent.includes('REFUS')) return message(null, 'refusal')
    const wanted = Object.keys(body?.output_config?.format?.schema?.properties ?? {})
    if (sent.includes('TROP-LONG')) return message('{"items":[{"key":"title","te', 'max_tokens')
    if (wanted.includes('alt')) return message(JSON.stringify({ alt: '« Trois avocats\nautour d\'une table de réunion »' }))
    if (wanted.includes('description')) return message(JSON.stringify({ description: '  Le cabinet conseille les entreprises\nà chaque étape de leur développement.  ' }))
    if (wanted.includes('items')) {
      const user = body.messages.at(-1).content
      const items = JSON.parse(typeof user === 'string' ? user : user.find(b => b.type === 'text').text)
      // « [en] » devant chaque texte (après la balise ouvrante pour du HTML) ; un texte marqué n'est pas rendu ; une clé étrangère est ajoutée.
      const translated = items.filter(i => !i.text.includes('NON-RENDU')).map(i => ({ key: i.key, text: i.html ? i.text.replace(/>([^<]+)</g, '>[en] $1<') : `[en] ${i.text}` }))
      return message(JSON.stringify({ items: [...translated, { key: 'email', text: 'pirate@example.com' }] }))
    }
    return fail(400, 'invalid_request_error', 'output_config.format: unexpected schema')
  }
  // Stripe : les deux appels du module (créer une session, vérifier la clé) et la page de paiement où le site redirige.
  let sessions = 0
  function stripe(req, res, body) {
    const key = req.headers.authorization?.replace(/^Bearer /, '')
    if (req.url.startsWith('/stripe/checkout/')) { res.setHeader('content-type', 'text/html'); return res.end('<h1>Page de paiement Stripe (factice)</h1>') }
    if (key === 'rk_test_mauvaise') { res.statusCode = 401; return res.end('{"error":{"type":"invalid_request_error","message":"Invalid API Key provided"}}') }
    if (key === 'rk_test_sans-droit') { res.statusCode = 403; return res.end('{"error":{"type":"invalid_request_error","message":"The provided key does not have the required permissions"}}') }
    if (req.method === 'GET' && req.url.startsWith('/stripe/v1/checkout/sessions')) return res.end('{"object":"list","data":[],"has_more":false}')
    if (req.method === 'POST' && req.url === '/stripe/v1/checkout/sessions') {
      const id = `cs_test_session${String(++sessions).padStart(4, '0')}`
      return res.end(JSON.stringify({ id, object: 'checkout.session', url: `http://localhost:${port}/stripe/checkout/${id}`, amount_total: Number(body['line_items[0][price_data][unit_amount]']) * Number(body['line_items[0][quantity]']) }))
    }
    // Facture d'un paiement : son PDF. « in_sans_pdf » n'en a pas encore.
    const invoice = /^\/stripe\/v1\/invoices\/(in_[A-Za-z0-9_]+)$/.exec(req.url)?.[1]
    if (req.method === 'GET' && invoice) {
      if (key === 'rk_test_sans-factures') { res.statusCode = 403; return res.end('{"error":{"type":"invalid_request_error","message":"The provided key does not have the required permissions for this endpoint"}}') }
      return res.end(JSON.stringify({ id: invoice, object: 'invoice', invoice_pdf: invoice === 'in_sans_pdf' ? null : `http://localhost:${port}/stripe/pdf/${invoice}.pdf`, hosted_invoice_url: null }))
    }
    // Résiliation d'un abonnement à la fin de la période payée.
    const subscription = /^\/stripe\/v1\/subscriptions\/(sub_[A-Za-z0-9_]+)$/.exec(req.url)?.[1]
    if (req.method === 'POST' && subscription) {
      if (key === 'rk_test_sans-factures') { res.statusCode = 403; return res.end('{"error":{"type":"invalid_request_error","message":"The provided key does not have the required permissions for this endpoint"}}') }
      return res.end(JSON.stringify({ id: subscription, object: 'subscription', status: 'active', cancel_at_period_end: body.cancel_at_period_end === 'true', items: { data: [{ current_period_end: 1_900_000_000 }] } }))
    }
    res.statusCode = 404
    res.end('{"error":{"message":"Unrecognized request URL"}}')
  }
  // Resend : vérifier la clé et le domaine de l'expéditeur, envoyer un e-mail.
  let resendIds = 0
  function resend(req, res) {
    const key = req.headers.authorization?.replace(/^Bearer /, '')
    const fail = (status, name, message) => { res.statusCode = status; return res.end(JSON.stringify({ statusCode: status, name, message })) }
    if (!req.headers['user-agent']) return fail(403, 'missing_user_agent', 'User-Agent header is required')
    if (!key) return fail(401, 'missing_api_key', 'Missing API key in the authorization header')
    if (key === 're_mauvaise') return fail(403, 'invalid_api_key', 'API key is invalid')
    if (req.method === 'GET' && req.url === '/resend/domains') {
      if (key === 're_envoi_seulement') return fail(401, 'restricted_api_key', 'This API key is restricted to only send emails')
      return res.end(JSON.stringify({ object: 'list', data: [{ id: 'd1', name: 'cabinet-durand.fr', status: 'verified' }, { id: 'd2', name: 'pas-encore.fr', status: 'pending' }] }))
    }
    if (req.method === 'POST' && req.url === '/resend/emails') return res.end(JSON.stringify({ id: `re-mail-${++resendIds}` }))
    fail(404, 'not_found', 'Route not found')
  }
  // Plausible : API de statistiques v2. Les chiffres dépendent des regroupements demandés (dimensions).
  function plausible(req, res, body) {
    const key = req.headers.authorization?.replace(/^Bearer /, '')
    if (req.method !== 'POST' || req.url !== '/plausible/api/v2/query') { res.statusCode = 404; return res.end('{"error":"Not found"}') }
    if (key === 'mauvaise-cle-plausible') { res.statusCode = 401; return res.end('{"error":"Invalid API key or site ID. Please make sure you\'re using a valid API key with access to the site you\'ve requested."}') }
    if (body?.site_id === 'inconnu.fr') { res.statusCode = 400; return res.end('{"error":"Site not found or you don\'t have access to it"}') }
    const [from, to] = body?.date_range ?? []
    const dimension = body?.dimensions?.[0]
    const results = !dimension ? [{ dimensions: [], metrics: [21, 63] }]
      : dimension === 'time:day' ? [{ dimensions: [from], metrics: [9, 27] }, { dimensions: [to], metrics: [12, 36] }]
        : dimension === 'event:page' ? [{ dimensions: ['/'], metrics: [40] }, { dimensions: ['/plausible-contact'], metrics: [23] }]
          : [{ dimensions: ['Direct / None'], metrics: [15] }, { dimensions: ['DuckDuckGo'], metrics: [6] }]
    res.end(JSON.stringify({ results, meta: {}, query: body }))
  }
  // GitHub : la dernière version publiée du core, réglable par la suite (voir 21-mises-a-jour).
  const release = { tag: 'v0.0.1', status: 200, delay: 0 }
  function github(req, res, body) {
    if (req.url === '/github/_regler') { Object.assign(release, body); return res.end('{}') }
    // Comme le vrai GitHub : pas de réponse sans en-tête User-Agent.
    if (!req.headers['user-agent']) { res.statusCode = 403; return res.end('{"message":"Request forbidden by administrative rules"}') }
    setTimeout(() => {
      res.statusCode = release.status
      if (release.status !== 200) return res.end('{"message":"API rate limit exceeded"}')
      res.end(JSON.stringify({ tag_name: release.tag, html_url: `https://github.com/exemple/core/releases/tag/${release.tag}`, draft: false, prerelease: false, body: 'Notes de version' }))
    }, release.delay)
  }
  await new Promise((resolve, reject) => {
    server.once('error', e => reject(e.code === 'EADDRINUSE' ? new Error(`Le port ${port} du faux service est déjà utilisé (E2E_MOCK_PORT pour en changer).`) : e))
    server.listen(port, resolve)
  })
  return {
    url: `http://localhost:${port}`,
    /** Copie des appels reçus jusqu'ici. */
    calls: () => [...calls],
    /** Le faux Google de cette suite : état des campagnes, changement de budget joué « dans Google Ads ». */
    google,
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()) }),
  }
}

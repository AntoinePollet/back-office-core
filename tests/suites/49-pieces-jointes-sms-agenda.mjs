// Trois extensions de modules : pièces jointes des formulaires, SMS (Brevo : action de workflow, rappel des
// rendez-vous), agenda externe dont les moments occupés ne sont plus proposés à la réservation.
import fs from 'node:fs'
import path from 'node:path'
import { config } from '../lib/config.mjs'
import { check, clickText, login, says, until } from '../lib/harness.mjs'
import { runSql } from '../lib/sqlite.mjs'

function databaseFile() {
  if (config.target === 'node') return path.join(config.tmpDir, 'etat', 'cms.sqlite')
  const dir = path.join(config.tmpDir, 'etat', 'v3', 'd1', 'miniflare-D1DatabaseObject')
  return path.join(dir, fs.readdirSync(dir).find(f => f.endsWith('.sqlite') && f !== 'metadata.sqlite'))
}
const sql = query => runSql(databaseFile(), query)

export const meta = {
  title: 'pièces jointes des formulaires, SMS, agenda externe',
  mock: true,
  env: ({ mock }) => ({ NUXT_BREVO_API_URL: `${mock}/v3` }),
}

const BREVO = 'xkeysib-cle-de-test-12345'
const PARIS = 'Europe/Paris'
const DAY = 86_400_000
const parisDay = days => new Intl.DateTimeFormat('en-CA', { timeZone: PARIS }).format(Date.now() + days * DAY)
const OPEN = [['09:00', '12:00'], ['14:00', '18:00']]

// Des fichiers reconnaissables à leurs premiers octets, comme le serveur les reconnaît.
const jpeg = (size = 2000) => Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46]), Buffer.alloc(size - 10, 7)])
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n')
const PROGRAM = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200, 1)])
const QUOTE = { name: 'Jeanne Martin', email: 'jeanne@example.com', details: 'Une véranda de 12 m² : « plein sud ».' }

export default async function (t) {
  const { B, M, step, calls } = t
  const page = await t.newPage()
  const claire = t.http(), lina = t.http(), visitor = t.http()
  const mails = () => calls().filter(c => c.url === '/v3/smtp/email')
  const texts = () => calls().filter(c => c.url === '/v3/transactionalSMS/send')
  const agendaReads = () => calls().filter(c => c.url.startsWith('/agenda/pro.ics')).length
  const messages = async () => (await claire.json('/api/cms/forms')).submissions.filter(s => s.form === 'quote')
  const tick = () => claire.json('/_cms/dev-scheduled', { method: 'POST', body: { cron: '*/5 * * * *' } })
  let ip = 10
  const nextIp = () => `203.0.113.${ip++}`

  /** Envoie le formulaire « quote » en plusieurs parties, comme le fait `useCmsForm` quand un fichier est joint. */
  async function sendQuote(values, files, { form = 'quote', website } = {}) {
    const body = new FormData()
    body.append('payload', JSON.stringify({ values, ...(website ? { website } : {}) }))
    for (const [field, name, data] of files) body.append(`file:${field}`, new Blob([data]), name)
    const r = await fetch(`${B}/api/forms/${form}`, { method: 'POST', headers: { origin: B, [config.ipHeader]: nextIp() }, body, signal: AbortSignal.timeout(30_000) })
    const text = await r.text()
    let json = null
    try { json = JSON.parse(text) }
    catch { /* pas du JSON */ }
    return { status: r.status, text, json }
  }
  const sendJson = (values, form = 'quote') => visitor.call(`/api/forms/${form}`, { method: 'POST', headers: { [config.ipHeader]: nextIp() }, body: { values } })
  const download = (client, id, field, n = 0) => fetch(`${B}/api/cms/forms/submissions/${id}/file?field=${field}&n=${n}`, { headers: { cookie: client.cookie() }, redirect: 'manual' })
  const ids = {}

  // ─────────────────────────── Pièces jointes des formulaires ───────────────────────────

  await step('formulaire avec fichiers : déclaré, proposé aux workflows ; sans fichier, il part comme avant', async () => {
    await login(page, B)
    check((await claire.signIn(t.admin.email, t.admin.password)).status === 200, 'connexion refusée')
    await claire.json('/api/cms/modules/brevo', { method: 'PUT', body: { values: { from: 'Cabinet Durand <contact@cabinet-durand.fr>' }, secrets: { apiKey: BREVO } } })
    const event = (await claire.json('/api/cms/workflows')).events.find(e => e.name === 'form.submitted')
    check(event.targets.some(x => x.key === 'quote') && event.variables.some(v => v.key === 'fields.photos') && event.variables.some(v => v.key === 'fields.plan'), JSON.stringify(event))
    const plain = await sendJson(QUOTE)
    check(plain.status === 200 && plain.json.ok, `${plain.status} ${plain.text}`)
    const [row] = await messages()
    check(row.values.photos === null && row.values.plan === null && row.values.name === 'Jeanne Martin', JSON.stringify(row.values))
  })

  await step('deux photos et un PDF : rangés avec le message, sous un nom sans danger, type lu dans le fichier', async () => {
    // Message de notification : le résumé du message cite les pièces jointes.
    await claire.json('/api/cms/workflows', { method: 'POST', body: { name: 'Prévenir d\'un devis', trigger: { event: 'form.submitted', types: ['quote'] }, actions: [{ kind: 'email', to: 'cabinet@example.com', subject: 'Devis de {{ fields.name }}', body: '{{ form.summary }}\n\nPlan : {{ fields.plan }}\n{{ form.adminUrl }}' }] } })
    const r = await sendQuote(QUOTE, [['photos', 'Façade été.JPG', jpeg(3000)], ['photos', '../../jardin.jpeg', jpeg(1500)], ['plan', 'Plan (v2).pdf', PDF]])
    check(r.status === 200 && r.json.ok, `${r.status} ${r.text}`)
    const [row] = await messages()
    ids.message = row.id
    const { photos, plan } = row.values
    check(photos.length === 2 && plan.length === 1, JSON.stringify(row.values))
    check(photos[0].key === `_formulaires/${row.id}/0-facade-ete.jpg` && photos[0].name === 'Façade été.JPG' && photos[0].type === 'image/jpeg' && photos[0].size === 3000, JSON.stringify(photos[0]))
    // Un nom qui cherche à sortir du dossier : seul son dernier morceau est gardé, et la clé reste dans le dossier du message.
    check(photos[1].key === `_formulaires/${row.id}/1-jardin.jpg` && photos[1].name === 'jardin.jpeg', JSON.stringify(photos[1]))
    check(plan[0].key === `_formulaires/${row.id}/2-plan-v2.pdf` && plan[0].type === 'application/pdf' && plan[0].size === PDF.length, JSON.stringify(plan[0]))
    const mail = await until(() => mails().find(m => m.body.subject === 'Devis de Jeanne Martin' && m.body.htmlContent.includes('Plan (v2).pdf')), 'e-mail de notification')
    check(mail.body.htmlContent.includes('Photos : Façade été.JPG (3 Ko), jardin.jpeg (1 Ko)') && mail.body.htmlContent.includes(`/admin/forms?message=${row.id}`), mail.body.htmlContent)
  })

  await step('téléchargement : depuis le back-office seulement, jamais par l\'adresse publique des fichiers', async () => {
    const file = await download(claire, ids.message, 'plan')
    const bytes = Buffer.from(await file.arrayBuffer())
    check(file.status === 200 && bytes.equals(PDF) && file.headers.get('content-type') === 'application/pdf', `${file.status} ${file.headers.get('content-type')}`)
    check(file.headers.get('content-disposition') === 'attachment; filename="Plan (v2).pdf"; filename*=UTF-8\'\'Plan%20(v2).pdf' && file.headers.get('cache-control') === 'private, no-store' && file.headers.get('x-content-type-options') === 'nosniff' && /sandbox/.test(file.headers.get('content-security-policy')), JSON.stringify([...file.headers]))
    const second = await download(claire, ids.message, 'photos', 1)
    check(second.status === 200 && Buffer.from(await second.arrayBuffer()).equals(jpeg(1500)), `${second.status}`)
    const missing = [(await download(claire, ids.message, 'photos', 2)).status, (await download(claire, ids.message, 'name')).status, (await download(claire, 'inconnu', 'plan')).status, (await download(claire, ids.message, 'plan', -1)).status]
    check(missing.join() === '404,404,404,400', missing.join())
    // Ni le visiteur, ni une rédactrice (elle ne lit pas les messages).
    const { link } = await claire.json('/api/cms/users', { method: 'POST', body: { name: 'Lina Roux', email: 'lina@example.com', role: 'writer' } })
    await visitor.post(link.replace(/^.*\/admin\/invite\//, '/api/cms/invite/'), { password: 'motdepasse-test-2' })
    check((await lina.signIn('lina@example.com', 'motdepasse-test-2')).status === 200, 'connexion refusée')
    const rights = [(await download(visitor, ids.message, 'plan')).status, (await download(lina, ids.message, 'plan')).status]
    check(rights.join() === '401,403', rights.join())
    // L'adresse des fichiers du site refuse ce dossier, quelle que soit la façon de l'écrire.
    const key = `_formulaires/${ids.message}/2-plan-v2.pdf`
    const direct = []
    for (const url of [`/media/${key}`, `/media/${key.replace('_formulaires', '_FORMULAIRES')}`, `/media/./${key}`, `/media/%5fformulaires/${ids.message}/2-plan-v2.pdf`]) direct.push((await visitor.get(url)).status)
    check(direct.every(status => status === 404), direct.join())
  })

  await step('refus : type déguisé, trop de fichiers, fichier trop lourd, champ obligatoire, formulaire sans fichier ; rien n\'est enregistré', async () => {
    const before = (await messages()).length
    const disguised = await sendQuote(QUOTE, [['plan', 'facture.pdf', PROGRAM]])
    check(disguised.status === 422 && /« facture\.pdf » : ce type de fichier n'est pas accepté\. Formats possibles : PDF\./.test(disguised.json.data.errors.plan), disguised.text)
    const wrong = await sendQuote(QUOTE, [['plan', 'photo.pdf', jpeg()]])
    check(wrong.status === 422 && /Formats possibles : PDF/.test(wrong.json.data.errors.plan), wrong.text)
    const many = await sendQuote(QUOTE, [1, 2, 3, 4].map(n => ['photos', `${n}.jpg`, jpeg()]))
    check(many.status === 422 && many.json.data.errors.photos === '3 fichiers au maximum.', many.text)
    const heavy = await sendQuote(QUOTE, [['photos', 'lourde.jpg', jpeg(2 * 1024 * 1024 + 10)]])
    check(heavy.status === 422 && /« lourde\.jpg » est trop lourd \(2 Mo\) : 2 Mo au maximum par fichier\./.test(heavy.json.data.errors.photos), heavy.text)
    const two = await sendQuote(QUOTE, [['plan', 'a.pdf', PDF], ['plan', 'b.pdf', PDF]])
    check(two.status === 422 && two.json.data.errors.plan === 'Un seul fichier.', two.text)
    // Les autres champs sont validés avec les fichiers : un message incomplet n'enregistre pas ses pièces jointes.
    const incomplete = await sendQuote({ ...QUOTE, email: 'pas-une-adresse' }, [['plan', 'plan.pdf', PDF]])
    check(incomplete.status === 422 && incomplete.json.data.errors.email && !incomplete.json.data.errors.plan, incomplete.text)
    // Un formulaire qui ne déclare aucun champ fichier n'en reçoit pas ; un champ inconnu est ignoré.
    const contact = await sendQuote({ name: 'Jeanne', email: 'jeanne@example.com', message: 'Bonjour, voici un fichier.', consent: true }, [['photos', 'a.jpg', jpeg()]], { form: 'contact' })
    check(contact.status === 400 && /n'accepte pas de fichier/.test(contact.json.message), contact.text)
    // Champ piège rempli : réponse normale, rien d'enregistré.
    const robot = await sendQuote(QUOTE, [['plan', 'plan.pdf', PDF]], { website: 'https://spam.example' })
    check(robot.status === 200 && robot.json.ok, robot.text)
    check((await messages()).length === before, 'un envoi refusé a été enregistré')
    // Ce que le visiteur écrit lui-même dans un champ fichier ne désigne aucun fichier du stockage.
    const forged = await sendJson({ ...QUOTE, plan: [{ key: `_formulaires/${ids.message}/2-plan-v2.pdf`, name: 'vol.pdf', type: 'application/pdf', size: 1 }] })
    check(forged.status === 200 && (await messages())[0].values.plan === null, forged.text)
    const unknown = await sendQuote(QUOTE, [['autre', 'a.jpg', jpeg()], ['name', 'b.jpg', jpeg()]])
    const [last] = await messages()
    check(unknown.status === 200 && last.values.photos === null && last.values.name === 'Jeanne Martin', JSON.stringify(last.values))
  })

  await step('page du site et écran « Messages reçus » : fichiers choisis, envoyés, listés avec un lien de téléchargement', async () => {
    const dir = path.join(config.tmpDir, 'pieces-jointes')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'terrasse.jpg'), jpeg(4000))
    fs.writeFileSync(path.join(dir, 'croquis.pdf'), PDF)
    fs.writeFileSync(path.join(dir, 'tableur.exe'), PROGRAM)
    const site = await t.newPage()
    await site.goto(B + '/devis', { waitUntil: 'networkidle0' })
    await site.type('input[name="name"]', 'Paul Lefort')
    await site.type('input[name="email"]', 'paul@example.com')
    await site.type('textarea[name="details"]', 'Une terrasse en bois.')
    // Un fichier refusé : le message du serveur s'affiche sous le champ.
    await (await site.$('input[name="plan"]')).uploadFile(path.join(dir, 'tableur.exe'))
    await clickText(site, 'button', 'Envoyer la demande')
    await site.waitForFunction(() => document.querySelector('[data-error-plan]')?.textContent.includes('n\'est pas accepté'))
    await (await site.$('input[name="plan"]')).uploadFile(path.join(dir, 'croquis.pdf'))
    await (await site.$('input[name="photos"]')).uploadFile(path.join(dir, 'terrasse.jpg'))
    await site.waitForFunction(() => document.querySelector('[data-chosen-photos]')?.textContent.includes('terrasse.jpg'))
    await clickText(site, 'button', 'Envoyer la demande')
    await says(site, 'votre demande est bien partie')
    await site.close()
    const row = (await messages()).find(m => m.values.name === 'Paul Lefort')
    check(row.values.photos[0].name === 'terrasse.jpg' && row.values.photos[0].size === 4000 && row.values.plan[0].name === 'croquis.pdf', JSON.stringify(row.values))
    ids.paul = row.id

    await page.goto(`${B}/admin/forms?message=${row.id}`, { waitUntil: 'networkidle0' })
    await says(page, 'ses pièces jointes aussi')
    const links = await until(async () => { const found = await page.$$eval('[data-submission-file]', els => els.map(a => [a.textContent.trim(), a.getAttribute('href')])); return found.length === 2 && found }, 'liens des pièces jointes')
    check(links[0][0] === 'terrasse.jpg' && links[0][1] === `/api/cms/forms/submissions/${row.id}/file?field=photos&n=0` && links[1][0] === 'croquis.pdf' && links[1][1].endsWith('field=plan&n=0'), JSON.stringify(links))
    check((await page.$eval('[data-submission-files]', el => el.innerText)).includes('4 Ko'), 'poids non affiché')
  })
  await t.shot(page, 'message-avec-pieces-jointes')

  await step('supprimer un message emporte ses pièces jointes', async () => {
    check((await download(claire, ids.paul, 'plan')).status === 200, 'pièce jointe illisible avant la suppression')
    check((await claire.del(`/api/cms/forms/submissions/${ids.paul}`)).status === 200, 'suppression refusée')
    check((await download(claire, ids.paul, 'plan')).status === 404 && !(await messages()).some(m => m.id === ids.paul), 'message encore là')
    check(sql(`select count(*) from cms_form_submissions where "values" like '%${ids.paul}%'`) === '0', 'message encore en base')
    // Conservation : un message arrivé au bout de son délai est effacé au message suivant, fichiers compris.
    sql(`update cms_form_submissions set created_at = ${Date.now() - 400 * DAY} where id = '${ids.message}'`)
    check((await sendJson(QUOTE)).status === 200, 'envoi refusé')
    await until(async () => !(await messages()).some(m => m.id === ids.message), 'ancien message effacé')
    check((await download(claire, ids.message, 'plan')).status === 404, 'pièce jointe d\'un message effacé encore servie')
  })

  // ─────────────────────────── SMS ───────────────────────────

  await step('SMS : expéditeur mal écrit refusé, puis réglé ; la vérification dit les crédits restants', async () => {
    check((await claire.json('/api/cms/workflows')).smsConfigured === false, 'SMS annoncés sans expéditeur')
    const put = values => claire.call('/api/cms/modules/brevo', { method: 'PUT', body: { values } })
    const bad = await put({ smsSender: 'Cabinet Durand' })
    check(bad.status === 400 && /Expéditeur des SMS : onze lettres ou chiffres/.test(bad.json.message), bad.text)
    const country = await put({ smsSender: 'CabDurand', smsCountry: 'FR' })
    check(country.status === 400 && /Indicatifs/.test(country.json.message), country.text)
    check((await put({ smsSender: 'CabDurand' })).status === 200, 'expéditeur refusé')
    const verify = await claire.json('/api/cms/modules/brevo/test', { method: 'POST' })
    check(verify.ok && verify.message === 'Connexion réussie au compte Brevo « Cabinet Durand ». SMS envoyés sous le nom « CabDurand » : 15 crédits restants.', JSON.stringify(verify))
    const state = await claire.json('/api/cms/workflows')
    check(state.smsConfigured === true && state.smsModule.id === 'brevo', JSON.stringify(state.smsModule))
  })

  await step('workflow « envoyer un SMS » : numéro du visiteur et numéro fixe, texte ramené à l\'alphabet des SMS, journal', async () => {
    const refused = await claire.call('/api/cms/workflows', { method: 'POST', body: { name: 'SMS', trigger: { event: 'form.submitted', types: [] }, actions: [{ kind: 'sms', to: '', body: 'Bonjour' }] } })
    check(refused.status === 400 && /au moins un numéro/.test(refused.json.message), refused.text)
    const { id } = await claire.json('/api/cms/workflows', { method: 'POST', body: { name: 'SMS à chaque devis', trigger: { event: 'form.submitted', types: ['quote'] }, actions: [{ kind: 'sms', to: '{{ fields.phone }}, 06 00 00 00 01', body: 'Devis de {{ fields.name }} : {{ fields.details }} — à rappeler 😀' }] } })
    ids.workflow = id
    const before = texts().length
    check((await sendJson({ ...QUOTE, phone: '06 12 34 56 78' })).status === 200, 'envoi refusé')
    const sent = await until(() => texts().length >= before + 2 && texts().slice(before), 'SMS envoyés')
    check(sent.map(c => c.body.recipient).join() === '33612345678,33600000001' && sent.every(c => c.key === BREVO && c.body.sender === 'CabDurand' && c.body.type === 'transactional' && c.body.unicodeEnabled === false), JSON.stringify(sent.map(c => c.body)))
    check(sent[0].body.content === 'Devis de Jeanne Martin : Une véranda de 12 m2 : "plein sud". - à rappeler', sent[0].body.content)
    const run = await until(async () => (await claire.json('/api/cms/workflow-runs')).find(r => r.workflowId === id), 'journal du workflow')
    check(run.status === 'success' && run.steps[0].kind === 'sms' && run.steps[0].detail === 'SMS envoyé à +33 6 12 34 56 78 (1 message), +33 6 00 00 00 01 (1 message)', JSON.stringify(run.steps))
  })

  await step('SMS non envoyés : pas de numéro, numéro fixe, crédits épuisés, envoi non réglé', async () => {
    const lastRun = async (after) => until(async () => { const runs = (await claire.json('/api/cms/workflow-runs')).filter(r => r.workflowId === ids.workflow); return runs.length > after && runs[0] }, 'journal du workflow')
    const count = async () => (await claire.json('/api/cms/workflow-runs')).filter(r => r.workflowId === ids.workflow).length
    const edit = to => claire.json(`/api/cms/workflows/${ids.workflow}`, { method: 'PUT', body: { name: 'SMS à chaque devis', trigger: { event: 'form.submitted', types: ['quote'] }, actions: [{ kind: 'sms', to, body: 'Devis de {{ fields.name }}' }] } })
    // Le visiteur n'a pas laissé de numéro : rien ne part, ce n'est pas un échec.
    await edit('{{ fields.phone }}')
    let n = await count(), before = texts().length
    await sendJson(QUOTE)
    let run = await lastRun(n)
    check(run.status === 'skipped' && /aucun numéro/.test(run.steps[0].detail) && texts().length === before, JSON.stringify(run.steps))
    // Un numéro fixe : pas de SMS, pas d'échec non plus.
    n = await count()
    await sendJson({ ...QUOTE, phone: '04 72 00 00 00' })
    run = await lastRun(n)
    check(run.status === 'skipped' && /\+33 4 72 00 00 00 n'est pas un numéro de portable/.test(run.steps[0].detail) && texts().length === before, JSON.stringify(run.steps))
    // Un numéro lointain saisi par un visiteur (fraude aux numéros surtaxés) : rien ne part hors des pays réglés…
    n = await count()
    await sendJson({ ...QUOTE, phone: '+881 234 567 890' })
    run = await lastRun(n)
    check(run.status === 'skipped' && /hors des pays vers lesquels ce site envoie des SMS \(indicatif \+33\)/.test(run.steps[0].detail) && texts().length === before, JSON.stringify(run.steps))
    // … et un pays ajouté aux réglages est desservi.
    await claire.json('/api/cms/modules/brevo', { method: 'PUT', body: { values: { smsCountry: '33, 32' } } })
    n = await count()
    await sendJson({ ...QUOTE, phone: '+32 470 12 34 56' })
    run = await lastRun(n)
    check(run.status === 'success' && texts().at(-1).body.recipient === '32470123456', JSON.stringify(run.steps))
    before = texts().length
    // Brevo refuse (crédits épuisés) : échec, avec sa raison ; l'autre numéro reçoit quand même le message.
    await edit('07 00 00 04 02, 06 00 00 00 01')
    n = await count()
    await sendJson(QUOTE)
    run = await lastRun(n)
    check(run.status === 'error' && /SMS envoyé à \+33 6 00 00 00 01/.test(run.steps[0].detail) && /Brevo a refusé le SMS \(400\) : Not enough SMS credits/.test(run.steps[0].detail), JSON.stringify(run.steps))
    // Expéditeur retiré : l'action est sautée et dit quoi régler.
    await claire.json('/api/cms/modules/brevo', { method: 'PUT', body: { values: { smsSender: '' } } })
    n = await count(); before = texts().length
    await sendJson(QUOTE)
    run = await lastRun(n)
    check(run.status === 'skipped' && /n'est pas configuré sur ce site/.test(run.steps[0].detail) && texts().length === before, JSON.stringify(run.steps))
    await claire.json('/api/cms/modules/brevo', { method: 'PUT', body: { values: { smsSender: 'CabDurand' } } })
    await claire.del(`/api/cms/workflows/${ids.workflow}`)
  })

  await step('éditeur de workflow : action « Envoyer un SMS », compte des messages, variable insérée dans le numéro', async () => {
    await page.goto(B + '/admin/workflows/new', { waitUntil: 'networkidle0' })
    await page.select('main select', 'form.submitted')
    await page.click('[data-add-sms]')
    await page.click('[data-sms-to]')
    await (await page.evaluateHandle(() => [...document.querySelectorAll('aside button')].find(b => b.textContent.includes('fields.phone')))).asElement().click()
    check(await page.$eval('[data-sms-to]', el => el.value) === '{{ fields.phone }}', 'variable non insérée')
    await page.type('[data-sms-body]', 'a'.repeat(200))
    await page.waitForFunction(() => document.querySelector('[data-sms-count]')?.textContent.includes('200 caractères, soit 2 SMS par numéro'))
    check(!(await page.$('[data-sms-unconfigured]')), 'alerte « non réglé » affichée alors que l\'expéditeur est réglé')
    await page.goto(B + '/admin', { waitUntil: 'networkidle0' })
  })

  // ─────────────────────────── Rendez-vous : rappel par SMS ───────────────────────────

  const settings = {
    services: [{ label: 'Suivi', duration: 30, deposit: 0, description: '' }],
    hours: { mon: OPEN, tue: OPEN, wed: OPEN, thu: OPEN, fri: OPEN, sat: OPEN, sun: OPEN },
    step: 30, buffer: 0, minNoticeHours: 12, maxAdvanceDays: 30, cancelNoticeHours: 24, reminderHours: 24, reminderSms: true,
    closed: [], location: '12 rue des Lilas, 69003 Lyon',
  }
  const D2 = parisDay(2), D3 = parisDay(3)
  const board = () => claire.json('/api/cms/appointments')
  const slots = async (date, client = visitor) => (await client.json(`/api/appointments/slots?service=suivi&from=${date}&days=1`)).days[0].slots
  const timesOf = async date => (await slots(date)).map(s => s.time)
  const book = body => visitor.call('/api/appointments', { method: 'POST', headers: { [config.ipHeader]: nextIp() }, body: { service: 'suivi', name: 'Jeanne Martin', email: 'jeanne@example.com', ...body } })
  const slotAt = async (date, time) => (await slots(date)).find(s => s.time === time)?.at

  await step('rappel par SMS : réglé dans « Rendez-vous », annoncé au visiteur, envoyé une fois au numéro de portable', async () => {
    check((await claire.call('/api/cms/modules/appointments/enabled', { method: 'PUT', body: { enabled: true } })).status === 200, 'activation refusée')
    check((await visitor.json('/api/appointments')).smsReminder === false, 'rappel par SMS annoncé avant d\'être réglé')
    const saved = await claire.json('/api/cms/appointments/settings', { method: 'PUT', body: settings })
    check(saved.reminderSms === true, JSON.stringify(saved))
    check((await visitor.json('/api/appointments')).smsReminder === true && (await board()).sms.configured === true, 'rappel par SMS non annoncé')
    const verify = await claire.json('/api/cms/modules/appointments/test', { method: 'POST' })
    check(verify.ok && verify.message.includes('Les rappels par SMS partent par Brevo.'), JSON.stringify(verify))
    // Trois rendez-vous : un portable, un fixe, pas de numéro.
    const made = []
    for (const [time, extra] of [['09:00', { phone: '06 12 34 56 78' }], ['09:30', { phone: '04 72 00 00 00', email: 'fixe@example.com' }], ['10:00', { email: 'sans@example.com' }]]) {
      const r = await book({ start: await slotAt(D3, time), ...extra })
      check(r.status === 200, `${r.status} ${r.text}`)
      made.push(new URL(r.json.manageUrl).searchParams.get('id'))
    }
    const before = texts().length, mailsBefore = mails().length
    await tick()
    check(texts().length === before, 'SMS de rappel parti trop tôt')
    // Les trois sont dans vingt heures environ, pris il y a trois jours.
    const soon = Math.ceil(Date.now() / 300_000) * 300_000 + 20 * 3_600_000
    made.forEach((id, i) => sql(`update cms_appointments set start = ${soon + i * 1_800_000}, end = ${soon + (i + 1) * 1_800_000}, created_at = ${Date.now() - 3 * DAY} where id = '${id}'`))
    check((await tick()).ok, 'tâche planifiée en échec')
    const [sms] = await until(() => texts().length > before && texts().slice(before), 'SMS de rappel')
    const when = new Intl.DateTimeFormat('fr-FR', { timeZone: PARIS, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(soon)).replace(/ 1 /, ' 1er ')
    check(texts().length === before + 1 && sms.body.recipient === '33612345678' && sms.body.sender === 'CabDurand', JSON.stringify(sms.body))
    // « û » et « ô » n'existent pas dans l'alphabet des SMS : « août » part « aout ». « é » et « à », eux, restent.
    const expected = `Cabinet Durand : rappel de votre rendez-vous ${when} à `.normalize('NFC').replace(/[ûô]/g, c => (c === 'û' ? 'u' : 'o'))
    check(sms.body.content.startsWith(expected) && sms.body.content.endsWith('(Suivi). 12 rue des Lilas, 69003 Lyon'), sms.body.content)
    // Les trois reçoivent l'e-mail de rappel ; seul le numéro de portable reçoit le SMS.
    await until(() => mails().slice(mailsBefore).filter(m => m.body.subject.startsWith('Rappel')).length === 3, 'trois e-mails de rappel')
    await tick()
    check(texts().length === before + 1, 'SMS de rappel envoyé deux fois')
  })

  await step('écran « Rendez-vous » : case du rappel par SMS, et ce qu\'il manque quand l\'envoi n\'est pas réglé', async () => {
    await page.goto(B + '/admin/appointments', { waitUntil: 'networkidle0' })
    await page.click('[data-appointments-tab="settings"]')
    check(await page.$eval('[data-settings-reminder-sms]', el => el.checked) && !(await page.$('[data-settings-sms-unconfigured]')), 'case non cochée, ou alerte affichée à tort')
    await claire.json('/api/cms/modules/brevo', { method: 'PUT', body: { values: { smsSender: '' } } })
    await page.reload({ waitUntil: 'networkidle0' })
    await page.click('[data-appointments-tab="settings"]')
    await page.waitForSelector('[data-settings-sms-unconfigured]')
    const verify = await claire.json('/api/cms/modules/appointments/test', { method: 'POST' })
    check(!verify.ok && /rappel par SMS est demandé, mais l'envoi de SMS n'est pas réglé/.test(verify.message), JSON.stringify(verify))
    check((await visitor.json('/api/appointments')).smsReminder === false, 'rappel par SMS annoncé sans envoi réglé')
    await claire.json('/api/cms/modules/brevo', { method: 'PUT', body: { values: { smsSender: 'CabDurand' } } })
  })

  // ─────────────────────────── Rendez-vous : agenda externe ───────────────────────────

  const stamp = (date, time) => `${date.replaceAll('-', '')}T${time.replace(':', '')}00`
  const host = new URL(B).host
  /** L'agenda professionnel : un rendez-vous de 10 h à 11 h dans deux jours, et ce qui ne doit rien occuper. */
  const agenda = (extra = []) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//faux//FR',
    'BEGIN:VEVENT', 'UID:dentiste@google.com', 'SUMMARY:Dentiste (privé)', `DTSTART;TZID=Europe/Paris:${stamp(D2, '10:00')}`, `DTEND;TZID=Europe/Paris:${stamp(D2, '11:00')}`, 'END:VEVENT',
    // Marqué « disponible », annulé, ou venu du site lui-même : n'occupent rien.
    'BEGIN:VEVENT', 'UID:anniversaire@google.com', `DTSTART;VALUE=DATE:${D2.replaceAll('-', '')}`, 'TRANSP:TRANSPARENT', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:annule@google.com', `DTSTART;TZID=Europe/Paris:${stamp(D2, '14:00')}`, `DTEND;TZID=Europe/Paris:${stamp(D2, '15:00')}`, 'STATUS:CANCELLED', 'END:VEVENT',
    'BEGIN:VEVENT', `UID:1f0c7a2e-0000-4000-8000-000000000000@${host}`, `DTSTART;TZID=Europe/Paris:${stamp(D2, '16:00')}`, `DTEND;TZID=Europe/Paris:${stamp(D2, '17:00')}`, 'END:VEVENT',
    ...extra, 'END:VCALENDAR'].join('\r\n')
  const setAgenda = patch => fetch(`${M}/agenda/_regler`, { method: 'POST', body: JSON.stringify(patch) })
  const setUrl = secrets => claire.call('/api/cms/modules/appointments', { method: 'PUT', body: { secrets } })
  const reread = () => claire.json('/api/cms/appointments/calendars', { method: 'POST' })

  await step('agenda externe : adresse contrôlée, enregistrée chiffrée et jamais renvoyée ; ses moments occupés ne sont plus proposés', async () => {
    const free = await timesOf(D2)
    check(free.includes('10:00') && free.includes('10:30') && free.length === 14, free.join())
    check((await board()).calendars.sources.length === 0, 'agenda annoncé sans adresse')
    const bad = await setUrl({ calendarUrl: 'mon agenda Google' })
    check(bad.status === 400 && /collez l'adresse de l'agenda au format iCal/.test(bad.json.message), bad.text)
    await setAgenda({ pro: { ics: agenda(), status: 200, delay: 0 } })
    const saved = await setUrl({ calendarUrl: `${M}/agenda/pro.ics?jeton=secret-de-l-agenda` })
    check(saved.status === 200, saved.text)
    const state = await claire.get('/api/cms/modules/appointments')
    const setting = state.json.settings.find(s => s.key === 'calendarUrl')
    check(setting.saved && setting.value === undefined && !state.text.includes('secret-de-l-agenda') && !state.text.includes('/agenda/pro.ics'), state.text)
    check(!sql('select secrets from cms_module_settings where module = \'appointments\'').includes('secret-de-l-agenda'), 'adresse de l\'agenda en clair dans la base')
    // Le premier affichage de l'écran lit l'agenda.
    const { calendars } = await board()
    check(calendars.sources.length === 1 && calendars.sources[0].ok && calendars.sources[0].host === new URL(M).host && calendars.sources[0].busy === 1 && calendars.sources[0].events === 1, JSON.stringify(calendars))
    check(!JSON.stringify(calendars).includes('Dentiste') && !sql('select value from cms_settings where key = \'appointments-calendars\'').includes('Dentiste'), 'titre d\'un événement gardé')
    const left = await timesOf(D2)
    // 10 h et 10 h 30 sont pris par l'agenda ; le rendez-vous annulé (14 h), la journée « disponible » et l'événement venu du site (16 h) n'occupent rien.
    check(!left.includes('10:00') && !left.includes('10:30') && left.includes('09:30') && left.includes('11:00') && left.includes('14:00') && left.includes('16:00') && left.length === 12, left.join())
    const verify = await claire.json('/api/cms/modules/appointments/test', { method: 'POST' })
    check(verify.ok && verify.message.includes('Agenda externe lu : 1 moment occupé dans les 30 prochains jours.'), JSON.stringify(verify))
  })

  await step('réservation sur un moment occupé de l\'agenda : refusée au visiteur, permise au professionnel', async () => {
    const start = new Date(Date.parse(await slotAt(D2, '09:30')) + 30 * 60_000).toISOString()
    const r = await book({ start })
    check(r.status === 409 && /vient d'être pris/.test(r.json.message), `${r.status} ${r.text}`)
    // Dans le back-office, l'agenda ne retient pas : le professionnel y note souvent lui-même ce qu'il saisit ici.
    const staff = (await claire.json(`/api/cms/appointments/slots?service=suivi&date=${D2}`)).slots.map(s => s.time)
    check(staff.includes('10:00'), staff.join())
    const entered = await claire.call('/api/cms/appointments', { method: 'POST', body: { service: 'suivi', start, name: 'Henri Blanc', email: 'henri@example.com' } })
    check(entered.status === 200, `${entered.status} ${entered.text}`)
  })

  await step('l\'agenda n\'est pas relu à chaque affichage ; il l\'est quand il date, et avant une réservation', async () => {
    const reads = agendaReads()
    await timesOf(D2); await timesOf(D3); await board()
    check(agendaReads() === reads, `agenda relu ${agendaReads() - reads} fois pour trois affichages`)
    // Un nouvel événement dans l'agenda : vu à la lecture suivante (ici, on vieillit la dernière de onze minutes).
    await setAgenda({ pro: { ics: agenda(['BEGIN:VEVENT', 'UID:reunion@google.com', `DTSTART;TZID=Europe/Paris:${stamp(D2, '15:00')}`, 'DURATION:PT1H', 'RRULE:FREQ=DAILY;COUNT=2', 'END:VEVENT']) } })
    const age = minutes => sql(`update cms_settings set value = json_set(value, '$.checkedAt', ${Date.now() - minutes * 60_000}) where key = 'appointments-calendars'`)
    age(11)
    const now = await timesOf(D2)
    check(agendaReads() === reads + 1 && !now.includes('15:00') && !now.includes('15:30') && now.includes('14:30'), `${agendaReads() - reads} lecture(s) ; ${now.join()}`)
    // La série se répète le lendemain.
    check(!(await timesOf(D3)).includes('15:00'), 'occurrence du lendemain proposée')
    // Trois minutes : assez frais pour afficher, relu avant d'enregistrer une réservation.
    age(3)
    await timesOf(D2)
    check(agendaReads() === reads + 1, 'agenda relu pour un affichage alors qu\'il a trois minutes')
    const r = await book({ start: await slotAt(D2, '11:00'), email: 'onze@example.com' })
    check(r.status === 200 && agendaReads() === reads + 2, `${r.status} ; ${agendaReads() - reads} lecture(s)`)
    // La tâche planifiée le relit quand il date, pour que les visiteurs n'aient pas à l'attendre.
    age(11)
    await tick()
    check(agendaReads() === reads + 3, 'agenda non relu par la tâche planifiée')
  })

  await step('agenda illisible : ce qu\'on savait de lui est gardé, l\'écran et la vérification disent pourquoi', async () => {
    await setAgenda({ pro: { status: 404 } })
    let state = await reread()
    check(state.sources[0].ok === false && /L'agenda a répondu 404 : cette adresse n'existe plus/.test(state.sources[0].detail) && state.sources[0].busy === 3 && state.sources[0].readAt, JSON.stringify(state))
    check(!(await timesOf(D2)).includes('10:00'), 'créneau rendu parce que l\'agenda est en panne')
    const verify = await claire.json('/api/cms/modules/appointments/test', { method: 'POST' })
    check(!verify.ok && verify.message.startsWith(`Agenda externe (${new URL(M).host}) : L'agenda a répondu 404`), JSON.stringify(verify))
    // Un second agenda, dont l'adresse renvoie une page (connexion demandée) et non un agenda. Ce qu'on savait du premier reste retenu.
    await setUrl({ calendarUrl2: `${M}/agenda/page` })
    state = await reread()
    check(state.sources.length === 2 && state.sources[1].ok === false && /ne renvoie pas un agenda au format iCal/.test(state.sources[1].detail) && state.sources[1].readAt === null && state.sources[0].busy === 3, JSON.stringify(state))
    await setUrl({ calendarUrl2: null })
    await setAgenda({ pro: { status: 200 } })
    state = await reread()
    check(state.sources.length === 1 && state.sources[0].ok, JSON.stringify(state))

    await page.goto(B + '/admin/appointments', { waitUntil: 'networkidle0' })
    await page.click('[data-appointments-tab="settings"]')
    const card = await page.$eval('[data-appointments-calendars]', el => el.innerText.replace(/\s+/g, ' '))
    check(card.includes('Lu') && card.includes(new URL(M).host) && card.includes('3 moments occupés dans les 30 prochains jours') && card.includes('Changer ou retirer l\'adresse d\'un agenda'), card)
    await setAgenda({ pro: { status: 500 } })
    await page.click('[data-calendars-reread]')
    await page.waitForSelector('[data-calendar][data-ok="false"]')
    check((await page.$eval('[data-calendar]', el => el.innerText)).includes('L\'agenda a répondu 500.'), 'raison non affichée')
    await setAgenda({ pro: { status: 200 } })
  })
  await t.shot(page, 'agenda-externe')

  await step('adresse retirée : l\'agenda n\'est plus pris en compte, et plus rien n\'en est gardé', async () => {
    check((await setUrl({ calendarUrl: null })).status === 200, 'retrait refusé')
    const d = await board()
    check(d.calendars.sources.length === 0, JSON.stringify(d.calendars))
    const back = await timesOf(D2)
    // 10 h est pris par le rendez-vous saisi dans le back-office, 11 h par celui du visiteur ; 10 h 30 et 15 h sont libres à nouveau.
    check(back.includes('10:30') && back.includes('15:00') && !back.includes('10:00') && !back.includes('11:00'), back.join())
    check(sql('select count(*) from cms_settings where key = \'appointments-calendars\'') === '0', 'moments occupés gardés après le retrait')
    // Droits : les réglages et la relecture sont réservés à l'administrateur.
    const rights = [(await lina.call('/api/cms/appointments/calendars', { method: 'POST' })).status, (await visitor.call('/api/cms/appointments/calendars', { method: 'POST' })).status]
    check(rights.join() === '403,401', rights.join())
  })
}

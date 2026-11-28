/**
 * Lecture d'un agenda au format iCalendar (RFC 5545) : les moments occupés d'un agenda extérieur (Google Agenda,
 * Outlook, Apple), pour que le module `appointments` ne propose pas de rendez-vous par-dessus. Sans dépendance.
 *
 * ── Les choix ──
 * - **On ne garde que des moments occupés** (début, fin) : ni titre, ni lieu, ni participants. Ce qui est lu dans
 *   l'agenda personnel de quelqu'un ne se retrouve ni en base ni à l'écran.
 * - **Un événement marqué « disponible »** (`TRANSP:TRANSPARENT`) ou annulé n'occupe rien : c'est ainsi qu'un agenda
 *   distingue un anniversaire d'un rendez-vous.
 * - **Les événements répétés sont déroulés** sur la période demandée seulement : chaque jour, chaque semaine (avec
 *   ses jours), chaque mois (le 15, le 2e mardi, le dernier vendredi), chaque année, avec leurs exceptions. Une règle
 *   plus rare, que ce fichier ne sait pas dérouler, est comptée dans `ignored` : seule sa première date est retenue.
 * - **Les heures suivent le fuseau de l'événement** (`TZID`), y compris les noms de fuseau de Windows qu'écrit
 *   Outlook ; une heure sans fuseau, ou une journée entière, est lue à l'heure du site.
 */

export type IcsBusy = { start: number; end: number }

export type IcsOptions = {
  /** Période utile (instants) : seuls les moments qui la touchent sont renvoyés. */
  from: number
  to: number
  /** Fuseau du site : celui des journées entières et des heures sans fuseau. */
  timeZone: string
  /** Hôte du site : ses propres rendez-vous (`UID:…@hôte`), revenus par un agenda qui y est abonné, sont laissés de côté. */
  ownHost?: string
}

export type IcsResult = {
  /** Moments occupés, dans l'ordre, fusionnés quand ils se touchent. */
  busy: IcsBusy[]
  /** Événements de l'agenda qui occupent du temps (répétés ou non), toutes dates confondues. */
  events: number
  /** Événements répétés selon une règle que ce fichier ne sait pas dérouler. */
  ignored: number
}

/** Levée quand le texte reçu n'est pas un agenda : une page de connexion, une adresse mal recopiée. */
export class NotACalendarError extends Error {
  constructor() {
    super('Ce n\'est pas un agenda au format iCal.')
    this.name = 'NotACalendarError'
  }
}

const DAY = 86_400_000
const MINUTE = 60_000
/** Occurrences examinées au plus pour un événement répété : assez pour dix ans de rendez-vous quotidiens. */
const MAX_STEPS = 4000

type Wall = { y: number; m: number; d: number; h: number; mi: number }
type IcsTime = { wall: Wall; zone: string; allDay: boolean }

// ───────────────────────── Fuseaux ─────────────────────────

/** Noms de fuseau écrits par Outlook et Exchange (ceux de Windows) → identifiants habituels. Les plus courants. */
const WINDOWS_ZONES: Record<string, string> = {
  'Romance Standard Time': 'Europe/Paris', 'W. Europe Standard Time': 'Europe/Berlin', 'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw', 'GMT Standard Time': 'Europe/London', 'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'E. Europe Standard Time': 'Europe/Chisinau', 'FLE Standard Time': 'Europe/Helsinki', 'GTB Standard Time': 'Europe/Bucharest',
  'Russian Standard Time': 'Europe/Moscow', 'Turkey Standard Time': 'Europe/Istanbul', 'Israel Standard Time': 'Asia/Jerusalem',
  'Morocco Standard Time': 'Africa/Casablanca', 'W. Central Africa Standard Time': 'Africa/Lagos', 'South Africa Standard Time': 'Africa/Johannesburg',
  'Egypt Standard Time': 'Africa/Cairo', 'Arabian Standard Time': 'Asia/Dubai', 'Arab Standard Time': 'Asia/Riyadh',
  'Mauritius Standard Time': 'Indian/Mauritius', 'India Standard Time': 'Asia/Kolkata', 'SE Asia Standard Time': 'Asia/Bangkok',
  'China Standard Time': 'Asia/Shanghai', 'Singapore Standard Time': 'Asia/Singapore', 'Tokyo Standard Time': 'Asia/Tokyo',
  'AUS Eastern Standard Time': 'Australia/Sydney', 'New Zealand Standard Time': 'Pacific/Auckland', 'Central Pacific Standard Time': 'Pacific/Noumea',
  'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver',
  'Pacific Standard Time': 'America/Los_Angeles', 'Atlantic Standard Time': 'America/Halifax', 'SA Eastern Standard Time': 'America/Cayenne',
  'SA Western Standard Time': 'America/La_Paz', 'E. South America Standard Time': 'America/Sao_Paulo', 'Argentina Standard Time': 'America/Buenos_Aires',
  'UTC': 'UTC', 'Coordinated Universal Time': 'UTC',
}

const formatters = new Map<string, Intl.DateTimeFormat | null>()
/** Le formateur d'un fuseau, construit une fois ; null si le moteur ne connaît pas ce fuseau. */
function formatterOf(zone: string) {
  if (!formatters.has(zone)) {
    try { formatters.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })) }
    catch { formatters.set(zone, null) }
  }
  return formatters.get(zone)!
}

/** Fuseau d'une heure de l'agenda : celui qu'elle nomme s'il est connu, sinon celui du site. */
function resolveZone(tzid: string | undefined, fallback: string) {
  const name = (tzid ?? '').replace(/^"|"$/g, '').trim()
  if (!name) return fallback
  // « /freeassociation.sourceforge.net/Europe/Paris » : certains agendas préfixent l'identifiant.
  const tail = /([A-Za-z_]+\/[A-Za-z_+-]+(?:\/[A-Za-z_+-]+)?)$/.exec(name)?.[1]
  for (const candidate of [name, WINDOWS_ZONES[name], tail]) if (candidate && formatterOf(candidate)) return candidate
  return fallback
}

/** Décalage du fuseau à cet instant, en millisecondes (heure du fuseau − heure universelle). */
function zoneOffset(instant: number, zone: string) {
  if (zone === 'UTC') return 0
  const parts = formatterOf(zone)?.formatToParts(new Date(instant))
  if (!parts) return 0
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value)
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - Math.floor(instant / 1000) * 1000
}

/**
 * L'instant d'une date et d'une heure lues dans un fuseau. Une heure qui n'existe pas (nuit du passage à l'heure
 * d'été) est décalée d'une heure plutôt que refusée : un agenda ne doit pas devenir illisible pour si peu.
 */
function toInstant(w: Wall, zone: string) {
  const guess = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi)
  if (zone === 'UTC') return guess
  const first = guess - zoneOffset(guess, zone)
  return guess - zoneOffset(first, zone)
}

// ───────────────────────── Dates sans heure ─────────────────────────

/** Numéro d'un jour du calendrier (jours depuis le 1er janvier 1970), et retour. */
const dayNumber = (y: number, m: number, d: number) => Math.round(Date.UTC(y, m - 1, d) / DAY)
const fromDayNumber = (n: number) => { const at = new Date(n * DAY); return { y: at.getUTCFullYear(), m: at.getUTCMonth() + 1, d: at.getUTCDate() } }
/** Jour de la semaine : 0 lundi … 6 dimanche. */
const weekdayOf = (n: number) => (((n + 3) % 7) + 7) % 7
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']

// ───────────────────────── Lignes ─────────────────────────

type Line = { name: string; params: Record<string, string>; value: string }

/** « DTSTART;TZID=Europe/Paris:20261203T093000 » → nom, paramètres, valeur. Un « : » entre guillemets n'est pas la séparation. */
function parseLine(line: string): Line | null {
  let end = -1, quoted = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '"') quoted = !quoted
    else if (c === ':' && !quoted) { end = i; break }
  }
  if (end < 1) return null
  const head = line.slice(0, end)
  const parts: string[] = []
  let current = ''
  quoted = false
  for (const c of head) {
    if (c === '"') quoted = !quoted
    if (c === ';' && !quoted) { parts.push(current); current = '' }
    else current += c
  }
  parts.push(current)
  const params: Record<string, string> = {}
  for (const part of parts.slice(1)) {
    const eq = part.indexOf('=')
    if (eq > 0) params[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1)
  }
  return { name: parts[0]!.toUpperCase(), params, value: line.slice(end + 1).trim() }
}

function parseTime(value: string, params: Record<string, string>, siteZone: string): IcsTime | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(?:\d{2})?(Z)?)?$/.exec(value)
  if (!m) return null
  const wall = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]), h: Number(m[4] ?? 0), mi: Number(m[5] ?? 0) }
  if (wall.m < 1 || wall.m > 12 || wall.d < 1 || wall.d > 31 || wall.h > 23 || wall.mi > 59) return null
  if (m[4] === undefined) return { wall, zone: siteZone, allDay: true }
  return { wall, zone: m[6] ? 'UTC' : resolveZone(params.TZID, siteZone), allDay: false }
}

/** « PT1H30M », « P1D », « P2W » → millisecondes ; null si illisible ou négative. */
function parseDuration(value: string) {
  const m = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value)
  if (!m) return null
  return Number(m[1] ?? 0) * 7 * DAY + Number(m[2] ?? 0) * DAY + Number(m[3] ?? 0) * 3_600_000 + Number(m[4] ?? 0) * MINUTE + Number(m[5] ?? 0) * 1000
}

// ───────────────────────── Répétitions ─────────────────────────

type Rule = {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'
  interval: number
  count?: number
  /** Dernier instant possible d'une occurrence. */
  until?: number
  /** Jours de la semaine ; `n` : rang dans le mois (2 : le deuxième, -1 : le dernier, 0 : tous). */
  byDay: { n: number; day: number }[]
  byMonthDay: number[]
  byMonth: number[]
  bySetPos: number[]
  /** Premier jour de la semaine (0 lundi). */
  weekStart: number
}

/** Une règle de répétition, ou null si elle sort de ce que ce fichier sait dérouler. */
function parseRule(value: string, zone: string): Rule | null {
  const parts: Record<string, string> = {}
  for (const piece of value.split(';')) {
    const eq = piece.indexOf('=')
    if (eq > 0) parts[piece.slice(0, eq).toUpperCase()] = piece.slice(eq + 1).toUpperCase()
  }
  const freq = parts.FREQ
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') return null
  if (['BYWEEKNO', 'BYYEARDAY', 'BYHOUR', 'BYMINUTE', 'BYSECOND'].some(key => parts[key] !== undefined)) return null
  const numbers = (text: string | undefined) => (text ? text.split(',').map(Number) : [])
  const interval = Number(parts.INTERVAL ?? 1)
  const count = parts.COUNT === undefined ? undefined : Number(parts.COUNT)
  const byDay: Rule['byDay'] = []
  for (const item of parts.BYDAY ? parts.BYDAY.split(',') : []) {
    const m = /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/.exec(item)
    if (!m) return null
    byDay.push({ n: Number(m[1] ?? 0), day: WEEKDAY_CODES.indexOf(m[2]!) })
  }
  const rule: Rule = {
    freq, interval, count, byDay,
    byMonthDay: numbers(parts.BYMONTHDAY), byMonth: numbers(parts.BYMONTH), bySetPos: numbers(parts.BYSETPOS),
    weekStart: Math.max(0, WEEKDAY_CODES.indexOf(parts.WKST ?? 'MO')),
  }
  if (!Number.isInteger(interval) || interval < 1 || interval > 1000) return null
  if (count !== undefined && (!Number.isInteger(count) || count < 1)) return null
  if ([...rule.byMonthDay, ...rule.byMonth, ...rule.bySetPos].some(n => !Number.isInteger(n) || n === 0)) return null
  // Un rang dans la semaine n'a pas de sens ; un tri de positions non plus, hors du mois et de l'année.
  if ((freq === 'DAILY' || freq === 'WEEKLY') && (byDay.some(b => b.n) || rule.bySetPos.length)) return null
  if (parts.UNTIL) {
    const until = parseTime(parts.UNTIL, {}, zone)
    if (!until) return null
    // Une date sans heure vaut jusqu'à la fin de ce jour-là.
    rule.until = until.allDay ? toInstant({ ...until.wall, h: 23, mi: 59 }, zone) : toInstant(until.wall, until.zone)
  }
  return rule
}

const pick = (sorted: number[], positions: number[]) => (positions.length
  ? [...new Set(positions.map(p => sorted[p > 0 ? p - 1 : sorted.length + p]).filter((n): n is number => n !== undefined))].sort((a, b) => a - b)
  : sorted)

/** Les jours d'un mois que désigne la règle (numéros de jour, dans l'ordre) ; `defaultDay` : le jour du premier événement. */
function monthDays(y: number, m: number, rule: Rule, defaultDay: number) {
  const length = daysInMonth(y, m)
  const first = dayNumber(y, m, 1)
  let days: number[] | null = null
  if (rule.byMonthDay.length) days = rule.byMonthDay.map(n => (n > 0 ? n : length + n + 1)).filter(n => n >= 1 && n <= length)
  if (rule.byDay.length) {
    const matching: number[] = []
    for (const { n, day } of rule.byDay) {
      const all: number[] = []
      for (let d = 1; d <= length; d++) if (weekdayOf(first + d - 1) === day) all.push(d)
      if (!n) matching.push(...all)
      else { const one = all[n > 0 ? n - 1 : all.length + n]; if (one !== undefined) matching.push(one) }
    }
    days = days ? days.filter(d => matching.includes(d)) : matching
  }
  days ??= defaultDay <= length ? [defaultDay] : []
  return [...new Set(days)].sort((a, b) => a - b).map(d => first + d - 1)
}

/**
 * Les jours des occurrences d'un événement répété, dans l'ordre, à partir du premier. `hint` : un jour avant lequel
 * rien n'intéresse l'appelant ; sans `COUNT`, la suite commence près de lui plutôt qu'au premier événement.
 */
function* ruleDays(start: Wall, rule: Rule, hint: number): Generator<number> {
  const first = dayNumber(start.y, start.m, start.d)
  const jump = rule.count === undefined
  const monthOk = (day: number) => !rule.byMonth.length || rule.byMonth.includes(fromDayNumber(day).m)
  if (rule.freq === 'DAILY') {
    let day = first
    if (jump && hint > first) day += Math.floor((hint - first) / rule.interval) * rule.interval
    const weekdays = rule.byDay.map(b => b.day)
    for (let guard = 0; guard < MAX_STEPS * 8; guard++, day += rule.interval) {
      if (weekdays.length && !weekdays.includes(weekdayOf(day))) continue
      if (rule.byMonthDay.length && !rule.byMonthDay.includes(fromDayNumber(day).d)) continue
      if (monthOk(day)) yield day
    }
  }
  else if (rule.freq === 'WEEKLY') {
    const offsets = [...new Set((rule.byDay.length ? rule.byDay.map(b => b.day) : [weekdayOf(first)]).map(day => (day - rule.weekStart + 7) % 7))].sort((a, b) => a - b)
    let week = first - ((weekdayOf(first) - rule.weekStart + 7) % 7)
    const span = 7 * rule.interval
    if (jump && hint > week) week += Math.floor((hint - week) / span) * span
    for (let guard = 0; guard < MAX_STEPS * 2; guard++, week += span)
      for (const offset of offsets) if (week + offset >= first && monthOk(week + offset)) yield week + offset
  }
  else if (rule.freq === 'MONTHLY') {
    let index = start.y * 12 + start.m - 1
    const at = fromDayNumber(Math.max(hint, first))
    if (jump) index += Math.floor(Math.max(0, at.y * 12 + at.m - 1 - index) / rule.interval) * rule.interval
    for (let guard = 0; guard < MAX_STEPS * 2; guard++, index += rule.interval) {
      const y = Math.floor(index / 12), m = index % 12 + 1
      if (rule.byMonth.length && !rule.byMonth.includes(m)) continue
      for (const day of pick(monthDays(y, m, rule, start.d), rule.bySetPos)) if (day >= first) yield day
    }
  }
  else {
    let year = start.y
    if (jump) year += Math.floor(Math.max(0, fromDayNumber(Math.max(hint, first)).y - year) / rule.interval) * rule.interval
    const months = rule.byMonth.length ? [...new Set(rule.byMonth)].filter(m => m >= 1 && m <= 12).sort((a, b) => a - b) : [start.m]
    for (let guard = 0; guard < MAX_STEPS; guard++, year += rule.interval) {
      const days = months.flatMap(m => monthDays(year, m, rule, start.d))
      for (const day of pick(days, rule.bySetPos)) if (day >= first) yield day
    }
  }
}

// ───────────────────────── Événements ─────────────────────────

type RawEvent = {
  uid: string
  start?: IcsTime
  end?: IcsTime
  duration?: number | null
  rule?: string
  /** Occurrences retirées de la série (instants de début). */
  excluded: number[]
  /** Cet événement remplace l'occurrence de la série qui commençait à cet instant. */
  replaces?: number
  free: boolean
}

function readEvents(text: string, siteZone: string): RawEvent[] {
  if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 2000))) throw new NotACalendarError()
  const events: RawEvent[] = []
  let current: RawEvent | null = null
  /** Dans un bloc imbriqué (une alarme) : ses lignes ne décrivent pas l'événement. */
  let nested = 0
  // Une ligne longue se poursuit sur la suivante, qui commence par une espace ou une tabulation.
  for (const line of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    if (!current) {
      if (/^BEGIN:VEVENT\s*$/i.test(line)) { current = { uid: '', excluded: [], free: false }; nested = 0 }
      continue
    }
    if (/^BEGIN:/i.test(line)) { nested++; continue }
    if (/^END:/i.test(line)) {
      if (nested) { nested--; continue }
      events.push(current)
      current = null
      continue
    }
    if (nested || !/^(UID|DTSTART|DTEND|DURATION|RRULE|EXDATE|RECURRENCE-ID|STATUS|TRANSP)[;:]/i.test(line)) continue
    const parsed = parseLine(line)
    if (!parsed) continue
    const { name, params, value } = parsed
    const instant = (text: string) => { const t = parseTime(text, params, siteZone); return t ? toInstant(t.wall, t.zone) : null }
    if (name === 'UID') current.uid = value
    else if (name === 'DTSTART') current.start = parseTime(value, params, siteZone) ?? undefined
    else if (name === 'DTEND') current.end = parseTime(value, params, siteZone) ?? undefined
    else if (name === 'DURATION') current.duration = parseDuration(value)
    else if (name === 'RRULE') current.rule = value
    else if (name === 'EXDATE') for (const item of value.split(',')) { const at = instant(item.trim()); if (at !== null) current.excluded.push(at) }
    else if (name === 'RECURRENCE-ID') current.replaces = instant(value) ?? undefined
    else if (name === 'STATUS') current.free ||= value.toUpperCase() === 'CANCELLED'
    else if (name === 'TRANSP') current.free ||= value.toUpperCase() === 'TRANSPARENT'
  }
  return events
}

/**
 * L'adresse d'un agenda telle qu'on la colle : « webcal://… » (lien « s'abonner ») désigne la même adresse en
 * https. Null si ce n'est pas une adresse.
 */
export function calendarAddress(input: string): URL | null {
  const text = input.trim().replace(/^webcals?:\/\//i, 'https://')
  return /^https?:\/\/\S+$/i.test(text) && URL.canParse(text) ? new URL(text) : null
}

/** Fusionne les moments qui se chevauchent ou se touchent. */
export function mergeBusy(list: IcsBusy[]): IcsBusy[] {
  const out: IcsBusy[] = []
  for (const b of [...list].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1)
    if (last && b.start <= last.end) last.end = Math.max(last.end, b.end)
    else out.push({ ...b })
  }
  return out
}

/** Les moments occupés d'un agenda iCalendar sur une période. Lève `NotACalendarError` si le texte n'en est pas un. */
export function icsBusy(text: string, options: IcsOptions): IcsResult {
  const { from, to, timeZone } = options
  const events = readEvents(text, timeZone)
  const own = options.ownHost ? `@${options.ownHost.toLowerCase()}` : null
  // Une occurrence déplacée ou annulée est décrite par un événement à part, qui remplace celle de la série.
  const replaced = new Map<string, number[]>()
  for (const e of events) if (e.replaces !== undefined) replaced.set(e.uid, [...(replaced.get(e.uid) ?? []), e.replaces])

  const busy: IcsBusy[] = []
  let counted = 0, ignored = 0
  const keep = (start: number, end: number) => { if (end > from && start < to) busy.push({ start, end }) }

  for (const e of events) {
    if (!e.start || (own && e.uid.toLowerCase().endsWith(own))) continue
    const { wall, zone, allDay } = e.start
    const startAt = toInstant(wall, zone)
    const firstDay = dayNumber(wall.y, wall.m, wall.d)
    // Durée : en jours pour une journée entière (un jour dure 23 ou 25 heures aux changements d'heure), sinon en millisecondes.
    const days = allDay ? Math.max(1, e.end ? dayNumber(e.end.wall.y, e.end.wall.m, e.end.wall.d) - firstDay : Math.round((e.duration ?? DAY) / DAY)) : 0
    const length = allDay ? 0 : e.end ? toInstant(e.end.wall, e.end.zone) - startAt : e.duration ?? 0
    if (!allDay && !(length > 0)) continue
    const endOf = (day: number, at: number) => (allDay ? toInstant({ ...fromDayNumber(day + days), h: 0, mi: 0 }, zone) : at + length)
    if (!e.free) counted++

    const rule = e.rule && e.replaces === undefined ? parseRule(e.rule, zone) : null
    if (e.rule && e.replaces === undefined && !rule) ignored++
    if (!rule) {
      if (!e.free) keep(startAt, endOf(firstDay, startAt))
      continue
    }
    if (e.free) continue
    const skipped = new Set([...e.excluded, ...(replaced.get(e.uid) ?? [])])
    const span = allDay ? days : Math.ceil(length / DAY)
    // Deux jours de marge : un instant et un jour du calendrier ne coïncident pas d'un fuseau à l'autre.
    const hint = Math.floor(from / DAY) - span - 2
    let n = 0
    for (const day of ruleDays(wall, rule, hint)) {
      if (++n > (rule.count ?? MAX_STEPS)) break
      // Bien avant la période (une série limitée par `COUNT` se compte depuis son début) : rien à calculer.
      if (day < hint) continue
      const at = day === firstDay ? startAt : toInstant({ ...fromDayNumber(day), h: wall.h, mi: wall.mi }, zone)
      if ((rule.until !== undefined && at > rule.until) || at >= to) break
      if (!skipped.has(at)) keep(at, endOf(day, at))
    }
  }
  return { busy: mergeBusy(busy), events: counted, ignored }
}

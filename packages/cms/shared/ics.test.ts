import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NotACalendarError, calendarAddress, icsBusy, mergeBusy } from './ics.ts'

const PARIS = 'Europe/Paris'
const at = (iso: string) => Date.parse(iso)
/** Décembre 2026 (heure d'hiver à Paris : UTC+1). */
const DECEMBER = { from: at('2026-12-01T00:00:00Z'), to: at('2027-01-01T00:00:00Z'), timeZone: PARIS }
const calendar = (...events: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//FR', ...events.flatMap(e => ['BEGIN:VEVENT', ...e.split('\n'), 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n')
const spans = (text: string, options = DECEMBER) => icsBusy(text, options).busy.map(b => `${new Date(b.start).toISOString().slice(0, 16)} → ${new Date(b.end).toISOString().slice(0, 16)}`)

test('heure universelle, heure d\'un fuseau, heure sans fuseau (celle du site)', () => {
  assert.deepEqual(spans(calendar(
    'UID:a\nDTSTART:20261203T083000Z\nDTEND:20261203T093000Z',
    'UID:b\nDTSTART;TZID=Europe/Paris:20261204T140000\nDTEND;TZID=Europe/Paris:20261204T150000',
    'UID:c\nDTSTART:20261207T100000\nDURATION:PT45M',
    'UID:d\nDTSTART;TZID=America/New_York:20261208T090000\nDTEND;TZID=America/New_York:20261208T100000',
  )), ['2026-12-03T08:30 → 2026-12-03T09:30', '2026-12-04T13:00 → 2026-12-04T14:00', '2026-12-07T09:00 → 2026-12-07T09:45', '2026-12-08T14:00 → 2026-12-08T15:00'])
})

test('fuseau écrit par Outlook (nom de Windows, entre guillemets) ; fuseau inconnu : heure du site', () => {
  assert.deepEqual(spans(calendar(
    'UID:a\nDTSTART;TZID="Romance Standard Time":20261203T093000\nDTEND;TZID="Romance Standard Time":20261203T103000',
    'UID:b\nDTSTART;TZID="(UTC+01:00) Bruxelles, Paris":20261204T093000\nDTEND;TZID="(UTC+01:00) Bruxelles, Paris":20261204T100000',
    'UID:c\nDTSTART;TZID=GMT Standard Time:20261207T093000\nDTEND;TZID=GMT Standard Time:20261207T100000',
  )), ['2026-12-03T08:30 → 2026-12-03T09:30', '2026-12-04T08:30 → 2026-12-04T09:00', '2026-12-07T09:30 → 2026-12-07T10:00'])
})

test('journée entière : de minuit à minuit, à l\'heure du site ; plusieurs jours', () => {
  assert.deepEqual(spans(calendar(
    'UID:a\nDTSTART;VALUE=DATE:20261210\nDTEND;VALUE=DATE:20261211',
    'UID:b\nDTSTART;VALUE=DATE:20261224\nDTEND;VALUE=DATE:20261227',
    'UID:c\nDTSTART;VALUE=DATE:20261215',
  )), ['2026-12-09T23:00 → 2026-12-10T23:00', '2026-12-14T23:00 → 2026-12-15T23:00', '2026-12-23T23:00 → 2026-12-26T23:00'])
})

test('disponible, annulé, sans durée : n\'occupent rien', () => {
  const result = icsBusy(calendar(
    'UID:a\nDTSTART:20261203T083000Z\nDTEND:20261203T093000Z\nTRANSP:TRANSPARENT',
    'UID:b\nDTSTART:20261204T083000Z\nDTEND:20261204T093000Z\nSTATUS:CANCELLED',
    'UID:c\nDTSTART:20261205T083000Z',
    'UID:d\nDTSTART:20261206T083000Z\nDTEND:20261206T093000Z\nTRANSP:OPAQUE\nSTATUS:CONFIRMED',
  ), DECEMBER)
  assert.deepEqual(result.busy, [{ start: at('2026-12-06T08:30:00Z'), end: at('2026-12-06T09:30:00Z') }])
  assert.equal(result.events, 1)
})

test('hors de la période : laissé de côté ; à cheval : gardé', () => {
  assert.deepEqual(spans(calendar(
    'UID:a\nDTSTART:20261103T083000Z\nDTEND:20261103T093000Z',
    'UID:b\nDTSTART:20261130T230000Z\nDTEND:20261201T010000Z',
    'UID:c\nDTSTART:20270102T083000Z\nDTEND:20270102T093000Z',
  )), ['2026-11-30T23:00 → 2026-12-01T01:00'])
})

test('lignes repliées, alarme imbriquée, texte libre contenant « : » et « ; »', () => {
  const text = [
    'BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:a', 'SUMMARY:Réunion : point ; suite', 'DTSTART;TZID=Europe/Pa', ' ris:20261203T093000',
    'DTEND;TZID=Europe/Paris:20261203T1', '\t03000', 'BEGIN:VALARM', 'TRIGGER:-PT15M', 'DURATION:PT5M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR',
  ].join('\n')
  assert.deepEqual(spans(text), ['2026-12-03T08:30 → 2026-12-03T09:30'])
})

test('chaque semaine, certains jours, avec une fin, une exception et une occurrence déplacée', () => {
  assert.deepEqual(spans(calendar(
    // Mardi et jeudi à 9 h, depuis octobre, jusqu'au 17 décembre ; le 8 est retiré, le 10 déplacé à 15 h.
    'UID:serie\nDTSTART;TZID=Europe/Paris:20261006T090000\nDTEND;TZID=Europe/Paris:20261006T100000\nRRULE:FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261217T225959Z\nEXDATE;TZID=Europe/Paris:20261208T090000',
    'UID:serie\nRECURRENCE-ID;TZID=Europe/Paris:20261210T090000\nDTSTART;TZID=Europe/Paris:20261210T150000\nDTEND;TZID=Europe/Paris:20261210T160000',
  )), ['2026-12-01T08:00 → 2026-12-01T09:00', '2026-12-03T08:00 → 2026-12-03T09:00', '2026-12-10T14:00 → 2026-12-10T15:00', '2026-12-15T08:00 → 2026-12-15T09:00', '2026-12-17T08:00 → 2026-12-17T09:00'])
})

test('une série garde son heure locale à travers le changement d\'heure', () => {
  // Chaque lundi à 9 h, heure de Paris : 7 h UTC en octobre (heure d'été), 8 h UTC en novembre.
  const period = { from: at('2026-10-19T00:00:00Z'), to: at('2026-11-03T00:00:00Z'), timeZone: PARIS }
  assert.deepEqual(spans(calendar('UID:a\nDTSTART;TZID=Europe/Paris:20260105T090000\nDURATION:PT1H\nRRULE:FREQ=WEEKLY'), period),
    ['2026-10-19T07:00 → 2026-10-19T08:00', '2026-10-26T08:00 → 2026-10-26T09:00', '2026-11-02T08:00 → 2026-11-02T09:00'])
})

test('une semaine sur deux ; tous les jours ouvrés ; nombre d\'occurrences compté depuis le début', () => {
  assert.deepEqual(spans(calendar('UID:a\nDTSTART:20261123T100000Z\nDURATION:PT30M\nRRULE:FREQ=WEEKLY;INTERVAL=2')),
    ['2026-12-07T10:00 → 2026-12-07T10:30', '2026-12-21T10:00 → 2026-12-21T10:30'])
  assert.equal(spans(calendar('UID:b\nDTSTART:20200106T070000Z\nDURATION:PT1H\nRRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR')).length, 23)
  // Quatre occurrences à partir du 27 novembre : les 27, 28, 29 et 30 novembre, aucune en décembre ; six : deux en décembre.
  assert.deepEqual(spans(calendar('UID:c\nDTSTART:20261127T100000Z\nDURATION:PT30M\nRRULE:FREQ=DAILY;COUNT=4')), [])
  assert.deepEqual(spans(calendar('UID:d\nDTSTART:20261127T100000Z\nDURATION:PT30M\nRRULE:FREQ=DAILY;COUNT=6')), ['2026-12-01T10:00 → 2026-12-01T10:30', '2026-12-02T10:00 → 2026-12-02T10:30'])
})

test('chaque mois : un jour du mois, le deuxième mardi, le dernier vendredi, le dernier jour ouvré', () => {
  const one = (rule: string, start = '20260115T100000Z') => spans(calendar(`UID:a\nDTSTART:${start}\nDURATION:PT1H\nRRULE:${rule}`)).map(s => s.slice(0, 10))
  assert.deepEqual(one('FREQ=MONTHLY'), ['2026-12-15'])
  assert.deepEqual(one('FREQ=MONTHLY;BYDAY=2TU'), ['2026-12-08'])
  assert.deepEqual(one('FREQ=MONTHLY;BYDAY=-1FR'), ['2026-12-25'])
  assert.deepEqual(one('FREQ=MONTHLY;BYMONTHDAY=1,-1'), ['2026-12-01', '2026-12-31'])
  assert.deepEqual(one('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1'), ['2026-12-31'])
  // Le 31 de chaque mois : pas d'occurrence les mois de trente jours.
  const november = { from: at('2026-11-01T00:00:00Z'), to: at('2026-12-01T00:00:00Z'), timeZone: PARIS }
  assert.deepEqual(spans(calendar('UID:a\nDTSTART:20260131T100000Z\nDURATION:PT1H\nRRULE:FREQ=MONTHLY'), november), [])
})

test('chaque année ; journée entière répétée', () => {
  assert.deepEqual(spans(calendar('UID:a\nDTSTART;VALUE=DATE:20201225\nDTEND;VALUE=DATE:20201226\nRRULE:FREQ=YEARLY')), ['2026-12-24T23:00 → 2026-12-25T23:00'])
  assert.deepEqual(spans(calendar('UID:b\nDTSTART;VALUE=DATE:20261102\nRRULE:FREQ=WEEKLY;COUNT=6\nEXDATE;VALUE=DATE:20261130')).map(s => s.slice(0, 10)), ['2026-12-06'])
})

test('règle que ce fichier ne sait pas dérouler : comptée, seule sa première date est retenue', () => {
  const result = icsBusy(calendar('UID:a\nDTSTART:20261203T083000Z\nDURATION:PT1H\nRRULE:FREQ=YEARLY;BYWEEKNO=20;BYDAY=MO', 'UID:b\nDTSTART:20261204T083000Z\nDURATION:PT1H\nRRULE:FREQ=HOURLY'), DECEMBER)
  assert.equal(result.ignored, 2)
  assert.equal(result.busy.length, 2)
})

test('les rendez-vous du site lui-même, revenus par l\'agenda, sont laissés de côté', () => {
  const text = calendar('UID:1f0c@cabinet-durand.fr\nDTSTART:20261203T083000Z\nDTEND:20261203T093000Z', 'UID:autre@google.com\nDTSTART:20261204T083000Z\nDTEND:20261204T093000Z')
  assert.equal(icsBusy(text, DECEMBER).busy.length, 2)
  assert.deepEqual(spans(text, { ...DECEMBER, ownHost: 'Cabinet-Durand.fr' } as typeof DECEMBER), ['2026-12-04T08:30 → 2026-12-04T09:30'])
})

test('moments qui se chevauchent ou se touchent : fusionnés', () => {
  assert.deepEqual(mergeBusy([{ start: 30, end: 40 }, { start: 0, end: 10 }, { start: 10, end: 20 }, { start: 5, end: 8 }]), [{ start: 0, end: 20 }, { start: 30, end: 40 }])
  assert.equal(spans(calendar('UID:a\nDTSTART:20261203T083000Z\nDTEND:20261203T093000Z', 'UID:b\nDTSTART:20261203T090000Z\nDTEND:20261203T100000Z')).join(), '2026-12-03T08:30 → 2026-12-03T10:00')
})

test('ce qui n\'est pas un agenda est refusé ; un agenda vide ne l\'est pas', () => {
  assert.throws(() => icsBusy('<!doctype html><title>Connexion</title>', DECEMBER), NotACalendarError)
  assert.deepEqual(icsBusy('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n', DECEMBER), { busy: [], events: 0, ignored: 0 })
})

test('un très long agenda reste rapide', () => {
  const events = Array.from({ length: 5000 }, (_, i) => `UID:e${i}\nDTSTART;TZID=Europe/Paris:${2015 + (i % 12)}0${1 + (i % 9)}1${i % 10}T090000\nDURATION:PT1H\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE`)
  const started = Date.now()
  const result = icsBusy(calendar(...events), DECEMBER)
  assert.ok(result.busy.length > 0 && result.events === 5000)
  assert.ok(Date.now() - started < 3000, `trop lent : ${Date.now() - started} ms`)
})

test('adresse d\'un agenda : https ou webcal, rien d\'autre', () => {
  assert.equal(calendarAddress(' webcal://p12-caldav.icloud.com/published/2/abc ')?.href, 'https://p12-caldav.icloud.com/published/2/abc')
  assert.equal(calendarAddress('https://calendar.google.com/calendar/ical/a%40b.fr/private-123/basic.ics')?.host, 'calendar.google.com')
  for (const bad of ['', 'calendar.google.com/x.ics', 'ftp://exemple.fr/a.ics', 'https://', 'https://exemple.fr/a b.ics', 'javascript:alert(1)']) assert.equal(calendarAddress(bad), null, bad)
})

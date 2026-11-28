import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SMS, canReceiveSms, cleanCountryCode, cleanCountryCodes, fitSms, inCountries, formatPhone, normalizePhone, prepareSms, smsLength, smsSegments, smsSenderError, smsText } from './sms.ts'

test('numéros : écrits comme les gens les écrivent, mis en forme internationale', () => {
  assert.equal(normalizePhone('06 12 34 56 78'), '33612345678')
  assert.equal(normalizePhone('06.12.34.56.78'), '33612345678')
  assert.equal(normalizePhone('+33 6 12 34 56 78'), '33612345678')
  assert.equal(normalizePhone('+33 (0)6 12 34 56 78'), '33612345678')
  assert.equal(normalizePhone('0033612345678'), '33612345678')
  assert.equal(normalizePhone(' 0470/12.34.56 ', '32'), '32470123456')
  assert.equal(normalizePhone('+32 470 12 34 56'), '32470123456')
  assert.equal(normalizePhone('415 555 2671', '1'), '14155552671')
})

test('numéros illisibles : rien n\'est deviné', () => {
  for (const bad of ['', '612345678', '06 12', 'pas un numéro', '+', '+0612345678', '06 12 34 56 78 90 12 34 56', null, 612345678])
    assert.equal(normalizePhone(bad), null, String(bad))
})

test('indicatif du pays', () => {
  assert.equal(cleanCountryCode('+33'), '33')
  assert.equal(cleanCountryCode(' 0032 '), '32')
  assert.equal(cleanCountryCode('1'), '1')
  for (const bad of ['', 'FR', '0', '33333', '+3 3']) assert.equal(cleanCountryCode(bad), null, bad)
})

test('pays desservis : le premier vaut pour les numéros sans indicatif, les SMS ne partent que vers eux', () => {
  assert.deepEqual(cleanCountryCodes(''), ['33'])
  assert.deepEqual(cleanCountryCodes(' +33, 32 ; 0041 33 '), ['33', '32', '41'])
  assert.equal(cleanCountryCodes('33, Belgique'), null)
  assert.equal(cleanCountryCodes('1 2 3 4 5 6 7 8 9 10 11'), null)
  assert.ok(inCountries('33612345678', ['33']) && inCountries('32470123456', ['33', '32']))
  // Un numéro surtaxé lointain, saisi dans un formulaire public, ne fait rien partir.
  assert.ok(!inCountries('8811234567', ['33', '32']) && !inCountries('32470123456', ['33']))
})

test('pas de SMS vers un fixe français ; ailleurs, on ne sait pas : on envoie', () => {
  assert.ok(canReceiveSms('33612345678') && canReceiveSms('33712345678'))
  assert.ok(!canReceiveSms('33472000000') && !canReceiveSms('33912345678'))
  assert.ok(canReceiveSms('32470123456'))
})

test('numéro lisible pour un journal', () => {
  assert.equal(formatPhone('33612345678'), '+33 6 12 34 56 78')
  assert.equal(formatPhone('32470123456'), '+32470123456')
})

test('nom d\'expéditeur : onze lettres ou chiffres, ou un numéro', () => {
  for (const good of ['CabDurand', 'Durand', 'A1', '33612345678', '123456789012345']) assert.equal(smsSenderError(good), null, good)
  for (const bad of ['Cabinet Durand', 'CabinetDurand', 'Café', 'Cab-Durand', '', '1234567890123456']) assert.ok(smsSenderError(bad), bad)
})

test('texte ramené à l\'alphabet des SMS', () => {
  assert.equal(smsText('Rappel : rendez-vous « Première consultation » mardi 1er décembre à 9 h 30 — Cabinet Durand'), 'Rappel : rendez-vous "Première consultation" mardi 1er décembre à 9 h 30 - Cabinet Durand')
  assert.equal(smsText('Fête de l’œuvre : ça vaut 10 € … 😀'), 'Fete de l\'oeuvre : ca vaut 10 € ...')
  assert.equal(smsText('  Deux   espaces \n\n\n\n et des lignes  \r\n fin '), 'Deux espaces\n\net des lignes\nfin')
  assert.equal(smsText('ÀÂÉÈÊÎÔÙÛÇ àâéèêîôùûç'), 'AAÉEEIOUUÇ àaéèeioùuc')
})

test('longueur et nombre de messages : 160 pour un, 153 par message au-delà, « € » compte double', () => {
  assert.equal(smsLength('10 €'), 5)
  assert.equal(smsSegments('a'.repeat(160)), 1)
  assert.equal(smsSegments('a'.repeat(161)), 2)
  assert.equal(smsSegments('a'.repeat(306)), 2)
  assert.equal(smsSegments('a'.repeat(307)), 3)
  assert.equal(smsSegments('€'.repeat(80)), 1)
  assert.equal(smsSegments('€'.repeat(81)), 2)
})

test('texte trop long : coupé à la longueur permise', () => {
  assert.equal(fitSms('court'), 'court')
  const cut = fitSms('mot '.repeat(200))
  assert.equal(smsSegments(cut), SMS.maxSegments)
  assert.ok(cut.endsWith('mot...') && smsLength(cut) <= SMS.part * SMS.maxSegments)
  assert.equal(smsLength(fitSms('a'.repeat(400), 1)), 160)
  assert.equal(smsSegments(prepareSms('é'.repeat(1000))), SMS.maxSegments)
})

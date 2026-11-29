import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isPrivateKey } from './backup.ts'
import {
  FORM_FILES, allAttachments, attachmentKey, attachmentsOf, attachmentsText, cleanFileName, downloadDisposition, fileFieldConfigErrors, fileFieldRules,
  formFilesError, formatBytes, sniffFileType,
} from './form-files.ts'
import { isPlainKey } from './media.ts'
import { f } from './format.ts'
import { formatFormValue, forms, validateSubmission } from './modules.ts'

const bytes = (...parts: (string | number[])[]) => Uint8Array.from(parts.flatMap(p => (typeof p === 'string' ? [...p].map(c => c.charCodeAt(0)) : p)))
const JPEG = bytes([0xFF, 0xD8, 0xFF, 0xE0], 'JFIF')
const PNG = bytes([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
const PDF = bytes('%PDF-1.7\n')
const ZIP = bytes([0x50, 0x4B, 0x03, 0x04, 0x14, 0])
const file = (name: string, size = 1000, type: string | null = 'image/jpeg') => ({ name, size, type })

test('type lu dans le fichier, pas dans son nom', () => {
  assert.equal(sniffFileType(JPEG, 'photo.jpg'), 'image/jpeg')
  assert.equal(sniffFileType(JPEG, 'photo.pdf'), 'image/jpeg')
  assert.equal(sniffFileType(PNG, 'sans-extension'), 'image/png')
  assert.equal(sniffFileType(bytes('GIF89a'), 'a.gif'), 'image/gif')
  assert.equal(sniffFileType(bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 '), 'a.webp'), 'image/webp')
  assert.equal(sniffFileType(bytes([0, 0, 0, 0x18], 'ftypheic'), 'IMG_0001.HEIC'), 'image/heic')
  assert.equal(sniffFileType(bytes([0, 0, 0, 0x1C], 'ftypavif'), 'a.avif'), 'image/avif')
  assert.equal(sniffFileType(PDF, 'devis.pdf'), 'application/pdf')
})

test('documents de bureau : une archive n\'est acceptée que sous une extension connue', () => {
  assert.equal(sniffFileType(ZIP, 'lettre.docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  assert.equal(sniffFileType(ZIP, 'Tableau.XLSX'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  assert.equal(sniffFileType(ZIP, 'archive.zip'), null)
  assert.equal(sniffFileType(bytes([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]), 'ancien.doc'), 'application/msword')
})

test('ce qui n\'est pas reconnu est refusé : programme renommé, page HTML, SVG, vidéo, fichier vide', () => {
  assert.equal(sniffFileType(bytes('MZ', [0x90, 0, 3, 0]), 'facture.pdf'), null)
  assert.equal(sniffFileType(bytes('<!doctype html><script>'), 'page.html'), null)
  assert.equal(sniffFileType(bytes('<svg xmlns="http://www.w3.org/2000/svg">'), 'logo.svg'), null)
  assert.equal(sniffFileType(bytes([0, 0, 0, 0x20], 'ftypisom'), 'film.mp4'), null)
  assert.equal(sniffFileType(new Uint8Array(0), 'vide.txt'), null)
  // Du texte : seulement sous son extension, et sans octet de commande.
  assert.equal(sniffFileType(bytes('Bonjour,\r\nvoici\tma liste.'), 'notes.txt'), 'text/plain')
  assert.equal(sniffFileType(bytes('nom;prix\nA;12'), 'prix.csv'), 'text/csv')
  assert.equal(sniffFileType(bytes('Bonjour'), 'notes.md'), null)
  assert.equal(sniffFileType(bytes('abc', [0], 'def'), 'binaire.txt'), null)
})

test('règles d\'un champ : valeurs par défaut, image/* développé', () => {
  assert.deepEqual(fileFieldRules({ type: 'file' }), { multiple: false, min: 0, max: 1, maxBytes: 5 * 1024 * 1024, accept: ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'] })
  const rules = fileFieldRules({ type: 'file', multiple: true, min: 1, max: 3, maxSize: 2, accept: ['image/*', 'application/pdf'] })
  assert.deepEqual([rules.min, rules.max, rules.maxBytes], [1, 3, 2 * 1024 * 1024])
  assert.ok(rules.accept.includes('image/avif') && rules.accept.includes('application/pdf') && !rules.accept.includes('text/plain'))
  assert.equal(fileFieldRules({ type: 'file', multiple: true }).max, FORM_FILES.defaultMaxFiles)
})

test('champ mal écrit dans cms.config.ts : une phrase par problème', () => {
  const errors = (options: Record<string, unknown>) => fileFieldConfigErrors({ type: 'file', ...options }).join(' | ')
  assert.equal(errors({}), '')
  assert.equal(errors({ multiple: true, min: 1, max: 10, maxSize: 10, accept: ['image/*', 'text/csv'] }), '')
  assert.match(errors({ max: 3 }), /demandent multiple/)
  assert.match(errors({ multiple: true, max: 11 }), /entre 1 et 10/)
  assert.match(errors({ multiple: true, min: 4, max: 2 }), /plus grand que max/)
  assert.match(errors({ maxSize: 50 }), /10 au plus/)
  assert.match(errors({ accept: ['image/svg+xml'] }), /non accepté.*image\/svg\+xml/)
  assert.match(errors({ accept: ['video/*'] }), /non accepté/)
  assert.match(errors({ accept: [] }), /liste de types/)
  assert.match(errors({ multiple: true, captions: true }), /captions/)
  assert.throws(() => forms({ devis: { label: 'Devis', fields: { plan: f.file({ label: 'Plan', accept: ['application/zip'] }) } } }), /devis\.plan.*non accepté/)
})

test('fichiers reçus : nombre, poids, type', () => {
  const photos = { type: 'file', multiple: true, max: 2, maxSize: 1 }
  assert.equal(formFilesError(photos, [file('a.jpg'), file('b.jpg')]), null)
  assert.equal(formFilesError(photos, [file('a.jpg'), file('b.jpg'), file('c.jpg')]), '2 fichiers au maximum.')
  assert.equal(formFilesError({ type: 'file' }, [file('a.jpg'), file('b.jpg')]), 'Un seul fichier.')
  assert.equal(formFilesError({ type: 'file', multiple: true, min: 2 }, [file('a.jpg')]), '2 fichiers au minimum.')
  assert.equal(formFilesError(photos, [file('vide.jpg', 0)]), '« vide.jpg » est vide.')
  assert.equal(formFilesError(photos, [file('lourd.jpg', 3 * 1024 * 1024)]), '« lourd.jpg » est trop lourd (3 Mo) : 1 Mo au maximum par fichier.')
  assert.equal(formFilesError(photos, [file('virus.pdf', 10, null)]), '« virus.pdf » : ce type de fichier n\'est pas accepté. Formats possibles : JPEG, PNG, WebP, HEIC, PDF.')
  assert.match(formFilesError({ type: 'file', accept: ['application/pdf'] }, [file('a.jpg')])!, /Formats possibles : PDF\./)
})

test('rangement : dossier privé, nom sans danger, extension du type reconnu', () => {
  const key = attachmentKey('1f0c7a2e-0000-4000-8000-000000000000', 0, '../../Devis été (v2).PDF.exe', 'application/pdf')
  assert.equal(key, '_formulaires/1f0c7a2e-0000-4000-8000-000000000000/0-devis-ete-v2-pdf.pdf')
  assert.ok(isPlainKey(key) && isPrivateKey(key) && isPrivateKey('_FORMULAIRES/x/0-a.pdf') && isPrivateKey('/_formulaires/x'))
  assert.ok(!isPrivateKey('1f0c7a2e/photo.jpg') && isPrivateKey('_sauvegardes/x.ndjson.gz'))
  assert.equal(attachmentKey('id', 3, '…', 'image/jpeg'), '_formulaires/id/3-fichier.jpg')
  assert.equal(cleanFileName('C:\\Users\\moi\\Devis\u0000 été.pdf'), 'Devis été.pdf')
  assert.equal(cleanFileName('  '), 'fichier')
})

test('valeur enregistrée : seules de vraies pièces jointes sont reconnues', () => {
  const a = { key: '_formulaires/id/0-devis.pdf', name: 'Devis été.pdf', type: 'application/pdf', size: 1_258_291 }
  const b = { key: '_formulaires/id/1-plan.jpg', name: 'plan.jpg', type: 'image/jpeg', size: 348_160 }
  assert.deepEqual(attachmentsOf([a, b]), [a, b])
  assert.deepEqual(attachmentsOf([{ ...a, key: '_sauvegardes/x' }, { name: 'x' }, 'texte', null]), [])
  assert.deepEqual(attachmentsOf('devis.pdf'), [])
  assert.deepEqual(allAttachments({ name: 'Jeanne', files: [a], photos: [b], tags: ['x'] }), [a, b])
  assert.equal(attachmentsText([a, b]), 'Devis été.pdf (1,2 Mo), plan.jpg (340 Ko)')
  assert.equal(formatFormValue(f.file({ label: 'Pièces' }), [a]), 'Devis été.pdf (1,2 Mo)')
  assert.equal(formatBytes(12), '12 octets')
  assert.equal(downloadDisposition('Devis "été".pdf'), 'attachment; filename="Devis ete.pdf"; filename*=UTF-8\'\'Devis%20%22%C3%A9t%C3%A9%22.pdf')
})

test('message avec pièces jointes : validé avec le reste du formulaire', () => {
  const def = forms({
    devis: {
      label: 'Devis',
      fields: {
        name: f.text({ label: 'Nom', required: true }),
        hasPlan: f.boolean({ label: 'J\'ai un plan' }),
        plan: f.file({ label: 'Plan', required: true, accept: ['application/pdf'], showIf: { field: 'hasPlan', equals: true } }),
        photos: f.file({ label: 'Photos', multiple: true, max: 2 }),
      },
    },
  }).options.forms.devis
  // Sans fichier : le champ obligatoire masqué ne bloque pas ; affiché, il bloque.
  assert.deepEqual(validateSubmission(def, { name: 'Jeanne' }).errors, {})
  assert.deepEqual(validateSubmission(def, { name: 'Jeanne', hasPlan: true }).errors, { plan: 'Ce champ est obligatoire.' })
  // Ce que le visiteur écrit dans `values` pour un champ fichier ne compte pas : seuls les fichiers reçus comptent.
  assert.deepEqual(validateSubmission(def, { name: 'Jeanne', hasPlan: true, plan: [{ key: '_formulaires/x/0-a.pdf', name: 'a.pdf', size: 1 }] }).errors, { plan: 'Ce champ est obligatoire.' })
  const ok = validateSubmission(def, { name: 'Jeanne', hasPlan: true }, { plan: [file('plan.pdf', 2000, 'application/pdf')], photos: [file('a.jpg'), file('b.jpg')] })
  assert.deepEqual(ok.errors, {})
  assert.deepEqual(ok.values.photos, [file('a.jpg'), file('b.jpg')])
  assert.deepEqual(validateSubmission(def, { name: 'Jeanne' }, { photos: [file('a.jpg'), file('b.jpg'), file('c.jpg')] }).errors, { photos: '2 fichiers au maximum.' })
  assert.match(validateSubmission(def, { name: 'Jeanne', hasPlan: true }, { plan: [file('plan.jpg')] }).errors.plan!, /Formats possibles : PDF/)
  // Un fichier joint à un champ masqué est laissé de côté, sans erreur.
  const hidden = validateSubmission(def, { name: 'Jeanne' }, { plan: [file('plan.pdf', 2000, 'application/pdf')] })
  assert.deepEqual([hidden.errors, hidden.values.plan], [{}, null])
})

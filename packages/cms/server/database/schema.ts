import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

type Json = Record<string, unknown>
export type EntryStatus = 'draft' | 'published' | 'changed'

// ───────────── Contenus ─────────────

/** Un document : une entrée de collection ou un singleton. Porte les champs communs aux langues. */
export const entries = sqliteTable('cms_entries', {
  id: text('id').primaryKey(),
  /** Identifiant de la collection ou du singleton dans cms.config.ts. */
  type: text('type').notNull(),
  position: integer('position').notNull().default(0),
  sharedDraft: text('shared_draft', { mode: 'json' }).$type<Json>().notNull(),
  sharedPublished: text('shared_published', { mode: 'json' }).$type<Json | null>(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  /** Numéro de version du contenu : augmente d'un à chaque enregistrement qui change quelque chose. */
  version: integer('version').notNull().default(0),
  /** Numéro de version auquel les champs communs aux langues ont changé pour la dernière fois. */
  sharedVersion: integer('shared_version').notNull().default(0),
  /** Identifiant de la dernière personne à avoir enregistré ce contenu. */
  updatedBy: text('updated_by'),
  /** Compte qui a créé le contenu ; sert au droit « seulement ses contenus ». Vide pour les contenus antérieurs. */
  createdBy: text('created_by'),
}, t => [index('cms_entries_type').on(t.type, t.position)])

/** Une ligne par document et par langue : adresse, statut, champs traduits. */
export const entryLocales = sqliteTable('cms_entry_locales', {
  entryId: text('entry_id').notNull().references(() => entries.id, { onDelete: 'cascade' }),
  locale: text('locale').notNull(),
  type: text('type').notNull(),
  slug: text('slug'),
  status: text('status').$type<EntryStatus>().notNull(),
  draft: text('draft', { mode: 'json' }).$type<Json>().notNull(),
  published: text('published', { mode: 'json' }).$type<Json | null>(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  publishedAt: integer('published_at', { mode: 'timestamp_ms' }),
  /** Numéro de version du contenu auquel cette langue a changé pour la dernière fois. */
  version: integer('version').notNull().default(0),
}, t => [
  primaryKey({ columns: [t.entryId, t.locale] }),
  uniqueIndex('cms_entry_locales_slug').on(t.type, t.locale, t.slug),
])

export const media = sqliteTable('cms_media', {
  id: text('id').primaryKey(),
  /** Clé de l'objet dans le bucket R2. */
  key: text('key').notNull(),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  width: integer('width'),
  height: integer('height'),
  /** Texte alternatif par langue : { fr: '…', en: '…' }. */
  alt: text('alt', { mode: 'json' }).$type<Record<string, string>>().notNull(),
  /** Point d'intérêt de l'image : { x, y } entre 0 et 1 (voir shared/media.ts). Vide : le centre. */
  focus: text('focus', { mode: 'json' }).$type<{ x: number; y: number } | null>(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  /**
   * Dossier où le fichier est rangé ; vide : à la racine de la médiathèque. Ranger un fichier ne change ni sa clé
   * dans R2 ni son adresse publique. Avant de supprimer un dossier, l'API fait remonter ses fichiers dans le dossier parent.
   */
  folderId: text('folder_id').references(() => mediaFolders.id),
}, t => [index('cms_media_folder').on(t.folderId)])

/** Dossier de la médiathèque : une donnée du back-office seulement (règles dans shared/media-folders.ts). */
export const mediaFolders = sqliteTable('cms_media_folders', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** Dossier parent ; vide : à la racine. Profondeur limitée par l'API. */
  parentId: text('parent_id'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
}, t => [index('cms_media_folders_parent').on(t.parentId)])

/** Ancienne adresse d'une page publiée : le site y répond par une redirection vers l'adresse actuelle. */
export const redirects = sqliteTable('cms_redirects', {
  type: text('type').notNull(),
  locale: text('locale').notNull(),
  slug: text('slug').notNull(),
  entryId: text('entry_id').notNull().references(() => entries.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
}, t => [primaryKey({ columns: [t.type, t.locale, t.slug] })])

/**
 * Redirection ajoutée à la main (écran « Redirections ») : une ancienne adresse du site vers une page ou une adresse libre.
 * Elle ne s'applique que si aucune page ne répond à l'ancienne adresse (voir server/utils/redirects.ts).
 */
export const redirectRules = sqliteTable('cms_redirect_rules', {
  id: text('id').primaryKey(),
  /** Ancienne adresse, sous sa forme de comparaison (shared/redirects.ts, `canonicalPath`). */
  source: text('source').notNull(),
  targetKind: text('target_kind').$type<'page' | 'url'>().notNull(),
  /** Destination « page du site » : type, identifiant du contenu et langue. Pas de clé étrangère : la redirection survit à un passage par la corbeille. */
  targetType: text('target_type'),
  targetId: text('target_id'),
  targetLocale: text('target_locale'),
  /** Destination libre : chemin du site (« /contact ») ou adresse complète (« https://… »). */
  targetUrl: text('target_url'),
  /** 301 (définitive) ou 302 (provisoire). */
  status: integer('status').notNull().default(301),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
}, t => [uniqueIndex('cms_redirect_rules_source').on(t.source), index('cms_redirect_rules_target').on(t.targetId)])

/** Adresses demandées par des visiteurs et introuvables (404) : un compteur par adresse, sans donnée personnelle. Un journal, pas un contenu. */
export const notFound = sqliteTable('cms_not_found', {
  /** Adresse demandée, sous sa forme de comparaison. */
  path: text('path').primaryKey(),
  hits: integer('hits').notNull().default(0),
  firstAt: integer('first_at', { mode: 'timestamp_ms' }).notNull(),
  lastAt: integer('last_at', { mode: 'timestamp_ms' }).notNull(),
  /** D'où venait le dernier visiteur, si connu : chemin du site ou « domaine/chemin », sans paramètres. */
  referrer: text('referrer'),
}, t => [index('cms_not_found_last').on(t.lastAt)])

/** Réglages du back-office qui ne sont pas des contenus (ex. le thème du site). */
export const settings = sqliteTable('cms_settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

/** Compteur d'échecs de connexion, par adresse e-mail et par adresse IP, sur une fenêtre de temps. */
export const rateLimits = sqliteTable('cms_rate_limits', {
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  /** Fin de la fenêtre : le compteur repart de zéro après cette date. */
  resetAt: integer('reset_at', { mode: 'timestamp_ms' }).notNull(),
})

// ───────────── Workflows ─────────────

export type WorkflowTrigger = { event: string; /** Types de contenu concernés ; vide = tous. */ types: string[] }
export type WorkflowAction =
  | { kind: 'email'; to: string; subject: string; body: string; /** Adresse à laquelle répondre (une variable est possible). */ replyTo?: string }
  | { kind: 'webhook'; /** Adresse appelée. En base, elle est chiffrée (voir `sealWorkflowActions`, server/utils/workflows.ts). */ url: string }
  | { kind: 'sms'; /** Numéros destinataires, séparés par des virgules (une variable est possible), et texte. */ to: string; body: string }
export type WorkflowStep = { kind: WorkflowAction['kind']; status: 'success' | 'error' | 'skipped'; detail: string; ms: number }

export const workflows = sqliteTable('cms_workflows', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  trigger: text('trigger', { mode: 'json' }).$type<WorkflowTrigger>().notNull(),
  actions: text('actions', { mode: 'json' }).$type<WorkflowAction[]>().notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

/** Journal : une ligne par déclenchement d'un workflow, avec le résultat de chaque action. */
export const workflowRuns = sqliteTable('cms_workflow_runs', {
  id: text('id').primaryKey(),
  workflowId: text('workflow_id').notNull(),
  /** Nom au moment du déclenchement : le journal reste lisible si le workflow est renommé ou supprimé. */
  workflowName: text('workflow_name').notNull(),
  event: text('event').notNull(),
  /** Ce qui s'est passé, en clair : « Service « Droit des affaires » publié (fr) ». */
  summary: text('summary').notNull(),
  status: text('status').$type<'success' | 'error' | 'skipped'>().notNull(),
  test: integer('test', { mode: 'boolean' }).notNull().default(false),
  steps: text('steps', { mode: 'json' }).$type<WorkflowStep[]>().notNull(),
  startedAt: integer('started_at', { mode: 'timestamp_ms' }).notNull(),
  durationMs: integer('duration_ms').notNull(),
}, t => [index('cms_workflow_runs_started').on(t.startedAt)])

// ───────────── Historique des contenus ─────────────

/** L'état d'un contenu tel que le formulaire le montre : champs communs et brouillon de chaque langue. */
export type RevisionSnapshot = { shared: Json; locales: Record<string, { slug: string | null; values: Json }> }
/** Une partie d'un contenu : 'shared' (champs communs aux langues) ou le code d'une langue. */
export type RevisionPart = string

/**
 * Une ligne par enregistrement qui a changé quelque chose. Chaque ligne garde l'état complet du contenu
 * (toutes les langues et les champs communs) : restaurer une version redonne donc un ensemble cohérent.
 */
export const revisions = sqliteTable('cms_revisions', {
  id: text('id').primaryKey(),
  entryId: text('entry_id').notNull().references(() => entries.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  /** Numéro de version du contenu après cet enregistrement. */
  version: integer('version').notNull(),
  snapshot: text('snapshot', { mode: 'json' }).$type<RevisionSnapshot>().notNull(),
  /** Parties modifiées par cet enregistrement. */
  changed: text('changed', { mode: 'json' }).$type<RevisionPart[]>().notNull(),
  /** Langues publiées, et langues retirées du site, par cet enregistrement. */
  published: text('published', { mode: 'json' }).$type<string[]>().notNull(),
  unpublished: text('unpublished', { mode: 'json' }).$type<string[]>().notNull(),
  /** Enregistrement particulier : restauration d'une version, copie d'un autre contenu, ou état d'avant l'historique. */
  origin: text('origin').$type<'restore' | 'duplicate' | 'initial' | 'schedule'>(),
  authorId: text('author_id'),
  /** Nom au moment de l'enregistrement : l'historique reste lisible si le compte est supprimé. */
  authorName: text('author_name'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
}, t => [index('cms_revisions_entry').on(t.entryId, t.version)])

// ───────────── Publication programmée ─────────────

/**
 * Mise en ligne ou retrait programmés d'un contenu, par langue (règles : shared/schedule.ts ; exécution :
 * server/utils/schedule.ts). Une ligne au plus par contenu, langue et action. La ligne disparaît une fois exécutée ;
 * en cas d'échec elle reste, avec la raison, jusqu'à ce que quelqu'un décide. Supprimer le contenu supprime ses lignes.
 */
export const schedules = sqliteTable('cms_schedules', {
  entryId: text('entry_id').notNull().references(() => entries.id, { onDelete: 'cascade' }),
  locale: text('locale').notNull(),
  action: text('action').$type<'publish' | 'unpublish'>().notNull(),
  type: text('type').notNull(),
  /** L'instant prévu (UTC). L'heure saisie est celle du site (`site.timeZone`). */
  at: integer('at', { mode: 'timestamp_ms' }).notNull(),
  /** Qui a programmé : c'est en son nom, et avec ses droits du moment, que l'action sera faite. */
  createdBy: text('created_by').notNull(),
  createdByName: text('created_by_name').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  /** Exécution en cours : évite que deux déclenchements simultanés fassent deux fois la même chose. */
  claimedAt: integer('claimed_at', { mode: 'timestamp_ms' }),
  /** Échec de l'exécution, et sa raison en clair. Une ligne en échec n'est plus tentée. */
  failedAt: integer('failed_at', { mode: 'timestamp_ms' }),
  error: text('error'),
}, t => [primaryKey({ columns: [t.entryId, t.locale, t.action] }), index('cms_schedules_at').on(t.at)])

// ───────────── Corbeille et journal d'activité ─────────────

/**
 * Corbeille : un contenu ou un fichier supprimé quitte ses tables d'origine et est gardé ici, entier, le temps du délai
 * de récupération (shared/trash.ts). Aucune lecture du site ne passe par cette table : un élément supprimé n'existe
 * donc plus pour le site, sans filtre à ne pas oublier. Logique dans server/utils/trash.ts.
 */
export const trash = sqliteTable('cms_trash', {
  id: text('id').primaryKey(),
  kind: text('kind').$type<'entry' | 'media'>().notNull(),
  /** Identifiant d'origine du contenu ou du fichier : il le retrouve à la restauration. */
  itemId: text('item_id').notNull(),
  /** Type de contenu (collection) ; vide pour un fichier. */
  type: text('type'),
  /** Titre du contenu ou nom du fichier au moment de la suppression. */
  title: text('title').notNull(),
  /** Compte qui avait créé le contenu : sert au droit « seulement ses contenus ». */
  ownerId: text('owner_id'),
  /** Les lignes d'origine, telles qu'elles étaient (voir TrashSnapshot dans server/utils/trash.ts). */
  snapshot: text('snapshot', { mode: 'json' }).$type<Json>().notNull(),
  deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }).notNull(),
  deletedBy: text('deleted_by'),
  /** Nom au moment de la suppression : la corbeille reste lisible si le compte est supprimé. */
  deletedByName: text('deleted_by_name'),
}, t => [index('cms_trash_item').on(t.kind, t.itemId), index('cms_trash_deleted').on(t.deletedAt)])

/** Historique des versions d'un contenu à la corbeille : mêmes colonnes que cms_revisions, déplacées telles quelles. */
export const trashRevisions = sqliteTable('cms_trash_revisions', {
  id: text('id').primaryKey(),
  trashId: text('trash_id').notNull().references(() => trash.id, { onDelete: 'cascade' }),
  entryId: text('entry_id').notNull(),
  type: text('type').notNull(),
  version: integer('version').notNull(),
  snapshot: text('snapshot', { mode: 'json' }).$type<RevisionSnapshot>().notNull(),
  changed: text('changed', { mode: 'json' }).$type<RevisionPart[]>().notNull(),
  published: text('published', { mode: 'json' }).$type<string[]>().notNull(),
  unpublished: text('unpublished', { mode: 'json' }).$type<string[]>().notNull(),
  origin: text('origin').$type<'restore' | 'duplicate' | 'initial' | 'schedule'>(),
  authorId: text('author_id'),
  authorName: text('author_name'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
}, t => [index('cms_trash_revisions_trash').on(t.trashId)])

/** Journal d'activité : qui a fait quoi et quand. Une ligne par action ; écrit par `logActivity` (server/utils/activity.ts). */
export const activity = sqliteTable('cms_activity', {
  id: text('id').primaryKey(),
  at: integer('at', { mode: 'timestamp_ms' }).notNull(),
  /** Code de l'action (« entry.published », « media.deleted »…) et sa famille, pour les filtres. */
  action: text('action').notNull(),
  category: text('category').notNull(),
  /** La personne, telle qu'elle s'appelait au moment de l'action : conservée même si le compte est supprimé. Vide : action automatique. */
  actorId: text('actor_id'),
  actorName: text('actor_name'),
  actorEmail: text('actor_email'),
  /** L'action en une phrase : « Claire Durand a publié « Droit des affaires » (Services, français) ». */
  summary: text('summary').notNull(),
  /** Ce sur quoi porte l'action, pour proposer un lien tant que l'élément existe. */
  targetKind: text('target_kind'),
  targetType: text('target_type'),
  targetId: text('target_id'),
  /** Adresse IP : seulement pour les échecs de connexion répétés. */
  ip: text('ip'),
}, t => [index('cms_activity_at').on(t.at)])

// ───────────── Authentification (tables attendues par Better Auth) ─────────────

export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  /** Rôle intégré ('admin', 'editor', 'writer') ou identifiant d'un rôle personnalisé (table cms_roles). */
  role: text('role').notNull().default('editor'),
  /** Double authentification activée et confirmée par un premier code (colonne tenue par Better Auth). */
  twoFactorEnabled: integer('two_factor_enabled', { mode: 'boolean' }).default(false),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
})

/**
 * Double authentification d'un compte (table de l'extension « two-factor » de Better Auth). `secret` : la clé de
 * l'application d'authentification, chiffrée avec NUXT_AUTH_SECRET ; `backupCodes` : les empreintes des codes de secours
 * restants (voir server/utils/two-factor.ts). Rien de cette table ne sort par l'API.
 */
export const twoFactor = sqliteTable('two_factor', {
  id: text('id').primaryKey(),
  secret: text('secret').notNull(),
  backupCodes: text('backup_codes').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  /** Faux tant que le premier code n'a pas été saisi : la double authentification n'est alors pas encore active. */
  verified: integer('verified', { mode: 'boolean' }).default(true),
  failedVerificationCount: integer('failed_verification_count').default(0),
  lockedUntil: integer('locked_until', { mode: 'timestamp' }),
}, t => [index('two_factor_user').on(t.userId)])

export const session = sqliteTable('session', {
  id: text('id').primaryKey(),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
})

export const account = sqliteTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp' }),
  refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp' }),
  scope: text('scope'),
  password: text('password'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
})

/** Lien à usage unique pour choisir son mot de passe (invitation ou réinitialisation). Seule l'empreinte du jeton est stockée. */
export const invites = sqliteTable('cms_invites', {
  tokenHash: text('token_hash').primaryKey(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
})

/** Rôle créé depuis le back-office, avec ses droits contenu par contenu. */
export const roles = sqliteTable('cms_roles', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  rights: text('rights', { mode: 'json' }).$type<import('../../shared/access').CustomRights>().notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

/**
 * Lien d'aperçu à partager : montre les brouillons du site à quelqu'un qui n'a pas de compte, jusqu'à une date.
 * Seule l'empreinte du jeton est stockée. Le lien montre ce que son créateur a le droit d'ouvrir, rien de plus.
 */
export const previewLinks = sqliteTable('cms_preview_links', {
  id: text('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  /** Pour qui ou pour quoi ce lien a été créé : aide à s'y retrouver dans la liste. */
  label: text('label').notNull(),
  createdBy: text('created_by').notNull().references(() => user.id, { onDelete: 'cascade' }),
  createdByName: text('created_by_name').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
})

/** Demande de publication : quelqu'un qui ne peut pas publier signale qu'un brouillon est prêt. Une au plus par contenu. */
export const reviewRequests = sqliteTable('cms_review_requests', {
  entryId: text('entry_id').primaryKey().references(() => entries.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  requestedBy: text('requested_by').notNull(),
  requestedByName: text('requested_by_name').notNull(),
  note: text('note'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
})

/** Limite un compte à certains types de contenu. Pas de ligne : le compte a tous les accès de son rôle. */
export const userAccess = sqliteTable('cms_user_access', {
  userId: text('user_id').primaryKey().references(() => user.id, { onDelete: 'cascade' }),
  /** Identifiants de collections et de pages uniques (ceux de cms.config.ts). */
  types: text('types', { mode: 'json' }).$type<string[]>().notNull(),
})

// ───────────── Modules ─────────────

/** Une clé d'API enregistrée : son texte chiffré (voir shared/secrets.ts) et de quoi la reconnaître sans la révéler. */
export type StoredSecret = { value: string; hint: string }

/** Réglages d'un module saisis dans le back-office. Une ligne par module. */
export const moduleSettings = sqliteTable('cms_module_settings', {
  module: text('module').primaryKey(),
  /** Réglages qui ne sont pas secrets (expéditeur des e-mails…). */
  values: text('values', { mode: 'json' }).$type<Record<string, string>>().notNull(),
  /** Clés d'API, chiffrées. Elles ne ressortent jamais par l'API du back-office. */
  secrets: text('secrets', { mode: 'json' }).$type<Record<string, StoredSecret>>().notNull(),
  updatedBy: text('updated_by'),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

/** Message reçu par un formulaire du site (module `forms`). */
export const formSubmissions = sqliteTable('cms_form_submissions', {
  id: text('id').primaryKey(),
  /** Identifiant du formulaire dans cms.config.ts. */
  form: text('form').notNull(),
  values: text('values', { mode: 'json' }).$type<Json>().notNull(),
  /** D'où venait le visiteur (annonce, e-mail, autre site…), contrôlé par le serveur ; null : rien de relevé. */
  origin: text('origin', { mode: 'json' }).$type<import('../../shared/attribution').StoredOrigin | null>(),
  /** Envoi de ce contact à la régie publicitaire comme conversion (module Google Ads) ; null : rien à envoyer. */
  conversion: text('conversion', { mode: 'json' }).$type<import('../../shared/conversions').ConversionState | null>(),
  read: integer('read', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
}, t => [index('cms_form_submissions_form').on(t.form, t.createdAt)])

export type NewsletterStatus = 'pending' | 'confirmed' | 'unsubscribed'
/** Report d'un inscrit dans la liste du service d'envoi (Brevo, Resend) : fait, ou en échec avec sa raison. */
export type NewsletterSync = { provider: string; ok: boolean; detail: string; at: number }

/**
 * Inscrit à la lettre d'information (module `newsletter`). Une ligne par adresse e-mail. L'inscription ne vaut
 * qu'une fois confirmée par le lien reçu par e-mail : la ligne garde la date de la demande et celle de la
 * confirmation, qui font la preuve du consentement. Une demande jamais confirmée est effacée au bout de quelques jours.
 */
export const newsletterSubscribers = sqliteTable('cms_newsletter_subscribers', {
  id: text('id').primaryKey(),
  /** Adresse en minuscules : une même personne ne s'inscrit qu'une fois. */
  email: text('email').notNull().unique(),
  /** Langue du site au moment de l'inscription : celle de l'e-mail de confirmation. */
  locale: text('locale').notNull(),
  status: text('status').$type<NewsletterStatus>().notNull(),
  /** Page du site où l'inscription a été faite (chemin, sans paramètres). */
  source: text('source'),
  /** D'où venait le visiteur (annonce, e-mail, autre site…) ; null : rien de relevé. */
  origin: text('origin', { mode: 'json' }).$type<import('../../shared/attribution').StoredOrigin | null>(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  /** Dernier envoi de l'e-mail de confirmation : pas deux envois coup sur coup à la même adresse. */
  confirmationSentAt: integer('confirmation_sent_at', { mode: 'timestamp_ms' }),
  confirmedAt: integer('confirmed_at', { mode: 'timestamp_ms' }),
  unsubscribedAt: integer('unsubscribed_at', { mode: 'timestamp_ms' }),
  sync: text('sync', { mode: 'json' }).$type<NewsletterSync | null>(),
}, t => [index('cms_newsletter_status').on(t.status, t.createdAt)])

/**
 * Paiement reçu par Stripe Checkout (module `stripe`). Une ligne par session Checkout : la référence Stripe est unique,
 * un même événement reçu deux fois ne crée donc jamais deux paiements. Le produit est recopié tel qu'il était à l'achat.
 * Aucune suppression depuis le back-office : c'est une pièce comptable.
 */
export const payments = sqliteTable('cms_payments', {
  id: text('id').primaryKey(),
  /** Session Checkout (cs_…) : référence unique du paiement chez Stripe. */
  sessionId: text('session_id').notNull().unique(),
  /** Paiement Stripe (pi_…), connu une fois la session terminée ; sert au lien vers le tableau de bord et aux remboursements. */
  paymentIntent: text('payment_intent'),
  /** Collection et contenu achetés (le contenu a pu être supprimé depuis). */
  collection: text('collection').notNull(),
  entryId: text('entry_id').notNull(),
  /** Nom du produit au moment de l'achat. */
  title: text('title').notNull(),
  quantity: integer('quantity').notNull(),
  /** Montants en plus petite unité de la devise (centimes). `amount` : total payé, d'après Stripe. */
  unitAmount: integer('unit_amount').notNull(),
  amount: integer('amount').notNull(),
  refundedAmount: integer('refunded_amount').notNull().default(0),
  currency: text('currency').notNull(),
  email: text('email'),
  name: text('name'),
  /** Adresse de livraison, si le module la demande. */
  shipping: text('shipping', { mode: 'json' }).$type<import('../../shared/stripe').ShippingAddress | null>(),
  status: text('status').$type<import('../../shared/stripe').PaymentStatus>().notNull(),
  /** Paiement de test (clé sk_test_ / rk_test_) : aucun argent n'a circulé. */
  livemode: integer('livemode', { mode: 'boolean' }).notNull(),
  /** D'où venait l'acheteur (annonce, e-mail, autre site…), transmis par les métadonnées de la session ; null : rien de relevé. */
  origin: text('origin', { mode: 'json' }).$type<import('../../shared/attribution').StoredOrigin | null>(),
  /** Envoi de ce paiement à la régie publicitaire comme conversion (module Google Ads) ; null : rien à envoyer. */
  conversion: text('conversion', { mode: 'json' }).$type<import('../../shared/conversions').ConversionState | null>(),
  /** Facture établie par Stripe (in_…), s'il y en a une : son PDF se télécharge depuis « Paiements ». */
  invoice: text('invoice'),
  /** Abonnement (sub_…) dont ce paiement est une échéance. Pour une échéance suivante, `sessionId` porte la référence de la facture. */
  subscription: text('subscription'),
  /** Remise obtenue par un code promo, en plus petite unité de la devise. */
  discountAmount: integer('discount_amount').notNull().default(0),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
}, t => [index('cms_payments_created').on(t.createdAt), index('cms_payments_intent').on(t.paymentIntent)])

/**
 * Abonnement souscrit par Stripe Checkout (module `stripe`, collection déclarée `recurring`). Une ligne par
 * abonnement Stripe ; son état suit les événements signés de Stripe. Chaque échéance payée est un paiement
 * (`cms_payments`). Comme les paiements, rien ne se supprime depuis le back-office.
 */
export const subscriptions = sqliteTable('cms_subscriptions', {
  id: text('id').primaryKey(),
  /** Abonnement (sub_…) : référence unique chez Stripe. */
  subscriptionId: text('subscription_id').notNull().unique(),
  collection: text('collection').notNull(),
  entryId: text('entry_id').notNull(),
  /** Nom de l'offre au moment de la souscription. */
  title: text('title').notNull(),
  /** Montant de chaque échéance, en plus petite unité de la devise, et périodicité. */
  amount: integer('amount').notNull(),
  currency: text('currency').notNull(),
  interval: text('interval').$type<import('../../shared/stripe').RecurringInterval>().notNull(),
  status: text('status').$type<import('../../shared/stripe').SubscriptionStatus>().notNull(),
  email: text('email'),
  name: text('name'),
  livemode: integer('livemode', { mode: 'boolean' }).notNull(),
  /** Fin de la période payée : date du prochain prélèvement, ou de la fin si la résiliation est demandée. */
  currentPeriodEnd: integer('current_period_end', { mode: 'timestamp_ms' }),
  cancelAtPeriodEnd: integer('cancel_at_period_end', { mode: 'boolean' }).notNull().default(false),
  canceledAt: integer('canceled_at', { mode: 'timestamp_ms' }),
  origin: text('origin', { mode: 'json' }).$type<import('../../shared/attribution').StoredOrigin | null>(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
}, t => [index('cms_subscriptions_created').on(t.createdAt)])

/**
 * Rendez-vous pris sur le site (module `appointments`). La prestation est recopiée telle qu'elle était à la
 * réservation : ses réglages peuvent changer ensuite. `start` et `end` sont des instants ; le battement gardé libre
 * après le rendez-vous n'y est pas compté (il l'est dans `cms_appointment_slots`).
 */
export const appointments = sqliteTable('cms_appointments', {
  id: text('id').primaryKey(),
  /** Identifiant de la prestation dans les réglages, et son nom au moment de la réservation. */
  service: text('service').notNull(),
  serviceLabel: text('service_label').notNull(),
  start: integer('start', { mode: 'timestamp_ms' }).notNull(),
  end: integer('end', { mode: 'timestamp_ms' }).notNull(),
  /** `pending` : en attente de l'acompte, le créneau est gardé une demi-heure. */
  status: text('status').$type<import('../../shared/appointments').AppointmentStatus>().notNull(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  phone: text('phone'),
  note: text('note'),
  /** Langue du site au moment de la réservation : celle des e-mails. */
  locale: text('locale').notNull(),
  /** Où a lieu le rendez-vous, tel que réglé à la réservation. */
  location: text('location'),
  /** D'où venait le visiteur (annonce, e-mail, autre site…) ; null : rien de relevé, ou rendez-vous saisi dans le back-office. */
  origin: text('origin', { mode: 'json' }).$type<import('../../shared/attribution').StoredOrigin | null>(),
  /** Acompte demandé, en plus petite unité de la devise (0 : aucun), et sa devise. */
  depositAmount: integer('deposit_amount').notNull().default(0),
  currency: text('currency'),
  /** Acompte reçu : date de l'événement signé de Stripe. */
  paidAt: integer('paid_at', { mode: 'timestamp_ms' }),
  /** Qui a saisi le rendez-vous dans le back-office ; null : le visiteur lui-même. */
  createdBy: text('created_by'),
  cancelledAt: integer('cancelled_at', { mode: 'timestamp_ms' }),
  /** `visitor`, `staff`, ou `expired` (acompte jamais réglé). */
  cancelledBy: text('cancelled_by').$type<'visitor' | 'staff' | 'expired'>(),
  reminderSentAt: integer('reminder_sent_at', { mode: 'timestamp_ms' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
}, t => [index('cms_appointments_start').on(t.start), index('cms_appointments_status').on(t.status, t.start)])

/**
 * Cases de cinq minutes occupées par les rendez-vous en cours (battement compris). La clé primaire fait le travail :
 * une case ne s'insère qu'une fois, deux réservations simultanées du même créneau ne peuvent donc pas réussir toutes
 * les deux. Les cases d'un rendez-vous annulé sont effacées.
 */
export const appointmentSlots = sqliteTable('cms_appointment_slots', {
  at: integer('at').primaryKey(),
  appointmentId: text('appointment_id').notNull().references(() => appointments.id, { onDelete: 'cascade' }),
}, t => [index('cms_appointment_slots_appointment').on(t.appointmentId)])

/**
 * Erreur relevée sur le site (module `monitoring`) : une ligne par erreur distincte (`fingerprint`), avec le nombre de
 * fois où elle s'est produite. Rien de personnel : ni adresse IP, ni paramètres de l'adresse (voir shared/monitoring.ts).
 */
export const errors = sqliteTable('cms_errors', {
  id: text('id').primaryKey(),
  /** Ce qui fait que deux erreurs sont la même : origine, nom, message sans ses parties variables, endroit du code. */
  fingerprint: text('fingerprint').notNull().unique(),
  source: text('source').$type<import('../../shared/monitoring').ErrorSource>().notNull(),
  type: text('type').notNull(),
  message: text('message').notNull(),
  /** Pile d'appels et contexte de la dernière fois. */
  stack: text('stack').notNull(),
  path: text('path').notNull(),
  method: text('method').notNull(),
  status: integer('status'),
  browser: text('browser').notNull(),
  /** Version du core au moment de la dernière fois. */
  release: text('release').notNull(),
  count: integer('count').notNull().default(1),
  firstAt: integer('first_at', { mode: 'timestamp_ms' }).notNull(),
  lastAt: integer('last_at', { mode: 'timestamp_ms' }).notNull(),
  /** Marquée « corrigée » ; elle redevient ouverte si elle se reproduit. */
  resolvedAt: integer('resolved_at', { mode: 'timestamp_ms' }),
}, t => [index('cms_errors_last').on(t.lastAt)])

/** Vérification du site par lui-même (module `monitoring`), toutes les cinq minutes : a-t-il répondu, en combien de temps. Sept jours sont gardés. */
export const uptimeChecks = sqliteTable('cms_uptime_checks', {
  at: integer('at', { mode: 'timestamp_ms' }).primaryKey(),
  ok: integer('ok', { mode: 'boolean' }).notNull(),
  status: integer('status'),
  ms: integer('ms').notNull(),
  detail: text('detail').notNull(),
})

export const verification = sqliteTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }),
  updatedAt: integer('updated_at', { mode: 'timestamp' }),
})

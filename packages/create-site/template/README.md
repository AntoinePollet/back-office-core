# __SITE_NAME__

Site vitrine avec son back-office. Le projet étend `backoffice-core` : le core apporte l'interface d'administration
(`/admin`), l'API des contenus et les fonctions de lecture ; ce dépôt contient ce qui est propre au site.

| Fichier | Rôle |
| --- | --- |
| `cms.config.ts` | Les contenus modifiables par le client : pages uniques (`singleton`) et listes (`collection`) |
| `app/pages/` | Les pages du site (Vue, Tailwind 4, daisyUI 5) |
| `app/layouts/default.vue` | En-tête et pied de page communs |
| `app/app.config.ts` | Nom du site affiché dans les pages |
__HOSTING_FILES__| `.npmrc` | Réglage de pnpm indispensable avec la dépendance git vers le core (voir le commentaire du fichier) |
| `renovate.json`, `.github/workflows/` | Mises à jour du core et mises en ligne automatiques (voir « Mettre à jour le core ») |

__HOSTING_NOTE__## Lancer en local

Il faut Node 22.21 ou plus récent (ou 24.11 et plus) et pnpm 9 ou plus récent.

```sh
pnpm install
pnpm db:migrate     # crée la base locale dans .wrangler/ (à refaire après une mise à jour du core)
pnpm dev            # http://localhost:3000
```

Ouvrir `http://localhost:3000/admin` : à la première visite, le back-office propose de créer le compte administrateur.
En local, la base, les images et les comptes vivent dans `.wrangler/` et n'ont aucun lien avec le site en ligne.
Pour repartir de zéro : arrêter le serveur, supprimer `.wrangler/`, relancer `pnpm db:migrate`.

`pnpm typecheck` vérifie les types, y compris l'usage des contenus dans les pages.

## Lire les contenus dans une page

Les fonctions sont disponibles sans import, et typées d'après `cms.config.ts` :

```vue
<script setup lang="ts">
const { data: home } = await useSingleton('home')                          // une page unique
const { data: articles } = await useCollection('articles')                 // toute une collection
const { data: page } = await useCollectionPage('articles', { limit: 10 })  // une page de résultats
const { data: article } = await useEntry('articles', () => route.params.slug as string)
useCmsSeo(article)                                                         // titre, description, carte de partage
</script>

<template>
  <CmsImage :media="article?.cover" sizes="(min-width: 48rem) 45rem, 100vw" />
</template>
```

### Cadrage des images

Dans la médiathèque, la personne qui gère le site clique sur une image pour dire où est le sujet (son **point
d'intérêt**). `<CmsImage>` s'en sert tout seul :

```vue
<!-- Recadrée par le navigateur (object-cover) : le sujet reste visible, rien à écrire de plus. -->
<CmsImage :media="article.cover" sizes="20rem" class="w-full aspect-[16/10] object-cover" />

<!-- Recadrée par le serveur aux proportions voulues, autour du sujet : le navigateur ne télécharge que la partie affichée. -->
<CmsImage :media="article.cover" ratio="1/1" sizes="12rem" class="w-full rounded-full" />
<CmsImage :media="article.cover" :width="400" :height="300" />
```

Proportions servies : `1/1`, `5/4`, `4/3`, `3/2`, `16/10`, `16/9`, `2/1`, `21/9`, `3/1`, et en hauteur `4/5`, `3/4`, `2/3`,
`9/16` ; une autre valeur est ramenée à la plus proche. Sans `<CmsImage>` : `cmsImageUrl(photo, 640, '1/1')` donne l'adresse
de l'image recadrée, et `cmsObjectPosition(photo)` la valeur CSS `object-position` à poser sur une balise `<img>` écrite à la
main (ou sur une image de fond : `background-position`). Le point lui-même est dans `photo.focus` (`{ x, y }` de 0 à 1, ou `null`).

Un contenu n'apparaît sur le site qu'une fois publié. Avec plusieurs langues, chaque fonction accepte `{ locale: 'en' }` ;
sans cette option, c'est la langue par défaut.

Pour ajouter un type de contenu : le déclarer dans `cms.config.ts` (le serveur de développement redémarre, le back-office
affiche le nouveau menu), puis créer la page dans `app/pages/`. Il n'y a pas de migration de base à écrire.

## Référencement

Un contenu déclaré avec `seo: true` (et un `path`) a un onglet « Référencement » dans le back-office : titre et
description pour les moteurs de recherche, titre et description propres au partage (facultatifs), image de partage,
« masquer des moteurs de recherche ». L'onglet montre l'aperçu du résultat Google et de la carte de partage, et une
liste de conseils ; l'écran « Référencement » du menu récapitule toutes les pages (état, points à voir, doublons).

Dans la page, une ligne suffit : `useCmsSeo(entry)` écrit le titre, la description, les balises de partage (`og:`,
`twitter:`), l'adresse canonique, les liens entre langues, le nom du site pour Google sur l'accueil, et les données
structurées de la page (voir plus bas).

Deux réglages du site, dans `cms.config.ts`, valent pour toutes les pages et sont repris par l'aperçu du back-office :

```ts
site: {
  name: 'Mon site', url: 'https://mon-site.fr', locales: ['fr'], defaultLocale: 'fr',
  titleSuffix: 'Mon site',        // « Titre de la page — Mon site » ; pas répété si le titre le contient déjà
  shareImage: '/partage.jpg',     // image de partage des pages qui n'en ont pas : fichier de public/, 1200 × 630 px
},
```

- Titre de référencement vide : le titre du contenu est utilisé (collections) ; pour une page unique, le suffixe seul.
- Titre et description de partage vides : ceux du référencement sont repris. Remplis, ils ne reçoivent pas le suffixe.
- Une page sans suffixe : `useCmsSeo(entry, { titleSuffix: false })`. Sans aucune donnée structurée (le site écrit
  déjà les siennes) : `useCmsSeo(entry, { structuredData: false })`.
- Les valeurs sont aussi dans `entry.seo` (`title`, `description`, `shareTitle`, `shareDescription`, `image`, `noindex`).
- Les seuils des conseils (longueurs, taille d'image…) sont regroupés et expliqués dans `shared/seo.ts` du core.
- L'onglet montre aussi les **titres de la page** (H1 à H6), lus dans la page elle-même, affichée sans être vue avec la
  saisie en cours. C'est donc le gabarit du site qui décide : chaque page doit avoir **un seul `<h1>`**, en général le
  titre du contenu (ou l'accroche d'une page unique), puis des `<h2>` et `<h3>` sans sauter de niveau. Les boutons
  « Titre de section (H2) » et « Sous-titre (H3) » des textes mis en forme produisent ces deux niveaux : dans le
  gabarit, ne mettez pas ce texte sous un titre de niveau plus bas que H1.

### Données structurées (JSON-LD)

Les moteurs de recherche lisent mieux une page qui dit ce qu'elle est : un article, des questions fréquentes, un
établissement avec son adresse et ses horaires. On déclare, sur un contenu, quels champs alimentent quel bloc ;
`useCmsSeo(entry)` place le résultat dans la page, et l'onglet Référencement en montre l'aperçu pendant la saisie.

```ts
import { defineCms, collection, singleton, f, sd, WEEKDAYS } from 'backoffice-core/config'

articles: collection({
  …, path: '/actualites/[slug]', titleField: 'title',
  structuredData: sd.article({ image: 'cover', datePublished: 'date', author: 'author' }),
}),
home: singleton({
  …, path: '/',
  structuredData: sd.faq({ items: 'faq', question: 'question', answer: 'answer' }),   // un répéteur et ses sous-champs
}),
settings: singleton({
  label: 'Coordonnées',
  structuredData: sd.organization({
    type: 'LocalBusiness',                    // ou plus précis : 'LegalService', 'Restaurant', 'Dentist', 'Store'…
    telephone: 'phone', email: 'email', streetAddress: 'street', postalCode: 'zip', addressLocality: 'city',
    addressCountry: sd.value('FR'),           // une valeur fixe à la place d'un champ
    openingHours: { items: 'hours', days: 'days', opens: 'opens', closes: 'closes' },
  }),
  fields: {
    …,
    hours: f.repeater({ label: 'Horaires', fields: {
      days: f.select({ label: 'Jours', multiple: true, options: WEEKDAYS }),
      opens: f.text({ label: 'Ouverture', placeholder: '09:00' }), closes: f.text({ label: 'Fermeture', placeholder: '18:00' }),
    } }),
  },
}),
```

- `sd.article()` : sans option, le titre du contenu, la description et l'image de l'onglet Référencement, et la date
  de mise en ligne sont utilisés. `type: 'BlogPosting'` ou `'NewsArticle'` au besoin.
- `sd.organization()` se déclare sur la page unique qui porte les coordonnées, qu'elle ait une adresse ou non. Le bloc
  est émis sur la page d'accueil, et sur cette page si elle en a une.
- Le **fil d'Ariane** n'a rien à déclarer : il est déduit des adresses. La page `/services/droit-des-affaires` a pour
  parents les pages uniques d'adresse `/` et `/services`, si elles existent et sont en ligne. Leur nom est leur
  `label` ; pour un autre nom, ou un nom par langue : `breadcrumb: 'Services'` ou `breadcrumb: { fr: 'Services', en: 'Services' }`.
  `breadcrumb: false` retire une page des fils d'Ariane.
- Rien n'est inventé : une propriété dont le champ est vide est absente, et un bloc sans l'essentiel (une FAQ sans
  question) n'est pas émis. Rien non plus en aperçu ni sur une page masquée des moteurs de recherche.
- Les blocs sont dans `entry.structuredData` quand on lit un seul contenu (`useEntry`, `useSingleton`), pas dans les
  listes. Pour vérifier une page en ligne : l'outil « Test des résultats enrichis » de Google.

## Recherche sur le site

`useCmsSearch` cherche dans les pages publiées, sans tenir compte des majuscules ni des accents. Chaque mot doit se
trouver dans la page ; celles dont le titre correspond viennent d'abord.

```vue
<script setup lang="ts">
const route = useRoute()
const q = ref(String(route.query.q ?? ''))
const { data: results, status } = useCmsSearch(q)          // options : { limit: 10, types: ['services'], locale: 'en' }
</script>

<template>
  <input v-model="q" type="search" aria-label="Rechercher sur le site">
  <p v-if="q.trim().length >= 2 && status !== 'pending' && !results?.items.length">Aucune page ne correspond.</p>
  <ul>
    <li v-for="r in results?.items" :key="`${r.type}:${r.id}`">
      <NuxtLink :to="r.path">{{ r.title }}</NuxtLink>
      <!-- L'extrait arrive en morceaux : ceux qui correspondent à la recherche sont à mettre en évidence. -->
      <p><template v-for="(part, i) in r.excerpt" :key="i"><mark v-if="part.match">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></p>
    </li>
  </ul>
</template>
```

- Sont cherchés les contenus qui ont une page (`path`) : leurs champs texte, texte long et texte mis en forme, répéteurs
  compris. `search: false` dans `cms.config.ts` en retire un (mentions légales, page de remerciement).
- Jamais de brouillon, ni de page masquée des moteurs de recherche.
- Chaque résultat donne `title`, `path`, `url`, `typeLabel`, `excerpt` et `image` (la vignette `list.thumbnail` de la
  collection, si elle en a une). `results.total` est le nombre de pages trouvées.
- Sans le composable : `GET /api/search?q=…&locale=fr&limit=10&types=services,articles`.
- La recherche relit les contenus publiés à chaque demande, puis la réponse est gardée en cache comme celle des
  contenus. C'est fait pour un site de quelques centaines de pages, pas pour un catalogue de dizaines de milliers.

## Flux RSS et llms.txt

Une collection dont chaque élément a sa page peut publier un **flux RSS** de ses derniers contenus :

```ts
articles: collection({
  …, path: '/actualites/[slug]', titleField: 'title',
  feed: true,
  // ou, pour choisir les champs : feed: { description: 'excerpt', date: 'date', image: 'cover', content: 'body', limit: 30 },
}),
```

- Adresse : `/feeds/articles.xml` ; pour une autre langue, `/feeds/en/articles.xml`.
- Sans réglage : la date de mise en ligne, la description de l'onglet Référencement (sinon le début du texte) et la
  vignette de la liste (`list.thumbnail`). `content` joint le texte entier : les lecteurs de flux affichent alors
  l'article complet.
- Dans une page (ou dans `app.vue` pour tout le site), `const feed = useCmsFeed('articles')` annonce le flux dans
  l'en-tête, pour les navigateurs et les lecteurs, et renvoie son adresse pour un lien « S'abonner ».
- Brevo, Mailchimp et d'autres savent envoyer une lettre à chaque nouveauté d'un flux RSS : c'est un moyen simple
  d'alimenter la lettre d'information.

Le site sert aussi **`/llms.txt`** : la liste des pages publiées avec leur résumé, en Markdown, à l'intention des
assistants (format llmstxt.org). Ce sont les mêmes pages que dans le plan du site, rien de plus. Deux réglages :

```ts
site: {
  …,
  description: 'Cabinet d\'avocats en droit des affaires, à Lyon.',   // la phrase d'introduction ; ou un texte par langue
  llms: false,                                                         // pour ne pas servir ce fichier
},
```

Un fichier `public/llms.txt` écrit à la main prend le dessus. `/llms.txt?locale=en` donne les pages d'une autre langue.

## Santé du site et tableau de bord

Le back-office s'ouvre sur un **tableau de bord** : ce qui attend la personne connectée (demandes de publication,
messages non lus, publications programmées en échec, modules à régler), les contenus en attente de publication, ceux
modifiés récemment, quelques chiffres des modules actifs et, pour l'administrateur, l'état du site (disponibilité,
sauvegardes, envoi d'e-mails). Chaque ligne mène à l'écran qui la détaille. Rien à régler.

L'écran **Santé du site** (menu Outils) examine les contenus en ligne que la personne peut modifier :

- **liens** : un champ lien qui vise un contenu supprimé ou retiré du site, une page du site qui ne répond plus, un
  autre site dont la page a disparu (404) ou qui ne répond pas. Les pages du site sont vérifiées par le navigateur,
  les autres sites par le serveur, quelques-uns à la fois ; un site qui refuse les vérifications automatiques
  (c'est fréquent pour les réseaux sociaux) est dit « non vérifiable », pas cassé ;
- **images sans texte alternatif**, parmi celles qui sont utilisées, avec un lien vers leur fiche dans la médiathèque ;
- **images lourdes** (plus de 1,5 Mo) ;
- **fichiers inutilisés** : ceux qu'aucun contenu, brouillon ou réglage ne cite.

Ce sont les versions publiées qui sont examinées : une correction disparaît de la liste une fois publiée. Les seuils
sont regroupés dans `shared/health.ts` du core.

## Typographie

L'écran **Apparence** règle aussi les polices du site :

- une **police pour le texte** et une **pour les titres**, parmi une vingtaine de polices libres (Inter, DM Sans,
  Lora, Fraunces, Playfair Display…), les polices du système (rien à télécharger), ou les vôtres ;
- une **échelle** pour la taille des titres (compacte, normale, ample) ;
- des **réglages fins**, niveau par niveau (texte courant, H1 à H4) : police, graisse, taille, interligne,
  espacement des lettres. Un réglage laissé vide n'est pas touché.

L'aperçu suit en direct ; le site change à l'enregistrement. Sans réglage, rien ne change : le site garde les polices
de son code.

- **Rien ne part vers un service tiers.** Les polices proposées voyagent avec le core et sont servies par le site
  (`/_cms/fonts/…`) ; seules celles qui sont choisies sont chargées, et celle du texte est préchargée. L'adresse des
  visiteurs n'est transmise à personne, il n'y a rien à ajouter au bandeau de consentement.
- **Vos polices** : « Envoyer » accepte des fichiers WOFF2 (de préférence), WOFF, TTF ou OTF, 2 Mo au plus, un par
  graisse et par style, ou un seul fichier variable. La famille, la graisse et le style sont devinés d'après le nom du
  fichier et se corrigent dans l'écran. Vérifiez que la licence de la police autorise son usage sur un site web.
- **Les titres réglés ici l'emportent sur les classes du gabarit** (`text-3xl`, `font-bold`) : c'est le back-office qui
  décide. Un titre qui doit garder le style prévu par le code porte la classe `cms-type-off`. Les grands titres se
  réduisent d'eux-mêmes sur un téléphone.
- Le code du site peut se servir des polices choisies : variables `--cms-font-body` et `--cms-font-heading`.
- Si le site pose un en-tête `Content-Security-Policy` : `font-src 'self'` suffit.
- Les seuils et la liste des polices sont dans `shared/fonts.ts` du core.

## Reprendre des contenus existants

Pour remplir le back-office avec des contenus déjà écrits ailleurs (ancien site, tableur, textes en dur dans les pages),
décrivez-les dans un fichier, par exemple `cms.import.json` à la racine du projet, puis lancez l'import contre un
back-office qui tourne :

```sh
CMS_EMAIL=moi@exemple.fr pnpm cms:import --dry-run     # simulation : dit ce qui serait fait, n'écrit rien
CMS_EMAIL=moi@exemple.fr pnpm cms:import               # en local (http://localhost:3000, `pnpm dev` lancé)
CMS_EMAIL=moi@exemple.fr pnpm cms:import --url https://monsite.fr
```

Le compte est un compte du back-office : l'import a ses droits, et les contenus sont vérifiés comme dans le formulaire.
Le mot de passe est demandé dans le terminal sans être affiché ; pour un lancement automatique, le donner par la
variable `CMS_PASSWORD` (jamais en option de la commande, qui resterait dans l'historique du terminal).

```json
{
  "singletons": {
    "settings": { "phone": "04 72 00 00 00", "email": "contact@exemple.fr" }
  },
  "collections": {
    "articles": [
      {
        "id": "ouverture",
        "title": "Ouverture du nouveau cabinet",
        "date": "2026-09-01",
        "excerpt": "Nous vous accueillons désormais rue de la République.",
        "cover": { "file": "/photos/cabinet.jpg", "alt": "La façade du cabinet" },
        "body": "<p>Venez nous rendre visite.</p>",
        "en": { "title": "Our new office is open" }
      }
    ]
  }
}
```

- Les valeurs se donnent par nom de champ (ceux de `cms.config.ts`), dans la langue par défaut. Une autre langue s'écrit
  dans un bloc à son code (`"en": { … }`), avec les seuls champs traduits.
- `id` (obligatoire dans une collection) est un nom de votre choix, stable. **Relancer l'import ne crée pas de doublon** :
  l'élément qui porte cet `id` est mis à jour. Seuls les champs écrits dans le fichier sont modifiés ; `null` vide un champ.
- Image ou fichier : un chemin. `"/photos/a.jpg"` est lu dans `public/`, `"photos/a.jpg"` à côté du fichier d'import.
  Le fichier est envoyé dans la médiathèque, une seule fois même s'il est cité plusieurs fois ou si l'import est relancé.
  Texte alternatif : `{ "file": "…", "alt": "…" }`, ou `"alt": { "fr": "…", "en": "…" }`.
  Point d'intérêt d'une image (où se trouve le sujet, de 0 à 1 depuis la gauche et le haut) :
  `{ "file": "…", "focus": { "x": 0.3, "y": 0.2 } }`.
- Dossier de la médiathèque : `{ "file": "photos/toit-1.jpg", "folder": "Chantiers/Toiture" }` range le fichier dans
  le dossier « Toiture » du dossier « Chantiers » (`/` sépare les niveaux, 3 au plus). Les dossiers manquants sont créés ;
  un dossier existant est retrouvé par son nom (majuscules comprises), donc relancer l'import ne crée pas de doublon.
  Un fichier déjà dans la médiathèque est déplacé dans ce dossier ; sans `"folder"`, il reste où il est. Ranger un fichier
  ne change pas son adresse : les pages qui l'affichent ne sont pas touchées. Créer des dossiers et déplacer des fichiers
  demande un compte qui peut gérer la médiathèque (éditeur ou administrateur).
- Galerie (champ `image` ou `file` avec `multiple: true`) : une liste, dans l'ordre d'affichage, de chemins ou d'objets ;
  la légende (`"caption"`, si le champ a `captions: true`) est propre à cette galerie, le texte alternatif au fichier :
  `"photos": ["/photos/a.jpg", { "file": "photos/b.jpg", "alt": "Vue de la salle", "caption": "Marseille (13)" }]`.
  Dans un répéteur, chaque élément a sa propre liste.
- Relation : l'`id` d'un élément de la collection visée, présent dans le même fichier (un tableau pour un champ multiple).
- Lien : `"https://…"`, `"/contact"`, `{ "url": "…", "label": "…", "newTab": true }`, ou une page du site :
  `{ "page": "articles", "id": "ouverture" }` (`{ "page": "home" }` pour une page unique).
- Liste d'éléments (répéteur) : un tableau d'objets. Texte mis en forme : du HTML. Date : `"2026-09-01"`.
- `"slug"` fixe l'adresse de la page, `"seo": { "title", "description", "shareTitle", "shareDescription", "image", "noindex" }`
  le référencement (`shareTitle` et `shareDescription` : titre et description propres au partage, facultatifs).
- Les éléments sont **publiés** ; `"status": "draft"` sur un élément (ou à la racine du fichier), ou l'option `--draft`,
  les laisse en brouillon.
- **Anciennes adresses** (refonte d'un site) : une rubrique `"redirections"` à la racine du fichier, pour que les adresses
  de l'ancien site mènent aux nouvelles pages :
  `"redirections": [{ "from": "/nos-services.html", "to": "/services" }, { "from": "/droit-affaires.php", "to": { "page": "services", "id": "droit-des-affaires" } }]`.
  `to` est une adresse (`"/…"` ou `"https://…"`) ou une page du site (elle suit alors la page si son adresse change ;
  `"locale": "en"` pour une autre langue) ; `"status": 302` pour une redirection provisoire. Relancer l'import met à jour
  les redirections déjà présentes. Compte éditeur ou administrateur. Voir « Redirections » plus bas.

Le fichier peut aussi être un module (`cms.import.mjs` ou `.ts`) dont l'export par défaut est cet objet, ou une fonction
qui le renvoie : pratique pour le calculer à partir d'autres données. Le fichier est vérifié en entier avant le premier
envoi ; ensuite, une erreur sur un élément n'empêche pas d'importer les autres, et la commande se termine en erreur.

## Redirections et pages introuvables

Écran « Redirections » du back-office (administrateur et éditeur). Rien à écrire dans le site.

- **Quand l'adresse d'une page publiée change**, sa redirection se crée toute seule (elle figure dans la liste comme
  « Automatique »). **Pour une ancienne adresse d'un précédent site**, on l'ajoute à la main (« Ajouter »), en lot
  (« Importer une liste » : `ancienne adresse ; nouvelle adresse` par ligne, ou un fichier CSV à deux colonnes), ou par
  la rubrique `redirections` du fichier d'import ci-dessus.
- La destination est une **page du site** (la redirection suit la page si son adresse change) ou une **adresse libre**
  (`/chemin` ou `https://…`). Définitive (301, le cas habituel) ou provisoire (302).
- **Une redirection ne s'applique que si aucune page ne répond** à l'ancienne adresse : une page en ligne (ou une page
  `.vue` du site) passe toujours avant. Elle vaut pour toute adresse du site, y compris celles qu'aucune page ne gère.
- **Adresses exactes seulement** : pas de motif avec « * ». Pour comparer, le nom de domaine, les majuscules, la barre
  finale, les paramètres (`?…`) et l'encodage des accents ne comptent pas : `https://ancien.fr/Caf%C3%A9/?x=1` et `/café`
  sont la même ancienne adresse. Les paramètres de la demande sont recopiés sur la destination (`?utm_source=…`).
- Refusé, avec un message clair : une adresse du back-office ou technique (`/admin`, `/api`, `/media`, `/_…`,
  `sitemap.xml`, `robots.txt`), la page d'accueil, une redirection vers elle-même, une boucle, un doublon, l'adresse
  d'une page en ligne. Une **chaîne** (A → B alors que B → C) est signalée et aplatie sur demande (A → C) ; l'import
  en lot l'aplatit de lui-même et le dit.
- Si la page visée est supprimée ou retirée du site, la redirection attend (le visiteur voit la page 404, la liste le
  signale) et reprend à la restauration ou à la republication.
- **Pages introuvables** (second onglet) : les adresses demandées par des visiteurs sans rien trouver, avec le nombre de
  demandes et la page d'où ils venaient, et un bouton « Créer une redirection ». Aucune donnée personnelle n'est gardée
  (ni adresse IP, ni navigateur). Les balayages de robots (`/wp-login.php`, `/.env`…) ne sont pas comptés ; 500 adresses
  au plus sont conservées, et une adresse qui n'est plus demandée disparaît après 90 jours.

## Site en construction ou en maintenance

Écran **Disponibilité** du back-office (administrateurs) : le site passe **en construction** (site pas encore lancé)
ou **en maintenance** (« de retour bientôt »), puis revient **en ligne**, sans déploiement.

- Toutes les pages du site sont alors remplacées par une **page d'attente**, au choix parmi trois modèles (« Sobre »,
  « Image plein écran », « Couleur vive ») qui reprennent les couleurs de l'écran Apparence. On règle le titre et le
  message dans chaque langue (vides : un texte proposé), un contact (une adresse e-mail ou un numéro devient un bouton)
  et, pour le modèle image, une photo de la médiathèque. Un aperçu en direct montre la page pendant la saisie.
- **En construction** : réponse 200 marquée `noindex`, et `robots.txt` interdit l'exploration (sauf si le site a son
  propre `public/robots.txt`). **Maintenance** : réponse 503 avec `Retry-After` ; les moteurs de recherche
  comprennent que la coupure est temporaire et gardent les pages du site.
- **Ce qui reste servi** : le back-office, l'API (`/api/…`), les médias, les fichiers internes (`/_nuxt/…`) et toute
  adresse qui finit par une extension (`/robots.txt`, `/sitemap.xml`, `/favicon.ico`). Une route serveur du site qui
  sert une page HTML sans extension est remplacée comme les autres.
- **Voir le vrai site pendant la fermeture** : le mode aperçu (`/?preview=1` une fois connecté, ou un lien d'aperçu
  partagé, pour montrer le site à un client avant l'ouverture). Le back-office le rappelle par un bandeau « Site fermé ».
- La page d'attente est un document HTML autonome : elle n'utilise ni les pages ni les composants du site, et
  s'affiche même si une page du site est en erreur. Le changement d'état vide le cache du site et figure au journal
  d'activité.

## Mettre en ligne

### La première fois

`pnpm create-site` peut avoir déjà fait ces étapes. Sinon, dans l'ordre :

```sh
pnpm exec wrangler login                                    # une fois par machine
pnpm exec wrangler d1 create __ID__ --location weur --no-update-config
# reporter le database_id affiché dans wrangler.jsonc
pnpm exec wrangler r2 bucket create __BUCKET__ --location weur
pnpm exec wrangler d1 migrations apply DB --remote          # crée les tables
pnpm build
# premier déploiement, avec le secret des sessions tiré au hasard :
printf 'NUXT_AUTH_SECRET=%s\n' "$(openssl rand -hex 32)" > .secrets.env
pnpm exec wrangler deploy --secrets-file .secrets.env
rm .secrets.env
```

Puis ouvrir `/admin` sur l'adresse affichée par wrangler et **créer tout de suite le compte administrateur** :
tant qu'aucun compte n'existe, n'importe quel visiteur peut le créer.

Le secret `NUXT_AUTH_SECRET` reste enregistré chez Cloudflare : inutile de le fournir aux déploiements suivants.
Le changer (`pnpm exec wrangler secret put NUXT_AUTH_SECRET`) déconnecte tous les utilisateurs, rend illisibles les
clés d'API des modules et les adresses de webhook des workflows, et **invalide la double authentification de tous les
comptes** (voir « Double authentification »). Tout le chiffrement du site repose sur ce secret : il doit être long et
tiré au hasard (`openssl rand -hex 32`). S'il fait moins de 32 caractères, le site le signale dans ses journaux.

### Les fois suivantes

```sh
pnpm run deploy
```

La commande construit le site, applique les migrations manquantes à la base en ligne, puis déploie.
Une fois les secrets du déploiement posés sur GitHub (voir « Mettre à jour le core »), c'est inutile : chaque fusion
sur `main` fait la même chose toute seule.
Attention : `pnpm deploy` (sans `run`) est une autre commande, propre à pnpm.

### Nom de domaine

Dans le tableau de bord Cloudflare : Workers, `__ID__`, Réglages, Domaines et routes. Puis renseigner l'adresse dans
`cms.config.ts` (`site.url`) et redéployer : elle sert aux adresses canoniques, aux aperçus et aux e-mails.

### Envoi d'e-mails (facultatif)

Les e-mails du back-office (workflows, lien de nouveau mot de passe, notifications des formulaires) partent par Brevo
(`brevo()`) ou par Resend (`resend()`), selon le module déclaré dans `cms.config.ts`. Le plus simple : dans le
back-office, **Modules → Brevo** (ou **Resend**), coller la clé d'API et l'expéditeur, puis « Vérifier la connexion ».
La clé est enregistrée chiffrée et ne peut plus être relue ensuite. Si les deux modules sont déclarés, c'est le premier
réglé, dans l'ordre de `cms.config.ts`, qui envoie.

Avec Resend, le domaine de l'expéditeur doit être ajouté et vérifié dans Resend (« Domains ») ; avec une clé « Full
access », « Vérifier la connexion » contrôle aussi ce domaine. Une clé « Sending access » suffit pour envoyer.

On peut aussi les poser dans l'hébergement ; ce qui est saisi dans le back-office passe avant :

```sh
pnpm exec wrangler secret put NUXT_BREVO_API_KEY
pnpm exec wrangler secret put NUXT_RESEND_API_KEY  # ou celle-ci, avec resend()
pnpm exec wrangler secret put NUXT_EMAIL_FROM     # « Nom du site <contact@exemple.fr> », expéditeur validé dans Brevo ou Resend
```

Les clés saisies dans le back-office sont chiffrées avec `NUXT_AUTH_SECRET` : si ce secret change, il faut les saisir
à nouveau. Il en va de même de l'adresse d'un webhook, dans un workflow : elle porte souvent son propre jeton (Slack,
Zapier, Make…), elle est donc chiffrée dans la base et dans les sauvegardes. Un webhook ne peut pas viser le serveur
lui-même ni un réseau privé.

### Envoi de SMS (facultatif)

Le site sait aussi envoyer des SMS, par Brevo : le rappel d'un rendez-vous, ou l'action « Envoyer un SMS » d'un
workflow (être prévenu sur son téléphone d'une demande de devis, par exemple). Dans le back-office, **Modules →
Brevo** : remplir « Expéditeur des SMS », le nom que le téléphone affiche à la place d'un numéro (onze lettres ou
chiffres au plus, sans espace ni accent : « CabDurand »). Tant que ce réglage est vide, aucun SMS ne part.

- **Les SMS se paient à l'unité**, en crédits achetés dans Brevo (« SMS transactionnels »). « Vérifier la connexion »
  dit combien il en reste. Un texte de plus de 160 caractères compte pour plusieurs SMS ; le site le coupe au-delà de trois.
- **Le texte est ramené à l'alphabet des SMS** : « é », « è », « à » et « ù » restent, les autres accents et les
  guillemets typographiques sont remplacés (« ê » devient « e »), les émoticônes retirées. Sans cela, un seul
  caractère rare ferait tomber la limite d'un SMS à 70 caractères.
- **Les numéros s'écrivent comme on les écrit** (« 06 12 34 56 78 ») : le site ajoute l'indicatif du pays, 33 par
  défaut. Un numéro illisible ou un fixe français ne reçoit rien, et ce n'est pas compté comme un échec.
- **Les SMS ne partent que vers les pays réglés** (« Indicatifs des pays desservis par SMS » : la France
  métropolitaine sans réglage ; « 33, 32, 41 » pour y ajouter la Belgique et la Suisse, « 33, 262, 590, 596 » pour
  La Réunion et les Antilles). Un numéro vient souvent d'un visiteur, par un formulaire ou une réservation : sans
  cette règle, n'importe qui pourrait faire envoyer, aux frais du site, des SMS vers des numéros surtaxés lointains.
- Les SMS ne partent que par Brevo : un site qui envoie ses e-mails par Resend peut activer Brevo en plus, pour les
  SMS seulement (la clé d'API et l'expéditeur des SMS suffisent).

## Modules

Un module ajoute une fonction au site. L'écran **Modules** du back-office (administrateurs) les montre tous, rangés
par famille, avec un interrupteur « Activé » : on active ce dont on a besoin, puis on le règle. Un module déclaré dans
`cms.config.ts` est activé tant que personne ne le désactive dans le back-office ; un module non déclaré est désactivé
tant que personne ne l'active. Désactiver un module garde ses réglages, et on peut régler un module avant de l'activer.

Les formulaires (`forms`) et le paiement (`stripe`) ont besoin d'être décrits dans le code (les champs des formulaires,
les collections vendues) : ils ne s'activent dans le back-office qu'une fois déclarés dans `cms.config.ts`, et on peut
ensuite les y désactiver. Les autres modules n'ont pas besoin du code ; les déclarer sert à les avoir activés d'office :

```ts
import { brevo, forms } from 'backoffice-core/modules'

export default defineCms({
  site: { … },
  modules: [
    brevo(),
    forms({
      contact: {
        label: 'Contact',
        fields: {
          name: f.text({ label: 'Nom', required: true }),
          email: f.text({ label: 'E-mail', required: true, format: 'email' }),
          message: f.textarea({ label: 'Message', required: true }),
          consent: f.boolean({ label: 'J\'accepte que mes données soient utilisées pour me répondre', required: true }),
        },
      },
    }),
  ],
})
```

| Module | Ce qu'il apporte |
| --- | --- |
| `brevo()` | L'envoi des e-mails, et des SMS si leur expéditeur est réglé (rappel des rendez-vous, action d'un workflow). Réglages : clé d'API, expéditeur, expéditeur des SMS (facultatif), pays desservis par SMS (facultatif). |
| `resend()` | L'envoi des e-mails par Resend, à la place de Brevo. Réglages : clé d'API, expéditeur (domaine vérifié dans Resend). |
| `forms({ … })` | Des formulaires pour le site, avec des pièces jointes si on le veut (photos, PDF, documents). Chaque message est validé par le serveur, enregistré, visible dans « Messages reçus » (administrateurs et éditeurs) et peut déclencher un workflow. |
| `stripe({ … })` | Le paiement en ligne d'un produit à prix fixe ou d'un abonnement, sur la page de paiement de Stripe ; codes promo, factures PDF et stock en option. Le prix vient du back-office. Paiements visibles dans « Paiements » (administrateurs et éditeurs). Réglages : clé d'API, secret du webhook. |
| `analytics()` | La fréquentation du site dans l'écran « Audience » (administrateurs et éditeurs) : visites, pages vues, courbe par jour, pages les plus vues, sites d'origine. Par Cloudflare Web Analytics, sans cookie ni bandeau de consentement. Réglages : jeton de la balise, identifiant du site, identifiant du compte, jeton d'API en lecture. |
| `googleAnalytics()` | La même chose par Google Analytics 4. Il dépose des cookies : il ne mesure que les visiteurs qui l'acceptent dans le bandeau du module Consentement, à activer aussi. Réglages : identifiant de mesure, identifiant de la propriété, connexion Google (celle de Google Ads et de Search Console). |
| `plausible()` | La même chose par Plausible (plausible.io ou votre propre instance), sans cookie. Réglages : domaine du site, clé « Stats API », adresse de l'instance (facultative). `analytics({ provider: 'plausible' })` revient au même. |
| `turnstile()` | Un anti-robots pour les formulaires du site (Cloudflare Turnstile), le plus souvent invisible pour les visiteurs. Réglages : clé du site, clé secrète. Côté page : `<CmsTurnstile />`. |
| `newsletter()` | L'inscription à la lettre d'information, confirmée par e-mail. Inscrits visibles dans « Lettre d'information » (administrateurs et éditeurs), exportables, et reportés dans une liste Brevo ou une audience Resend. Réglage : la liste (facultative). Demande `brevo()` ou `resend()` réglé. Côté page : `useCmsNewsletter()`. |
| `appointments()` | La prise de rendez-vous en ligne : prestations, créneaux libres, confirmation et rappel par e-mail (et par SMS en option), annulation par le visiteur, acompte par Stripe en option. Les moments occupés d'un agenda externe (Google Agenda, Outlook, Apple) ne sont plus proposés. Réglages et agenda dans « Rendez-vous » (administrateurs et éditeurs) ; adresse de l'agenda externe dans les réglages du module. Côté page : `useCmsAppointments()`. |
| `googleBusiness()` | La note, les avis et les horaires de l'établissement sur Google Maps, à afficher avec `<CmsGoogleReviews />`. Réglages : identifiant de l'établissement, clé d'API Google Maps. |
| `assistant()` | Trois aides à la rédaction par l'API de Claude : texte alternatif d'une image, description d'une page, traduction d'un contenu. Toujours relues avant d'être enregistrées. Réglages : clé d'API Anthropic, modèle (facultatif). |
| `monitoring()` | Le suivi des erreurs (serveur et navigateur) et la surveillance du site toutes les cinq minutes, avec un e-mail quand il ne répond plus. Écran « Surveillance » (administrateurs). Réglages : destinataires, adresse surveillée, service extérieur, Sentry (tous facultatifs). |
| `searchConsole()` | Les chiffres de Google Search Console (recherches, clics, position) dans « Recherche Google » et « Pages et titres ». Lecture seule. Réglages : propriété, client OAuth, jeton. |

### Brancher un formulaire sur une page

```vue
<script setup lang="ts">
const form = useCmsForm('contact')   // les champs sont proposés par l'éditeur, d'après cms.config.ts
</script>

<template>
  <p v-if="form.sent.value">Merci, votre message est bien parti.</p>
  <form v-else @submit.prevent="form.submit()">
    <input v-model="form.values.email" type="email">
    <p v-if="form.errors.value.email">{{ form.errors.value.email }}</p>
    <!-- … les autres champs … -->
    <!-- Champ piège, à laisser invisible : seuls les robots le remplissent, et leur envoi est ignoré. -->
    <input v-model="form.trap.value" class="hidden" tabindex="-1" autocomplete="off" aria-hidden="true">
    <p v-if="form.error.value">{{ form.error.value }}</p>
    <button :disabled="form.pending.value">Envoyer</button>
  </form>
</template>
```

Types de champ acceptés : `text`, `textarea`, `number`, `boolean`, `select`, `date`, `file` (une pièce jointe, voir
ci-dessous). Un même visiteur ne peut pas envoyer plus de cinq messages en dix minutes. Les messages sont conservés
365 jours (réglable : `forms({ … }, { retentionDays: 90 })`).

Pour être prévenu par e-mail à chaque message : dans le back-office, **Workflows → Créer un workflow**, déclencheur
« Un formulaire du site est envoyé », action « Envoyer un e-mail » avec `{{ form.summary }}` dans le message et
`{{ fields.email }}` dans « Répondre à ». Pour l'être par SMS : action « Envoyer un SMS » (voir « Envoi de SMS »).

#### Pièces jointes

Un champ `f.file()` dans un formulaire laisse le visiteur joindre des fichiers : les photos d'un chantier pour un
devis, un CV, un plan.

```ts
forms({
  quote: {
    label: 'Demande de devis',
    fields: {
      name: f.text({ label: 'Nom', required: true }),
      email: f.text({ label: 'E-mail', required: true, format: 'email' }),
      photos: f.file({ label: 'Photos', multiple: true, max: 3, accept: ['image/*'], maxSize: 2 }),
      plan: f.file({ label: 'Plan (PDF)', accept: ['application/pdf'] }),
    },
  },
})
```

```vue
<script setup lang="ts">
const form = useCmsForm('quote')
</script>

<template>
  <form @submit.prevent="form.submit()">
    <!-- Un champ de fichier ne se lie pas par v-model : `attach` range les fichiers choisis dans le formulaire. -->
    <input type="file" multiple accept="image/*" @change="form.attach('photos', $event)">
    <p v-if="form.errors.value.photos">{{ form.errors.value.photos }}</p>
    <input type="file" accept="application/pdf" @change="form.attach('plan', $event)">
    <p v-if="form.errors.value.plan">{{ form.errors.value.plan }}</p>
    <!-- … les autres champs, le bouton … -->
  </form>
</template>
```

- **Options** : `multiple` (plusieurs fichiers, cinq au plus sans `max`, dix au maximum), `min` et `max`, `maxSize`
  (poids d'un fichier en mégaoctets : 5 par défaut, 10 au plus), `accept` (les types permis), `required`. Un envoi
  entier ne dépasse pas 30 Mo.
- **Types acceptés** : sans `accept`, des photos (JPEG, PNG, WebP, HEIC) et des PDF. On peut y ajouter GIF et AVIF
  (`'image/*'` désigne toutes les images), les documents Word, Excel et OpenDocument, le texte et le CSV, en donnant
  leur type (`'application/vnd.openxmlformats-officedocument.wordprocessingml.document'`, `'text/csv'`…). Le type est
  lu dans le fichier lui-même : un programme renommé en `.pdf` est refusé. Ni page HTML, ni SVG, ni archive.
- **Où vont les fichiers** : dans le stockage du site, sous un dossier (`_formulaires/`) que l'adresse `/media` ne
  sert jamais. Ils ne se téléchargent que depuis « Messages reçus », par un administrateur ou un éditeur. Un fichier
  vient d'un inconnu : le back-office le propose en téléchargement et ne l'affiche pas.
- **Rien n'est enregistré tant que tout le message n'est pas valable** : les fichiers partent avec le formulaire, en
  un seul envoi, et un envoi refusé (champ à corriger, type non permis, anti-robots) ne laisse rien dans le stockage.
- **Conservation** : les fichiers suivent leur message. Supprimé, ou arrivé au bout de sa durée de conservation, il
  les emporte. Comme les fichiers de la médiathèque, ils ne figurent pas dans les sauvegardes (qui portent la base).
- **Workflows** : `{{ form.summary }}` et `{{ fields.photos }}` donnent le nom et le poids des fichiers ; le lien
  `{{ form.adminUrl }}` mène au message, où ils se téléchargent. Les fichiers ne sont pas joints aux e-mails.

### Lettre d'information

Le site recueille les inscriptions ; il n'envoie pas la lettre lui-même. Le visiteur donne son adresse, reçoit un
e-mail, et n'est inscrit qu'après avoir cliqué sur le lien de cet e-mail : c'est ce qui prouve que l'adresse est la
sienne. L'écran **Lettre d'information** garde la date de la demande, celle de la confirmation et la page d'origine.

```vue
<script setup lang="ts">
const newsletter = useCmsNewsletter()
</script>

<template>
  <p v-if="newsletter.sent.value">Merci ! Un e-mail vient de vous être envoyé : cliquez sur son lien pour confirmer.</p>
  <form v-else @submit.prevent="newsletter.submit()">
    <input v-model="newsletter.email.value" type="email" autocomplete="email">
    <input v-model="newsletter.trap.value" class="hidden" tabindex="-1" autocomplete="off" aria-hidden="true">
    <p v-if="newsletter.error.value">{{ newsletter.error.value }}</p>
    <button :disabled="newsletter.pending.value">S'inscrire</button>
  </form>
</template>
```

- Le module s'active dans l'écran Modules, ou avec `newsletter()` dans `cms.config.ts`. Il a besoin d'un envoi
  d'e-mails réglé (Brevo ou Resend) : sans lui, l'e-mail de confirmation ne peut pas partir et l'inscription est refusée.
- **Envoyer la lettre** : dans les réglages du module, désignez une liste Brevo (son numéro : Contacts → Listes,
  colonne « ID ») ou une audience Resend (son identifiant). Chaque inscription confirmée y est ajoutée, chaque
  désinscription retirée ; les inscrits déjà là se reportent d'un clic depuis l'écran. La lettre part ensuite de Brevo
  ou de Resend, avec leur propre lien de désinscription. Une désinscription faite depuis une de leurs lettres est tenue
  par eux : elle n'apparaît pas dans le back-office.
- **Avec un autre outil** : « Exporter les inscrits » donne un fichier CSV où chaque inscrit a son lien de
  désinscription, à placer dans la lettre. Ce lien mène à une page qui pose la question ; c'est son bouton qui
  désinscrit (les messageries ouvrent les liens d'un e-mail avant la personne).
- La réponse du formulaire est la même que l'adresse soit déjà inscrite ou non. Un visiteur ne peut pas faire plus de
  cinq demandes en dix minutes ; une demande jamais confirmée est effacée au bout de sept jours. `<CmsTurnstile />`
  placé dans le formulaire le protège des robots.
- Les pages de confirmation et de désinscription sont affichées par le core, en français ou en anglais, aux couleurs
  de l'écran Apparence. Pour y mettre les vôtres : `newsletter({ confirmedPath: '/lettre/merci', unsubscribedPath: '/lettre/au-revoir' })`.
- Workflows : « Quelqu'un confirme son inscription » et « Quelqu'un se désinscrit », avec `{{ subscriber.email }}` et
  `{{ subscriber.unsubscribeUrl }}`.
- Les liens envoyés par e-mail sont signés avec `NUXT_AUTH_SECRET` : s'il change, les liens déjà envoyés ne valent plus.
- « Effacer » un inscrit supprime son adresse du back-office et de la liste du service d'envoi (demande d'effacement).

### Prise de rendez-vous

Le module **Prise de rendez-vous** s'active dans l'écran Modules (ou `appointments()` dans `cms.config.ts`). Le
visiteur choisit une prestation et un créneau libre, laisse son nom et son e-mail, et reçoit une confirmation avec un
lien pour ajouter le rendez-vous à son agenda ou l'annuler. Il n'a pas de compte à créer.

Tout se règle dans l'écran **Rendez-vous**, onglet « Réglages » (administrateur) : les prestations et leur durée, les
horaires de la semaine, l'écart entre deux créneaux, le battement après un rendez-vous, les délais (réserver au moins
tant d'heures à l'avance, jusqu'à tant de jours, annuler en ligne jusqu'à tant d'heures avant), le rappel par e-mail
(et par SMS), les fermetures (congés, jours fériés) et le lieu. Les heures sont celles du site (`site.timeZone`, Paris par défaut).

```vue
<script setup lang="ts">
const booking = useCmsAppointments()
</script>

<template>
  <button v-for="s in booking.services.value" :key="s.id" @click="booking.service.value = s.id">{{ s.label }}</button>
  <div v-for="day in booking.days.value" :key="day.date">
    {{ day.date }}
    <button v-for="slot in day.slots" :key="slot.at" @click="booking.slot.value = slot.at">{{ slot.time }}</button>
  </div>
  <form v-if="booking.slot.value" @submit.prevent="booking.submit()">
    <input v-model="booking.values.name"> <input v-model="booking.values.email" type="email">
    <button :disabled="booking.pending.value">Réserver</button>
    <p v-if="booking.error.value">{{ booking.error.value }}</p>
  </form>
  <p v-if="booking.done.value">Votre rendez-vous est confirmé : un e-mail vient de vous être envoyé.</p>
</template>
```

`booking.next()` et `booking.previous()` changent de semaine ; `booking.errors` donne le message de chaque champ ;
`booking.trap` et `<CmsTurnstile />` s'emploient comme pour un formulaire. La page d'exemple du modèle est
`app/pages/rendez-vous.vue`.

À savoir :

- **Un seul agenda.** Deux rendez-vous ne se chevauchent jamais, quelle que soit la prestation. Deux visiteurs qui
  demandent le même créneau au même instant : un seul l'obtient, l'autre est invité à en choisir un autre.
- **E-mails.** La confirmation, le rappel et l'annulation partent par le module d'envoi d'e-mails (Brevo ou Resend),
  en français ou en anglais selon la langue de la page. Sans envoi réglé, les rendez-vous sont enregistrés mais rien
  ne part : l'écran le signale.
- **Le professionnel** voit ses rendez-vous jour par jour, peut en saisir un lui-même (pris par téléphone : sans les
  délais imposés aux visiteurs), en annuler un avec un mot d'explication, exporter le tout en CSV, et **abonner son
  agenda** (Google Agenda, Outlook, Apple) à l'adresse donnée en bas des réglages. Cette adresse donne accès aux noms
  et coordonnées : elle ne se partage pas. Si elle a été donnée à quelqu'un qui ne doit plus voir les rendez-vous,
  « Renouveler l'adresse » (au même endroit, administrateurs) la remplace : l'ancienne cesse aussitôt de répondre, et
  les agendas abonnés sont à réabonner à la nouvelle.
- **Tenir compte de son agenda.** Pour ne pas recevoir un rendez-vous pendant une réunion ou un rendez-vous
  personnel : **Modules → Prise de rendez-vous**, « Agenda externe (adresse iCal) ». Les moments occupés de cet agenda
  ne sont alors plus proposés aux visiteurs. L'adresse à coller : dans Google Agenda, paramètres de l'agenda →
  « Adresse secrète au format iCal » ; dans Outlook, Paramètres → Calendrier → Calendriers partagés → « Publier un
  calendrier », lien ICS ; chez Apple, partager l'agenda en « Calendrier public » (une adresse `webcal://` convient).
  Un second agenda peut être ajouté (personnel et professionnel). À savoir :
  - seuls les horaires sont lus, jamais les titres ni les participants ; l'adresse est enregistrée chiffrée et ne peut
    plus être relue ;
  - un événement marqué « disponible » ou annulé n'occupe rien ; une journée entière marquée « occupé » ferme la
    journée ; les événements répétés sont pris en compte, avec leurs exceptions ;
  - l'agenda est relu toutes les dix minutes environ, et juste avant chaque réservation : un événement tout juste
    créé peut mettre quelques minutes à compter (Google lui-même met parfois plus longtemps à mettre à jour l'adresse
    iCal d'un agenda) ;
  - si l'agenda ne répond plus, les créneaux tiennent compte de ce qui était connu, et l'écran « Rendez-vous »
    (onglet « Réglages ») le signale, avec la raison ; « Relire maintenant » force une lecture ;
  - le professionnel qui saisit lui-même un rendez-vous dans le back-office n'est pas retenu par cet agenda : il y
    note souvent lui-même ce rendez-vous.
- **Rappel par SMS.** Dans les réglages, « Rappeler aussi par SMS » envoie le rappel, au même moment que l'e-mail,
  au numéro de portable laissé à la réservation (le téléphone reste facultatif). Il demande l'envoi de SMS réglé
  (voir « Envoi de SMS ») ; `booking.info.value?.smsReminder` permet à la page de le dire au visiteur.
- **Acompte.** Avec le module Stripe actif et réglé, une prestation peut demander un acompte : le visiteur est conduit
  à la page de paiement de Stripe, son créneau est gardé une demi-heure, et le rendez-vous n'est confirmé qu'à
  réception du paiement (qui figure dans « Paiements »). Un acompte jamais réglé rend le créneau. Le remboursement
  d'un acompte se fait dans Stripe. Pour un site qui ne vend rien d'autre, déclarer `stripe()` sans collection suffit.
- **Workflows** : « Un rendez-vous est pris » et « Un rendez-vous est annulé », avec la prestation, la date et les
  coordonnées, pour prévenir quelqu'un par e-mail ou par SMS, ou appeler un autre outil.
- **Données personnelles** : un rendez-vous terminé est effacé au bout de treize mois ; on peut en effacer un à la
  main (demande d'effacement).

### Provenance des contacts (annonces, e-mails, moteurs de recherche)

Rien à écrire dans les pages : le core relève d'où vient chaque visiteur et le joint à ses messages (`useCmsForm`) et
à ses paiements (`useCmsCheckout`). Dans « Messages reçus » et « Paiements », un tableau dit combien viennent de
Google Ads, d'une autre publicité, d'un e-mail, d'un réseau social, d'un moteur de recherche, d'un autre site ou d'un
accès direct, avec le détail par campagne ; un clic sur un canal filtre la liste, et l'export CSV a les colonnes de
provenance. Les workflows reçoivent `{{ origin.channel }}`, `{{ origin.campaign }}`, `{{ origin.term }}` et
`{{ origin.source }}`.

- **Ce qui est relevé** : les paramètres `utm_source`, `utm_medium`, `utm_campaign`, `utm_id`, `utm_term`, `utm_content` de la
  page d'arrivée, l'identifiant de clic des régies (`gclid` de Google Ads — à laisser activé dans Google Ads,
  « Balisage automatique » —, `msclkid`, `fbclid`…), le domaine du site précédent (pas son adresse complète, qui peut
  contenir la recherche du visiteur) et la page d'arrivée. Le serveur contrôle tout et décide lui-même du canal.
- **Pour les autres régies et les e-mails**, ajouter les paramètres `utm_*` aux liens : `utm_medium=cpc` (ou `paid_social`)
  pour une publicité, `utm_medium=email` pour une lettre d'information.
- **Par défaut, la provenance n'est gardée qu'en mémoire, le temps de la visite** (navigation dans le site comprise) :
  rien n'est écrit sur l'appareil du visiteur, aucun bandeau n'est nécessaire pour cela. Un visiteur qui revient plus
  tard compte en « Accès direct ».
- **La garder plusieurs jours** demande l'accord du visiteur : `site: { attribution: { rememberDays: 30 } }` dans
  `cms.config.ts`, et le module **Consentement** (ci-dessous), qui demande cet accord. Sans accord, rien n'est écrit.
  Avec un autre bandeau que celui du core, appelez `cmsAttributionConsent(true)` quand le visiteur accepte (à chaque
  chargement de page où son accord est connu) et `cmsAttributionConsent(false)` s'il le retire.
- **Désactiver** : `site: { attribution: false }`.

### Consentement des visiteurs (bandeau)

Le module **Consentement** s'active dans l'écran Modules. Le core pose alors un bandeau en bas des pages du site
(jamais dans le back-office ni dans un aperçu) : « Tout refuser » et « Tout accepter » ont la même forme, côte à côte,
« Personnaliser » montre chaque finalité sans rien cocher d'avance. Rien n'est écrit sur l'appareil avant le choix ; le
choix est gardé six mois, puis redemandé (ou dès qu'une finalité s'ajoute). Le bandeau est en français ou en anglais
selon la langue de la page. Le core apporte deux finalités : « Mesure de la publicité » quand le site relève la
provenance des contacts, et « Mesure d'audience » quand le module Google Analytics mesure le site.

**À faire dans le site** : placer le lien qui permet de changer d'avis, dans le pied de page par exemple. Il n'affiche
rien tant que le module n'est pas actif.

```vue
<CmsConsentLink />                                  <!-- « Gérer mes cookies » -->
<CmsConsentLink>Mes choix de confidentialité</CmsConsentLink>
```

Dans **Modules → Consentement**, saisir l'adresse de la page « politique de confidentialité » : le bandeau y renvoie.

- **Finalité « Mesure de la publicité »** : proposée par le core dès que la provenance des contacts est relevée. Avec
  l'accord du visiteur, sa provenance peut être gardée d'une visite à l'autre (`site.attribution.rememberDays`) et
  l'accord est enregistré avec son message ou son paiement. Vous n'avez alors plus à appeler vous-même
  `cmsAttributionConsent` : le bandeau s'en charge.
- **Vos propres finalités** (vidéos YouTube, carte, discussion en ligne…) se déclarent dans `cms.config.ts`, et la page
  les respecte elle-même :

  ```ts
  consent({ purposes: { video: { label: 'Vidéos YouTube', description: 'Afficher les vidéos hébergées par YouTube.' } } })
  ```

  ```vue
  <script setup lang="ts">
  const consent = useCmsConsent()
  </script>
  <template>
    <iframe v-if="consent.allows('video')" src="https://www.youtube-nocookie.com/embed/…" />
    <button v-else @click="consent.open()">Accepter les vidéos YouTube pour l'afficher</button>
  </template>
  ```

  Tant que le visiteur n'a pas choisi, `allows()` répond non. Chaque changement est aussi annoncé par l'événement
  `cms:consent` de `window`, pour un script qui n'est pas dans une page Vue.
- **Couleurs** : `--cms-consent-accent` (boutons) et `--cms-consent-accent-text` (leur texte), à poser sur `:root`.
  Le bandeau suit le mode clair ou sombre de l'appareil.
- **Quand l'activer** : seulement s'il y a quelque chose à demander. La mesure d'audience du core (Cloudflare Web
  Analytics, Plausible) est sans cookie et n'en a pas besoin, pas plus que la provenance gardée le temps de la visite.
- Le choix reste sur l'appareil du visiteur : le serveur n'en tient pas de registre.

### Google Ads : dépense des campagnes et coût par contact

Le module **Google Ads** s'active dans l'écran Modules (ou `googleAds()` dans `cms.config.ts`). Il lit les campagnes
du compte (affichages, clics, dépense, conversions vues par Google) et les rapproche des contacts que le site a
enregistrés lui-même (messages reçus, paiements réussis venus d'une annonce) : l'écran « Annonces Google » donne les
contacts et le **coût par contact** de chaque campagne.

L'administrateur peut aussi, depuis cet écran, **mettre une campagne en pause, la relancer et changer son budget par
jour**. Rien d'autre n'est modifié dans Google Ads. Chaque action demande une confirmation, relit d'abord l'état de la
campagne chez Google (un budget changé entre-temps dans Google Ads n'est jamais écrasé) et est inscrite au journal
d'activité. Le budget ne se change d'ici que dans le cas simple : un budget par jour, propre à la campagne. Un budget
partagé entre plusieurs campagnes, ou fixé pour toute une période, se règle dans Google Ads. Pour ces actions, le
compte Google qui a créé le jeton doit avoir l'accès « Standard » ou « Administrateur » au compte Google Ads ; avec un
accès en lecture seule, les chiffres s'affichent et les actions sont refusées avec un message clair.

**Côté Google, une fois** (les mêmes identifiants peuvent servir à tous vos sites) :

1. Dans la [console Google Cloud](https://console.cloud.google.com), créer un projet, y activer **Google Ads API**,
   puis, sur la page « Google Ads API → Overview », demander le niveau d'accès **Explorer** (le niveau « Test » de
   départ ne lit que des comptes de test). Il n'y a plus de « jeton développeur » à demander.
2. « Identifiants » → « Créer des identifiants » → **ID client OAuth** (type « Application Web », avec
   `https://developers.google.com/oauthplayground` comme URI de redirection). Passer l'écran de consentement OAuth en
   production : en mode « Test », le jeton créé à l'étape suivante cesse de marcher au bout de 7 jours.
3. Créer le **jeton d'actualisation** : sur [OAuth Playground](https://developers.google.com/oauthplayground), roue
   dentée → « Use your own OAuth credentials » (ID client et secret), autorisation
   `https://www.googleapis.com/auth/adwords` (et `https://www.googleapis.com/auth/datamanager` si vous comptez
   signaler les contacts à Google, voir plus bas), se connecter avec un compte Google qui a accès au compte Google Ads
   (directement, ou par un compte administrateur), puis « Exchange authorization code for tokens » : copier le
   *Refresh token*.

**Dans le back-office**, **Modules → Google Ads** : numéro du compte Google Ads (dix chiffres), numéro du compte
administrateur (MCC) si l'accès passe par lui, ID client, secret et jeton d'actualisation, puis « Vérifier la
connexion ». Pour une agence, ces trois derniers et le compte administrateur peuvent venir de l'hébergement
(`NUXT_GOOGLE_ADS_CLIENT_ID`, `NUXT_GOOGLE_ADS_CLIENT_SECRET`, `NUXT_GOOGLE_ADS_REFRESH_TOKEN`,
`NUXT_GOOGLE_ADS_LOGIN_CUSTOMER_ID`) : il ne reste alors que le numéro du compte à saisir pour chaque site.

**Signaler les contacts à Google Ads (conversions).** Facultatif. Un message reçu ou un paiement réussi venu d'une
annonce peut être signalé à Google Ads comme conversion : Google sait alors quels mots-clés amènent des contacts, et
peut régler ses enchères dessus.

- Dans Google Ads, créer une action de conversion de type **« Importation depuis les clics »** (Objectifs →
  Conversions). L'écran « Annonces Google » liste celles du compte avec leur numéro.
- Dans **Modules → Google Ads**, saisir ce numéro pour les messages, et un autre (ou le même) pour les paiements.
  « Vérifier la connexion » contrôle qu'elles existent.
- Côté Google Cloud, activer aussi la **Data Manager API** dans le projet, et créer le jeton d'actualisation avec les
  **deux** autorisations : `https://www.googleapis.com/auth/adwords` et `https://www.googleapis.com/auth/datamanager`.
  (Depuis juin 2026, Google n'ouvre plus l'ancien envoi de conversions de l'API Google Ads aux nouvelles intégrations.)
- **Seuls partent les contacts dont le visiteur a donné son accord** : il faut donc le module Consentement. Sans
  accord, le contact est compté par le site, mais rien n'est transmis.
- Ce qui part : l'identifiant du clic (`gclid`), la date du contact, le montant d'un paiement et un identifiant
  interne qui évite les doublons. Ni nom, ni e-mail, ni contenu du message.
- L'envoi est fait par la tâche planifiée du site (toutes les cinq minutes), au plus tôt six heures après le clic :
  Google ne connaît pas un clic plus récent. Une panne de Google est réessayée toutes les heures ; un réglage en cause
  (jeton sans l'autorisation, action introuvable) arrête les envois sans rien perdre, et l'écran « Annonces Google »
  le dit. L'état de chaque contact se lit dans son détail (« Messages reçus », « Paiements »).
- Seuls les contacts arrivés après le réglage sont envoyés ; les paiements de test ne le sont jamais.

**Rattacher les contacts aux campagnes.** Trois moyens, du plus sûr au moins sûr :

- le **suffixe d'URL finale** du compte Google Ads (Administration → Paramètres du compte → Suivi) :
  `utm_source=google&utm_medium=cpc&utm_id={campaignid}&utm_term={keyword}`. Google remplit lui-même l'identifiant de
  la campagne, et le site le retient ;
- sans suffixe, avec le seul **balisage automatique** (`gclid`), le module demande à Google à quelle campagne
  appartient le clic et l'enregistre avec le contact. Google ne garde ce détail que 90 jours, et quelques heures
  peuvent passer avant qu'il soit disponible ;
- à défaut, un `utm_campaign` égal au nom de la campagne.

Les contacts venus de Google Ads dont la campagne reste inconnue sont comptés à part. Les chiffres de Google sont
relus au plus toutes les cinq minutes ; chaque lecture compte dans le quota du projet (2 880 opérations par jour au
niveau « Explorer »). L'écran est ouvert aux administrateurs et aux éditeurs.

### Search Console : recherches, clics et position dans Google

Le module **Google Search Console** s'active dans l'écran Modules (ou `searchConsole()` dans `cms.config.ts`). Il lit,
sans rien modifier chez Google, ce que Google montre du site dans ses résultats :

- l'écran **Recherche Google** (menu Référencement) : clics, affichages, taux de clic et position moyenne sur 7, 28 ou
  90 jours, les recherches tapées par les visiteurs, et les pages montrées par Google (une page connue du back-office
  mène à son onglet Référencement) ;
- **Pages et titres** gagne deux colonnes, « Clics » et « Position » (28 jours), sur lesquelles on peut trier : les
  pages bien placées mais peu cliquées sont celles dont le titre et la description méritent d'être retravaillés ;
- le **tableau de bord** affiche les clics depuis Google.

Google publie ces chiffres avec deux à trois jours de retard : la période affichée s'arrête avant-hier. Ils sont
réservés à l'administrateur et à l'éditeur.

**Côté Google, une fois** :

1. Le site doit être une **propriété validée** dans [Search Console](https://search.google.com/search-console), et son
   plan du site (`/sitemap.xml`) y être envoyé.
2. Dans la [console Google Cloud](https://console.cloud.google.com), activer **Google Search Console API** dans un
   projet, et y avoir un **ID client OAuth** (celui du module Google Ads convient, voir plus haut).
3. Créer le **jeton d'actualisation** sur [OAuth Playground](https://developers.google.com/oauthplayground), avec
   l'autorisation `https://www.googleapis.com/auth/webmasters.readonly`, en se connectant avec un compte Google qui a
   accès à la propriété (un accès « restreint » suffit). Pour un seul jeton commun à Google Ads et à Search Console,
   cocher les autorisations des deux.

**Dans le back-office**, **Modules → Google Search Console** : le nom de la propriété, écrit comme dans Search
Console (`https://www.exemple.fr/` pour une propriété « Préfixe de l'URL », `sc-domain:exemple.fr` pour une propriété
« Domaine »), l'ID client, son secret et le jeton, puis « Vérifier la connexion ». Pour une agence, ces trois derniers
peuvent venir de l'hébergement (`NUXT_GOOGLE_ADS_CLIENT_ID`, `NUXT_GOOGLE_ADS_CLIENT_SECRET`,
`NUXT_GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN`) : il ne reste alors que la propriété à saisir pour chaque site.

### Avis Google et horaires de l'établissement

Le module **Avis Google** s'active dans l'écran Modules (ou `googleBusiness()` dans `cms.config.ts`). Il lit sur
Google Maps la note de l'établissement, son nombre d'avis, cinq avis et ses horaires, pour les montrer sur le site :

```vue
<CmsGoogleReviews />                            <!-- la note, puis les avis -->
<CmsGoogleReviews :max="3" :min-rating="4" />   <!-- trois avis au plus, de quatre étoiles ou plus -->
<CmsGoogleReviews summary />                    <!-- la note et le nombre d'avis seulement (pied de page) -->
```

Le composant n'affiche rien tant que le module n'est pas réglé, que Google ne répond pas ou que l'établissement n'a
pas d'avis. Il reprend la police et les couleurs de la page ; `--cms-reviews-star` et `--cms-reviews-border` règlent
les siennes. Pour une mise en page à soi : `const { data: place } = await useCmsGoogleBusiness()`.

À savoir :

- **Les règles de Google.** Chaque avis affiché porte le nom, la photo et le lien de son auteur, un lien vers l'avis,
  et l'ensemble porte la mention « Google Maps » et dit comment les avis sont rangés. Le composant le fait ; un
  affichage écrit à la main doit le faire aussi.
- **Cinq avis au plus**, « les plus pertinents » selon Google : le site ne choisit pas lesquels (`min-rating` permet
  seulement de n'en garder que les mieux notés). On répond aux avis dans Google : l'écran « Avis Google » y conduit,
  et donne le lien « Laisser un avis » à envoyer aux clients.
- **Rien n'est enregistré** : Google l'interdit. La fiche est relue chez lui au plus une fois par heure.
- **Horaires.** Si le site ne déclare pas ses horaires dans `sd.organization()`, ceux de la fiche Google sont
  transmis aux moteurs de recherche avec la page d'accueil. La note, elle, n'y figure jamais (Google le refuse pour
  les avis qu'un site publie sur lui-même).
- **Mise en route** : dans la [console Google Cloud](https://console.cloud.google.com), activer **Places API (New)**
  dans un projet où la facturation est activée, créer une **clé API** restreinte à cette seule API (sans restriction
  « Sites web » : elle ne sort jamais du serveur), puis trouver l'identifiant de l'établissement avec le
  [Place ID Finder](https://developers.google.com/maps/documentation/places/web-service/place-id). Les deux se
  saisissent dans **Modules → Avis Google** (la clé peut venir de `NUXT_GOOGLE_PLACES_API_KEY`). Google facture
  chaque lecture, au tarif « Enterprise + Atmosphere » de l'API Places : à une lecture par heure et par langue au
  plus, cela reste en général dans le quota gratuit du mois, mais c'est à vérifier dans votre compte Google Cloud.

### Assistant de rédaction (Claude)

Le module **Assistant de rédaction** s'active dans l'écran Modules (ou `assistant()` dans `cms.config.ts`). Il ajoute
trois boutons au back-office, pour qui peut modifier le contenu concerné :

- **Proposer** un texte alternatif, sous le champ de la fiche d'un fichier (médiathèque) et à côté de chaque image
  listée par « Santé du site » : l'image est décrite en une phrase, dans la langue du champ ;
- **Proposer une description**, dans l'onglet Référencement d'un contenu : une ou deux phrases tirées du texte de la
  page tel qu'il est dans le formulaire ;
- **Traduire depuis le français** (la langue par défaut), dans le volet d'une langue pas encore traduite : les textes
  sont traduits à leur place, mise en forme comprise ; images, nombres, choix et adresses sont repris tels quels.

L'assistant propose, la personne relit : une description ou une traduction n'est gardée qu'à l'enregistrement du
contenu, un texte alternatif proposé depuis « Santé du site » se corrige avant d'être enregistré. Depuis la fiche d'un
fichier, la proposition est placée dans le champ et enregistrée comme une saisie, à corriger sur place.

À savoir :

- **Ce qui part chez Anthropic** : l'image, ou les textes du contenu, le temps de la demande. À ne pas activer pour
  des contenus qui ne doivent pas quitter le site avant leur publication.
- **Coût** : l'usage est facturé par Anthropic au compte de la clé, selon le texte envoyé et reçu. Chaque personne
  est limitée à trente demandes par dix minutes. Le modèle est `claude-opus-5-5` ; le réglage « Modèle » permet d'en
  choisir un plus petit (`claude-sonnet-5-5`, `claude-haiku-5-5`), moins cher par demande.
- **Limites** : images JPEG, PNG, GIF ou WebP de 4,5 Mo au plus ; 60 000 caractères de texte par demande (au-delà,
  la demande est refusée, rien n'est coupé en silence).
- **Mise en route** : créer une clé d'API dans la [console d'Anthropic](https://platform.claude.com) et la saisir
  dans **Modules → Assistant de rédaction** (ou `NUXT_ANTHROPIC_API_KEY` dans l'hébergement). « Vérifier la
  connexion » contrôle la clé et le modèle sans rien faire rédiger.

### Suivi des erreurs et surveillance du site

Le module **Suivi des erreurs et surveillance** s'active dans l'écran Modules (ou `monitoring()` dans
`cms.config.ts`). L'écran **Surveillance** (menu Administration) réunit deux choses.

**Les erreurs.** Les erreurs inattendues du serveur (réponses 500) et celles du navigateur des visiteurs y sont
regroupées : une ligne par erreur distincte, avec son nombre, sa dernière date, la page concernée et sa pile
d'appels. On la marque « Corrigée » (elle se rouvre si elle se reproduit) ou on l'efface. Ce qui est gardé : le
message, la pile, la page sans ses paramètres, la famille du navigateur. Ni adresse IP, ni contenu de formulaire.
Le bruit est écarté (extensions de navigateur, coupures de réseau, robots), et chaque visiteur est limité à vingt
erreurs par dix minutes.

**La vérification.** Toutes les cinq minutes, le site demande sa propre page d'accueil et interroge sa base. Une
réponse en erreur, absente, ou qui met plus de cinq secondes compte comme un échec. L'écran donne la part du temps où
le site a répondu (24 heures, sept jours), son temps de réponse et l'historique des pannes. Un site fermé exprès
(construction, maintenance) n'est pas vérifié.

Réglages, dans **Modules → Suivi des erreurs et surveillance** :

- **Destinataires des alertes** : ils reçoivent un e-mail quand le site ne répond plus (au deuxième échec de suite,
  pour ne pas alerter sur un simple raté), un autre quand il répond de nouveau, et un à la première apparition de
  chaque erreur. Demande Brevo ou Resend réglé.
- **Adresse à surveiller** : par défaut `site.url`.
- **Adresse de battement** : un site ne peut pas constater sa propre disparition. Si tout l'hébergement tombe, sa
  vérification ne tourne plus et aucun e-mail ne part. Un service extérieur (Healthchecks, Better Stack, UptimeRobot
  en mode « heartbeat »…) donne une adresse à appeler régulièrement et alerte quand les appels cessent : le site
  l'appelle après chaque vérification réussie. C'est le seul moyen d'être prévenu d'une panne complète.
- **Adresse Sentry (DSN)** : avec elle, chaque erreur est aussi transmise à Sentry, qui apporte ses propres alertes
  et son historique. Peut venir de `NUXT_SENTRY_DSN`.

Workflows : « Le site ne répond plus » et « Le site répond de nouveau » (`{{ monitor.url }}`,
`{{ monitor.detail }}`, `{{ monitor.since }}`, `{{ monitor.duration }}`), « Une erreur nouvelle apparaît sur le
site » (`{{ error.type }}`, `{{ error.message }}`, `{{ error.path }}`), pour prévenir ailleurs que par e-mail.

La vérification demande la tâche planifiée du site (le déclencheur `*/5 * * * *` chez Cloudflare ; sur un serveur
Node, le core la lance lui-même). Chez Cloudflare, selon la façon dont le domaine est relié au Worker, une demande
du Worker à sa propre adresse peut ne pas passer par lui : « Vérifier la connexion » dit ce que la vérification
voit, à regarder une fois après la mise en ligne.

### Protéger un formulaire des robots

Ajouter `turnstile()` aux modules, puis une ligne dans le formulaire, au-dessus du bouton :

```vue
<form @submit.prevent="form.submit()">
  <!-- … les champs … -->
  <CmsTurnstile />
  <p v-if="form.error.value">{{ form.error.value }}</p>
  <button :disabled="form.pending.value">Envoyer</button>
</form>
```

Le composant retrouve tout seul le formulaire de la page (`useCmsForm`) ; s'il y en a plusieurs, le préciser :
`<CmsTurnstile :form="devis" />`. Options : `theme` (`auto`, `light`, `dark`) et `size` (`flexible` par défaut,
`normal`, `compact`).

- Tant que le module n'est pas réglé, le composant n'affiche rien et le formulaire marche comme avant.
- Une fois réglé, le serveur refuse tout message sans jeton valable (vérifié auprès de Cloudflare avec l'adresse du
  visiteur) et affiche un message clair ; le champ piège et la limite d'envois restent en place.
- Le script de Cloudflare n'est chargé que sur les pages qui contiennent `<CmsTurnstile />`. Le jeton, valable
  cinq minutes et une seule fois, est redemandé tout seul à son expiration et après chaque envoi.
- Les clés se créent dans le tableau de bord Cloudflare, **Turnstile → Ajouter un widget** (domaine du site, mode
  « Géré »), et se saisissent dans **Modules → Anti-robots**. Pour essayer en local : clé du site
  `1x00000000000000000000AA` et clé secrète `1x0000000000000000000000000000000AA` (clés de test de Cloudflare, qui
  réussissent toujours ; à remplacer avant la mise en ligne).

La page de connexion du back-office n'utilise pas l'anti-robots : elle limite déjà les tentatives (8 échecs par
compte, 40 par adresse en 15 minutes), et une clé mal saisie pourrait sinon empêcher l'administrateur de se connecter
pour la corriger.

### Mesure d'audience

Deux fournisseurs sans cookie, **Cloudflare Web Analytics** (`analytics()`) et **Plausible** (`plausible()`), et un
qui en dépose, **Google Analytics** (`googleAnalytics()`, voir plus bas). Ils s'activent dans l'écran Modules. Chaque
module de mesure actif ajoute sa balise aux pages ; l'écran « Audience » lit le premier qui est réglé, et propose de
passer de l'un à l'autre quand plusieurs le sont.

**Plausible.** Dans Plausible, « Add a website » avec le nom de domaine du site, puis dans les réglages du compte,
« API Keys » → « New API Key », type *Stats API*. Saisir le domaine et la clé dans **Modules → Plausible** (et, pour
une instance hébergée par vos soins, son adresse), puis « Vérifier la connexion ». Avec une politique de sécurité du
contenu, autoriser l'adresse de Plausible (script et envoi des mesures).

**Cloudflare Web Analytics.** Dans le tableau de bord Cloudflare :

1. **Web Analytics → Ajouter un site** (nom de domaine du site). Dans le code proposé, copier la valeur de `"token"` :
   c'est le *jeton de la balise*. Ne pas coller le code dans les pages : le core ajoute la balise tout seul.
2. Ouvrir les statistiques du site : l'adresse de la page contient `siteTag~in=` suivi de l'*identifiant du site*.
3. L'*identifiant du compte* (Account ID) : menu « ⋯ » du compte → « Copier l'ID du compte ».
4. **Profil → Jetons d'API → Créer un jeton personnalisé**, autorisation *Compte → Account Analytics → Lecture* :
   c'est le *jeton d'API*, qui ne sert qu'à lire les statistiques.

Saisir ces quatre valeurs dans **Modules → Cloudflare Web Analytics**, puis « Vérifier la connexion ». La balise est ajoutée
aux pages du site rendues par le serveur (jamais au back-office ni aux aperçus de brouillon) ; le cache du site est
vidé à l'enregistrement, elle apparaît donc tout de suite. Les statistiques sont relues au plus toutes les cinq minutes.

Si le site pose une politique de sécurité du contenu (en-tête `Content-Security-Policy`), y autoriser
`https://static.cloudflareinsights.com` (script) et `https://cloudflareinsights.com` (envoi des mesures), et pour
l'anti-robots `https://challenges.cloudflare.com` (script et cadre).

**Google Analytics.** Le module lit une propriété Google Analytics 4 et charge le script de Google sur le site.
Google Analytics dépose des cookies : contrairement aux deux autres, il lui faut l'accord du visiteur.

- **Activer aussi le module Consentement** (voir « Consentement des visiteurs »). Son bandeau gagne la finalité
  « Mesure d'audience ». Le script de Google n'est chargé qu'après l'accord ; si le visiteur le retire, la mesure
  s'arrête tout de suite et les cookies de Google Analytics sont retirés. Sans le module Consentement, rien n'est
  mesuré.
- Les chiffres ne comptent donc que les visiteurs qui acceptent : ils sont en dessous de la fréquentation réelle.
  Pour un décompte complet, garder Cloudflare ou Plausible à côté : l'écran « Audience » montre les deux.

Côté Google, une fois :

1. Dans [Google Analytics](https://analytics.google.com), créer la propriété et son **flux de données web**.
   Relever l'**ID de mesure** du flux (`G-…`) et l'**ID de la propriété** (Administration → Détails de la propriété,
   des chiffres). Ne pas coller le code proposé dans les pages : le core charge le script tout seul.
2. Dans la [console Google Cloud](https://console.cloud.google.com), activer **Google Analytics Data API** dans un
   projet, et y avoir un **ID client OAuth** (celui des modules Google Ads et Search Console convient).
3. Créer le **jeton d'actualisation** sur [OAuth Playground](https://developers.google.com/oauthplayground), avec
   l'autorisation `https://www.googleapis.com/auth/analytics.readonly`, en se connectant avec un compte Google qui a
   accès à la propriété (le rôle « Lecteur » suffit). Pour un seul jeton commun à plusieurs modules Google, cocher
   les autorisations de chacun.

Saisir ces valeurs dans **Modules → Google Analytics**, puis « Vérifier la connexion ». Pour une agence, le client
OAuth et le jeton peuvent venir de l'hébergement (`NUXT_GOOGLE_ADS_CLIENT_ID`, `NUXT_GOOGLE_ADS_CLIENT_SECRET`,
`NUXT_GOOGLE_ANALYTICS_REFRESH_TOKEN`) : il ne reste alors que les deux identifiants à saisir pour chaque site.

Les changements de page sans rechargement sont comptés par Google Analytics lui-même (« mesure améliorée », active
par défaut sur un flux web). Avec une politique de sécurité du contenu, autoriser `https://www.googletagmanager.com`
(script) et `https://*.google-analytics.com` (envoi des mesures). Pensez à nommer Google Analytics dans la politique
de confidentialité du site.

### Vendre des produits avec Stripe

**1. Rendre une collection vendable.** Il lui faut un champ prix de type nombre, saisi en euros avec les centimes
(`49.9`), commun à toutes les langues. Un prix vide ou nul : le produit n'est pas vendable.

```ts
import { stripe } from 'backoffice-core/modules'

collections: {
  products: collection({
    label: 'Boutique',
    titleField: 'title',
    fields: {
      title: f.text({ label: 'Nom du produit', required: true }),
      image: f.image({ label: 'Photo' }),
      price: f.number({ label: 'Prix', unit: '€ TTC', min: 0, step: 0.01 }),
      onSale: f.boolean({ label: 'En vente', default: true }),
    },
  }),
},
modules: [
  stripe({
    // Par collection vendable : le champ du prix, et au choix le nom (défaut : titleField), l'image,
    // l'interrupteur « en vente » et la quantité maximale par paiement (défaut : 10).
    collections: { products: { price: 'price', image: 'image', available: 'onSale', maxQuantity: 5 } },
    currency: 'eur',                          // défaut : 'eur'
    shipping: { countries: ['FR', 'BE'] },    // facultatif : demande l'adresse de livraison
    successPath: '/merci',                    // défaut : '/merci' ; Stripe y ajoute ?session_id=…
    // cancelPath: '/boutique',               // défaut : la page d'où l'acheteur est parti
  }),
],
```

La configuration est vérifiée au démarrage : collection et champs existants, prix de type nombre, etc. L'adresse e-mail
de l'acheteur est toujours demandée par Stripe.

**2. Brancher le bouton.** Le site n'envoie que le produit et la quantité : le serveur relit le prix **publié** (un
brouillon, un contenu retiré du site, sans prix ou « hors vente » est refusé), puis redirige vers Stripe.

```vue
<script setup lang="ts">
const { data: products } = await useCollection('products')
const { checkout, pending, error } = useCmsCheckout()
const quantity = ref(1)
</script>

<template>
  <div v-for="p in products" :key="p.id">
    <h2>{{ p.title }} — {{ p.price }} €</h2>
    <button v-if="p.price !== null && p.onSale" :disabled="pending" @click="checkout('products', p.id, { quantity })">Acheter</button>
  </div>
  <p v-if="error">{{ error }}</p>
</template>
```

**3. La page de succès** (`pages/merci.vue`). Elle ne doit pas annoncer un paiement confirmé avant Stripe : seul le
webhook le confirme, en général en quelques secondes.

```vue
<script setup lang="ts">
const { result, loading } = useCmsCheckoutResult()
</script>

<template>
  <p v-if="loading">Un instant…</p>
  <p v-else-if="result?.status === 'paid'">Merci ! Votre paiement de {{ result.amount }} est confirmé.</p>
  <p v-else>Merci ! Votre paiement est en cours de confirmation : vous recevrez un reçu par e-mail.</p>
</template>
```

**4. Régler Stripe** (back-office, **Modules → Stripe**, administrateur) :

- **Clé d'API** : tableau de bord Stripe, « Développeurs » → « Clés API » → « Créer une clé limitée », avec le seul droit
  « Écriture » sur « Checkout Sessions ». Elle commence par `rk_test_` (essais) ou `rk_live_`. La clé secrète `sk_…`
  fonctionne aussi mais donne tous les droits sur le compte.
- **Webhook** : « Développeurs » → « Webhooks » → « Créer une destination d'événements » → « Votre compte », format
  « Instantané » (snapshot), dernière version de l'API, type « Endpoint de webhook ». L'écran du module affiche
  l'adresse à coller (`https://votre-site/api/stripe/webhook`) et les événements à cocher :
  `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
  `charge.refunded`. Copiez ensuite le **secret de signature** (`whsec_…`) dans le back-office.
- « Vérifier la connexion » dit si la clé est de test ou de production.

Le paiement n'est enregistré qu'à la réception de l'événement signé de Stripe (jamais au simple retour du visiteur
sur la page de succès). Un même événement reçu deux fois n'enregistre qu'un paiement. Les paiements différés
(virement, prélèvement) apparaissent « En attente » puis « Payé » ou « Échoué » ; un remboursement fait dans Stripe
les passe à « Remboursé ». Un même visiteur ne peut pas créer plus de dix paiements en dix minutes.

Pour prévenir le client à chaque vente : **Workflows → Créer un workflow**, déclencheur « Un paiement est reçu »,
action « Envoyer un e-mail » avec `{{ payment.product }}`, `{{ payment.quantity }}`, `{{ payment.amount }}`,
`{{ payment.email }}`, `{{ payment.shipping }}` et `{{ payment.adminUrl }}`. Pour envoyer un reçu à l'acheteur,
mettre `{{ payment.email }}` dans les destinataires (ou activer les reçus dans Stripe : « Paramètres » → « E-mails clients »).

**5. Essayer en mode test.** Utilisez une clé `rk_test_…` et le webhook du mode test (chaque mode a son webhook et son
secret). En local, Stripe ne peut pas joindre `localhost` : la commande `stripe listen --forward-to
localhost:3000/api/stripe/webhook` de la CLI Stripe relaie les événements et affiche un secret `whsec_…` à saisir dans
le back-office. Cartes de test (date future, code quelconque) : `4242 4242 4242 4242` (accepté),
`4000 0000 0000 9995` (refusé), `4000 0025 0000 3155` (authentification 3D Secure). Les paiements de test sont rangés à
part dans l'écran « Paiements ». Passer en production : remplacer la clé et le secret du webhook par ceux du mode
production.

#### Abonnements, codes promo, factures, stock

Quatre réglages de `stripe({ … })`, indépendants les uns des autres :

```ts
stripe({
  collections: {
    products: { price: 'price', stock: 'stock' },    // le champ nombre « stock » diminue à chaque vente
    plans: { price: 'price', recurring: 'month' },   // abonnement : prélevé chaque mois ('week', 'month', 'year')
  },
  promoCodes: true,   // champ « Code promo » sur la page de paiement
  invoices: true,     // facture PDF de chaque achat en une fois
})
```

- **Abonnement** (`recurring`). Le même `checkout('plans', id)` conduit à une page de paiement en mode abonnement :
  Stripe prélève ensuite le prix à chaque échéance. Chaque échéance payée est un paiement de l'écran « Paiements », qui
  liste aussi les abonnements (en cours, en retard de paiement, résiliés) et la date du prochain prélèvement.
  L'administrateur peut y **résilier** un abonnement : il prend fin à la fin de la période déjà payée, sans
  remboursement. Une résiliation immédiate ou un remboursement se font dans Stripe. Pour que l'abonné résilie
  lui-même, activez le « portail client » de Stripe et donnez-en le lien sur le site. Le prix d'un abonnement en
  cours ne suit pas un changement de prix dans le back-office : il vaut pour les nouveaux abonnés. Déclencheurs de
  workflow : « Un abonnement est souscrit », « Le prélèvement d'un abonnement échoue », « Un abonnement prend fin ».
- **Codes promo** (`promoCodes`). Les codes se créent dans Stripe (« Catalogue de produits » → « Bons de
  réduction »). Le montant enregistré est celui que l'acheteur a payé ; la remise figure dans le détail du paiement
  et dans `{{ payment.discount }}`.
- **Factures** (`invoices`). Stripe établit une facture PDF pour chaque achat, l'envoie à l'acheteur et la garde ; le
  bouton « Facture PDF » du détail d'un paiement l'ouvre. Un abonnement a toujours ses factures, sans ce réglage.
  Stripe facture ce service à part : voyez ses tarifs « Invoicing ». Les mentions légales de la facture (numéro de
  TVA, adresse) se règlent dans Stripe.
- **Stock** (`stock`). Un champ nombre de la collection, non traduit. Un achat qui dépasse le stock est refusé (« Il
  n'en reste que 2 »), chaque paiement confirmé le diminue, et le déclencheur « Un produit est épuisé » prévient quand
  il tombe à zéro. Champ vide : stock illimité. Le stock n'est pas réservé pendant que l'acheteur est sur la page
  de paiement : deux acheteurs simultanés du dernier exemplaire peuvent payer tous les deux (le stock reste à
  zéro, et les deux paiements sont dans « Paiements »). Un remboursement ne remet rien en stock.

Côté Stripe : cochez aussi, sur le webhook, `invoice.paid`, `invoice.payment_failed`,
`customer.subscription.updated` et `customer.subscription.deleted` (abonnements), et donnez à la clé limitée
« Lecture » sur « Invoices » (bouton « Facture PDF ») et « Écriture » sur « Subscriptions » (résiliation).

## Sauvegardes

### Ce qui est fait tout seul

Chaque nuit, le back-office écrit une **copie de la base** dans le stockage du site (bucket `__BUCKET__`, dossier
`_sauvegardes/`). Ce dossier n'est jamais servi par le site : seul un administrateur peut télécharger une sauvegarde,
depuis l'écran **Sauvegardes** du back-office. On y voit la liste, l'état de la dernière sauvegarde automatique
(une alerte s'affiche si elle a échoué ou date de plus de 48 heures), le bouton « Sauvegarder maintenant » et « Restaurer ».

| | |
| --- | --- |
| Contenu | Toutes les tables de la base : contenus, historique, médiathèque (fiches et dossiers), comptes, rôles, réglages, workflows et leur journal, messages reçus, paiements. Les tables ajoutées par une mise à jour du core y entrent sans rien changer. |
| Laissé de côté | Les connexions en cours (`session`), les liens à usage unique (`verification`, `cms_invites`), les compteurs de tentatives de connexion. |
| Secrets | Les mots de passe (déjà hachés) et tout jeton sont **chiffrés avec `NUXT_AUTH_SECRET`** ; les clés d'API des modules et les adresses de webhook des workflows le sont déjà dans la base. Un fichier de sauvegarde seul ne permet donc ni de se connecter ni de lire une clé. |
| Données personnelles | **En clair dans le fichier**, comme dans la base : adresses e-mail des comptes, messages reçus, inscrits à la lettre, rendez-vous, paiements. Une sauvegarde se garde donc comme la base elle-même ; un bucket à part (voir « Les fichiers », plus bas) la sépare des fichiers du site. |
| Durée | 30 jours (`NUXT_BACKUP_RETENTION_DAYS` pour en changer, dans `vars` de `wrangler.jsonc`) ; les trois plus récentes sont toujours gardées. |
| Format | Un fichier `.ndjson.gz` : du texte compressé, une valeur JSON par ligne (`gunzip -c fichier | less`). |
| Fichiers (images, PDF) | **Pas dans la sauvegarde** : ils sont dans le même stockage R2. Voir « Les fichiers » plus bas. |

Le déclenchement vient du déclencheur `"17 3 * * *"` de la ligne `"triggers"` de `wrangler.jsonc` (3 h 17, heure universelle) :
rien à écrire dans le site. L'heure se change librement ; le core ne fait de toute façon qu'une sauvegarde par jour.
L'autre déclencheur de cette ligne (`"*/5 * * * *"`, voir « Publication programmée ») ne fait pas de sauvegarde, sauf
pour rattraper celle de la nuit si elle a plus de 26 heures de retard.
Sans cette ligne, une sauvegarde se fait quand un administrateur ouvre le back-office, au plus une fois par jour, et
l'écran « Sauvegardes » signale que la sauvegarde de nuit n'est pas activée.

Pour être prévenu par e-mail : créer un workflow avec le déclencheur **« Une sauvegarde a échoué »** (variables
`{{ backup.error }}`, `{{ backup.date }}`, `{{ backup.adminUrl }}`). « Une sauvegarde est faite » existe aussi.

En local : `curl -X POST localhost:3000/_cms/dev-scheduled` joue le déclencheur planifié (`pnpm dev` seulement).

### Revenir en arrière

**Depuis le back-office** (écran Sauvegardes, « Restaurer », en écrivant le mot demandé) : les **contenus et les réglages**
reviennent à l'état de la sauvegarde, en une seule opération qui réussit en entier ou ne change rien. L'état d'avant est
sauvegardé juste avant (« Avant restauration ») : une restauration se défait en restaurant celle-là. Les **comptes ne sont
pas touchés** (chacun garde son accès et son mot de passe, personne n'est déconnecté, les comptes créés depuis restent),
et les fichiers ajoutés à la médiathèque depuis restent visibles. Limite : une sauvegarde de plus de 25 Mo une fois
décompressée ne se restaure pas d'ici, il faut passer par l'une des deux méthodes suivantes.

**Avec Cloudflare (D1 Time Travel)** : la base entière, comptes compris, à la minute près, sur les 30 derniers jours
(7 jours avec l'offre gratuite de Workers). À utiliser après une erreur récente, ou quand la base est trop grosse.
La base est remplacée sur place, connexions comprises.

```sh
pnpm exec wrangler d1 time-travel info __ID__ --timestamp 2026-11-20T08:30:00Z     # le repère de cet instant
pnpm exec wrangler d1 time-travel restore __ID__ --timestamp 2026-11-20T08:30:00Z  # noter le repère affiché : il permet d'annuler
```

Time Travel ne remonte pas au-delà de sa durée, ne fait pas de copie à emporter et ne concerne pas les fichiers :
c'est pour cela que les sauvegardes ci-dessus existent en plus.

**Avec un fichier de sauvegarde** (tout, comptes compris, même après la perte de la base) : télécharger la sauvegarde
depuis le back-office, ou la prendre dans le bucket (`pnpm exec wrangler r2 object get __BUCKET__/_sauvegardes/<nom> --remote --file sauvegarde.ndjson.gz`), puis :

```sh
NUXT_AUTH_SECRET=<le secret du site> pnpm cms:export --from sauvegarde.ndjson.gz --out restauration
pnpm exec wrangler d1 migrations apply DB --remote                      # seulement si la base vient d'être recréée
pnpm exec wrangler d1 execute DB --remote --file restauration/restauration.sql
```

Le fichier SQL **remplace** le contenu de la base. Sans `NUXT_AUTH_SECRET`, les mots de passe ne sont pas repris :
chacun en choisit un nouveau (« Mot de passe oublié » ou nouvelle invitation). Essayer d'abord avec `--local`.
**Garder `NUXT_AUTH_SECRET` ailleurs que chez Cloudflare** (gestionnaire de mots de passe) : sans lui, ni les mots de
passe ni les clés des modules d'une sauvegarde ne sont récupérables.

### Remettre ses données à un client

```sh
CMS_EMAIL=admin@exemple.fr NUXT_AUTH_SECRET=<le secret du site> pnpm cms:export --url https://monsite.fr --out export-client
```

La commande se connecte avec un compte administrateur, fait une sauvegarde fraîche, la télécharge avec tous les fichiers
de la médiathèque, et écrit un dossier à remettre tel quel : `sauvegarde.ndjson.gz`, `restauration.sql`, `fichiers/`,
`fichiers.json` (nom, type et adresse de chaque fichier), `envoyer-fichiers.sh` et `LISEZMOI.txt`, qui donne les trois
commandes de réimport dans un site neuf (`wrangler d1 migrations apply`, `wrangler d1 execute --file`, envoi des fichiers
dans R2). Les clés d'API des modules ne sont pas lisibles ailleurs : le client saisit les siennes dans « Modules ».

### Les fichiers (ce qui relève de l'hébergement)

Ce que R2 garantit déjà : chaque fichier est conservé en plusieurs exemplaires (durabilité annoncée : 99,999999999 % par an).
Ce qu'il ne fait pas : **R2 n'a pas de versions d'objets ni de corbeille** ; un fichier supprimé ou écrasé l'est pour de
bon. Le back-office ne réécrit jamais un fichier (chaque envoi a sa propre adresse) ; reste la suppression. Selon
l'engagement pris avec le client, régler chez Cloudflare :

- **Ne jamais ouvrir le bucket au public** (adresse `r2.dev` ou domaine personnalisé) : c'est le site qui sert les
  fichiers, et le dossier `_sauvegardes/` deviendrait lisible par tous.
- **Sauvegardes dans un bucket à part** : déclarer un second bucket avec la liaison `BACKUPS` dans `r2_buckets`
  (`{ "binding": "BACKUPS", "bucket_name": "__BUCKET__-sauvegardes" }`) ; le core l'utilise dès qu'elle existe.
- **Empêcher l'effacement des sauvegardes récentes** (erreur de manipulation, compte compromis) :
  `pnpm exec wrangler r2 bucket lock add __BUCKET__ --name sauvegardes --prefix _sauvegardes/ --retention-days 7`.
  Garder ce délai inférieur à la durée de conservation. Ne pas verrouiller tout le bucket : le back-office ne pourrait
  plus supprimer un fichier de la médiathèque.
- **Copie des fichiers ailleurs** : `pnpm cms:export` de temps en temps (il télécharge tout), ou une synchronisation
  du bucket vers un autre stockage avec un outil comme `rclone`.

Offre Cloudflare : la sauvegarde demande l'offre payante de Workers dès que le site a un peu de contenu
(l'offre gratuite limite chaque exécution à 10 ms de calcul).

## Publication programmée

Dans le formulaire d'un contenu, « Programmer… » (à côté de « Publier ») met en ligne un brouillon — ou les
modifications en attente d'un contenu déjà publié — à une date et une heure, ou retire un contenu du site (une offre,
un événement passé). L'écran **Programmé** du back-office liste tout ce qui est prévu ; les listes affichent le statut
« Programmé ».

- **L'heure est celle du site**, pas celle de l'ordinateur de la personne : par défaut l'heure de Paris. Pour un autre
  fuseau, `site: { …, timeZone: 'Indian/Reunion' }` dans `cms.config.ts`. L'interface rappelle toujours le fuseau.
- **Par langue** : la fenêtre coche d'office toutes les langues prêtes.
- **C'est le brouillon tel qu'il est à l'heure dite** qui part en ligne : on peut le corriger jusqu'au dernier moment.
  Tant qu'une mise en ligne est programmée, seule une personne qui peut publier peut encore modifier le contenu.
- **Mêmes règles qu'une publication à la main** : seul qui peut publier peut programmer ; les champs sont vérifiés
  au moment de programmer puis au moment de publier ; l'action est faite au nom de la personne qui a programmé, avec
  ses droits du jour. Si le contenu n'est plus complet, ou si cette personne ne peut plus publier, rien n'est mis en
  ligne : l'échec s'affiche dans le formulaire, dans l'écran « Programmé » et au journal d'activité. Pour en être prévenu
  par e-mail : workflow avec le déclencheur **« Une publication programmée a échoué »** (variables
  `{{ entry.title }}`, `{{ schedule.date }}`, `{{ schedule.error }}`, `{{ entry.adminUrl }}`).
- Publier ou retirer à la main annule la programmation correspondante ; un contenu supprimé perd la sienne (il ne la
  retrouve pas s'il est restauré) ; une copie n'en hérite pas. Les contenus sans brouillons (`drafts: false`) ne se
  programment pas : ce qui y est enregistré est en ligne tout de suite.

**Exécution.** Le déclencheur `"*/5 * * * *"` de `wrangler.jsonc` réveille le site toutes les 5 minutes : une mise en
ligne se fait donc à l'heure dite, à 5 minutes près, et le cache du site est vidé à ce moment-là. Si ce déclencheur
manque ou a du retard, rien n'est perdu : la première visite du site (ou du back-office) après l'heure prévue exécute ce
qui est dû avant de répondre, et les pages ne sont jamais gardées en cache au-delà de la prochaine échéance. Sans
déclencheur, l'heure exacte dépend donc du passage d'un visiteur ; l'écran « Programmé » le signale à l'administrateur.

En local : `curl -X POST localhost:3000/_cms/dev-scheduled -H 'content-type: application/json' -d '{"cron":"*/5 * * * *"}'`
joue ce déclencheur.

## Double authentification

En plus du mot de passe, un code à 6 chiffres donné par une application d'authentification (Google Authenticator,
Microsoft Authenticator, 2FAS, Aegis… : norme TOTP) est demandé à la connexion. Rien à installer ni à régler côté site.

- **Activer** (chacun, pour son compte) : « Mon compte » → « Activer la double authentification » → mot de passe →
  scanner le code QR (ou recopier la clé) → saisir un premier code. Dix **codes de secours** sont alors affichés une
  seule fois : les ranger ailleurs que sur le téléphone. Chacun remplace une fois le code de l'application ; on peut en
  créer de nouveaux (les anciens ne valent alors plus rien). À la connexion, « Se souvenir de cet appareil pendant
  30 jours » évite de ressaisir le code sur son propre ordinateur ; le mot de passe reste demandé.
- **Exiger** (administrateur) : « Utilisateurs » → « Double authentification » → obligatoire pour les administrateurs,
  ou pour tous les comptes. Il faut d'abord l'avoir activée sur son propre compte. Les comptes concernés sont conduits
  à l'activer à leur prochaine connexion et ne peuvent rien faire d'autre avant (le serveur refuse tout le reste).
- **Dépanner un compte** (téléphone perdu, codes de secours égarés) : un administrateur ouvre « Utilisateurs » →
  « Réinitialiser la double authentification » sur la ligne du compte. La personne se reconnecte avec son mot de passe
  et la réactive. Vérifier d'abord que la demande vient bien d'elle (un appel, pas un simple e-mail).
- « Mot de passe oublié » et « Nouveau mot de passe » changent le mot de passe, **pas** la double authentification :
  le code reste demandé.

### Procédure de secours : le dernier administrateur n'a plus ni téléphone ni codes

Il n'existe volontairement aucun moyen de passer outre depuis le site. C'est au développeur, qui a accès au compte
Cloudflare, de retirer la double authentification du compte directement dans la base (remplacer l'adresse, quatre fois) :

```sh
pnpm exec wrangler d1 execute DB --remote --command "DELETE FROM two_factor WHERE user_id IN (SELECT id FROM user WHERE email = 'vous@exemple.fr'); UPDATE user SET two_factor_enabled = 0 WHERE email = 'vous@exemple.fr'; DELETE FROM verification WHERE identifier LIKE 'trust-device-%' AND value IN (SELECT id FROM user WHERE email = 'vous@exemple.fr'); DELETE FROM cms_rate_limits WHERE key = 'login:email:vous@exemple.fr';"
```

L'adresse s'écrit en minuscules, telle qu'elle apparaît dans « Utilisateurs ». Le mot de passe n'est pas touché : la
personne se connecte avec lui, puis réactive la double authentification (aussitôt si le site l'exige). Pour essayer la
commande sur la base locale, remplacer `--remote` par `--local`.

La même commande sert, compte par compte, après un changement de `NUXT_AUTH_SECRET` : les clés des applications sont
chiffrées avec ce secret et les codes de secours hachés avec lui, ils ne sont donc plus vérifiables ensuite.
Pour tous les comptes d'un coup : `DELETE FROM two_factor; UPDATE user SET two_factor_enabled = 0;`.

## Mettre à jour le core

Le core n'est pas publié sur npm. Ce projet le référence ainsi dans `package.json` :

```json
"backoffice-core": "__CORE_SPEC__"
```

La version installée est affichée en bas du menu du back-office. Un administrateur y voit aussi, quand il y en a une,
« la x.y.z est disponible » avec un lien vers les notes de version (le serveur pose la question à GitHub une fois par
jour au plus ; pour retirer cet avis : `runtimeConfig: { cmsUpdateCheck: false }` dans `nuxt.config.ts`).

### Ce qui est automatique

Avec la dépendance git et les trois fichiers fournis (`renovate.json`, `.github/workflows/verifier.yml`,
`.github/workflows/deployer.yml`), une fois les réglages ci-dessous faits :

1. **Une demande de fusion s'ouvre** dans ce dépôt quand une version du core sort : « Mise à jour : backoffice-core
   v0.5.0 → v0.5.1 », avec les notes de la version. Renovate passe toutes les quelques heures. Il ne touche qu'au
   core : les autres dépendances restent sous votre main.
2. **Le site est vérifié** sur cette demande, comme sur toutes les autres : installation stricte
   (`pnpm install --frozen-lockfile`), migrations sur une base vide, types, construction.
3. **Un correctif (`x.y.Z`) est fusionné tout seul** si les vérifications passent. Une version mineure ou majeure
   attend votre relecture : lisez la rubrique « À faire dans votre site » de ses notes, puis fusionnez.
4. **Chaque fusion sur `main` met le site en ligne** : construction, migrations de la base en ligne, puis déploiement.

### À faire une fois, à la main

1. Pousser le projet sur GitHub (branche `main`), **avec `pnpm-lock.yaml`**.
2. Autoriser Renovate sur le dépôt : <https://github.com/apps/renovate> → *Configure* → ajouter ce dépôt (rien à faire
   si l'application est déjà autorisée sur tous vos dépôts). `renovate.json` étant déjà là, il n'y a pas d'autre
   réglage. Tant que le dépôt du core est privé, Renovate doit aussi être autorisé sur lui pour y lire les versions.
3. Poser deux secrets : dépôt GitHub → *Settings → Secrets and variables → Actions → New repository secret*
   (ou `gh secret set <NOM>`).

   | Secret | Valeur |
   | --- | --- |
   | `CLOUDFLARE_ACCOUNT_ID` | Identifiant du compte Cloudflare qui héberge le site (tableau de bord, menu « ⋯ » du compte → « Copier l'ID du compte ») |
   | `CLOUDFLARE_API_TOKEN` | Un jeton d'API limité à ce compte, créé pour ce site |

   Le jeton : de préférence un **jeton du compte** (*Gérer le compte → Jetons d'API du compte*), qui ne dépend pas d'une
   personne ; à défaut un jeton personnel (*Mon profil → Jetons d'API*). Droits, limités à ce seul compte :

   - *Compte → Workers Scripts → Modifier* : déployer le Worker ;
   - *Compte → D1 → Modifier* : appliquer les migrations ;
   - *Compte → Paramètres du compte → Lecture* ;
   - *Zone → Workers Routes → Modifier*, seulement si `wrangler.jsonc` déclare le nom de domaine (`routes`).

   Le modèle de jeton « Modifier Cloudflare Workers » proposé par Cloudflare ne contient **pas** D1 : sans ce droit,
   l'étape des migrations échoue. Si un déploiement est refusé pour une question de droits, partir de ce modèle et y
   ajouter *D1 → Modifier*.

Le secret `NUXT_AUTH_SECRET` et les réglages faits dans le back-office restent chez Cloudflare : le déploiement
automatique ne les touche pas. Tant que la base n'est pas créée (`database_id` à zéro dans `wrangler.jsonc`), le flux
de déploiement ne fait rien ; une fois la base créée, il **échoue** tant que les deux secrets manquent, pour qu'une
fusion non déployée ne passe pas inaperçue.

### Ce qui reste manuel

- La première mise en ligne (ci-dessus, « Mettre en ligne »).
- Relire et fusionner les versions mineures et majeures, et faire ce que leurs notes demandent dans le site.
- En local, après une mise à jour : `git pull`, `pnpm install`, `pnpm db:migrate`.
- Mettre à jour les autres dépendances (Nuxt, Tailwind…), quand vous le décidez.
- Mettre à jour sans attendre Renovate : remplacer le numéro dans `package.json`
  (`…#v0.5.0&path:/packages/cms` → `…#v0.5.1&path:/packages/cms`), `pnpm install`, vérifier, pousser.

### Si une mise en ligne échoue

Le flux « Déployer » apparaît en rouge dans l'onglet *Actions* et **ouvre un ticket** (« issue ») « La mise en ligne a
échoué » dans ce dépôt : GitHub prévient par e-mail les personnes qui suivent le dépôt (son propriétaire, par défaut).
Tant que le site n'est pas à jour, son back-office continue aussi d'afficher « la x.y.z est disponible ».

| Étape en échec | État du site | Que faire |
| --- | --- | --- |
| Installation ou construction | Inchangé : ancien code, ancienne base | Corriger, pousser |
| Migrations | Ancien code. La migration en échec est annulée par Cloudflare ; celles qui la précédaient dans la même mise à jour restent appliquées | Lire l'erreur dans le journal du flux, corriger, puis relancer le flux (*Re-run jobs*) |
| Déploiement | Ancien code sur une base déjà à niveau | Relancer le flux |

Le nouveau code n'est jamais en ligne avant sa base. L'inverse (ancien code sur une base plus récente) ne dure que le
temps de relancer le flux, et les migrations du core sont faites pour que l'ancien code continue de marcher : elles
ajoutent des tables et des colonnes, elles n'en retirent pas.

### Revenir en arrière

- **Tout de suite** : `pnpm exec wrangler rollback` (ou tableau de bord Cloudflare → le Worker → *Déploiements* →
  *Rollback*) remet en ligne le code précédent. La base n'est pas modifiée.
- **Durablement** : sur GitHub, ouvrir la demande de fusion de la mise à jour et cliquer *Revert*, puis fusionner : le
  site est redéployé avec l'ancienne version du core. Sinon la prochaine mise en ligne ramènerait la nouvelle.
- **Refuser une version** : fermer sa demande de fusion sans la fusionner. Renovate ne la reproposera pas ; il
  proposera la suivante.
- **La base** : une migration appliquée n'est pas défaite par un retour en arrière du code. En dernier recours,
  Cloudflare garde l'état de la base minute par minute (7 jours sur l'offre gratuite, 30 sur l'offre payante) :
  `pnpm exec wrangler d1 time-travel restore __ID__ --timestamp=<date>`. Attention : tout ce qui a été saisi dans le
  back-office depuis cette date est perdu.

### Autre voie pour le déploiement : Workers Builds

Cloudflare peut construire et déployer lui-même à chaque fusion, sans jeton dans GitHub : tableau de bord → le Worker →
*Réglages → Builds → Connecter* (le nom du Worker doit être celui de `wrangler.jsonc`). Régler alors :

- commande de construction : `pnpm exec nuxt build` ;
- commande de déploiement : `pnpm exec wrangler d1 migrations apply DB --remote && pnpm exec wrangler deploy` ;
- jeton d'API : un jeton **personnel** auquel on a ajouté *D1 → Modifier* (le jeton que Cloudflare crée tout seul n'a
  pas ce droit, et les jetons de compte ne sont pas acceptés ici).

Puis **supprimer `.github/workflows/deployer.yml`**, pour ne pas déployer deux fois. Cette voie n'est pas celle du
modèle : elle demande plus de clics par site, lie le déploiement au compte d'une personne, et un échec n'est signalé
que sur GitHub (pastille sur le commit), pas par e-mail.

### Dépendance git

```json
"backoffice-core": "__CORE_GIT_SPEC__"
```

La partie après `#` est le numéro de version du core (une étiquette git, par exemple `v0.1.0`) ; `path:` désigne le
dossier du core dans le dépôt. Le site reste sur cette version tant que ce numéro ne change pas. Les versions et
leurs notes sont sur la page « Releases » du dépôt du core.

On peut aussi suivre une branche (`#main&path:/packages/cms`, mise à jour par `pnpm update backoffice-core`), mais le
site change alors à chaque mise à jour des dépendances, et Renovate ne propose plus rien : à réserver aux essais.

### Lien local

```json
"backoffice-core": "link:../back-office/packages/cms"
```

Le projet utilise directement le dossier du core présent sur la machine (chemin relatif à ce projet) : pratique pour
corriger le core et voir le résultat tout de suite. Les dépendances du core doivent être installées dans son propre
dépôt (`pnpm install` là-bas). Il n'y a rien à mettre à jour : le site suit l'état du dossier, y compris au moment du
déploiement. Les vérifications et le déploiement automatiques ne fonctionnent pas avec un lien local (GitHub n'a pas
ce dossier) : la mise en ligne se fait alors par `pnpm run deploy`.

### Passer de l'un à l'autre

Remplacer la valeur de `backoffice-core` dans `package.json` par l'une des deux formes ci-dessus, puis :

```sh
pnpm install
pnpm db:migrate
```

Un projet livré à un client devrait utiliser la dépendance git : le lien local ne fonctionne que sur la machine où se
trouve le dossier du core.

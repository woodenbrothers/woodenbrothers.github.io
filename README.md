# Wooden Brothers – site vitrine

Site vitrine de la boutique Etsy **[WoodenBrothersArt](https://www.etsy.com/fr/shop/WoodenBrothersArt)**, en ligne sur
[www.woodenbrothers.fr](https://www.woodenbrothers.fr). Site statique (HTML, CSS, JavaScript) construit par un petit
script Python et hébergé sur GitHub Pages, sans cookie ni outil de mesure d'audience.

## Comment le site est publié

À chaque push sur `main`, et tous les jours à 05:41 UTC (pour reprendre les prix, le stock et le bois réglés dans
Shopify), le workflow « Deploy static content to Pages » :

1. récupère les photos des créations et les convertit en WebP (`scripts/images.py`, résultat mis en cache) ;
2. construit le site dans `_site/` (`scripts/build.py`) : copie des pages sources, grilles de produits pré-rendues,
   **une page par création** (`/creations/<slug>/`) et **une page par collection** (`/collections/<slug>/`),
   `sitemap.xml`, `llms.txt`, données structurées schema.org ;
3. publie `_site/` sur GitHub Pages et prévient les moteurs compatibles IndexNow (Bing…) ; la construction quotidienne
   ne les prévient pas (les adresses ne changent pas).

GitHub met en pause les tâches planifiées d'un dépôt resté 60 jours sans nouveau commit : un bandeau de l'onglet
Actions permet alors de les réactiver.

Aperçu en local :

```bash
python3 scripts/build.py && npx serve _site     # puis http://localhost:3000
```

(Sans Pillow ni accès réseau, les photos sont servies depuis le CDN Etsy, c'est normal.)

## Organisation des fichiers

| Fichier / dossier | Rôle |
| --- | --- |
| `index.html` | Accueil. Contient aussi l'en-tête et le pied de page **de référence** (marqueurs `wb:header` / `wb:footer`) repris par les pages générées |
| `produits.html` | Catalogue complet (grille injectée au build entre les marqueurs `wb:catalogue`) |
| `journal.html`, `journal/*.html` | Le journal de l'atelier : guides et idées cadeaux |
| `a-propos.html`, `contact.html`, `mentions-legales.html`, `politique-confidentialite.html`, `404.html` | Pages fixes |
| `data/products.json` | **Le catalogue** : boutique, catégories (textes SEO), collections virtuelles, créations |
| `data/reviews.json` | **Les avis clients** affichés sur le site (recopiés d'Etsy ou récupérés par la synchronisation) |
| `assets/css/style.css` | Charte graphique (couleurs, typographies, composants) |
| `assets/css/fonts.css` + `assets/fonts/` | Polices Fraunces et DM Sans auto-hébergées |
| `assets/js/site.js`, `assets/js/catalogue.js` | Menu, aperçu rapide, galerie, filtres et tri (amélioration progressive : tout fonctionne sans JS) |
| `scripts/build.py` | Construction du site dans `_site/` (textes par type de pièce dans `KINDS`) |
| `scripts/images.py` | Ré-hébergement des photos (WebP 400/800/1200 px, noms descriptifs) |
| `scripts/sync_etsy.py` | Synchronisation du catalogue avec l'API Etsy |
| `scripts/commandes.py` | Suivi des commandes Shopify en local, sur votre ordinateur (non publié) |
| `scripts/indexnow.py` + `<clé>.txt` | Notification IndexNow après déploiement |
| `.github/workflows/static.yml` | Build + déploiement GitHub Pages |
| `.github/workflows/sync-etsy.yml` | Synchronisation Etsy quotidienne (si la clé API est configurée) |
| `robots.txt`, `CNAME`, `google*.html`, `og-image.jpg`, `Images/` | Fichiers techniques, logo, icônes et illustrations des articles sur le pin (`Images/bois-de-pin.svg`) et sur le choix d'un dessous de plat (`Images/quel-dessous-de-plat-choisir.svg`, et sa version JPG 1200 × 675 pour les partages sur les réseaux sociaux et Google) |

## Mettre à jour les articles

### Option A – automatiquement depuis Etsy (recommandé)

Le workflow « Synchronisation Etsy » interroge chaque jour l'API publique d'Etsy et met à jour `data/products.json`
(articles actifs, titres, prix, photos, sections, note de la boutique) et `data/reviews.json` (avis clients), puis
redéploie le site. Il ne fait rien tant que la clé API n'est pas configurée.

1. Connectez-vous sur Etsy, ouvrez <https://www.etsy.com/developers/your-apps> et créez une application
   (nom libre, ex. « Site vitrine woodenbrothers.fr »). Etsy fournit une clé **Keystring**.
2. Sur GitHub : **Settings → Secrets and variables → Actions → New repository secret**, nom `ETSY_API_KEY`,
   valeur = la Keystring.
3. Onglet **Actions → Synchronisation Etsy → Run workflow** pour lancer une première synchronisation.

À chaque synchronisation, les champs venant d'Etsy (`title`, `price`, `url`, `images`, `quantity`, `etsy_section_id`,
`created_timestamp`, `featured`) sont mis à jour ; les champs rédactionnels (`short_title`, `slug`, `seo_title`,
`seo_description`, `description`, `description_long`, `details`, `kind`, `wood`, `free_shipping`, `share_url`, `shopify`, `hidden`)
sont conservés. Un nouvel article reçoit un slug, un texte dérivé de sa fiche Etsy et une page : relisez-le et
rédigez sa `description_long`. Un article qui disparaît d'Etsy (vendu, désactivé) passe en `"status": "unavailable"` :
sa page reste en ligne avec un bandeau et il sort des grilles ; mettez `"hidden": true` pour le retirer tout à fait.

Test en local : `ETSY_API_KEY=... python3 scripts/sync_etsy.py --dry-run`

### Option B – à la main

Modifiez la liste `products` de `data/products.json`. Champs d'un article :

| Champ | Rôle |
| --- | --- |
| `listing_id`, `title`, `price`, `currency`, `url`, `images`, `quantity` | Données Etsy (`images` = URL des photos Etsy, taille adaptée automatiquement) |
| `short_title` | Nom affiché sur le site |
| `slug` | Adresse de la page : `/creations/<slug>/` (ne plus changer une fois en ligne) |
| `category` | Slug d'une entrée de `categories` (`animaux`, `manga-anime`, `cartes-pokemon`, `disney`, `horloges`, `personnalise`) |
| `kind` | `dessous-de-plat`, `carte`, `horloge` ou `autre` : choisit les textes « bois / entretien / cadeau / FAQ » de la page |
| `wood` | Bois de la création : `paulownia`, `pin`, `tilleul`, ou `""` s'il n'est pas connu (pas d'étiquette). Pour un article vendu sur Shopify, le champ « Bois » de Shopify l'emporte (voir « Bois des créations ») |
| `description` | Texte court (aperçu rapide, catalogue) |
| `description_long` | Liste de paragraphes propres à la création, affichés sur sa page (150 mots minimum conseillés) |
| `details` | Liste à puces (dimensions, finition…) |
| `seo_title`, `seo_description` | Balises title / description de la page (facultatif, sinon générées) |
| `featured`, `free_shipping`, `hidden`, `status` | Mise en avant sur l'accueil, badge « Livraison offerte », masquage, `"unavailable"` |
| `share_url` | Lien **Share & Save** Etsy de l'article (voir ci-dessous) : utilisé à la place de `url` s'il est présent |

Les catégories portent `name`, `h1`, `tagline`, `intro` (deux paragraphes séparés par une ligne vide), `seo_title`,
`seo_description` et `image`. `collections_virtuelles` regroupe des créations par `kind` (ex. tous les dessous de plat).

### Liens Etsy « Share & Save »

Le programme Share & Save d'Etsy rembourse une partie des frais sur les commandes venant de vos propres liens.
Dans votre tableau de bord Etsy, générez le lien de partage de chaque article et collez-le dans son champ
`share_url` ; le lien de la boutique peut aller dans `shop.share_url`. Le site utilisera ces liens partout.

## Boutons d'achat Shopify

Une création peut être vendue directement sur sa page avec le bouton « Ajouter au panier » de Shopify (panier et
paiement gérés par Shopify). Dans `data/products.json` :

- `shop.shopify` : `domain` (adresse `xxxx.myshopify.com` de la boutique) et `storefront_token` (jeton public
  « Storefront » donné dans le code du Buy Button ; jamais une clé Admin) ;
- sur l'article : `"shopify": {"product_id": "10567107871049", "price": 14.99}` — l'identifiant est le nombre
  `id: '…'` du code Buy Button.

À chaque construction du site, le build lit en direct sur Shopify le prix et la disponibilité de chaque article
(le `price` enregistré ne sert que si Shopify ne répond pas) : le prix affiché partout est celui payé sur Shopify.
Stock : un article épuisé sur Shopify s'affiche « Épuisé » avec un bouton « Être prévenu de son retour ». Les pages
création et les cartes (accueil, catalogue, collections, guides) interrogent Shopify à chaque visite : stock et prix y
sont donc à jour en direct ; les données lues par Google (JSON-LD) et llms.txt suivent l'état du dernier build
(relancez « Deploy static content to Pages » après un changement important). « Dernier exemplaire » (badge photo et
cartes, « Plus qu’un seul exemplaire en stock » sous le prix) s'affiche quand il n'en reste qu'un, d'après le vrai stock
Shopify : un panier test demande 2 exemplaires de chaque article avec le jeton public et Shopify n'accepte que la
quantité disponible (rien n'est réservé ni commandé, aucun cookie ni stockage local). Il faut que le suivi des
quantités soit activé sur le produit dans Shopify ; sinon (créations sur mesure, par exemple) rien ne s'affiche. Cette
mention n'est jamais écrite au build (elle deviendrait fausse après un réassort) : elle n'apparaît qu'après une lecture
réussie en direct ; si elle échoue, rien ne s'affiche. Facultatif : un jeton Storefront avec la permission
`unauthenticated_read_product_inventory` dans `shop.shopify.inventory_token` lit les quantités exactes sur les pages
création (en cas d'échec, le panier test prend le relais). Garde-fou : un article à 0 € ou introuvable sur Shopify garde son
lien Etsy (le build l'indique dans son journal). « Livraison offerte » ne s'affiche pour un article Shopify que si `"free_shipping": true` figure dans son bloc
`shopify` (le réglage Etsy est ignoré). Pour les créations sur mesure, la page affiche un formulaire (Pokémon souhaité, ou texte / visuel) obligatoire
avant l'ajout au panier : la demande est attachée à l'article et apparaît dans la commande Shopify, sous le produit. Le site est reconstruit à chaque push sur `main` et
tous les jours ; après un changement de prix sur Shopify, relancez « Deploy static content to Pages » dans l'onglet
Actions pour ne pas attendre le lendemain.

Le build ajoute le bouton sur la page de la création, remplace « Commander sur Etsy » par « Acheter » dans les
grilles et n'ouvre la politique de sécurité (CSP) aux serveurs Shopify que sur ces pages. `assets/js/shopify-buy.js`
charge le script Shopify, traduit les textes, applique les couleurs du site et empêche les cookies de suivi Shopify ;
le panier est mémorisé dans le navigateur. Les ventes Shopify sont régies par `cgv.html`.

## Bois des créations (Paulownia, pin, tilleul)

Chaque création peut porter son bois : une étiquette « Bois de pin », « Bois de Paulownia » ou « Bois de tilleul »
s'affiche sur sa vignette (accueil, catalogue, collections, guides), sur sa page (avec un lien vers l'article du journal
consacré à ce bois quand il existe), dans l'aperçu rapide et dans les données lues par Google (`material`). Le catalogue
et les pages collection proposent un filtre « Bois », avec une adresse à partager (ex. `/produits?bois=pin`) : il ne
propose que les bois présents dans la sélection affichée, et n'apparaît que si elle en compte au moins deux. Les textes
« Le bois » et « L'entretien » de la page suivent le bois de la création. Sans bois renseigné (l'horloge, aujourd'hui),
rien ne s'affiche et les textes restent généraux.

**Régler le bois dans Shopify** (recommandé : le site le reprend tout seul) :

1. Une seule fois, créez le champ. Dans l'admin Shopify : *Paramètres > Métachamps et métaobjets* (anciennement
   *Données personnalisées*) *> Produits > Ajouter une définition*.
   - Nom : `Bois` ; espace de nom et clé : `custom.bois` (Shopify le propose tout seul à partir du nom).
   - Type : *Texte sur une ligne* (*Single line text*), **une seule valeur** (*One*, pas une liste).
   - Validation : dans *Expression régulière* (*Regular expression*), collez `^(Paulownia|Pin|Tilleul)$`. Shopify
     refuse alors toute autre valeur (faute de frappe). Si votre écran propose plutôt *Limiter aux choix
     prédéfinis*, cochez-le et ajoutez les trois choix `Paulownia`, `Pin`, `Tilleul` : le résultat est le même.
   - Options : activez **Storefront API access** (accès *Vitrines*) : sans lui, le site ne peut pas lire le champ (il
     garde alors le bois de `data/products.json`). Facultatif : *Filter on the product list* permet de filtrer vos
     produits par bois dans l'admin Shopify.
   - Enregistrez.
2. Sur chaque produit (*Produits >* le produit), en bas de la page, section *Métachamps* : écrivez `Paulownia`, `Pin`
   ou `Tilleul` dans le champ « Bois » (ou choisissez-le dans la liste), puis enregistrez. Laissez vide si le bois
   n'est pas connu.
3. Le site reprend le bois au prochain déploiement : chaque jour automatiquement, ou tout de suite avec *Actions >
   Deploy static content to Pages > Run workflow*.

Le site ignore les majuscules, les accents et les espaces en trop (« pin », « PIN » et « Pin » sont acceptés) ; si le
champ a été créé par erreur en *liste de valeurs*, la première valeur est prise. Une valeur inconnue est ignorée et signalée
dans le journal du déploiement (étape « Construire le site »), comme tout changement de bois. Si Shopify ne répond pas
ou si le champ est vide, le site garde le bois de `data/products.json`.

**Articles vendus seulement sur Etsy** (sans bloc `shopify`) : le bois se règle dans `data/products.json`, champ `wood`
de l'article (`paulownia`, `pin`, `tilleul` ou `""`). Pensez aussi à renseigner `wood` pour un nouvel article ajouté par
la synchronisation Etsy.

Bon à savoir :

- Quand vous changez le bois d'une création, relisez sa description : le déploiement affiche « ATTENTION bois » si le
  texte d'une création parle d'un autre bois que le sien (ex. passée en « Pin » mais décrite comme « rondin de
  Paulownia »).
- Les textes généraux disent que la plupart des dessous de plat sont en Paulownia et que les cartes Pokémon sont en
  tilleul : à revoir si cela change.
- Les noms, étiquettes, présentations, conseils d'entretien et articles du journal de chaque bois sont réglés dans
  `WOODS` (`scripts/build.py`). Pour un nouveau bois, par exemple « Pin maritime » :
  1. ajoutez une entrée à `WOODS` en copiant celle du pin. Son `name` est le nom du choix Shopify (`Pin maritime`) et sa
     **clé** est ce nom en minuscules, sans accent, espaces remplacés par des tirets : `"pin-maritime"` (`"chene"`
     pour « Chêne »). C'est aussi la valeur du champ `wood` de `data/products.json` et de l'adresse `?bois=pin-maritime`.
     Le build s'arrête avec un message si la clé ne correspond pas au nom ;
  2. ajoutez ses couleurs dans `assets/css/style.css`, à côté de celles des autres bois :
     `.wood-tag--<clé> .wood-tag__icon` (icône de l'étiquette) et `.wood-dot--<clé>` (pastille du filtre « Bois ») ;
  3. ajoutez le nom comme choix du champ « Bois » dans Shopify.
- Article du journal pour un bois : `journal/bois-de-pin.html` est un exemple ; sa grille « Nos créations en pin » se
  remplit toute seule (voir « Écrire un guide dans le journal »), avec un message tant qu'aucune création n'est en pin.

## Suivi des commandes (sur votre ordinateur)

`scripts/commandes.py` ouvre un tableau de bord privé sur `http://localhost:8765`. Il n'est **pas** publié sur le site.
Il interroge Shopify toutes les 30 secondes et, à chaque nouvelle commande, joue un son, affiche une notification et
met le titre de l'onglet à jour. Pour chaque commande, il montre où elle en est : **Payée → En fabrication → Prête →
Expédiée → Livrée**, avec les articles, la personnalisation demandée (Pokémon souhaité, texte…), la note du client et
le suivi du colis.
« En fabrication » et « Prête » sont vos repères à vous (deux boutons sur chaque commande). Shopify ne les connaît pas :
ils sont gardés dans `scripts/commandes-suivi.json`. « Expédiée » et « Livrée » viennent de Shopify, quand vous traitez la
commande avec un numéro de suivi. « Livrée » s'affiche quand le transporteur confirme la livraison à Shopify, ce que la
plupart des transporteurs font (Colissimo par exemple).

Essai sans rien configurer (commandes fictives) :

```bash
python3 scripts/commandes.py --demo
```

**Brancher votre boutique** (une seule fois). Il faut une clé « Admin » Shopify, qui est **secrète** : elle donne accès
aux commandes et aux clients. Elle ne va jamais dans `data/products.json` ni dans aucun fichier publié.

1. Dans l'admin Shopify : *Paramètres > Applications > Développer des applications*. Shopify vous envoie vers le
   **Dev Dashboard**, où se créent désormais les nouvelles applications. Créez une application, par exemple « Suivi
   commandes ».
2. Créez une version avec la permission (scope) **`read_orders`**, puis publiez-la (*Release*).
3. Choisissez la distribution **personnalisée** (*Custom distribution*) pour votre boutique `mh1i1h-s1.myshopify.com`.
   Les commandes font partie des « données client protégées » de Shopify : sur la page *Protected customer data*,
   demandez l'accès aux commandes. Pour voir aussi le nom et la ville des clients, demandez en plus les champs nom et
   adresse.
4. Installez l'application sur votre boutique.
5. Dans les paramètres de l'application, copiez le *Client ID* et le *Secret* dans un nouveau fichier
   `scripts/commandes.local.json` (git l'ignore, il ne quitte pas votre ordinateur) :

   ```json
   {"client_id": "…", "client_secret": "…"}
   ```

   Si vous avez déjà une ancienne « application personnalisée » avec un jeton `shpat_…` qui a `read_orders`, mettez à la
   place `{"admin_token": "shpat_…"}`.
6. Vérifiez, puis lancez :

   ```bash
   python3 scripts/commandes.py --check
   ```

   ```bash
   python3 scripts/commandes.py
   ```

Le script redemande lui-même un jeton à Shopify toutes les 24 h. Si Shopify refuse quelque chose (permission manquante,
données protégées non accordées), le tableau de bord explique quoi changer. Si seuls le nom et la ville des clients sont
refusés, il affiche les commandes sans eux. Rien à installer : il suffit de Python 3.8 ou plus récent.

Bon à savoir : le suivi ne marche que pendant que le script tourne. Laissez l'onglet ouvert et cliquez une fois sur
« Activer les alertes » (le navigateur demande l'autorisation des notifications). L'application mobile Shopify notifie
aussi chaque commande sur votre téléphone. Avec la permission `read_orders`, Shopify donne les commandes des 60 derniers
jours. La version de l'API (`API_VERSION`, en haut du script) est à avancer environ une fois par an, quand Shopify retire
l'ancienne.

## Avis clients

Les avis affichés sur le site (accueil, catalogue, atelier, pages création et collection) viennent de `data/reviews.json` :

- `manuel` : avis recopiés depuis votre page d'avis Etsy. Pour chaque avis : `author` (prénom), `rating` (note de 1 à 5),
  `date` (AAAA-MM-JJ), `text` (le texte tel quel) et, si possible, le `listing_id` de l'article concerné (l'avis
  s'affiche alors aussi sur la page de cette création). Copiez le modèle `_exemple`.
- `etsy` : rempli automatiquement par la synchronisation Etsy quand la clé API est configurée (ne pas modifier).

Seuls les avis notés et accompagnés d'un texte sont affichés ; tant qu'il n'y en a aucun, les sections « avis » restent
masquées. La note moyenne et le nombre d'avis de la boutique (héros de l'accueil, pages création et collection) viennent
de `shop.review_average` et `shop.review_count` dans `data/products.json` : la synchronisation Etsy les remplit, et vous
pouvez aussi les saisir vous-même tels qu'affichés sur Etsy (par exemple `4.9` et `37`). N'inventez jamais d'avis :
Google comme Etsy sanctionnent les faux avis, et le site ne génère aucune note « schema.org » à partir de ces avis.

## Écrire un guide dans le journal

Copiez un fichier de `journal/`, changez le titre, la description, les textes et l'image, puis ajoutez-le à la liste
de `journal.html`. Pour insérer des cartes produit dans un guide (ou n'importe quelle page), placez :

```html
<div class="product-grid"><!-- wb:products ids="1838716908,1836879420" --><!-- /wb:products --></div>
```

Le build remplit automatiquement les cartes. Autres formes :

- `<!-- wb:products wood="pin" max="6" -->` : les créations en vente dans ce bois (`kind="dessous-de-plat"` pour un
  seul type de pièce) ; tant qu'il n'y en a aucune, un court message s'affiche à la place ;
- `<!-- wb:products ids="…" wood="paulownia" -->` : les créations choisies, seulement si elles sont bien dans ce bois.

Pour le référencement, faites pointer vers le nouveau guide quelques liens dans le texte d'autres pages (articles
proches, accueil). Les guides utiles à un type de pièce se listent aussi dans `KINDS` (`scripts/build.py`, clé `guides`) :
ils apparaissent dans « Bon à savoir » des pages collection de ce type (aujourd'hui, les guides sur l'entretien et le
choix d'un dessous de plat). Pour une image de partage propre à un guide illustré en SVG, exportez-la aussi en JPG
1200 × 675 et indiquez-la dans `og:image` et en tête de la liste `image` des données structurées (exemple :
`journal/quel-dessous-de-plat-choisir.html`).

L'en-tête et le pied de page des pages générées sont copiés depuis `index.html` : modifiez-les là.

## Modifier le site

- **Textes** : directement dans les fichiers HTML ; textes des pages création par type de pièce dans `KINDS`
  (`scripts/build.py`).
- **Couleurs et polices** : variables en haut de `assets/css/style.css` (`--forest`, `--wood`, `--bg`…).
- **Photos du héros de l'accueil** et tuiles « collections » : URL dans `index.html`.
- **FAQ** : section `#faq` de `index.html`.
- **Livraison et retours déclarés à Google** (fiches de marchand) : clés `shipping` (tarif France `rate`, délais
  `handling_days` et `transit_days` en jours, ex. `[1, 3]`) et `returns` (`days`, `fees` : `customer` ou `free`) de
  l'objet `shop` dans `data/products.json`. Les articles « Livraison offerte » sont déclarés à 0 €, les créations sur
  mesure sans droit de rétractation. Les avis liés à une création par `listing_id` sont aussi déclarés à Google pour
  cette création uniquement (jamais la note globale de la boutique).

## Déploiement et sauvegarde

- Tout push sur `main` déploie le site en quelques minutes.
- L'ancienne version du site (avant la refonte d'octobre 2026) est conservée sur la branche
  **`sauvegarde-ancien-site`**. Pour y revenir : `git checkout main && git reset --hard sauvegarde-ancien-site &&
  git push --force origin main` (ou, sur GitHub, une pull request de `sauvegarde-ancien-site` vers `main`).

# NextClap

Appli web (PWA) qui liste les prochaines sorties films et séries en France — cinéma, Netflix, Prime Video,
Disney+, Canal+, Apple TV, HBO Max, Paramount+, chaînes de télé — avec des filtres, et qui les ajoute à
Google Agenda dans un agenda dédié. Un calendrier dans l’appli reprend les sorties ajoutées, à la date de
sortie ou à une autre (une série sortie aux États-Unis le mois dernier, mise au jour où elle arrive en France).
Une saison diffusée en plusieurs fois peut y être mise épisode par épisode, chacun à sa date (« S3 É4 »).
Un tirage au sort propose un film ou une série à regarder ce soir sur les plateformes, selon le type, les années
et les genres ; ce qui est déjà vu est mis de côté.

## Fonctionnement

Les sorties ne sont pas demandées par chaque visiteur : un script les rassemble chaque nuit dans
`data/releases.json` (de l'année passée à l'année qui vient), que l’appli lit. La clé TMDB reste ainsi secrète, et l'appli
s'ouvre instantanément, même hors ligne.

- **Films au cinéma** : TMDB, sorties en salle en France.
- **Films en streaming** : TMDB, sorties « digitales » en France, avec leur plateforme.
- **Séries** : nouvelles séries et nouvelles saisons, TMDB ; pour les saisons
  récentes ou à venir, la date de chaque épisode (TMDB). Les séries d'autres chaînes (MGM+, AMC…) qu'on peut
  regarder en France sont rangées sous leur plateforme française, ou sous « Autre » quand elle n'est pas suivie.
- **Jeux vidéo** (`data/games.json`) : PC, PS5, Xbox et Switch, attendus par au moins 5 membres d'IGDB. Ceux dont la
  date n'est pas précise (« 2e trimestre 2027 ») sont à part, sous « À préciser ». Chargé seulement si on y va.
- **Résumés** (`data/overviews.json`, `data/games-overviews.json`) : à part, lus à l'ouverture d'une fiche.
- **Catalogue du tirage** (`data/catalog.json`) : les films et séries les plus populaires disponibles en France
  avec un abonnement à chaque plateforme suivie (TMDB). Chargé seulement à l'ouverture de l'onglet Tirage.

## Organisation du code

```
index.html               Structure de la page
css/style.css            Styles (sombre, ou clair selon le réglage de l'appareil)
js/main.js               Point d'entrée : filtres, liste, ajouts au calendrier
js/platforms.js          Plateformes suivies : libellé, couleur, reconnaissance des noms (partagé avec le script)
js/calendar.js           Google Agenda : connexion, agenda dédié, ajout et retrait (ou lien prérempli)
js/agenda.js             Calendrier de l'appli : sorties ajoutées et leur date, synchro avec Google
js/calview.js            Vue « Mon calendrier » : mois, recherche, glisser-déposer, fenêtre d'ajout
js/draw.js               Vue « Tirage » : filtres, tirage au sort, déjà vus
js/bar.js                Barre de filtres des trois vues : menus, résumé et recherche sur téléphone
js/lists.js              Listes personnelles où tirer au sort (gardées sur l'appareil)
js/config.js             Réglages : identifiant OAuth Google, adresse du Worker, nom de l'agenda
js/texts.js              Résumés, chargés à l'ouverture d'une fiche
js/util.js               Petites fonctions sans dépendance
sw.js                    Service worker (mode hors ligne)
data/releases.json       Les sorties (un an passé et un an à venir), régénérées chaque nuit
data/games.json          Les jeux vidéo, datés et à préciser, régénérés chaque nuit
data/*overviews.json     Les résumés, à part pour alléger le chargement
data/catalog.json        Le catalogue du tirage au sort, régénéré chaque nuit
scripts/build-data.mjs   Préparation des films et séries depuis TMDB
scripts/build-games.mjs  Préparation des jeux depuis IGDB
scripts/serve.mjs        Serveur local pour essayer l'appli (--demo : sorties factices en nombre)
scripts/demo-data.mjs    Sorties factices et calendrier pré-rempli pour les essais, sans rien écrire sur le disque
.github/workflows/data.yml  Mise à jour nocturne des sorties
worker/                  Worker Cloudflare (facultatif) : garde la connexion Google, sans fenêtre toutes les heures
GOOGLE.md                Mise en place de la connexion Google Agenda
```

## En local

Mettre la clé TMDB dans un fichier `.env` (jamais versionné) : `TMDB_API_KEY=...` ; pour les jeux, `IGDB_CLIENT_ID=...`
et `IGDB_CLIENT_SECRET=...` (application à créer sur https://dev.twitch.tv/console ; gratuit pour un usage non commercial)

```
node scripts/build-data.mjs     # met à jour les sorties (environ 2 minutes)
node scripts/build-games.mjs    # met à jour les jeux
node scripts/serve.mjs          # http://localhost:8080
```

## Mise en ligne (GitHub Pages)

1. Pousser le dépôt sur GitHub, activer Pages (branche `main`, dossier racine).
2. Ajouter les secrets `TMDB_API_KEY`, `IGDB_CLIENT_ID` et `IGDB_CLIENT_SECRET` (Settings > Secrets and variables > Actions).
3. Pour la connexion Google Agenda : voir [GOOGLE.md](GOOGLE.md).

Données [TMDB](https://www.themoviedb.org/). Cette appli utilise
l'API TMDB sans être approuvée ni certifiée par TMDB.

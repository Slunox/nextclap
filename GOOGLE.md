# Connexion à Google Agenda

Sans réglage, le bouton « Ajouter » ouvre Google Agenda avec l'événement prérempli : l'utilisateur choisit
l'agenda et enregistre. Pour que l'appli range elle-même les sorties dans un agenda « NextClap 🎬 » créé chez
chaque utilisateur, il faut un identifiant OAuth Google (gratuit) :

1. **Projet** : sur https://console.cloud.google.com, créer un projet (par exemple « NextClap »).
2. **API** : « API et services » > « Bibliothèque » > *Google Calendar API* > Activer.
3. **Écran de consentement** (« Google Auth Platform ») :
   - Type d'utilisateurs : *Externe*.
   - Nom de l'appli, adresse de contact, logo facultatif.
   - *Accès aux données* : ajouter les deux niveaux d'accès
     - `https://www.googleapis.com/auth/calendar.app.created`
       (« créer des agendas secondaires et gérer leurs événements ») : l'appli ne lit et ne modifie que
       les agendas qu'elle a créés, jamais les événements du reste de l'agenda de l'utilisateur ;
     - `https://www.googleapis.com/auth/calendar.calendarlist.readonly`
       (« voir la liste des agendas ») : pour retrouver l’agenda « NextClap » depuis un autre appareil.
   - *Audience* : tant que l'appli est « En test », ajouter les adresses Gmail des testeurs (100 au maximum).
4. **Identifiant** : « Clients » > Créer un client > *Application Web*.
   - *Origines JavaScript autorisées* : `http://localhost:8080` et l'adresse de l'appli en ligne
     (par exemple `https://slunox.github.io`).
   - Pas d'URI de redirection nécessaire.
5. Copier l'ID client (`xxxx.apps.googleusercontent.com`) dans `js/config.js`, champ `googleClientId`.
   Ce n'est pas un secret : il est fait pour être dans la page.

## Ouvrir l'appli à tout le monde

En mode « En test » : 100 testeurs déclarés au maximum, un écran « Google n'a pas validé cette appli »,
et une nouvelle autorisation à donner tous les 7 jours.

Pour lever ces limites : *Audience* > « Publier l'application », puis demander la validation. Google demande :
- un domaine vérifié dans la Search Console, sur lequel l'appli est servie ;
- une page d'accueil et une page de politique de confidentialité sur ce domaine ;
- pour chaque niveau d'accès sensible, une justification et une courte vidéo montrant son utilisation.

Compter de quelques jours à quelques semaines. Pas d'audit de sécurité payant pour Google Agenda
(il est réservé aux accès comme Gmail ou Drive complet).

## Rester connecté (Worker Cloudflare)

Sans serveur, Google ne donne à l'appli qu'un jeton d'une heure : ensuite, la fenêtre Google s'ouvre et se
referme seule au clic suivant. Le Worker du dossier `worker/` garde un jeton de renouvellement pour chaque
appareil connecté, et redonne à l'appli un jeton tout neuf quand il le faut, sans fenêtre. Il ne lit ni ne
modifie les agendas : l'appli continue d'appeler Google Agenda elle-même. S'il ne répond pas, l'appli revient
à la connexion sans serveur.

Mise en place (une fois, gratuit) :

1. **Compte** : créer un compte sur https://dash.cloudflare.com.
2. **Connexion de l'outil** : dans le dossier `worker/`, lancer `npx wrangler login` (le navigateur s'ouvre).
3. **Stockage** : `npx wrangler kv namespace create SESSIONS`, puis copier l'`id` affiché dans
   `worker/wrangler.toml` à la place de `A_REMPLACER`.
4. **Secret** : dans la console Google, « Clients » > le client de l'appli > copier le *code secret du client*,
   puis `npx wrangler secret put GOOGLE_CLIENT_SECRET` et le coller quand c'est demandé. Il ne doit jamais
   aller dans le dépôt.
5. **Publication** : `npx wrangler deploy`, qui affiche l'adresse du Worker
   (`https://nextclap.<compte>.workers.dev`).
6. **Console Google**, même client : *URI de redirection autorisés* > ajouter
   `https://nextclap.<compte>.workers.dev/callback`.
7. **Appli Google publiée** (*Audience* > « Publier l'application ») : sinon Google retire l'accès au bout
   de 7 jours, et il faut se reconnecter chaque semaine.
8. Mettre l'adresse du Worker dans `js/config.js`, champ `authServer`.

Chaque appareil se connecte ensuite une fois : la fenêtre Google demande l'accès, puis ne revient plus.
« Déconnecter » ne déconnecte que l'appareil où on le fait ; pour retirer l'accès partout :
myaccount.google.com > Sécurité > Applications tierces connectées.

Après une modification du dossier `worker/`, le republier avec `npx wrangler deploy`.

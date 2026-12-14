// Réglages de l'appli.
export const CONFIG = {
  // Identifiant OAuth Google (« xxxx.apps.googleusercontent.com »), voir GOOGLE.md.
  // null : pas de connexion Google, le bouton « Ajouter » ouvre Google Agenda avec l'événement prérempli.
  googleClientId: '398358983709-4nf6p7ht6sjcfnth18mgpo8qo6jr5t9k.apps.googleusercontent.com',
  // Adresse du Worker Cloudflare qui garde la connexion Google (« https://nextclap.xxx.workers.dev »), voir
  // GOOGLE.md, « Rester connecté ». null : la fenêtre Google se rouvre (et se referme seule) toutes les heures.
  authServer: 'https://nextclap.slunox.workers.dev',
  // Nom de l'agenda créé chez chaque utilisateur pour y ranger les sorties.
  calendarName: 'NextClap 🎬',
};

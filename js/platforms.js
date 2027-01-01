// Plateformes reconnues. Partagé entre l'appli (couleurs, libellés) et le script qui prépare
// les données (scripts/build-data.mjs) : `match` reconnaît la plateforme dans un nom venant de
// TMDB (« Netflix Standard with Ads », « Canal+ Cinéma(s) », « HBO »…).
// `gcal` : numéro de couleur d'un événement Google Agenda (1 à 11).
export const PLATFORMS = [
  { key: 'cinema',    label: 'Cinéma',      color: '#E8B21A', gcal: '5',  match: null },
  { key: 'netflix',   label: 'Netflix',     color: '#E50914', gcal: '11', match: /netflix/i },
  { key: 'prime',     label: 'Prime Video', color: '#00A8E1', gcal: '7',  match: /prime video|amazon/i },
  { key: 'disney',    label: 'Disney+',     color: '#1E4FD8', gcal: '9',  match: /disney/i },
  { key: 'canal',     label: 'Canal+',      color: '#3A3A3A', gcal: '8',  match: /canal/i },
  { key: 'apple',     label: 'Apple TV',    color: '#8E8E93', gcal: '1',  match: /apple tv/i },
  { key: 'hbo',       label: 'HBO Max',     color: '#7B2FF7', gcal: '3',  match: /hbo|^max$/i },
  { key: 'paramount', label: 'Paramount+',  color: '#0064FF', gcal: '6',  match: /paramount/i },
  { key: 'tv',        label: 'Télévision',  color: '#2A9D8F', gcal: '10', match: /^(tf1|france [2345]|m6|arte|w9|tmc|tfx|6ter|france\.tv)/i },
];

// Séries d'autres services qu'on regarde en France (Crunchyroll, ADN…, nommés dans network), et sorties
// ajoutées à la main au calendrier sans plateforme suivie. Pas dans PLATFORMS : platformOf ne la reconnaît jamais.
export const OTHER = { key: 'other', label: 'Autre', color: '#6B7280', gcal: '8', match: null };

// Les filtres de la liste : les plateformes suivies, puis « Autre ».
export const FILTER_PLATFORMS = [...PLATFORMS, OTHER];

// Jeux vidéo. Un jeu sort souvent sur plusieurs machines le même jour : sa plateforme est GAME (au calendrier,
// dans Google Agenda), et ses machines sont dans platforms (cartes, filtres). igdb : identifiants chez IGDB.
export const GAME = { key: 'game', label: 'Jeu vidéo', color: '#2F8F4E', gcal: '2', match: null };
export const GAME_PLATFORMS = [
  { key: 'pc',     label: 'PC',     color: '#5B6475', igdb: [6] },
  { key: 'ps5',    label: 'PS5',    color: '#0B5BD3', igdb: [167] },
  { key: 'xbox',   label: 'Xbox',   color: '#107C10', igdb: [169] },
  { key: 'switch', label: 'Switch', color: '#D7000F', igdb: [130, 508] }, // Switch et Switch 2
];
export const PLATFORM = Object.fromEntries([...FILTER_PLATFORMS, GAME, ...GAME_PLATFORMS].map(p => [p.key, p]));

// Film, série ou jeu : l'image de remplacement quand il n'y a pas d'affiche, et le mot dans Google Agenda.
export const kindIcon = kind => ({ film: '🎬', jeu: '🎮' })[kind] || '📺';
export const kindName = kind => ({ film: 'Film', jeu: 'Jeu' })[kind] || 'Série';

// Plateforme d'après un nom, ou null si elle n'est pas suivie.
export function platformOf(name) {
  if (!name) return null;
  const p = PLATFORMS.find(p => p.match && p.match.test(name.trim()));
  return p ? p.key : null;
}

export const platInfo = key => PLATFORM[key] || OTHER;

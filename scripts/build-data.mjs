// Prépare data/releases.json : les sorties en France, de l'année passée à l'année qui vient ;
// et data/catalog.json : ce qu'on peut regarder maintenant sur les plateformes suivies (pour le tirage au sort).
//   node scripts/build-data.mjs
// La clé TMDB vient de la variable d'environnement TMDB_API_KEY, ou du fichier .env (jamais versionné).
// Lancé chaque nuit par GitHub Actions (.github/workflows/data.yml).
//
// Sources :
//  - Films au cinéma : TMDB, sorties en salle en France (types 2 et 3).
//  - Films en streaming : TMDB, sorties « digitales » en France (type 4) ; la plateforme est dans la note
//    de la date de sortie (« Netflix », « Canal+ »…) ou, à défaut, dans les plateformes d'abonnement.
//  - Séries : TMDB (séries des plateformes et chaînes suivies dont une saison commence dans la période)
//    complété par TVmaze (programme des plateformes jour par jour), pour les saisons que TMDB n'a pas datées.
//    Pour les saisons diffusées en plusieurs fois, la date de chaque épisode (TMDB, eps).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { platformOf, PLATFORM } from '../js/platforms.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(join(ROOT, 'data'), { recursive: true });
const DAYS = 365; // jours à venir
const PAST = 365; // jours déjà passés (« Déjà sortis »)

// Accepte la clé telle qu'on la colle souvent dans le secret GitHub : avec des espaces ou des retours à la ligne,
// précédée de « TMDB_API_KEY= », entre guillemets.
const cleanKey = s => s.trim().replace(/^TMDB_API_KEY\s*=\s*/, '').replace(/^(?:Bearer\s+)?["']?|["']?$/g, '').trim();
function apiKey() {
  if (process.env.TMDB_API_KEY?.trim()) return cleanKey(process.env.TMDB_API_KEY);
  try {
    const m = readFileSync(join(ROOT, '.env'), 'utf8').match(/^TMDB_API_KEY=(.+)$/m);
    if (m) return cleanKey(m[1]);
  } catch { /* pas de .env */ }
  throw new Error('TMDB_API_KEY manquante (variable d’environnement ou fichier .env)');
}
const KEY = apiKey();
// TMDB donne deux identifiants : la « clé d'API » (32 caractères) et le « jeton d'accès en lecture » (long, commence
// par « eyJ »). Les deux marchent : la clé dans l'adresse, le jeton dans l'en-tête Authorization.
const TOKEN = KEY.startsWith('eyJ');

// ---------- Dates (en heure de Paris) ----------
const parisToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const addDays = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const TODAY = parisToday();
const FROM = addDays(TODAY, -PAST);
const TO = addDays(TODAY, DAYS);
// Recherches TMDB par tranches de trois mois : chacune a son plafond de pages, ainsi les mois les plus chargés ne
// prennent pas la place des autres. Le passé et l'avenir sont découpés à partir d'aujourd'hui.
const PERIODS = [];
for (let d = TODAY; d <= TO; d = addDays(d, 91)) PERIODS.push([d, d < addDays(TO, -91) ? addDays(d, 90) : TO]);
for (let d = addDays(TODAY, -1); d >= FROM; d = addDays(d, -91)) PERIODS.push([addDays(d, -90) > FROM ? addDays(d, -90) : FROM, d]);
const inRange = d => !!d && d >= FROM && d <= TO;

// ---------- Réseau ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJSON(url, tries = 4, headers = {}) {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { headers });
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    if (res.status === 401 && url.includes('themoviedb')) {
      throw new Error(`TMDB refuse la clé (401). Vérifie le secret TMDB_API_KEY : la « clé d'API » (32 caractères) ou le « jeton d'accès en lecture » de https://www.themoviedb.org/settings/api (${KEY.length} caractères reçus).`);
    }
    if (i >= tries || ![429, 500, 502, 503, 504].includes(res.status)) throw new Error(`${res.status} ${url.replace(KEY, '***')}`);
    await sleep(1000 * (i + 1) * (res.status === 429 ? 3 : 1));
  }
}
const tmdb = (path, params = {}) => {
  const q = new URLSearchParams({ ...(TOKEN ? {} : { api_key: KEY }), language: 'fr-FR', ...params });
  return getJSON(`https://api.themoviedb.org/3${path}?${q}`, 4, TOKEN ? { Authorization: `Bearer ${KEY}` } : {});
};
// TVmaze : 20 appels par 10 secondes au maximum.
let lastMaze = 0;
async function tvmaze(path) {
  const wait = lastMaze + 550 - Date.now();
  if (wait > 0) await sleep(wait);
  lastMaze = Date.now();
  return getJSON(`https://api.tvmaze.com${path}`);
}
// Exécute fn sur chaque élément, `n` à la fois.
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}
async function discoverAll(path, params, maxPages) {
  const first = await tmdb(path, { ...params, page: 1 });
  const pages = Math.min(first.total_pages, maxPages);
  const rest = await pool(Array.from({ length: pages - 1 }, (_, i) => i + 2), 4, p => tmdb(path, { ...params, page: p }));
  return [first, ...rest].flatMap(r => r.results);
}

// ---------- Genres : un seul jeu de genres en français pour films et séries ----------
const GENRE_SPLIT = {
  'Action & Adventure': ['Action', 'Aventure'],
  'Science-Fiction & Fantastique': ['Science-Fiction', 'Fantastique'],
  'War & Politics': ['Guerre'],
  'Kids': ['Jeunesse'],
  'Reality': ['Téléréalité'],
  'Soap': [], 'Talk': [], 'News': [], 'Téléfilm': [],
};
const MAZE_GENRES = {
  Action: 'Action', Adventure: 'Aventure', Anime: 'Animation', Children: 'Jeunesse', Comedy: 'Comédie',
  Crime: 'Crime', Drama: 'Drame', Espionage: 'Thriller', Family: 'Familial', Fantasy: 'Fantastique',
  History: 'Histoire', Horror: 'Horreur', Music: 'Musique', Mystery: 'Mystère', Romance: 'Romance',
  'Science-Fiction': 'Science-Fiction', Supernatural: 'Fantastique', Thriller: 'Thriller', War: 'Guerre', Western: 'Western',
};
const genresOf = list => [...new Set((list || []).flatMap(g => GENRE_SPLIT[g.name] ?? [g.name]))];

// Titre et résumé : le français, sinon l'anglais, sinon l'original. TMDB donne l'original quand il n'a pas
// de traduction française, ce qui fait des titres en thaï ou en hindi : on passe alors par l'anglais.
const LATIN = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u;
function texts(x, nameKey) {
  const tr = x.translations?.translations || [];
  const en = tr.find(t => t.iso_639_1 === 'en')?.data || {};
  let title = x[nameKey];
  if (!LATIN.test(title) && en[nameKey] && LATIN.test(en[nameKey])) title = en[nameKey];
  return { title, overview: x.overview || en.overview || '' };
}
const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

const clip = (s, n = 450) => {
  s = (s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s;
};

// ---------- Films ----------
async function movies() {
  // Tranche par tranche (PERIODS) : les sorties passées, plus connues, ne prennent pas la place des prochaines.
  const lists = await Promise.all(PERIODS.flatMap(([gte, lte]) => {
    const range = { region: 'FR', 'release_date.gte': gte, 'release_date.lte': lte, sort_by: 'popularity.desc' };
    return [
      discoverAll('/discover/movie', { ...range, with_release_type: '2|3' }, 15),
      discoverAll('/discover/movie', { ...range, with_release_type: '4' }, 8),
    ];
  }));
  const ids = [...new Set(lists.flat().map(m => m.id))];
  const details = await pool(ids, 8, id => tmdb(`/movie/${id}`, { append_to_response: 'release_dates,watch/providers,translations,videos', include_video_language: 'fr,en' }));
  const items = [];
  for (const m of details) {
    if (!m) continue;
    const fr = m.release_dates?.results.find(r => r.iso_3166_1 === 'FR')?.release_dates || [];
    const { title, overview } = texts(m, 'title');
    const base = {
      kind: 'film', title, original: m.original_title !== title ? m.original_title : undefined,
      genres: genresOf(m.genres), overview: clip(overview), poster: m.poster_path || undefined,
      popularity: Math.round(m.popularity * 10) / 10, url: `https://www.themoviedb.org/movie/${m.id}`,
      runtime: m.runtime || undefined, trailer: trailerOf(m),
      now: nowOn(m['watch/providers']?.results?.FR),
    };
    // Au cinéma : la sortie nationale (type 3). Les sorties limitées (type 2 : avant-premières, festivals) ne
    // comptent que s'il n'y a pas de sortie nationale ; sinon Astérix sortait 10 jours trop tôt.
    // Une sortie d'avant la période n'en est pas une.
    const dates = t => fr.filter(r => r.type === t).map(r => r.release_date.slice(0, 10)).sort();
    const theatrical = dates(3).length ? dates(3) : dates(2);
    // Les séances confidentielles (ni affiche ni notoriété) sont laissées de côté.
    const obscure = !m.poster_path || m.popularity < 0.5;
    if (theatrical.length && inRange(theatrical[0]) && !obscure) {
      items.push({ ...base, id: `m${m.id}-cinema`, date: theatrical[0], platform: 'cinema', label: 'Au cinéma' });
    }
    // En streaming : la note de la date dit souvent où (« Netflix ») ; sinon, les plateformes d'abonnement.
    const flat = (m['watch/providers']?.results?.FR?.flatrate || []).map(p => platformOf(p.provider_name)).find(Boolean);
    const seen = new Set();
    for (const r of fr.filter(r => r.type === 4)) {
      const date = r.release_date.slice(0, 10);
      const platform = platformOf(r.note) || flat;
      if (!inRange(date) || !platform || platform === 'tv' || seen.has(platform)) continue;
      seen.add(platform);
      items.push({ ...base, id: `m${m.id}-${platform}`, date, platform, label: 'Film' });
    }
  }
  return items;
}

// Bande-annonce YouTube : en français de préférence, officielle, bande-annonce plutôt que teaser.
function trailerOf(x) {
  const score = v => (v.type === 'Trailer' ? 4 : 0) + (v.iso_639_1 === 'fr' ? 2 : 0) + (v.official ? 1 : 0);
  const best = (x.videos?.results || []).filter(v => v.site === 'YouTube' && ['Trailer', 'Teaser'].includes(v.type))
    .sort((a, b) => score(b) - score(a))[0];
  return best?.key;
}
// Où voir le film maintenant en France, avec un abonnement (« Netflix Standard with Ads » devient « Netflix »).
function nowOn(fr) {
  const names = (fr?.flatrate || []).map(p => { const k = platformOf(p.provider_name); return k && k !== 'tv' ? PLATFORM[k].label : p.provider_name; });
  return names.length ? [...new Set(names)].slice(0, 5) : undefined;
}

// ---------- Séries ----------
// Réseaux TMDB suivis : Netflix, Prime Video, Disney+, Apple TV, Canal+, HBO, HBO Max, Paramount+, TF1, France 2, M6, ARTE.
const TMDB_NETWORKS = '213|1024|2739|2552|285|49|3186|4330|290|361|712|1628';
const SKIP_TV_GENRES = new Set([10763, 10767, 10766]); // Info, talk-show, feuilleton quotidien

function seasonLabel(n) { return n === 1 ? 'Nouvelle série' : `Saison ${n}`; }
function showPlatform(show) {
  for (const n of show.networks || []) { const p = platformOf(n.name); if (p) return { platform: p, network: n.name }; }
  return null;
}
// Sort-elle en France ? Les plateformes suivies diffusent aussi des séries réservées à d'autres pays
// (« Quiz from God » : Prime Video au Japon, pas en France). TMDB dit où une série se regarde, pays par pays :
//  - disponible en France sur une plateforme suivie : oui (sur celle-là) ;
//  - déjà sortie, disponible ailleurs mais pas en France : non ;
//  - pas encore sortie (TMDB la liste parfois déjà dans son pays d'origine) : oui seulement si elle a un titre
//    ou un résumé en français.
// Les chaînes françaises (TF1, France 2…) sont toujours gardées.
function franceOf(show, platform, date) {
  if (platform === 'tv') return { platform };
  const wp = show['watch/providers']?.results || {};
  const fr = ['flatrate', 'ads', 'free'].flatMap(k => wp.FR?.[k] || []).map(p => platformOf(p.provider_name)).filter(k => k && k !== 'tv');
  if (fr.length) return fr.includes(platform) ? { platform } : { platform: fr[0] };
  if (Object.keys(wp).length && date <= TODAY) return { platform, notFr: true };
  const french = (show.translations?.translations || []).some(t => t.iso_639_1 === 'fr' && (t.data?.name || t.data?.overview));
  return { platform, notFr: !french || undefined };
}
function seriesItem(show, season, date, platform0, network) {
  const { title, overview } = texts(show, 'name');
  const { platform, notFr } = franceOf(show, platform0, date);
  return {
    id: `t${show.id}-s${season}`, kind: 'serie', title,
    original: show.original_name !== title ? show.original_name : undefined,
    date, platform, network: platform === 'tv' ? network : undefined, season, label: seasonLabel(season),
    genres: genresOf(show.genres), overview: clip(overview), poster: show.poster_path || undefined,
    popularity: Math.round(show.popularity * 10) / 10, url: `https://www.themoviedb.org/tv/${show.id}`,
    trailer: season === 1 ? trailerOf(show) : undefined, notFr,
  };
}

async function series() {
  const found = (await Promise.all(PERIODS.map(([gte, lte]) => discoverAll('/discover/tv', {
    with_networks: TMDB_NETWORKS, 'air_date.gte': gte, 'air_date.lte': lte, sort_by: 'popularity.desc',
  }, 15)))).flat();
  const shows = new Map(); // id TMDB -> détails
  const details = await pool([...new Set(found.map(s => s.id))], 8, id => tmdb(`/tv/${id}`, { append_to_response: 'translations,videos,watch/providers', include_video_language: 'fr,en' }));
  const items = new Map();
  for (const show of details) {
    if (!show || show.genres.some(g => SKIP_TV_GENRES.has(g.id))) continue;
    shows.set(show.id, show);
    const where = showPlatform(show);
    if (!where) continue;
    for (const s of show.seasons || []) {
      if (s.season_number > 0 && inRange(s.air_date)) {
        const it = seriesItem(show, s.season_number, s.air_date, where.platform, where.network);
        items.set(it.id, it);
      }
    }
  }

  // TVmaze : premiers épisodes de saison sur les plateformes, jour par jour.
  const days = Array.from({ length: PAST + DAYS + 1 }, (_, i) => addDays(FROM, i));
  const premieres = [];
  for (const day of days) {
    const list = (await tvmaze(`/schedule/web?date=${day}`)) || [];
    for (const e of list) {
      const sh = e._embedded?.show;
      if (!sh || e.number !== 1 || !['Scripted', 'Animation', 'Documentary', 'Reality'].includes(sh.type)) continue;
      const platform = platformOf(sh.webChannel?.name || sh.network?.name);
      if (!platform || platform === 'tv') continue;
      premieres.push({ e, sh, platform, date: e.airdate || day });
    }
  }
  const unique = [...new Map(premieres.map(p => [`${p.sh.id}-${p.e.season}`, p])).values()];
  // Même série, même plateforme, à moins de trois semaines : c'est la même sortie (dates qui diffèrent d'un jour
  // entre les deux sources, ou titre que TMDB n'a pas su relier).
  const near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) < 864e5 * 21;
  const already = (pred, date) => [...items.values()].some(it => pred(it) && near(it.date, date));
  await pool(unique, 4, async ({ e, sh, platform, date }) => {
    if (already(it => it.platform === platform && (norm(it.title) === norm(sh.name) || norm(it.original) === norm(sh.name)), date)) return;
    // Retrouve la série dans TMDB pour le titre et le résumé en français.
    let id = null;
    for (const [src, val] of [['imdb_id', sh.externals?.imdb], ['tvdb_id', sh.externals?.thetvdb]]) {
      if (!val || id) continue;
      const f = await tmdb(`/find/${val}`, { external_source: src });
      id = f?.tv_results?.[0]?.id ?? null;
    }
    if (id) {
      // Une saison « 2026 » chez TVmaze n'a pas de sens pour TMDB : on la garde seulement si TMDB n'a rien.
      if (already(it => it.id.startsWith(`t${id}-s`), date)) return;
      const show = shows.get(id) || await tmdb(`/tv/${id}`, { append_to_response: 'translations,videos,watch/providers', include_video_language: 'fr,en' });
      if (show && !show.genres.some(g => SKIP_TV_GENRES.has(g.id))) {
        const season = e.season > 1900 ? (show.seasons?.filter(s => s.season_number > 0).length || 1) : e.season;
        const it = seriesItem(show, season, date, platform);
        if (!items.has(it.id)) items.set(it.id, it);
        return;
      }
    }
    const it = {
      id: `z${sh.id}-s${e.season}`, kind: 'serie', title: sh.name, date, platform,
      season: e.season, label: e.season > 1900 ? 'Nouvelle saison' : seasonLabel(e.season),
      genres: [...new Set(sh.genres.map(g => MAZE_GENRES[g]).filter(Boolean))], overview: clip(sh.summary),
      posterUrl: sh.image?.medium || undefined, popularity: 0, url: sh.url,
      notFr: true, // inconnue de TMDB : rien ne dit qu'elle sort en France
    };
    items.set(it.id, it);
  });
  const list = [...items.values()];
  await addEpisodes(list);
  return list;
}

// Dates des épisodes des saisons diffusées en plusieurs fois (un épisode par semaine, trois puis un par
// semaine…) : l'appli propose alors d'ajouter chaque épisode au calendrier, à sa date.
// eps[i] : date de l'épisode i + 1, ou null si elle n'est pas encore connue. Absent quand toute la saison sort
// le même jour. Seulement pour les saisons récentes ou à venir : les plus anciennes n'iront plus au calendrier.
const EPS_FROM = addDays(TODAY, -120);
async function addEpisodes(list) {
  const byShow = new Map(); // id TMDB -> saisons
  for (const it of list) {
    const m = /^t(\d+)-s\d+$/.exec(it.id);
    if (!m || it.date < EPS_FROM || it.season > 1900) continue;
    if (!byShow.has(m[1])) byShow.set(m[1], []);
    byShow.get(m[1]).push(it);
  }
  // Un appel par série : TMDB joint jusqu'à 20 saisons à la réponse.
  await pool([...byShow], 8, async ([id, its]) => {
    const r = await tmdb(`/tv/${id}`, { append_to_response: its.slice(0, 20).map(it => `season/${it.season}`).join(',') });
    for (const it of its) {
      const eps = (r?.[`season/${it.season}`]?.episodes || []).filter(e => e.episode_number > 0);
      const n = Math.max(0, ...eps.map(e => e.episode_number));
      if (n < 2 || n > 60) continue; // les feuilletons quotidiens resteraient illisibles au calendrier
      const dates = Array(n).fill(null);
      for (const e of eps) dates[e.episode_number - 1] = e.air_date || null;
      if (new Set(dates.filter(Boolean)).size > 1) it.eps = dates;
    }
  });
  console.log(`${list.filter(it => it.eps).length} saisons diffusées en plusieurs fois`);
}

// ---------- Catalogue du tirage au sort ----------
// Films et séries à regarder maintenant en France avec un abonnement à une plateforme suivie : les plus populaires
// de chacune, assez notés pour qu'on sache ce qu'ils valent. Les listes de TMDB suffisent, sans appel par titre.
const CATALOG_PAGES = 15; // 20 titres par page, par plateforme et par type
async function catalog() {
  const [mg, tg, mp, tp] = await Promise.all([
    tmdb('/genre/movie/list'), tmdb('/genre/tv/list'),
    tmdb('/watch/providers/movie', { watch_region: 'FR' }), tmdb('/watch/providers/tv', { watch_region: 'FR' }),
  ]);
  const genreName = new Map([...mg.genres, ...tg.genres].map(g => [g.id, g]));
  // Identifiants TMDB de chaque plateforme (« Netflix » et « Netflix Standard with Ads »…). Les chaînes vendues
  // par une autre plateforme (« MUBI Amazon Channel ») ne comptent pas.
  const providers = {};
  for (const p of [...mp.results, ...tp.results]) {
    const k = platformOf(p.provider_name);
    if (k && k !== 'tv' && !/channel/i.test(p.provider_name)) (providers[k] ||= new Set()).add(p.provider_id);
  }
  const items = new Map();
  for (const kind of ['movie', 'tv']) {
    for (const [plat, ids] of Object.entries(providers)) {
      const list = await discoverAll(`/discover/${kind}`, {
        watch_region: 'FR', with_watch_providers: [...ids].join('|'), with_watch_monetization_types: 'flatrate',
        sort_by: 'popularity.desc', 'vote_count.gte': kind === 'movie' ? 100 : 30,
      }, CATALOG_PAGES);
      for (const x of list) {
        const id = `c${kind === 'movie' ? 'm' : 't'}${x.id}`;
        const seen = items.get(id);
        if (seen) { if (!seen.platforms.includes(plat)) seen.platforms.push(plat); continue; }
        let title = kind === 'movie' ? x.title : x.name;
        const original = kind === 'movie' ? x.original_title : x.original_name;
        if (!LATIN.test(title)) title = LATIN.test(original) ? original : null;
        const year = +(kind === 'movie' ? x.release_date : x.first_air_date)?.slice(0, 4);
        if (!title || !year) continue;
        items.set(id, {
          id, kind: kind === 'movie' ? 'film' : 'serie', title, year,
          genres: genresOf(x.genre_ids.map(g => genreName.get(g)).filter(Boolean)),
          overview: clip(x.overview, 280), poster: x.poster_path || undefined,
          vote: Math.round(x.vote_average * 10) / 10, platforms: [plat],
          url: `https://www.themoviedb.org/${kind}/${x.id}`,
        });
      }
    }
  }
  return [...items.values()];
}

// ---------- Assemblage ----------
const t0 = Date.now();
const [films, shows, cat] = await Promise.all([movies(), series(), catalog()]);
writeFileSync(join(ROOT, 'data', 'catalog.json'), JSON.stringify({ generated: new Date().toISOString(), items: cat }));
console.log(`Catalogue du tirage : ${cat.length} titres (${cat.filter(i => i.kind === 'film').length} films)`);
const items = [...films, ...shows]
  .sort((a, b) => a.date.localeCompare(b.date) || b.popularity - a.popularity);
const out = { generated: new Date().toISOString(), from: FROM, to: TO, items };
writeFileSync(join(ROOT, 'data', 'releases.json'), JSON.stringify(out));
const count = k => items.filter(i => i.platform === k).length;
console.log(`${items.length} sorties du ${FROM} au ${TO} (${films.length} films, ${shows.length} séries) en ${Math.round((Date.now() - t0) / 1000)} s`);
console.log(`${items.filter(i => i.notFr).length} séries sans sortie en France connue`);
console.log(['cinema', 'netflix', 'prime', 'disney', 'canal', 'apple', 'hbo', 'paramount', 'tv'].map(k => `${k} ${count(k)}`).join(' · '));

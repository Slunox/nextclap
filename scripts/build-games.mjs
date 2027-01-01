// Prépare data/games.json : les jeux vidéo, de l'année passée à l'année qui vient, et data/games-overviews.json
// (leurs résumés, chargés seulement à l'ouverture d'une fiche).
//   node scripts/build-games.mjs
// Source : IGDB (gratuit pour un usage non commercial). Identifiants Twitch dans IGDB_CLIENT_ID et
// IGDB_CLIENT_SECRET : variables d'environnement, ou fichier .env (jamais versionné).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GAME_PLATFORMS } from '../js/platforms.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DAYS = 365;
// Popularité minimale : nombre de membres d'IGDB qui attendent le jeu. En dessous, des milliers de petits titres
// PC noieraient les autres. Un jeu qui passe le seuil apparaît à la mise à jour suivante.
const MIN_HYPES = 5;

const env = (() => { try { return readFileSync(join(ROOT, '.env'), 'utf8'); } catch { return ''; } })();
const key = name => process.env[name]?.trim() || env.match(new RegExp(`^${name}=(.+)$`, 'm'))?.[1].trim();
const ID = key('IGDB_CLIENT_ID'), SECRET = key('IGDB_CLIENT_SECRET');
if (!ID || !SECRET) throw new Error('IGDB_CLIENT_ID ou IGDB_CLIENT_SECRET manquant (variables d’environnement ou fichier .env)');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const auth = await fetch('https://id.twitch.tv/oauth2/token', {
  method: 'POST', body: new URLSearchParams({ client_id: ID, client_secret: SECRET, grant_type: 'client_credentials' }),
});
if (!auth.ok) throw new Error(`Twitch refuse les identifiants IGDB (${auth.status})`);
const { access_token: TOKEN } = await auth.json();
async function igdb(path, body) {
  for (let i = 0; ; i++) {
    const res = await fetch(`https://api.igdb.com/v4/${path}`, {
      method: 'POST', headers: { 'Client-ID': ID, Authorization: `Bearer ${TOKEN}`, Accept: 'application/json' }, body,
    });
    if (res.ok) return res.json();
    if (i >= 4 || ![429, 500, 502, 503, 504].includes(res.status)) throw new Error(`IGDB ${path} : ${res.status} ${(await res.text()).slice(0, 300)}`);
    await sleep(1500 * (i + 1));
  }
}

// ---------- Dates ----------
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const addDays = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const FROM = addDays(TODAY, -DAYS), TO = addDays(TODAY, DAYS);
const unix = d => Date.parse(d + 'T00:00:00Z') / 1000;
const iso = s => new Date(s * 1000).toISOString().slice(0, 10); // IGDB donne minuit UTC
const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
// Date floue : { period : « 1er trimestre 2027 », end : dernier jour de la période }. Calculée ici plutôt que lue
// dans date, dont la position dans la période n'est pas garantie.
function fuzzy(r) {
  const f = r.date_format?.format || '';
  const d = new Date(r.date * 1000);
  const y = r.y || d.getUTCFullYear();
  const end = m => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); // m : mois de 1 à 12
  const q = f.match(/Q([1-4])$/)?.[1];
  if (q) return { period: `${q}${q === '1' ? 'er' : 'e'} trimestre ${y}`, end: end(q * 3) };
  if (/MM/.test(f)) { const m = r.m || d.getUTCMonth() + 1; return { period: `${MONTHS[m - 1]} ${y}`, end: end(m) }; }
  return /^Y+$/.test(f) ? { period: `Courant ${y}`, end: end(12) } : null;
}

// ---------- Vocabulaire ----------
const GENRES = {
  'Role-playing (RPG)': 'RPG', Shooter: 'Tir', Adventure: 'Aventure', Indie: 'Indépendant', Strategy: 'Stratégie',
  Simulator: 'Simulation', Platform: 'Plateforme', Puzzle: 'Réflexion', Racing: 'Course', Sport: 'Sport', Fighting: 'Combat',
  "Hack and slash/Beat 'em up": 'Action', 'Turn-based strategy (TBS)': 'Tour par tour', Tactical: 'Tactique',
  'Real Time Strategy (RTS)': 'Stratégie temps réel', 'Card & Board Game': 'Cartes et plateau', Music: 'Musique',
  'Quiz/Trivia': 'Quiz', Pinball: 'Flipper', 'Point-and-click': 'Point & click',
};
// Types gardés, et ce qu'on en dit sur la carte (rien pour un jeu ordinaire).
const TYPES = {
  'Main Game': '', DLC: 'Extension', Expansion: 'Extension', 'Standalone Expansion': 'Extension autonome',
  Remake: 'Remake', Remaster: 'Remaster', 'Expanded Game': 'Édition enrichie', Port: 'Portage',
};
const PLAT = new Map(GAME_PLATFORMS.flatMap(p => p.igdb.map(id => [id, p.key])));
const ORDER = GAME_PLATFORMS.map(p => p.key);

// ---------- Sorties ----------
// Les dates floues sont cherchées un an plus loin : « 2028 » y est rangé au 31 décembre.
const rows = [];
for (let last = 0; ;) {
  const page = await igdb('release_dates', `fields date,y,m,date_format.format,release_region.region,status.name,platform,
    game.name,game.hypes,game.url,game.first_release_date,game.cover.image_id,game.summary,game.genres.name,
    game.videos.video_id,game.game_type.type,game.version_parent;
    where date >= ${unix(FROM)} & date <= ${unix(addDays(TO, DAYS))} & platform = (${[...PLAT.keys()].join(',')})
      & game.hypes >= ${MIN_HYPES} & id > ${last}; sort id asc; limit 500;`);
  rows.push(...page);
  if (page.length < 500) break;
  last = page[page.length - 1].id;
  await sleep(300); // 4 requêtes par seconde au plus
}

const games = new Map();
for (const r of rows) {
  const g = r.game;
  if (!g?.name || g.version_parent || !(g.game_type?.type in TYPES)) continue;
  // Seulement les dates qui valent ici. Ni les annulations, ni l'accès avancé des éditions chères (quelques jours avant).
  if (!/europe|world/i.test(r.release_region?.region || '')) continue;
  if (/cancel|offline|advanced access/i.test(r.status?.name || '')) continue;
  (games.get(g.id) || games.set(g.id, { ...g, rows: [] }).get(g.id)).rows.push(r);
}

const clip = (s, n = 600) => (s && s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s || '');
const overviews = {};
function base(g, id) {
  if (g.summary) overviews[id] = clip(g.summary);
  return {
    id, kind: 'jeu', title: g.name, platform: 'game',
    genres: [...new Set((g.genres || []).map(x => GENRES[x.name] || x.name))],
    posterUrl: g.cover?.image_id ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${g.cover.image_id}.jpg` : undefined,
    popularity: g.hypes, url: g.url, trailer: g.videos?.[0]?.video_id,
  };
}
const withPlats = keys => {
  const platforms = ORDER.filter(k => keys.has(k));
  return { platforms, network: platforms.map(k => GAME_PLATFORMS.find(p => p.key === k).label).join(', ') };
};

const items = [], soon = [];
for (const g of games.values()) {
  const early = r => /early access/i.test(r.status?.name || '');
  // Par plateforme et par étape (accès anticipé ou non), une seule date : l'Europe d'abord, puis la plus proche du début.
  const best = new Map();
  for (const r of g.rows.filter(r => /DD/.test(r.date_format?.format || ''))) {
    const k = PLAT.get(r.platform) + (early(r) ? '-ea' : '');
    const cur = best.get(k), eu = /europe/i.test(r.release_region.region);
    if (!cur || eu > cur.eu || (eu === cur.eu && r.date < cur.r.date)) best.set(k, { r, eu });
  }
  // Une sortie par date : les plateformes du même jour ensemble.
  const byDay = new Map();
  for (const [k, { r }] of best) {
    const day = iso(r.date) + (early(r) ? '-ea' : '');
    (byDay.get(day) || byDay.set(day, new Set()).get(day)).add(k.replace('-ea', ''));
  }
  const first = g.first_release_date ? iso(g.first_release_date) : null;
  for (const [day, keys] of byDay) {
    const date = day.slice(0, 10), ea = day.endsWith('-ea');
    if (date < FROM || date > TO) continue;
    const p = withPlats(keys);
    // Identifiant par première plateforme et non par date : un report ne perd pas la sortie mise au calendrier.
    const id = `g${g.id}-${p.platforms[0]}${ea ? '-ea' : ''}`;
    const wasEarly = !ea && p.platforms.some(k => best.has(k + '-ea'));
    const label = ea ? 'Accès anticipé' : wasEarly ? 'Version complète' : first && first < date ? 'Déjà sorti ailleurs' : TYPES[g.game_type.type];
    items.push({ ...base(g, id), date, label, ...p });
  }
  // Pas de date précise à venir : la plus proche des dates floues.
  if ([...byDay.keys()].some(d => d.slice(0, 10) >= TODAY)) continue;
  const open = g.rows.map(r => ({ r, f: /DD/.test(r.date_format?.format || '') ? null : fuzzy(r) })).filter(x => x.f && x.f.end >= TODAY);
  if (!open.length) continue;
  const end = open.map(x => x.f.end).sort()[0];
  // À fin égale, la période la plus courte (« Décembre 2027 » dit plus que « Courant 2027 »).
  const rank = f => (f.period.startsWith('Courant') ? 2 : /trimestre/.test(f.period) ? 1 : 0);
  const pick = open.filter(x => x.f.end === end).sort((a, b) => rank(a.f) - rank(b.f))[0];
  const keys = new Set(open.filter(x => x.f.period === pick.f.period).map(x => PLAT.get(x.r.platform)));
  const id = `g${g.id}-tbd`;
  soon.push({ ...base(g, id), date: end, period: pick.f.period, rank: rank(pick.f), label: first && first < TODAY ? 'Déjà sorti ailleurs' : TYPES[g.game_type.type], ...withPlats(keys) });
}
if (!items.length) throw new Error('IGDB n’a renvoyé aucun jeu : fichiers laissés tels quels');
items.sort((a, b) => a.date.localeCompare(b.date) || b.popularity - a.popularity);
soon.sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank || b.popularity - a.popularity);
for (const it of soon) delete it.rank;

mkdirSync(join(ROOT, 'data'), { recursive: true });
writeFileSync(join(ROOT, 'data', 'games.json'), JSON.stringify({ generated: new Date().toISOString(), from: FROM, to: TO, items, soon }));
writeFileSync(join(ROOT, 'data', 'games-overviews.json'), JSON.stringify(overviews));
console.log(`${items.length} sorties de jeux du ${FROM} au ${TO}, dont ${items.filter(i => i.date >= TODAY).length} à venir ; ${soon.length} à date floue`);

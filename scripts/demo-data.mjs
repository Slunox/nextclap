// Jeu de sorties factice pour éprouver le défilement : node scripts/serve.mjs --demo[=6000]
// Rien n'est écrit sur le disque, data/releases.json n'est pas touché : le serveur sert ces sorties-là à sa place.
//
// Les sorties sont recyclées depuis data/releases.json (vraies affiches, vrais genres, vrais résumés), redatées
// sur un an en arrière et un an en avant, et dupliquées autant qu'il faut pour atteindre le total demandé.
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DAYS = 365; // jours de part et d'autre d'aujourd'hui

const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (date, n) => { const d = new Date(date); d.setDate(d.getDate() + n); return d; };

// Tirage reproductible : la même démo d'une exécution à l'autre, pour comparer deux essais.
function rng(seed) { let s = seed >>> 0; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32; }

export async function demoData(total = 6000) {
  const src = JSON.parse(await readFile(join(ROOT, 'data', 'releases.json'), 'utf8'));
  // Les résumés sont dans un fichier à part, rangés par id : remis dans les sorties, dont l'id change ici.
  const texts = JSON.parse(await readFile(join(ROOT, 'data', 'overviews.json'), 'utf8'));
  const pool = (src.items || []).filter(it => it.poster).map(it => ({ ...it, overview: texts[it.id] || '' }));
  if (!pool.length) throw new Error('data/releases.json ne contient aucune sortie avec affiche : lance d’abord scripts/build-data.mjs');

  const rand = rng(42);
  const today = new Date();
  today.setHours(12, 0, 0, 0);

  // Combien de sorties par jour. Mercredi : le cinéma ; vendredi : les plateformes. Et environ une journée sur
  // quarante est démesurée, pour éprouver le découpage par morceaux (une même journée à cheval sur deux chargements).
  const days = [];
  let weight = 0;
  for (let k = -DAYS; k <= DAYS; k++) {
    const d = addDays(today, k);
    let w = 1 + (d.getDay() === 3 ? 3 : 0) + (d.getDay() === 5 ? 2 : 0);
    if (rand() < 0.025) w *= 8;
    days.push({ date: iso(d), w });
    weight += w;
  }

  const items = [];
  const seen = new Map(); // titre -> nombre de copies déjà sorties, pour ne pas afficher deux fois le même
  for (const day of days) {
    const n = Math.max(1, Math.round(total * day.w / weight));
    for (let k = 0; k < n; k++) {
      // eps : les dates d'épisodes de la vraie sortie n'auraient plus de rapport avec la date tirée ici.
      const { eps, ...base } = pool[Math.floor(rand() * pool.length)];
      const copy = (seen.get(base.title) || 0) + 1;
      seen.set(base.title, copy);
      items.push({ ...base, id: `demo-${items.length}`, date: day.date, title: copy > 1 ? `${base.title} (${copy})` : base.title });
    }
  }
  // Même ordre que le vrai fichier : par jour, les plus connus d'abord.
  items.sort((a, b) => a.date.localeCompare(b.date) || b.popularity - a.popularity);

  return { generated: new Date().toISOString(), from: days[0].date, to: days[days.length - 1].date, demo: true, items };
}

// Un calendrier déjà rempli, pour essayer « Mon calendrier » sans rien ajouter à la main. Même forme que les
// entrées de js/agenda.js (voir fromItem) : la clé est l'id de la sortie, la date est celle de sa sortie.
// Les sorties sont prises régulièrement dans le fil, donc des deux côtés d'aujourd'hui.
export function demoAgenda(items, n = 120) {
  const entries = {};
  const step = Math.max(1, Math.floor(items.length / n));
  for (let i = 0; i < items.length && Object.keys(entries).length < n; i += step) {
    const it = items[i];
    entries[it.id] = {
      id: it.id, date: it.date, title: it.title, kind: it.kind, platform: it.platform,
      ...(it.network ? { network: it.network } : {}),
      ...(it.poster ? { poster: it.poster } : {}),
      ...(it.season && it.season < 1900 ? { season: it.season } : {}),
    };
  }
  return entries;
}

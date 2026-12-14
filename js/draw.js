// Tirage au sort : un film ou une série à regarder maintenant, parmi le catalogue des plateformes suivies
// (data/catalog.json, préparé chaque nuit). « Déjà vu » le met de côté pour les tirages suivants.
import { PLATFORMS, PLATFORM } from './platforms.js';
import { esc, load, save, setSeg } from './util.js';

const $ = sel => document.querySelector(sel);
const K_FILTERS = 'sorties.draw';
const K_SEEN = 'sorties.seen';
const POSTER = 'https://image.tmdb.org/t/p/w342';
const DECADES = [[0, 'Avant 1980'], [1980, 'Années 80'], [1990, 'Années 90'], [2000, 'Années 2000'], [2010, 'Années 2010'], [2020, 'Depuis 2020']];
const decadeOf = y => (y < 1980 ? 0 : Math.min(2020, Math.floor(y / 10) * 10));
const DEFAULT = { type: 'all', decades: [], genres: [], platforms: [], good: false };

let ctx = null;
let catalog = null; // null : pas encore chargé ; [] : chargement impossible
let loading = null;
let filters = { ...DEFAULT, ...load(K_FILTERS, {}) };
let seen = new Set(load(K_SEEN, []));
let pick = null;
let recent = []; // derniers tirés : pas tout de suite à nouveau
let history = []; // titres tirés pendant cette visite, le plus récent d'abord

// ctx.add(item) : ouvre l'ajout au calendrier.
export function initDraw(c) {
  ctx = c;
  $('#draw').addEventListener('click', onClick);
  $('#drawGood').addEventListener('change', e => setFilters({ good: e.target.checked }));
}

// Appelé à chaque ouverture de l'onglet : le catalogue n'est chargé qu'à la première.
export function showDraw() {
  if (catalog) return render();
  $('#drawRes').innerHTML = '<p class="empty">Chargement du catalogue…</p>';
  loading ||= fetch('data/catalog.json')
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(d => { catalog = d.items; })
    .catch(() => { catalog = []; })
    .finally(() => { loading = null; render(); });
}

function pool() {
  return catalog.filter(it =>
    (filters.type === 'all' || it.kind === filters.type) &&
    (!filters.decades.length || filters.decades.includes(decadeOf(it.year))) &&
    (!filters.genres.length || it.genres.some(g => filters.genres.includes(g))) &&
    (!filters.platforms.length || it.platforms.some(p => filters.platforms.includes(p))) &&
    (!filters.good || it.vote >= 7));
}

function render(animate) {
  if (!catalog) return;
  setSeg($('#drawType'), [['all', 'Tout'], ['film', 'Films'], ['serie', 'Séries']], filters.type, 'dtype');
  $('#drawYears').innerHTML = DECADES
    .map(([v, l]) => `<button class="chip" data-decade="${v}" aria-pressed="${filters.decades.includes(v)}">${l}</button>`).join('');
  const genres = [...new Set(catalog.flatMap(it => it.genres))].sort((a, b) => a.localeCompare(b, 'fr'));
  $('#drawGenres').innerHTML = genres
    .map(g => `<button class="chip" data-dgenre="${esc(g)}" aria-pressed="${filters.genres.includes(g)}">${esc(g)}</button>`).join('');
  $('#drawPlats').innerHTML = PLATFORMS.filter(p => catalog.some(it => it.platforms.includes(p.key)))
    .map(p => `<button class="chip" data-dplat="${p.key}" aria-pressed="${filters.platforms.includes(p.key)}" style="--c:${p.color}"><i></i>${esc(p.label)}</button>`).join('');
  $('#drawGood').checked = filters.good;
  const all = pool();
  const left = all.filter(it => !seen.has(it.id)).length;
  const seenHere = all.length - left;
  $('#drawCount').innerHTML = `${left} titre${left > 1 ? 's' : ''} à tirer` +
    (seenHere ? ` · ${seenHere} déjà vu${seenHere > 1 ? 's' : ''}` : '') +
    (seen.size ? ` · <button class="link" data-dreset>Oublier les déjà vus</button>` : '');
  $('#drawBtn').disabled = !left;
  $('#draw .sdone').textContent = left > 1 ? `Tirer parmi ${left} titres` : left ? 'Voir le titre' : 'Aucun titre à tirer';
  $('#drawBtn span').textContent = pick ? 'Relancer' : 'Tirer au sort';
  for (const b of $('#draw').querySelectorAll('[data-dseen], [data-dcal]')) b.hidden = !pick;
  renderSummary();
  renderPick(animate);
  renderHistory();
}

// Téléphone : le bouton des filtres et ce qui est choisi, en une ligne.
function renderSummary() {
  const n = (filters.type !== 'all') + filters.decades.length + filters.genres.length + filters.platforms.length + filters.good;
  const list = (vals, label) => vals.length ? [vals.slice(0, 2).map(label).join(', ') + (vals.length > 2 ? ` +${vals.length - 2}` : '')] : [];
  const parts = [
    ...(filters.type !== 'all' ? [filters.type === 'film' ? 'Films' : 'Séries'] : []),
    ...list(filters.genres, g => g),
    ...list(filters.platforms, k => PLATFORM[k].label),
    ...list(filters.decades, d => DECADES.find(x => x[0] === d)[1]),
    ...(filters.good ? ['★ 7 et +'] : []),
  ];
  $('#drawSummary').innerHTML = `<button class="chip f" data-openfilters><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>Filtres${n ? ` · ${n}` : ''}</button>` +
    parts.map(p => `<button class="chip" data-openfilters>${esc(p)}</button>`).join('');
}

function renderHistory() {
  const list = history.filter(it => it.id !== pick?.id).slice(0, 8);
  $('#drawHist').innerHTML = list.length ? `<h2>Tirés tout à l’heure</h2><div class="hist">${list.map(it => `<button data-dback="${esc(it.id)}">
    ${it.poster ? `<img src="https://image.tmdb.org/t/p/w92${esc(it.poster)}" alt="" loading="lazy">` : `<span class="noimg">${it.kind === 'film' ? '🎬' : '📺'}</span>`}
    <span>${esc(it.title)}</span></button>`).join('')}</div>` : '';
}

// Avant le premier tirage : une carte vide de la même taille que le résultat, pour que les boutons ne bougent pas.
const ghost = text => `<article class="pick ghost"><span class="noimg">🎲</span><div class="txt"><span class="kicker">Ce soir, on regarde</span><h2>?</h2><p class="ov">${text}</p></div></article>`;

function renderPick(animate) {
  const res = $('#drawRes');
  if (!catalog.length) { res.innerHTML = '<p class="empty">Impossible de charger le catalogue. Vérifie ta connexion et réessaie.</p>'; return; }
  if (!pick) {
    res.innerHTML = pool().some(it => !seen.has(it.id))
      ? ghost('Choisis tes filtres, puis tire au sort.')
      : ghost('Plus rien à tirer avec ces filtres : élargis-les, ou oublie les déjà vus.');
    return;
  }
  const it = pick;
  const facts = [it.kind === 'film' ? 'Film' : 'Série', it.year].filter(Boolean).map(esc).join(' · ');
  res.innerHTML = `<article class="pick${animate ? ' roll' : ''}">
    ${it.poster ? `<img src="${POSTER + esc(it.poster)}" alt="">` : `<span class="noimg">${it.kind === 'film' ? '🎬' : '📺'}</span>`}
    <div class="txt">
      <span class="kicker">Ce soir, on regarde</span>
      <h2>${esc(it.title)}</h2>
      <div class="facts"><span>${facts}</span>${it.vote ? `<span class="star">★ ${String(it.vote).replace('.', ',')}</span>` : ''}</div>
      <span class="genres">${it.genres.map(esc).join(' · ')}</span>
      <p class="ov">${esc(it.overview || 'Pas de résumé.')}</p>
      <div class="plats">Inclus dans ${it.platforms.map(k => `<span class="badge" style="--c:${PLATFORM[k].color}">${esc(PLATFORM[k].label)}</span>`).join('')}
        · <a href="${esc(it.url)}" target="_blank" rel="noopener">Voir la fiche</a></div>
    </div>
  </article>`;
}

function draw() {
  const all = pool().filter(it => !seen.has(it.id));
  if (!all.length) { pick = null; return render(); }
  // Évite de retomber tout de suite sur les derniers tirés, s'il reste d'autres titres.
  const fresh = all.filter(it => !recent.includes(it.id) && it.id !== pick?.id);
  const from = fresh.length ? fresh : all;
  pick = from[Math.floor(Math.random() * from.length)];
  history = [pick, ...history.filter(x => x.id !== pick.id)].slice(0, 12);
  // Le dé tourne.
  const btn = $('#drawBtn');
  btn.classList.remove('roll');
  void btn.offsetWidth;
  btn.classList.add('roll');
  recent = [pick.id, ...recent].slice(0, Math.min(20, Math.floor(all.length / 2)));
  render(true); // compteurs à jour, et le nouveau titre arrive animé
}

function setFilters(patch) {
  filters = { ...filters, ...patch };
  save(K_FILTERS, filters);
  // Le titre tiré ne correspond plus aux filtres : on l'enlève.
  if (pick && !pool().includes(pick)) pick = null;
  render();
}
const toggle = (list, v) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];

function onClick(e) {
  const t = e.target.closest('button');
  if (!t) return;
  const d = t.dataset;
  if (d.dtype) setFilters({ type: d.dtype });
  else if (d.decade !== undefined) setFilters({ decades: toggle(filters.decades, +d.decade) });
  else if (d.dgenre) setFilters({ genres: toggle(filters.genres, d.dgenre) });
  else if (d.dplat) setFilters({ platforms: toggle(filters.platforms, d.dplat) });
  else if (t.id === 'drawBtn' || d.dagain !== undefined) draw();
  else if (d.dback) { pick = history.find(x => x.id === d.dback) || pick; render(true); }
  else if (d.dseen !== undefined) {
    seen.add(pick.id);
    save(K_SEEN, [...seen]);
    draw();
  } else if (d.dreset !== undefined) {
    if (!confirm(`Oublier les ${seen.size} titres marqués déjà vus ? Ils pourront de nouveau être tirés.`)) return;
    seen = new Set();
    save(K_SEEN, []);
    render();
  } else if (d.dcal !== undefined) {
    const it = pick;
    ctx.add({
      id: it.id, kind: it.kind, title: it.title, platform: it.platforms[0], poster: it.poster,
      label: it.kind === 'film' ? 'Film' : 'Série', genres: it.genres, overview: it.overview, url: it.url,
    });
  }
}

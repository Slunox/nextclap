// Tirage au sort : un film ou une série à regarder maintenant, parmi le catalogue des plateformes suivies
// (data/catalog.json, préparé chaque nuit). « Déjà vu » le met de côté pour les tirages suivants.
import { PLATFORMS, PLATFORM } from './platforms.js';
import { esc, load, save, setSeg } from './util.js';
import * as lists from './lists.js';
import { setMenu, setSummary } from './bar.js';

const $ = sel => document.querySelector(sel);
const K_FILTERS = 'sorties.draw';
const K_SEEN = 'sorties.seen';
const POSTER = 'https://image.tmdb.org/t/p/w342';
const DECADES = [[0, 'Avant 1980'], [1980, 'Années 80'], [1990, 'Années 90'], [2000, 'Années 2000'], [2010, 'Années 2010'], [2020, 'Depuis 2020']];
const decadeOf = y => (y < 1980 ? 0 : Math.min(2020, Math.floor(y / 10) * 10));
const DEFAULT = { lists: [], type: 'all', decades: [], genres: [], platforms: [], good: false };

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
}

// Le catalogue, une fois par visite ; il sert aussi à la recherche. Un échec est oublié : la fois suivante réessaie.
export const loadCatalog = () => (loading ||= fetch('data/catalog.json')
  .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then(d => d.items)
  .catch(e => { loading = null; throw e; }));

// Appelé à chaque ouverture de l'onglet : le catalogue n'est chargé qu'à la première.
export function showDraw() {
  if (catalog?.length) return render();
  $('#drawRes').innerHTML = '<p class="empty">Chargement du catalogue…</p>';
  loadCatalog().then(d => { catalog = d; }, () => { catalog = []; }).finally(() => render());
}

// Les listes choisies qui existent encore.
const chosen = () => filters.lists.map(lists.get).filter(Boolean);
// Où piocher : tout le catalogue, ou les titres des listes choisies, réunis sans doublon. Un titre du catalogue est
// pris là (résumé, plateformes du jour) ; les autres, tels qu'ils ont été copiés dans la liste.
function source() {
  const on = chosen();
  if (!on.length) return catalog;
  const byId = new Map(catalog.map(it => [it.id, it]));
  return [...new Map(on.flatMap(l => l.items).map(x => [x.id, byId.get(x.id) || x])).values()];
}
const inPool = it => pool().some(x => x.id === it.id);

// Les listes ont changé (titre ajouté ou retiré, liste supprimée…).
export function listsChanged() {
  if (filters.lists.some(id => !lists.get(id))) setFilters({ lists: filters.lists.filter(lists.get) });
  else { if (pick && catalog && !inPool(pick)) pick = null; render(); }
}
export const useList = id => setFilters({ lists: [id] });

// over : remplace un filtre le temps d'un calcul (les nombres par genre se comptent sans le filtre genres,
// sinon chaque pastille afficherait le total de sa propre sélection).
function pool(over) {
  const f = over ? { ...filters, ...over } : filters;
  return source().filter(it =>
    (f.type === 'all' || it.kind === f.type) &&
    (!f.decades.length || f.decades.includes(decadeOf(it.year))) &&
    (!f.genres.length || it.genres.some(g => f.genres.includes(g))) &&
    (!f.platforms.length || it.platforms.some(p => f.platforms.includes(p))) &&
    (!f.good || it.vote >= 7));
}

function render(animate) {
  if (!catalog) return;
  setSeg($('#drawType'), [['all', 'Tout'], ['film', 'Films'], ['serie', 'Séries']], filters.type, 'dtype');
  $('#drawYears').innerHTML = DECADES
    .map(([v, l]) => `<button class="chip" data-decade="${v}" aria-pressed="${filters.decades.includes(v)}">${l}</button>`).join('');
  $('#drawLists').innerHTML = lists.all().map(l => `<div class="lline"><button class="luse" data-duse="${esc(l.id)}" aria-pressed="${filters.lists.includes(l.id)}"><i aria-hidden="true">✓</i><span>${esc(l.name)}</span><small>${l.items.length} titre${l.items.length > 1 ? 's' : ''}</small></button><button class="ledit" data-dedit="${esc(l.id)}" title="Modifier" aria-label="Modifier la liste ${esc(l.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/></svg></button><button class="ledit del" data-ddel="${esc(l.id)}" title="Supprimer" aria-label="Supprimer la liste ${esc(l.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5"/></svg></button></div>`).join('');
  renderGenres();
  const from = source();
  $('#drawPlats').innerHTML = PLATFORMS.filter(p => filters.platforms.includes(p.key) || from.some(it => it.platforms.includes(p.key)))
    .map(p => `<button class="chip" data-dplat="${p.key}" aria-pressed="${filters.platforms.includes(p.key)}" style="--c:${p.color}"><i></i>${esc(p.label)}</button>`).join('');
  // Combien chaque groupe restreint, et par où l'annuler.
  for (const [id, key] of [['#drawListN', 'lists'], ['#drawYearN', 'decades'], ['#drawGenreN', 'genres'], ['#drawPlatN', 'platforms']]) {
    $(id).textContent = filters[key].length || '';
    $(`[data-dclear="${key}"]`).hidden = !filters[key].length;
  }
  $('#drawGood').setAttribute('aria-checked', String(filters.good));
  // Ce filtre écarte moins qu'on ne l'imagine : on dit combien il laisse.
  const good = pool({ good: true }).length;
  $('#drawGoodN').textContent = `7/10 et plus · ${good} titre${good > 1 ? 's' : ''}`;
  const all = pool();
  for (const c of $('#draw').querySelectorAll('.ffoot .count')) c.textContent = `${all.length} titre${all.length > 1 ? 's' : ''}`;
  $('#drawReset').disabled = JSON.stringify(filters) === JSON.stringify(DEFAULT);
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

// Genres : les plus fournis d'abord, avec leur nombre ; les autres sur demande. Vingt pastilles tenaient
// six rangées en plein milieu du panneau, par ordre alphabétique — Documentaire (26 titres) à la même
// place que Drame (1 087). Comptés sans le filtre genres, pour dire ce que chacun ajouterait.
const GENRES_SHOWN = 8;
let genresOpen = false;
function renderGenres() {
  const counts = new Map();
  for (const it of pool({ genres: [] })) for (const g of it.genres) counts.set(g, (counts.get(g) || 0) + 1);
  for (const g of filters.genres) if (!counts.has(g)) counts.set(g, 0);
  const all = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'));
  // Un genre choisi reste visible même s'il sort des premiers : sinon il disparaîtrait en se cochant.
  const list = genresOpen ? all : all.filter(([g], i) => i < GENRES_SHOWN || filters.genres.includes(g));
  $('#drawGenres').innerHTML = list.map(([g, n]) =>
    `<button class="chip" data-dgenre="${esc(g)}" aria-pressed="${filters.genres.includes(g)}">${esc(g)}<small>${n}</small></button>`).join('');
  const more = $('#drawMoreGenres');
  more.hidden = all.length <= GENRES_SHOWN;
  more.setAttribute('aria-expanded', String(genresOpen));
  more.textContent = genresOpen ? 'Moins de genres' : `Voir les ${all.length} genres`;
}

// Les menus disent ce qui est choisi ; sur téléphone, le bouton unique résume le tout.
function renderSummary() {
  const on = chosen().map(l => l.name);
  const type = filters.type === 'all' ? [] : [filters.type === 'film' ? 'Films' : 'Séries'];
  const years = filters.decades.map(d => DECADES.find(x => x[0] === d)[1]);
  const plats = filters.platforms.map(k => PLATFORM[k].label);
  setMenu('dlists', 'Mes listes', on);
  setMenu('dtype', 'Type', type);
  setMenu('dyears', 'Années', years);
  setMenu('dgenres', 'Genres', filters.genres);
  setMenu('dplats', 'Plateformes', plats);
  setSummary('draw', on.join(', ') || 'Tout le catalogue', [...type, ...years, ...filters.genres, ...plats, ...(filters.good ? ['Bien notés'] : [])], 'Listes et filtres');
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
  if (!catalog.length && !chosen().length) { res.innerHTML = '<p class="empty">Impossible de charger le catalogue. Vérifie ta connexion et réessaie.</p>'; return; }
  if (!pick) {
    res.innerHTML = pool().some(it => !seen.has(it.id))
      ? ghost('Choisis tes filtres, puis tire au sort.')
      : !source().length ? ghost('Cette liste est vide : ouvre « Mes listes » et touche le crayon pour y ajouter des titres.')
      : ghost('Plus rien à tirer avec ces filtres : élargis-les, ou oublie les déjà vus.');
    return;
  }
  const it = pick;
  const facts = [it.kind === 'film' ? 'Film' : 'Série', it.year].filter(Boolean).map(esc).join(' · ');
  res.innerHTML = `<article class="pick${animate ? ' roll' : ''}">
    ${it.poster ? `<span class="pbg" style="background-image: url('${POSTER + esc(it.poster)}')"></span>` : ''}
    ${it.poster ? `<img src="${POSTER + esc(it.poster)}" alt="">` : `<span class="noimg">${it.kind === 'film' ? '🎬' : '📺'}</span>`}
    <div class="txt">
      <span class="kicker">Ce soir, on regarde</span>
      <h2>${esc(it.title)}</h2>
      <div class="facts"><span>${facts}</span>${it.vote ? `<span class="star">★ ${String(it.vote).replace('.', ',')}</span>` : ''}<button class="chip" data-dlist>＋ Liste</button></div>
      <span class="genres">${it.genres.map(esc).join(' · ')}</span>
      <p class="ov">${esc(it.overview || 'Pas de résumé.')}</p>
      <div class="plats">${!it.platforms.length ? '' : catalog.includes(it) ? 'Inclus dans' : 'Sortie :'} ${it.platforms.map(k => `<span class="badge" style="--c:${PLATFORM[k].color}">${esc(PLATFORM[k].label)}</span>`).join('')}
        ${it.url ? `${it.platforms.length ? '· ' : ''}<a href="${esc(it.url)}" target="_blank" rel="noopener">Voir la fiche</a>` : ''}</div>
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
  if (pick && catalog && !inPool(pick)) pick = null;
  render();
}
const toggle = (list, v) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];

function onClick(e) {
  const t = e.target.closest('button');
  if (!t) return;
  const d = t.dataset;
  if (d.duse) setFilters({ lists: toggle(filters.lists, d.duse) });
  else if (d.dedit) lists.openEditor(d.dedit);
  else if (d.ddel) lists.removeList(d.ddel);
  else if (t.id === 'drawNewList') lists.openNew();
  else if (d.dlist !== undefined) lists.openPicker(pick);
  else if (d.dtype) setFilters({ type: d.dtype });
  else if (d.decade !== undefined) setFilters({ decades: toggle(filters.decades, +d.decade) });
  else if (d.dgenre) setFilters({ genres: toggle(filters.genres, d.dgenre) });
  else if (d.dplat) setFilters({ platforms: toggle(filters.platforms, d.dplat) });
  else if (d.dclear) setFilters({ [d.dclear]: [] });
  else if (t.id === 'drawGood') setFilters({ good: !filters.good });
  else if (t.id === 'drawMoreGenres') { genresOpen = !genresOpen; renderGenres(); }
  else if (t.id === 'drawReset') setFilters({ ...DEFAULT });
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
      id: it.id, kind: it.kind, title: it.title, platform: it.platforms[0] || 'other', poster: it.poster,
      label: it.kind === 'film' ? 'Film' : 'Série', genres: it.genres, overview: it.overview, url: it.url,
    });
  }
}

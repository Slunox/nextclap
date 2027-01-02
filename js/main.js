// Point d'entrée : chargement des sorties, filtres, affichage, calendrier de l'appli et Google Agenda.
import { FILTER_PLATFORMS, GAME_PLATFORMS, PLATFORM, kindIcon } from './platforms.js';
import { textHTML, withText } from './texts.js';
import { esc, today, addDays, daysBetween, dayTitle, load, save, fold, pool, setSeg, closeOutside } from './util.js';
import * as cal from './calendar.js';
import * as agenda from './agenda.js';
import { initCalendar, renderCalendar, openDialog, openSheet } from './calview.js';
import { initDraw, showDraw, loadCatalog, listsChanged, useList } from './draw.js';
import { initLists, openPicker } from './lists.js';
import { setMenu, setSummary, closeMenus } from './bar.js';
import { CONFIG } from './config.js';

const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
const K_FILTERS = 'sorties.filters';
const SHORT = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const short = iso => SHORT.format(new Date(iso + 'T12:00:00'));

const DEFAULT_FILTERS = { type: 'all', platforms: [], genres: [], q: '', onlyAdded: false };
// Les réglages d'anciennes versions (la période et « Quand », retirés) sont écartés : une clé en trop fausserait
// la comparaison avec les valeurs par défaut, et « Tout réinitialiser » resterait actif pour toujours.
// Object.entries(null) lève : ce code s'exécute au chargement du module, une erreur ici laisserait la page
// figée sur « Chargement des sorties… ». Un stockage abîmé ne doit pas pouvoir emporter l'appli entière.
function savedFilters(w) {
  const stored = load(WORLDS[w].filters, {});
  const saved = Object.fromEntries(Object.entries(stored && typeof stored === 'object' ? stored : {}).filter(([k]) => k in DEFAULT_FILTERS));
  return { ...DEFAULT_FILTERS, ...saved, q: '' };
}
// Deux univers dans la même liste : les films et séries, et les jeux. Chacun a son fichier (celui des jeux n'est
// chargé que si on y va, ou pour « Mon calendrier », commun aux deux) et ses filtres. Le type « tbd » des jeux
// montre ceux dont la date n'est pas encore précise (soon), rangés par période.
const WORLDS = {
  video: { file: 'data/releases.json', filters: K_FILTERS, platforms: FILTER_PLATFORMS, one: 'sortie', many: 'sorties',
    types: [['all', 'Tout'], ['film', 'Films'], ['serie', 'Séries']] },
  games: { file: 'data/games.json', filters: 'sorties.filters.games', platforms: GAME_PLATFORMS, one: 'jeu', many: 'jeux',
    types: [['all', 'Datés'], ['tbd', 'À préciser']] },
};
const K_WORLD = 'sorties.world';
let world = load(K_WORLD, 'video') === 'games' ? 'games' : 'video';
const sets = { video: null, games: null }; // les fichiers chargés
let filters = savedFilters(world);
let data = null; // celui de l'univers affiché
const isTbd = () => world === 'games' && filters.type === 'tbd';
// Une sortie, quel que soit son univers (les dates à préciser comprises).
const findItem = id => [sets.video?.items, sets.games?.items, sets.games?.soon, library].reduce((r, l) => r || l?.find(x => x.id === id), null);
// Les titres du Tirage, déjà visibles sur les plateformes : la recherche y regarde aussi. Ils n'ont pas de date de
// sortie. null : pas encore chargés (ils le sont à la première recherche, ou à l'ouverture du calendrier).
let library = null;
const loadLibrary = () => loadCatalog().then(l => {
  library ||= l.map(it => ({ ...it, platform: it.platforms[0], label: String(it.year || ''), library: true }));
});
// Recherche en cours : des résultats rangés en groupes remplacent le fil, à partir de deux lettres.
const searching = () => fold(filters.q.trim()).length > 1;
const datedItems = () => [...(sets.video?.items || []), ...(sets.games?.items || [])];
let view = 'list'; // 'list' (les sorties), 'cal' (mon calendrier) ou 'draw' (tirage au sort)
let open = null; // sortie dépliée

const POSTER = 'https://image.tmdb.org/t/p/w185';
const POSTER_L = 'https://image.tmdb.org/t/p/w342';
const WIDE = matchMedia('(min-width: 1000px)'); // ordinateur : des affiches, et non des lignes

// Un même film peut sortir au cinéma puis en streaming : deux sorties, « m123-cinema » et « m123-netflix ».
// Rangées ici par film (identifiant TMDB), pour dire sur chacune où et quand l'autre a lieu.
let twins = new Map();
const yearOf = iso => iso.slice(0, 4);
const shortY = iso => short(iso) + (yearOf(iso) === yearOf(today()) ? '' : ' ' + yearOf(iso));
function twinNote(it) {
  const m = /^m(\d+)-/.exec(it.id);
  if (!m) return '';
  const others = (twins.get(m[1]) || []).filter(x => x.id !== it.id);
  const t = today();
  if (it.platform === 'cinema') {
    // La prochaine sortie en streaming, sinon la plus récente déjà passée.
    const s = others.filter(x => x.date >= t)[0] || others.filter(x => x.date < t).pop();
    if (!s) return '';
    const where = PLATFORM[s.platform].label;
    return s.date >= t ? `Sur ${where} le ${shortY(s.date)}` : `Sur ${where} depuis le ${shortY(s.date)}`;
  }
  const c = others.find(x => x.platform === 'cinema');
  if (!c) return '';
  return c.date >= t ? `Au ciné le ${shortY(c.date)}` : `Sorti au ciné le ${shortY(c.date)}`;
}

// ---------- Données ----------
async function loadData() {
  try {
    // Même requête que le <link rel="preload"> de la page, pour en reprendre le téléchargement.
    const res = await fetch(WORLDS.video.file);
    if (!res.ok) throw new Error(res.status);
    sets.video = await res.json();
  } catch {
    // Les jeux, eux, sont peut-être lisibles : on ne s'arrête que si ce sont les films qu'on voulait voir.
  } finally {
    agenda.init(sets.video?.items || []);
  }
  twins = new Map();
  for (const it of sets.video?.items || []) {
    const m = /^m(\d+)-/.exec(it.id);
    if (m) (twins.get(m[1]) || twins.set(m[1], []).get(m[1])).push(it);
  }
  renderCalendar();
  await showWorld();
}

// Le fichier des jeux, une fois par visite ; un échec est oublié, la fois suivante réessaie.
let gamesLoading = null;
function loadGames() {
  return (gamesLoading ||= fetch(WORLDS.games.file)
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(d => { sets.games = d; if (view === 'cal') renderCalendar(); })
    .catch(e => { gamesLoading = null; throw e; }));
}

// Affiche l'univers choisi, en chargeant ses données au besoin.
async function showWorld() {
  const w = world;
  data = sets[w];
  renderFilters();
  if (!data && w === 'games') {
    stream.innerHTML = '<p class="empty">Chargement des jeux…</p>';
    await loadGames().catch(() => {});
    if (world !== w) return; // on est reparti entre-temps
    data = sets[w];
    renderFilters();
  }
  if (data) { render(); return; }
  $('#today').hidden = true;
  stream.innerHTML = `<p class="empty">Impossible de charger les ${WORLDS[w].many}. Vérifie ta connexion et réessaie.</p>`;
}
function setWorld(w) {
  if (w === world) return;
  world = w;
  save(K_WORLD, w);
  filters = savedFilters(w);
  for (const q of $$('.q')) q.value = '';
  clearTimeout(searchTimer);
  open = null;
  genresOpen = false;
  genreKey = '';
  showWorld();
}

// Test : « France » coché, on cache les séries dont rien ne dit qu'elles sortent en France (notFr, voir build-data).
const K_FRONLY = 'sorties.frOnly';
let frOnly = load(K_FRONLY, false);
const shownItems = () => (isTbd() ? data?.soon : data?.items || [])?.filter(it => !frOnly || !it.notFr) || [];
// Le calendrier, commun à tout : un titre du Tirage qui est aussi dans les sorties n'y est pas répété.
function calendarItems() {
  const dated = datedItems().filter(it => !frOnly || !it.notFr);
  const known = new Set(dated.map(it => it.url));
  return [...dated, ...(library || []).filter(it => !known.has(it.url) || agenda.has(it.id))];
}

// Un seul fil, du plus ancien au plus récent (l'ordre du fichier) : ni période ni « Quand » à choisir.
// La liste s'ouvre sur aujourd'hui, descend vers l'avenir au défilement et remonte vers le passé sur demande.
function visibleItems(over, from = shownItems()) {
  const f = over ? { ...filters, ...over } : filters;
  const q = fold(f.q.trim());
  return from.filter(it =>
    (world === 'games' || f.type === 'all' || it.kind === f.type) &&
    (!f.platforms.length || (it.platforms || [it.platform]).some(p => f.platforms.includes(p))) &&
    (!f.genres.length || it.genres.some(g => f.genres.includes(g))) &&
    (!f.onlyAdded || agenda.has(it.id)) &&
    (!q || fold(it.title).includes(q) || fold(it.original).includes(q))
  );
}

// Coupe le fil à aujourd'hui : [déjà sorties, à venir].
// Ce que trouve la recherche, sans sortir de la catégorie affichée : [titre du groupe, sorties]. Les titres qui
// commencent par les mots cherchés passent devant.
function searchGroups(over) {
  const q = fold(filters.q.trim());
  const starts = it => +fold(it.title).startsWith(q);
  const find = list => visibleItems(over, list || []);
  const rank = list => list.sort((a, b) => starts(b) - starts(a)); // tri stable : l'ordre d'avant départage
  const [past, soon] = splitToday(find((data?.items || []).filter(it => !frOnly || !it.notFr)));
  const known = new Set([...past, ...soon].map(it => it.url));
  const out = [['À venir', rank(soon)]];
  if (world === 'games') out.push(['À préciser', rank(find(data?.soon))]);
  out.push([world === 'games' ? 'Déjà sortis' : 'Déjà sorties', rank(past.reverse())]);
  // Un titre du Tirage déjà trouvé dans les sorties n'est pas répété.
  if (world === 'video') out.push(['À voir sur les plateformes', rank(find(library).filter(it => !known.has(it.url)))]);
  return out.filter(([, l]) => l.length);
}

function splitToday(list) {
  const i = list.findIndex(it => it.date >= today());
  return i < 0 ? [list, []] : [list.slice(0, i), list.slice(i)];
}

// ---------- Filtres ----------
const ICON_TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>';
const ICON_CHEV = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const GENRES_SHOWN = 8;
let genresOpen = false;
let genreKey = '';
let shownGenres = new Set();
// Sorties ajoutées : une par sortie (les épisodes d'une même saison comptent pour une).
const addedCount = () => new Set(agenda.all().filter(e => (e.kind === 'jeu') === (world === 'games')).map(e => e.of || e.id)).size;

function renderFilters() {
  const W = WORLDS[world];
  document.body.dataset.world = world;
  for (const el of $$('[data-seg=world]')) setSeg(el, [['video', 'Films et séries'], ['games', 'Jeux']], world, 'world');
  for (const el of $$('[data-seg=type]')) setSeg(el, W.types, filters.type, 'type');
  $('.f-type .flabel').textContent = world === 'games' ? 'Date de sortie' : 'Type';
  // Plateformes : créées une fois, puis seulement mises à jour (les couleurs passent en douceur).
  for (const el of $$('[data-chips=platforms]')) {
    if (el.dataset.for !== world) el.innerHTML = W.platforms
      .map(p => `<button class="chip" data-platform="${p.key}" style="--c:${p.color}"><i></i>${esc(p.label)}</button>`).join('');
    el.dataset.for = world;
    for (const b of el.children) b.setAttribute('aria-pressed', String(filters.platforms.includes(b.dataset.platform)));
  }
  setCount($('#platN'), filters.platforms.length || '');
  $('[data-clear=platforms]').hidden = !filters.platforms.length;
  if (data) renderGenres();
  $('#onlyAdded').setAttribute('aria-checked', String(filters.onlyAdded));
  const n = addedCount();
  $('#addedCount').textContent = n ? `${n} sortie${n > 1 ? 's' : ''} ajoutée${n > 1 ? 's' : ''}` : 'Rien d’ajouté pour l’instant';
  $('#reset').disabled = JSON.stringify({ ...filters, q: '' }) === JSON.stringify(DEFAULT_FILTERS);
  // Les menus disent ce qui est choisi ; sur téléphone, le bouton unique résume le tout.
  const type = filters.type === 'all' ? [] : [W.types.find(([k]) => k === filters.type)?.[1]].filter(Boolean);
  if (frOnly && world === 'video') type.push('France');
  const plats = filters.platforms.map(k => PLATFORM[k]?.label || k);
  setMenu('type', world === 'games' ? 'Date' : 'Type', type);
  setMenu('plats', 'Plateformes', plats);
  setMenu('genres', 'Genres', filters.genres);
  setSummary('list', world === 'games' ? 'Jeux' : 'Films et séries', [...type, ...plats, ...filters.genres, ...(filters.onlyAdded ? ['Mon agenda'] : [])]);
}

// Genres : les plus fréquents parmi les sorties des autres filtres, avec leur nombre ; les autres sur demande.
// Comptés sur les sorties à venir seulement : c'est ce que la liste montre en s'ouvrant.
function renderGenres() {
  const counts = new Map();
  const counted = searching() ? searchGroups({ genres: [] }).flatMap(([, l]) => l) : splitToday(visibleItems({ genres: [] }))[1];
  for (const it of counted) for (const g of it.genres) counts.set(g, (counts.get(g) || 0) + 1);
  for (const g of filters.genres) if (!counts.has(g)) counts.set(g, 0);
  const all = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'));
  const list = genresOpen ? all : all.filter(([g], i) => i < GENRES_SHOWN || filters.genres.includes(g));
  const key = list.map(([g, n]) => g + n).join('|');
  const chip = ([g, n]) => `${filters.genres.includes(g) ? ICON_TICK : ''}${esc(g)}<small>${n}</small>`;
  if (key === genreKey) {
    // Même liste : seules les pastilles qui changent sont redessinées.
    [...$('#genres').children].forEach((b, i) => {
      const on = filters.genres.includes(list[i][0]);
      if (b.getAttribute('aria-pressed') !== String(on)) { b.setAttribute('aria-pressed', String(on)); b.innerHTML = chip(list[i]); }
    });
  } else {
    genreKey = key;
    $('#genres').innerHTML = list.map(([g, n], i) => `<button class="chip${shownGenres.has(g) ? '' : ' new'}" data-genre="${esc(g)}" aria-pressed="${filters.genres.includes(g)}" style="animation-delay:${Math.min(i, 12) * 15}ms">${chip([g, n])}</button>`).join('');
    shownGenres = new Set(list.map(([g]) => g));
  }
  setCount($('#genreN'), filters.genres.length || '');
  $('[data-clear=genres]').hidden = !filters.genres.length;
  const more = $('#moreGenres');
  more.hidden = all.length <= GENRES_SHOWN;
  more.setAttribute('aria-expanded', String(genresOpen));
  more.innerHTML = `${genresOpen ? 'Moins de genres' : `Voir les ${all.length} genres`}${ICON_CHEV}`;
}

function setFilters(patch) {
  filters = { ...filters, ...patch };
  save(WORLDS[world].filters, { ...filters, q: '' });
  renderFilters();
  render();
}
const toggle = (list, v) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];

// ---------- Liste ----------
function card(it, i = 0) {
  const p = PLATFORM[it.platform];
  const img = it.poster ? POSTER + it.poster : it.posterUrl;
  const entries = agenda.forItem(it.id);
  const entry = entries[0];
  const state = entry ? 'added' : '';
  // Mise au calendrier à une autre date que sa sortie, ou épisode par épisode : on le rappelle.
  const elsewhere = entry?.ep ? `${entries.length > 1 ? `${entries.length} dates` : agenda.epRange(entry.ep)} dans ton calendrier`
    : entry && entry.date !== it.date ? `Dans ton calendrier le ${short(entry.date)}` : '';
  const game = it.kind === 'jeu';
  // Les résultats de recherche ne sont pas rangés par jour : la date est sur la carte.
  const when = !searching() || it.library ? '' : it.period || shortY(it.date);
  const meta = [when, game ? it.label : it.network, it.genres.slice(0, 2).join(', '), runtime(it), elsewhere].filter(Boolean).map(esc).join(' · ');
  const isOpen = open === it.id && !WIDE.matches; // ordinateur : la fiche est une fenêtre (openFiche)
  const twin = twinNote(it);
  // Où le voir maintenant, sans répéter la plateforme de la sortie elle-même.
  const now = (it.now || []).filter(n => n !== p.label);
  return `<article class="card${isOpen ? ' open' : ''}" data-id="${esc(it.id)}" style="--d:${Math.min(i, 14)}">
    <button class="main" data-toggle aria-expanded="${isOpen}">
      ${img ? `<img src="${esc(img)}"${it.poster ? ` srcset="${esc(img)} 185w, ${POSTER_L + esc(it.poster)} 342w" sizes="(min-width: 1000px) 150px, 61px"` : ''} alt="" loading="lazy">` : `<span class="noimg">${kindIcon(it.kind)}</span>`}
      <span class="txt">
        <span class="tags">${game ? it.platforms.map(k => `<span class="badge" style="--c:${PLATFORM[k].color}">${esc(PLATFORM[k].label)}</span>`).join('')
          : `${(it.library ? it.platforms : [it.platform]).map(k => `<span class="badge" style="--c:${PLATFORM[k].color}">${esc(PLATFORM[k].label)}</span>`).join('')}<span class="when">${esc(it.label)}</span>`}</span>
        <strong>${esc(it.title)}</strong>
        <span class="meta">${game || !it.label ? '' : `<span class="lab">${esc(it.label)}${meta || twin ? ' · ' : ''}</span>`}${twin ? `<b class="twin">${esc(twin)}</b>${meta ? ' · ' : ''}` : ''}${meta}</span>
      </span>
    </button>
    ${it.period ? '' : `<button class="add ${state}" data-add title="${state === 'added' ? 'Retirer du calendrier' : 'Ajouter au calendrier'}" aria-label="${state === 'added' ? 'Retirer du calendrier' : 'Ajouter au calendrier'}">
      ${state === 'added' ? ICON_CHECK : ICON_ADD}
    </button>`}
    ${isOpen ? `<div class="more">
      ${it.original ? `<p class="orig">${esc(it.original)}</p>` : ''}
      ${textHTML(it)}
      ${now.length ? `<p class="now">Disponible sur ${now.map(esc).join(', ')}</p>` : ''}
      <p class="links">${it.trailer ? `<a href="https://www.youtube.com/watch?v=${encodeURIComponent(it.trailer)}" target="_blank" rel="noopener">▶ Bande-annonce</a> · ` : ''}<a href="${esc(it.url)}" target="_blank" rel="noopener">Voir la fiche</a></p>
      ${it.period ? '' : `<p class="links"><button class="link" data-adddate>${entry?.ep ? 'Voir les épisodes dans mon calendrier' : entry ? 'Changer la date dans mon calendrier' : agenda.episodeGroups(it).length ? 'Choisir les épisodes à ajouter' : 'Ajouter au calendrier à une autre date'}</button></p>`}
      ${game ? '' : '<p class="links"><button class="link" data-tolist>Ajouter à une liste pour le Tirage</button></p>'}
    </div>` : ''}
  </article>`;
}
// ---------- Fiche en fenêtre (ordinateur) ----------
// Ouverte au clic sur une affiche ; les flèches, à l'écran ou au clavier, passent à la sortie voisine dans la liste.
let fiche = null; // identifiant de la sortie montrée
const cardIds = () => [...document.querySelectorAll('#stream .card')].map(c => c.dataset.id);
function openFiche(id) {
  fiche = id;
  renderFiche();
  if (!$('#fiche').open) $('#fiche').showModal();
}
function renderFiche() {
  const it = fiche && findItem(fiche);
  if (!it) return;
  const game = it.kind === 'jeu';
  const entries = agenda.forItem(it.id), entry = entries[0];
  const img = it.poster ? POSTER_L + it.poster : it.posterUrl;
  const plats = it.library || game ? it.platforms : [it.platform];
  const now = (it.now || []).filter(n => n !== PLATFORM[it.platform]?.label);
  const twin = twinNote(it);
  const when = it.library ? '' : it.period || shortY(it.date);
  const meta = [it.label, when, game ? '' : it.network, it.genres.slice(0, 4).join(', '), runtime(it)].filter(Boolean).map(esc).join(' · ');
  const inCal = entry?.ep ? `${entries.length} date${entries.length > 1 ? 's' : ''} dans ton calendrier` : entry ? `Dans ton calendrier le ${short(entry.date)}` : '';
  const groups = agenda.episodeGroups(it).length;
  const ids = cardIds(), i = ids.indexOf(it.id);
  const first = i < 0 || (i === 0 && !earlier.length), last = i < 0 || (i === ids.length - 1 && !pending.length);
  $('#fiche').innerHTML = `<div class="fbody" data-id="${esc(it.id)}">
    ${img ? `<span class="pbg" style="background-image: url('${esc(img)}')"></span><img src="${esc(img)}" alt="">` : `<span class="noimg">${kindIcon(it.kind)}</span>`}
    <div class="ftxt">
      <span class="tags">${plats.map(k => `<span class="badge" style="--c:${PLATFORM[k].color}">${esc(PLATFORM[k].label)}</span>`).join('')}</span>
      <h2 id="ficheTitle">${esc(it.title)}</h2>
      ${it.original ? `<p class="orig">${esc(it.original)}</p>` : ''}
      <p class="fmeta">${meta}</p>
      ${twin || now.length ? `<p class="fmeta"><b>${[esc(twin || ''), now.length ? `Disponible sur ${now.map(esc).join(', ')}` : ''].filter(Boolean).join(' · ')}</b></p>` : ''}
      <div class="fover" tabindex="-1">${textHTML(it)}</div>
      ${inCal ? `<p class="fcal">✓ ${esc(inCal)}</p>` : ''}
      <div class="facts">
        ${it.period ? '' : `<button class="btn${entry ? '' : ' primary'}" data-add>${entry ? 'Retirer du calendrier' : 'Ajouter au calendrier'}</button>`}
        ${it.period || (groups && !entry) ? '' : `<button class="btn" data-adddate>${entry?.ep ? 'Voir les épisodes' : entry ? 'Changer la date' : 'À une autre date'}</button>`}
        ${game ? '' : '<button class="btn" data-tolist>+ Liste</button>'}
        ${it.trailer ? `<a class="btn" href="https://www.youtube.com/watch?v=${encodeURIComponent(it.trailer)}" target="_blank" rel="noopener">▶ Bande-annonce</a>` : ''}
        ${it.url ? `<a class="btn" href="${esc(it.url)}" target="_blank" rel="noopener">Voir sur ${game ? 'IGDB' : 'TMDB'}</a>` : ''}
      </div>
    </div>
    <div class="fnav">
      <button data-fgo="-1" aria-label="Sortie précédente"${first ? ' disabled' : ''}>‹</button>
      <button data-fgo="1" aria-label="Sortie suivante"${last ? ' disabled' : ''}>›</button>
      <button data-fclose aria-label="Fermer">×</button>
    </div>
  </div>`;
  $('#fiche').setAttribute('aria-labelledby', 'ficheTitle');
}
function stepFiche(dir) {
  let ids = cardIds(), i = ids.indexOf(fiche);
  if (i < 0) return;
  // Au bout de ce qui est dessiné : on charge la suite (ou le passé) avant d'avancer.
  if (!ids[i + dir]) { if (dir > 0 && pending.length) more(); else if (dir < 0 && earlier.length) showEarlier(); ids = cardIds(); i = ids.indexOf(fiche); }
  const id = ids[i + dir];
  if (!id) return;
  fiche = id;
  renderFiche();
  // Le bouton cliqué vient d'être redessiné : on lui rend le focus, et la liste suit derrière.
  const b = $(`#fiche [data-fgo="${dir}"]`);
  (b.disabled ? $('#fiche [data-fclose]') : b).focus();
  cardEl(id)?.scrollIntoView({ block: 'nearest' });
}
const cardEl = id => document.querySelector(`#stream .card[data-id="${CSS.escape(id)}"]`);
closeOutside($('#fiche'));
$('#fiche').addEventListener('keydown', e => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); stepFiche(e.key === 'ArrowLeft' ? -1 : 1); }
});
$('#fiche').addEventListener('close', () => { const id = fiche; fiche = null; cardEl(id)?.querySelector('.main').focus({ preventScroll: true }); });
// Fenêtre agrandie ou rétrécie au-delà du seuil : on repart fiche fermée, chaque présentation a la sienne.
WIDE.addEventListener('change', () => { if ($('#fiche').open) $('#fiche').close(); const id = open; open = null; if (id) refreshCard(id); });

const runtime = it => it.runtime ? `${Math.floor(it.runtime / 60)} h ${String(it.runtime % 60).padStart(2, '0')}` : '';

const ICON_ADD = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4M12 12.5v5M9.5 15h5"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4M9 15l2 2 4-4"/></svg>';

// La liste s'affiche par morceaux : PAGE sorties d'abord, les suivantes quand on approche du bas.
// Sur « 1 an », dessiner les 2 000 cartes d'un coup faisait ramer un téléphone.
const PAGE = 40;
let pending = []; // à venir, pas encore affichées (vers le bas)
let earlier = []; // déjà sorties, pas encore affichées (vers le haut)
let shown = 0;
let shownPast = 0;
let gap = 0; // hauteur réservée au-dessus pour le passé pas encore dessiné
let keepDelta = null; // position à rétablir, relative à aujourd'hui, au retour d'un autre onglet
let listDay = ''; // jour du dernier rendu : passé minuit, « Aujourd'hui » n'est plus au même endroit
let listDirty = false; // un redessin a été demandé pendant que le fil était masqué
let dayCount = new Map();
const scroller = $('#list');  // le cadre qui défile
const stream = $('#stream');  // son contenu, réécrit à chaque rendu ; le pied de page vit à côté, donc survit
// Les deux sens se chargent avant d'arriver au bord : on dessine à 1200 px d'avance, de quoi tenir un geste rapide.
const seen = { root: scroller, rootMargin: '1200px 0px' };
const moreObserver = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) more(); }, seen);
const earlierObserver = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) showEarlier(); }, seen);

// keep : redessine sans revenir aux PAGE premières (synchro Google, ajout…), pour ne pas faire sauter la page.
function render(keep = false) {
  if (!data) return;
  // Hors de la vue Sorties, le cadre est masqué : offsetHeight vaut zéro partout. Redessiner là donnerait
  // des hauteurs de journée nulles et une réserve vide, qu'on retrouverait en revenant. On note qu'il faudra
  // redessiner et on le fait au retour, quand les mesures ont de nouveau un sens.
  if (view !== 'list') { listDirty = true; return; }
  listDirty = false;
  if (searching()) { renderSearch(keep); return; }
  const items = visibleItems();
  if (isTbd()) { renderTbd(items, keep); renderFoot(items.length, 'à dater'); return; }
  grid = null; // on sort peut-être d'une recherche, dont la grille n'est pas celle du fil
  const [past, soon] = splitToday(items);
  const want = keep ? Math.max(PAGE, shown) : PAGE;
  const wantPast = keep ? shownPast : 0;
  // Position gardée sous forme d'écart à aujourd'hui, stable d'un rendu à l'autre même si la réserve change.
  const delta = keep ? keepDelta ?? scroller.scrollTop - ($('#now')?.offsetTop ?? 0) : 0;
  keepDelta = null;
  listDay = today();
  moreObserver.disconnect();
  earlierObserver.disconnect();
  shown = shownPast = gap = 0;
  // Nouvelle liste (filtre changé) : les cartes arrivent les unes après les autres.
  // scroller = le cadre qui défile (#list) ; stream = ce qu'on réécrit, le pied de page vivant à côté.
  const list = stream;
  scroller.classList.toggle('anim', !keep);
  clearTimeout(render.timer);
  if (!keep) render.timer = setTimeout(() => scroller.classList.remove('anim'), 1200);
  if (!items.length) {
    pending = earlier = [];
    list.innerHTML = `<p class="empty">${filters.onlyAdded ? 'Rien d’ajouté à l’agenda.' : 'Rien ne correspond à ces filtres.'}</p>`;
  } else {
    dayCount = new Map();
    for (const it of items) dayCount.set(it.date, (dayCount.get(it.date) || 0) + 1);
    pending = soon;
    earlier = past;
    // Plus rien à venir avec ces filtres : on ouvre sur les dernières déjà sorties plutôt que sur une liste vide.
    if (!pending.length) { pending = earlier.slice(-PAGE); earlier = earlier.slice(0, -PAGE); }
    list.innerHTML = '<div class="earlier"></div><div id="now"></div><div class="sentinel"></div>';
    more(want);
    if (wantPast) showEarlier(wantPast);
    // Un filtre serré (une seule plateforme) peut ne laisser que quelques sorties à venir. Il n'y a alors pas
    // de quoi amener aujourd'hui en haut de l'écran, et c'est la réserve qui resterait visible, en blanc. On
    // remonte donc déjà un peu le passé : le fil remplit l'écran et s'ouvre sur du contenu des deux côtés.
    for (let i = 0; i < 20 && earlier.length && !pending.length && list.scrollHeight < list.clientHeight * 1.5; i++) showEarlier();
    // La réserve, estimée sur la hauteur réelle de ce qui vient d'être dessiné. Elle n'a pas besoin d'être
    // juste au pixel : chaque chargement lui reprend exactement ce qu'il occupe, c'est ça qui évite le saut.
    let px = 0;
    for (const s of list.querySelectorAll('section')) px += s.offsetHeight + 24; // et l'écart entre deux journées
    gap = shown + shownPast ? Math.round(earlier.length * px / (shown + shownPast)) : 0;
    sizeSections(); // le premier morceau a été dessiné avant toute mesure possible
    renderEarlier();
    // Le fil s'ouvre sur ce repère, en haut de l'écran : il dit qu'il y a du passé au-dessus, sinon personne
    // ne pense à remonter. Seulement s'il y a bien les deux côtés (sans rien à venir, on ouvre déjà sur le passé).
    if (soon.length && (earlier.length || shownPast)) $('#now').innerHTML = '<p class="pastcue"><span aria-hidden="true">↑</span> Déjà sorties : remonte pour les voir</p>';
  }
  nowObserver.disconnect();
  const now = $('#now');
  if (now) nowObserver.observe(now); else $('#today').hidden = true;
  // Le fil s'ouvre sur aujourd'hui, c'est-à-dire au ras du repère #now. Mesuré sur l'élément lui-même
  // plutôt que sur la réserve : s'il n'y a pas un écran de contenu en dessous, le navigateur rabote la
  // position, et viser la réserve laisserait du vide en haut.
  scroller.scrollTop = (now?.offsetTop ?? 0) + delta;
  renderFoot(soon.length, 'à venir');
}

// Jeux sans date précise : rangés par période (mois, trimestre, année), sans passé ni aujourd'hui. Quelques
// centaines au plus : dessinés d'un coup, le navigateur saute ceux qui sont hors écran (content-visibility).
function renderTbd(items, keep) {
  const groups = new Map();
  for (const it of items) (groups.get(it.period) || groups.set(it.period, []).get(it.period)).push(it);
  renderGroups([...groups], keep, 'Ces jeux n’ont pas encore de date précise. Ils passeront dans « Datés » dès qu’elle sera annoncée.');
}

// Résultats de la recherche. Au-delà de SEARCH_MAX par groupe, mieux vaut préciser que faire défiler.
const SEARCH_MAX = 60;
function renderSearch(keep) {
  if (world === 'video' && !library) loadLibrary().then(() => { if (searching() && world === 'video') { renderFilters(); render(true); } }, () => {});
  const groups = searchGroups();
  const n = groups.reduce((s, [, l]) => s + l.length, 0);
  const cut = groups.some(([, l]) => l.length > SEARCH_MAX);
  renderGroups(groups.map(([p, l]) => [p, l.slice(0, SEARCH_MAX), l.length]), keep,
    cut ? `Beaucoup de résultats : ${SEARCH_MAX} au plus par groupe. Précise ta recherche pour voir les autres.` : '');
  const text = `${n} résultat${n > 1 ? 's' : ''}`;
  for (const c of $$('#filters .ffoot .count')) setCount(c, text);
  $('#filters .sdone').textContent = n > 1 ? `Voir les ${text}` : n ? 'Voir le résultat' : 'Aucun résultat';
}

// Des groupes titrés, les uns sous les autres : [titre, sorties, nombre total si tout n'est pas montré].
// Ni passé à remonter, ni bouton « Aujourd'hui ».
function renderGroups(groups, keep, note) {
  const top = keep ? keepDelta ?? scroller.scrollTop : 0;
  keepDelta = null;
  listDay = today();
  moreObserver.disconnect();
  earlierObserver.disconnect();
  nowObserver.disconnect();
  $('#today').hidden = true;
  pending = earlier = [];
  shown = shownPast = gap = 0;
  grid = null;
  scroller.classList.toggle('anim', !keep);
  clearTimeout(render.timer);
  if (!keep) render.timer = setTimeout(() => scroller.classList.remove('anim'), 1200);
  dayCount = new Map(groups.map(([p, l]) => [p, l.length]));
  let k = 0;
  stream.innerHTML = !groups.length ? `<p class="empty">${searching() ? 'Aucun titre trouvé. Vérifie l’orthographe ou les filtres.' : 'Rien ne correspond à ces filtres.'}</p>`
    : (note ? `<p class="tbdnote">${note}</p>` : '')
      + groups.map(([p, l, total = l.length]) => `<section class="flat" data-day="${esc(p)}"><h2 class="dtitle">${esc(p)} <small>${total}</small></h2><div class="cards">${l.map(it => card(it, k++)).join('')}</div></section>`).join('');
  sizeSections();
  scroller.scrollTop = top;
}

// Ce qui entoure la liste : le nombre de résultats et l'âge des données.
function renderFoot(n, what) {
  const W = WORLDS[world];
  for (const c of $$('#filters .ffoot .count')) setCount(c, `${n} ${n > 1 ? W.many : W.one} ${what}`);
  // Le bouton du panneau (téléphone) dit combien de sorties il va montrer.
  $('#filters .sdone').textContent = n > 1 ? `Voir les ${n} ${W.many} ${what}` : `Voir les ${W.many}`;
  const when = new Date(data.generated).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  $('#updated').textContent = `Mis à jour le ${when}`;
  // La mise à jour de la nuit a échoué plusieurs fois : on le dit plutôt que de montrer une liste périmée sans prévenir.
  const stale = Date.now() - new Date(data.generated) > 2 * 864e5;
  $('#stale').hidden = !stale;
  if (stale) $('#stale').textContent = `Données du ${when}, pas à jour : de nouvelles sorties peuvent manquer.`;
}

function more(n = PAGE) {
  const list = stream; // et non #list : le mot de fin doit rester dans le fil, avant le pied de page
  const sentinel = list.querySelector('.sentinel');
  if (!sentinel) return;
  const chunk = pending.slice(0, n);
  pending = pending.slice(n);
  shown += chunk.length;
  // Sorties regroupées par jour ; une journée commencée dans le morceau précédent continue dans sa section.
  const groups = [];
  for (const it of chunk) {
    const g = groups[groups.length - 1];
    if (g && g.date === it.date) g.items.push(it); else groups.push({ date: it.date, items: [it] });
  }
  const last = sentinel.previousElementSibling;
  let k = 0;
  const cards = list => list.map(it => card(it, k++)).join('');
  if (groups.length && last?.dataset.day === groups[0].date) last.querySelector('.cards').insertAdjacentHTML('beforeend', cards(groups.shift().items));
  sentinel.insertAdjacentHTML('beforebegin', section(groups, cards));
  // Observé à nouveau : si le bas est encore proche (grand écran), l'observateur rappelle tout de suite more().
  moreObserver.unobserve(sentinel);
  if (pending.length) moreObserver.observe(sentinel);
  else {
    sentinel.remove();
    // Le défilement s'arrête : on dit pourquoi, sinon on croirait que le chargement a lâché.
    if (shown >= PAGE) list.insertAdjacentHTML('beforeend', `<p class="endlist">${esc(endNote(false))}</p>`);
  }
}

// Remonte le temps d'un morceau, pendant qu'on défile vers le haut. Le contenu s'insère sous la réserve,
// qui rend du même coup la place qu'il prend : la hauteur totale du fil ne bouge pas, donc rien ne se décale,
// y compris dans Safari qui ne sait pas rattraper ça tout seul.
function showEarlier(n = PAGE) {
  const anchor = $('#list .earlier');
  if (!anchor || !earlier.length) return;
  const was = scroller.scrollHeight;
  // Repère sous tout le passé et jamais modifié ici : ce qui lui arrive est exactement ce que l'œil verrait.
  const mark = $('#now');
  const markTop = mark?.getBoundingClientRect().top;
  const chunk = earlier.slice(-n);
  earlier = earlier.slice(0, -n);
  shownPast += chunk.length;
  const groups = [];
  for (const it of chunk) {
    const g = groups[groups.length - 1];
    if (g && g.date === it.date) g.items.push(it); else groups.push({ date: it.date, items: [it] });
  }
  let k = 0;
  const cards = list => list.map(it => card(it, k++)).join('');
  // La journée la plus récente du morceau continue peut-être la première journée déjà affichée.
  const first = anchor.nextElementSibling;
  const tail = groups.length && first?.dataset.day === groups[groups.length - 1].date ? groups.pop() : null;
  // Le HTML est produit de haut en bas pour que la cascade (--d) parte du plus ancien, dans le sens de lecture.
  const above = section(groups, cards, ' class="in"');
  const merged = tail ? cards(tail.items) : '';
  anchor.insertAdjacentHTML('afterend', above);
  if (tail) {
    const box = first.querySelector('.cards');
    const had = box.children.length;
    box.insertAdjacentHTML('afterbegin', merged);
    for (let i = 0; i < box.children.length - had; i++) box.children[i].classList.add('in');
  }
  gap = Math.max(0, gap - (scroller.scrollHeight - was));
  renderEarlier();
  // La réserve absorbe presque tout, mais pas les arrondis, les marges fusionnées, ni le cas où elle est
  // épuisée. On corrige ici du décalage réellement observé sur le repère — en général zéro ou un pixel ou
  // deux, donc rien qui vienne contrarier le geste en cours. Tout ceci dans la même tâche que l'insertion :
  // rien n'est affiché entre les deux, l'œil ne voit aucun mouvement.
  if (mark) scroller.scrollTop += mark.getBoundingClientRect().top - markTop;
  // Les cartes demandées montent en cascade, comme à l'ouverture d'un filtre, puis la classe est retirée
  // pour que le prochain morceau reparte de zéro.
  clearTimeout(showEarlier.timer);
  showEarlier.timer = setTimeout(() => { for (const el of $$('#list .in')) el.classList.remove('in'); }, 1200);
}

// Titre de journée : une ligne au-dessus des cartes, ou (ordinateur) la date en grand à gauche des affiches.
function dayHead(date) {
  const d = new Date(date + 'T12:00:00'), t = today(), n = dayCount.get(date);
  const day = date === t ? 'Aujourd’hui' : date === addDays(t, 1) ? 'Demain' : d.toLocaleDateString('fr-FR', { weekday: 'long' });
  const month = d.toLocaleDateString('fr-FR', { month: 'long', ...(date.slice(0, 4) !== t.slice(0, 4) ? { year: 'numeric' } : {}) });
  return `<h2 class="dtitle${date === t ? ' now' : ''}"><span class="dline">${esc(dayTitle(date))} <small>${n}</small></span>
    <span class="dbig"><span>${esc(day)}</span><b>${d.getDate()}</b><span>${esc(month)}</span><small>${n} sortie${n > 1 ? 's' : ''}</small></span></h2>`;
}

const section = (groups, cards, cls = '') => groups.map(g => {
  // Pas de --h vide : contain-intrinsic-size deviendrait invalide et la journée s'effondrerait à zéro.
  const h = dayHeight(dayCount.get(g.date));
  return `<section${cls} data-day="${g.date}"${h ? ` style="--h:${h}"` : ''}>${dayHead(g.date)}<div class="cards">${cards(g.items)}</div></section>`;
}).join('');

// Annonce (ou ré-annonce) la hauteur de chaque journée : au premier morceau rien n'était encore dessiné,
// donc rien n'était mesurable ; et un changement de largeur change le nombre de colonnes.
function sizeSections() {
  grid ||= measureGrid();
  if (!grid) return; // rien de mesurable (fil masqué, ou pas encore dessiné) : surtout pas une mesure par journée
  for (const s of scroller.querySelectorAll('section')) {
    const h = dayHeight(dayCount.get(s.dataset.day));
    if (h) s.style.setProperty('--h', h);
  }
}

// Hauteur d'une journée de n sorties, annoncée au navigateur pour qu'il puisse sauter son dessin tant
// qu'elle est hors écran. Déduite de la grille réelle : les cartes ont toutes la même hauteur, donc le
// compte est juste. Tant que rien n'est dessiné (tout premier morceau), on laisse la valeur de repli.
let grid = null;
function dayHeight(n) {
  grid ||= measureGrid();
  if (!grid) return '';
  const rows = Math.max(1, Math.ceil(n / grid.cols));
  return `${grid.head + rows * grid.card + (rows - 1) * grid.gap}px`;
}

// Tout est déduit d'une journée réellement dessinée, y compris ce qui entoure les cartes (titre, marges, et
// ce que le confinement fait de leur fusion) : une soustraction plutôt qu'une hypothèse sur la mise en page.
function measureGrid() {
  const s = scroller.querySelector('section');
  const card = s?.querySelector('.card');
  const box = s?.querySelector('.cards');
  // offsetHeight nul : rien n'est dessiné, ou le cadre est masqué. On ne retient surtout pas ces mesures.
  if (!card || !box || !card.offsetHeight) return null;
  const cs = getComputedStyle(box);
  const cols = cs.gridTemplateColumns.split(' ').length;
  const gap = parseFloat(cs.rowGap) || 12;
  // La sonde est peut-être une journée dont le dessin est sauté. La rendre ne suffit pas : tant qu'un gabarit
  // est disponible, offsetHeight renvoie ce gabarit — c'est-à-dire la valeur qu'on cherche justement à
  // établir. On le retire donc aussi, sans quoi la mesure se contenterait de se confirmer elle-même.
  const keep = [s.style.contentVisibility, s.style.containIntrinsicSize];
  s.style.contentVisibility = 'visible';
  s.style.containIntrinsicSize = 'none';
  // La taille annoncée est celle du contenu : le navigateur y ajoute lui-même marges intérieures et bordures.
  const ss = getComputedStyle(s);
  const total = s.offsetHeight - ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'].reduce((n, k) => n + parseFloat(ss[k]), 0);
  [s.style.contentVisibility, s.style.containIntrinsicSize] = keep;
  const rows = Math.max(1, Math.ceil(s.querySelectorAll('.card').length / cols));
  return { card: card.offsetHeight, cols, gap, head: total - (rows * card.offsetHeight + (rows - 1) * gap) };
}

// Tête de fil : la réserve d'espace du passé, ou le mot de fin quand on a tout remonté.
function renderEarlier() {
  const el = $('#list .earlier');
  if (!el) return;
  const n = earlier.length;
  el.style.height = n ? `${gap}px` : '';
  // Le repère n'est visible que si le geste a devancé le chargement ; sinon le contenu est déjà là.
  el.innerHTML = n ? '<span class="hint"></span>' : shownPast ? `<p class="endlist">${esc(endNote(true))}</p>` : '';
  if (n) markDate();
  earlierObserver.disconnect();
  // On guette le bas de la réserve, pas la réserve entière : celle-ci fait des dizaines de milliers de
  // pixels, et s'y trouver la rendrait « visible » en permanence — le fil se chargerait alors d'un bout
  // à l'autre, morceau par morceau.
  const edge = el.querySelector('.hint');
  if (edge) earlierObserver.observe(edge);
}

// La réserve est à l'échelle : être à 40 % de sa hauteur, c'est être à 40 % des sorties qu'elle représente,
// déjà en mémoire et triées. On y lit donc la date survolée sans rien charger ni calculer.
const MONTH = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
function markDate() {
  // Appelée à chaque image pendant le défilement : on sort tout de suite tant que la réserve est hors écran,
  // c'est-à-dire presque toujours.
  if (!gap || !earlier.length || scroller.scrollTop > gap) return;
  const el = $('#list .earlier .hint');
  if (!el) return;
  const f = Math.min(1, Math.max(0, (scroller.scrollTop + scroller.clientHeight / 2) / gap));
  const d = earlier[Math.min(earlier.length - 1, Math.floor(f * earlier.length))].date;
  const s = MONTH.format(new Date(d + 'T12:00:00'));
  el.innerHTML = `<small>Tu survoles</small>${esc(s.charAt(0).toUpperCase() + s.slice(1))}`;
}
let ticking = false;
scroller.addEventListener('scroll', () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { ticking = false; markDate(); });
}, { passive: true });

// La liste défile seule dans son cadre : la molette au-dessus des filtres, de l'en-tête ou des marges ne
// faisait rien. On la renvoie donc à la liste, sauf si ce qui est sous le curseur défile lui-même dans ce
// sens (le panneau de filtres quand il déborde), ou pour un geste horizontal, un zoom (Ctrl) ou une fenêtre ouverte.
const scrollsY = el => {
  const o = getComputedStyle(el).overflowY;
  return (o === 'auto' || o === 'scroll') && el.scrollHeight > el.clientHeight + 1;
};
document.addEventListener('wheel', e => {
  if (view !== 'list' || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || scroller.contains(e.target)) return;
  if (document.querySelector('dialog[open]')) return;
  for (let el = e.target; el instanceof Element && el !== document.documentElement; el = el.parentElement) if (scrollsY(el)) return;
  e.preventDefault();
  const dy = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? scroller.clientHeight : 1);
  // Un pavé tactile envoie déjà de petits pas fluides : appliqués tels quels. Un cran de molette glisse.
  if (Math.abs(dy) < 50) scroller.scrollTop += dy; else glide(dy);
}, { passive: false });

// Glissé court, comme le défilement natif. scrollBy({ behavior: 'smooth' }) mettait environ 300 ms à
// s'arrêter et repartait de zéro à chaque cran : bien plus lent que sur la liste elle-même. Ici les crans
// s'ajoutent au reste du trajet, et le trajet est appliqué par écarts plutôt qu'en position absolue : le
// recalage fait pendant le chargement du passé (showEarlier) n'est ainsi pas écrasé.
const GLIDE_MS = 100;
let glideLeft = 0, glideDone = 0, glideStart = 0, glideRaf = 0;
function glide(dy) {
  glideLeft = glideLeft - glideDone + dy; // ce qui restait du trajet en cours, plus le nouveau cran
  glideDone = 0;
  glideStart = performance.now();
  if (glideRaf) return;
  const step = now => {
    const p = Math.min(1, (now - glideStart) / GLIDE_MS);
    // Départ rapide, arrivée douce. En pixels entiers : des fractions seraient arrondies une à une par le
    // navigateur, et le trajet arriverait court.
    const want = Math.round(glideLeft * (1 - (1 - p) ** 3));
    scroller.scrollTop += want - glideDone;
    glideDone = want;
    if (p < 1) glideRaf = requestAnimationFrame(step);
    else { glideRaf = 0; glideLeft = glideDone = 0; }
  };
  glideRaf = requestAnimationFrame(step);
}

// Retour à aujourd'hui : proposé dès que la charnière passé/aujourd'hui a quitté l'écran. La flèche montre le geste à faire,
// pas où se trouve la cible : la charnière au-dessus (on est dans le futur) veut dire qu'il faut remonter.
const nowObserver = new IntersectionObserver(([e]) => {
  const b = $('#today');
  b.hidden = e.isIntersecting;
  b.classList.toggle('down', e.boundingClientRect.top > 0); // cible en dessous : on est dans le passé
}, { root: scroller, rootMargin: '4px 0px' }); // le repère n'a pas de hauteur : un arrondi au sous-pixel le ferait passer pour hors écran

// Jusqu'où va ce qu'on connaît, d'après les bornes du fichier (absentes d'une vieille copie gardée hors ligne).
function endNote(past) {
  const edge = past ? data.from : data.to;
  if (!edge) return 'C’est tout ce qu’on connaît pour l’instant.';
  const d = new Date(edge + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  return past ? `C’est tout : on ne garde rien avant le ${d}.` : `C’est tout : les sorties sont connues jusqu’au ${d}.`;
}

function refreshCard(id) {
  const el = document.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
  const it = el && findItem(id);
  if (it) el.outerHTML = card(it, +el.style.getPropertyValue('--d') || 0);
  renderFilters(); // nombre de sorties ajoutées
  if (fiche === id) renderFiche();
}

// ---------- Agenda ----------
function toast(msg, isError) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = isError ? 'show err' : 'show';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.className = ''; }, 3500);
}

// ---------- Calendrier de l'appli (et Google Agenda) ----------
// Google Agenda suit le calendrier de l'appli dès qu'il a été connecté. Sans connexion, le calendrier reste sur
// l'appareil ; à la connexion, ce qui n'est que sur l'appareil y est envoyé.
const useGoogle = () => cal.apiMode() && (cal.isConnected() || cal.hasConsented());

// id : celui d'une sortie, ou d'un de ses épisodes (« t123-s1-e4 » : on redessine la carte « t123-s1 »).
function refreshAll(id) {
  if (filters.onlyAdded) { render(true); renderFiche(); } else refreshCard(id.replace(/-e\d+$/, ''));
  if (view === 'cal') renderCalendar();
}

// Google Agenda suit le calendrier de l'appli en arrière-plan : chaque changement (ajout, déplacement, retrait)
// est fait tout de suite ici, puis envoyé à Google (flush). Ce qui n'a pas pu partir (appli fermée, réseau
// coupé) part à la synchro suivante : agenda.js garde ce qui reste à faire.
function changed(id) {
  refreshAll(id);
  flush();
}

// x : une sortie de la liste, ou une sortie saisie à la main ({ id, title, kind, platform, manual: true }).
function addEntry(x, date) {
  if (agenda.get(x.id)) return moveEntry(x.id, date);
  const item = x.manual ? null : x;
  agenda.put(item ? agenda.fromItem(item, date) : { id: x.id, date, title: x.title, kind: x.kind, platform: x.platform });
  if (useGoogle()) toast('Ajouté à ton calendrier');
  else if (!cal.apiMode()) {
    // Appli sans identifiant Google : Google Agenda s'ouvre avec l'événement prérempli.
    window.open(cal.templateUrl(agenda.get(x.id), item), '_blank', 'noopener');
    toast('Ajouté à ton calendrier');
  } else toast('Ajouté à ton calendrier. Connecte Google Agenda pour l’y mettre aussi.');
  changed(x.id);
}

// Épisodes d'une saison, chacun à sa date : list = [{ g : groupe d'épisodes (agenda.episodeGroups), date }].
// Ceux déjà au calendrier sont laissés tels quels.
function addEpisodes(item, list) {
  const todo = list.map(({ g, date }) => agenda.fromEpisodes(item, g, date)).filter(e => !agenda.get(e.id));
  if (!todo.length) return;
  for (const entry of todo) agenda.put(entry);
  // Appli sans identifiant Google : un seul Google Agenda prérempli (les fenêtres suivantes seraient bloquées).
  if (!cal.apiMode()) window.open(cal.templateUrl(todo[0], item), '_blank', 'noopener');
  toast(`${todo.length > 1 ? `${todo.length} dates ajoutées` : 'Ajouté'} à ton calendrier`);
  changed(item.id);
}

// Décale de la même façon tous les épisodes de la saison of (entrée de départ : id, à mettre au date).
function moveSeason(id, date) {
  const e = agenda.get(id);
  if (!e?.of) return moveEntry(id, date);
  const delta = daysBetween(e.date, date);
  if (!delta) return;
  for (const x of agenda.forItem(e.of)) agenda.moveLater(x.id, addDays(x.date, delta));
  toast(`Saison décalée de ${Math.abs(delta)} jour${Math.abs(delta) > 1 ? 's' : ''} ${delta > 0 ? 'plus tard' : 'plus tôt'}`);
  changed(e.of);
}

function moveEntry(id, date) {
  const e = agenda.get(id);
  if (!e || e.date === date) return;
  agenda.moveLater(id, date);
  toast(`Déplacé au ${short(date)}`);
  changed(id);
}

// Retire une entrée du calendrier ; season : avec tous les autres épisodes de sa saison.
function removeEntry(id, { season = false } = {}) {
  const e = agenda.get(id);
  if (!e) return;
  return removeEntries(season && e.of ? agenda.forItem(e.of) : [e], season && e.of ? e.of : id);
}

// Retire des entrées (une sortie, ou des épisodes) ; key : la sortie à redessiner.
function removeEntries(list, key) {
  if (!list.length) return;
  const google = list.some(e => e.eventId) && useGoogle();
  const e = list[0];
  const what = list.length > 1 ? `les ${list.length} dates de « ${e.title} »` : `« ${e.title}${e.ep ? ' ' + agenda.code(e) : ''} »`;
  if (!confirm(`Retirer ${what} de ton calendrier${google ? ' et de Google Agenda' : ''} ?`)) return;
  for (const x of list) {
    if (google) agenda.removeLater(x.id); else agenda.remove(x.id);
  }
  toast('Retiré de ton calendrier');
  changed(key);
}

// Appels à Google Agenda lancés en même temps (au-delà, Google demande vite de ralentir).
const PARALLEL = 4;

// Bouton de la carte : ajoute à la date de sortie (une saison diffusée en plusieurs fois : la fenêtre qui
// propose ses épisodes), ou retire (tous ses épisodes).
function onAdd(it) {
  const entries = agenda.forItem(it.id);
  if (entries.length) removeEntries(entries, it.id);
  else if (agenda.episodeGroups(it).length) openDialog({ item: it });
  else if (!it.date) openDialog({ item: it, date: today() }); // titre du Tirage : pas de date de sortie, on la choisit
  else addEntry(it, it.date);
}

// Remet le calendrier d'accord avec Google Agenda : sorties ajoutées depuis un autre appareil, déplacées ou
// supprimées directement dans Google Agenda. Les changements pas encore envoyés à Google gardent leur état
// (voir agenda.mergeRemote), puis sont envoyés.
let dataReady;
async function syncAdded() {
  try {
    await dataReady;
    const { remote, since } = await cal.listAdded({ silent: true });
    const byId = new Map(datedItems().map(it => [it.id, it]));
    for (const [id, e] of Object.entries(remote)) {
      const it = byId.get(e.of || id);
      if (it) remote[id] = { ...agenda.fromItem(it, e.date), ...e };
    }
    agenda.mergeRemote(remote, since);
    await flush(since, { quiet: true });
  } catch { /* on garde ce que l'on sait */ }
  render(true);
  renderCalendar();
}
// Connexion disponible (au chargement, ou au retour de la page Google) : le bouton du compte, puis la relecture.
cal.whenConnected(() => { renderAccount(); syncAdded(); });

// Envoie à Google Agenda ce qui reste à faire (voir agenda.js) : suppressions, déplacements, créations,
// quelques-uns à la fois. Un changement fait pendant l'envoi est pris au tour suivant.
// since : date depuis laquelle l'agenda vient d'être relu en entier (ce qui n'y était pas n'a pas besoin d'y
// être cherché) ; sinon, une demande par saison pour les épisodes à créer. Un événement créé dans Google juste
// avant la fermeture, sans que l'appli ait pu noter son eventId, y est retrouvé : il n'est pas recréé.
// quiet : relecture sans clic, sans message d'erreur (ce sera pour la fois suivante).
let pushing = null;
let again = false;
function flush(since, { quiet = false } = {}) {
  if (!useGoogle()) return Promise.resolve();
  if (pushing) { again = true; return pushing; }
  pushing = (async () => {
    let redraw = false;
    try {
      do {
        again = false;
        redraw = (await pushOnce(since)) || redraw;
        since = undefined;
      } while (again);
    } catch (e) {
      if (!quiet && !e.needClick) toast(`${e.message || 'Google Agenda injoignable'}. Ce sera envoyé à la prochaine synchro.`, true);
    } finally {
      pushing = null;
    }
    if (redraw) { render(true); renderCalendar(); }
    renderAccount();
  })();
  return pushing;
}

// Un tour d'envoi ; renvoie true si une entrée a disparu (supprimée dans Google entre-temps).
async function pushOnce(since) {
  // Un jeu à envoyer : sa fiche complète la description de l'événement.
  if (agenda.all().some(e => !e.eventId && e.kind === 'jeu')) await loadGames().catch(() => {});
  const byId = new Map(datedItems().map(it => [it.id, it]));
  const seasons = new Map();
  const none = new Map();
  const knownFor = e => {
    if (since && e.date >= since) return none;
    if (!e.of) return undefined; // une recherche pour cette sortie seule
    if (!seasons.has(e.of)) seasons.set(e.of, cal.eventsOf(e.of));
    return seasons.get(e.of);
  };
  let gone = false;
  const tasks = [
    ...agenda.toDelete().map(eventId => async () => {
      // Déjà supprimé dans Google Agenda : rien à faire de ce côté.
      try { await cal.removeEvent(eventId); } catch (err) { if (err.status !== 404) throw err; }
      agenda.deleteDone(eventId);
    }),
    ...agenda.all().filter(e => e.eventId && e.moved).map(e => async () => {
      try { await cal.moveEvent(e.eventId, e.date); } catch (err) {
        if (err.status !== 404) throw err;
        agenda.remove(e.id); // supprimé dans Google Agenda entre-temps
        gone = true;
        return;
      }
      const cur = agenda.get(e.id);
      // Redéplacé pendant l'envoi : il repartira au tour suivant.
      if (cur?.eventId === e.eventId && cur.date === e.date) { const { moved, ...rest } = cur; agenda.put(rest); }
    }),
    ...agenda.all().filter(e => !e.eventId).map(e => async () => {
      const eventId = await cal.addEvent(e, await withText(byId.get(e.of || e.id)), { known: await knownFor(e), skip: agenda.isDeleted });
      const cur = agenda.get(e.id);
      if (!cur) { agenda.deleteLater(eventId); again = true; return; } // retiré pendant l'envoi
      if (cur.eventId) { if (cur.eventId !== eventId) { agenda.deleteLater(eventId); again = true; } return; }
      // Déplacé pendant l'envoi : l'événement suivra au tour suivant.
      const moved = cur.date !== e.date;
      agenda.put({ ...cur, eventId, ...(moved ? { moved: true } : {}) });
      if (moved) again = true;
    }),
  ];
  await pool(tasks, PARALLEL, t => t());
  return gone;
}
// Réseau revenu, ou retour sur l'appli : on termine les envois interrompus (sans ouvrir la fenêtre Google).
function retryPending() {
  if (!useGoogle() || !cal.isConnected() || !agenda.hasPending()) return;
  flush(undefined, { quiet: true });
}
addEventListener('online', retryPending);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') retryPending(); });

function renderAccount() {
  const b = $('#account');
  const note = $('#syncNote');
  if (!cal.apiMode()) { b.hidden = true; note.hidden = true; $('#remind').hidden = true; return; }
  b.hidden = false;
  const on = cal.isConnected() || cal.hasConsented();
  const label = on ? 'Agenda synchronisé' : 'Connecter Google Agenda';
  b.querySelector('span').textContent = label;
  b.setAttribute('aria-label', label); // sur téléphone, seule l'icône se voit
  b.title = label;
  b.classList.toggle('on', on);
  note.hidden = false;
  note.classList.toggle('on', on);
  note.firstElementChild.textContent = on ? `Synchronisé avec l’agenda « ${CONFIG.calendarName} »` : 'Calendrier gardé sur cet appareil. Connecte Google Agenda pour le retrouver partout.';
  note.lastElementChild.hidden = on;
  // Le rappel passe par Google Agenda : proposé seulement une fois connecté.
  const r = $('#remind');
  r.hidden = !on;
  r.setAttribute('aria-checked', String(cal.remindOn()));
}

// Retour à aujourd'hui. En remontant depuis le passé, l'animation croise des morceaux qui se chargent et
// recalent la réserve : la cible visée au départ n'est plus la bonne à l'arrivée. On vise donc à nouveau
// le repère à la fin du geste (scrollend, ou un délai là où il n'existe pas), sans animation cette fois.
function goToday() {
  const aim = () => $('#now')?.offsetTop ?? 0;
  scroller.scrollTo({ top: aim(), behavior: 'smooth' });
  let done = false;
  const fix = () => { if (done) return; done = true; if (Math.abs(scroller.scrollTop - aim()) > 1) scroller.scrollTop = aim(); };
  if ('onscrollend' in window) scroller.addEventListener('scrollend', fix, { once: true });
  else setTimeout(fix, 1500);
}

// ---------- Événements ----------
document.addEventListener('click', e => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.world) setWorld(t.dataset.world);
  else if (t.dataset.type) setFilters({ type: t.dataset.type });
  else if (t.id === 'today') goToday();
  else if (t.dataset.platform) setFilters({ platforms: toggle(filters.platforms, t.dataset.platform) });
  else if (t.dataset.genre) setFilters({ genres: toggle(filters.genres, t.dataset.genre) });
  else if (t.dataset.clear) setFilters({ [t.dataset.clear]: [] });
  else if (t.id === 'moreGenres') { genresOpen = !genresOpen; renderGenres(); }
  else if (t.id === 'onlyAdded') setFilters({ onlyAdded: !filters.onlyAdded });
  else if (t.dataset.openfilters !== undefined) showFilters(true);
  else if (t.dataset.fgo) stepFiche(+t.dataset.fgo);
  else if (t.dataset.fclose !== undefined) $('#fiche').close();
  else if (t.dataset.closefilters !== undefined) showFilters(false);
  else if (t.id === 'reset') { for (const q of $$('.q')) q.value = ''; setFilters({ ...DEFAULT_FILTERS }); }
  else if (t.dataset.tolist !== undefined) openPicker(findItem(t.closest('[data-id]').dataset.id));
  else if (t.dataset.view) setView(t.dataset.view);
  else if (t.id === 'remind') {
    const on = !cal.remindOn();
    t.setAttribute('aria-checked', String(on));
    t.disabled = true;
    cal.setRemind(on)
      .then(n => toast(on ? `Rappel la veille activé${n ? ` sur ${n} sortie${n > 1 ? 's' : ''} à venir` : ''}` : 'Rappels désactivés'),
        err => toast(`${err.message}. Réessaie pour terminer.`, true))
      .finally(() => { t.disabled = false; renderAccount(); });
  }
  else if (t.id === 'account' || t.dataset.connect !== undefined) {
    // Déjà autorisé mais connexion expirée : le clic reconnecte (et relit l'agenda).
    if (cal.isConnected()) {
      if (confirm('Ton agenda est synchronisé avec Google. Le déconnecter ? Les sorties déjà ajoutées restent dans ton agenda.')) { cal.disconnect(); renderAccount(); }
    } else {
      cal.connect().then(() => toast('Google Agenda connecté'), err => toast(err.message, true)).finally(renderAccount);
    }
  } else if (t.dataset.toggle !== undefined || t.dataset.add !== undefined || t.dataset.adddate !== undefined) {
    const id = t.closest('[data-id]').dataset.id;
    const it = findItem(id);
    if (t.dataset.add !== undefined) onAdd(it);
    else if (t.dataset.adddate !== undefined) {
      const first = agenda.forItem(id);
      // Épisodes au calendrier : la fiche du prochain (ou du dernier), qui montre toute la saison.
      if (first[0]?.ep) openSheet((first.find(e => e.date >= today()) || first[first.length - 1]).id);
      else openDialog({ item: it, date: first[0]?.date || (agenda.episodeGroups(it).length ? undefined : today()) });
    }
    else if (WIDE.matches) openFiche(id);
    else { const prev = open; open = open === id ? null : id; if (prev) refreshCard(prev); refreshCard(id);
    }
  }
});
// Recherche : la liste est redessinée une fois la frappe posée, pas à chaque lettre.
let searchTimer;
for (const q of $$('.q')) q.addEventListener('input', e => {
  filters.q = e.target.value;
  for (const o of $$('.q')) if (o !== e.target) o.value = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(render, 150);
});
$('#frOnly').checked = frOnly;
$('#frOnly').addEventListener('change', e => {
  frOnly = e.target.checked;
  save(K_FRONLY, frOnly);
  renderFilters();
  render();
  if (view === 'cal') renderCalendar();
});

function setView(v) {
  if (v === view) return;
  // Un cadre masqué (display: none) perd sa position de défilement. On la note avant de partir, mesurée par
  // rapport à aujourd'hui : la réserve du passé est ré-estimée au retour, une position brute ne voudrait
  // plus rien dire. Sans ça on revenait tout en haut de la réserve, dans le vide, et le fil se remplissait
  // morceau par morceau pendant plusieurs secondes pour rattraper.
  if (view === 'list') keepDelta = scroller.scrollTop - ($('#now')?.offsetTop ?? 0);
  view = v;
  showFilters(false);
  closeMenus();
  document.body.dataset.view = v;
  for (const b of $$('#view [data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === v));
  moveTabPill();
  const el = { list: $('#sorties'), cal: $('#cal'), draw: $('#draw') };
  for (const [k, x] of Object.entries(el)) x.hidden = k !== v;
  el[v].classList.remove('enter');
  void el[v].offsetWidth;
  el[v].classList.add('enter');
  const page = el[v];
  page.addEventListener('animationend', function done(e) { if (e.target === page) { page.classList.remove('enter'); page.removeEventListener('animationend', done); } });
  // Retour sur Sorties : le fil est intact, les changements d'agenda l'ont déjà redessiné en arrière-plan.
  // On rétablit seulement la position, au lieu de reconstruire des milliers de cartes pour rien.
  if (v === 'cal') { renderCalendar(); loadGames().catch(() => {}); loadLibrary().then(() => { if (view === 'cal') renderCalendar(); }, () => {}); } // sa recherche et ses fiches couvrent aussi les jeux et les titres du Tirage
  else if (v === 'draw') { showDraw(); loadLibrary().catch(() => {}); }
  else if (listDirty || listDay !== today()) render(true); // changement en arrière-plan, ou minuit est passé
  else scroller.scrollTop = ($('#now')?.offsetTop ?? 0) + (keepDelta ?? 0);
}

// Menu : la pastille (ou le trait, sur téléphone) se place sous l'onglet choisi.
function moveTabPill(still = false) {
  const nav = $('#view');
  const b = nav.querySelector('[aria-pressed=true]');
  nav.classList.toggle('still', still);
  nav.style.setProperty('--x', b.offsetLeft + 'px');
  nav.style.setProperty('--w', b.offsetWidth + 'px');
}
// Sur téléphone, resize part en rafale dès que la barre d'adresse se replie : la hauteur change, pas la
// largeur. Or ni la place de la pastille d'onglet ni le nombre de colonnes n'en dépendent. Mesurer à chaque
// fois faisait sautiller la barre du bas pendant les gestes, et pouvait relancer une mesure par journée.
let lastWidth = innerWidth;
addEventListener('resize', () => {
  if (innerWidth === lastWidth) return;
  lastWidth = innerWidth;
  moveTabPill(true);
  grid = null;
  if (view === 'list') sizeSections(); else listDirty = true; // largeur changée ailleurs : on refait au retour
});
moveTabPill(true);

// Un nombre qui change rebondit.
function setCount(el, text) {
  if (el.textContent === String(text)) return;
  el.textContent = text;
  el.classList.remove('bump');
  void el.offsetWidth;
  el.classList.add('bump');
}

// Téléphone et tablette : les filtres de la vue montent du bas de l'écran.
function showFilters(on) {
  const sheet = $({ list: '#filters', cal: '#calFilters', draw: '#draw .fsheet' }[view]);
  for (const x of $$('.fsheet')) if (x !== sheet || !on) x.classList.remove('open');
  if (on) { sheet.classList.add('open'); sheet.closest('.layout, #cal')?.classList.remove('enter'); }
  $('#scrim').hidden = !on;
}
$('#scrim').addEventListener('click', () => showFilters(false));
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#scrim').hidden) showFilters(false); });
matchMedia('(min-width: 1000px)').addEventListener('change', () => showFilters(false));

initCalendar({
  items: calendarItems,
  add: addEntry,
  addEpisodes,
  move: moveEntry,
  moveSeason,
  remove: removeEntry,
  // Un glisser-déposer n'est pas un clic : impossible d'y ouvrir la fenêtre Google.
  needsClick: () => useGoogle() && !cal.isConnected(),
});
// Stockage de l'appareil plein : on le dit, au lieu de perdre les ajouts sans rien dire.
agenda.whenFull(() => toast(cal.apiMode() ? 'Plus de place sur cet appareil : connecte Google Agenda pour garder tes ajouts.' : 'Plus de place sur cet appareil : retire d’anciennes sorties du calendrier.', true));
initDraw({ add: item => openDialog({ item, date: today() }) });
initLists({ titles: () => [...(library || []), ...(sets.video?.items || [])], changed: listsChanged, created: useList, toast });
renderAccount();
cal.preload()?.catch(() => {});
dataReady = loadData();

// Après l'affichage de la liste : à l'installation il télécharge de quoi marcher hors ligne (résumés et jeux compris),
// ce qui ne doit pas ralentir la première ouverture.
if ('serviceWorker' in navigator) dataReady.finally(() => navigator.serviceWorker.register('sw.js').catch(() => {}));

// Point d'entrée : chargement des sorties, filtres, affichage, calendrier de l'appli et Google Agenda.
import { FILTER_PLATFORMS, PLATFORM } from './platforms.js';
import { esc, today, addDays, daysBetween, dayTitle, load, save, fold, pool, setSeg } from './util.js';
import * as cal from './calendar.js';
import * as agenda from './agenda.js';
import { initCalendar, renderCalendar, openDialog, openSheet } from './calview.js';
import { initDraw, showDraw } from './draw.js';
import { CONFIG } from './config.js';

const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
const K_FILTERS = 'sorties.filters';
const SHORT = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const short = iso => SHORT.format(new Date(iso + 'T12:00:00'));

// when : 'upcoming' (à venir) ou 'past' (déjà sortis). Non mémorisé : l'appli s'ouvre toujours sur « À venir ».
const DEFAULT_FILTERS = { type: 'all', when: 'upcoming', days: 30, platforms: [], genres: [], q: '', onlyAdded: false };
let filters = { ...DEFAULT_FILTERS, ...load(K_FILTERS, {}), q: '', when: 'upcoming' };
let data = null;
let view = 'list'; // 'list' (les sorties), 'cal' (mon calendrier) ou 'draw' (tirage au sort)
let open = null; // sortie dépliée

const POSTER = 'https://image.tmdb.org/t/p/w185';
const POSTER_BIG = 'https://image.tmdb.org/t/p/w342';
let heroId = null; // sortie « À la une »

// ---------- Données ----------
async function loadData() {
  try {
    // Même requête que le <link rel="preload"> de la page, pour en reprendre le téléchargement.
    const res = await fetch('data/releases.json');
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
  } catch {
    $('#list').innerHTML = `<p class="empty">Impossible de charger les sorties. Vérifie ta connexion et réessaie.</p>`;
    return;
  } finally {
    agenda.init(data?.items || []);
  }
  renderFilters();
  render();
  renderCalendar();
}

// Test : « France » coché, on cache les séries dont rien ne dit qu'elles sortent en France (notFr, voir build-data).
const K_FRONLY = 'sorties.frOnly';
let frOnly = load(K_FRONLY, false);
const shownItems = () => (data?.items || []).filter(it => !frOnly || !it.notFr);

function visibleItems(over) {
  const f = over ? { ...filters, ...over } : filters;
  const t = today();
  const past = f.when === 'past';
  const from = past ? addDays(t, -f.days) : t;
  const to = past ? addDays(t, -1) : addDays(t, f.days);
  const q = fold(f.q.trim());
  const list = shownItems().filter(it =>
    it.date >= from && it.date <= to &&
    (f.type === 'all' || it.kind === f.type) &&
    (!f.platforms.length || f.platforms.includes(it.platform)) &&
    (!f.genres.length || it.genres.some(g => f.genres.includes(g))) &&
    (!f.onlyAdded || agenda.has(it.id)) &&
    (!q || fold(it.title).includes(q) || fold(it.original).includes(q))
  );
  // Déjà sortis : du plus récent au plus ancien (les plus connus d'abord dans chaque journée, comme à venir).
  return past ? list.sort((a, b) => b.date.localeCompare(a.date) || b.popularity - a.popularity) : list;
}

// ---------- Filtres ----------
const ICON_TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>';
const ICON_CHEV = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const GENRES_SHOWN = 8;
let genresOpen = false;
let genreKey = '';
let shownGenres = new Set();
// Sorties ajoutées : une par sortie (les épisodes d'une même saison comptent pour une).
const addedCount = () => new Set(agenda.all().map(e => e.of || e.id)).size;

function renderFilters() {
  for (const el of $$('[data-seg=type]')) setSeg(el, [['all', 'Tout'], ['film', 'Films'], ['serie', 'Séries']], filters.type, 'type');
  setSeg($('#when'), [['upcoming', 'À venir'], ['past', 'Déjà sortis']], filters.when, 'when');
  setSeg($('#days'), [[7, '7 jours'], [30, '1 mois'], [90, '3 mois'], [365, '1 an']], filters.days, 'days');
  // Plateformes : créées une fois, puis seulement mises à jour (les couleurs passent en douceur).
  for (const el of $$('[data-chips=platforms]')) {
    if (!el.children.length) el.innerHTML = FILTER_PLATFORMS
      .map(p => `<button class="chip" data-platform="${p.key}" style="--c:${p.color}"><i></i>${esc(p.label)}</button>`).join('');
    for (const b of el.children) b.setAttribute('aria-pressed', String(filters.platforms.includes(b.dataset.platform)));
  }
  setCount($('#platN'), filters.platforms.length || '');
  $('[data-clear=platforms]').hidden = !filters.platforms.length;
  if (data) renderGenres();
  $('#onlyAdded').setAttribute('aria-checked', String(filters.onlyAdded));
  const n = addedCount();
  $('#addedCount').textContent = n ? `${n} sortie${n > 1 ? 's' : ''} ajoutée${n > 1 ? 's' : ''}` : 'Rien d’ajouté pour l’instant';
  $('#reset').disabled = JSON.stringify({ ...filters, q: '' }) === JSON.stringify(DEFAULT_FILTERS);
  // Téléphone : nombre de filtres réglés dans le panneau (le type et les plateformes restent visibles).
  const hidden = filters.genres.length + (filters.onlyAdded ? 1 : 0) + (filters.when !== 'upcoming' ? 1 : 0) + (filters.days !== DEFAULT_FILTERS.days ? 1 : 0);
  $('#filterN').hidden = !hidden;
  $('#filterN').textContent = hidden;
  $('#openFilters').setAttribute('aria-label', hidden ? `Filtres, ${hidden} réglé${hidden > 1 ? 's' : ''}` : 'Filtres');
}

// Genres : les plus fréquents parmi les sorties des autres filtres, avec leur nombre ; les autres sur demande.
function renderGenres() {
  const counts = new Map();
  for (const it of visibleItems({ genres: [] })) for (const g of it.genres) counts.set(g, (counts.get(g) || 0) + 1);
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
  save(K_FILTERS, { ...filters, q: '', when: undefined });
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
  const meta = [it.network, it.genres.slice(0, 2).join(', '), runtime(it), elsewhere].filter(Boolean).map(esc).join(' · ');
  const isOpen = open === it.id;
  // Où le voir maintenant, sans répéter la plateforme de la sortie elle-même.
  const now = (it.now || []).filter(n => n !== p.label);
  return `<article class="card${isOpen ? ' open' : ''}" data-id="${esc(it.id)}" style="--d:${Math.min(i, 14)}">
    <button class="main" data-toggle aria-expanded="${isOpen}">
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<span class="noimg">${it.kind === 'film' ? '🎬' : '📺'}</span>`}
      <span class="txt">
        <span class="tags"><span class="badge" style="--c:${p.color}">${esc(p.label)}</span><span class="when">${esc(it.label)}</span></span>
        <strong>${esc(it.title)}</strong>
        <span class="meta">${meta}</span>
      </span>
    </button>
    <button class="add ${state}" data-add title="${state === 'added' ? 'Retirer du calendrier' : 'Ajouter au calendrier'}" aria-label="${state === 'added' ? 'Retirer du calendrier' : 'Ajouter au calendrier'}">
      ${state === 'added' ? ICON_CHECK : ICON_ADD}
    </button>
    ${isOpen ? `<div class="more">
      ${it.original ? `<p class="orig">${esc(it.original)}</p>` : ''}
      <p>${esc(it.overview || 'Pas encore de résumé.')}</p>
      ${now.length ? `<p class="now">Disponible sur ${now.map(esc).join(', ')}</p>` : ''}
      <p class="links">${it.trailer ? `<a href="https://www.youtube.com/watch?v=${encodeURIComponent(it.trailer)}" target="_blank" rel="noopener">▶ Bande-annonce</a> · ` : ''}<a href="${esc(it.url)}" target="_blank" rel="noopener">Voir la fiche</a></p>
      <p class="links"><button class="link" data-adddate>${entry?.ep ? 'Voir les épisodes dans mon calendrier' : entry ? 'Changer la date dans mon calendrier' : agenda.episodeGroups(it).length ? 'Choisir les épisodes à ajouter' : 'Ajouter au calendrier à une autre date'}</button></p>
    </div>` : ''}
  </article>`;
}
const runtime = it => it.runtime ? `${Math.floor(it.runtime / 60)} h ${String(it.runtime % 60).padStart(2, '0')}` : '';

// ---------- À la une : la sortie la plus attendue des 7 prochains jours (parmi les filtres) ----------
const LONG = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
function renderHero(items, still = false) {
  const el = $('#hero');
  const t = today();
  const it = filters.when !== 'upcoming' || filters.q.trim() ? null
    : items.filter(x => x.date <= addDays(t, 7) && (x.poster || x.posterUrl)).sort((a, b) => b.popularity - a.popularity)[0];
  if (!it) { heroId = null; el.innerHTML = ''; return; }
  still ||= heroId === it.id;
  heroId = it.id;
  const p = PLATFORM[it.platform];
  const img = it.poster ? POSTER_BIG + it.poster : it.posterUrl;
  const n = daysBetween(t, it.date);
  const when = LONG.format(new Date(it.date + 'T12:00:00'));
  const rel = n === 0 ? 'aujourd’hui' : n === 1 ? 'demain' : `dans ${n} jours`;
  const added = agenda.has(it.id) || agenda.forItem(it.id).length > 0;
  const facts = [it.label, runtime(it), it.genres.slice(0, 2).join(', ')].filter(Boolean).map(esc).join(' · ');
  el.innerHTML = `<article class="hero" data-id="${esc(it.id)}"${still ? ' style="animation:none"' : ''}>
    <img src="${esc(img)}" alt="">
    <div class="txt">
      <span class="kicker">À la une cette semaine</span>
      <h2>${esc(it.title)}</h2>
      <span class="tags"><span class="badge" style="--c:${p.color}">${esc(p.label)}</span>${esc(when.charAt(0).toUpperCase() + when.slice(1))} · ${rel}<span>· ${facts}</span></span>
      <p>${esc(it.overview || '')}</p>
      <div class="acts">
        <button class="btn ${added ? 'added' : 'primary'}" data-add>${added ? ICON_TICK + 'Dans mon calendrier' : 'Ajouter au calendrier'}</button>
        ${it.trailer ? `<a class="btn" href="https://www.youtube.com/watch?v=${encodeURIComponent(it.trailer)}" target="_blank" rel="noopener">▶ Bande-annonce</a>` : ''}
        <a class="btn" href="${esc(it.url)}" target="_blank" rel="noopener">Fiche TMDB</a>
      </div>
    </div>
  </article>`;
}

const ICON_ADD = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4M12 12.5v5M9.5 15h5"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4M9 15l2 2 4-4"/></svg>';

// La liste s'affiche par morceaux : PAGE sorties d'abord, les suivantes quand on approche du bas.
// Sur « 1 an », dessiner les 2 000 cartes d'un coup faisait ramer un téléphone.
const PAGE = 40;
let pending = []; // sorties pas encore affichées
let shown = 0;
let dayCount = new Map();
const moreObserver = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) more(); }, { rootMargin: '1200px 0px' });

// keep : redessine sans revenir aux PAGE premières (synchro Google, ajout…), pour ne pas faire sauter la page.
function render(keep = false) {
  if (!data) return;
  const items = visibleItems();
  const want = keep ? Math.max(PAGE, shown) : PAGE;
  moreObserver.disconnect();
  shown = 0;
  renderHero(items, keep);
  // Nouvelle liste (filtre changé) : les cartes arrivent les unes après les autres.
  const list = $('#list');
  list.classList.toggle('anim', !keep);
  clearTimeout(render.timer);
  if (!keep) render.timer = setTimeout(() => list.classList.remove('anim'), 1200);
  if (!items.length) {
    pending = [];
    $('#list').innerHTML = `<p class="empty">${filters.onlyAdded ? 'Aucune sortie ajoutée à l’agenda pour cette période.' : 'Aucune sortie ne correspond à ces filtres.'}</p>`;
  } else {
    dayCount = new Map();
    for (const it of items) dayCount.set(it.date, (dayCount.get(it.date) || 0) + 1);
    pending = items;
    $('#list').innerHTML = '<div class="sentinel"></div>';
    more(want);
  }
  for (const c of $$('.ffoot .count')) setCount(c, `${items.length} sortie${items.length > 1 ? 's' : ''}`);
  // Le bouton du panneau (téléphone) dit combien de sorties il va montrer.
  $('#filters .sdone').textContent = items.length > 1 ? `Voir les ${items.length} sorties` : items.length ? 'Voir la sortie' : 'Aucune sortie';
  const when = new Date(data.generated).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  $('#updated').textContent = `Mis à jour le ${when}`;
  // La mise à jour de la nuit a échoué plusieurs fois : on le dit plutôt que de montrer une liste périmée sans prévenir.
  const stale = Date.now() - new Date(data.generated) > 2 * 864e5;
  $('#stale').hidden = !stale;
  if (stale) $('#stale').textContent = `Sorties du ${when}, pas à jour : de nouvelles sorties peuvent manquer.`;
}

function more(n = PAGE) {
  const list = $('#list');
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
  sentinel.insertAdjacentHTML('beforebegin', groups.map(g =>
    `<section data-day="${g.date}"><h2 class="dtitle">${esc(dayTitle(g.date))} <small>${dayCount.get(g.date)}</small></h2><div class="cards">${cards(g.items)}</div></section>`).join(''));
  // Observé à nouveau : si le bas est encore proche (grand écran), l'observateur rappelle tout de suite more().
  moreObserver.unobserve(sentinel);
  if (pending.length) moreObserver.observe(sentinel); else sentinel.remove();
}

function refreshCard(id) {
  const el = document.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
  const it = data.items.find(x => x.id === id);
  if (el && it) el.outerHTML = card(it, +el.style.getPropertyValue('--d') || 0);
  if (id === heroId) renderHero(visibleItems(), true);
  renderFilters(); // nombre de sorties ajoutées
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
  if (filters.onlyAdded) render(true); else refreshCard(id.replace(/-e\d+$/, ''));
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
    const byId = new Map((data?.items || []).map(it => [it.id, it]));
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
  const byId = new Map((data?.items || []).map(it => [it.id, it]));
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
      const eventId = await cal.addEvent(e, byId.get(e.of || e.id), { known: await knownFor(e), skip: agenda.isDeleted });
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
  if (!cal.apiMode()) { b.hidden = true; note.hidden = true; return; }
  b.hidden = false;
  const on = cal.isConnected() || cal.hasConsented();
  b.textContent = on ? 'Agenda synchronisé' : 'Connecter Google Agenda';
  b.classList.toggle('on', on);
  note.hidden = false;
  note.classList.toggle('on', on);
  note.textContent = on ? `Synchronisé avec l’agenda « ${CONFIG.calendarName} »` : 'Calendrier gardé sur cet appareil. Connecte Google Agenda pour le retrouver partout.';
}

// ---------- Événements ----------
document.addEventListener('click', e => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.type) setFilters({ type: t.dataset.type });
  else if (t.dataset.when) { setFilters({ when: t.dataset.when }); window.scrollTo(0, 0); }
  else if (t.dataset.days) setFilters({ days: +t.dataset.days });
  else if (t.dataset.platform) setFilters({ platforms: toggle(filters.platforms, t.dataset.platform) });
  else if (t.dataset.genre) setFilters({ genres: toggle(filters.genres, t.dataset.genre) });
  else if (t.dataset.clear) setFilters({ [t.dataset.clear]: [] });
  else if (t.id === 'moreGenres') { genresOpen = !genresOpen; renderGenres(); }
  else if (t.id === 'onlyAdded') setFilters({ onlyAdded: !filters.onlyAdded });
  else if (t.id === 'openFilters' || t.dataset.openfilters !== undefined) showFilters(true);
  else if (t.dataset.closefilters !== undefined) showFilters(false);
  else if (t.id === 'reset') { for (const q of $$('.q')) q.value = ''; setFilters({ ...DEFAULT_FILTERS }); }
  else if (t.dataset.view) setView(t.dataset.view);
  else if (t.id === 'account') {
    // Déjà autorisé mais connexion expirée : le clic reconnecte (et relit l'agenda).
    if (cal.isConnected()) {
      if (confirm('Déconnecter Google Agenda ? Les sorties déjà ajoutées restent dans ton agenda.')) { cal.disconnect(); renderAccount(); }
    } else {
      cal.connect().then(() => toast('Google Agenda connecté'), err => toast(err.message, true)).finally(renderAccount);
    }
  } else if (t.dataset.toggle !== undefined || t.dataset.add !== undefined || t.dataset.adddate !== undefined) {
    const id = t.closest('[data-id]').dataset.id;
    const it = data.items.find(x => x.id === id);
    if (t.dataset.add !== undefined) onAdd(it);
    else if (t.dataset.adddate !== undefined) {
      const first = agenda.forItem(id);
      // Épisodes au calendrier : la fiche du prochain (ou du dernier), qui montre toute la saison.
      if (first[0]?.ep) openSheet((first.find(e => e.date >= today()) || first[first.length - 1]).id);
      else openDialog({ item: it, date: first[0]?.date || (agenda.episodeGroups(it).length ? undefined : today()) });
    }
    else { const prev = open; open = open === id ? null : id; if (prev) refreshCard(prev); refreshCard(id); }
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
  render();
  if (view === 'cal') renderCalendar();
});

function setView(v) {
  if (v === view) return;
  view = v;
  showFilters(false);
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
  if (v === 'cal') renderCalendar(); else if (v === 'draw') showDraw(); else render(true);
  window.scrollTo(0, 0);
}

// Menu : la pastille (ou le trait, sur téléphone) se place sous l'onglet choisi.
function moveTabPill(still = false) {
  const nav = $('#view');
  const b = nav.querySelector('[aria-pressed=true]');
  nav.classList.toggle('still', still);
  nav.style.setProperty('--x', b.offsetLeft + 'px');
  nav.style.setProperty('--w', b.offsetWidth + 'px');
}
addEventListener('resize', () => moveTabPill(true));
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
  const sheet = view === 'draw' ? $('#draw .fsheet') : $('#filters');
  for (const x of $$('.fsheet')) if (x !== sheet || !on) x.classList.remove('open');
  if (on) { sheet.classList.add('open'); sheet.closest('.layout')?.classList.remove('enter'); }
  $('#scrim').hidden = !on;
}
$('#scrim').addEventListener('click', () => showFilters(false));
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#scrim').hidden) showFilters(false); });
matchMedia('(min-width: 1000px)').addEventListener('change', () => showFilters(false));

initCalendar({
  items: shownItems,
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
renderAccount();
cal.preload()?.catch(() => {});
dataReady = loadData();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

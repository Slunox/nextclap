// Point d'entrée : chargement des sorties, filtres, affichage, calendrier de l'appli et Google Agenda.
import { FILTER_PLATFORMS, PLATFORM } from './platforms.js';
import { esc, today, addDays, daysBetween, dayTitle, load, save, fold, pool } from './util.js';
import * as cal from './calendar.js';
import * as agenda from './agenda.js';
import { initCalendar, renderCalendar, openDialog, openSheet } from './calview.js';
import { initDraw, showDraw } from './draw.js';
import { CONFIG } from './config.js';

const $ = sel => document.querySelector(sel);
const K_FILTERS = 'sorties.filters';
const SHORT = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const short = iso => SHORT.format(new Date(iso + 'T12:00:00'));

// when : 'upcoming' (à venir) ou 'past' (déjà sortis). Non mémorisé : l'appli s'ouvre toujours sur « À venir ».
const DEFAULT_FILTERS = { type: 'all', when: 'upcoming', days: 30, platforms: [], genres: [], q: '', onlyAdded: false };
let filters = { ...DEFAULT_FILTERS, ...load(K_FILTERS, {}), q: '', when: 'upcoming' };
let data = null;
let view = 'list'; // 'list' (les sorties), 'cal' (mon calendrier) ou 'draw' (tirage au sort)
let open = null; // sortie dépliée
let busy = new Set(); // sorties en cours d'ajout ou de retrait

const POSTER = 'https://image.tmdb.org/t/p/w185';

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

function visibleItems() {
  const t = today();
  const past = filters.when === 'past';
  const from = past ? addDays(t, -filters.days) : t;
  const to = past ? addDays(t, -1) : addDays(t, filters.days);
  const q = fold(filters.q.trim());
  const list = shownItems().filter(it =>
    it.date >= from && it.date <= to &&
    (filters.type === 'all' || it.kind === filters.type) &&
    (!filters.platforms.length || filters.platforms.includes(it.platform)) &&
    (!filters.genres.length || it.genres.some(g => filters.genres.includes(g))) &&
    (!filters.onlyAdded || agenda.has(it.id)) &&
    (!q || fold(it.title).includes(q) || fold(it.original).includes(q))
  );
  // Déjà sortis : du plus récent au plus ancien (les plus connus d'abord dans chaque journée, comme à venir).
  return past ? list.sort((a, b) => b.date.localeCompare(a.date) || b.popularity - a.popularity) : list;
}

// ---------- Filtres ----------
function renderFilters() {
  $('#type').innerHTML = [['all', 'Tout'], ['film', 'Films'], ['serie', 'Séries']]
    .map(([v, l]) => `<button data-type="${v}" aria-pressed="${filters.type === v}">${l}</button>`).join('');
  $('#when').innerHTML = [['upcoming', 'À venir'], ['past', 'Déjà sortis']]
    .map(([v, l]) => `<button data-when="${v}" aria-pressed="${filters.when === v}">${l}</button>`).join('');
  $('#days').innerHTML = [[7, '7 jours'], [30, '1 mois'], [90, '3 mois'], [365, '1 an']]
    .map(([v, l]) => `<button data-days="${v}" aria-pressed="${filters.days === v}">${l}</button>`).join('');
  $('#platforms').innerHTML = FILTER_PLATFORMS
    .map(p => `<button class="chip" data-platform="${p.key}" aria-pressed="${filters.platforms.includes(p.key)}" style="--c:${p.color}"><i></i>${esc(p.label)}</button>`).join('');
  const genres = [...new Set(data.items.flatMap(it => it.genres))].sort((a, b) => a.localeCompare(b, 'fr'));
  $('#genres').innerHTML = genres
    .map(g => `<button class="chip" data-genre="${esc(g)}" aria-pressed="${filters.genres.includes(g)}">${esc(g)}</button>`).join('');
  $('#onlyAdded').checked = filters.onlyAdded;
  const n = filters.genres.length + (filters.onlyAdded ? 1 : 0);
  $('#more').textContent = n ? `Filtres (${n})` : 'Filtres';
  $('#more').classList.toggle('on', n > 0);
  $('#reset').hidden = JSON.stringify({ ...filters, q: '' }) === JSON.stringify(DEFAULT_FILTERS);
}

function setFilters(patch) {
  filters = { ...filters, ...patch };
  save(K_FILTERS, { ...filters, q: '', when: undefined });
  renderFilters();
  render();
}
const toggle = (list, v) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];

// ---------- Liste ----------
function card(it) {
  const p = PLATFORM[it.platform];
  const img = it.poster ? POSTER + it.poster : it.posterUrl;
  const entries = agenda.forItem(it.id);
  const entry = entries[0];
  const state = busy.has(it.id) ? 'busy' : entry ? 'added' : '';
  // Mise au calendrier à une autre date que sa sortie, ou épisode par épisode : on le rappelle.
  const elsewhere = entry?.ep ? `${entries.length > 1 ? `${entries.length} dates` : agenda.epRange(entry.ep)} dans ton calendrier`
    : entry && entry.date !== it.date ? `Dans ton calendrier le ${short(entry.date)}` : '';
  const meta = [it.label, it.network, it.genres.slice(0, 2).join(', '), elsewhere].filter(Boolean).map(esc).join(' · ');
  const isOpen = open === it.id;
  // Où le voir maintenant, sans répéter la plateforme de la sortie elle-même.
  const now = (it.now || []).filter(n => n !== p.label);
  return `<article class="card${isOpen ? ' open' : ''}" data-id="${esc(it.id)}">
    <button class="main" data-toggle aria-expanded="${isOpen}">
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<span class="noimg">${it.kind === 'film' ? '🎬' : '📺'}</span>`}
      <span class="txt">
        <span class="badge" style="--c:${p.color}">${esc(p.label)}</span>
        <strong>${esc(it.title)}</strong>
        <span class="meta">${meta}</span>
      </span>
    </button>
    <button class="add ${state}" data-add title="${state === 'added' ? 'Retirer du calendrier' : 'Ajouter au calendrier'}" aria-label="${state === 'added' ? 'Retirer du calendrier' : 'Ajouter au calendrier'}">
      ${state === 'added' ? ICON_CHECK : state === 'busy' ? '<span class="spin"></span>' : ICON_ADD}
    </button>
    ${isOpen ? `<div class="more">
      ${it.original ? `<p class="orig">${esc(it.original)}</p>` : ''}
      <p>${esc(it.overview || 'Pas encore de résumé.')}</p>
      ${now.length ? `<p class="now">Disponible sur ${now.map(esc).join(', ')}</p>` : ''}
      <p class="links">${it.runtime ? `${Math.floor(it.runtime / 60)} h ${String(it.runtime % 60).padStart(2, '0')} · ` : ''}${it.trailer ? `<a href="https://www.youtube.com/watch?v=${encodeURIComponent(it.trailer)}" target="_blank" rel="noopener">▶ Bande-annonce</a> · ` : ''}<a href="${esc(it.url)}" target="_blank" rel="noopener">Voir la fiche</a></p>
      <p class="links"><button class="link" data-adddate>${entry?.ep ? 'Voir les épisodes dans mon calendrier' : entry ? 'Changer la date dans mon calendrier' : agenda.episodeGroups(it).length ? 'Choisir les épisodes à ajouter' : 'Ajouter au calendrier à une autre date'}</button></p>
    </div>` : ''}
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
  $('#count').textContent = `${items.length} sortie${items.length > 1 ? 's' : ''}`;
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
  if (groups.length && last?.dataset.day === groups[0].date) last.insertAdjacentHTML('beforeend', groups.shift().items.map(card).join(''));
  sentinel.insertAdjacentHTML('beforebegin', groups.map(g =>
    `<section data-day="${g.date}"><h2>${esc(dayTitle(g.date))} <small>${dayCount.get(g.date)}</small></h2>${g.items.map(card).join('')}</section>`).join(''));
  // Observé à nouveau : si le bas est encore proche (grand écran), l'observateur rappelle tout de suite more().
  moreObserver.unobserve(sentinel);
  if (pending.length) moreObserver.observe(sentinel); else sentinel.remove();
}

function refreshCard(id) {
  const el = document.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
  const it = data.items.find(x => x.id === id);
  if (el && it) el.outerHTML = card(it);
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

// x : une sortie de la liste, ou une sortie saisie à la main ({ id, title, kind, platform, manual: true }).
async function addEntry(x, date) {
  if (agenda.get(x.id)) return moveEntry(x.id, date);
  if (busy.has(x.id)) return;
  const item = x.manual ? null : x;
  const entry = item ? agenda.fromItem(item, date) : { id: x.id, date, title: x.title, kind: x.kind, platform: x.platform };
  busy.add(x.id);
  refreshAll(x.id);
  try {
    if (useGoogle()) {
      entry.eventId = await cal.addEvent(entry, item);
      toast(`Ajouté à ton calendrier et à « ${CONFIG.calendarName} »`);
    } else if (!cal.apiMode()) {
      // Appli sans identifiant Google : Google Agenda s'ouvre avec l'événement prérempli.
      window.open(cal.templateUrl(entry, item), '_blank', 'noopener');
      toast('Ajouté à ton calendrier');
    } else {
      toast('Ajouté à ton calendrier. Connecte Google Agenda pour l’y mettre aussi.');
    }
    agenda.put(entry);
  } catch (e) {
    toast(e.message || 'Échec de l’ajout', true);
  } finally {
    busy.delete(x.id);
    refreshAll(x.id);
    renderAccount();
  }
}

// Appels à Google Agenda lancés en même temps pour une saison (au-delà, Google demande vite de ralentir).
const PARALLEL = 4;

// Saisons dont les épisodes partent vers Google Agenda en arrière-plan : déjà au calendrier de l'appli, mais
// on ne peut ni les déplacer ni les retirer avant la fin de l'envoi.
const sending = new Set();
const locked = e => busy.has(e.id) || (e.of && (busy.has(e.of) || sending.has(e.of)));

// Épisodes d'une saison, chacun à sa date : list = [{ g : groupe d'épisodes (agenda.episodeGroups), date }].
// Ceux déjà au calendrier sont laissés tels quels. Ils y sont mis tout de suite, puis envoyés à Google Agenda
// derrière : si l'appli est fermée ou le réseau coupé avant la fin, ceux qui restent (sans eventId) partent
// à la prochaine synchro (pushPending).
async function addEpisodes(item, list) {
  if (busy.has(item.id) || sending.has(item.id)) return;
  const todo = list.map(({ g, date }) => agenda.fromEpisodes(item, g, date)).filter(e => !agenda.get(e.id));
  if (!todo.length) return;
  for (const entry of todo) agenda.put(entry);
  const n = todo.length > 1 ? `${todo.length} dates ajoutées` : 'Ajouté';
  if (!useGoogle()) {
    // Appli sans identifiant Google : un seul Google Agenda prérempli (les fenêtres suivantes seraient bloquées).
    if (!cal.apiMode()) window.open(cal.templateUrl(todo[0], item), '_blank', 'noopener');
    toast(`${n} à ton calendrier`);
    refreshAll(item.id);
    return;
  }
  toast(`${n} à ton calendrier, envoi à « ${CONFIG.calendarName} »…`);
  sending.add(item.id);
  refreshAll(item.id);
  let done = 0;
  try {
    // Une seule demande pour savoir quels épisodes sont déjà dans Google Agenda, puis quelques-uns à la fois.
    const known = await cal.eventsOf(item.id);
    await pool(todo, PARALLEL, async entry => {
      const eventId = await cal.addEvent(entry, item, { known });
      if (agenda.get(entry.id)) agenda.put({ ...agenda.get(entry.id), eventId });
      done++;
    });
    toast(`${n} à ton calendrier et à « ${CONFIG.calendarName} »`);
  } catch (e) {
    toast(`${done} sur ${todo.length} envoyées à « ${CONFIG.calendarName} » (${e.message || 'échec'}). Les autres partiront à la prochaine synchro.`, true);
  } finally {
    sending.delete(item.id);
    refreshAll(item.id);
    renderAccount();
  }
}

// Décale de la même façon tous les épisodes de la saison of (entrée de départ : id, à mettre au date).
async function moveSeason(id, date) {
  const e = agenda.get(id);
  if (!e?.of) return moveEntry(id, date);
  const delta = daysBetween(e.date, date);
  if (!delta || busy.has(e.of)) return;
  if (sending.has(e.of)) { toast(`Envoi à « ${CONFIG.calendarName} » en cours, réessaie dans un instant`, true); return; }
  busy.add(e.of);
  try {
    await pool(agenda.forItem(e.of), PARALLEL, async x => {
      const d = addDays(x.date, delta);
      if (x.eventId && useGoogle()) await cal.moveEvent(x.eventId, d);
      agenda.put({ ...x, date: d });
    });
    toast(`Saison décalée de ${Math.abs(delta)} jour${Math.abs(delta) > 1 ? 's' : ''} ${delta > 0 ? 'plus tard' : 'plus tôt'}`);
  } catch (err) {
    toast(err.message || 'Échec du déplacement', true);
  } finally {
    busy.delete(e.of);
    refreshAll(e.of);
  }
}

async function moveEntry(id, date) {
  const e = agenda.get(id);
  if (!e || e.date === date || busy.has(id)) return;
  if (sending.has(e.of)) { toast(`Envoi à « ${CONFIG.calendarName} » en cours, réessaie dans un instant`, true); return; }
  busy.add(id);
  try {
    if (e.eventId && useGoogle()) await cal.moveEvent(e.eventId, date);
    agenda.put({ ...e, date });
    toast(`Déplacé au ${short(date)}`);
  } catch (err) {
    toast(err.message || 'Échec du déplacement', true);
  } finally {
    busy.delete(id);
    refreshAll(id);
  }
}

// Retire une entrée du calendrier ; season : avec tous les autres épisodes de sa saison.
function removeEntry(id, { season = false } = {}) {
  const e = agenda.get(id);
  if (!e) return;
  return removeEntries(season && e.of ? agenda.forItem(e.of) : [e], season && e.of ? e.of : id);
}

// Retire des entrées (une sortie, ou des épisodes) ; key : ce qui est marqué occupé pendant ce temps.
async function removeEntries(list, key) {
  if (!list.length || busy.has(key)) return;
  if (list.some(x => sending.has(x.of))) { toast(`Envoi à « ${CONFIG.calendarName} » en cours, réessaie dans un instant`, true); return; }
  const google = list.some(e => e.eventId) && useGoogle();
  const e = list[0];
  const what = list.length > 1 ? `les ${list.length} dates de « ${e.title} »` : `« ${e.title}${e.ep ? ' ' + agenda.code(e) : ''} »`;
  if (!confirm(`Retirer ${what} de ton calendrier${google ? ' et de Google Agenda' : ''} ?`)) return;
  busy.add(key);
  refreshAll(key);
  try {
    await pool(list, PARALLEL, async x => {
      if (x.eventId && google) {
        // Déjà supprimé dans Google Agenda : rien à faire de ce côté.
        try { await cal.removeEvent(x.eventId); } catch (err) { if (err.status !== 404) throw err; }
      }
      agenda.remove(x.id);
    });
    toast('Retiré de ton calendrier');
  } catch (err) {
    toast(err.message || 'Échec du retrait', true);
  } finally {
    busy.delete(key);
    refreshAll(key);
    renderAccount();
  }
}

// Bouton de la carte : ajoute à la date de sortie (une saison diffusée en plusieurs fois : la fenêtre qui
// propose ses épisodes), ou retire (tous ses épisodes).
function onAdd(it) {
  const entries = agenda.forItem(it.id);
  if (entries.length) removeEntries(entries, it.id);
  else if (agenda.episodeGroups(it).length) openDialog({ item: it });
  else addEntry(it, it.date);
}

// Remet le calendrier d'accord avec Google Agenda : sorties ajoutées depuis un autre appareil, déplacées ou
// supprimées directement dans Google Agenda. Une sortie en cours d'ajout ou de retrait garde son état.
// Ce qui n'était que sur cet appareil est ensuite envoyé à Google.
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
    agenda.mergeRemote(remote, since, id => locked(agenda.get(id) || { id }));
    await pushPending(since);
  } catch { /* on garde ce que l'on sait */ }
  render(true);
  renderCalendar();
}
// Connexion disponible (au chargement, ou au retour de la page Google) : le bouton du compte, puis la relecture.
cal.whenConnected(() => { renderAccount(); syncAdded(); });

// Envoie à Google Agenda les entrées qui n'y sont pas encore : ajoutées sans connexion, ou dont l'envoi a été
// interrompu (appli fermée, réseau coupé). since : date depuis laquelle l'agenda vient d'être relu en entier
// (ce qui n'y était pas n'a pas besoin d'y être cherché) ; sinon, une demande par saison pour les épisodes.
// Un épisode créé dans Google juste avant la fermeture, sans que l'appli ait pu noter son eventId, y est
// retrouvé : il n'est pas recréé.
let pushing = null;
function pushPending(since) {
  pushing ??= (async () => {
    const byId = new Map((data?.items || []).map(it => [it.id, it]));
    const todo = agenda.all().filter(e => !e.eventId && !locked(e));
    const seasons = new Map();
    const none = new Map();
    const knownFor = e => {
      if (since && e.date >= since) return none;
      if (!e.of) return undefined; // une recherche pour cette sortie seule
      if (!seasons.has(e.of)) seasons.set(e.of, cal.eventsOf(e.of));
      return seasons.get(e.of);
    };
    try {
      await pool(todo, PARALLEL, async e => {
        const eventId = await cal.addEvent(e, byId.get(e.of || e.id), { known: await knownFor(e) });
        if (agenda.get(e.id)) agenda.put({ ...agenda.get(e.id), eventId });
      });
    } finally {
      pushing = null;
    }
  })();
  return pushing;
}
// Réseau revenu, ou retour sur l'appli : on termine les envois interrompus (sans ouvrir la fenêtre Google).
function retryPending() {
  if (!useGoogle() || !cal.isConnected() || !agenda.all().some(e => !e.eventId)) return;
  pushPending().catch(() => {}).finally(() => { render(true); renderCalendar(); });
}
addEventListener('online', retryPending);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') retryPending(); });

function renderAccount() {
  const b = $('#account');
  if (!cal.apiMode()) { b.hidden = true; return; }
  b.hidden = false;
  const on = cal.isConnected() || cal.hasConsented();
  b.textContent = on ? 'Agenda connecté' : 'Connecter Google Agenda';
  b.classList.toggle('on', on);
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
  else if (t.id === 'more') $('#panel').hidden = !$('#panel').hidden;
  else if (t.id === 'reset') { $('#q').value = ''; setFilters({ ...DEFAULT_FILTERS }); }
  else if (t.dataset.view) setView(t.dataset.view);
  else if (t.id === 'account') {
    // Déjà autorisé mais connexion expirée : le clic reconnecte (et relit l'agenda).
    if (cal.isConnected()) {
      if (confirm('Déconnecter Google Agenda ? Les sorties déjà ajoutées restent dans ton agenda.')) { cal.disconnect(); renderAccount(); }
    } else {
      cal.connect().then(() => toast('Google Agenda connecté'), err => toast(err.message, true)).finally(renderAccount);
    }
  } else if (t.dataset.toggle !== undefined || t.dataset.add !== undefined || t.dataset.adddate !== undefined) {
    const id = t.closest('.card').dataset.id;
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
$('#q').addEventListener('input', e => {
  filters.q = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(render, 150);
});
$('#onlyAdded').addEventListener('change', e => setFilters({ onlyAdded: e.target.checked }));
$('#frOnly').checked = frOnly;
$('#frOnly').addEventListener('change', e => {
  frOnly = e.target.checked;
  save(K_FRONLY, frOnly);
  render();
  if (view === 'cal') renderCalendar();
});

function setView(v) {
  view = v;
  for (const b of document.querySelectorAll('#view [data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === v));
  $('#filters').hidden = v !== 'list';
  $('#searchbar').hidden = v !== 'list';
  $('#list').hidden = v !== 'list';
  $('#cal').hidden = v !== 'cal';
  $('#draw').hidden = v !== 'draw';
  if (v === 'cal') renderCalendar(); else if (v === 'draw') showDraw(); else render();
  window.scrollTo(0, 0);
}

// ---------- En-tête : filtres repliés pendant qu'on fait défiler la liste ----------
// Vers le bas, les filtres se replient (plus de place sur un téléphone), la recherche reste ; en remontant, ils reviennent.
// L'en-tête est fixe : body garde la place de l'en-tête déplié (--head), mesurée seulement quand il est
// déplié et immobile, pour que la liste ne saute pas pendant l'animation.
const head = $('.top');
let animating = false;
function measureHead() {
  if (!head.classList.contains('compact') && !animating) document.body.style.setProperty('--head', head.offsetHeight + 'px');
}
new ResizeObserver(measureHead).observe(head);
$('.fold').addEventListener('transitionend', e => {
  if (e.propertyName !== 'grid-template-rows') return;
  animating = false;
  measureHead();
});
function setCompact(on) {
  if (head.classList.contains('compact') === on) return;
  animating = matchMedia('(prefers-reduced-motion: no-preference)').matches;
  head.classList.toggle('compact', on);
}
let lastY = scrollY, ticking = false;
addEventListener('scroll', () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    ticking = false;
    const y = scrollY;
    // Près du haut, en saisie dans la recherche, ou hors de la liste : filtres visibles.
    if (y < 80 || view !== 'list' || document.activeElement === $('#q')) { setCompact(false); lastY = y; return; }
    if (Math.abs(y - lastY) < 8) return; // petits mouvements du doigt : on ne bouge pas
    setCompact(y > lastY);
    lastY = y;
  });
}, { passive: true });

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
initDraw({ add: item => openDialog({ item, date: today() }) });
renderAccount();
cal.preload()?.catch(() => {});
dataReady = loadData();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// Vue « Mon calendrier » : le mois, les sorties de chaque jour, et une recherche pour en ajouter à la date voulue
// (clic sur un résultat, ou glisser-déposer sur un jour). Les sorties déjà au calendrier se déplacent aussi en
// les glissant sur un autre jour.
//
// Ne fait pas les ajouts elle-même : elle appelle les actions de main.js (ctx), qui s'occupent aussi de Google.
import { PLATFORMS, platInfo } from './platforms.js';
import { esc, today, addDays, daysBetween, fold, load, save } from './util.js';
import * as agenda from './agenda.js';

const $ = sel => document.querySelector(sel);
const POSTER = 'https://image.tmdb.org/t/p/w92';
const MONTH_FMT = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
const DAY_FMT = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const SHORT_FMT = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const WD_FMT = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });
const POSTER_BIG = 'https://image.tmdb.org/t/p/w185';
const fmt = (f, iso) => f.format(new Date(iso + 'T12:00:00'));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

let ctx = null;
let month = today().slice(0, 7); // AAAA-MM affiché (mode mois)
let selected = today(); // jour choisi ; en mode semaine, la semaine qui le contient
// Affichage : 'month' (grille du mois), 'week' (les 7 jours de la semaine), 'day' (un jour). Mémorisé.
const K_MODE = 'sorties.calMode';
let mode = ['month', 'week', 'day'].includes(load(K_MODE, 'month')) ? load(K_MODE, 'month') : 'month';
const monday = d => addDays(d, -((new Date(d + 'T12:00:00').getDay() + 6) % 7));
// Sorties d'un jour : par titre, les épisodes d'une même série dans l'ordre.
const byTitle = (a, b) => a.title.localeCompare(b.title, 'fr') || (a.ep?.[0] || 0) - (b.ep?.[0] || 0);

// ctx : { items() : toutes les sorties ; add(item | entrée manuelle, date) ; addEpisodes(item, [{ g, date }]) ;
//         move(id, date) ; moveSeason(id, date) : décale toute la saison d'autant ; remove(id, { season }) ;
//         needsClick() : vrai si l'action doit venir d'un clic (fenêtre Google à ouvrir) }
export function initCalendar(context) {
  ctx = context;
  $('#calq').addEventListener('input', () => { showResults(true); renderResults(); });
  $('#calq').addEventListener('focus', () => showResults(true));
  $('#calq').addEventListener('keydown', e => { if (e.key === 'Escape') showResults(false); });
  // Un clic ailleurs que dans la recherche referme les résultats (ils passent par-dessus le calendrier).
  document.addEventListener('click', e => { if (!e.target.closest('.calsearch')) showResults(false); });
  $('#cal').addEventListener('click', onClick);
  $('#cal').addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const day = e.target.closest?.('.day');
    const open = e.target.matches?.('[data-open]') && e.target;
    const goday = e.target.matches?.('[data-goday]') && e.target;
    if (open) { e.preventDefault(); openSheet(open.dataset.open); }
    else if (goday) { e.preventDefault(); setMode('day', goday.dataset.goday); }
    else if (day) { e.preventDefault(); select(day.dataset.date); }
  });
  setupDrag();
  setupDialog();
  setupSheet();
  setupSwipe($('#grid'));
  setupSwipe($('#period'));
}

export function renderCalendar() {
  if (!ctx) return;
  renderView();
  renderResults();
}

// Tout sauf les résultats de recherche.
function renderView() {
  for (const b of document.querySelectorAll('#calMode [data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  const isMonth = mode === 'month';
  $('#cal').classList.toggle('month', isMonth);
  for (const id of ['#grid', '#calDay', '#calList']) $(id).hidden = !isMonth;
  $('#period').hidden = isMonth;
  // « À venir » : affiché ou non par la feuille de style (en semaine et en jour, sur grand écran seulement).
  if (isMonth) { renderGrid(); renderDay(); } else renderPeriod();
  renderNext();
}

function setMode(m, date = selected) {
  mode = m;
  save(K_MODE, m);
  selected = date;
  month = date.slice(0, 7);
  renderView();
}

function select(date) {
  selected = date;
  if (date.slice(0, 7) !== month) month = date.slice(0, 7);
  renderView();
}

// ---------- Mois ----------
function renderGrid() {
  $('#month').textContent = cap(MONTH_FMT.format(new Date(month + '-15T12:00:00')));
  const first = month + '-01';
  const weekday = (new Date(first + 'T12:00:00').getDay() + 6) % 7; // lundi = 0
  const start = addDays(first, -weekday);
  const t = today();
  const byDay = new Map();
  for (const e of agenda.all()) byDay.set(e.date, [...(byDay.get(e.date) || []), e]);
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i);
    if (i === 35 && d.slice(0, 7) !== month) break; // 5 semaines suffisent
    const list = (byDay.get(d) || []).sort(byTitle);
    const cls = ['day', d.slice(0, 7) !== month && 'out', d === t && 'today', d === selected && 'sel', list.length && 'has'].filter(Boolean).join(' ');
    cells.push(`<div class="${cls}" data-date="${d}" role="button" tabindex="0" aria-label="${esc(fmt(DAY_FMT, d))}${list.length ? `, ${list.length} sortie${list.length > 1 ? 's' : ''}` : ''}">
      <span class="num">${+d.slice(8)}</span>
      ${list.slice(0, 3).map(e => { const c = agenda.code(e); return `<span class="ev" draggable="true" data-entry="${esc(e.id)}" style="--c:${platInfo(e.platform).color}" title="${esc(e.title + (c ? ' ' + c : ''))}"><span class="t">${esc(e.title)}</span>${c ? `<b>${esc(c)}</b>` : ''}</span>`; }).join('')}
      ${list.length > 3 ? `<span class="plus">+${list.length - 3}</span>` : ''}
    </div>`);
  }
  $('#grid').innerHTML = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'].map(d => `<span class="wd">${d}</span>`).join('') + cells.join('');
}

// ---------- Jour choisi ----------
function renderDay() {
  const list = agenda.onDay(selected).sort(byTitle);
  const t = today();
  $('#calDay').textContent = selected === t ? 'Aujourd’hui' : cap(fmt(DAY_FMT, selected));
  $('#calList').innerHTML = list.length ? list.map(e => row(e, false)).join('')
    : `<p class="hint">Rien ce jour-là. Cherche une sortie ci-dessus pour l’ajouter${matchMedia('(pointer: fine)').matches ? ', ou glisse-la sur un jour' : ''}.</p>`;
}

// ---------- Semaine et jour : les jours les uns sous les autres, avec leurs sorties ----------
function renderPeriod() {
  const t = today();
  const days = mode === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(monday(selected), i)) : [selected];
  if (mode === 'week') {
    const [a, b] = [days[0], days[6]];
    const sameMonth = a.slice(0, 7) === b.slice(0, 7);
    $('#month').textContent = `${sameMonth ? +a.slice(8) : fmt(SHORT_FMT, a)} – ${fmt(SHORT_FMT, b)} ${b.slice(0, 4)}`;
  } else {
    $('#month').textContent = cap(fmt(DAY_FMT, selected));
  }
  $('#period').innerHTML = days.map(d => {
    const list = agenda.onDay(d).sort(byTitle);
    const label = mode === 'week' ? cap(fmt(DAY_FMT, d)) : (d === t ? 'Aujourd’hui' : '');
    // En semaine, le titre du jour ouvre ce jour.
    const head = mode === 'week'
      ? `<h2 data-goday="${d}" role="button" tabindex="0">${esc(label)}${d === t ? ' <em>Aujourd’hui</em>' : ''} <small>${list.length || ''}</small></h2>`
      : (label ? `<h2>${esc(label)}</h2>` : '');
    const empty = mode === 'day'
      ? `<p class="hint">Rien ce jour-là. Cherche une sortie ci-dessus pour l’ajouter${matchMedia('(pointer: fine)').matches ? ', ou glisse-la ici' : ''}.</p>`
      : '<p class="none">—</p>';
    return `<section class="pday dropzone${d === t ? ' today' : ''}" data-date="${d}">${head}
      ${list.length ? `<div class="clist">${list.map(e => row(e, false)).join('')}</div>` : empty}</section>`;
  }).join('');
}

// Une sortie du calendrier ; un clic dessus ouvre sa fiche (où sont « Changer la date » et « Retirer »).
// withDate : la date en tête (liste « À venir »).
function row(e, withDate) {
  const it = itemOf(e);
  const orig = origDate(e, it);
  const moved = orig && orig !== e.date ? `Sortie le ${fmt(SHORT_FMT, orig)}` : '';
  const meta = [e.ep ? agenda.epLabel(e) : it?.label, e.network, moved, e.eventId ? '' : 'Sur cet appareil'].filter(Boolean).map(esc).join(' · ');
  const p = platInfo(e.platform);
  const c = agenda.code(e);
  return `<div class="crow" data-entry="${esc(e.id)}" data-open="${esc(e.id)}" draggable="true" role="button" tabindex="0">
    ${withDate ? `<span class="when"><b>${esc(fmt(WD_FMT, e.date))}</b>${+e.date.slice(8)}</span>` : ''}
    ${thumb(e)}
    <span class="txt"><span class="tags"><span class="badge" style="--c:${p.color}">${esc(p.label)}</span>${c ? `<span class="code">${esc(c)}</span>` : ''}</span>
      <strong>${esc(e.title)}</strong>${meta ? `<span class="meta">${meta}${track(e)}</span>` : ''}</span>
  </div>`;
}
// La sortie de la liste d'une entrée (pour un épisode, sa saison).
const itemOf = e => e && ctx.items().find(it => it.id === (e.of || e.id));
// Date de sortie d'une entrée : celle de son premier épisode pour un épisode.
const origDate = (e, it) => (e.ep ? it?.eps?.[e.ep[0] - 1] : it?.date) || null;

// Où en est la saison : épisodes d'avant, ceux du jour (en jaune), ceux d'après.
function track(e) {
  if (!e.ep || !e.epTotal || e.epTotal > 30) return '';
  const [a, b] = e.ep;
  const seg = Array.from({ length: e.epTotal }, (_, i) => `<i class="${i + 1 < a ? 'done' : i + 1 <= b ? 'now' : ''}"></i>`).join('');
  return `<span class="track" aria-hidden="true">${seg}</span>`;
}

// ---------- À venir : les prochaines sorties du calendrier, sans avoir à parcourir les mois ----------
const NEXT_MAX = 30;
function renderNext() {
  const t = today();
  const week = addDays(t, 6);
  const list = agenda.all().filter(e => e.date >= t).sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, 'fr'));
  if (!list.length) {
    $('#calNext').innerHTML = `<h2>À venir</h2><p class="hint">Rien de prévu. Ajoute des sorties depuis la liste ou avec la recherche ci-dessus.</p>`;
    return;
  }
  const soon = list.filter(e => e.date <= week);
  const later = list.filter(e => e.date > week).slice(0, Math.max(0, NEXT_MAX - soon.length));
  const rest = list.length - soon.length - later.length;
  $('#calNext').innerHTML =
    (soon.length ? `<h2>Cette semaine <small>${soon.length}</small></h2><div class="clist">${soon.map(e => row(e, true)).join('')}</div>` : '') +
    (later.length ? `<h2>Plus tard <small>${list.length - soon.length}</small></h2><div class="clist">${later.map(e => row(e, true)).join('')}</div>` : '') +
    (rest > 0 ? `<p class="hint">Et ${rest} autre${rest > 1 ? 's' : ''} : parcours les mois pour les voir.</p>` : '');
}

// ---------- Fiche d'une sortie du calendrier ----------
// Pour un épisode : la saison telle qu'elle est au calendrier, et le choix de retirer ou déplacer cet épisode
// seul ou toute la saison (sheetScope).
let sheetScope = 'one';
export function openSheet(id, scope = 'one') {
  const e = agenda.get(id);
  if (!e) return;
  const it = itemOf(e);
  const p = platInfo(e.platform);
  const img = e.poster ? POSTER_BIG + e.poster : (it?.poster ? POSTER_BIG + it.poster : e.posterUrl || it?.posterUrl);
  const season = e.ep ? [e.season ? `Saison ${e.season}` : it?.label, agenda.epLabel(e)].filter(Boolean).join(' · ') : '';
  const meta = [e.ep ? '' : it?.label, e.network, it?.genres?.slice(0, 3).join(', ')].filter(Boolean).map(esc).join(' · ');
  const now = (it?.now || []).filter(n => n !== p.label);
  const orig = origDate(e, it);
  const moved = orig && orig !== e.date ? ` · sortie le ${fmt(SHORT_FMT, orig)}` : '';
  const c = agenda.code(e);
  const eps = e.of ? agenda.forItem(e.of) : [];
  const missing = it && e.of ? agenda.episodeGroups(it).filter(g => g.date && !agenda.get(`${e.of}-e${g.from}`)).length : 0;
  sheetScope = eps.length > 1 ? scope : 'one';
  const t = today();
  $('#sheetBody').innerHTML = `
    <div class="shead">
      ${img ? `<img src="${esc(img)}" alt="">` : `<span class="noimg">${e.kind === 'film' ? '🎬' : '📺'}</span>`}
      <div class="txt"><span class="tags"><span class="badge" style="--c:${p.color}">${esc(p.label)}</span>${c && !e.ep ? `<span class="code">${esc(c)}</span>` : ''}</span>
        <h3 id="sheetTitle">${esc(e.title)}</h3>${season ? `<span class="season">${esc(season)}</span>` : ''}${meta ? `<span class="meta">${meta}</span>` : ''}</div>
      <button class="x" data-close aria-label="Fermer">×</button>
    </div>
    <p class="sdate">📅 ${esc(cap(fmt(DAY_FMT, e.date)))}${esc(moved)}${e.eventId ? '' : ' · sur cet appareil'}</p>
    ${eps.length > 1 || missing ? `<div class="eplist sseason">
      <div class="legend"><span>La saison dans ton calendrier</span>${missing ? `<button class="link" data-addeps="${esc(e.of)}">Ajouter les ${missing} autre${missing > 1 ? 's' : ''}</button>` : ''}</div>
      ${eps.map((x, i) => `<button class="ep${x.id === e.id ? ' cur' : x.date < t ? ' past' : ''}" data-open="${esc(x.id)}"${x.id === e.id ? ' aria-current="true"' : ''}>
        <b>${esc(agenda.epRange(x.ep))}</b><span>${esc(fmt(WD_FMT, x.date))} ${esc(fmt(SHORT_FMT, x.date))}</span>
        <small>${x.id === e.id ? 'Celui-ci' : x.date < t ? 'Passé' : x.ep[1] === x.epTotal ? 'Dernier' : ''}</small></button>`).join('')}
    </div>` : ''}
    ${it?.original ? `<p class="orig">${esc(it.original)}</p>` : ''}
    ${it ? `<p>${esc(it.overview || 'Pas encore de résumé.')}</p>` : '<p class="hint">Sortie ajoutée à la main.</p>'}
    ${now.length ? `<p class="now">Disponible sur ${now.map(esc).join(', ')}</p>` : ''}
    ${it ? `<p class="links">${it.runtime ? `${Math.floor(it.runtime / 60)} h ${String(it.runtime % 60).padStart(2, '0')} · ` : ''}${it.trailer ? `<a href="https://www.youtube.com/watch?v=${encodeURIComponent(it.trailer)}" target="_blank" rel="noopener">▶ Bande-annonce</a> · ` : ''}<a href="${esc(it.url)}" target="_blank" rel="noopener">Voir la fiche</a></p>` : ''}
    ${eps.length > 1 ? `<p class="scopel">Retirer ou changer la date de</p>
    <div class="seg scope" role="group" aria-label="Retirer ou changer la date de">
      <button data-scope="one" aria-pressed="${sheetScope === 'one'}">Cet épisode</button><button data-scope="season" aria-pressed="${sheetScope === 'season'}">Toute la saison</button>
    </div>` : ''}
    <div class="actions">
      <button class="btn" data-remove="${esc(id)}">Retirer</button>
      <button class="btn primary" data-move="${esc(id)}">Changer la date</button>
    </div>`;
  if (!$('#sheet').open) $('#sheet').showModal();
}

function setupSheet() {
  const sheet = $('#sheet');
  sheet.addEventListener('click', e => {
    if (e.target === sheet || e.target.closest('[data-close]')) return sheet.close();
    const move = e.target.closest('[data-move]');
    const rm = e.target.closest('[data-remove]');
    const scope = e.target.closest('[data-scope]');
    const open = e.target.closest('[data-open]');
    const addeps = e.target.closest('[data-addeps]');
    const season = sheetScope === 'season';
    if (scope) {
      sheetScope = scope.dataset.scope;
      for (const b of sheet.querySelectorAll('[data-scope]')) b.setAttribute('aria-pressed', String(b === scope));
    }
    if (open) openSheet(open.dataset.open, sheetScope);
    if (addeps) { sheet.close(); openDialog({ item: ctx.items().find(it => it.id === addeps.dataset.addeps) }); }
    if (move) { sheet.close(); openDialog({ entry: agenda.get(move.dataset.move), season }); }
    if (rm) { sheet.close(); ctx.remove(rm.dataset.remove, { season }); }
  });
}

// ---------- Glisser le doigt : mois, semaine ou jour suivant ou précédent ----------
function setupSwipe(grid) {
  let start = null;
  grid.addEventListener('touchstart', e => {
    const t = e.touches[0];
    start = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, at: Date.now() } : null;
  }, { passive: true });
  grid.addEventListener('touchend', e => {
    if (!start) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x, dy = t.clientY - start.y;
    start = null;
    // Un geste franc et plutôt horizontal ; un défilement vertical de la page ne change pas de mois.
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    shift(dx < 0 ? 1 : -1);
  }, { passive: true });
}

function thumb(x) {
  const img = x.poster ? POSTER + x.poster : x.posterUrl;
  return img ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<span class="noimg">${x.kind === 'film' ? '🎬' : '📺'}</span>`;
}

// ---------- Recherche ----------
const showResults = on => $('.calsearch').classList.toggle('closed', !on);

function renderResults() {
  const raw = $('#calq').value.trim();
  const q = fold(raw);
  if (q.length < 2) { $('#calres').innerHTML = ''; return; }
  const t = today();
  const found = ctx.items()
    .filter(it => fold(it.title).includes(q) || fold(it.original).includes(q))
    .sort((a, b) => (fold(b.title).startsWith(q) - fold(a.title).startsWith(q)) || b.popularity - a.popularity)
    .slice(0, 12);
  $('#calres').innerHTML = found.map(it => {
    const es = agenda.forItem(it.id);
    const e = es[0];
    const inCal = !e ? '' : e.ep ? `${es.length > 1 ? `${es.length} dates` : agenda.epRange(e.ep)} dans ton calendrier` : `Dans ton calendrier le ${fmt(SHORT_FMT, e.date)}`;
    const when = `${it.date < t ? 'Sorti' : 'Sort'} le ${fmt(SHORT_FMT, it.date)}`;
    const meta = [it.label, it.network, when].filter(Boolean).map(esc).join(' · ');
    return `<button class="res" data-item="${esc(it.id)}" draggable="true">
      ${thumb(it)}
      <span class="txt"><span class="badge" style="--c:${platInfo(it.platform).color}">${esc(platInfo(it.platform).label)}</span>
        <strong>${esc(it.title)}</strong><span class="meta">${meta}</span>
        ${inCal ? `<span class="in">${esc(inCal)}</span>` : ''}</span>
    </button>`;
  }).join('') + `<button class="res manual" data-manual><span class="noimg">＋</span><span class="txt"><strong>Ajouter « ${esc(raw)} » à la main</strong>
    <span class="meta">${found.length ? 'Ce n’est pas dans la liste ?' : 'Introuvable dans les sorties de l’appli.'} Choisis la date et la plateforme.</span></span></button>`;
}

// ---------- Clics ----------
function onClick(e) {
  const t = e.target;
  if (t.closest('#prevMonth')) return shift(-1);
  if (t.closest('#nextMonth')) return shift(1);
  if (t.closest('#todayMonth')) return select(today());
  const m = t.closest('[data-mode]');
  if (m) return setMode(m.dataset.mode);
  const goday = t.closest('[data-goday]');
  if (goday) return setMode('day', goday.dataset.goday);
  const move = t.closest('[data-move]');
  if (move) return openDialog({ entry: agenda.get(move.dataset.move) });
  const rm = t.closest('[data-remove]');
  if (rm) return ctx.remove(rm.dataset.remove);
  const res = t.closest('[data-item]');
  if (res) {
    showResults(false);
    const it = ctx.items().find(x => x.id === res.dataset.item);
    // Une saison diffusée en plusieurs fois s'ajoute aux dates de ses épisodes ; le reste, au jour choisi.
    return openDialog({ item: it, date: agenda.episodeGroups(it).length && !agenda.get(it.id) ? undefined : selected });
  }
  if (t.closest('[data-manual]')) {
    showResults(false);
    return openDialog({ manual: $('#calq').value.trim(), date: selected });
  }
  const open = t.closest('[data-open]');
  if (open) return openSheet(open.dataset.open);
  // Titre dans une case du mois (ordinateur) : sa fiche. Sur téléphone ce sont des pastilles, le clic choisit le jour.
  const ev = t.closest('.ev');
  if (ev && matchMedia('(min-width: 561px)').matches) { select(ev.closest('.day').dataset.date); return openSheet(ev.dataset.entry); }
  const day = t.closest('.day');
  if (day) return select(day.dataset.date);
}

// Mois, semaine ou jour suivant (n = 1) ou précédent (n = -1).
function shift(n) {
  if (mode === 'month') {
    const d = new Date(month + '-15T12:00:00');
    d.setMonth(d.getMonth() + n);
    month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    renderGrid();
  } else {
    selected = addDays(selected, n * (mode === 'week' ? 7 : 1));
    month = selected.slice(0, 7);
    renderPeriod();
  }
  // Petit glissement dans le sens du changement.
  const grid = $(mode === 'month' ? '#grid' : '#period');
  grid.classList.remove('from-left', 'from-right');
  void grid.offsetWidth;
  grid.classList.add(n > 0 ? 'from-right' : 'from-left');
}

// ---------- Glisser-déposer (souris) ----------
function setupDrag() {
  const cal = $('#cal');
  cal.addEventListener('dragstart', e => {
    const src = e.target.closest?.('[data-item], [data-entry]');
    if (!src) return;
    const what = src.dataset.item ? `item:${src.dataset.item}` : `entry:${src.dataset.entry}`;
    e.dataTransfer.setData('text/plain', what);
    e.dataTransfer.effectAllowed = 'copyMove';
    cal.classList.add('dragging');
    // Après le début du glisser (sinon le navigateur l'annule) : la liste s'efface pour laisser voir le mois.
    if (src.dataset.item) setTimeout(() => cal.classList.add('dragging-res'));
  });
  cal.addEventListener('dragend', () => { cal.classList.remove('dragging', 'dragging-res'); clearOver(); });
  cal.addEventListener('dragover', e => {
    const day = e.target.closest?.('.day, .dropzone');
    if (!day) return;
    e.preventDefault();
    if (!day.classList.contains('over')) { clearOver(); day.classList.add('over'); }
  });
  cal.addEventListener('drop', e => {
    const day = e.target.closest?.('.day, .dropzone');
    clearOver();
    if (!day) return;
    e.preventDefault();
    const [kind, ...rest] = e.dataTransfer.getData('text/plain').split(':');
    const id = rest.join(':');
    const date = day.dataset.date;
    selected = date;
    if (kind === 'item') {
      showResults(false);
      const it = ctx.items().find(x => x.id === id);
      if (!it) return;
      // Un dépôt n'est pas un clic : s'il faut rouvrir la fenêtre Google, on passe par la fenêtre de confirmation.
      // Une saison diffusée en plusieurs fois : la fenêtre propose ses épisodes, le premier au jour choisi.
      if (ctx.needsClick() || (agenda.episodeGroups(it).length && !agenda.has(it.id))) openDialog({ item: it, date }); else ctx.add(it, date);
    } else if (kind === 'entry' && agenda.get(id) && agenda.get(id).date !== date) {
      if (ctx.needsClick()) openDialog({ entry: agenda.get(id), date }); else ctx.move(id, date);
    } else renderCalendar();
  });
}
function clearOver() { document.querySelectorAll('.over').forEach(d => d.classList.remove('over')); }

// ---------- Fenêtre d'ajout / de changement de date ----------
// Ouverte aussi depuis la liste des sorties (« Ajouter à une autre date »).
// Pour une saison diffusée en plusieurs fois (pas encore au calendrier, ou seulement en partie) : ses épisodes,
// chacun à sa date ; changer la date du premier décale les autres d'autant.
// season : changement de date d'un épisode qui décale toute sa saison.
let pending = null;
export function openDialog({ item, entry, manual, date, season = false }) {
  if (!ctx) return;
  const dlg = $('#dlg');
  const isManual = manual !== undefined;
  const base = entry || item;
  const groups = item && !agenda.get(item.id) ? agenda.episodeGroups(item) : [];
  const eps = groups.some(g => g.date) ? { groups, first: groups.find(g => g.date).date } : null;
  pending = { item, entry, isManual, eps, season: season && !!entry?.of };
  $('#dlgHead').textContent = pending.season ? 'Décaler la saison' : entry ? 'Changer la date' : 'Ajouter au calendrier';
  $('#dlgWhat').hidden = isManual;
  $('#dlgManual').hidden = !isManual;
  // Champs cachés désactivés : sinon le titre obligatoire, vide, bloque l'envoi.
  for (const el of $('#dlgManual').querySelectorAll('input, select')) el.disabled = !isManual;
  if (isManual) {
    $('#dlgName').value = manual;
    $('#dlgKind').value = 'serie';
    $('#dlgPlat').value = 'netflix';
  } else {
    const p = platInfo(base.platform);
    const c = entry ? agenda.code(entry) : '';
    const sub = eps ? epSummary(item, eps) : entry?.ep && !pending.season ? agenda.epLabel(entry) : '';
    $('#dlgWhat').innerHTML = `${thumb(base)}<span class="txt"><span class="tags"><span class="badge" style="--c:${p.color}">${esc(p.label)}</span>${c ? `<span class="code">${esc(c)}</span>` : ''}</span><strong>${esc(base.title)}</strong>${sub ? `<span class="meta">${esc(sub)}</span>` : ''}</span>`;
  }
  const already = item && agenda.get(item.id);
  const start = date || entry?.date || (eps ? eps.first : item?.date) || today();
  $('#dlgDate').value = start;
  $('#dlgDateLbl').textContent = eps ? 'Premier épisode le' : 'Date';
  // Raccourcis : aujourd'hui, le jour choisi dans le calendrier, la date de sortie.
  const releaseDate = eps ? eps.first : entry ? origDate(entry, itemOf(entry)) : item?.date;
  const quick = [['Aujourd’hui', today()], ['Jour choisi', selected], ['Date de sortie', releaseDate]]
    .filter(([, d], i, all) => d && all.findIndex(([, x]) => x === d) === i);
  $('#dlgQuick').innerHTML = quick.map(([l, d]) => `<button type="button" class="chip" data-date="${d}">${l} · ${esc(fmt(SHORT_FMT, d))}</button>`).join('');
  $('#dlgEps').hidden = !eps;
  $('#dlgChoice').hidden = true;
  if (eps) {
    const inCal = g => !!agenda.get(`${item.id}-e${g.from}`);
    // Rien encore au calendrier : tout est coché, avec le choix « tous » ou « le premier ».
    const fresh = !groups.some(inCal);
    $('#dlgChoice').hidden = !fresh;
    $('#dlgEpList').innerHTML = groups.map((g, i) => `<label class="ep${inCal(g) ? ' done' : ''}">
      <input type="checkbox" data-g="${i}" ${g.date && (fresh || !inCal(g)) || inCal(g) ? 'checked' : ''} ${!g.date || inCal(g) ? 'disabled' : ''}>
      <b>${esc(agenda.epRange([g.from, g.to]))}</b><span class="d" data-d="${g.date || ''}"></span><small>${inCal(g) ? 'Déjà ajouté' : !g.date ? 'Date à venir' : g === groups[0] ? 'Premier' : g.to === groups[groups.length - 1].to ? 'Dernier' : ''}</small>
    </label>`).join('');
  }
  updateDialog();
  dlg.showModal();
}

// « Saison 3 · 8 épisodes, un par semaine » ; « … du 9 déc. au 30 déc. » quand le rythme varie.
function epSummary(it, { groups }) {
  const n = it.eps.length;
  const dated = groups.filter(g => g.date).map(g => g.date);
  const weekly = dated.length > 1 && dated.every((d, i) => !i || daysBetween(dated[i - 1], d) === 7);
  const rhythm = weekly ? ', un par semaine' : dated.length > 1 ? `, du ${fmt(SHORT_FMT, dated[0])} au ${fmt(SHORT_FMT, dated[dated.length - 1])}` : '';
  return `${it.season && it.season < 1900 ? `Saison ${it.season}` : it.label} · ${n} épisodes${rhythm}`;
}

// Met à jour la fenêtre selon la date et les épisodes cochés : dates affichées, choix, note et bouton.
function updateDialog() {
  if (!pending) return;
  const { item, entry, eps, season } = pending;
  const date = $('#dlgDate').value;
  if (eps) {
    const shiftBy = /^\d{4}-\d{2}-\d{2}$/.test(date) ? daysBetween(eps.first, date) : 0;
    for (const d of $('#dlgEpList').querySelectorAll('[data-d]')) {
      const iso = d.dataset.d;
      d.textContent = iso ? `${fmt(WD_FMT, addDays(iso, shiftBy))} ${fmt(SHORT_FMT, addDays(iso, shiftBy))}` : '—';
    }
    const dated = eps.groups.filter(g => g.date);
    $('#dlgAllSub').textContent = `${dated.length} dates, jusqu’au ${fmt(SHORT_FMT, addDays(dated[dated.length - 1].date, shiftBy))}`;
    $('#dlgFirstSub').textContent = `Une date : ${fmt(SHORT_FMT, addDays(eps.first, shiftBy))}`;
    const boxes = [...$('#dlgEpList').querySelectorAll('input:not(:disabled)')];
    const on = boxes.filter(b => b.checked);
    const n = on.reduce((s, b) => { const g = eps.groups[b.dataset.g]; return s + g.to - g.from + 1; }, 0);
    const pick = on.length === boxes.length ? 'all' : on.length === 1 && on[0] === boxes[0] ? 'first' : '';
    for (const b of $('#dlgChoice').querySelectorAll('[data-pick]')) b.setAttribute('aria-checked', String(b.dataset.pick === pick));
    $('#dlgNone').textContent = on.length ? 'Tout décocher' : 'Tout cocher';
    $('#dlgOk').textContent = n > 1 ? `Ajouter ${n} épisodes` : n ? 'Ajouter 1 épisode' : 'Ajouter';
    $('#dlgOk').disabled = !n;
    $('#dlgNote').textContent = shiftBy ? `Les épisodes sont décalés de ${Math.abs(shiftBy)} jour${Math.abs(shiftBy) > 1 ? 's' : ''} ${shiftBy > 0 ? 'plus tard' : 'plus tôt'} que leur sortie.` : '';
    return;
  }
  $('#dlgOk').disabled = false;
  const already = item && agenda.get(item.id);
  if (season) {
    const n = agenda.forItem(entry.of).length;
    $('#dlgNote').textContent = `Les ${n} dates de la saison sont décalées d’autant que celle-ci (${agenda.code(entry)}).`;
    $('#dlgOk').textContent = 'Décaler';
  } else {
    $('#dlgNote').textContent = already ? `Déjà dans ton calendrier le ${fmt(SHORT_FMT, already.date)} : elle sera déplacée.` : '';
    $('#dlgOk').textContent = entry || already ? 'Déplacer' : 'Ajouter';
  }
}

function setupDialog() {
  const dlg = $('#dlg');
  $('#dlgPlat').innerHTML = [...PLATFORMS, platInfo('other')].map(p => `<option value="${p.key}">${esc(p.label)}</option>`).join('');
  $('#dlgQuick').addEventListener('click', e => {
    const b = e.target.closest('[data-date]');
    if (b) { $('#dlgDate').value = b.dataset.date; updateDialog(); }
  });
  $('#dlgDate').addEventListener('input', updateDialog);
  $('#dlgEpList').addEventListener('change', updateDialog);
  const boxes = () => [...$('#dlgEpList').querySelectorAll('input:not(:disabled)')];
  $('#dlgChoice').addEventListener('click', e => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    boxes().forEach((x, i) => { x.checked = b.dataset.pick === 'all' || i === 0; });
    updateDialog();
  });
  $('#dlgNone').addEventListener('click', () => {
    const on = boxes().some(x => x.checked);
    boxes().forEach(x => { x.checked = !on; });
    updateDialog();
  });
  $('#dlgCancel').addEventListener('click', () => dlg.close());
  // Clic sur le fond : ferme.
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  $('#dlgForm').addEventListener('submit', e => {
    e.preventDefault();
    const date = $('#dlgDate').value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !pending) return;
    const { item, entry, isManual, eps, season } = pending;
    if (eps) {
      const shiftBy = daysBetween(eps.first, date);
      const list = boxes().filter(b => b.checked).map(b => eps.groups[b.dataset.g]).map(g => ({ g, date: addDays(g.date, shiftBy) }));
      if (!list.length) return;
      pending = null;
      dlg.close();
      selected = list[0].date;
      ctx.addEpisodes(item, list);
      return;
    }
    pending = null;
    dlg.close();
    selected = date;
    if (season) ctx.moveSeason(entry.id, date);
    else if (entry || (item && agenda.get(item.id))) ctx.move((entry || item).id, date);
    else if (item) ctx.add(item, date);
    else if (isManual) {
      const title = $('#dlgName').value.trim();
      if (!title) return;
      ctx.add({ id: 'u' + Date.now().toString(36), title, kind: $('#dlgKind').value, platform: $('#dlgPlat').value, manual: true }, date);
      $('#calq').value = '';
    }
  });
}

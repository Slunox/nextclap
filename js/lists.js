// Listes personnelles de films et séries (« À voir à deux », « Classiques »…), dans lesquelles le Tirage peut piocher.
// Gardées sur l'appareil seulement. Chaque titre y est copié : il reste dans la liste s'il quitte le catalogue.
import { closeOutside, esc, fold, load, save } from './util.js';
import { kindIcon, kindName } from './platforms.js';

const $ = sel => document.querySelector(sel);
const K_LISTS = 'sorties.lists';
const THUMB = 'https://image.tmdb.org/t/p/w92';
const FOUND_MAX = 8;

let ctx = null;
const stored = load(K_LISTS, []);
let lists = Array.isArray(stored) ? stored.filter(l => l && l.id && Array.isArray(l.items)) : [];

export const all = () => lists;
export const get = id => lists.find(l => l.id === id);

// ctx : titles() donne les titres où chercher, changed() prévient que les listes ont changé, created(id) qu'une liste
// vient d'être créée depuis le Tirage, toast(message, erreur).
export function initLists(c) {
  ctx = c;
  const dlg = $('#ldlg');
  closeOutside(dlg);
  dlg.addEventListener('click', onClick);
  dlg.addEventListener('input', e => { if (e.target.id === 'lq') renderFound(); });
  dlg.addEventListener('change', e => { if (e.target.id === 'lrename') rename(e.target); });
  dlg.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    if (e.target.id === 'lname') create();
    else if (e.target.id === 'lrename') e.target.blur();
  });
}

// Même titre, même identifiant, qu'il vienne du catalogue, d'une sortie ou d'une de ses saisons : celui du catalogue.
export function idOf(it) {
  const m = /themoviedb\.org\/(movie|tv)\/(\d+)/.exec(it.url || '');
  return m ? (m[1] === 'movie' ? 'cm' : 'ct') + m[2] : it.id;
}
const copyOf = it => ({
  id: idOf(it), kind: it.kind, title: it.title, genres: it.genres || [], platforms: it.platforms || (it.platform ? [it.platform] : []),
  // L'année d'une saison n'est pas celle de la série : on ne la prend que pour un film.
  ...(it.year || (it.kind === 'film' && it.date) ? { year: it.year || +it.date.slice(0, 4) } : {}),
  ...(it.poster ? { poster: it.poster } : {}), ...(it.vote ? { vote: it.vote } : {}), ...(it.url ? { url: it.url } : {}),
});
const has = (l, id) => l.items.some(x => x.id === id);

function commit(next) {
  if (!save(K_LISTS, next)) { ctx.toast('Impossible d’enregistrer : le stockage de cet appareil est plein ou bloqué.', true); return false; }
  lists = next;
  ctx.changed();
  return true;
}
const patch = (id, fn) => commit(lists.map(l => (l.id === id ? { ...l, ...fn(l) } : l)));
const toggleItem = (id, it) => patch(id, l => ({ items: has(l, it.id) ? l.items.filter(x => x.id !== it.id) : [...l.items, it] }));

export function removeList(id) {
  const l = get(id);
  if (l.items.length && !confirm(`Supprimer la liste « ${l.name} » et ses ${count(l.items.length)} ?`)) return false;
  return commit(lists.filter(x => x.id !== id));
}

// ---------- Fenêtre ----------
// item : titre à ranger dans une ou plusieurs listes ; editing : liste ouverte ; ni l'un ni l'autre : nouvelle liste.
let item = null, editing = null, found = [];

export function openPicker(it) { item = copyOf(it); editing = null; show(); }
export function openEditor(id) { item = null; editing = id; show(); }
export function openNew() { item = null; editing = null; show(); }

function show() {
  render();
  if (!$('#ldlg').open) $('#ldlg').showModal();
  if (!item && !editing) $('#lname').focus();
}

const count = n => `${n} titre${n > 1 ? 's' : ''}`;
const thumb = x => (x.poster ? `<img src="${THUMB + esc(x.poster)}" alt="" loading="lazy">` : `<span class="noimg">${kindIcon(x.kind)}</span>`);
const row = (x, button) => `<div class="lrow">${thumb(x)}<span class="txt"><strong>${esc(x.title)}</strong><span class="meta">${[kindName(x.kind), x.year].filter(Boolean).map(esc).join(' · ')}</span></span>${button}</div>`;
const newField = `<div class="lfield"><input id="lname" maxlength="60" autocomplete="off" placeholder="Nom de la liste" aria-label="Nom de la nouvelle liste"><button class="btn primary" data-lcreate>Créer</button></div>`;
const head = t => `<div class="lhead"><h3 id="ldlgTitle">${t}</h3><button class="x" data-lclose aria-label="Fermer">×</button></div>`;

function render() {
  const body = $('#ldlgBody');
  const l = editing && get(editing);
  if (l) {
    body.innerHTML = `${head('Modifier la liste')}
      <input id="lrename" maxlength="60" autocomplete="off" value="${esc(l.name)}" aria-label="Nom de la liste">
      <input id="lq" type="search" autocomplete="off" placeholder="Ajouter un film ou une série" aria-label="Chercher un titre à ajouter">
      <div id="lscroll"><div id="lfound"></div><div id="litems"></div></div>
      <div class="actions"><button class="btn" data-ldelete>Supprimer la liste</button><button class="btn primary" data-lclose>Terminé</button></div>`;
    renderFound();
    renderItems();
  } else if (item) {
    body.innerHTML = `${head('Ajouter à une liste')}<p class="lwhat">${esc(item.title)}</p>
      ${lists.length ? `<div id="lscroll">${lists.map(x => `<button class="lpick" role="checkbox" aria-checked="${has(x, item.id)}" data-lin="${esc(x.id)}">
        <span>${esc(x.name)}</span><small>${count(x.items.length)}</small><i aria-hidden="true">✓</i></button>`).join('')}</div>` : ''}
      <p class="llabel">Nouvelle liste</p>${newField}
      <div class="actions"><button class="btn" data-lclose>Terminé</button></div>`;
  } else {
    body.innerHTML = `${head('Nouvelle liste')}${newField}<p>Ajoutes-y ensuite des films et séries, puis tire au sort dedans. Tes listes restent sur cet appareil.</p>`;
  }
}

function renderItems() {
  const l = get(editing);
  $('#litems').innerHTML = `<p class="llabel">Dans la liste · ${count(l.items.length)}</p>${l.items.length
    ? l.items.map(x => row(x, `<button class="x" data-lout="${esc(x.id)}" aria-label="Retirer ${esc(x.title)}">×</button>`)).join('')
    : '<p>Encore vide : cherche un titre ci-dessus.</p>'}`;
}

function renderFound() {
  const raw = $('#lq').value.trim(), q = fold(raw), l = get(editing);
  if (q.length < 2) { found = []; $('#lfound').innerHTML = ''; return; }
  const seen = new Set();
  const starts = x => +fold(x.title).startsWith(q);
  found = ctx.titles()
    .filter(x => (fold(x.title).includes(q) || fold(x.original).includes(q)) && !seen.has(idOf(x)) && seen.add(idOf(x)))
    .sort((a, b) => starts(b) - starts(a)).slice(0, FOUND_MAX).map(copyOf);
  $('#lfound').innerHTML = found.map(x => row(x, `<button class="btn ltog" data-ladd="${esc(x.id)}" aria-pressed="${has(l, x.id)}" title="${has(l, x.id) ? 'Retirer de la liste' : 'Ajouter à la liste'}">${has(l, x.id) ? '✓ Ajouté' : 'Ajouter'}</button>`)).join('')
    + `<div class="lmanual"><span>${found.length ? 'Pas dans ces résultats ?' : 'Introuvable dans l’appli.'} Ajouter « ${esc(raw)} » :</span>
      <button class="btn" data-lmanual="film">Film</button><button class="btn" data-lmanual="serie">Série</button></div>`;
}

function rename(input) {
  const name = input.value.trim();
  if (name) patch(editing, () => ({ name })); else input.value = get(editing).name;
}

function create() {
  const name = $('#lname').value.trim();
  if (!name) return $('#lname').focus();
  const id = 'l' + Date.now().toString(36);
  if (!commit([...lists, { id, name, items: item ? [item] : [] }])) return;
  if (!item) { ctx.created(id); editing = id; }
  render();
  $('#lq')?.focus();
}

function onClick(e) {
  const t = e.target.closest('button');
  if (!t) return;
  const d = t.dataset;
  if (d.lclose !== undefined) $('#ldlg').close();
  else if (d.lcreate !== undefined) create();
  else if (d.lin) { if (toggleItem(d.lin, item)) render(); }
  else if (d.ladd) { if (toggleItem(editing, found.find(x => x.id === d.ladd))) { renderFound(); renderItems(); } }
  else if (d.lout) { if (patch(editing, l => ({ items: l.items.filter(x => x.id !== d.lout) }))) { renderFound(); renderItems(); } }
  else if (d.lmanual) {
    const x = { id: 'u' + Date.now().toString(36), kind: d.lmanual, title: $('#lq').value.trim(), genres: [], platforms: [] };
    if (toggleItem(editing, x)) { $('#lq').value = ''; renderFound(); renderItems(); $('#lq').focus(); }
  } else if (d.ldelete !== undefined && removeList(editing)) $('#ldlg').close();
}

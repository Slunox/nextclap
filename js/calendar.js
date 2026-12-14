// Ajout des sorties à Google Agenda.
//
// Avec un identifiant OAuth (CONFIG.googleClientId) : l'utilisateur autorise l'appli une fois, et elle range
// les sorties dans un agenda à part (CONFIG.calendarName) qu'elle crée chez lui. Autorisations demandées :
//  - calendar.app.created : créer cet agenda et gérer ses événements, sans accès au reste de l'agenda ;
//  - calendar.calendarlist.readonly : voir la liste des agendas, pour retrouver « Sorties » depuis un autre
//    appareil (la première autorisation ne le permet pas : chaque appareil en recréait un).
// Le jeton d'accès vient de Google Identity Services, sans serveur. Il dure une heure et il est gardé sur
// l'appareil pendant ce temps ; ensuite, la fenêtre Google s'ouvre et se referme seule au clic suivant.
//
// Sans identifiant : le bouton ouvre Google Agenda avec l'événement prérempli, l'utilisateur l'enregistre.
import { CONFIG } from './config.js';
import { PLATFORMS, platInfo, platformOf } from './platforms.js';
import { addDays, load, save, today } from './util.js';
import { code, epLabel } from './agenda.js';

const SCOPES = [
  'https://www.googleapis.com/auth/calendar.app.created',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
];
const API = 'https://www.googleapis.com/calendar/v3';
const K_CONSENT = 'sorties.googleConsent.v2'; // v2 : depuis l'ajout de la liste des agendas
const K_TOKEN = 'sorties.googleToken';
const K_EMAIL = 'sorties.googleEmail';
// Repère dans la description : retrouve l'agenda même si l'utilisateur l'a renommé.
const MARK = 'Sorties ajoutées depuis l’appli Sorties';

export const apiMode = () => !!CONFIG.googleClientId;

let { token, exp: tokenExp } = load(K_TOKEN, { token: null, exp: 0 });
let gisReady = null;

// Google Identity Services, chargé dès le démarrage : le clic qui ouvre la fenêtre Google doit
// la demander tout de suite, sinon le navigateur la bloque.
export function preload() {
  if (!apiMode() || gisReady) return gisReady;
  gisReady = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = resolve;
    s.onerror = () => { gisReady = null; reject(new Error('Impossible de joindre Google')); };
    document.head.appendChild(s);
  });
  return gisReady;
}

let onConnect = null;
let announced = false;
// fn est appelée une fois par visite, dès que la connexion est disponible.
export function whenConnected(fn) {
  onConnect = fn;
  if (isConnected()) announce();
}
function announce() {
  if (announced) return;
  announced = true;
  setTimeout(() => onConnect?.(), 0);
}

export const isConnected = () => !!token && Date.now() < tokenExp - 60000;
export const hasConsented = () => load(K_CONSENT, false);

function forgetToken() {
  token = null;
  tokenExp = 0;
  save(K_TOKEN, { token: null, exp: 0 });
}

// Jeton d'accès, en demandant l'autorisation si besoin (à appeler depuis un clic).
export async function connect() {
  if (isConnected()) return token;
  await preload();
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: CONFIG.googleClientId,
      scope: SCOPES.join(' '),
      callback: r => {
        if (r.error) { reject(new Error(r.error === 'access_denied' ? 'Accès à l’agenda refusé' : r.error)); return; }
        if (!google.accounts.oauth2.hasGrantedAllScopes(r, ...SCOPES)) {
          save(K_CONSENT, false); // la prochaine fois, Google redemande tout
          reject(new Error('Il faut cocher les deux accès à l’agenda'));
          return;
        }
        token = r.access_token;
        tokenExp = Date.now() + r.expires_in * 1000;
        save(K_TOKEN, { token, exp: tokenExp });
        save(K_CONSENT, true);
        resolve(token);
        announce();
      },
      error_callback: e => reject(new Error(e.type === 'popup_closed' ? 'Fenêtre Google fermée' : 'Connexion Google impossible')),
    });
    // Déjà autorisé : avec l'adresse du compte, la fenêtre se referme seule, sans rien demander.
    const email = load(K_EMAIL, null);
    client.requestAccessToken({ prompt: hasConsented() ? '' : 'consent', ...(email ? { login_hint: email } : {}) });
  });
}

export function disconnect() {
  if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token, () => {});
  forgetToken();
  checkedCal = null;
  announced = false;
  save(K_CONSENT, false);
  save(K_EMAIL, null);
}

// Pendant une relecture sans clic (au chargement), la fenêtre Google ne doit pas s'ouvrir :
// sans jeton valable, on abandonne simplement.
let quiet = false;
function needClick() { const e = new Error('Connexion Google à refaire'); e.needClick = true; return e; }

const wait = ms => new Promise(r => setTimeout(r, ms));
async function api(path, { method = 'GET', body } = {}, retry = true, tries = 0) {
  if (quiet && !isConnected()) throw needClick();
  await connect();
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && retry) { forgetToken(); return api(path, { method, body }, false, tries); }
  // Trop de demandes d'un coup (plusieurs épisodes envoyés en parallèle) : Google demande d'attendre un peu.
  if ((res.status === 429 || res.status === 403) && tries < 4) {
    const reason = res.status === 429 ? 'rateLimitExceeded' : (await res.clone().json().catch(() => null))?.error?.errors?.[0]?.reason;
    if (/rateLimitExceeded/i.test(reason || '')) {
      await wait(500 * 2 ** tries + Math.random() * 300);
      return api(path, { method, body }, retry, tries + 1);
    }
  }
  if (res.status === 204 || res.status === 410) return null;
  if (!res.ok) { const e = new Error(`Google Agenda : erreur ${res.status}`); e.status = res.status; throw e; }
  return res.json();
}

async function allEvents(calId, extra = '') {
  const out = [];
  let page = '';
  do {
    const r = await api(`/calendars/${encodeURIComponent(calId)}/events?maxResults=2500${extra}${page ? '&pageToken=' + encodeURIComponent(page) : ''}`);
    out.push(...(r.items || []));
    page = r.nextPageToken;
  } while (page);
  return out;
}

// L'agenda des sorties, retrouvé dans la liste des agendas du compte (sinon créé). Cherché une fois par visite.
let checkedCal = null;
async function calendarId() {
  if (!checkedCal) checkedCal = findOrCreateCalendar().catch(e => { checkedCal = null; throw e; });
  return checkedCal;
}
async function findOrCreateCalendar() {
  const items = [];
  let page = '';
  do {
    const r = await api(`/users/me/calendarList?minAccessRole=owner${page ? '&pageToken=' + encodeURIComponent(page) : ''}`);
    items.push(...(r.items || []));
    page = r.nextPageToken;
  } while (page);
  const primary = items.find(c => c.primary);
  if (primary) save(K_EMAIL, primary.id); // l'adresse du compte, pour se reconnecter sans rien demander
  const mine = items.filter(c => c.summary === CONFIG.calendarName || (c.description || '').includes(MARK));
  if (mine.length === 1) return mine[0].id;
  if (mine.length > 1) return mergeCalendars(mine.map(c => c.id));
  const cal = await api('/calendars', { method: 'POST', body: { summary: CONFIG.calendarName, description: MARK, timeZone: 'Europe/Paris' } });
  return cal.id;
}

// Plusieurs agendas « Sorties » (créés par les versions précédentes, un par appareil) : on garde celui qui a
// le plus de sorties, on y recopie celles qui n'existent que dans les autres, puis on supprime les autres.
// Rien n'est supprimé si une copie échoue.
async function mergeCalendars(ids) {
  const lists = await Promise.all(ids.map(id => allEvents(id)));
  const keep = lists.indexOf(lists.reduce((a, b) => (b.length > a.length ? b : a)));
  const sid = e => e.extendedProperties?.private?.sortiesId;
  const present = new Set(lists[keep].map(sid).filter(Boolean));
  for (let i = 0; i < ids.length; i++) {
    if (i === keep) continue;
    for (const e of lists[i]) {
      if (sid(e) && present.has(sid(e))) continue;
      const { summary, description, start, end, transparency, colorId, source, extendedProperties } = e;
      await api(`/calendars/${encodeURIComponent(ids[keep])}/events`, {
        method: 'POST',
        body: { summary, description, start, end, transparency, colorId, source, extendedProperties, reminders: { useDefault: false, overrides: [] } },
      });
      if (sid(e)) present.add(sid(e));
    }
  }
  for (let i = 0; i < ids.length; i++) if (i !== keep) await api(`/calendars/${encodeURIComponent(ids[i])}`, { method: 'DELETE' });
  return ids[keep];
}

// « [Netflix] - Trinity S2 (Série) », un épisode : « [HBO Max] - Harry Potter S1 É3 (Série) » ; pour la télé,
// la chaîne : « [TF1] - Pyramide (Série) ». entry : une entrée du calendrier de l'appli (voir agenda.js).
function eventTitle(entry) {
  const where = entry.network || platInfo(entry.platform).label;
  const c = code(entry);
  return `[${where}] - ${entry.title}${c ? ' ' + c : ''} (${entry.kind === 'film' ? 'Film' : 'Série'})`;
}
// item : la sortie complète quand elle vient de la liste (absente pour une sortie saisie à la main).
function eventDetails(item, entry) {
  if (!item) return 'Ajouté depuis l’appli Sorties';
  const label = [item.label, entry && epLabel(entry)].filter(Boolean).join(' · ');
  return [label + (item.genres?.length ? ' · ' + item.genres.join(', ') : ''), item.overview, item.url].filter(Boolean).join('\n\n');
}
// De quoi réafficher l'entrée dans l'appli, depuis n'importe quel appareil.
function entryProps(entry) {
  const poster = entry.poster || entry.posterUrl;
  return {
    sortiesId: entry.id, sortiesTitle: entry.title.slice(0, 300), sortiesKind: entry.kind, sortiesPlatform: entry.platform,
    ...(entry.network ? { sortiesNetwork: entry.network } : {}), ...(poster ? { sortiesPoster: poster } : {}),
    ...(entry.season ? { sortiesSeason: String(entry.season) } : {}),
    ...(entry.ep ? { sortiesOf: entry.of, sortiesEp: entry.ep.join('-'), sortiesEpTotal: String(entry.epTotal || '') } : {}),
  };
}
// Événement -> entrée. Les événements des versions précédentes n'ont que sortiesId : le reste vient du titre.
const SUMMARY = /^\[(.+?)\] - (.+?)(?: S\d+(?: É[\d–]+)?)? \((Film|Série)\)$/;
const byLabel = l => (l && (PLATFORMS.find(p => p.label === l)?.key || platformOf(l))) || null;
function entryOf(e) {
  const p = e.extendedProperties?.private || {};
  const m = SUMMARY.exec(e.summary || '');
  const poster = p.sortiesPoster;
  const platform = p.sortiesPlatform || byLabel(m?.[1]) || 'other';
  const network = p.sortiesNetwork || (platform === 'tv' || platform === 'other' ? m?.[1] : undefined);
  return {
    id: p.sortiesId, eventId: e.id, date: e.start?.date || (e.start?.dateTime || '').slice(0, 10),
    title: p.sortiesTitle || m?.[2] || e.summary || '', kind: p.sortiesKind || (m?.[3] === 'Film' ? 'film' : 'serie'),
    platform, ...(network ? { network } : {}),
    ...(poster ? (poster.startsWith('http') ? { posterUrl: poster } : { poster }) : {}),
    ...(+p.sortiesSeason ? { season: +p.sortiesSeason } : {}),
    ...(p.sortiesEp ? { of: p.sortiesOf, ep: p.sortiesEp.split('-').map(Number), ...(+p.sortiesEpTotal ? { epTotal: +p.sortiesEpTotal } : {}) } : {}),
  };
}

// Ajoute la sortie à la date de l'entrée et renvoie l'identifiant de l'événement. Une sortie déjà présente
// n'est pas dupliquée : elle est déplacée à cette date si besoin.
// known : les événements déjà lus (voir eventsOf), pour ne pas redemander à Google pour chaque épisode ; une
// sortie absente de known n'est pas dans l'agenda.
export async function addEvent(entry, item, { known } = {}) {
  const cal = encodeURIComponent(await calendarId());
  let found;
  if (known) found = known.get(entry.id);
  else {
    const prop = encodeURIComponent(`sortiesId=${entry.id}`);
    found = (await api(`/calendars/${cal}/events?privateExtendedProperty=${prop}&maxResults=1`)).items?.[0];
  }
  if (found) {
    if (found.start?.date !== entry.date) await moveEvent(found.id, entry.date);
    return found.id;
  }
  const ev = await api(`/calendars/${cal}/events`, {
    method: 'POST',
    body: {
      summary: eventTitle(entry),
      description: eventDetails(item, entry),
      start: { date: entry.date },
      end: { date: addDays(entry.date, 1) },
      transparency: 'transparent', // ne marque pas la journée comme occupée
      reminders: { useDefault: false, overrides: [] }, // aucune notification
      colorId: platInfo(entry.platform).gcal,
      ...(item?.url ? { source: { title: 'Sorties', url: item.url } } : {}),
      extendedProperties: { private: entryProps(entry) },
    },
  });
  return ev.id;
}

// Événements déjà dans l'agenda pour les épisodes de la saison of (sortiesId -> événement), en une demande.
export async function eventsOf(of) {
  const prop = encodeURIComponent(`sortiesOf=${of}`);
  const list = await allEvents(await calendarId(), `&privateExtendedProperty=${prop}`);
  return new Map(list.map(e => [e.extendedProperties?.private?.sortiesId, e]));
}

export async function moveEvent(eventId, date) {
  const cal = encodeURIComponent(await calendarId());
  await api(`/calendars/${cal}/events/${encodeURIComponent(eventId)}`, {
    method: 'PATCH', body: { start: { date }, end: { date: addDays(date, 1) } },
  });
}

// Sorties présentes dans l'agenda depuis la date `since` (id de la sortie -> entrée du calendrier), quel que
// soit l'appareil qui les a ajoutées. Les événements supprimés à la main dans Google Agenda n'y sont plus.
export async function listAdded({ silent = false } = {}) {
  quiet = silent;
  try { return await readAdded(); } finally { quiet = false; }
}
async function readAdded() {
  // Les sorties « déjà sorties » remontent jusqu'à 90 jours.
  const since = addDays(today(), -100);
  const timeMin = encodeURIComponent(new Date(since + 'T00:00:00').toISOString());
  const remote = {};
  for (const e of await allEvents(await calendarId(), `&timeMin=${timeMin}`)) {
    const entry = entryOf(e);
    if (entry.id && entry.date) remote[entry.id] = entry;
  }
  return { remote, since };
}

export async function removeEvent(eventId) {
  const cal = encodeURIComponent(await calendarId());
  await api(`/calendars/${cal}/events/${encodeURIComponent(eventId)}`, { method: 'DELETE' });
}

// Lien qui ouvre Google Agenda avec l'événement prérempli (mode sans connexion).
export function templateUrl(entry, item) {
  const d = s => s.replaceAll('-', '');
  const q = new URLSearchParams({
    action: 'TEMPLATE',
    text: eventTitle(entry),
    dates: `${d(entry.date)}/${d(addDays(entry.date, 1))}`,
    details: eventDetails(item, entry),
    ctz: 'Europe/Paris',
  });
  return `https://calendar.google.com/calendar/render?${q}`;
}

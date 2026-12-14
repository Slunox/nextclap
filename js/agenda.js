// Le calendrier de l'appli : les sorties ajoutées, chacune à la date choisie (sa date de sortie, ou une autre :
// une série sortie aux États-Unis le mois dernier peut être mise au jour où elle arrive en France).
//
// Gardé sur l'appareil. Quand Google Agenda est connecté, chaque ajout y est aussi fait (eventId), et le
// calendrier est relu depuis Google : il est alors le même sur tous les appareils.
//
// Une entrée : { id, date, title, kind, platform, network?, poster?, posterUrl?, season?, eventId? }
// id : celui de la sortie (« m123-netflix »), ou « u… » pour une sortie saisie à la main.
// Un épisode (ou plusieurs sortis le même jour) d'une saison diffusée en plusieurs fois a sa propre entrée :
// id « t123-s1-e4 », of : id de la saison (« t123-s1 »), ep : [premier, dernier] épisode, epTotal : nombre d'épisodes.
import { load, save, today, addDays } from './util.js';

const K = 'sorties.agenda';
const K_OLD = 'sorties.added'; // ancienne version : id de la sortie -> id de l'événement Google

let entries = {};
// Ce qui reste à faire dans Google Agenda, quand l'appli a déjà fait le changement chez elle (envoi en cours, ou
// interrompu : appli fermée, réseau coupé) :
//  - une entrée sans eventId : à créer ;
//  - une entrée avec moved : à déplacer à sa date ;
//  - deleted : événements à supprimer (l'entrée n'est déjà plus au calendrier).
// La relecture de Google (mergeRemote) ne doit défaire aucun de ces changements.
const K_DEL = 'sorties.agendaDeleted';
let deleted = new Set(load(K_DEL, []));
const persistDeleted = () => save(K_DEL, [...deleted]);
export const toDelete = () => [...deleted];
export const isDeleted = eventId => deleted.has(eventId);
export function deleteLater(eventId) { if (eventId && !deleted.has(eventId)) { deleted.add(eventId); persistDeleted(); } }
// Supprimé de Google (ou repris par un nouvel ajout de la même sortie) : plus rien à faire.
export function deleteDone(eventId) { if (deleted.delete(eventId)) persistDeleted(); }
export const hasPending = () => deleted.size > 0 || all().some(e => !e.eventId || e.moved);

// À appeler une fois les sorties chargées (pour reprendre les ajouts de l'ancienne version).
export function init(items) {
  const stored = load(K, null);
  if (stored) {
    entries = stored;
    version++;
    // Entrées d'avant l'affichage des saisons : la saison vient de la sortie.
    const byId = new Map(items.map(it => [it.id, it]));
    for (const e of Object.values(entries)) {
      const s = byId.get(e.id)?.season;
      if (!e.season && s && s < 1900) e.season = s;
    }
    persist();
    return;
  }
  const old = load(K_OLD, {});
  const byId = new Map(items.map(it => [it.id, it]));
  for (const [id, ev] of Object.entries(old)) {
    const it = byId.get(id);
    if (it) entries[id] = { ...fromItem(it, it.date), ...(ev && ev !== 'link' ? { eventId: ev } : {}) };
  }
  persist();
}

// Sur l'appareil, le passé lointain déjà dans Google Agenda n'est pas gardé : le stockage du navigateur est
// limité (environ 5 Mo, soit une vingtaine de milliers de dates). Il reste dans Google Agenda. S'il manque encore
// de la place, on ne garde que la période relue à chaque synchro ; sinon l'appli prévient (whenFull).
const KEEP_DAYS = 365;
const SYNC_DAYS = 100;
let onFull = () => {};
export function whenFull(fn) { onFull = fn; }
function compact(days) {
  const limit = addDays(today(), -days);
  const out = {};
  for (const [id, e] of Object.entries(entries)) if (!e.eventId || e.moved || e.date >= limit) out[id] = e;
  return out;
}
function persist() {
  version++;
  if (save(K, compact(KEEP_DAYS)) || save(K, compact(SYNC_DAYS))) return;
  onFull();
}

// Index (par sortie et par jour), refait seulement après un changement : un gros calendrier reste rapide.
let version = 0;
let idx = null;
function index() {
  if (idx?.version === version) return idx;
  const byItem = new Map();
  const byDay = new Map();
  for (const e of Object.values(entries)) {
    const k = e.of || e.id;
    if (!byItem.has(k)) byItem.set(k, []);
    byItem.get(k).push(e);
    if (!byDay.has(e.date)) byDay.set(e.date, []);
    byDay.get(e.date).push(e);
  }
  return (idx = { version, byItem, byDay });
}

export const get = id => entries[id];
export const all = () => Object.values(entries);
// Entrées d'une sortie de la liste : la sortie elle-même, ou ses épisodes (par date).
export const forItem = id => [...(index().byItem.get(id) || [])]
  .sort((a, b) => a.date.localeCompare(b.date) || (a.ep?.[0] || 0) - (b.ep?.[0] || 0));
export const has = id => index().byItem.has(id);
export const onDay = date => [...(index().byDay.get(date) || [])];
// Jours qui ont au moins une sortie, dans l'ordre.
export const days = () => [...index().byDay.keys()].sort();

export function put(entry) { entries[entry.id] = entry; persist(); }
export function remove(id) { if (id in entries) { delete entries[id]; persist(); } }
// Retire l'entrée tout de suite ; son événement Google sera supprimé derrière.
export function removeLater(id) { deleteLater(entries[id]?.eventId); remove(id); }
// Change la date tout de suite ; l'événement Google sera déplacé derrière (s'il existe déjà).
export function moveLater(id, date) {
  const e = entries[id];
  if (e) put({ ...e, date, ...(e.eventId ? { moved: true } : {}) });
}

// Entrée pour une sortie de la liste, à la date voulue.
export function fromItem(it, date) {
  return {
    id: it.id, date, title: it.title, kind: it.kind, platform: it.platform,
    ...(it.network ? { network: it.network } : {}),
    ...(it.poster ? { poster: it.poster } : it.posterUrl ? { posterUrl: it.posterUrl } : {}),
    // Les saisons « 2026 » (anciennes données venues de TVmaze) ne sont pas des numéros de saison.
    ...(it.season && it.season < 1900 ? { season: it.season } : {}),
  };
}

// Entrée pour un groupe d'épisodes d'une saison (voir episodeGroups), à la date voulue.
export function fromEpisodes(it, g, date) {
  const { id, ...base } = fromItem(it, date);
  return { ...base, id: `${id}-e${g.from}`, of: id, ep: [g.from, g.to], epTotal: it.eps.length };
}

// Épisodes d'une saison diffusée en plusieurs fois, regroupés quand ils sortent le même jour :
// [{ from, to, date }] (date null : pas encore connue). Vide pour une saison sortie d'un bloc.
export function episodeGroups(it) {
  const out = [];
  (it?.eps || []).forEach((date, i) => {
    const g = out[out.length - 1];
    if (g && g.date === date) g.to = i + 1; else out.push({ from: i + 1, to: i + 1, date });
  });
  return out.length > 1 ? out : [];
}

// « S3 É4 », « S3 É1–3 », « S6 » (saison entière) ; rien pour un film.
export const epRange = ([a, b]) => (a === b ? `É${a}` : `É${a}–${b}`);
export function code(e) {
  if (!e.season) return '';
  return e.ep ? `S${e.season} ${epRange(e.ep)}` : `S${e.season}`;
}
// « Épisode 4 sur 6 », « Épisodes 1 à 3 sur 6 ».
export function epLabel(e) {
  if (!e.ep) return '';
  const [a, b] = e.ep;
  const total = e.epTotal ? ` sur ${e.epTotal}` : '';
  return a === b ? `Épisode ${a}${total}` : `Épisodes ${a} à ${b}${total}`;
}

// Remplace le calendrier par ce que contient Google Agenda (remote : id -> entrée lue dans l'agenda).
// On garde ce que Google ne peut pas savoir : les ajouts faits sur cet appareil sans connexion, et les
// entrées plus anciennes que la période relue (since). Une entrée qui était dans Google et n'y est plus a été
// supprimée dans Google Agenda : elle disparaît aussi ici.
export function mergeRemote(remote, since, keep = () => false) {
  const out = {};
  for (const [id, e] of Object.entries(entries)) {
    if (!e.eventId || e.date < since || keep(id)) out[id] = e;
  }
  for (const [id, e] of Object.entries(remote)) {
    if (deleted.has(e.eventId)) continue; // retiré ici, pas encore supprimé de Google
    const mine = entries[id];
    // Déplacé ici, pas encore dans Google : la date de l'appli l'emporte.
    out[id] = mine?.moved && mine.eventId === e.eventId ? { ...mine, ...e, date: mine.date, moved: true } : { ...mine, ...e };
  }
  entries = out;
  persist();
}

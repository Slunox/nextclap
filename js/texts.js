// Les résumés, à part des sorties : ils font les deux tiers du poids et ne servent qu'à l'ouverture d'une fiche.
// Chargés à ce moment-là, une fois par visite, puis gardés par le service worker pour le mode hors ligne.
import { esc } from './util.js';

const isGame = id => id.startsWith('g');
const fileOf = id => (isGame(id) ? 'data/games-overviews.json' : 'data/overviews.json');
const loading = {}; // fichier -> promesse
const loaded = {}; // fichier -> { id : résumé }

function load(id) {
  const f = fileOf(id);
  return (loading[f] ||= fetch(f).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(m => (loaded[f] = m))
    .catch(e => { delete loading[f]; throw e; })); // la prochaine ouverture réessaiera
}

// Une sortie qui porte déjà son résumé (catalogue du tirage, vieille copie gardée hors ligne) n'attend rien.
const known = it => it.overview ?? (loaded[fileOf(it.id)] ? loaded[fileOf(it.id)][it.id] || '' : undefined);
const body = (it, text) => (!text ? 'Pas encore de résumé.'
  : isGame(it.id) ? `<small class="lang">Résumé en anglais</small><span lang="en">${esc(text)}</span>` : esc(text));

// Paragraphe du résumé ; s'il n'est pas encore là, il se remplit tout seul à l'arrivée.
export function textHTML(it, cls = '') {
  const text = known(it);
  if (text === undefined) {
    const fill = html => { for (const p of document.querySelectorAll(`[data-text="${CSS.escape(it.id)}"]`)) p.innerHTML = html(); };
    load(it.id).then(() => fill(() => body(it, known(it))), () => fill(() => 'Résumé indisponible : vérifie ta connexion.'));
  }
  return `<p${cls ? ` class="${cls}"` : ''} data-text="${esc(it.id)}">${text === undefined ? 'Chargement du résumé…' : body(it, text)}</p>`;
}

// La sortie avec son résumé, pour l'événement Google Agenda. Sans réseau pour le lire, l'événement s'en passe.
export async function withText(it) {
  if (!it) return it;
  if (known(it) === undefined) await load(it.id).catch(() => {});
  return { ...it, overview: known(it) || '' };
}

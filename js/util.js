// Petites fonctions sans dépendance.

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Date du jour (AAAA-MM-JJ) dans le fuseau de l'appareil.
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Nombre de jours de a à b (négatif si b est avant a).
export const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);

const DAY_FMT = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
// « Aujourd'hui », « Demain », « mercredi 2 décembre ».
export function dayTitle(iso) {
  const t = today();
  if (iso === t) return 'Aujourd’hui';
  if (iso === addDays(t, 1)) return 'Demain';
  if (iso === addDays(t, -1)) return 'Hier';
  const s = DAY_FMT.format(new Date(iso + 'T12:00:00'));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Lecture et écriture dans le stockage du navigateur, sans planter s'il est indisponible
// (navigation privée, stockage bloqué).
export function load(key, fallback) {
  try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
}
// Renvoie false si l'enregistrement a échoué (stockage plein ou bloqué).
export function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

// Retire accents et ponctuation, pour une recherche tolérante.
export const fold = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Applique fn à chaque élément, n à la fois (les appels à Google Agenda, en parallèle sans trop en lancer).
// Après une erreur, plus rien n'est lancé ; on attend ceux en cours, puis l'erreur est renvoyée.
export async function pool(items, n, fn) {
  let next = 0, error = null;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (!error && next < items.length) {
      const x = items[next++];
      try { await fn(x); } catch (e) { error ??= e; }
    }
  }));
  if (error) throw error;
}

// Ferme une fenêtre (dialog) quand on clique vraiment à côté : le clic commence et finit dehors. Se fier à
// e.target === dlg ne suffit pas : c'est aussi le cas d'un clic sur sa marge intérieure, ou d'un texte sélectionné à
// la souris en débordant de la fenêtre.
export function closeOutside(dlg) {
  const outside = e => {
    const r = dlg.getBoundingClientRect();
    return e.target === dlg && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
  };
  let down = false;
  dlg.addEventListener('pointerdown', e => { down = outside(e); });
  dlg.addEventListener('click', e => { if (down && outside(e)) dlg.close(); down = false; });
}

// Boutons à pastille glissante (.seg.pill) : opts = [[valeur, libellé], …]. Les boutons sont créés une fois,
// puis seulement mis à jour, pour que la pastille glisse (--i) d'un choix à l'autre.
export function setSeg(el, opts, cur, attr) {
  if (!el) return;
  const key = opts.map(o => o[0]).join('|');
  if (el.dataset.key !== key) {
    el.dataset.key = key;
    el.innerHTML = opts.map(([v, l]) => `<button data-${attr}="${esc(v)}">${esc(l)}</button>`).join('');
  }
  const i = Math.max(0, opts.findIndex(([v]) => String(v) === String(cur)));
  el.style.setProperty('--n', opts.length);
  el.style.setProperty('--i', i);
  [...el.children].forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
}

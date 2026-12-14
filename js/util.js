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
export function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* tant pis */ }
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

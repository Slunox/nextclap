// Barre de filtres, la même sur les trois vues. Ordinateur : une ligne de menus au-dessus du contenu. Téléphone et
// tablette : un seul bouton qui résume les réglages et ouvre le panneau, et une loupe pour la recherche.
// Le contenu des menus est le même partout : en colonne dans le panneau, ou en fenêtre sous son bouton (voir style.css).
const $ = sel => document.querySelector(sel);

// Ce que dit le bouton d'un menu : son nom, ou ce qui est choisi (« Netflix +1 »), en jaune.
export function setMenu(id, name, chosen) {
  const m = $(`[data-fm="${id}"]`);
  const text = chosen.length ? chosen[0] + (chosen.length > 1 ? ` +${chosen.length - 1}` : '') : name;
  const b = m.querySelector('.drop');
  b.firstElementChild.textContent = text;
  b.setAttribute('aria-label', chosen.length ? `${name} : ${chosen.join(', ')}` : name);
  m.classList.toggle('on', chosen.length > 0);
}

// Téléphone : le titre du bouton, et dessous les réglages en cours.
export function setSummary(view, title, parts, none = 'Aucun filtre') {
  const s = $(`[data-sum="${view}"]`);
  s.querySelector('strong').textContent = title;
  s.querySelector('small').textContent = parts.join(' · ') || none;
  s.classList.toggle('on', parts.length > 0);
}

export function closeMenus() {
  for (const m of document.querySelectorAll('.fm.open')) {
    m.classList.remove('open');
    m.querySelector('.drop').setAttribute('aria-expanded', 'false');
  }
}
function openMenu(m) {
  closeMenus();
  m.classList.add('open');
  m.querySelector('.drop').setAttribute('aria-expanded', 'true');
  // Aligné sous son bouton, sans dépasser à droite.
  const p = m.querySelector('.fpanel');
  p.style.left = '0px';
  const over = p.getBoundingClientRect().right - (document.documentElement.clientWidth - 16);
  if (over > 0) p.style.left = -over + 'px';
}

// Téléphone : la recherche prend la place du résumé ; la croix l'efface et le rend.
export function openSearch(line) {
  line.classList.add('searching');
  line.querySelector('.fsearch input').focus();
}
export function closeSearch(line) {
  line.classList.remove('searching');
  const input = line.querySelector('.fsearch input');
  if (!input.value) return;
  input.value = '';
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

document.addEventListener('click', e => {
  const t = e.target.closest?.('[data-menu], [data-opensearch], [data-closesearch]');
  if (!t) return;
  if (t.dataset.menu !== undefined) { const m = t.closest('.fm'); if (m.classList.contains('open')) closeMenus(); else openMenu(m); }
  else if (t.dataset.opensearch !== undefined) openSearch(t.closest('.fline'));
  else closeSearch(t.closest('.fline'));
});
// À l'appui et non au clic : un choix redessine le menu, et l'élément cliqué n'y est déjà plus quand le clic remonte.
document.addEventListener('pointerdown', e => { if (!e.target.closest?.('.fm.open, dialog')) closeMenus(); });
addEventListener('keydown', e => {
  if (e.key !== 'Escape' || $('dialog[open]')) return;
  const m = $('.fm.open');
  if (m) { closeMenus(); m.querySelector('.drop').focus(); }
});

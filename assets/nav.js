// LUXUR Ops · nav.js
// Navegación del hub: una sección a la vez (Inicio, Marketing, Producción, Inventario, Tienda, Envíos, Analytics),
// con slide-in tipo iOS, el hash en la URL y el botón atrás. showHubSection(name) es la única puerta.

// === HUB NAVEGACIÓN tipo iOS · slide-in desde la derecha ===
export const HUB_SECTIONS = { matutino: 'hubMatutino', bodega: 'hubBodega', tienda: 'hubTienda', envios: 'hubEnvios', marketing: 'hubMarketing', produccion: 'hubProduccion', fashionalytics: 'hubFashionalytics' };
export function showHubSection(name){
  // Sync del tab bar
  const activeTab = name === 'tienda' ? 'bodega' : name === 'matutino' ? 'home' : (name && HUB_SECTIONS[name]) ? name : 'home';
  document.querySelectorAll('.ht-tab').forEach(t => t.classList.toggle('active', t.getAttribute('data-ht') === activeTab));
  // Cerrar todas
  Object.values(HUB_SECTIONS).forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('open');
    el.scrollTop = 0;
  });
  if (name === 'home' || !HUB_SECTIONS[name]){
    document.body.classList.remove('hub-locked');
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    return;
  }
  const el = document.getElementById(HUB_SECTIONS[name]);
  if (!el) return;
  el.hidden = false;
  // Force reflow para que la transición se anime
  void el.offsetWidth;
  el.classList.add('open');
  document.body.classList.add('hub-locked');
  location.hash = name;
}
window.showHubSection = showHubSection;
document.addEventListener('click', e => {
  const htab = e.target.closest('.ht-tab');
  if (htab && htab.hasAttribute('data-ht')){ showHubSection(htab.getAttribute('data-ht')); return; }
  if (htab) return; // ht-tab tipo <a> (Inventario) → navegación normal
  const tile = e.target.closest('[data-section]');
  if (tile){ e.preventDefault(); showHubSection(tile.getAttribute('data-section')); return; }
  const back = e.target.closest('[data-hub-back]');
  if (back){ showHubSection('home'); return; }
});
// Botón "atrás" del browser/iOS cierra la sección
window.addEventListener('hashchange', () => {
  const hash = location.hash.slice(1);
  if (HUB_SECTIONS[hash]) showHubSection(hash);
  else showHubSection('home');
});

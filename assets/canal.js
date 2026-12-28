// LUXUR Ops · canal.js
// Los paneles por canal de Analytics (Tienda física, Online, WhatsApp, Falabella): lo más vendido en
// cada canal (todos los productos, de Shopify vía top-ventas) y, para WhatsApp y Falabella, sus cifras
// (sales_channel_daily). El periodo es uno solo para los cuatro y lo lleva assets/tienda-stats.js.
import { app, supabase, escapeHtml, shortNameFa, findCatalogPhoto } from './core.js';
import { faFetchCanal, onCatalogLoaded } from './fashionalytics.js';
import { periodoCanal, onPeriodo } from './tienda-stats.js';

export const CANALES = { tienda: 'Tienda física', online: 'Online', whatsapp: 'WhatsApp', falabella: 'Falabella' };
const DONDE = { tienda: 'en la tienda física', online: 'en la tienda online', whatsapp: 'por WhatsApp', falabella: 'en Falabella' };
const TOPE = 10;
const pesos = v => { const a = Math.abs(v || 0), s = v < 0 ? '−' : ''; return s + (a >= 1e6 ? '$' + (a / 1e6).toFixed(1).replace('.', ',') + 'M' : '$' + Math.round(a / 1e3) + 'K'); };

let canal = null;      // panel abierto; null = ninguno, y entonces no se le pregunta nada a Shopify
let pedido = 0;        // solo pinta la respuesta más nueva
let ultimo = null;     // { rows } ya pintado, para repintar cuando llegan las fotos del catálogo

export function abrirCanal(c){ canal = CANALES[c] ? c : null; document.getElementById('anPeriodo').hidden = !canal; if (canal) pintar(); }
onPeriodo(() => { if (canal) pintar(); });
onCatalogLoaded(() => { if (canal && ultimo) lista(ultimo); });

function pintar(){
  const n = ++pedido, c = canal, { desde, hasta, label } = periodoCanal();
  ultimo = null;
  document.getElementById('anTopT').textContent = `Lo más vendido ${DONDE[c]}`;
  document.getElementById('anTopSub').textContent = label;
  document.getElementById('anTopList').innerHTML = '<div class="fa-empty">Consultando Shopify…</div>';
  faFetchCanal(desde, hasta, c)
    .then(rows => { if (n === pedido) lista(ultimo = { rows, label, c }); })
    .catch(e => { if (n === pedido) document.getElementById('anTopList').innerHTML = `<div class="fa-empty">No se pudo traer: ${escapeHtml(e.message || String(e))}</div>`; });
  if (c === 'whatsapp' || c === 'falabella') cifras(n, c, desde, hasta, label).catch(e => console.warn('canal', e));
}

function lista({ rows, label, c }){
  const el = document.getElementById('anTopList'), top = rows.slice(0, TOPE);
  const uds = rows.reduce((a, x) => a + x.unidades, 0), max = Math.max(1, ...top.map(x => x.unidades));
  document.getElementById('anTopSub').textContent = `${label}${uds ? ` · ${uds.toLocaleString('es-CO')} ${uds === 1 ? 'unidad' : 'unidades'} de ${rows.length} ${rows.length === 1 ? 'producto' : 'productos'}` : ''}`;
  el.innerHTML = top.length ? `<ol class="ct-list rz-card">${top.map((x, i) => {
    const img = findCatalogPhoto(x.titulo), p = (app.catalog || []).find(y => (y.title || '').toLowerCase() === x.titulo.toLowerCase());
    const stock = p ? Math.max(0, p.total || 0) : null;
    return `<li><span class="n">${i + 1}</span>${img ? `<img src="${escapeHtml(img)}" alt="" loading="lazy">` : '<i class="ph"></i>'}
      <span class="t"><b>${escapeHtml(shortNameFa(x.titulo))}</b><span class="bar"><i style="width:${Math.round(x.unidades / max * 100)}%"></i></span>
        <small>${pesos(x.ventas)}${stock == null ? '' : stock ? ` · ${stock} en stock` : ' · <em>agotado</em>'}</small></span>
      <span class="u"><b>${x.unidades}</b><small>${x.unidades === 1 ? 'vendido' : 'vendidos'}</small></span></li>`; }).join('')}</ol>`
    : `<div class="fa-empty">Nada vendido ${DONDE[c]} en este periodo</div>`;
}

// Cifras de WhatsApp y Falabella (Tienda y Online tienen las suyas en tienda-stats.js)
async function cifras(n, c, desde, hasta, label){
  const { data, error } = await supabase.from('sales_channel_daily').select('day,channel,net,orders,units').eq('channel', c).gte('day', desde).lte('day', hasta);
  if (n !== pedido) return;
  if (error) throw error;
  const t = (data || []).filter(x => x.channel === c && x.day >= desde && x.day <= hasta)
    .reduce((a, x) => ({ net: a.net + +x.net, o: a.o + (x.orders || 0), u: a.u + (x.units || 0) }), { net: 0, o: 0, u: 0 });
  const set = (id, v) => { document.getElementById(id).textContent = v; };
  set('caNet', pesos(t.net)); set('caNetSub', `sin IVA · ${label}`);
  set('caPed', t.o.toLocaleString('es-CO')); set('caPedSub', `${t.u} ${t.u === 1 ? 'unidad' : 'unidades'}`);
  set('caTick', t.o ? pesos(t.net / t.o) : '—'); set('caTickSub', t.o ? 'por pedido, sin IVA' : '');
}

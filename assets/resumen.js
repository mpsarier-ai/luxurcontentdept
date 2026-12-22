// LUXUR Ops · resumen.js — Resumen integrado arriba de Analytics (dic 2026)
// Un tablero tipo bento con lo que importa del mes en una sola vista: venta contra meta (del
// presupuesto diario), cómo va hoy, la tienda física hoy (visitas y conversión), proyección, jeans
// en stock, canales y los jeans que más venden. Las pestañas de abajo quedan como detalle.
// Todo sale de lo que ya existe: budget_daily + sales_channel_daily (vía smLoad), store_daily,
// pos_daily, online_daily y el catálogo de Shopify (app.catalog).
import { app, supabase, escapeHtml, shortNameFa, findCatalogPhoto } from './core.js';
import { smLoad } from './analytics.js';
import { onCatalogLoaded, FA_TOP_OPTS, FA_TOP_CH, faTopDonde, faTopRange, faFetchTop, faTopRows, faTopNeedsFetch, fmtRango } from './fashionalytics.js';
import { storeReady, visitasDelDia } from './tienda-stats.js';

const MES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const DOW = ['dom','lun','mar','mié','jue','vie','sáb'];
const CH = [['tienda', 'Tienda', '🏬'], ['online', 'Online', '🛒'], ['whatsapp', 'WhatsApp', '💬'], ['falabella', 'Falabella', '🛍️']];
const TH_OK = 1, TH_WARN = .9;   // mismos umbrales por defecto que el Semáforo (budget_settings)

const hoy = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const sum = o => Object.values(o || {}).reduce((a, b) => a + (+b || 0), 0);
const mill = v => { const a = Math.abs(v || 0); return (v < 0 ? '−' : '') + (a >= 1e6 ? '$' + (a / 1e6).toFixed(1).replace('.', ',') + 'M' : '$' + Math.round(a / 1e3) + 'K'); };
const money = n => '$' + Math.round(n || 0).toLocaleString('en-US');
const pct = (a, b) => b ? Math.round(a / b * 100) : null;
const estado = r => r == null ? 'sin' : r >= TH_OK ? 'ok' : r >= TH_WARN ? 'warn' : 'bad';
const EST_LBL = { ok: 'En meta', warn: 'Casi', bad: 'Por debajo', sin: 'Sin meta' };

let data = null, store = null;

export async function renderResumen(force){
  const el = document.getElementById('anResumen'); if (!el) return;
  const t = hoy(), month = t.slice(0, 7);
  const [d, st] = await Promise.all([
    smLoad(month, true).catch(() => null),
    loadStore(t),
  ]);
  data = d; store = st;
  paint();
  // El conteo en vivo de la tienda (contador + taps) llega con las estadísticas de la tienda
  storeReady.then(() => { const v = visitasDelDia(t); if (v != null && store){ store.visitas = v; paint(); } });
}
onCatalogLoaded(() => { if (data) paint(); });

async function loadStore(t){
  const [sd, pos, on] = await Promise.all([
    supabase.from('store_daily').select('day,visitors').eq('day', t).maybeSingle(),
    supabase.from('pos_daily').select('day,orders,units').eq('day', t).maybeSingle(),
    supabase.from('online_daily').select('day,orders,sessions').eq('day', t).maybeSingle(),
  ]);
  return { visitas: sd.data?.visitors ?? null, posOrders: pos.data?.orders ?? 0, posUnits: pos.data?.units ?? 0, sesiones: on.data?.sessions ?? null, onOrders: on.data?.orders ?? 0 };
}

function paint(){
  const el = document.getElementById('anResumen'); if (!el) return;
  const t = hoy(), now = new Date(t + 'T12:00:00Z');
  const days = (data?.days || []).slice().sort((a, b) => a.day.localeCompare(b.day));
  if (!days.length){ el.innerHTML = '<div class="fa-empty">Sin presupuesto ni ventas de este mes todavía</div>'; return; }

  // ── el mes ──
  let sold = 0, goalToDate = 0, goalMonth = 0, soldClosed = 0, goalClosed = 0, ok = 0, warn = 0, bad = 0, best = null;
  const serie = days.map(x => {
    const g = sum(x.goal), s = sum(x.sold); goalMonth += g;
    if (x.day <= t){ sold += s; goalToDate += g; }
    let st = 'fut';
    if (x.day < t){ soldClosed += s; goalClosed += g; st = g ? estado(s / g) : 'sin'; if (st === 'ok') ok++; else if (st === 'warn') warn++; else if (st === 'bad') bad++; if (!best || s > best.s) best = { day: x.day, s }; }
    else if (x.day === t) st = 'hoy';
    return { day: x.day, g, s, st };
  });
  const cump = goalToDate ? sold / goalToDate : null;
  const rest = goalMonth - goalToDate;
  const proj = goalToDate ? sold + rest * (cump || 0) : sold;
  const est = estado(cump);
  const hoyD = serie.find(x => x.day === t) || { g: 0, s: 0 };
  const rHoy = hoyD.g ? Math.min(1, hoyD.s / hoyD.g) : 0;
  const maxS = Math.max(1, ...serie.map(x => Math.max(x.s, x.g)));

  // ── canales ──
  const ch = CH.map(([c, label, ico]) => {
    let s = 0, g = 0; const pts = [];
    days.forEach(x => { if (x.day <= t){ s += +(x.sold[c] || 0); g += +(x.goal[c] || 0); pts.push(+(x.sold[c] || 0)); } });
    return { c, label, ico, s, g, r: g ? s / g : null, pts };
  });

  // ── jeans ──
  const jeans = (app.catalog || []).filter(p => /^JEAN[\s·\-]/i.test((p.title || '').trim()));
  const stock = jeans.reduce((a, p) => a + Math.max(0, p.total || 0), 0);
  const conStock = jeans.filter(p => (p.total || 0) > 0).length;
  const tallasCero = jeans.filter(p => (p.total || 0) > 0).reduce((a, p) => a + (p.sizes || []).filter(s => (s.available ?? 0) <= 0).length, 0);
  const u30 = p => p.units30d_native ?? p.units30d ?? 0;
  const top = jeans.filter(p => u30(p) > 0).sort((a, b) => u30(b) - u30(a)).slice(0, 8);

  const mesL = MES[now.getUTCMonth()];
  const conv = store?.visitas ? Math.round(store.posOrders / store.visitas * 100) : null;

  el.innerHTML = `
  <div class="rz">
    <div class="rz-card rz-head rz-go" data-rz-tab="semaforo" role="button" tabindex="0">
      <div class="rz-k">${mesL.charAt(0).toUpperCase() + mesL.slice(1)} · al ${now.getUTCDate()}</div>
      <h2 class="rz-h">${cump == null ? `Llevamos <b>${mill(sold)}</b>` : `Vamos en <b>${Math.round(cump * 100)} %</b> de la meta`}</h2>
      <div class="rz-trio">
        <div><span class="rz-dot">${mill(sold)}</span><i class="rz-tag">Vendido</i></div>
        <div><span class="rz-dot">${mill(goalToDate)}</span><i class="rz-tag">Meta a la fecha</i></div>
        <div><span class="rz-dot">${ok}</span><i class="rz-tag ok">Días en meta</i></div>
        <div><span class="rz-dot">${bad + warn}</span><i class="rz-tag bad">Por debajo</i></div>
      </div>
      <div class="rz-strip" role="img" aria-label="Venta de cada día del mes contra su meta">
        ${serie.map(x => `<span class="d ${x.st}" title="${DOW[new Date(x.day + 'T12:00:00Z').getUTCDay()]} ${+x.day.slice(8)}: ${mill(x.s)} de ${mill(x.g)}"><i style="height:${Math.max(6, Math.round(x.s / maxS * 44))}px"></i><b></b></span>`).join('')}
        ${cump != null ? `<span class="rz-pill" style="left:${Math.min(86, Math.max(4, (serie.findIndex(x => x.day === t) + .5) / serie.length * 100 - 10))}%">${est === 'ok' ? '↗' : '↘'} ${EST_LBL[est]}<small>${best ? `mejor día: ${DOW[new Date(best.day + 'T12:00:00Z').getUTCDay()]} ${+best.day.slice(8)}` : ''}</small></span>` : ''}
        <span class="lbl a">${mesL.slice(0, 3)} 1</span><span class="lbl b">${mesL.slice(0, 3)} ${serie.length}</span>
      </div>
    </div>

    <div class="rz-card rz-today rz-go" data-rz-tab="semaforo" role="button" tabindex="0">
      <div class="rz-k">Hoy</div>
      <svg class="rz-ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="40"/><circle class="v" cx="50" cy="50" r="40" stroke-dasharray="${(rHoy * 251.3).toFixed(1)} 251.3"/></svg>
      <div class="rz-ring-n"><span class="rz-dot">${hoyD.g ? pct(hoyD.s, hoyD.g) + '%' : mill(hoyD.s)}</span></div>
      <div class="rz-sub">${mill(hoyD.s)}${hoyD.g ? ` de ${mill(hoyD.g)}` : ' sin meta'}</div>
    </div>

    <div class="rz-card rz-store rz-go" data-rz-tab="tienda" role="button" tabindex="0">
      <div class="rz-k">Tienda hoy</div>
      <span class="rz-dot big">${store?.visitas ?? '—'}</span><div class="rz-sub">${store?.visitas != null ? 'personas entraron' : 'sin conteo todavía'}</div>
      <div class="rz-mini"><span><b>${store?.posOrders ?? 0}</b> ventas POS</span><span><b>${conv != null ? conv + ' %' : '—'}</b> conversión</span>${store?.sesiones != null ? `<span><b>${store.sesiones}</b> sesiones web · ${store.onOrders} pedidos</span>` : ''}</div>
    </div>

    <div class="rz-card rz-grad ${est} rz-go" data-rz-tab="semaforo" role="button" tabindex="0">
      <div class="rz-k">Cumplimiento del mes</div>
      <span class="rz-dot huge">${cump == null ? '—' : Math.round(cump * 100)}</span>
      <div class="rz-sub">${cump == null ? 'sin presupuesto este mes' : `% · ${EST_LBL[est]}`}</div>
      <div class="rz-bars">${serie.map(x => `<i class="${x.st}" style="height:${Math.max(3, Math.round((x.g ? Math.min(1.4, x.s / x.g) : 0) * 22))}px"></i>`).join('')}</div>
    </div>

    <div class="rz-card rz-grad proj rz-go" data-rz-tab="semaforo" role="button" tabindex="0">
      <div class="rz-k">Cierre proyectado</div>
      <span class="rz-dot huge">${mill(proj).replace('$', '')}</span>
      <div class="rz-sub">de ${mill(goalMonth)} de meta${goalMonth ? ` · ${pct(proj, goalMonth)} %` : ''}</div>
      <div class="rz-ruler">${Array.from({ length: 31 }, (_, i) => `<i class="${i % 5 === 0 ? 'l' : ''}"></i>`).join('')}${goalMonth ? `<b style="left:${Math.min(98, Math.max(2, proj / goalMonth * 70))}%"></b><em style="left:70%"></em>` : ''}</div>
    </div>

    <div class="rz-card rz-stock rz-go" data-rz-tab="jeans" role="button" tabindex="0">
      <div class="rz-k">Jeans en stock</div>
      <span class="rz-dot big">${stock.toLocaleString('es-CO')}</span><div class="rz-sub">unidades en Shopify, todas las tiendas</div>
      <div class="rz-prog"><i style="width:${jeans.length ? Math.round(conStock / jeans.length * 100) : 0}%"></i></div>
      <div class="rz-mini"><span><b>${conStock} de ${jeans.length}</b> referencias con stock</span><span><b>${tallasCero}</b> tallas en cero</span></div>
    </div>

    <div class="rz-card rz-dem rz-go" data-rz-tab="demanda" role="button" tabindex="0">
      <div class="rz-k">Demanda</div>
      <div class="rz-dem-t">Lo que las clientas buscan, ponen en el carrito y piden cuando no hay</div>
      <span class="rz-arrow">→</span>
    </div>

    <div class="rz-sec"><div class="rz-sec-h"><div><h3>Canales</h3><p>Venta del mes contra el presupuesto a la fecha</p></div><button class="rz-all" data-rz-tab="semaforo">Ver semáforo</button></div>
      <div class="rz-tiles">${ch.map(x => { const e = estado(x.r); return `<div class="rz-card rz-tile rz-go" data-rz-tab="${x.c === 'online' ? 'online' : x.c === 'tienda' ? 'tienda' : 'semaforo'}" role="button" tabindex="0">
        <div class="rz-tile-h"><span>${x.ico}</span>${x.label}<i class="rz-tag ${e}">${x.g ? EST_LBL[e] : 'Sin meta'}</i></div>
        <span class="rz-dot">${x.g ? Math.round(x.r * 100) + '%' : mill(x.s)}</span>
        <div class="rz-sub">${mill(x.s)}${x.g ? ` de ${mill(x.g)}` : ' este mes'}</div>
        ${spark(x.pts)}</div>`; }).join('')}</div>
    </div>

    ${topHtml(jeans, top, u30)}
  </div>`;
}


// ── Top jeans con periodo y canal, como Shopify (30 días de todos los canales sale del catálogo;
//    lo demás, y cualquier canal suelto, de ShopifyQL vía top-ventas) ──
const rzTop = { key: 'd30', canal: 'todos', desde: null, hasta: null, loading: false, err: null };
const normT = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
function topHtml(jeans, top30, u30){
  const [d, h] = faTopRange(rzTop.key, rzTop);
  let items;
  const todos = rzTop.canal === 'todos';
  if (rzTop.key === 'd30' && todos) items = top30.map(p => ({ p, titulo: p.title, u: u30(p), v: null }));
  else {
    const byT = new Map(jeans.map(p => [normT(p.title), p]));
    items = faTopRows(d, h, rzTop.canal).slice(0, 10).map(x => ({ p: byT.get(normT(x.titulo)) || null, titulo: x.titulo, u: x.unidades, v: x.ventas }));
  }
  const tot = items.reduce((a, x) => a + x.u, 0);
  const donde = faTopDonde(rzTop.canal);
  const sub = rzTop.key === 'd30' ? `Los que más se vendieron${donde} en 30 días` : `Los que más se vendieron${donde} · ${fmtRango(d, h)}`;
  const body = rzTop.loading ? '<div class="fa-empty">Consultando Shopify…</div>'
    : rzTop.err ? `<div class="fa-empty">No se pudo traer: ${escapeHtml(rzTop.err)}</div>`
    : !items.length ? `<div class="fa-empty">No se vendieron jeans${donde} en ese periodo</div>`
    : items.map((x, i) => {
      const p = x.p, img = p ? (p.image || findCatalogPhoto(p.title, p.gid)) : findCatalogPhoto(x.titulo);
      const price = p ? (p.sizes || []).find(s => s.price)?.price : null;
      const cero = p ? (p.sizes || []).filter(s => (s.available ?? 0) <= 0).length : 0;
      const badge = p && (p.total || 0) <= 0 ? ['Agotado', 'bad'] : i === 0 ? ['Más vendido', 'hot'] : cero ? [`${cero} ${cero === 1 ? 'talla' : 'tallas'} en cero`, 'warn'] : i < 3 ? ['Top 3', 'hot'] : ['En stock', ''];
      return `<div class="rz-card rz-prod rz-go" data-rz-tab="jeans" role="button" tabindex="0"><i class="rz-badge ${badge[1]}">${badge[0]}</i>
        <div class="ph">${img ? `<img src="${escapeHtml(img)}" alt="" loading="lazy">` : '<span></span>'}</div>
        <div class="nm">${escapeHtml(shortNameFa(x.titulo))}</div>
        <div class="rz-prod-f">${price ? `<span>${money(price)}</span>` : ''}<em><b>${x.u}</b> vendidos${x.v ? ` · ${mill(x.v)}` : ''}${p ? ` · ${Math.max(0, p.total || 0)} en stock` : ''}</em></div></div>`; }).join('');
  return `<div class="rz-sec rz-top-sec"><div class="rz-sec-h"><div><h3>Top jeans</h3><p>${sub}${items.length && !rzTop.loading ? ` · ${tot} uds` : ''}</p></div><button class="rz-all" data-rz-tab="jeans">Ver todos</button></div>
      <div class="sm-seg rz-top-per rz-top-ch" role="tablist" aria-label="Canal">${FA_TOP_CH.map(([k, l]) => `<button role="tab" aria-selected="${k === rzTop.canal}" class="${k === rzTop.canal ? 'on' : ''}" data-rz-top-ch="${k}">${l}</button>`).join('')}</div>
      <div class="sm-seg rz-top-per">${FA_TOP_OPTS.map(([k, l]) => `<button class="${k === rzTop.key ? 'on' : ''}" data-rz-top="${k}">${l}</button>`).join('')}</div>
      ${rzTop.key === 'custom' ? `<div class="fa-top-fechas"><label>Desde<input type="date" id="rzTopDesde" value="${d}" max="${hoy()}"></label><label>Hasta<input type="date" id="rzTopHasta" value="${h}" max="${hoy()}"></label></div>` : ''}
      <div class="rz-tiles rz-prods">${body}</div>
    </div>`;
}
async function rzLoadTop(){
  const [d, h] = faTopRange(rzTop.key, rzTop);
  if (faTopNeedsFetch(rzTop.key, rzTop.canal, d, h)){
    rzTop.loading = true; rzTop.err = null; paint();
    try { await faFetchTop(d, h); } catch (e){ rzTop.err = e.message || String(e); }
    rzTop.loading = false;
  }
  paint();
}
document.addEventListener('click', e => {
  const c = e.target.closest('[data-rz-top-ch]');
  if (c){ e.stopPropagation(); rzTop.canal = c.getAttribute('data-rz-top-ch'); rzTop.err = null; return rzLoadTop(); }
  const b = e.target.closest('[data-rz-top]'); if (!b) return;
  e.stopPropagation(); rzTop.key = b.getAttribute('data-rz-top'); rzTop.err = null; rzLoadTop();
}, true);
document.addEventListener('change', e => {
  if (e.target.id !== 'rzTopDesde' && e.target.id !== 'rzTopHasta') return;
  const d = document.getElementById('rzTopDesde').value, h = document.getElementById('rzTopHasta').value;
  if (!d || !h) return;
  rzTop.desde = d <= h ? d : h; rzTop.hasta = d <= h ? h : d; rzLoadTop();
});

function spark(pts){
  if (pts.length < 2) return '<svg class="rz-spark" viewBox="0 0 100 28"></svg>';
  const max = Math.max(1, ...pts), w = 100 / (pts.length - 1);
  const p = pts.map((v, i) => `${(i * w).toFixed(1)},${(26 - v / max * 22).toFixed(1)}`).join(' ');
  const last = pts.length - 1;
  return `<svg class="rz-spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><polyline points="${p}"/><circle cx="${(last * w).toFixed(1)}" cy="${(26 - pts[last] / max * 22).toFixed(1)}" r="2.2"/></svg>`;
}

// ── Detalle: cada tarjeta abre su panel en la misma sección, con "‹ Resumen" para volver ──
const DET_T = { semaforo: 'Semáforo del mes', tienda: 'Tienda física', online: 'Online', demanda: 'Demanda', jeans: 'Jeans' };
export function openDetail(tab){
  const sec = document.getElementById('hubFashionalytics'), btn = document.querySelector(`[data-tabs="an"] [data-tab="${tab}"]`);
  if (!sec || !btn) return;
  btn.click();   // el manejador de pestañas muestra el panel y esconde los demás
  document.getElementById('anResumen').hidden = true;
  document.getElementById('anBack').hidden = false;
  document.getElementById('anDetTitle').textContent = DET_T[tab] || '';
  sec.classList.add('an-detail'); sec.scrollTo({ top: 0 });
}
export function closeDetail(){
  const sec = document.getElementById('hubFashionalytics'); if (!sec || !sec.classList.contains('an-detail')) return;
  document.querySelectorAll('[data-panel^="an:"]').forEach(p => { p.hidden = true; });
  document.getElementById('anResumen').hidden = false;
  document.getElementById('anBack').hidden = true;
  sec.classList.remove('an-detail'); sec.scrollTo({ top: 0 });
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-rz-back]')) return closeDetail();
  const b = e.target.closest('[data-rz-tab]'); if (b) openDetail(b.getAttribute('data-rz-tab'));
});
document.addEventListener('keydown', e => {
  const b = e.target.closest?.('.rz-go[data-rz-tab]');
  if (b && (e.key === 'Enter' || e.key === ' ')){ e.preventDefault(); openDetail(b.getAttribute('data-rz-tab')); }
});
// Al volver a entrar a Analytics, siempre el resumen
window.addEventListener('hashchange', () => { if (location.hash === '#fashionalytics') closeDetail(); });

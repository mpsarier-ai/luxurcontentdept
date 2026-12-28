// LUXUR Ops · resumen.js — Resumen integrado arriba de Analytics (dic 2026)
// Un tablero tipo bento con lo que importa del mes en una sola vista: venta contra meta (del
// presupuesto diario), cómo va el día, la conversión del día por canal, proyección, jeans en stock,
// canales y los jeans que más venden. Las pestañas de abajo quedan como detalle.
// El mes (primera línea) y el día (tarjeta Hoy) se cambian por separado: verMes y verDia.
// Todo sale de lo que ya existe: budget_daily + sales_channel_daily (vía smLoad), el contador de la
// tienda, pos_daily, online_daily y el catálogo de Shopify (app.catalog).
// Conversión del día: tienda = ventas POS ÷ personas del contador; online = pedidos Online Store ÷
// sesiones (las "compras" de las sesiones de Shopify suman también WhatsApp y Falabella, por eso no
// se usan). WhatsApp no tiene conteo de chats: solo se muestran sus pedidos.
import { app, supabase, escapeHtml, shortNameFa, findCatalogPhoto } from './core.js';
import { smLoad, smVerMes } from './analytics.js';
import { onCatalogLoaded, FA_TOP_OPTS, FA_TOP_CH, faTopDonde, faTopRange, faFetchTop, faTopRows, faTopNeedsFetch, fmtRango } from './fashionalytics.js';
import { storeReady, visitasDelDia, verPeriodo } from './tienda-stats.js';
import { abrirCanal, CANALES } from './canal.js';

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

let data = null, dataPrev = null, dataDia = null, store = null;
let verMes = null, verDia = null, minDia = null;   // null = el mes en curso / hoy
let turno = 0;                                     // si se cambia rápido, solo pinta lo último
const mesHoy = () => hoy().slice(0, 7);
// Primer mes que se puede ver: el primero que está completo en la base
const minMes = () => +minDia.slice(8) <= 3 ? minDia.slice(0, 7) : mesMas(minDia.slice(0, 7), 1);
const mesMas = (m, n) => { const [y, k] = m.split('-').map(Number); return new Date(Date.UTC(y, k - 1 + n, 1)).toISOString().slice(0, 7); };
const diaMas = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const finMes = m => diaMas(mesMas(m, 1) + '-01', -1);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const nomMes = m => MES[+m.slice(5) - 1] + (m.slice(0, 4) === mesHoy().slice(0, 4) ? '' : ' ' + m.slice(0, 4));
const nomDia = d => d === hoy() ? 'Hoy' : d === diaMas(hoy(), -1) ? 'Ayer' : `${DOW[new Date(d + 'T12:00:00Z').getUTCDay()]} ${+d.slice(8)} ${MES[+d.slice(5, 7) - 1].slice(0, 3)}`;

export async function renderResumen(force){
  const el = document.getElementById('anResumen'); if (!el) return;
  const n = ++turno, cur = mesHoy(), m = verMes || cur, dia = verDia || hoy();
  if (!minDia) minDia = (await supabase.from('sales_channel_daily').select('day').order('day', { ascending: true }).limit(1).maybeSingle()).data?.day || cur + '-01';
  // Un mes cerrado no cambia: se vuelve a pedir solo el que está en curso
  const mes = k => smLoad(k, k === cur).catch(() => null);
  const [d, dp, dd, st] = await Promise.all([mes(m), m < cur ? mes(mesMas(m, -1)) : null, dia.slice(0, 7) === m ? null : mes(dia.slice(0, 7)), loadStore(dia)]);
  if (n !== turno) return;
  data = d; dataPrev = dp; dataDia = dd || d; store = st;
  paint();
  // El conteo en vivo de la tienda (contador + taps) llega con las estadísticas de la tienda
  storeReady.then(() => { if (n !== turno) return; const v = visitasDelDia(dia); if (v != null && store){ store.visitas = v; paint(); } });
}
// Cambiar de mes también lleva "Top jeans" a ese mes; al volver al actual, a sus 30 días
function irMes(m){
  const cur = mesHoy(); if (m > cur || (m < minMes() && m !== cur)) return;
  verMes = m === cur ? null : m;
  if (verMes) Object.assign(rzTop, { key: 'custom', desde: m + '-01', hasta: finMes(m), err: null, loading: true });
  else Object.assign(rzTop, { key: 'd30', desde: null, hasta: null, err: null, loading: false });
  renderResumen().then(() => rzLoadTop()).catch(e => console.warn('resumen', e));
}
function irDia(d){
  if (!d || d > hoy() || d < minDia) return;
  verDia = d === hoy() ? null : d;
  renderResumen().catch(e => console.warn('resumen', e));
}
onCatalogLoaded(() => { if (data) paint(); });

async function loadStore(t){
  const [sd, pos, on] = await Promise.all([
    supabase.from('store_daily').select('day,visitors').eq('day', t).maybeSingle(),
    supabase.from('pos_daily').select('day,orders,units').eq('day', t).maybeSingle(),
    supabase.from('online_daily').select('day,orders,sessions').eq('day', t).maybeSingle(),
  ]);
  return { visitas: visitasDelDia(t) ?? sd.data?.visitors ?? null, posOrders: pos.data?.orders ?? null, sesiones: on.data?.sessions ?? null, onOrders: on.data?.orders ?? null };
}

function paint(){
  const el = document.getElementById('anResumen'); if (!el) return;
  const t = hoy(), cur = mesHoy(), m = verMes || cur, pasado = m < cur, dia = verDia || t;
  const days = (data?.days || []).slice().sort((a, b) => a.day.localeCompare(b.day));
  if (!days.length && pasado){ el.innerHTML = `<div class="fa-empty">No se pudo cargar ${nomMes(m)}.<br><span data-rz-nav><button class="rz-all" data-rz-mes="${cur}">Volver a ${nomMes(cur)}</button></span></div>`; return; }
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
  const filaDia = dataDia?.days?.find(x => x.day === dia);
  const hoyD = { g: sum(filaDia?.goal), s: sum(filaDia?.sold) };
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

  const mesL = MES[+m.slice(5) - 1];
  // ── el mes cerrado, contra el anterior (si el anterior está completo en la base) ──
  const prevM = mesMas(m, -1), prev = pasado && prevM >= minMes() ? (dataPrev?.days || []).reduce((a, x) => a + sum(x.sold), 0) : 0;
  const vsPrev = prev ? Math.round((sold / prev - 1) * 100) : null, vsTxt = vsPrev == null ? '—' : `${vsPrev > 0 ? '+' : vsPrev < 0 ? '−' : ''}${Math.abs(vsPrev)}%`;
  const meses = []; for (let k = cur; k === cur || k >= minMes(); k = mesMas(k, -1)) meses.push(k);
  // ── conversión del día, por canal ──
  const pc1 = v => v >= 10 ? String(Math.round(v)) : v.toFixed(1).replace('.', ',');
  const vPos = store?.posOrders ?? filaDia?.orders?.tienda ?? 0, vWeb = store?.onOrders ?? filaDia?.orders?.online ?? 0;
  const conv = store?.visitas ? vPos / store.visitas * 100 : null;
  const convWeb = store?.sesiones ? vWeb / store.sesiones * 100 : null;
  const wa = filaDia?.orders?.whatsapp || 0;

  const foco = el.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
  el.innerHTML = `
  <div class="rz">
    <div class="rz-card rz-head rz-go" data-rz-tab="semaforo" role="button" tabindex="0">
      <div class="rz-nav" data-rz-nav><button data-rz-mes="${mesMas(m, -1)}" aria-label="Mes anterior" ${m <= minMes() ? 'disabled' : ''}>‹</button>
        <label class="rz-pick">${cap(nomMes(m))}${pasado ? '' : ` · al ${+t.slice(8)}`}<select data-rz-messel aria-label="Ver otro mes">${meses.map(k => `<option value="${k}" ${k === m ? 'selected' : ''}>${cap(nomMes(k))}</option>`).join('')}</select></label>
        <button data-rz-mes="${mesMas(m, 1)}" aria-label="Mes siguiente" ${pasado ? '' : 'disabled'}>›</button></div>
      <h2 class="rz-h">${pasado ? (cump == null ? `Vendimos <b>${mill(sold)}</b>` : `Cerró en <b>${Math.round(cump * 100)} %</b> de la meta`) : cump == null ? `Llevamos <b>${mill(sold)}</b>` : `Vamos en <b>${Math.round(cump * 100)} %</b> de la meta`}</h2>
      <div class="rz-trio">
        <div><span class="rz-dot">${mill(sold)}</span><i class="rz-tag">Vendido</i></div>
        ${goalMonth || !pasado ? `<div><span class="rz-dot">${mill(goalToDate)}</span><i class="rz-tag">${pasado ? 'Meta del mes' : 'Meta a la fecha'}</i></div>
        <div><span class="rz-dot">${ok}</span><i class="rz-tag ok">Días en meta</i></div>
        <div><span class="rz-dot">${bad + warn}</span><i class="rz-tag bad">Por debajo</i></div>`
        : `<div><span class="rz-dot">${days.reduce((a, x) => a + sum(x.orders), 0)}</span><i class="rz-tag">Pedidos</i></div>
        <div><span class="rz-dot">${mill(sold / (serie.length || 1))}</span><i class="rz-tag">Promedio al día</i></div>
        <div><span class="rz-dot">${best ? mill(best.s) : '—'}</span><i class="rz-tag">Mejor día${best ? `, ${DOW[new Date(best.day + 'T12:00:00Z').getUTCDay()]} ${+best.day.slice(8)}` : ''}</i></div>`}
      </div>
      <div class="rz-strip" role="img" aria-label="Venta de cada día del mes contra su meta">
        ${serie.map(x => `<span class="d ${x.st}" title="${DOW[new Date(x.day + 'T12:00:00Z').getUTCDay()]} ${+x.day.slice(8)}: ${mill(x.s)} de ${mill(x.g)}"><i style="height:${Math.max(6, Math.round(x.s / maxS * 44))}px"></i><b></b></span>`).join('')}
        ${cump != null && !pasado ? `<span class="rz-pill" style="left:${Math.min(86, Math.max(4, (serie.findIndex(x => x.day === t) + .5) / serie.length * 100 - 10))}%">${est === 'ok' ? '↗' : '↘'} ${EST_LBL[est]}<small>${best ? `mejor día: ${DOW[new Date(best.day + 'T12:00:00Z').getUTCDay()]} ${+best.day.slice(8)}` : ''}</small></span>` : ''}
        <span class="lbl a">${mesL.slice(0, 3)} 1</span><span class="lbl b">${mesL.slice(0, 3)} ${serie.length}</span>
      </div>
    </div>

    <div class="rz-card rz-today rz-go" data-rz-tab="semaforo" data-rz-ver="dia" role="button" tabindex="0">
      <div class="rz-nav" data-rz-nav><button data-rz-dia="${diaMas(dia, -1)}" aria-label="Día anterior" ${dia <= minDia ? 'disabled' : ''}>‹</button>
        <label class="rz-pick">${cap(nomDia(dia))}<input type="date" data-rz-diasel aria-label="Ver otro día" value="${dia}" min="${minDia}" max="${t}"></label>
        <button data-rz-dia="${diaMas(dia, 1)}" aria-label="Día siguiente" ${dia < t ? '' : 'disabled'}>›</button></div>
      <div class="rz-aro"><svg class="rz-ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="40"/><circle class="v" cx="50" cy="50" r="40" stroke-dasharray="${(rHoy * 251.3).toFixed(1)} 251.3"/></svg>
      <div class="rz-ring-n"><span class="rz-dot">${hoyD.g ? pct(hoyD.s, hoyD.g) + '%' : mill(hoyD.s)}</span></div></div>
      <div class="rz-sub">${mill(hoyD.s)}${hoyD.g ? ` de ${mill(hoyD.g)}` : ' sin meta'}</div>
    </div>

    <div class="rz-card rz-store rz-go" data-rz-tab="tienda" data-rz-ver="dia" role="button" tabindex="0">
      <div class="rz-k">Conversión tienda · ${nomDia(dia).toLowerCase()}</div>
      <span class="rz-dot big">${conv == null ? '—' : conv > 100 ? '+100' : pc1(conv)}${conv == null ? '' : '<small>%</small>'}</span>
      <div class="rz-sub">${vPos} ${vPos === 1 ? 'venta' : 'ventas'}${store?.visitas ? ` de ${store.visitas} ${store.visitas === 1 ? 'persona' : 'personas'}` : ', sin conteo de personas'}</div>
      <div class="rz-mini"><span><b>${convWeb == null ? '—' : pc1(convWeb) + ' %'}</b> online · ${vWeb} ${vWeb === 1 ? 'pedido' : 'pedidos'}${store?.sesiones ? ` de ${store.sesiones.toLocaleString('es-CO')} visitas` : ''}</span>
        <span><b>${wa}</b> ${wa === 1 ? 'pedido' : 'pedidos'} por WhatsApp, sin conteo de chats</span></div>
    </div>

    <div class="rz-card rz-grad ${pasado && cump == null ? 'proj' : est} rz-go" data-rz-tab="semaforo" role="button" tabindex="0">
      <div class="rz-k">Cumplimiento ${pasado ? `de ${nomMes(m)}` : 'del mes'}</div>
      <span class="rz-dot huge">${cump == null ? '—' : Math.round(cump * 100)}</span>
      <div class="rz-sub">${cump == null ? 'sin presupuesto este mes' : `% · ${EST_LBL[est]}`}</div>
      <div class="rz-bars">${serie.map(x => `<i class="${x.st}" style="height:${Math.max(3, Math.round((x.g ? Math.min(1.4, x.s / x.g) : 0) * 22))}px"></i>`).join('')}</div>
    </div>

    ${pasado ? `<div class="rz-card rz-grad ${vsPrev == null ? 'proj' : vsPrev >= 0 ? 'ok' : 'bad'} rz-go" data-rz-tab="semaforo" role="button" tabindex="0">
      <div class="rz-k">Contra ${nomMes(prevM)}</div>
      <span class="rz-dot huge">${vsTxt}</span>
      <div class="rz-sub">${prev ? `${mill(sold)}, antes ${mill(prev)}` : `sin datos completos de ${nomMes(prevM)}`}</div>
    </div>` : `<div class="rz-card rz-grad proj rz-go" data-rz-tab="semaforo" role="button" tabindex="0">
      <div class="rz-k">Cierre proyectado</div>
      <span class="rz-dot huge">${mill(proj).replace('$', '')}</span>
      <div class="rz-sub">de ${mill(goalMonth)} de meta${goalMonth ? ` · ${pct(proj, goalMonth)} %` : ''}</div>
      <div class="rz-ruler">${Array.from({ length: 31 }, (_, i) => `<i class="${i % 5 === 0 ? 'l' : ''}"></i>`).join('')}${goalMonth ? `<b style="left:${Math.min(98, Math.max(2, proj / goalMonth * 70))}%"></b><em style="left:70%"></em>` : ''}</div>
    </div>`}

    <div class="rz-card rz-stock rz-go" data-rz-tab="jeans" role="button" tabindex="0">
      <div class="rz-k">Jeans en stock${pasado ? ' hoy' : ''}</div>
      <span class="rz-dot big">${stock.toLocaleString('es-CO')}</span><div class="rz-sub">unidades en Shopify, todas las tiendas</div>
      <div class="rz-prog"><i style="width:${jeans.length ? Math.round(conStock / jeans.length * 100) : 0}%"></i></div>
      <div class="rz-mini"><span><b>${conStock} de ${jeans.length}</b> referencias con stock</span><span><b>${tallasCero}</b> tallas en cero</span></div>
    </div>

    <div class="rz-card rz-dem rz-go" data-rz-tab="demanda" role="button" tabindex="0">
      <div class="rz-k">Demanda</div>
      <div class="rz-dem-t">Lo que las clientas buscan, ponen en el carrito y piden cuando no hay</div>
      <span class="rz-arrow">→</span>
    </div>

    <div class="rz-sec"><div class="rz-sec-h"><div><h3>Canales${pasado ? ' en ' + nomMes(m) : ''}</h3><p>${goalMonth ? `Venta del mes contra el presupuesto${pasado ? '' : ' a la fecha'}` : 'Venta del mes, sin presupuesto cargado'}. Toca un canal para ver qué vendió</p></div><button class="rz-all" data-rz-tab="semaforo">Ver semáforo</button></div>
      <div class="rz-tiles">${ch.map(x => { const e = estado(x.r); return `<div class="rz-card rz-tile rz-go" data-rz-tab="${x.c}" role="button" tabindex="0">
        <div class="rz-tile-h"><span>${x.ico}</span>${x.label}<i class="rz-tag ${e}">${x.g ? EST_LBL[e] : 'Sin meta'}</i></div>
        <span class="rz-dot">${x.g ? Math.round(x.r * 100) + '%' : mill(x.s)}</span>
        <div class="rz-sub">${mill(x.s)}${x.g ? ` de ${mill(x.g)}` : ' en el mes'}</div>
        ${spark(x.pts)}</div>`; }).join('')}</div>
    </div>

    ${topHtml(jeans, top, u30)}
  </div>`;
  if (foco) [...el.querySelectorAll('[aria-label]')].find(x => x.getAttribute('aria-label') === foco && !x.disabled)?.focus({ preventScroll: true });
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
  }
  rzTop.loading = false;
  paint();
}
document.addEventListener('click', e => {
  const c = e.target.closest('[data-rz-top-ch]');
  if (c){ e.stopPropagation(); rzTop.canal = c.getAttribute('data-rz-top-ch'); rzTop.err = null; return rzLoadTop(); }
  const b = e.target.closest('[data-rz-top]'); if (!b) return;
  e.stopPropagation(); rzTop.key = b.getAttribute('data-rz-top'); rzTop.err = null; rzLoadTop();
}, true);
// Mes (primera línea) y día (tarjeta Hoy): flechas, y tocar el nombre abre la lista o el calendario
document.addEventListener('click', e => {
  const nav = e.target.closest('[data-rz-nav]'); if (!nav) return;
  e.stopPropagation();   // la tarjeta entera abre su detalle; estos controles no
  const b = e.target.closest('button');
  if (b?.dataset.rzMes) return irMes(b.dataset.rzMes);
  if (b?.dataset.rzDia) return irDia(b.dataset.rzDia);
  if (e.target.matches('[data-rz-diasel]')) try { e.target.showPicker?.(); } catch (_) { /* iOS lo abre solo */ }
}, true);
document.addEventListener('change', e => {
  if (e.target.matches?.('[data-rz-messel]')) irMes(e.target.value);
  else if (e.target.matches?.('[data-rz-diasel]')) irDia(e.target.value);
});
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
const DET_T = { semaforo: 'Semáforo del mes', ...CANALES, demanda: 'Demanda', jeans: 'Jeans' };
export function openDetail(tab, ver){
  const sec = document.getElementById('hubFashionalytics'), btn = document.querySelector(`[data-tabs="an"] [data-tab="${tab}"]`);
  if (!sec || !btn) return;
  btn.click();   // el manejador de pestañas muestra el panel y esconde los demás
  // El panel abre en lo que se estaba viendo: el día de la tarjeta, o el mes de la primera línea
  const dia = verDia || hoy(), m = verMes || mesHoy();
  if (CANALES[tab]){
    if (ver === 'dia') verDia ? verPeriodo('custom', dia, dia) : verPeriodo('hoy');
    else verMes ? verPeriodo('custom', m + '-01', finMes(m)) : verPeriodo('mes');
  }
  if (tab === 'semaforo') Promise.resolve(smVerMes(ver === 'dia' ? dia.slice(0, 7) : m)).catch(e => console.warn('semáforo', e));
  abrirCanal(tab); sec.classList.toggle('an-canal', !!CANALES[tab]);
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
  abrirCanal(null);
  sec.classList.remove('an-detail', 'an-canal'); sec.scrollTo({ top: 0 });
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-rz-back]')) return closeDetail();
  const b = e.target.closest('[data-rz-tab]'); if (b) openDetail(b.getAttribute('data-rz-tab'), b.getAttribute('data-rz-ver'));
});
document.addEventListener('keydown', e => {
  if (e.target.closest?.('[data-rz-nav]')) return;
  const b = e.target.closest?.('.rz-go[data-rz-tab]');
  if (b && (e.key === 'Enter' || e.key === ' ')){ e.preventDefault(); openDetail(b.getAttribute('data-rz-tab'), b.getAttribute('data-rz-ver')); }
});
// Al volver a entrar a Analytics, siempre el resumen
window.addEventListener('hashchange', () => { if (location.hash === '#fashionalytics') closeDetail(); });

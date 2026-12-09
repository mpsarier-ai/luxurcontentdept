// LUXUR Ops · bodega.js — Inventario de tienda y bodega (modelo de la app de Isa, dic 2026)
//
// TIENDA y BODEGA son cada una un libro propio: inv_moves (cabecera) + inv_lines (±unidades por
// producto × talla × ubicación). La verdad son las vistas: inv_stock (saldo) e inv_por_talla (tienda,
// bodega, Shopify Medellín y diferencia). Nada se borra: "Deshacer" marca anulado_at.
// Las ventas POS de Medellín se descuentan solas (edge function inv-shopify, cada 15 min) y los
// pedidos web/manuales se descuentan aquí: "Por revisar", "Registrar mercancía" o el asistente.
// Pestañas: Tienda · Bodega · Subir · Por revisar · vs Shopify · Movimientos.
import { app, supabase, SUPABASE_URL, SUPABASE_ANON_KEY, escapeHtml, shortNameFa, canonicalEmail, findCatalogPhoto } from './core.js';

const FN = SUPABASE_URL + '/functions/v1/inv-shopify';
const SECS = ['JEANS', 'TOPS', 'TANK TOPS', 'MAI PETIT'];
const SEC_LBL = { JEANS: 'Jeans', TOPS: 'Tops', 'TANK TOPS': 'Tank tops', 'MAI PETIT': 'Mai Petit' };
const TALLAS = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'Única'];
const TIPO_LBL = { base: 'Saldo', ingreso: 'Ingreso', salida: 'Salida', venta: 'Venta POS', traslado: 'Traslado', ajuste: 'Ajuste' };

const st = {
  products: [],      // [{id, nombre, seccion, orden, archivado, gid, image, sizes:[{size, tienda, bodega, shopify, dif, no_subir}]}]
  moves: [],         // últimos movimientos con sus líneas vigentes
  pedReg: new Set(), // '#13063' ya descontados (movimientos no anulados)
  orders: [],        // shop_orders desde revisar_desde
  revision: {},      // numero → estado
  settings: {},
  filtro: 'todas', q: '', ceros: false, subMin: 2, subSel: {}, shopAll: false, verAnulados: false,
  loaded: false,
};
try { st.subMin = parseInt(localStorage.getItem('ivSubMin'), 10) || 2; } catch (_) {}

// ─── utilidades ───────────────────────────────────────────────────────────
export const invNorm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const tIdx = t => { const i = TALLAS.indexOf(t); return i < 0 ? 50 : i; };
const tallaDe = v => /^(default title|talla [úu]nica|[úu]nica)$/i.test(String(v || '').trim()) ? 'Única' : String(v || '').trim();
const sem = q => q > 5 ? 'ok' : q >= 1 ? 'mid' : 'out';
const me = () => canonicalEmail(app.user?.email || '') || null;
const byId = id => st.products.find(p => p.id === id);
const photo = p => p.image || findCatalogPhoto(p.nombre, p.gid) || '';
const nombreCorto = p => shortNameFa(p.nombre);
const plural = (n, s, pl) => `${n} ${n === 1 ? s : (pl || s + 's')}`;
const fmtWhen = iso => { try { return new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch (_) { return ''; } };
const hoyBog = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
function matchTitulo(titulo, talla){
  const k = invNorm(titulo);
  const p = st.products.find(x => invNorm(x.nombre) === k);
  return p && p.sizes.some(s => s.size === talla) ? p : null;
}
const stockOf = (pid, t, loc) => { const p = byId(pid); const s = p && p.sizes.find(x => x.size === t); return s ? s[loc] : 0; };

// ─── carga ────────────────────────────────────────────────────────────────
export async function loadBodega(){
  const [pt, mv, reg, rv, cfg] = await Promise.all([
    supabase.from('inv_por_talla').select('*'),
    supabase.from('inv_moves').select('*, inv_lines(product_id,size,qty,loc,replaced_at)').order('created_at', { ascending: false }).limit(150),
    supabase.from('inv_moves').select('pedidos').is('anulado_at', null).neq('pedidos', '{}'),
    supabase.from('inv_revision').select('numero,estado'),
    supabase.from('inv_settings').select('key,value'),
  ]);
  if (pt.error){ console.warn('inventario:', pt.error.message); return; }
  const map = new Map();
  for (const r of pt.data || []){
    const p = map.get(r.product_id) || { id: r.product_id, nombre: r.nombre, seccion: r.seccion, orden: r.orden, archivado: r.archivado, gid: r.product_gid, image: null, sizes: [] };
    if (!p.image && r.image) p.image = r.image;
    p.sizes.push({ size: r.size, tienda: r.tienda || 0, bodega: r.bodega || 0, shopify: r.shopify, dif: r.diferencia, no_subir: !!r.no_subir });
    map.set(r.product_id, p);
  }
  st.products = [...map.values()].map(p => { p.sizes.sort((a, b) => tIdx(a.size) - tIdx(b.size)); p.tienda = p.sizes.reduce((n, s) => n + s.tienda, 0); p.bodega = p.sizes.reduce((n, s) => n + s.bodega, 0); return p; })
    .sort((a, b) => (SECS.indexOf(a.seccion) - SECS.indexOf(b.seccion)) || (a.orden - b.orden) || a.nombre.localeCompare(b.nombre));
  st.moves = (mv.data || []).map(m => ({ ...m, lineas: (m.inv_lines || []).filter(l => !l.replaced_at) }));
  st.pedReg = new Set((reg.data || []).flatMap(m => m.pedidos || []).map(x => '#' + String(x).replace(/\D/g, '')));
  st.revision = Object.fromEntries((rv.data || []).map(r => [r.numero, r.estado]));
  st.settings = Object.fromEntries((cfg.data || []).map(r => [r.key, r.value]));
  const desde = st.settings.revisar_desde || new Date(Date.now() - 7 * 864e5).toISOString();
  const od = await supabase.from('shop_orders').select('numero,cliente,fecha,origen,es_pos_medellin,pos_otra,cancelado,estado_envio,total,lineas').gte('fecha', desde).order('fecha', { ascending: false }).limit(400);
  st.orders = od.data || [];
  st.loaded = true;
  renderAll();
}

function renderAll(){
  renderHero(); renderStock('tienda'); renderStock('bodega'); renderSubir(); renderRevisar(); renderShopify(); renderMovs(); fillProdList();
}

// ─── hero ─────────────────────────────────────────────────────────────────
function renderHero(){
  const el = document.getElementById('ivHero'); if (!el) return;
  const vivos = st.products.filter(p => !p.archivado);
  const t = vivos.reduce((n, p) => n + p.tienda, 0), b = vivos.reduce((n, p) => n + p.bodega, 0);
  const sub = subirLista(), rev = porRevisar();
  const pos = st.moves.find(m => m.tipo === 'venta' && !m.anulado_at);
  let s = `En la tienda hay <b>${t.toLocaleString('es-CO')}</b> unidades y en la bodega <b>${b.toLocaleString('es-CO')}</b>.`;
  if (sub.length) s += ` Hay que subir <em>${plural(sub.length, 'talla')}</em>.`;
  if (rev.length) s += ` ${rev.length === 1 ? 'Queda un pedido' : `Quedan <b>${rev.length}</b> pedidos`} por revisar.`;
  if (!sub.length && !rev.length) s += ' Todo al día.';
  el.innerHTML = `<div class="k">Inventario Medellín</div><p class="say">${s}</p>${pos ? `<p class="iv-foot">${escapeHtml(pos.ref || '')} · se descuentan solas cada 15 min</p>` : ''}`;
  const tabSub = document.querySelector('[data-tabs="iv"] [data-tab="subir"]'); if (tabSub) tabSub.textContent = 'Subir' + (sub.length ? ` (${sub.length})` : '');
  const tabRev = document.querySelector('[data-tabs="iv"] [data-tab="revisar"]'); if (tabRev) tabRev.textContent = 'Por revisar' + (rev.length ? ` (${rev.length})` : '');
}

// ─── Tienda / Bodega ──────────────────────────────────────────────────────
function ivCard(p, loc){
  const tot = p[loc];
  const chips = p.sizes.map(s => `<span class="ivs ${sem(s[loc])}"><b>${escapeHtml(s.size)}</b>${s[loc]}</span>`).join('');
  const img = photo(p);
  return `<button class="ivc" data-iv-p="${escapeHtml(p.id)}">
    ${img ? `<img src="${escapeHtml(img)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
    <span class="bd"><span class="t">${escapeHtml(nombreCorto(p))}</span><span class="sz">${chips}</span></span>
    <span class="n">${tot}</span></button>`;
}
function renderStock(loc){
  const el = document.getElementById(loc === 'tienda' ? 'ivTienda' : 'ivBodega'); if (!el) return;
  if (!st.loaded){ el.innerHTML = '<div class="fa-empty">Cargando…</div>'; return; }
  const q = invNorm(st.q);
  let list = st.products.filter(p => !p.archivado || p.tienda || p.bodega);
  if (st.filtro !== 'todas') list = list.filter(p => p.seccion === st.filtro);
  if (q) list = list.filter(p => invNorm(p.nombre).includes(q));
  if (!st.ceros) list = list.filter(p => p.sizes.some(s => s[loc] !== 0));
  if (!list.length){ el.innerHTML = `<div class="fa-empty">${q ? 'Nada con esa búsqueda' : loc === 'bodega' ? 'La bodega está vacía. Usa "Registrar mercancía" para cargar lo que entra.' : 'Sin productos'}</div>`; return; }
  let html = '';
  for (const sec of SECS){
    const items = list.filter(p => p.seccion === sec); if (!items.length) continue;
    html += `<div class="eyebrow"><span>${SEC_LBL[sec]}</span><span>${items.reduce((n, p) => n + p[loc], 0)} uds</span></div><div class="ivl">${items.map(p => ivCard(p, loc)).join('')}</div>`;
  }
  el.innerHTML = html;
}

// ─── Subir a tienda (misma regla que la app de Isa) ───────────────────────
const subirAplica = p => p.seccion === 'JEANS' || p.seccion === 'TANK TOPS' || (p.seccion === 'TOPS' && /CAMISETA|\bTEE\b/.test(p.nombre));
function subirLista(){
  // Tallas en 0 o 1 en tienda. "En bodega" = Shopify Medellín − tienda (Shopify cuenta tienda + bodega);
  // si Shopify no tiene el producto, lo que dice el libro de la bodega.
  const traer = [], agot = [];
  for (const p of st.products){
    if (p.archivado || !subirAplica(p)) continue;
    for (const s of p.sizes){
      if (s.tienda > 1 || s.no_subir) continue;
      const b = s.shopify == null ? Math.max(s.bodega, 0) : Math.max(0, s.shopify - Math.max(s.tienda, 0));
      const x = { p, z: s.size, t: s.tienda, b, s: s.shopify, bReg: s.bodega };
      if (b > 0){ x.sug = Math.max(1, Math.min(b, st.subMin - Math.max(s.tienda, 0))); traer.push(x); } else agot.push(x);
    }
  }
  const ord = (a, b) => (SECS.indexOf(a.p.seccion) - SECS.indexOf(b.p.seccion)) || (a.t - b.t) || (a.p.orden - b.p.orden);
  traer.sort(ord); agot.sort(ord); traer.agot = agot; return traer;
}
function renderSubir(){
  const el = document.getElementById('ivSubir'); if (!el) return;
  const lista = subirLista();
  const ocultos = st.products.flatMap(p => p.sizes.filter(s => s.no_subir).map(s => ({ p, z: s.size })));
  for (const x of lista){ const k = x.p.id + '|' + x.z; if (!(k in st.subSel)) st.subSel[k] = { on: false, c: x.sug }; st.subSel[k].c = Math.min(st.subSel[k].c, x.b); }
  let html = `<div class="iv-subhead"><label>Dejar en tienda <select id="ivSubMin">${[1, 2, 3, 4].map(n => `<option value="${n}" ${n === st.subMin ? 'selected' : ''}>${n} por talla</option>`).join('')}</select></label>
    ${lista.length ? '<button class="pill" id="ivSubAll">Marcar todo</button>' : ''}</div>`;
  if (!lista.length) html += '<div class="fa-empty">Nada por subir: ninguna talla está en 0 o 1 con unidades en bodega</div>';
  for (const sec of SECS){
    const items = lista.filter(x => x.p.seccion === sec); if (!items.length) continue;
    html += `<div class="eyebrow"><span>${SEC_LBL[sec]}</span><span>${items.reduce((n, x) => n + x.sug, 0)} uds</span></div><div class="ivl">`;
    for (const x of items){
      const k = x.p.id + '|' + x.z, s = st.subSel[k], img = photo(x.p);
      html += `<div class="ivr ${s.on ? 'on' : ''}">
        <label class="ck"><input type="checkbox" data-sub-k="${escapeHtml(k)}" ${s.on ? 'checked' : ''}></label>
        ${img ? `<img src="${escapeHtml(img)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
        <span class="bd"><span class="t">${escapeHtml(nombreCorto(x.p))} · <b>${escapeHtml(x.z)}</b></span>
          <span class="s">Tienda ${x.t} · en bodega ${x.b}${x.s != null ? ` (Shopify ${x.s})` : ''}</span>
          <button class="lnk" data-nosub="${escapeHtml(k)}">No subir</button></span>
        <input type="number" inputmode="numeric" min="1" max="${x.b}" value="${s.c}" data-sub-c="${escapeHtml(k)}" aria-label="Unidades a subir"></div>`;
    }
    html += '</div>';
  }
  if (lista.agot.length){
    html += `<div class="eyebrow"><span>Agotándose sin bodega</span><span>${lista.agot.length}</span></div><p class="rail-hint" style="text-align:left">En 0 o 1 en tienda y Shopify dice que no hay más. No hay qué subir.</p><div class="ivl">`;
    const by = new Map(); for (const x of lista.agot){ const g = by.get(x.p.id) || { p: x.p, z: [] }; g.z.push(x); by.set(x.p.id, g); }
    for (const g of by.values()) html += `<div class="ivr mute"><span class="bd"><span class="t">${escapeHtml(nombreCorto(g.p))}</span><span class="s">${g.z.map(x => `${escapeHtml(x.z)}: ${x.t}`).join(' · ')}</span></span></div>`;
    html += '</div>';
  }
  if (ocultos.length) html += `<details class="iv-det"><summary>${plural(ocultos.length, 'talla')} en "no subir"</summary>${ocultos.map(o => `<div class="ivr mute"><span class="bd"><span class="t">${escapeHtml(nombreCorto(o.p))} · ${escapeHtml(o.z)}</span></span><button class="lnk" data-sisub="${escapeHtml(o.p.id + '|' + o.z)}">Volver a mostrar</button></div>`).join('')}</details>`;
  el.innerHTML = html;
  updateSubBar();
}
function updateSubBar(){
  const bar = document.getElementById('ivSubBar'); if (!bar) return;
  const n = Object.entries(st.subSel).filter(([, s]) => s.on).reduce((a, [, s]) => a + (s.c || 0), 0);
  bar.hidden = !n;
  bar.innerHTML = `<button class="sh-btn primary" id="ivSubGo">Registrar lo que subí · ${n} ${n === 1 ? 'unidad' : 'unidades'}</button>`;
}
async function registrarSubida(){
  const lineas = [];
  for (const [k, s] of Object.entries(st.subSel)){
    if (!s.on || !(s.c > 0)) continue;
    const [p, z] = k.split('|');
    lineas.push({ p, t: z, c: -s.c, u: 'bodega' }, { p, t: z, c: s.c, u: 'tienda' });
  }
  if (!lineas.length) return;
  const n = lineas.filter(l => l.c > 0).reduce((a, l) => a + l.c, 0);
  const btn = document.getElementById('ivSubGo'); if (btn){ btn.disabled = true; btn.textContent = 'Guardando…'; }
  try {
    await saveMove({ tipo: 'traslado', ref: `Bodega a tienda · ${n} uds`, nota: 'Desde Subir a tienda', lineas, source: 'subir' });
    st.subSel = {}; toast(`Listo: ${n} ${n === 1 ? 'unidad subió' : 'unidades subieron'} a la tienda`);
    await loadBodega();
  } catch (e){ toast('No se guardó: ' + e.message); if (btn){ btn.disabled = false; updateSubBar(); } }
}

// ─── Por revisar: pedidos web/manuales que nadie ha descontado ────────────
function porRevisar(){
  const desde = st.settings.revisar_desde || '';
  return st.orders.filter(o => o.numero && !o.es_pos_medellin && !o.pos_otra && !o.cancelado && (o.fecha || '') >= desde
    && !st.revision[o.numero] && !st.pedReg.has('#' + o.numero) && (o.lineas || []).some(l => l.cantidad_actual > 0))
    .sort((a, b) => String(a.numero).localeCompare(String(b.numero)));
}
function renderRevisar(){
  const el = document.getElementById('ivRevisar'); if (!el) return;
  const list = porRevisar();
  if (!list.length){ el.innerHTML = '<div class="fa-empty">No hay pedidos por revisar. Los POS de Medellín se descuentan solos.</div>'; return; }
  el.innerHTML = `<p class="rail-hint" style="text-align:left">Pedidos web y manuales que todavía no se han descontado. Di de dónde salió cada uno.</p><div class="ivl">` + list.map(o => {
    const ls = (o.lineas || []).filter(l => l.cantidad_actual > 0).map(l => {
      const p = matchTitulo(l.titulo, l.talla);
      return `<li class="${p ? '' : 'mute'}">${escapeHtml(p ? nombreCorto(p) : l.titulo)} · ${escapeHtml(l.talla)} · ${l.cantidad_actual}${p ? ` <small>tienda ${stockOf(p.id, l.talla, 'tienda')} · bodega ${stockOf(p.id, l.talla, 'bodega')}</small>` : ' <small>no está en este inventario</small>'}</li>`;
    }).join('');
    return `<div class="ivo" data-ord="${escapeHtml(o.numero)}"><div class="hd"><b>#${escapeHtml(o.numero)}</b><span>${escapeHtml(o.cliente || 'Sin nombre')} · ${escapeHtml(o.origen || '')} · ${fmtWhen(o.fecha)}</span></div><ul>${ls}</ul>
      <div class="acts"><button class="sh-btn" data-rev="tienda">Salió de tienda</button><button class="sh-btn" data-rev="bodega">Salió de bodega</button><button class="sh-btn ghost" data-rev="no">No sale de aquí</button></div></div>`;
  }).join('') + '</div>';
}
async function revisarPedido(numero, accion, btn){
  const box = btn.closest('.ivo'); box.querySelectorAll('button').forEach(b => b.disabled = true);
  try {
    if (accion === 'no'){
      const { error } = await supabase.from('inv_revision').upsert({ numero, estado: 'no-sale', created_by: me() });
      if (error) throw error;
      st.revision[numero] = 'no-sale';
    } else {
      const o = st.orders.find(x => x.numero === numero);
      const { lineas, falta } = lineasDePedido(o, accion, -1);
      if (!lineas.length) throw new Error('nada de este pedido está en el inventario');
      await saveMove({ id: 'pedido-web-' + numero, tipo: 'salida', ubic: accion, ref: `Pedido #${numero}${o.cliente ? ' (' + o.cliente + ')' : ''} · sale de ${accion}`,
        nota: 'Desde Por revisar' + (falta.length ? ' · No rastreado: ' + falta.join(', ') : ''), pedidos: ['#' + numero], lineas, source: 'revisar' });
    }
    await loadBodega();
  } catch (e){ toast('No se guardó: ' + (e.message || e)); box.querySelectorAll('button').forEach(b => b.disabled = false); }
}
function lineasDePedido(o, loc, signo){
  const lineas = [], falta = [];
  for (const l of (o?.lineas || [])){
    if (!(l.cantidad_actual > 0)) continue;
    const p = matchTitulo(l.titulo, tallaDe(l.talla));
    if (!p){ falta.push(`${l.titulo} ${l.talla}`); continue; }
    lineas.push({ p: p.id, t: tallaDe(l.talla), c: signo * l.cantidad_actual, u: loc });
  }
  return { lineas, falta };
}

// ─── vs Shopify ───────────────────────────────────────────────────────────
function renderShopify(){
  const el = document.getElementById('ivShop'); if (!el) return;
  const list = st.products.filter(p => !p.archivado && p.gid).map(p => ({ p, sizes: p.sizes.filter(s => s.shopify != null && (st.shopAll || s.dif !== 0)) })).filter(x => x.sizes.length);
  const falta = list.reduce((n, x) => n + x.sizes.filter(s => s.dif < 0).reduce((a, s) => a - s.dif, 0), 0);
  const sobra = list.reduce((n, x) => n + x.sizes.filter(s => s.dif > 0).reduce((a, s) => a + s.dif, 0), 0);
  let html = `<div class="iv-subhead"><span class="s">Físico (tienda + bodega) contra Shopify Medellín. ${falta ? `Faltan <b>${falta}</b>` : 'No falta nada'}${sobra ? ` · sobran <b>${sobra}</b>` : ''}.</span>
    <button class="pill ${st.shopAll ? 'on' : ''}" id="ivShopAll">${st.shopAll ? 'Solo diferencias' : 'Ver todo'}</button></div>`;
  if (!list.length) html += '<div class="fa-empty">Todo cuadra con Shopify</div>';
  else html += '<div class="ivl">' + list.map(({ p, sizes }) => `<button class="ivc" data-iv-p="${escapeHtml(p.id)}">
      ${photo(p) ? `<img src="${escapeHtml(photo(p))}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
      <span class="bd"><span class="t">${escapeHtml(nombreCorto(p))}</span><span class="sz">${sizes.map(s => `<span class="ivs ${s.dif < 0 ? 'out' : s.dif > 0 ? 'mid' : 'ok'}"><b>${escapeHtml(s.size)}</b>${s.dif > 0 ? '+' : ''}${s.dif} <i>${s.tienda + s.bodega}/${s.shopify}</i></span>`).join('')}</span></span></button>`).join('') + '</div>';
  el.innerHTML = html;
}

// ─── Movimientos ──────────────────────────────────────────────────────────
function renderMovs(){
  const el = document.getElementById('ivMovs'); if (!el) return;
  const list = st.moves.filter(m => st.verAnulados || !m.anulado_at);
  let html = `<div class="iv-subhead"><span class="s">Los últimos ${list.length} movimientos</span><button class="pill ${st.verAnulados ? 'on' : ''}" id="ivVerAnul">${st.verAnulados ? 'Ocultar deshechos' : 'Ver deshechos'}</button></div>`;
  if (!list.length) html += '<div class="fa-empty">Sin movimientos todavía</div>';
  html += '<div class="ivl">' + list.map(m => {
    const ls = m.lineas.slice().sort((a, b) => a.loc.localeCompare(b.loc));
    const resumen = ls.length > 8 ? `<li>${plural(ls.length, 'línea')} · ${ls.reduce((n, l) => n + Math.abs(l.qty), 0)} uds</li>`
      : ls.map(l => { const p = byId(l.product_id); return `<li><b class="${l.qty > 0 ? 'mas' : 'menos'}">${l.qty > 0 ? '+' : ''}${l.qty}</b> ${escapeHtml(p ? nombreCorto(p) : l.product_id)} · ${escapeHtml(l.size)} <small>${l.loc}</small></li>`; }).join('');
    const puede = !m.anulado_at && m.tipo !== 'base' && m.source !== 'pos';   // las ventas POS las rehace la sincronización
    return `<div class="ivm ${m.anulado_at ? 'anul' : ''}"><div class="hd"><span class="tp ${m.tipo}">${m.cambio ? 'Cambio' : TIPO_LBL[m.tipo] || m.tipo}</span><span class="w">${fmtWhen(m.created_at)}</span></div>
      <div class="ref">${escapeHtml(m.ref || '')}</div>${m.nota ? `<div class="nt">${escapeHtml(m.nota)}</div>` : ''}<ul>${resumen}</ul>
      ${m.anulado_at ? `<div class="nt">Deshecho ${fmtWhen(m.anulado_at)}${m.anulado_by ? ' · ' + escapeHtml(m.anulado_by) : ''}</div>` : puede ? `<button class="lnk" data-undo="${escapeHtml(m.id)}">Deshacer</button>` : ''}</div>`;
  }).join('') + '</div>';
  el.innerHTML = html;
}
async function deshacer(id, btn){
  if (btn.dataset.arm !== '1'){ btn.dataset.arm = '1'; btn.textContent = 'Toca otra vez para deshacer'; setTimeout(() => { btn.dataset.arm = ''; btn.textContent = 'Deshacer'; }, 4000); return; }
  btn.disabled = true;
  const { error } = await supabase.from('inv_moves').update({ anulado_at: new Date().toISOString(), anulado_by: me() }).eq('id', id);
  if (error){ toast('No se pudo deshacer: ' + error.message); btn.disabled = false; return; }
  await loadBodega();
}

// ─── escritura ────────────────────────────────────────────────────────────
// Un movimiento = cabecera + líneas. Si el id ya existe (pedido ya descontado), Postgres lo rechaza.
async function saveMove({ id, tipo, ubic = null, cambio = false, ref, nota = null, pedidos = [], lineas, source = 'app' }){
  const ls = lineas.filter(l => l.c);
  if (!ls.length) throw new Error('no hay unidades');
  const row = { tipo, ubic, cambio, ref, nota, pedidos, source, created_by: me(), fecha: hoyBog() };
  if (id) row.id = id;
  const { data, error } = await supabase.from('inv_moves').insert(row).select('id').single();
  if (error){ if (error.code === '23505') throw new Error('ese pedido ya estaba registrado'); throw error; }
  const moveId = data?.id || id;
  const { error: e2 } = await supabase.from('inv_lines').insert(ls.map(l => ({ move_id: moveId, product_id: l.p, size: l.t, qty: l.c, loc: l.u })));
  if (e2){ await supabase.from('inv_moves').update({ anulado_at: new Date().toISOString(), anulado_by: 'error al guardar las líneas' }).eq('id', moveId); throw e2; }
  return moveId;
}

// Pedido por número: primero la copia (se refresca cada 15 min); si no está, Shopify vía inv-shopify.
async function buscarPedido(num){
  const n = String(num).replace(/\D/g, '');
  const local = st.orders.find(o => o.numero === n);
  if (local) return { existe: true, ...local };
  const { data } = await supabase.from('shop_orders').select('*').eq('numero', n).maybeSingle();
  if (data && data.numero === n) return { existe: true, ...data };
  const { data: s } = await supabase.auth.getSession();
  const r = await fetch(FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + (s?.session?.access_token || '') }, body: JSON.stringify({ action: 'pedido', numero: n }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'no se pudo consultar Shopify');
  return j;
}

// ─── hoja de producto ─────────────────────────────────────────────────────
function openSheet(html){
  const body = document.getElementById('ivSheetBody'); body.innerHTML = '<div class="gr"></div>' + html;
  document.getElementById('ivSheet').classList.add('on');
  return body;
}
const closeSheet = () => document.getElementById('ivSheet')?.classList.remove('on');
function openProduct(id){
  const p = byId(id); if (!p) return;
  const img = photo(p);
  const body = openSheet(`<div class="iv-ph">${img ? `<img src="${escapeHtml(img)}" alt="">` : ''}<div><h3>${escapeHtml(nombreCorto(p))}</h3><div class="sub" style="margin:0">${p.tienda} en tienda · ${p.bodega} en bodega${p.gid ? '' : ' · no está en Shopify'}</div></div></div>
    <div class="iv-sizes">${p.sizes.map(s => `<div class="r"><b>${escapeHtml(s.size)}</b><span><i class="${sem(s.tienda)}">${s.tienda}</i> tienda</span><span><i>${s.bodega}</i> bodega</span><span>${s.shopify == null ? '' : `<i>${s.shopify}</i> Shopify`}</span></div>`).join('')}</div>
    <div class="sh-acts"><button class="sh-btn primary" data-reg-p="${escapeHtml(p.id)}">Registrar mercancía</button></div>
    <div class="sh-acts" style="margin-top:8px"><button class="sh-btn" data-count="tienda">Contar tienda</button><button class="sh-btn" data-count="bodega">Contar bodega</button></div>
    <div id="ivCount"></div>`);
  body.querySelectorAll('[data-count]').forEach(b => b.addEventListener('click', () => {
    const loc = b.getAttribute('data-count');
    document.getElementById('ivCount').innerHTML = `<div class="sh-lbl">Cuántas hay en ${loc} (conteo)</div>
      <div class="qty-grid">${p.sizes.map(s => `<label><b>${escapeHtml(s.size)}</b><input type="number" inputmode="numeric" value="${s[loc]}" data-ct="${escapeHtml(s.size)}" data-prev="${s[loc]}"></label>`).join('')}</div>
      <div class="sh-err" id="ivCountErr"></div><div class="sh-acts"><button class="sh-btn primary" id="ivCountSave">Guardar conteo de ${loc}</button></div>`;
    document.getElementById('ivCountSave').addEventListener('click', async ev => {
      const lineas = [...document.querySelectorAll('[data-ct]')].map(i => ({ p: p.id, t: i.getAttribute('data-ct'), c: (parseInt(i.value, 10) || 0) - (parseInt(i.getAttribute('data-prev'), 10) || 0), u: loc })).filter(l => l.c);
      if (!lineas.length){ document.getElementById('ivCountErr').textContent = 'No cambió ninguna talla.'; return; }
      ev.target.disabled = true; ev.target.textContent = 'Guardando…';
      try {
        await saveMove({ tipo: 'ajuste', ubic: loc, ref: `Conteo de ${loc} · ${nombreCorto(p)}`, nota: lineas.map(l => `${l.t} ${l.c > 0 ? '+' : ''}${l.c}`).join(', '), lineas, source: 'conteo' });
        closeSheet(); await loadBodega();
      } catch (e){ document.getElementById('ivCountErr').textContent = 'No se guardó: ' + e.message; ev.target.disabled = false; ev.target.textContent = `Guardar conteo de ${loc}`; }
    });
  }));
}

// ─── Registrar mercancía ──────────────────────────────────────────────────
const MODOS = { entra: 'Entra', sale: 'Sale', subir: 'Bodega → tienda', bajar: 'Tienda → bodega', cambio: 'Cambio' };
let reg = null;
function fillProdList(){
  const dl = document.getElementById('ivProdList'); if (!dl) return;
  dl.innerHTML = st.products.filter(p => !p.archivado).map(p => `<option value="${escapeHtml(p.nombre)}">`).join('');
}
function openRegistrar(pre = {}){
  reg = { modo: pre.modo || 'entra', loc: pre.loc || 'tienda', lineas: [], pedidos: [], notas: [], prod: pre.p || null, neto: false };
  renderRegistrar();
}
function renderRegistrar(){
  const p = reg.prod ? byId(reg.prod) : null;
  const conLoc = ['entra', 'sale', 'cambio'].includes(reg.modo), conPed = ['sale', 'cambio'].includes(reg.modo);
  const body = openSheet(`<h3>Registrar mercancía</h3><div class="sub">Lo que entra, sale o se mueve entre tienda y bodega</div>
    <div class="iv-seg" id="ivModo">${Object.entries(MODOS).map(([k, v]) => `<button data-modo="${k}" class="${reg.modo === k ? 'on' : ''}">${v}</button>`).join('')}</div>
    ${conLoc ? `<div class="iv-seg sm">${['tienda', 'bodega'].map(l => `<button data-loc="${l}" class="${reg.loc === l ? 'on' : ''}">${l === 'tienda' ? 'Tienda' : 'Bodega'}</button>`).join('')}</div>` : ''}
    ${conPed ? `<div class="sh-lbl">Pedidos (opcional)</div><div class="iv-row"><input class="sh-inp" id="ivPed" inputmode="numeric" placeholder="13063 13062" value="${escapeHtml(reg.pedidos.map(x => x.replace('#', '')).join(' '))}"><button class="sh-btn" id="ivPedGo">Traer</button></div>` : ''}
    <div class="sh-lbl">Producto</div>
    <input class="sh-inp" list="ivProdList" id="ivProd" placeholder="Busca el producto…" autocomplete="off" value="${p ? escapeHtml(p.nombre) : ''}">
    ${p ? `<div class="qty-grid">${p.sizes.map(s => `<label><b>${escapeHtml(s.size)}</b><input type="number" inputmode="numeric" min="0" placeholder="0" data-rq="${escapeHtml(s.size)}"><small>${reg.modo === 'subir' ? 'bodega ' + s.bodega : reg.modo === 'bajar' ? 'tienda ' + s.tienda : reg.loc + ' ' + s[reg.loc]}</small></label>`).join('')}</div>
      <div class="sh-acts">${reg.modo === 'cambio' ? '<button class="sh-btn" data-add="1">Vuelve a la tienda</button><button class="sh-btn" data-add="-1">Se lleva</button>' : '<button class="sh-btn" data-add="0">Agregar a la lista</button>'}</div>` : ''}
    <div class="sh-lbl">Lista ${reg.lineas.length ? `· ${reg.lineas.reduce((n, l) => n + Math.abs(l.c), 0)} uds` : ''}</div>
    <div class="iv-pend">${reg.lineas.length ? reg.lineas.map((l, i) => `<div><b class="${l.c > 0 ? 'mas' : 'menos'}">${l.c > 0 ? '+' : ''}${l.c}</b> ${escapeHtml(nombreCorto(byId(l.p)))} · ${escapeHtml(l.t)} <small>${l.u}${l.ped ? ' · #' + l.ped : ''}</small><button aria-label="Quitar" data-rm="${i}">×</button></div>`).join('') : '<span class="mute">Todavía nada</span>'}</div>
    ${reg.notas.length ? `<div class="iv-notas">${reg.notas.map(escapeHtml).join('<br>')}</div>` : ''}
    <textarea class="sh-inp" id="ivNota" rows="2" placeholder="Nota (opcional)">${escapeHtml(reg.nota || '')}</textarea>
    <div class="sh-err" id="ivRegErr"></div>
    <div class="sh-acts"><button class="sh-btn primary" id="ivRegSave" ${reg.lineas.length ? '' : 'disabled'}>Guardar</button></div>`);
  body.querySelectorAll('[data-modo]').forEach(b => b.addEventListener('click', () => { reg.modo = b.getAttribute('data-modo'); reg.lineas = []; reg.pedidos = []; reg.notas = []; renderRegistrar(); }));
  body.querySelectorAll('[data-loc]').forEach(b => b.addEventListener('click', () => { reg.loc = b.getAttribute('data-loc'); reg.lineas = reg.lineas.map(l => ({ ...l, u: reg.modo === 'subir' || reg.modo === 'bajar' ? l.u : reg.loc })); renderRegistrar(); }));
  const prodIn = body.querySelector('#ivProd');
  prodIn.addEventListener('change', () => { const q = invNorm(prodIn.value); const m = st.products.find(x => invNorm(x.nombre) === q) || st.products.filter(x => !x.archivado && invNorm(x.nombre).includes(q))[0]; if (m){ reg.prod = m.id; reg.nota = body.querySelector('#ivNota').value; renderRegistrar(); } });
  body.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => {
    const k = parseInt(b.getAttribute('data-add'), 10);
    for (const i of body.querySelectorAll('[data-rq]')){
      const n = parseInt(i.value, 10) || 0; if (n <= 0) continue;
      const t = i.getAttribute('data-rq');
      if (reg.modo === 'subir') reg.lineas.push({ p: p.id, t, c: -n, u: 'bodega' }, { p: p.id, t, c: n, u: 'tienda' });
      else if (reg.modo === 'bajar') reg.lineas.push({ p: p.id, t, c: -n, u: 'tienda' }, { p: p.id, t, c: n, u: 'bodega' });
      else reg.lineas.push({ p: p.id, t, c: reg.modo === 'entra' ? n : reg.modo === 'sale' ? -n : k * n, u: reg.loc });
    }
    reg.nota = body.querySelector('#ivNota').value; renderRegistrar();
  }));
  body.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', () => { reg.lineas.splice(+b.getAttribute('data-rm'), 1); reg.nota = body.querySelector('#ivNota').value; renderRegistrar(); }));
  body.querySelector('#ivPedGo')?.addEventListener('click', async ev => { ev.target.disabled = true; ev.target.textContent = 'Buscando…'; reg.nota = body.querySelector('#ivNota').value; await traerPedidos(body.querySelector('#ivPed').value); renderRegistrar(); });
  body.querySelector('#ivRegSave').addEventListener('click', ev => guardarRegistro(ev.target, body.querySelector('#ivNota').value));
}
async function traerPedidos(txt){
  const nums = [...new Set(String(txt).match(/\d{4,6}/g) || [])];
  reg.notas = [];
  for (const n of nums){
    try {
      const o = await buscarPedido(n);
      if (!o.existe){ reg.notas.push(`#${n}: no existe`); continue; }
      if (o.cancelado){ reg.notas.push(`#${n}: cancelado, no se descuenta`); continue; }
      if (o.es_pos_medellin && reg.modo === 'sale'){ reg.notas.push(`#${n}: venta POS, se descuenta sola`); continue; }
      const ya = st.pedReg.has('#' + n);
      if (reg.modo === 'sale'){
        if (ya){ reg.notas.push(`#${n}: ya estaba descontado`); continue; }
        const { lineas, falta } = lineasDePedido(o, reg.loc, -1);
        lineas.forEach(l => reg.lineas.push({ ...l, ped: n }));
        if (!reg.pedidos.includes('#' + n)) reg.pedidos.push('#' + n);
        reg.notas.push(`#${n} (${o.cliente || 'sin nombre'}): ${lineas.reduce((a, l) => a - l.c, 0)} uds` + (falta.length ? ` · no está en el inventario: ${falta.join(', ')}` : ''));
      } else {
        // Cambio: si el pedido nunca se descontó (y no es POS), solo sale lo que finalmente se llevó.
        if (!ya && !o.es_pos_medellin){
          const { lineas } = lineasDePedido(o, reg.loc, -1);
          lineas.forEach(l => reg.lineas.push({ ...l, ped: n }));
          reg.notas.push(`#${n}: nunca se había descontado, se registra solo lo que se llevó`);
        } else {
          const ls = o.lineas || [];
          const red = ls.find(l => l.cantidad_actual < l.cantidad_original);
          const nw = red && (ls.find(l => l !== red && l.cantidad_actual > 0 && l.titulo === red.titulo) || ls.find(l => l !== red && l.cantidad_actual > 0));
          const pr = red && matchTitulo(red.titulo, tallaDe(red.talla)), pn = nw && matchTitulo(nw.titulo, tallaDe(nw.talla));
          if (pr) reg.lineas.push({ p: pr.id, t: tallaDe(red.talla), c: red.cantidad_original - red.cantidad_actual, u: reg.loc, ped: n });
          if (pn) reg.lineas.push({ p: pn.id, t: tallaDe(nw.talla), c: -nw.cantidad_actual, u: reg.loc, ped: n });
          reg.notas.push(pr || pn ? `#${n}: revisa lo que vuelve y lo que se lleva` : `#${n}: Shopify no muestra el cambio, agrégalo a mano`);
        }
        if (!reg.pedidos.includes('#' + n)) reg.pedidos.push('#' + n);
      }
    } catch (e){ reg.notas.push(`#${n}: ${e.message || 'no se pudo consultar'}`); }
  }
}
async function guardarRegistro(btn, nota){
  const err = document.getElementById('ivRegErr'); err.textContent = '';
  btn.disabled = true; btn.textContent = 'Guardando…';
  const uds = reg.lineas.filter(l => l.c > 0).reduce((n, l) => n + l.c, 0) || reg.lineas.reduce((n, l) => n - l.c, 0);
  const una = reg.pedidos.length === 1 ? reg.pedidos[0].replace('#', '') : null;
  const tipo = { entra: 'ingreso', sale: 'salida', subir: 'traslado', bajar: 'traslado', cambio: 'ajuste' }[reg.modo];
  const ref = reg.modo === 'subir' ? `Bodega a tienda · ${uds} uds` : reg.modo === 'bajar' ? `Tienda a bodega · ${uds} uds`
    : reg.modo === 'cambio' ? `Cambio${una ? ' #' + una : ''} · ${reg.loc}` : `${reg.modo === 'entra' ? 'Entra a' : 'Sale de'} ${reg.loc} · ${uds} uds${reg.pedidos.length ? ' · ' + reg.pedidos.join(', ') : ''}`;
  const id = una && reg.modo === 'sale' ? 'pedido-web-' + una : una && reg.modo === 'cambio' ? `cambio-${una}-${Date.now().toString(36)}` : undefined;
  try {
    await saveMove({ id, tipo, ubic: ['subir', 'bajar'].includes(reg.modo) ? null : reg.loc, cambio: reg.modo === 'cambio', ref, nota: nota.trim() || null, pedidos: reg.pedidos, lineas: reg.lineas });
    closeSheet(); toast('Guardado'); await loadBodega();
  } catch (e){ err.textContent = 'No se guardó: ' + (e.message || e); btn.disabled = false; btn.textContent = 'Guardar'; }
}

// ─── Asistente por texto (reglas, no IA): propone y espera Confirmar ──────
// "descontar pedidos 13063 13062" · "13063 de bodega" · "13018 fue cambio de talla"
// "ingresar low dirty 2XS 3S" · "subir velvet cafe 2M" · "sale ecru stitching L de bodega"
const SZ = '(XXS|2XS|XXL|2XL|XS|XL|S|M|L)';
export function parseComando(txt){
  const raw = String(txt || '').trim(); if (!raw) return { error: 'Escribe qué pasó' };
  const t = invNorm(raw);
  const loc = /\bBODEGA\b/.test(t) ? 'bodega' : 'tienda';   // "de bodega", "en bodega", "a bodega"
  const nums = t.match(/\b\d{4,6}\b/g) || [];
  if (nums.length && /CAMBIO/.test(t)) return { accion: 'cambio', pedidos: nums, loc };
  if (nums.length && (/DESCONT|SACAR|SALI|DESPACH|PEDIDO|ENVI/.test(t) || t.replace(/\b\d{4,6}\b/g, '').replace(/\b(DE|LA|EL|Y|BODEGA|TIENDA)\b/g, '').trim() === '')) return { accion: 'pedidos', pedidos: nums, loc };
  let accion = null;
  if (/^(INGRES|ENTR|LLEG|RECIB|SUMA)/.test(t)) accion = 'entra';
  else if (/^(SUBIR|SUBE|SUBI|PASAR|PASA|LLEVAR A TIENDA)/.test(t)) accion = 'subir';
  else if (/^(BAJAR|BAJA|DEVOLVER A BODEGA|GUARDAR)/.test(t)) accion = 'bajar';
  else if (/^(SALE|SALIO|SACAR|SALIDA|DESCONT|DANAD|REGAL)/.test(t)) accion = 'sale';
  if (!accion) return { error: 'No entendí. Prueba "ingresar low dirty 2XS 3S", "subir velvet cafe 2M" o "descontar pedidos 13063 13062"' };
  // tallas: "2XS", "3 S", "M" (1), "XSx2"
  const tallas = []; let resto = ' ' + t + ' ';
  const re1 = new RegExp(`\\b(\\d{1,3}) ?${SZ}\\b`, 'g'), re2 = new RegExp(`\\b${SZ} ?X ?(\\d{1,3})\\b`, 'g'), re3 = new RegExp(`\\s${SZ}(?=\\s)`, 'g');
  const fix = z => z === '2XS' ? 'XXS' : z === '2XL' ? 'XXL' : z;
  resto = resto.replace(re1, (_, n, z) => { tallas.push({ t: fix(z), c: +n }); return ' '; });
  resto = resto.replace(re2, (_, z, n) => { tallas.push({ t: fix(z), c: +n }); return ' '; });
  resto = resto.replace(re3, (_, z) => { tallas.push({ t: fix(z), c: 1 }); return ' '; });
  if (!tallas.length) return { error: 'Faltan las tallas, por ejemplo "2S 1M"' };
  const STOP = /\b(INGRESAR|INGRESA|INGRESO|ENTRAN|ENTRA|ENTRAR|LLEGARON|LLEGO|RECIBI|RECIBIR|SUMAR|SUBIR|SUBE|SUBI|PASAR|PASA|LLEVAR|BAJAR|BAJA|DEVOLVER|GUARDAR|SALE|SALIO|SACAR|SALIDA|DESCONTAR|DANADO|DANADA|REGALO|DE|DEL|LA|EL|LOS|LAS|EN|A|PARA|Y|UNIDADES|UNIDAD|TALLA|TALLAS|TIENDA|BODEGA|JEAN|JEANS)\b/g;
  const palabras = resto.replace(STOP, ' ').split(/\s+/).filter(w => w.length > 1);
  if (!palabras.length) return { error: 'Falta el producto' };
  const cands = st.products.filter(p => !p.archivado && palabras.every(w => invNorm(p.nombre).split(' ').some(x => x.startsWith(w))))
    .sort((a, b) => a.nombre.length - b.nombre.length);
  if (!cands.length) return { error: `No encontré un producto con "${palabras.join(' ').toLowerCase()}"` };
  return { accion, loc, tallas, cands: cands.slice(0, 6).map(p => p.id) };
}
async function proponer(cmd){
  // Devuelve [{titulo, detalle, save:{…}} | {titulo, error}]
  const out = [];
  if (cmd.accion === 'pedidos' || cmd.accion === 'cambio'){
    for (const n of cmd.pedidos){
      reg = { modo: cmd.accion === 'cambio' ? 'cambio' : 'sale', loc: cmd.loc, lineas: [], pedidos: [], notas: [] };
      await traerPedidos(n);
      if (!reg.lineas.length){ out.push({ titulo: `#${n}`, error: reg.notas.join(' · ') || 'nada para registrar' }); continue; }
      const o = st.orders.find(x => x.numero === n);
      out.push({ titulo: cmd.accion === 'cambio' ? `Cambio del pedido #${n}` : `Descontar #${n}${o?.cliente ? ' · ' + o.cliente : ''} de ${cmd.loc}`, notas: reg.notas, lineas: reg.lineas,
        save: { id: cmd.accion === 'cambio' ? `cambio-${n}-${Date.now().toString(36)}` : 'pedido-web-' + n, tipo: cmd.accion === 'cambio' ? 'ajuste' : 'salida', ubic: cmd.loc, cambio: cmd.accion === 'cambio',
          ref: cmd.accion === 'cambio' ? `Cambio #${n} · ${cmd.loc}` : `Pedido #${n}${o?.cliente ? ' (' + o.cliente + ')' : ''} · sale de ${cmd.loc}`, nota: 'Desde el asistente', pedidos: ['#' + n], lineas: reg.lineas, source: 'asistente' } });
    }
    return out;
  }
  const p = byId(cmd.cands[0]);
  const lineas = [], malas = [];
  for (const { t, c } of cmd.tallas){
    if (!p.sizes.some(s => s.size === t)){ malas.push(t); continue; }
    if (cmd.accion === 'subir') lineas.push({ p: p.id, t, c: -c, u: 'bodega' }, { p: p.id, t, c, u: 'tienda' });
    else if (cmd.accion === 'bajar') lineas.push({ p: p.id, t, c: -c, u: 'tienda' }, { p: p.id, t, c, u: 'bodega' });
    else lineas.push({ p: p.id, t, c: cmd.accion === 'entra' ? c : -c, u: cmd.loc });
  }
  const uds = cmd.tallas.filter(x => !malas.includes(x.t)).reduce((n, x) => n + x.c, 0);
  const verbo = { entra: `Entra a ${cmd.loc}`, sale: `Sale de ${cmd.loc}`, subir: 'Bodega a tienda', bajar: 'Tienda a bodega' }[cmd.accion];
  out.push({ titulo: `${verbo} · ${nombreCorto(p)}`, lineas, cands: cmd.cands, notas: malas.length ? [`${nombreCorto(p)} no tiene talla ${malas.join(', ')}`] : [],
    save: { tipo: { entra: 'ingreso', sale: 'salida', subir: 'traslado', bajar: 'traslado' }[cmd.accion], ubic: ['subir', 'bajar'].includes(cmd.accion) ? null : cmd.loc,
      ref: `${verbo} · ${uds} uds`, nota: 'Desde el asistente', lineas, source: 'asistente' } });
  return out;
}
function openAsistente(){
  const body = openSheet(`<h3>Asistente</h3><div class="sub">Escribe lo que pasó y confirma antes de guardar</div>
    <textarea class="sh-inp" id="ivAskTxt" rows="2" placeholder="descontar pedidos 13063 13062 · ingresar low dirty 2XS 3S · 13018 fue cambio de talla"></textarea>
    <div class="sh-acts"><button class="sh-btn primary" id="ivAskGo">Entender</button></div><div id="ivAskOut"></div>`);
  const go = async () => {
    const out = document.getElementById('ivAskOut'), b = document.getElementById('ivAskGo');
    const cmd = parseComando(document.getElementById('ivAskTxt').value);
    if (cmd.error){ out.innerHTML = `<div class="iv-notas">${escapeHtml(cmd.error)}</div>`; return; }
    b.disabled = true; b.textContent = 'Revisando…';
    const props = await proponer(cmd).catch(e => [{ titulo: 'Error', error: e.message }]);
    b.disabled = false; b.textContent = 'Entender';
    out.innerHTML = props.map((x, i) => `<div class="iv-prop">
      <b>${escapeHtml(x.titulo)}</b>${x.error ? `<div class="iv-notas">${escapeHtml(x.error)}</div>` : ''}
      ${x.cands && x.cands.length > 1 ? `<select class="sh-inp" data-alt="${i}">${x.cands.map(id => `<option value="${escapeHtml(id)}">${escapeHtml(byId(id).nombre)}</option>`).join('')}</select>` : ''}
      ${x.lineas ? `<ul>${x.lineas.map(l => `<li><b class="${l.c > 0 ? 'mas' : 'menos'}">${l.c > 0 ? '+' : ''}${l.c}</b> ${escapeHtml(nombreCorto(byId(l.p)))} · ${escapeHtml(l.t)} <small>${l.u}</small></li>`).join('')}</ul>` : ''}
      ${x.notas && x.notas.length ? `<div class="iv-notas">${x.notas.map(escapeHtml).join('<br>')}</div>` : ''}
      ${x.save ? `<div class="sh-acts"><button class="sh-btn primary" data-ok="${i}">Confirmar</button><button class="sh-btn" data-no="${i}">Descartar</button></div>` : ''}</div>`).join('');
    out.querySelectorAll('[data-alt]').forEach(s => s.addEventListener('change', () => {
      const x = props[+s.getAttribute('data-alt')], np = s.value;
      x.save.lineas = x.save.lineas.map(l => ({ ...l, p: np })); x.lineas = x.save.lineas;
      x.save.ref = x.save.ref; x.titulo = x.titulo.replace(/·[^·]*$/, '· ' + nombreCorto(byId(np)));
      s.closest('.iv-prop').querySelectorAll('li').forEach((li, k) => { const l = x.lineas[k]; li.innerHTML = `<b class="${l.c > 0 ? 'mas' : 'menos'}">${l.c > 0 ? '+' : ''}${l.c}</b> ${escapeHtml(nombreCorto(byId(np)))} · ${escapeHtml(l.t)} <small>${l.u}</small>`; });
    }));
    out.querySelectorAll('[data-no]').forEach(btn => btn.addEventListener('click', () => btn.closest('.iv-prop').remove()));
    out.querySelectorAll('[data-ok]').forEach(btn => btn.addEventListener('click', async () => {
      const x = props[+btn.getAttribute('data-ok')]; btn.disabled = true; btn.textContent = 'Guardando…';
      try { await saveMove(x.save); btn.closest('.iv-prop').innerHTML = `<b>${escapeHtml(x.titulo)}</b><div class="iv-ok">Guardado</div>`; loadBodega(); }
      catch (e){ btn.disabled = false; btn.textContent = 'Confirmar'; btn.closest('.iv-prop').insertAdjacentHTML('beforeend', `<div class="iv-notas">No se guardó: ${escapeHtml(e.message)}</div>`); }
    }));
  };
  document.getElementById('ivAskGo').addEventListener('click', go);
  document.getElementById('ivAskTxt').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey){ e.preventDefault(); go(); } });
  setTimeout(() => document.getElementById('ivAskTxt')?.focus(), 50);
}

// ─── Excel ────────────────────────────────────────────────────────────────
async function descargarExcel(btn){
  btn.disabled = true;
  try {
    if (!window.XLSX) await new Promise((ok, ko) => { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'; s.onload = ok; s.onerror = ko; document.head.appendChild(s); });
    const X = window.XLSX, wb = X.utils.book_new();
    const filas = st.products.filter(p => !p.archivado || p.tienda || p.bodega).flatMap(p => p.sizes.map(s => ({ Sección: SEC_LBL[p.seccion] || p.seccion, Producto: p.nombre, Talla: s.size, Tienda: s.tienda, Bodega: s.bodega, 'Shopify Medellín': s.shopify ?? '', Diferencia: s.dif ?? '' })));
    X.utils.book_append_sheet(wb, X.utils.json_to_sheet(filas), 'Inventario');
    const movs = st.moves.filter(m => !m.anulado_at).flatMap(m => m.lineas.map(l => ({ Fecha: fmtWhen(m.created_at), Tipo: m.cambio ? 'Cambio' : TIPO_LBL[m.tipo] || m.tipo, Referencia: m.ref || '', Producto: byId(l.product_id)?.nombre || l.product_id, Talla: l.size, Cantidad: l.qty, Lugar: l.loc, Nota: m.nota || '' })));
    X.utils.book_append_sheet(wb, X.utils.json_to_sheet(movs), 'Movimientos');
    X.writeFile(wb, `Inventario LUXUR ${hoyBog()}.xlsx`);
  } catch (e){ toast('No se pudo armar el Excel'); }
  btn.disabled = false;
}

function toast(msg){
  let t = document.getElementById('ivToast');
  if (!t){ t = document.createElement('div'); t.id = 'ivToast'; t.className = 'iv-toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('on'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), 3200);
}

// ─── eventos ──────────────────────────────────────────────────────────────
document.addEventListener('click', e => {
  const tg = e.target;
  if (tg.closest('[data-iv-close]')) return closeSheet();
  const pc = tg.closest('[data-iv-p]'); if (pc) return openProduct(pc.getAttribute('data-iv-p'));
  const rp = tg.closest('[data-reg-p]'); if (rp) return openRegistrar({ p: rp.getAttribute('data-reg-p') });
  if (tg.closest('#ivRegBtn')) return openRegistrar();
  if (tg.closest('#ivAskBtn')) return openAsistente();
  if (tg.closest('#ivXlsBtn')) return descargarExcel(tg.closest('#ivXlsBtn'));
  const f = tg.closest('[data-iv-f]'); if (f){ st.filtro = f.getAttribute('data-iv-f'); document.querySelectorAll('[data-iv-f]').forEach(b => b.classList.toggle('on', b === f)); renderStock('tienda'); renderStock('bodega'); return; }
  if (tg.closest('#ivCeros')){ st.ceros = !st.ceros; tg.closest('#ivCeros').classList.toggle('on', st.ceros); renderStock('tienda'); renderStock('bodega'); return; }
  const rv = tg.closest('[data-rev]'); if (rv) return revisarPedido(rv.closest('[data-ord]').getAttribute('data-ord'), rv.getAttribute('data-rev'), rv);
  const ns = tg.closest('[data-nosub]'); if (ns){ const [p, z] = ns.getAttribute('data-nosub').split('|'); ns.disabled = true; supabase.from('inv_nosubir').upsert({ product_id: p, size: z, created_by: me() }).then(() => loadBodega()); return; }
  const ss = tg.closest('[data-sisub]'); if (ss){ const [p, z] = ss.getAttribute('data-sisub').split('|'); ss.disabled = true; supabase.from('inv_nosubir').delete().eq('product_id', p).eq('size', z).then(() => loadBodega()); return; }
  if (tg.closest('#ivSubAll')){ for (const x of subirLista()){ const k = x.p.id + '|' + x.z; st.subSel[k] = { on: true, c: st.subSel[k]?.c || x.sug }; } renderSubir(); return; }
  if (tg.closest('#ivSubGo')) return registrarSubida();
  if (tg.closest('#ivShopAll')){ st.shopAll = !st.shopAll; renderShopify(); return; }
  if (tg.closest('#ivVerAnul')){ st.verAnulados = !st.verAnulados; renderMovs(); return; }
  const un = tg.closest('[data-undo]'); if (un) return deshacer(un.getAttribute('data-undo'), un);
});
document.addEventListener('input', e => {
  if (e.target.id === 'ivSearch'){ st.q = e.target.value; renderStock('tienda'); renderStock('bodega'); }
  const k = e.target.getAttribute?.('data-sub-c'); if (k && st.subSel[k]){ st.subSel[k].c = Math.max(0, parseInt(e.target.value, 10) || 0); updateSubBar(); }
});
document.addEventListener('change', e => {
  const k = e.target.getAttribute?.('data-sub-k'); if (k && st.subSel[k]){ st.subSel[k].on = e.target.checked; e.target.closest('.ivr')?.classList.toggle('on', e.target.checked); updateSubBar(); }
  if (e.target.id === 'ivSubMin'){ st.subMin = parseInt(e.target.value, 10) || 2; try { localStorage.setItem('ivSubMin', st.subMin); } catch (_) {} st.subSel = {}; renderSubir(); renderHero(); }
});
// Cada vez que vuelven a la sección, datos frescos (las ventas POS entran cada 15 min)
window.addEventListener('hashchange', () => { if (location.hash === '#bodega' && st.loaded) loadBodega(); });

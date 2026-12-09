// LUXUR Ops · bodega.js
// Sección Bodega del hub: Cantidades (casa vs tienda desde la vista bodega_casa_tienda),
// En casa (libro mayor bodega_moves) y Movimientos. Shopify Medellín = casa + tienda; la casa
// es el libro mayor y la tienda es la diferencia. Un conteo genera ajustes, nunca sobreescribe.
// Estado propio: bodega, bodegaStockRows, casaTienda, bdKind/bdSelected/bdMedellin.
import { app, supabase, SUPABASE_URL, escapeHtml, rtFmtD, shortNameFa, canonicalEmail, sizeOrderIndex, findCatalogPhoto } from './core.js';

let bodega = [];    // bodega_moves: libro mayor de la casa
let bdKind = 'recepcion', bdSelected = null, bdMedellin = null;

// === Bodega Casa · recepción y traslados ===
// La casa es una sub-ubicación de LUXUR Medellín. Shopify no la conoce: lo que
// hay en Shopify Medellín es casa + tienda. Aquí se lleva el libro de la casa.
const BODEGA_FN = SUPABASE_URL + '/functions/v1/bodega-shopify';
// Los saldos salen de las vistas bodega_stock (casa) y bodega_casa_tienda (Medellín = casa + tienda)
export async function loadBodega(){
  const [{ data, error }, st, ct] = await Promise.all([
    supabase.from('bodega_moves').select('*').order('created_at', { ascending: false }).limit(300),
    supabase.from('bodega_stock').select('*'),
    supabase.from('bodega_casa_tienda').select('*')
  ]);
  if (error){ console.warn('bodega:', error.message); return; }
  bodega = data || [];
  bodegaStockRows = st.data || [];
  casaTienda = ct.data || [];
  renderBodega(); renderQuantities();
}
let bodegaStockRows = [];   // vista bodega_stock
let casaTienda = [];        // vista bodega_casa_tienda
function tiendaOf(gid, size){ const r = casaTienda.find(x => x.product_gid === gid && x.size === size); return r ? r.tienda : null; }
// ═══ Bodega · cantidades casa vs tienda ═══
function quantityRows(){
  const stock = bodegaStock();
  const byProd = new Map();
  for (const m of casaTienda){
    const e = byProd.get(m.product_gid) || { gid: m.product_gid, title: m.title, image: m.image, sizes: [], casa: 0, tienda: 0, med: 0, low: 0, odd: 0 };
    const casa = m.casa, tienda = m.tienda;
    e.sizes.push({ size: m.size, casa, tienda, med: m.medellin, low: tienda <= 0 && casa > 0, odd: casa > m.medellin });
    e.casa += casa; e.tienda += tienda; e.med += m.medellin; if (tienda <= 0 && casa > 0) e.low++; if (casa > m.medellin) e.odd++;
    byProd.set(m.product_gid, e);
  }
  // referencias con casa pero que no están en Medellín
  for (const s of stock){ if (s.casa > 0 && !byProd.has(s.gid)){ const e = byProd.get(s.gid) || { gid: s.gid, title: s.title, image: (app.catalog.find(c => c.gid === s.gid) || {}).image, sizes: [], casa: 0, tienda: 0, med: 0, low: 0, odd: 1 }; e.sizes.push({ size: s.size, casa: s.casa, tienda: 0, med: 0, low: false, odd: true }); e.casa += s.casa; byProd.set(s.gid, e); } }
  return [...byProd.values()].map(p => { p.sizes.sort((a, b) => sizeOrderIndex(a.size) - sizeOrderIndex(b.size)); return p; });
}
function qtCard(p){
  return `<button class="qtc" data-qt="${escapeHtml(p.gid)}">
    <div class="hd">${p.image ? `<img src="${escapeHtml(p.image)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}<div style="min-width:0"><div class="n">${p.casa}<small>casa</small> <span style="color:var(--line)">/</span> ${p.tienda}<small>tienda</small></div><div class="t">${escapeHtml(shortNameFa(p.title))}</div></div></div>
    <div class="rows">${p.sizes.map(s => `<div class="row ${s.low ? 'low' : s.odd ? 'odd' : ''}"><b>${escapeHtml(s.size)}</b><span><i>${s.casa}</i> casa</span><span><i>${s.tienda}</i> tienda</span></div>`).join('')}</div>
    ${p.low ? `<div class="w">${p.low === 1 ? 'Una talla' : p.low + ' tallas'} en cero en la tienda y hay en casa</div>` : p.odd ? '<div class="w" style="color:#8a6d20">La casa tiene más que Medellín, revisar conteo</div>' : ''}
  </button>`;
}
function renderQuantities(){
  const all = document.getElementById('qtAll'), low = document.getElementById('qtLow'); if (!all) return;
  const q = (document.getElementById('qtSearch').value || '').trim().toLowerCase();
  let rows = quantityRows();
  if (q) rows = rows.filter(p => (p.title || '').toLowerCase().includes(q));
  const lows = rows.filter(p => p.low > 0).sort((a, b) => b.low - a.low);
  document.getElementById('qtLowMeta').textContent = lows.length ? `${lows.length}` : 'nada pendiente';
  low.innerHTML = lows.length ? lows.slice(0, 20).map(qtCard).join('') : `<div class="fa-empty" style="flex:1 0 100%">${casaTienda.length ? 'La tienda tiene de todo lo que hay en la casa' : 'Todavía no hay foto de Shopify Medellín'}</div>`;
  const rest = rows.filter(p => p.med > 0 || p.casa > 0).sort((a, b) => (b.casa - a.casa) || (b.med - a.med));
  document.getElementById('qtMeta').textContent = `${rest.length} referencias`;
  const lim = window.__qtAll ? 400 : 24;
  all.innerHTML = rest.slice(0, lim).map(qtCard).join('') + (rest.length > lim ? `<button class="qtc" id="qtMore" style="align-items:center;justify-content:center;background:transparent;border:1.5px dashed var(--line);box-shadow:none;color:var(--grey)">${rest.length - lim} más</button>` : '') || '<div class="fa-empty" style="flex:1 0 100%">Sin referencias</div>';
  const upd = casaTienda.length ? casaTienda.reduce((m, x) => x.foto_shopify > m ? x.foto_shopify : m, '') : '';
  document.getElementById('qtHint').textContent = upd ? `Shopify Medellín es casa más tienda, foto de las ${new Date(upd).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}. Toca una referencia para contar, trasladar o devolver` : 'Shopify Medellín es casa más tienda. La tienda se calcula como Medellín menos lo que hay en la casa';
  document.querySelectorAll('[data-qt]').forEach(b => b.addEventListener('click', () => openQtSheet(b.getAttribute('data-qt'))));
  const more = document.getElementById('qtMore'); if (more) more.addEventListener('click', () => { window.__qtAll = true; renderQuantities(); });
}
function openQtSheet(gid){
  const p = quantityRows().find(x => x.gid === gid); if (!p) return;
  const body = document.getElementById('qtSheetBody');
  body.innerHTML = `<div class="gr"></div>
    <div style="display:flex;gap:14px;align-items:center;margin-bottom:12px">${p.image ? `<img src="${escapeHtml(p.image)}" alt="" style="width:72px;height:96px;border-radius:14px;object-fit:cover;flex:none">` : ''}<div><h3>${escapeHtml(shortNameFa(p.title))}</h3><div class="sub" style="margin:0">${p.casa} en casa, ${p.tienda} en tienda, ${p.med} en Shopify Medellín</div></div></div>
    <div class="sh-lbl">Cuántas hay en la casa (conteo)</div>
    <div class="qty-grid">${p.sizes.map(s => `<label><b>${escapeHtml(s.size)}</b><input type="number" inputmode="numeric" min="0" value="${s.casa}" data-qt-size="${escapeHtml(s.size)}" data-qt-prev="${s.casa}"><small>tienda ${s.tienda}</small></label>`).join('')}</div>
    <div class="sh-err" id="qtErr"></div>
    <div class="sh-acts"><button class="sh-btn primary" id="qtSaveCount">Guardar conteo</button></div>
    <div class="sh-acts" style="margin-top:8px"><button class="sh-btn" data-qt-act="traslado">Trasladar a tienda</button><button class="sh-btn" data-qt-act="devolucion">Devolver a casa</button><button class="sh-btn" data-qt-act="recepcion">Recibir lote</button></div>`;
  body.querySelectorAll('[data-qt-act]').forEach(b => b.addEventListener('click', () => { document.getElementById('qtSheet').classList.remove('on'); openBodegaModal(b.getAttribute('data-qt-act'), p.title); }));
  document.getElementById('qtSaveCount').addEventListener('click', async () => {
    const err = document.getElementById('qtErr'); err.textContent = '';
    const rows = [...body.querySelectorAll('[data-qt-size]')].map(i => ({ size: i.getAttribute('data-qt-size'), now: parseInt(i.value, 10) || 0, prev: parseInt(i.getAttribute('data-qt-prev'), 10) || 0 })).filter(r => r.now !== r.prev)
      .map(r => ({ kind: 'ajuste', product_gid: p.gid, product_title: p.title, size: r.size, qty: Math.abs(r.now - r.prev), from_loc: r.now > r.prev ? 'conteo' : 'casa', to_loc: r.now > r.prev ? 'casa' : 'conteo', note: `Conteo: de ${r.prev} a ${r.now}`, created_by: canonicalEmail(app.user.email) }));
    if (!rows.length){ err.textContent = 'No cambió ninguna talla.'; return; }
    const btn = document.getElementById('qtSaveCount'); btn.disabled = true; btn.textContent = 'Guardando…';
    const { error } = await supabase.from('bodega_moves').insert(rows);
    btn.disabled = false; btn.textContent = 'Guardar conteo';
    if (error){ err.textContent = 'No se guardó: ' + error.message; return; }
    document.getElementById('qtSheet').classList.remove('on'); await loadBodega();
  });
  document.getElementById('qtSheet').classList.add('on');
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-qt-close]')) document.getElementById('qtSheet')?.classList.remove('on');
  if (e.target.id === 'qtCountBtn'){ const s = document.getElementById('qtSearch'); s.placeholder = 'Escribe la referencia y toca su tarjeta para contarla'; s.focus(); }
});
document.addEventListener('input', e => { if (e.target.id === 'qtSearch') renderQuantities(); });
function bodegaStock(){
  return bodegaStockRows.map(r => ({ gid: r.product_gid, title: r.product_title, size: r.size, casa: r.en_casa, last: r.ultimo_movimiento }));
}
function renderBodega(){
  const el = document.getElementById('bdList'), hist = document.getElementById('bdHist'), hero = document.getElementById('bdHero');
  if (!el) return;
  const stock = bodegaStock();
  const enCasa = stock.reduce((n, x) => n + Math.max(0, x.casa), 0);
  const refs = new Set(stock.filter(x => x.casa > 0).map(x => x.gid || x.title)).size;
  const weekAgo = Date.now() - 7 * 86400000;
  const recib7 = bodega.filter(r => r.kind === 'recepcion' && new Date(r.created_at) > weekAgo).reduce((n, r) => n + r.qty, 0);
  const tras7 = bodega.filter(r => r.kind === 'traslado' && new Date(r.created_at) > weekAgo).reduce((n, r) => n + r.qty, 0);
  const lastRec = bodega.find(r => r.kind === 'recepcion');
  if (hero){
    let s = enCasa ? `En la casa hay <b>${enCasa}</b> ${enCasa === 1 ? 'unidad' : 'unidades'} de <b>${refs}</b> ${refs === 1 ? 'referencia' : 'referencias'}.` : `La casa está <b>vacía</b>.`;
    if (recib7 || tras7) s += ` Esta semana ${recib7 ? `llegaron <b>${recib7}</b>` : ''}${recib7 && tras7 ? ' y ' : ''}${tras7 ? `pasaron <b>${tras7}</b> a la tienda` : ''}.`;
    if (lastRec) s += ` Última recepción: <em>${escapeHtml(shortNameFa(lastRec.product_title))}</em>, ${rtFmtD(lastRec.created_at.slice(0,10))}.`;
    else s += ' Cuando llegue un lote, tócalo en <em>Recibir lote</em>.';
    hero.innerHTML = `<div class="k">Bodega casa</div><p class="say">${s}</p>`;
  }
  // Movimientos
  if (hist){
    hist.innerHTML = bodega.length ? bodega.slice(0, 40).map(r => {
      const img = findCatalogPhoto(r.product_title, r.product_gid);
      const inn = r.to_loc === 'casa';
      return `<div class="bdc mv ${inn ? 'in' : ''}">
        <div class="hd">${img ? `<img src="${escapeHtml(img)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
          <div style="min-width:0"><div class="n">${inn ? '+' : '−'}${r.qty}<small>${inn ? 'a casa' : 'a tienda'}</small></div><div class="t">${escapeHtml(shortNameFa(r.product_title))}, talla ${escapeHtml(r.size)}</div></div></div>
        <div class="s">${r.kind === 'recepcion' ? 'Recibido' : r.kind === 'traslado' ? 'Casa a tienda' : 'Ajuste'}${r.batch_name ? ', ' + escapeHtml(r.batch_name) : ''}, ${rtFmtD(r.created_at.slice(0,10))}${r.created_by ? ', ' + escapeHtml(r.created_by.split('@')[0]) : ''}${r.kind === 'recepcion' ? (r.shopify_synced ? ', sumó en Shopify' : r.shopify_error ? ', Shopify no sumó' : '') : ''}</div>
      </div>`;
    }).join('') : '<div class="fa-empty" style="flex:1 0 100%">Sin movimientos todavía</div>';
  }
  // En casa: agrupado por producto, con tallas
  const byProd = new Map();
  for (const x of stock){ if (x.casa <= 0) continue; const k = x.gid || x.title; const e = byProd.get(k) || { gid: x.gid, title: x.title, sizes: [], total: 0 }; e.sizes.push(x); e.total += x.casa; byProd.set(k, e); }
  const list = [...byProd.values()].sort((a, b) => b.total - a.total);
  if (!list.length){ el.innerHTML = '<div class="fa-empty" style="flex:1 0 100%">La casa está vacía</div>'; return; }
  el.innerHTML = list.map(p => {
    const img = findCatalogPhoto(p.title, p.gid);
    p.sizes.sort((a, b) => sizeOrderIndex(a.size) - sizeOrderIndex(b.size));
    return `<div class="bdc">
      <div class="hd">${img ? `<img src="${escapeHtml(img)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
        <div style="min-width:0"><div class="n">${p.total}<small>en casa</small></div><div class="t">${escapeHtml(shortNameFa(p.title))}</div></div></div>
      <div class="sz">${p.sizes.map(x => `<i>${escapeHtml(x.size)} ${x.casa}</i>`).join('')}</div>
      <button class="go" data-bd-move="${escapeHtml(p.gid || '')}" data-bd-title="${escapeHtml(p.title)}">Trasladar a tienda</button>
    </div>`;
  }).join('');
  el.querySelectorAll('[data-bd-move]').forEach(b => b.addEventListener('click', () => openBodegaModal('traslado', b.getAttribute('data-bd-title'))));
}
async function openBodegaModal(kind, presetTitle){
  bdKind = kind; bdSelected = null; bdMedellin = null;
  document.getElementById('bdModalTitle').textContent = kind === 'recepcion' ? 'Recibir lote' : kind === 'devolucion' ? 'Devolver a la casa' : 'Trasladar a tienda';
  document.getElementById('bdModalHelp').textContent = kind === 'recepcion'
    ? 'Llega producción a la casa. Se suma en la casa y, si quieres, también en Shopify Medellín.'
    : kind === 'devolucion' ? 'Vuelve de la tienda a la casa. Shopify no cambia.' : 'Sale de la casa hacia la tienda. Shopify no cambia: Medellín ya lo tenía.';
  document.getElementById('bdBatchLabel').hidden = kind !== 'recepcion';
  document.getElementById('bdBatch').hidden = kind !== 'recepcion';
  document.getElementById('bdSyncLabel').hidden = kind !== 'recepcion';
  document.getElementById('bdError').textContent = '';
  document.getElementById('bdBatch').value = '';
  const inp = document.getElementById('bdProduct'); inp.value = presetTitle || '';
  document.getElementById('bdModal').classList.add('open');
  if (presetTitle) await bodegaPickProduct(presetTitle); else { document.getElementById('bdSizes').innerHTML = '<span class="brief-empty">Elige un producto</span>'; document.getElementById('bdStockHint').textContent = ''; }
  setTimeout(() => inp.focus(), 50);
}
async function bodegaPickProduct(title){
  const p = (app.catalog || []).find(x => (x.title || '').toLowerCase() === (title || '').toLowerCase());
  const box = document.getElementById('bdSizes'), hint = document.getElementById('bdStockHint');
  if (!p){ bdSelected = null; box.innerHTML = '<span class="brief-empty">No está en el catálogo</span>'; hint.textContent = ''; return; }
  bdSelected = p;
  const casa = bodegaStock().filter(x => (x.gid || x.title) === (p.gid || p.title));
  const casaOf = sz => (casa.find(x => x.size === sz) || {}).casa || 0;
  const sizes = [...(p.sizes || [])].sort((a, b) => sizeOrderIndex(a.size) - sizeOrderIndex(b.size));
  box.innerHTML = sizes.map(x => `<label class="bd-sz"><b>${escapeHtml(x.size)}</b><small>${bdKind === 'traslado' ? casaOf(x.size) + ' en casa' : bdKind === 'devolucion' ? tiendaOf(p.gid, x.size) + ' en tienda' : 'casa ' + casaOf(x.size)}</small><input type="number" inputmode="numeric" min="0" ${bdKind === 'traslado' ? 'max="' + casaOf(x.size) + '"' : ''} placeholder="0" data-bd-size="${escapeHtml(x.size)}"></label>`).join('');
  hint.textContent = 'consultando Shopify Medellín…';
  try {
    const r = await fetch(BODEGA_FN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'stock', product_gid: p.gid }) });
    const j = await r.json();
    if (j.sizes){ bdMedellin = j.sizes; hint.textContent = 'Shopify Medellín: ' + j.sizes.map(x => `${x.size} ${x.available}`).join(' · '); }
    else hint.textContent = 'Shopify Medellín: sin datos';
  } catch(_) { hint.textContent = 'Shopify Medellín: sin conexión'; }
}
async function saveBodegaMove(){
  const err = document.getElementById('bdError'); err.textContent = '';
  if (!bdSelected){ err.textContent = 'Elige un producto del catálogo.'; return; }
  const lines = [...document.querySelectorAll('[data-bd-size]')].map(i => ({ size: i.getAttribute('data-bd-size'), qty: parseInt(i.value, 10) || 0 })).filter(l => l.qty > 0);
  if (!lines.length){ err.textContent = 'Pon al menos una unidad en alguna talla.'; return; }
  if (bdKind === 'traslado'){
    const casa = bodegaStock().filter(x => (x.gid || x.title) === (bdSelected.gid || bdSelected.title));
    const bad = lines.find(l => l.qty > ((casa.find(x => x.size === l.size) || {}).casa || 0));
    if (bad){ err.textContent = `En la casa no hay ${bad.qty} de la talla ${bad.size}.`; return; }
  }
  const btn = document.getElementById('bdSave'); btn.disabled = true; btn.textContent = 'Guardando…';
  const sync = bdKind === 'recepcion' && document.getElementById('bdSync').checked;
  const batch = document.getElementById('bdBatch').value.trim() || null;
  const rows = [];
  for (const l of lines){
    let synced = false, serr = null;
    if (sync){
      try {
        const r = await fetch(BODEGA_FN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'adjust', product_gid: bdSelected.gid, size: l.size, delta: l.qty, reason: 'received' }) });
        const j = await r.json(); if (j.ok) synced = true; else serr = j.error || 'error';
        if (j.needs_scope){ err.textContent = 'Shopify no dejó sumar: la app necesita el permiso write_inventory. Se guardó en la casa igual.'; }
      } catch(e){ serr = String(e); }
    }
    rows.push({ kind: bdKind, product_gid: bdSelected.gid, product_title: bdSelected.title, size: l.size, qty: l.qty,
      from_loc: bdKind === 'recepcion' ? 'proveedor' : bdKind === 'devolucion' ? 'tienda' : 'casa', to_loc: bdKind === 'traslado' ? 'tienda' : 'casa',
      batch_name: batch, shopify_synced: synced, shopify_error: serr, created_by: canonicalEmail(app.user.email) });
  }
  const { error } = await supabase.from('bodega_moves').insert(rows);
  if (!error && bdKind === 'traslado'){
    // la tienda confirma la caja en bodega.html
    await supabase.from('bodega_transfers').insert({ created_by: canonicalEmail(app.user.email), lines: lines.map(l => ({ product_gid: bdSelected.gid, product_title: bdSelected.title, size: l.size, qty: l.qty })) });
  }
  btn.disabled = false; btn.textContent = 'Guardar';
  if (error){ err.textContent = 'No se guardó: ' + error.message; return; }
  if (!err.textContent) document.getElementById('bdModal').classList.remove('open');
  await loadBodega();
}
document.addEventListener('click', e => {
  if (e.target.id === 'bdReceiveBtn') return openBodegaModal('recepcion');
  if (e.target.id === 'bdMoveBtn') return openBodegaModal('traslado');
  if (e.target.id === 'bdReturnBtn') return openBodegaModal('devolucion');
  if (e.target.id === 'bdSave') return saveBodegaMove();
});
document.addEventListener('change', e => { if (e.target.id === 'bdProduct') bodegaPickProduct(e.target.value); });


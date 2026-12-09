// LUXUR Ops · insumos.js
// Pestaña Insumos de Producción: garras (por diseño), botones, taches (solo Createxa, 2 por
// jean), etiquetas y marquillas. Cuánto hay en LUXUR, cuánto se le entregó a cada proveedor,
// cuánto le falta según lo que tiene en producción y cuánto pedir. Los números salen de las
// vistas supply_stock, supply_balance y pipeline_abierto; aquí solo se agrupa y se pinta.
// Estado propio: supplyItems, supplyMoves, supplyStockRows, supplyBalanceRows, pipelineAbierto.
import { app, supabase, escapeHtml, rtFmtD, canonicalEmail } from './core.js';

// ═══ Insumos · garras, botones, taches, etiquetas, marquillas ═══
let supplyItems = [], supplyMoves = [], supplyStockRows = [], supplyBalanceRows = [], pipelineAbierto = [];
const SUPPLY_KIND = { garra: 'Garra', boton: 'Botones', tache: 'Taches', etiqueta: 'Etiqueta', marquilla: 'Marquilla' };
const SUPPLY_GLYPH = { garra: 'G', boton: 'B', tache: 'T', etiqueta: 'E', marquilla: 'M' };
const CONSUMED_STAGES = ['proceso', 'lavanderia', 'terminacion', 'entrega'];
// Los números salen de las vistas de Postgres (supply_stock, supply_balance, pipeline_abierto): una sola verdad.
export async function loadSupplies(){
  const [it, mv, st, bal, pa] = await Promise.all([
    supabase.from('supply_items').select('*').order('kind').order('name'),
    supabase.from('supply_moves').select('*').order('created_at', { ascending: false }).limit(3000),
    supabase.from('supply_stock').select('*'),
    supabase.from('supply_balance').select('*'),
    supabase.from('pipeline_abierto').select('id,supplier_id,quantity,garra_id,insumos_consumidos,vencida')
  ]);
  if (it.error){ console.warn('supply_items', it.error.message); return; }
  supplyItems = it.data || []; supplyMoves = mv.data || []; supplyStockRows = st.data || []; supplyBalanceRows = bal.data || []; pipelineAbierto = pa.data || [];
  renderSupplies();
}
// ¿el insumo aplica a esta referencia?
function supplyApplies(item, e){
  if (item.kind === 'garra') return e.garra_id === item.id;
  if (item.kind === 'tache') return !item.only_supplier_id || item.only_supplier_id === e.supplier_id;
  return true;
}
// referencias abiertas que todavía no han consumido insumos (antes de proceso, y no vencidas)
function pendingEntries(){
  const consumed = new Set(supplyMoves.filter(m => m.kind === 'consumo').map(m => m.pipeline_id));
  return pipelineAbierto.filter(e => (e.quantity || 0) > 0 && !e.insumos_consumidos && !e.vencida && !consumed.has(e.id));
}
function supplyStock(item){ const r = supplyStockRows.find(x => x.item_id === item.id); return r ? r.en_luxur : 0; }
function supplyBySupplier(item){
  return supplyBalanceRows.filter(r => r.item_id === item.id).map(r => ({ s: app.suppliers.find(s => s.id === r.supplier_id) || { id: r.supplier_id, name: r.supplier_name }, entregado: r.entregado, devuelto: r.devuelto, consumido: r.consumido, tiene: r.tiene, necesita: r.necesita, falta: r.falta, refs: r.refs, aplica: true }))
    .sort((a, b) => b.necesita - a.necesita || a.s.name.localeCompare(b.s.name));
}
function supplyOrder(item){
  const falta = supplyBySupplier(item).reduce((n, x) => n + x.falta, 0);
  const stock = supplyStock(item);
  return { falta, stock, pedir: Math.max(0, falta + (item.reorder_point || 0) - stock) };
}
function supplyCard(item){
  const o = supplyOrder(item); const sup = supplyBySupplier(item).filter(x => x.falta > 0);
  const line = sup.length ? 'Falta entregar: ' + sup.map(x => `${escapeHtml(x.s.name)} ${x.falta.toLocaleString('es-CO')}`).join(', ') : 'Los talleres tienen lo que necesitan';
  return `<button class="inc ${o.pedir > 0 ? 'pedir' : 'ok'}" data-in-item="${item.id}">
    <div class="k">${SUPPLY_KIND[item.kind] || item.kind}</div>
    <div class="hd">${item.photo_url ? `<img src="${escapeHtml(item.photo_url)}" alt="" loading="lazy">` : `<span class="gl">${SUPPLY_GLYPH[item.kind] || '?'}</span>`}<div style="min-width:0"><div class="n">${o.stock.toLocaleString('es-CO')}<small>en LUXUR</small></div><div class="t">${escapeHtml(item.name)}</div></div></div>
    <div class="s">${line}</div>
    <div class="al">${o.pedir > 0 ? `Pedir ${o.pedir.toLocaleString('es-CO')}${item.vendor ? ' a ' + escapeHtml(item.vendor) : ''}` : 'Alcanza'}</div>
  </button>`;
}
export function renderSupplies(){
  const hero = document.getElementById('inHero'); if (!hero) return;
  const items = supplyItems.filter(i => i.active);
  const orders = items.map(i => ({ i, ...supplyOrder(i) })).filter(x => x.pedir > 0).sort((a, b) => b.pedir - a.pedir);
  const faltan = items.map(i => ({ i, f: supplyBySupplier(i).reduce((n, x) => n + x.falta, 0) })).filter(x => x.f > 0);
  const pend = pendingEntries(); const units = pend.reduce((n, e) => n + e.quantity, 0);
  const sinGarra = pend.filter(e => !e.garra_id);
  let s = units ? `Hay <b>${units.toLocaleString('es-CO')}</b> jeans por confeccionar en <b>${pend.length}</b> referencias.` : 'No hay referencias esperando insumos.';
  if (faltan.length) s += ` A los talleres les falta <em>${faltan.map(x => x.i.name).slice(0, 3).join(', ')}${faltan.length > 3 ? ' y más' : ''}</em>.`;
  else if (units) s += ' Los talleres tienen todo lo que necesitan.';
  if (orders.length) s += ` Toca pedir <b>${orders.length === 1 ? 'un insumo' : orders.length + ' insumos'}</b>.`;
  hero.innerHTML = `<div class="k">Insumos para los talleres</div><p class="say">${s}</p>`;
  const or = document.getElementById('inOrderRail');
  document.getElementById('inOrderMeta').textContent = orders.length ? `${orders.length}` : 'nada';
  or.innerHTML = orders.length ? orders.map(x => `<button class="inc pedir" data-in-item="${x.i.id}"><div class="k">${SUPPLY_KIND[x.i.kind]}</div><div class="hd"><div><div class="n">${x.pedir.toLocaleString('es-CO')}<small>por pedir</small></div><div class="t">${escapeHtml(x.i.name)}</div></div></div><div class="s">${x.i.vendor ? 'A ' + escapeHtml(x.i.vendor) + ', ' : ''}tarda ${x.i.lead_days || 15} días${x.i.min_order ? ', mínimo ' + x.i.min_order.toLocaleString('es-CO') : ''}. Faltan ${x.falta.toLocaleString('es-CO')} en talleres y hay ${x.stock.toLocaleString('es-CO')} en LUXUR</div></button>`).join('') : '<div class="fa-empty" style="flex:1 0 100%">No hay que pedir nada por ahora</div>';
  document.getElementById('inItems').innerHTML = items.map(supplyCard).join('') + '<button class="inc add" id="inNewInline">+ Nuevo insumo</button>';
  const sr = document.getElementById('inSuppliers');
  sr.innerHTML = app.suppliers.map(sp => {
    const refs = pend.filter(e => e.supplier_id === sp.id); const u = refs.reduce((n, e) => n + e.quantity, 0);
    const falt = items.map(i => ({ i, x: supplyBySupplier(i).find(y => y.s.id === sp.id) })).filter(z => z.x && z.x.falta > 0);
    return `<div class="inc ${falt.length ? '' : 'ok'}" style="cursor:default"><div class="k">Taller</div><div class="hd"><div><div class="n">${u.toLocaleString('es-CO')}<small>jeans por confeccionar</small></div><div class="t">${escapeHtml(sp.name)}</div></div></div><div class="s">${refs.length} ${refs.length === 1 ? 'referencia' : 'referencias'} abiertas</div><div class="al">${falt.length ? 'Le falta ' + falt.map(z => `${escapeHtml(z.i.name)} ${z.x.falta.toLocaleString('es-CO')}`).join(', ') : 'Tiene todo'}</div></div>`;
  }).join('');
  document.getElementById('inGarraHint').textContent = sinGarra.length ? `${sinGarra.length} ${sinGarra.length === 1 ? 'referencia abierta no tiene' : 'referencias abiertas no tienen'} garra asignada: ábrelas en Lotes y elige la garra para que cuente aquí` : '';
  document.querySelectorAll('[data-in-item]').forEach(b => b.addEventListener('click', () => openSupplySheet(b.getAttribute('data-in-item'))));
  const nw = document.getElementById('inNewInline'); if (nw) nw.addEventListener('click', () => openSupplyForm(null));
}
function inSheet(html){ const sh = document.getElementById('inSheet'); document.getElementById('inSheetBody').innerHTML = '<div class="gr"></div>' + html; sh.classList.add('on'); return sh; }
function closeInSheet(){ document.getElementById('inSheet').classList.remove('on'); }
function openSupplySheet(id){
  const item = supplyItems.find(x => x.id === id); if (!item) return;
  const o = supplyOrder(item); const rows = supplyBySupplier(item);
  const hist = supplyMoves.filter(m => m.item_id === id).slice(0, 30);
  const sh = inSheet(`<div style="display:flex;gap:14px;align-items:center;margin-bottom:12px">${item.photo_url ? `<img src="${escapeHtml(item.photo_url)}" alt="" style="width:64px;height:64px;border-radius:16px;object-fit:cover;flex:none">` : `<span class="gl" style="width:64px;height:64px;border-radius:16px;background:var(--cream-dark);display:flex;align-items:center;justify-content:center;font-family:Poppins;font-weight:300;font-size:26px;color:var(--rosa-deep);flex:none">${SUPPLY_GLYPH[item.kind]}</span>`}
      <div><div class="sh-lbl" style="margin:0 0 2px">${SUPPLY_KIND[item.kind]}, ${item.per_jean} por jean</div><h3>${escapeHtml(item.name)}</h3><div class="sub" style="margin:0">${o.stock.toLocaleString('es-CO')} en LUXUR${o.pedir > 0 ? `, <b style="color:var(--red-out)">pedir ${o.pedir.toLocaleString('es-CO')}</b>` : ', alcanza'}${item.vendor ? '. Lo hace ' + escapeHtml(item.vendor) : ''}</div></div></div>
    <div class="sh-acts" style="margin:0 0 14px"><button class="sh-btn rosa" data-in-act="entrega">Entregar a taller</button><button class="sh-btn" data-in-act="compra">Llegó compra</button><button class="sh-btn" data-in-act="ajuste">Ajustar</button><button class="sh-btn" data-in-act="edit">Editar</button></div>
    <div class="sh-lbl">Por taller</div>
    ${rows.map(x => `<div class="in-sup"><div class="h"><b>${escapeHtml(x.s.name)}</b><span>${x.refs} ${x.refs === 1 ? 'referencia' : 'referencias'} por confeccionar</span></div>
      <div class="g"><div><b>${x.entregado.toLocaleString('es-CO')}</b><small>entregado</small></div><div><b>${x.consumido.toLocaleString('es-CO')}</b><small>usado</small></div><div><b>${x.tiene.toLocaleString('es-CO')}</b><small>tiene</small></div><div class="${x.falta > 0 ? 'bad' : ''}"><b>${x.falta > 0 ? x.falta.toLocaleString('es-CO') : 'ok'}</b><small>${x.falta > 0 ? 'le falta' : 'necesita ' + x.necesita.toLocaleString('es-CO')}</small></div></div></div>`).join('')}
    <div class="sh-lbl">Historial</div>
    ${hist.length ? hist.map(m => { const sp = app.suppliers.find(s => s.id === m.supplier_id); const inn = m.kind === 'compra' || m.kind === 'devolucion' || (m.kind === 'ajuste' && m.qty > 0);
      return `<div class="mvl ${inn ? 'in' : 'out'}"><b>${inn ? '+' : '−'}${Math.abs(m.qty).toLocaleString('es-CO')}</b><div style="flex:1;min-width:0">${m.kind === 'compra' ? 'Compra' : m.kind === 'entrega' ? 'Entregado a ' + escapeHtml(sp?.name || 'taller') : m.kind === 'devolucion' ? 'Devuelto por ' + escapeHtml(sp?.name || 'taller') : m.kind === 'consumo' ? 'Usado en ' + escapeHtml(sp?.name || 'taller') : 'Ajuste'}<small>${rtFmtD(m.created_at.slice(0,10))}${m.created_by ? ', ' + escapeHtml(m.created_by.split('@')[0]) : ''}${m.note ? ', ' + escapeHtml(m.note) : ''}</small></div></div>`; }).join('') : '<div class="fa-empty">Sin movimientos todavía</div>'}
    <div class="sh-acts"><button class="sh-btn" data-in-close style="flex:1">Cerrar</button></div>`);
  sh.querySelectorAll('[data-in-act]').forEach(b => b.addEventListener('click', () => { const a = b.getAttribute('data-in-act'); a === 'edit' ? openSupplyForm(item) : openSupplyMove(a, item); }));
}
function openSupplyMove(kind, preset){
  const items = supplyItems.filter(i => i.active);
  const title = kind === 'entrega' ? 'Entregar a un taller' : kind === 'compra' ? 'Llegó compra' : kind === 'devolucion' ? 'Taller devuelve' : 'Ajustar inventario';
  const sh = inSheet(`<h3>${title}</h3><div class="sub">${kind === 'entrega' ? 'Sale de LUXUR hacia el proveedor' : kind === 'compra' ? 'Entra insumo a LUXUR' : kind === 'devolucion' ? 'Vuelve del taller a LUXUR' : 'Corrige lo que hay en LUXUR, en más o en menos'}</div>
    <div class="sh-lbl">Insumo</div><div class="chips" id="inMvItem">${items.map(i => `<button type="button" class="${preset && preset.id === i.id ? 'on' : ''}" data-id="${i.id}">${escapeHtml(i.name)}</button>`).join('')}</div>
    ${kind === 'entrega' || kind === 'devolucion' ? `<div class="sh-lbl">Taller</div><div class="chips" id="inMvSup">${app.suppliers.map(s => `<button type="button" data-id="${s.id}">${escapeHtml(s.name)}</button>`).join('')}</div>` : ''}
    <div class="sh-lbl">Cantidad</div><input class="sh-inp" id="inMvQty" type="number" inputmode="numeric" placeholder="${kind === 'ajuste' ? 'Usa menos para restar, ej: -50' : 'ej: 500'}">
    <input class="sh-inp" id="inMvNote" placeholder="Nota (opcional)">
    <div class="sh-err" id="inMvErr"></div>
    <div class="sh-acts"><button class="sh-btn primary" id="inMvSave">Guardar</button><button class="sh-btn" data-in-close>Cancelar</button></div>`);
  sh.querySelectorAll('#inMvItem button, #inMvSup button').forEach(b => b.addEventListener('click', () => { b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); }));
  document.getElementById('inMvSave').addEventListener('click', async () => {
    const err = document.getElementById('inMvErr'); err.textContent = '';
    const itemId = sh.querySelector('#inMvItem button.on')?.getAttribute('data-id');
    const supId = sh.querySelector('#inMvSup button.on')?.getAttribute('data-id') || null;
    const qty = parseInt(document.getElementById('inMvQty').value, 10);
    if (!itemId){ err.textContent = 'Elige el insumo.'; return; }
    if ((kind === 'entrega' || kind === 'devolucion') && !supId){ err.textContent = 'Elige el taller.'; return; }
    if (!qty || (kind !== 'ajuste' && qty <= 0)){ err.textContent = 'Pon una cantidad.'; return; }
    const item = supplyItems.find(i => i.id === itemId);
    if (kind === 'entrega' && qty > supplyStock(item)){ err.textContent = `En LUXUR solo hay ${supplyStock(item).toLocaleString('es-CO')}.`; return; }
    const btn = document.getElementById('inMvSave'); btn.disabled = true; btn.textContent = 'Guardando…';
    const { error } = await supabase.from('supply_moves').insert({ item_id: itemId, kind, qty, supplier_id: supId, note: document.getElementById('inMvNote').value.trim() || null, created_by: canonicalEmail(app.user.email) });
    btn.disabled = false; btn.textContent = 'Guardar';
    if (error){ err.textContent = 'No se guardó: ' + error.message; return; }
    closeInSheet(); await loadSupplies();
  });
}
function openSupplyForm(item){
  const createxa = app.suppliers.find(s => /createxa/i.test(s.name));
  const sh = inSheet(`<h3>${item ? 'Editar insumo' : 'Nuevo insumo'}</h3><div class="sub">${item ? '' : 'Por ejemplo, un diseño de garra nuevo'}</div>
    <div class="sh-lbl">Tipo</div><div class="chips" id="inFKind">${Object.entries(SUPPLY_KIND).map(([k, v]) => `<button type="button" class="${(item ? item.kind : 'garra') === k ? 'on' : ''}" data-id="${k}">${v}</button>`).join('')}</div>
    <div class="sh-lbl">Nombre o diseño</div><input class="sh-inp" id="inFName" placeholder="ej: Garra cuero negra" value="${escapeHtml(item?.name || '')}">
    <div class="sh-lbl">Cuántos lleva cada jean</div><input class="sh-inp" id="inFPer" type="number" inputmode="numeric" value="${item?.per_jean ?? 1}">
    <div class="sh-lbl">Solo para un taller</div><div class="chips" id="inFOnly"><button type="button" class="${!item?.only_supplier_id ? 'on' : ''}" data-id="">Todos</button>${app.suppliers.map(s => `<button type="button" class="${item?.only_supplier_id === s.id ? 'on' : ''}" data-id="${s.id}">${escapeHtml(s.name)}</button>`).join('')}</div>
    <div class="sh-lbl">Quién lo fabrica y cuánto tarda</div><input class="sh-inp" id="inFVendor" placeholder="Proveedor del insumo" value="${escapeHtml(item?.vendor || '')}"><input class="sh-inp" id="inFLead" type="number" inputmode="numeric" placeholder="Días de entrega" value="${item?.lead_days ?? 15}">
    <div class="sh-lbl">Pedido mínimo y colchón para avisar</div><input class="sh-inp" id="inFMin" type="number" inputmode="numeric" placeholder="Pedido mínimo" value="${item?.min_order ?? 0}"><input class="sh-inp" id="inFRe" type="number" inputmode="numeric" placeholder="Avisar cuando queden menos de" value="${item?.reorder_point ?? 0}">
    <div class="sh-lbl">Foto (URL, opcional)</div><input class="sh-inp" id="inFPhoto" placeholder="https://…" value="${escapeHtml(item?.photo_url || '')}">
    <div class="sh-err" id="inFErr"></div>
    <div class="sh-acts"><button class="sh-btn primary" id="inFSave">Guardar</button>${item ? '<button class="sh-btn" id="inFOff" style="color:var(--red-out)">Dar de baja</button>' : ''}<button class="sh-btn" data-in-close>Cancelar</button></div>`);
  sh.querySelectorAll('#inFKind button, #inFOnly button').forEach(b => b.addEventListener('click', () => { b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); }));
  if (!item && createxa){ /* taches: por defecto solo Createxa */ sh.querySelector('#inFKind').addEventListener('click', () => { const k = sh.querySelector('#inFKind button.on')?.getAttribute('data-id'); if (k === 'tache'){ sh.querySelectorAll('#inFOnly button').forEach(x => x.classList.toggle('on', x.getAttribute('data-id') === createxa.id)); } }); }
  document.getElementById('inFSave').addEventListener('click', async () => {
    const err = document.getElementById('inFErr'); err.textContent = '';
    const row = { kind: sh.querySelector('#inFKind button.on')?.getAttribute('data-id') || 'garra', name: document.getElementById('inFName').value.trim(), per_jean: parseInt(document.getElementById('inFPer').value, 10) || 1,
      only_supplier_id: sh.querySelector('#inFOnly button.on')?.getAttribute('data-id') || null, vendor: document.getElementById('inFVendor').value.trim() || null, lead_days: parseInt(document.getElementById('inFLead').value, 10) || 15,
      min_order: parseInt(document.getElementById('inFMin').value, 10) || 0, reorder_point: parseInt(document.getElementById('inFRe').value, 10) || 0, photo_url: document.getElementById('inFPhoto').value.trim() || null };
    if (!row.name){ err.textContent = 'Ponle nombre.'; return; }
    const q = item ? supabase.from('supply_items').update(row).eq('id', item.id) : supabase.from('supply_items').insert(row);
    const { error } = await q; if (error){ err.textContent = 'No se guardó: ' + error.message; return; }
    closeInSheet(); await loadSupplies();
  });
  const off = document.getElementById('inFOff'); if (off) off.addEventListener('click', async () => { if (!confirm(`¿Dar de baja "${item.name}"? El historial se conserva.`)) return; await supabase.from('supply_items').update({ active: false }).eq('id', item.id); closeInSheet(); await loadSupplies(); });
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-in-close]')) return closeInSheet();
  if (e.target.id === 'inBuyBtn') return openSupplyMove('compra', null);
  if (e.target.id === 'inDeliverBtn') return openSupplyMove('entrega', null);
  if (e.target.id === 'inNewBtn') return openSupplyForm(null);
});

// Etapas a nivel LOTE (Corte → Lavandería)

// Para el formulario de referencia (selector de garra) en Producción
export function garraItems(){ return (supplyItems || []).filter(x => x.kind === 'garra' && x.active); }

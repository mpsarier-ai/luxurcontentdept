// LUXUR Ops · produccion.js
// Sección Producción del hub: Tablero (pipeline por etapa, lotes y referencias, vencidas), chips de
// proveedor y enlace al portal, cobertura y rotación de jeans, modales de referencia, lote y
// proveedor, y el puente desde Analytics (Restock / Lote). Estado propio: currentSupplier,
// selectedProdItem, editingEntryId, editingBatchId y compañía. Los datos viven en core.app
// (pipeline, batches, suppliers, catalog). Plan e Insumos son módulos aparte.
import { app, supabase, MONTH_ABBR, escapeHtml, rtFmtD, shortNameFa, fmtCOP, team, findCatalogPhoto, daysSinceCreated } from './core.js';
import { showHubSection } from './nav.js';
import { loadSupplies, renderSupplies, garraItems } from './insumos.js';
import { loadNeedPlan, renderNeed } from './plan-compra.js';

// === Producción · cobertura y rotación de jeans ===
const COVERAGE_MIN = 2560;   // stock de jeans + producción no puede bajar de esto
let rotTab = 'slow';
// Producción total sin filtro de proveedor: la cobertura es de toda la marca.
function totalInProduction(){
  const vb = {}, sa = [];
  (app.pipeline || []).forEach(e => { if (e.batch_id) (vb[e.batch_id] = vb[e.batch_id] || []).push(e); else sa.push(e); });
  let n = 0;
  (app.batches || []).forEach(b => {
    if (b.batch_stage === 'entrega') return;
    const vars = vb[b.id] || [];
    if (!vars.length){ n += b.total_quantity || 0; return; }
    vars.forEach(v => { if (!(v.stage === 'entrega' || v.status === 'llego')) n += v.quantity || 0; });
  });
  sa.forEach(e => { if (!(e.stage === 'entrega' || e.status === 'llego')) n += e.quantity || 0; });
  return n;
}
function jeanStockUnits(){
  let n = 0;
  (app.catalog || []).forEach(p => { if ((p.title || '').toUpperCase().startsWith('JEAN')) (p.sizes || []).forEach(sz => { n += Math.max(0, sz.available ?? 0); }); });
  return n;
}
function renderCoverage(){
  const el = document.getElementById('covCard');
  if (!el) return;
  const stock = jeanStockUnits(), prod = totalInProduction(), total = stock + prod;
  const bad = total < COVERAGE_MIN;
  const max = Math.max(COVERAGE_MIN, total);
  el.classList.toggle('bad', bad);
  el.innerHTML = `<div class="cov-top"><span class="cov-t">Stock + producción · mínimo ${COVERAGE_MIN.toLocaleString('es-CO')}</span>
      <span class="cov-n">${total.toLocaleString('es-CO')} <small>/ ${COVERAGE_MIN.toLocaleString('es-CO')} unds</small></span></div>
    <div class="cov-bar"><i style="width:${100 * stock / max}%;float:left"></i><i class="p" style="width:${100 * prod / max}%;float:left"></i>
      <b style="position:absolute;left:${100 * COVERAGE_MIN / max}%;top:-3px;width:2px;height:14px;background:var(--black)"></b></div>
    <div class="cov-s">${bad
      ? `Faltan ${(COVERAGE_MIN - total).toLocaleString('es-CO')} unidades para el mínimo: hay que meter producción. Stock ${stock.toLocaleString('es-CO')} · en producción ${prod.toLocaleString('es-CO')}.`
      : `Cubierto: ${(total - COVERAGE_MIN).toLocaleString('es-CO')} unidades por encima del mínimo. Stock ${stock.toLocaleString('es-CO')} · en producción ${prod.toLocaleString('es-CO')}.`}</div>`;
}
// Curva de rotación: 30 % a los 30 días, 60 % a los 90. Desde la semana 2 ya se
// compara contra la curva (lineal hasta el día 30, luego hasta el 90).
function rotationTarget(age){
  if (age <= 30) return 0.30 * age / 30;
  if (age <= 90) return 0.30 + 0.30 * (age - 30) / 60;
  return 0.60;
}
function rotationOf(p){
  const age = daysSinceCreated(p);
  const stock = Math.max(0, p.total ?? 0);
  const u30 = p.units30d_native ?? p.units30d ?? 0;
  const u90 = p.units90d_native ?? p.units90d ?? null;
  // Ventana = vida del producto, hasta 90 días. Más de 30 días sin dato de 90 → estimado.
  let sold, approx = false;
  if (age <= 30) sold = u30;
  else if (u90 != null) sold = u90;
  else { sold = Math.round(u30 * Math.min(age, 90) / 30); approx = true; }
  if (sold + stock <= 0) return null;
  const st = sold / (sold + stock);
  const target = rotationTarget(Math.min(age, 90));
  const cls = age < 14 ? 'nuevo' : st >= target ? 'rota' : 'slow';
  return { p, age, stock, sold, st, target, cls, approx };
}
function renderRotation(){
  const el = document.getElementById('rotList'), hint = document.getElementById('rotHint');
  if (!el) return;
  const all = (app.catalog || []).filter(p => /^JEAN[\s·\-]/i.test((p.title || '').trim())).map(rotationOf).filter(Boolean);
  const by = { slow: [], rota: [], nuevo: [] };
  all.forEach(r => by[r.cls].push(r));
  const units = k => by[k].reduce((n, r) => n + r.stock, 0);
  document.querySelectorAll('.mk-tab[data-rot]').forEach(b => {
    const k = b.getAttribute('data-rot');
    const lbl = { slow: 'Slow movers', rota: 'Rotan', nuevo: 'En observación' }[k];
    b.textContent = `${lbl} · ${by[k].length}`;
  });
  if (hint) hint.textContent = `${{ slow: 'Slow movers', rota: 'Rotan', nuevo: 'En observación' }[rotTab]} · ${units(rotTab).toLocaleString('es-CO')} unds`;
  // En la tarjeta principal "Stock actual": cuánto de ese stock rota y cuánto está parado
  const sp = document.getElementById('kpiStockSplit');
  if (sp){
    const row = (k, lbl) => by[k].length ? `<button class="pk-sp ${k}" data-rot-go="${k}"><span>${lbl} · ${by[k].length} ref</span><b>${units(k).toLocaleString('es-CO')}</b></button>` : '';
    sp.innerHTML = row('rota', 'Rotan') + row('slow', 'Slow movers') + row('nuevo', 'Observación');
  }
  const list = by[rotTab].sort((a, b) => rotTab === 'slow' ? (b.stock - a.stock) : rotTab === 'rota' ? (b.st - a.st) : (a.age - b.age));
  if (!list.length){ el.innerHTML = `<div class="tl-hint">${rotTab === 'slow' ? '✓ Ningún jean por debajo de la curva' : 'Nada en esta vista'}</div>`; return; }
  const pct = v => Math.round(v * 100) + '%';
  el.innerHTML = list.map(r => {
    const why = r.cls === 'nuevo' ? `${r.age} días · se clasifica desde la semana 2`
      : r.cls === 'slow' ? `rota ${pct(r.st)} · a los ${Math.min(r.age, 90)} días debía ir en ${pct(r.target)}`
      : `rota ${pct(r.st)} · meta ${pct(r.target)} a los ${Math.min(r.age, 90)} días`;
    return `<div class="rot-row ${r.cls}">
      ${r.p.image ? `<img class="env-ph" src="${escapeHtml(r.p.image)}" alt="" loading="lazy" style="height:56px">` : '<span class="env-ph"></span>'}
      <div style="min-width:0"><div class="t">${escapeHtml(shortNameFa(r.p.title))}</div>
        <div class="s">${why} · ${r.age > 90 ? 'últimos 90 días' : r.age + ' días en tienda'}${r.approx ? ' · aprox' : ''}</div>
        <div class="rot-meter"><i style="width:${Math.min(100, r.st * 100)}%"></i><b style="left:${Math.min(100, r.target * 100)}%"></b></div></div>
      <div class="n">${r.stock}<small>en stock</small></div></div>`;
  }).join('');
}
document.addEventListener('click', e => {
  const go = e.target.closest('[data-rot-go]');
  if (go){
    rotTab = go.getAttribute('data-rot-go');
    document.querySelectorAll('.mk-tab[data-rot]').forEach(x => x.classList.toggle('active', x.getAttribute('data-rot') === rotTab));
    renderRotation();
    document.getElementById('rotSheet')?.classList.add('on');
    return;
  }
  if (e.target.closest('[data-rot-close]')){ document.getElementById('rotSheet')?.classList.remove('on'); return; }
  const t = e.target.closest('.mk-tab[data-rot]');
  if (!t) return;
  rotTab = t.getAttribute('data-rot');
  document.querySelectorAll('.mk-tab[data-rot]').forEach(x => x.classList.toggle('active', x === t));
  renderRotation();
});

// Bodega: ver assets/bodega.js
// Envíos: ver assets/envios.js

// pipeline y batches viven en core.app

export async function loadPipeline(){
  // Carga app.batches + app.pipeline en paralelo
  const [pipeRes, batchRes] = await Promise.all([
    supabase.from('product_pipeline').select('*').order('tentative_date', { ascending: true }),
    supabase.from('production_batches').select('*').order('tentative_date', { ascending: true }),
  ]);
  if (pipeRes.error){ console.error('pipeline', pipeRes.error); document.getElementById('timeline').innerHTML = `<div class="empty-state">Error: ${escapeHtml(pipeRes.error.message)}</div>`; return; }
  app.pipeline = pipeRes.data || [];
  app.batches = batchRes.error ? [] : (batchRes.data || []);
  if (batchRes.error) console.warn('batches load failed (¿corriste production_batches_upgrade.sql?):', batchRes.error.message);
  renderPipeline();
  // Jeans (Analytics) usa el pipeline para el último restock de cada jean
  window.dispatchEvent(new Event('pipeline-loaded'));
  loadSupplierLink();
  loadNeedPlan().then(renderNeed).catch(e => console.warn('need', e));
  loadSupplies().catch(e => console.warn('insumos', e));
}

// Insumos: ver assets/insumos.js

const BATCH_STAGES = [
  { key: 'corte',      short: 'Corte',   label: 'Corte' },
  { key: 'confeccion', short: 'Confec',  label: 'Confección' },
  { key: 'proceso',    short: 'Proc',    label: 'Proceso' },
  { key: 'lavanderia', short: 'Lavand',  label: 'Lavandería' },
];
function getBatchStages(hasProceso){
  return hasProceso !== false ? BATCH_STAGES : BATCH_STAGES.filter(s => s.key !== 'proceso');
}

// === Sistema multi-proveedor + KPI dashboard ===
// app.suppliers vive en core.app.suppliers
let currentSupplierId = null;    // null = "Todos"
let currentSupplier = null;      // el objeto (o null si "Todos")
export const DEFAULT_COST_COP = 25000;  // fallback si nada seteado


export async function loadSuppliers(){
  try {
    const { data, error } = await supabase
      .from('suppliers').select('id,name,token,default_unit_cost,phone,notes,flow_type,stage_days')
      .order('created_at');
    if (error) throw error;
    app.suppliers = data || [];
    renderSupplierChips();
    updateSupplierLinkBox();
    // Re-render del pipeline: los steppers dependen del flow_type del proveedor
    // y este fetch termina DESPUÉS del primer renderPipeline (race en init)
    try { renderPipeline(); } catch(_) {}
  } catch (err) {
    console.warn('No se pudo cargar suppliers:', err && err.message);
    app.suppliers = [];
    renderSupplierChips();
  }
  try { renderSupplies(); } catch(_) {}
}

function renderSupplierChips(){
  const el = document.getElementById('supplierChips');
  if (!el) return;
  const chips = [];
  chips.push(`<button class="sup-chip ${currentSupplierId === null ? 'active' : ''}" data-sup-select="all">Todos</button>`);
  for (const s of app.suppliers){
    const isActive = s.id === currentSupplierId;
    chips.push(`<button class="sup-chip ${isActive ? 'active' : ''}" data-sup-select="${s.id}" data-sup-edit>${escapeHtml(s.name)}</button>`);
  }
  chips.push(`<button class="sup-chip add" data-sup-new>+ Nuevo</button>`);
  el.innerHTML = chips.join('');
  el.querySelectorAll('[data-sup-select]').forEach(b => {
    b.addEventListener('click', (e) => {
      const id = b.getAttribute('data-sup-select');
      // Long-press / doble click abre editar (sino selección normal)
      if (b.dataset.suppressClick === '1') return;
      currentSupplierId = id === 'all' ? null : id;
      currentSupplier = app.suppliers.find(x => x.id === currentSupplierId) || null;
      renderSupplierChips();
      updateSupplierLinkBox();
      renderPipeline(); // re-filtrar timeline por proveedor
    });
    // Editar con dblclick sobre un chip de proveedor real
    if (b.hasAttribute('data-sup-edit')){
      b.addEventListener('dblclick', (e) => {
        e.preventDefault();
        const id = b.getAttribute('data-sup-select');
        openSupplierModal(id);
      });
    }
  });
  const newBtn = el.querySelector('[data-sup-new]');
  if (newBtn) newBtn.addEventListener('click', () => openSupplierModal(null));
}

function updateSupplierLinkBox(){
  const box = document.getElementById('supplierLinkBox');
  if (!box) return;
  if (!currentSupplierId){
    // "Todos" no tiene un link — se oculta
    box.hidden = true;
    return;
  }
  const s = app.suppliers.find(x => x.id === currentSupplierId);
  if (!s){ box.hidden = true; return; }
  currentSupplier = s;
  document.getElementById('slbName').textContent = s.name || 'Proveedor';
  box.hidden = false;
}

// Costo unitario efectivo de una entry: unit_cost > supplier.default_unit_cost > DEFAULT_COST_COP
function effectiveCost(entry, supplierId){
  if (entry && entry.unit_cost) return Number(entry.unit_cost);
  const sid = supplierId || entry?.supplier_id;
  if (sid){
    const sup = app.suppliers.find(x => x.id === sid);
    if (sup && sup.default_unit_cost) return Number(sup.default_unit_cost);
  }
  return DEFAULT_COST_COP;
}

// Compat: mantiene el nombre viejo para no romper llamadas anteriores
async function loadSupplierLink(){ await loadSuppliers(); }

// Handler del botón Copiar (el botón ya está en el DOM cuando este módulo corre)
{
  const btn = document.getElementById('slbCopy');
  if (btn){
    btn.addEventListener('click', async () => {
      if (!currentSupplier) return;
      const url = `${window.location.origin}/s/${currentSupplier.token}`;
      try {
        await navigator.clipboard.writeText(url);
        btn.classList.add('copied');
        const orig = btn.innerHTML;
        btn.innerHTML = '✓ Link copiado';
        setTimeout(() => { btn.classList.remove('copied'); btn.innerHTML = orig; }, 1800);
      } catch {
        prompt('Copiá este link y enviáselo al proveedor:', url);
      }
    });
  }
}

// Etapas de producción · stage = última completada (null = primera en curso)
const PROD_STAGES_FULL = [
  { key: 'pre', short: 'Pre', long: 'Pre · muestra' },
  { key: 'corte', short: 'Corte', long: 'Corte' },
  { key: 'confeccion', short: 'Confec.', long: 'Confección' },
  { key: 'proceso', short: 'Proceso', long: 'Proceso' },
  { key: 'lavanderia', short: 'Lavand.', long: 'Lavandería' },
  { key: 'terminacion', short: 'Termin.', long: 'Terminación' },
  { key: 'entrega', short: 'Entrega', long: 'Entrega' },
];
// Flujo simple (ej AXSPEN): Planeado → Pagado → Entregado → Terminación → Listo
// (key terminal se mantiene 'entrega' para compat con la lógica de completado)
const PROD_STAGES_SIMPLE = [
  { key: 'planeado', short: 'Planeado', long: 'Planeado' },
  { key: 'pagado', short: 'Pagado', long: 'Pagado' },
  { key: 'entregado', short: 'Entregado', long: 'Entregado' },
  { key: 'terminacion', short: 'Termin.', long: 'Terminación' },
  { key: 'entrega', short: 'Listo', long: 'Listo' },
];
function getProdStages(hasProceso){
  return hasProceso !== false ? PROD_STAGES_FULL : PROD_STAGES_FULL.filter(s => s.key !== 'proceso');
}
// Flujo según el proveedor de la entry (simple vs full)
function getFlowStages(entry){
  const sup = app.suppliers.find(s => s.id === entry.supplier_id);
  if (sup && sup.flow_type === 'simple') return PROD_STAGES_SIMPLE;
  return getProdStages(entry.has_proceso);
}

// Calcula duración de cada etapa basándose en stage_history
// Empieza desde created_at (cuando se creó la entrada) o el primer history entry si falta
// Meta de días por etapa: suppliers.stage_days (editable en DB) con fallback
const STAGE_DAYS_DEFAULT = { corte:4, confeccion:8, proceso:17, lavanderia:21, terminacion:4, entrega:2, planeado:1, pagado:1, entregado:3 };
function stageGoalDays(supplierId, key){
  const sup = app.suppliers.find(x => x.id === supplierId);
  const v = sup && sup.stage_days && sup.stage_days[key];
  const n = v != null ? Number(v) : STAGE_DAYS_DEFAULT[key];
  return Number.isFinite(n) ? n : null;
}

// "5d de 4d" (rojo si se pasó de la meta) · pendientes muestran "meta 4d"
function stageDaysLabel(it){
  if (it.isDone || it.isCurrent){
    if (it.days == null) return '';
    const over = it.goal != null && it.days > it.goal;
    return `<span class="tl-stage-days${over ? ' over' : ''}">${it.days}d${it.goal != null ? ` de ${it.goal}d` : ''}</span>`;
  }
  return it.goal != null ? `<span class="tl-stage-days goal">meta ${it.goal}d</span>` : '';
}

function computeStageTimings(entry, stages){
  const history = Array.isArray(entry.stage_history) ? entry.stage_history : [];
  // Toma la PRIMERA aparición de cada etapa (no la última — si el proveedor reclickea
  // queremos el momento real en que terminó)
  const completedAt = {};
  for (const h of history){
    if (h && h.stage && h.at && !completedAt[h.stage]) completedAt[h.stage] = new Date(h.at);
  }
  // Punto de partida del flujo: created_at de la entrada
  const startedAt = entry.created_at ? new Date(entry.created_at) : null;
  const now = new Date();
  const lastDoneIdx = entry.stage ? stages.findIndex(s => s.key === entry.stage) : -1;
  const isFullyDone = lastDoneIdx === stages.length - 1;
  // Para cada etapa calculá duración (días)
  const result = [];
  let prevAt = startedAt;
  let totalMs = 0;
  for (let i = 0; i < stages.length; i++){
    const s = stages[i];
    const isDone = i <= lastDoneIdx;
    const isCurrent = !isFullyDone && i === lastDoneIdx + 1;
    let days = null, isOngoing = false;
    if (isDone){
      const at = completedAt[s.key];
      if (at && prevAt && s.key !== 'pre') {
        days = Math.max(0, Math.round((at - prevAt) / 86400000));
        totalMs += (at - prevAt);
      }
      prevAt = at || prevAt;
    } else if (isCurrent && s.key !== 'pre'){
      if (prevAt){
        days = Math.max(0, Math.round((now - prevAt) / 86400000));
        isOngoing = true;
      }
    }
    const goal = stageGoalDays(entry.supplier_id, s.key);
    result.push({ stage: s, isDone, isCurrent, days, isOngoing, goal });
  }
  const totalDays = totalMs > 0 ? Math.round(totalMs / 86400000) : null;
  // Días que FALTAN si el resto va al ritmo de las metas: lo que le queda a la
  // etapa actual (0 si ya se pasó de su meta) + metas completas de las pendientes
  let remainingDays = 0, haveGoals = false;
  result.forEach(it => {
    if (it.isDone) return;
    if (it.goal == null) return;
    haveGoals = true;
    remainingDays += it.isCurrent ? Math.max(0, it.goal - (it.days || 0)) : it.goal;
  });
  if (!haveGoals) remainingDays = null;
  return { items: result, totalDays, lastDoneIdx, isFullyDone, remainingDays };
}

function renderStepperInline(e){
  const stages = getFlowStages(e);
  const { items, totalDays, lastDoneIdx, isFullyDone, remainingDays } = computeStageTimings(e, stages);
  const currentIdx = lastDoneIdx + 1;
  let html = '<div class="tl-stepper">';
  items.forEach((it, i) => {
    const cls = it.isDone ? 'done' : (it.isCurrent ? 'current' : '');
    const daysLabel = stageDaysLabel(it);
    // Cada dot es un botón: vos podés marcar cualquier etapa como completada
    html += `<div class="tl-stage ${cls}"><span class="tl-stage-dot"></span><span class="tl-stage-label">${it.stage.long || it.stage.short}</span>${daysLabel}</div>`;
    if (i < stages.length - 1){
      html += `<span class="tl-line ${i < lastDoneIdx ? 'done' : ''}"></span>`;
    }
  });
  html += '</div>';
  // Resumen abajo: "En [Confección] · 5d · total 12d"
  if (isFullyDone){
    html += `<div class="tl-stage-summary done">✓ Entregado${totalDays != null ? ` · ${totalDays}d totales` : ''}</div>`;
  } else if (currentIdx >= 0 && currentIdx < stages.length){
    const current = items[currentIdx];
    const currentLabel = stages[currentIdx].long || stages[currentIdx].short;
    const dayStr = current && current.days != null ? `${current.days}d` : 'recién empezó';
    const totalStr = totalDays != null && totalDays > 0 ? ` · total ${totalDays + (current.days || 0)}d` : '';
    html += `<div class="tl-stage-summary">En <b>${currentLabel}</b> · ${dayStr}${totalStr}</div>`;
  }
  html += projectionHtml(remainingDays, isFullyDone, e.tentative_date);
  html += `<div class="tl-cta-row">
    ${!isFullyDone && currentIdx < stages.length ? `<button class="tl-adv" data-adv-entry="${e.id}">✓ Marcar ${stages[currentIdx].long || stages[currentIdx].short}</button>` : ''}
    ${lastDoneIdx >= 0 ? `<button class="tl-undo" data-undo-entry="${e.id}">↩ Me equivoqué</button>` : ''}
  </div>`;
  return html;
}

// "Al ritmo de las metas terminaría ~21 ago · ~11d más tarde" (para saber
// cuánto MÁS se va a atrasar, no solo cuánto lleva)
function projectionHtml(remainingDays, isFullyDone, tentativeDate){
  if (isFullyDone || remainingDays == null) return '';
  const proj = new Date(Date.now() + remainingDays * 86400000);
  const projStr = `${proj.getDate()} ${MONTH_ABBR[proj.getMonth()]}`;
  let tail = '', late = false;
  if (tentativeDate){
    const tent = new Date(tentativeDate + 'T12:00:00');
    const diff = Math.round((proj - tent) / 86400000);
    if (diff > 0){ tail = ` · <b>~${diff}d más tarde</b> de lo prometido`; late = true; }
    else tail = ' · va a tiempo';
  }
  return `<div class="tl-stage-summary ${late ? 'late' : ''}">Al ritmo meta terminaría ~<b>${projStr}</b>${tail}</div>`;
}

function renderPipelineEntry(e, isVariantNested){
  const todayStr = new Date().toISOString().slice(0,10);
  const fmtDM = iso => { const p = iso.split('-'); return `${parseInt(p[2])} ${MONTH_ABBR[parseInt(p[1])-1]}`; };
  let dateBox;
  if (e.tentative_date && e.tentative_date_end){
    dateBox = `<div class="tl-date" style="font-size:16px">${fmtDM(e.tentative_date)}<small>a ${fmtDM(e.tentative_date_end)}</small></div>`;
  } else if (e.tentative_date){
    const d = e.tentative_date.split('-');
    dateBox = `<div class="tl-date">${parseInt(d[2])}<small>${MONTH_ABBR[parseInt(d[1])-1]}</small></div>`;
  } else {
    dateBox = `<div class="tl-date">—</div>`;
  }
  const effEnd = e.tentative_date_end || e.tentative_date;
  const overdue = effEnd && effEnd < todayStr && e.status === 'pendiente';
  const metaBits = [];
  if (e.entry_type === 'launch' && e.photo_date){
    const pd = e.photo_date.split('-');
    const photoOverdue = e.photo_date < todayStr && e.status === 'pendiente';
    metaBits.push(`<span class="tl-photo ${photoOverdue?'overdue':''}">📸 fotos ${parseInt(pd[2])} ${MONTH_ABBR[parseInt(pd[1])-1]}${photoOverdue?' (atrasado)':''}</span>`);
  }
  if (e.quantity) metaBits.push(`<span><b>${e.quantity}u</b></span>`);
  if (e.size_curve && typeof e.size_curve === 'object'){
    const curve = Object.entries(e.size_curve).filter(([_,v]) => v > 0).map(([k,v]) => `${k}·${v}`).join(' ');
    if (curve) metaBits.push(`<span>${escapeHtml(curve)}</span>`);
  }
  if (e.notes) metaBits.push(`<span>${escapeHtml(e.notes)}</span>`);
  if (overdue) metaBits.push(`<span style="color:var(--red-out)">⚠ atrasado</span>`);
  const metaHtml = metaBits.length ? `<div class="tl-meta">${metaBits.join('')}</div>` : '';
  // Stepper inline: variantes solo muestran 2 etapas (Term + Entr)
  const showStepper = e.entry_type === 'restock' || e.entry_type === 'launch';
  const stepperHtml = showStepper ? (isVariantNested ? renderVariantStepperInline(e) : renderStepperInline(e)) : '';
  const displayName = isVariantNested && e.design_name ? e.design_name : e.product_name;
  return `<div class="tl-row ${overdue?'tl-overdue':''} ${showStepper?'tl-has-prod':''} ${isVariantNested ? 'tl-variant' : ''}" data-id="${e.id}">
    ${dateBox}
    <div class="tl-body">
      ${!isVariantNested ? `<span class="tl-type ${e.entry_type}">${e.entry_type === 'launch' ? 'Lanzamiento' : 'Restock'}</span>` : ''}
      <div class="tl-name" data-edit="${e.id}" title="Click para editar"><span>${escapeHtml(displayName || '—')}</span><span class="tl-edit-mark">✎</span></div>
      ${metaHtml}
    </div>
    <div class="tl-actions">
      ${isVariantNested
        ? (() => {
            const done = e.stage === 'entrega' || e.status === 'llego';
            const lbl = done ? '✓ Entregado' : (e.stage === 'terminacion' ? 'En Entrega' : 'En Terminación');
            return `<button class="tl-vstate ${done ? 'done' : ''}" data-vtoggle="${e.id}" title="Ver/ocultar etapas">${lbl} ▾</button>`;
          })()
        : `<button class="tl-status ${e.status}" data-toggle="${e.id}">${e.status === 'llego' ? '✓ Llegó' : 'Pendiente'}</button>`}
      <button class="tl-del" data-del="${e.id}" title="Eliminar">×</button>
    </div>
    ${stepperHtml}
  </div>`;
}

// Cada referencia lleva su flujo COMPLETO (el lote es solo la agrupación
// de la orden de compra — telas distintas avanzan a ritmos distintos)
function renderVariantStepperInline(v){ return renderStepperInline(v); }

// Desglose de lote para el bottom sheet: resumen arriba, diseños como
// lista limpia (sin tarjetas anidadas ni cajones de fecha)
function renderBatchSheet(batch, variants){
  const bsup = app.suppliers.find(x => x.id === batch.supplier_id);
  const isSimpleFlow = !!(bsup && bsup.flow_type === 'simple');
  const stages = isSimpleFlow ? PROD_STAGES_SIMPLE : getBatchStages(batch.has_proceso);
  const bTimings = computeStageTimings({
    stage: batch.batch_stage, stage_history: batch.batch_stage_history,
    created_at: batch.created_at, supplier_id: batch.supplier_id,
  }, stages);
  const lastIdx = bTimings.lastDoneIdx, currentIdx = lastIdx + 1;
  const flowDone = bTimings.isFullyDone;

  // Chips de resumen: unidades · diseños · fecha · atraso
  const chips = [];
  if (batch.total_quantity) chips.push(`<span class="ps-chip">${batch.total_quantity.toLocaleString('es-CO')}u</span>`);
  if (variants.length) chips.push(`<span class="ps-chip">${variants.length} diseños</span>`);
  if (batch.tentative_date){
    const d = batch.tentative_date.split('-');
    chips.push(`<span class="ps-chip">entrega ${parseInt(d[2])} ${MONTH_ABBR[parseInt(d[1])-1]}</span>`);
  }
  const todayB = new Date(Date.now() - 5*3600e3).toISOString().slice(0, 10);
  const orig = batch.original_date || batch.tentative_date;
  if (orig && batch.tentative_date){
    const ref = batch.tentative_date < todayB ? wkMonday(todayB) : wkMonday(batch.tentative_date);
    if (wkMonday(orig) < ref){
      const w = Math.max(1, Math.round((new Date(ref + 'T12:00:00') - new Date(wkMonday(orig) + 'T12:00:00')) / 6048e5));
      chips.push(`<span class="ps-chip red">${w} sem de atraso · era sem ${wkNum(orig)}</span>`);
    }
  }

  // Checklist del lote
  let steps = '<div class="tl-stepper" style="border-top:none;margin-top:8px;padding-top:0">';
  bTimings.items.forEach((it, i) => {
    const cls = it.isDone ? 'done' : (it.isCurrent ? 'current' : '');
    steps += `<div class="tl-stage ${cls}"><span class="tl-stage-dot"></span><span class="tl-stage-label">${it.stage.long || it.stage.label || it.stage.short}</span>${stageDaysLabel(it)}</div>`;
    if (i < stages.length - 1) steps += `<span class="tl-line ${i < lastIdx ? 'done' : ''}"></span>`;
  });
  steps += '</div>';
  let bRemaining = bTimings.remainingDays;
  if (!isSimpleFlow && bRemaining != null){
    bRemaining += (stageGoalDays(batch.supplier_id, 'terminacion') || 0) + (stageGoalDays(batch.supplier_id, 'entrega') || 0);
  }
  const proj = projectionHtml(bRemaining, flowDone && isSimpleFlow, batch.tentative_date);
  const cta = `<div class="tl-cta-row">
    ${!flowDone && currentIdx < stages.length ? `<button class="tl-adv" data-adv-batch="${batch.id}">✓ Marcar ${stages[currentIdx].long || stages[currentIdx].label || stages[currentIdx].short}</button>` : ''}
    ${lastIdx >= 0 ? `<button class="tl-undo" data-undo-batch="${batch.id}">↩ Me equivoqué</button>` : ''}
  </div>`;

  // Diseños: lista simple con chip de estado; tap en el chip abre su checklist.
  // Flujo SIMPLE (AXSPEN/Blessed): el pedido avanza COMPLETO — las refs son
  // solo informativas (foto, nombre, unidades), sin marcado individual.
  const varRows = isSimpleFlow
    ? variants.map(v => {
        const vPhoto = prodPhoto(v);
        const done = v.stage === 'entrega' || v.status === 'llego';
        return `<div class="ps-v" data-id="${v.id}">
          <div class="ps-v-h">
            ${vPhoto ? `<div class="ps-ph" data-photo-pick="${v.id}" title="Cambiar foto" style="background-image:url('${vPhoto}')"></div>` : `<button class="ps-cam" data-photo-pick="${v.id}" title="Subir foto">📷</button>`}
            <div style="flex:1;min-width:0">
              <div class="ps-v-n" data-edit="${v.id}" title="Editar">${escapeHtml(v.design_name || v.product_name || '—')} <span class="tl-edit-mark">✎</span></div>
              <div class="ps-v-m">${v.quantity ? v.quantity.toLocaleString('es-CO') + 'u' : ''}</div>
            </div>
            ${done ? '<span class="tl-vstate done">✓ Entregado</span>' : ''}
          </div>
        </div>`;
      }).join('')
    : variants.map(v => {
    const done = v.stage === 'entrega' || v.status === 'llego';
    const vLbl = done ? '✓ Entregado' : nextStageLabelFor(v);
    const chip = `<button class="tl-vstate ${done ? 'done' : ''}" data-vtoggle="${v.id}">${vLbl} ▾</button>`;
    const vProm = v.original_date || v.tentative_date || batch.original_date || batch.tentative_date;
    const vReal = done ? null : estimatedDateOf(v);
    const fmtD = d => { if (!d) return ''; const p = d.split('-'); return parseInt(p[2]) + ' ' + MONTH_ABBR[parseInt(p[1]) - 1]; };
    const vLate = vProm && vReal && wkMonday(vReal) > wkMonday(vProm);
    const vDates = (vProm || vReal) && !done
      ? `<div class="ps-v-m">${vProm ? 'prometida ' + fmtD(vProm) : ''}${vReal ? ` · <b style="color:${vLate ? '#b23a35' : '#3e7a4e'}">real ~${fmtD(vReal)}</b>` : ''}</div>`
      : '';
    const vPhoto = prodPhoto(v);
    return `<div class="ps-v tl-variant${openVariants.has(v.id) ? ' open' : ''}" data-id="${v.id}">
      <div class="ps-v-h">
        ${vPhoto ? `<div class="ps-ph" data-photo-pick="${v.id}" title="Cambiar foto" style="background-image:url('${vPhoto}')"></div>` : `<button class="ps-cam" data-photo-pick="${v.id}" title="Subir foto">📷</button>`}
        <div style="flex:1;min-width:0">
          <div class="ps-v-n" data-edit="${v.id}" title="Editar">${escapeHtml(v.design_name || v.product_name || '—')} <span class="tl-edit-mark">✎</span></div>
          <div class="ps-v-m">${v.quantity ? v.quantity.toLocaleString('es-CO') + 'u' : ''}</div>
          ${vDates}
        </div>
        ${chip}
      </div>
      ${renderVariantStepperInline(v)}
    </div>`;
    }).join('');

  const bulkStages = isSimpleFlow ? [] : getProdStages(batch.has_proceso);
  const bulk = isSimpleFlow ? '' : `
    <div class="ps-bulk">
      <button class="ps-act" data-bulk-toggle>⇶ Mover TODAS las refs a… ▾</button>
      <div class="ps-bulk-list" hidden>
        <div class="sp-hint" style="font-size:11px;color:#8e8e93;font-weight:600;margin:2px 4px 6px">Toca la última etapa TERMINADA — aplica a todas las refs no entregadas:</div>
        ${bulkStages.map(st => `<button class="ps-bulk-item" data-bulk-batch="${batch.id}" data-bulk-stage="${st.key}">${st.long || st.short}</button>`).join('')}
      </div>
    </div>`;
  return `
    <div class="ps-card">
      <div class="ps-meta">${chips.join('')}</div>
      ${isSimpleFlow ? steps + proj + cta : bulk}
    </div>
    <div class="ps-sec">Referencias</div>
    <div class="ps-card">${varRows || '<div class="ps-v-m">Este lote no tiene diseños aún</div>'}</div>
    <div class="ps-actions">
      <button class="ps-act" data-edit-batch="${batch.id}">✎ Editar lote</button>
      <button class="ps-act" data-add-variant="${batch.id}">+ Añadir diseño</button>
      <button class="ps-act danger" data-del-batch="${batch.id}">Eliminar</button>
    </div>`;
}

function renderBatchCard(batch, variants){
  // Flow-aware: lotes de proveedor "simple" (AXSPEN) usan su propio flujo
  const bsup = app.suppliers.find(s => s.id === batch.supplier_id);
  const isSimpleFlow = !!(bsup && bsup.flow_type === 'simple');
  const stages = isSimpleFlow ? PROD_STAGES_SIMPLE : getBatchStages(batch.has_proceso);
  const lastIdx = batch.batch_stage ? stages.findIndex(s => s.key === batch.batch_stage) : -1;
  const isLavadero = lastIdx === stages.length - 1; // terminó su flujo de lote
  const currentIdx = lastIdx + 1;
  const todayStr = new Date().toISOString().slice(0,10);
  const overdue = batch.tentative_date && batch.tentative_date < todayStr && !isLavadero;
  let dateBox = '<div class="tl-date">—</div>';
  if (batch.tentative_date){
    const d = batch.tentative_date.split('-');
    dateBox = `<div class="tl-date">${parseInt(d[2])}<small>${MONTH_ABBR[parseInt(d[1])-1]}</small></div>`;
  }
  // Mini stepper del lote — con días reales vs meta por etapa
  const bTimings = computeStageTimings({
    stage: batch.batch_stage, stage_history: batch.batch_stage_history,
    created_at: batch.created_at, supplier_id: batch.supplier_id,
  }, stages);
  let stepperHtml = '<div class="tl-stepper">';
  bTimings.items.forEach((it, i) => {
    const cls = it.isDone ? 'done' : (it.isCurrent ? 'current' : '');
    stepperHtml += `<div class="tl-stage ${cls}"><span class="tl-stage-dot"></span><span class="tl-stage-label">${it.stage.long || it.stage.label || it.stage.short}</span>${stageDaysLabel(it)}</div>`;
    if (i < stages.length - 1) stepperHtml += `<span class="tl-line ${i < lastIdx ? 'done' : ''}"></span>`;
  });
  stepperHtml += '</div>';
  // Proyección del lote: lo que falta de sus etapas + Terminación y Entrega
  // de las variantes (en flujo completo el lote termina en Lavandería)
  let bRemaining = bTimings.remainingDays;
  if (!isSimpleFlow && bRemaining != null){
    bRemaining += (stageGoalDays(batch.supplier_id, 'terminacion') || 0) + (stageGoalDays(batch.supplier_id, 'entrega') || 0);
  }
  const batchProjection = projectionHtml(bRemaining, isLavadero && isSimpleFlow, batch.tentative_date);
  const batchCta = `<div class="tl-cta-row">
    ${!isLavadero && currentIdx < stages.length ? `<button class="tl-adv" data-adv-batch="${batch.id}">✓ Marcar ${stages[currentIdx].long || stages[currentIdx].label || stages[currentIdx].short}</button>` : ''}
    ${lastIdx >= 0 ? `<button class="tl-undo" data-undo-batch="${batch.id}">↩ Me equivoqué</button>` : ''}
  </div>`;
  const summary = isLavadero
    ? `<div class="tl-stage-summary done">${isSimpleFlow ? '✓ Listo' : '✓ Lote en Lavandería · variantes en Terminación'}</div>`
    : (currentIdx >= 0 && currentIdx < stages.length
        ? `<div class="tl-stage-summary">Lote en <b>${stages[currentIdx].long || stages[currentIdx].label || stages[currentIdx].short}</b></div>` : '');
  const metaBits = [];
  if (batch.total_quantity) metaBits.push(`<span><b>${batch.total_quantity}u</b> total</span>`);
  if (variants.length) metaBits.push(`<span>${variants.length} ${variants.length === 1 ? 'variante' : 'variantes'}</span>`);
  if (batch.notes) metaBits.push(`<span>${escapeHtml(batch.notes)}</span>`);
  if (overdue) metaBits.push(`<span style="color:var(--red-out)">⚠ atrasado</span>`);
  const metaHtml = metaBits.length ? `<div class="tl-meta">${metaBits.join('')}</div>` : '';

  let html = `<div class="tl-row tl-batch tl-has-prod ${overdue?'tl-overdue':''}" data-batch-id="${batch.id}">
    ${dateBox}
    <div class="tl-body">
      <span class="tl-type" style="background:var(--rosa-deep);color:#fff">LOTE</span>
      <div class="tl-name" data-edit-batch="${batch.id}" title="Click para editar"><span>${escapeHtml(batch.name || 'Sin nombre')}</span><span class="tl-edit-mark">✎</span></div>
      ${metaHtml}
    </div>
    <div class="tl-actions">
      <button class="tl-status" data-add-variant="${batch.id}" title="Agregar variante de diseño" style="font-size:9px;border-color:var(--rosa-deep);color:var(--rosa-deep)">+ Variante</button>
      <button class="tl-del" data-del-batch="${batch.id}" title="Eliminar lote">×</button>
    </div>
    ${stepperHtml}
    ${summary}
    ${batchProjection}
    ${batchCta}
  </div>`;
  // Variantes nested abajo
  if (variants.length){
    html += variants.map(v => renderPipelineEntry(v, true)).join('');
  } else {
    html += `<div class="tl-row tl-variant tl-empty" style="padding:12px 18px;text-align:center;color:var(--grey);font-style:italic;font-size:12.5px">Sin variantes · click "+ Variante" para agregar</div>`;
  }
  return html;
}

// ═══ Entregas por semana · rail con swipe ═══════════════════════════════
// Las semanas siguen la numeración ISO (semana 29 = 13-19 jul), igual que
// las semanas de contenido. Lo atrasado se "arrastra" a la semana actual.
function wkMonday(dateStr){
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
function wkNum(dateStr){
  const t = new Date(dateStr + 'T12:00:00');
  t.setDate(t.getDate() + 3 - ((t.getDay() + 6) % 7));
  const w1 = new Date(t.getFullYear(), 0, 4);
  return 1 + Math.round(((t - w1) / 864e5 - 3 + ((w1.getDay() + 6) % 7)) / 7);
}
function wkRangeLabel(mon){
  const MES = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
  const a = new Date(mon + 'T12:00:00'), b = new Date(a); b.setDate(b.getDate() + 6);
  return `${a.getDate()} ${MES[a.getMonth()]} – ${b.getDate()} ${MES[b.getMonth()]}`;
}
// Foto de una referencia: manual (photo_url, incluye la de Atelier) → Shopify
function prodPhoto(e){
  return e.photo_url || findCatalogPhoto(e.product_name, e.product_gid) || null;
}

// Fecha REAL estimada de una referencia: hoy + lo que falta al ritmo de las
// metas. Se recalcula sola cuando marcan etapas — nadie tiene que mover fechas.
// En Pre no hay estimado (el reloj no ha arrancado): se usa la promesa.
function estimatedDateOf(e){
  if (e.stage === 'entrega' || e.status === 'llego') return null;
  if (!e.stage) return null; // en Pre → sin estimado
  try {
    const { remainingDays } = computeStageTimings(e, getFlowStages(e));
    if (remainingDays == null) return null;
    return new Date(Date.now() - 5*3600e3 + remainingDays * 86400000).toISOString().slice(0, 10);
  } catch(_){ return null; }
}

// Etiqueta "en X" respetando el flujo del proveedor (AXSPEN/Blessed: simple)
function nextStageLabelFor(e){
  if (e.stage === 'entrega' || e.status === 'llego') return '✓ entregado';
  const stages = getFlowStages(e);
  const idx = e.stage ? stages.findIndex(x => x.key === e.stage) : -1;
  const next = stages[idx + 1];
  return next ? 'en ' + (next.long || next.label || next.short) : '✓ entregado';
}
function nextBatchStageLabelFor(b){
  const sup = app.suppliers.find(x => x.id === b.supplier_id);
  const stages = (sup && sup.flow_type === 'simple') ? PROD_STAGES_SIMPLE : getBatchStages(b.has_proceso);
  const idx = b.batch_stage ? stages.findIndex(x => x.key === b.batch_stage) : -1;
  const next = stages[idx + 1];
  return next ? 'en ' + (next.long || next.label || next.short) : '✓ completo';
}

// Cumplimiento por proveedor: % de entregas a tiempo (vs promesa ORIGINAL),
// atraso promedio de las tardías, y cuántas pendientes van en riesgo
function renderSupplierScore(){
  const el = document.getElementById('supScore');
  if (!el) return;
  if (!app.suppliers.length || !app.pipeline.length){ el.hidden = true; return; }
  const rows = app.suppliers.map(sup => {
    const refs = app.pipeline.filter(p => p.supplier_id === sup.id);
    if (!refs.length) return null;
    let timed = 0, onTime = 0, lateSum = 0, lateCount = 0, atRisk = 0;
    refs.forEach(p => {
      const done = p.stage === 'entrega' || p.status === 'llego';
      const prom = p.original_date || p.tentative_date;
      if (done){
        const h = Array.isArray(p.stage_history) ? p.stage_history.find(x => x.stage === 'entrega' && x.at) : null;
        if (h && prom){
          timed++;
          const d = Math.round((new Date(h.at) - new Date(prom + 'T23:59:00-05:00')) / 864e5);
          if (d <= 0) onTime++;
          else { lateSum += d; lateCount++; }
        }
      } else if (prom){
        const est = estimatedDateOf(p);
        if (est && wkMonday(est) > wkMonday(prom)) atRisk++;
      }
    });
    if (!timed && !atRisk) return null;
    return { name: sup.name, timed, onTime, avgLate: lateCount ? Math.round(lateSum / lateCount) : 0, lateCount, atRisk };
  }).filter(Boolean);
  if (!rows.length){ el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = '<div class="sc-title">Cumplimiento por proveedor</div>' + rows.map(r => {
    const pct = r.timed ? Math.round((r.onTime / r.timed) * 100) : null;
    const bits = [];
    if (pct != null) bits.push(`<b class="${pct >= 70 ? 'ok' : 'bad'}">${pct}% a tiempo</b> (${r.onTime}/${r.timed})`);
    if (r.lateCount) bits.push(`tarde prom. +${r.avgLate}d`);
    if (r.atRisk) bits.push(`<span class="bad">${r.atRisk} en riesgo</span>`);
    if (!bits.length) bits.push('sin historial aún');
    return `<div class="sc-row"><span class="sc-name">${escapeHtml(r.name)}</span><span class="sc-meta">${bits.join(' · ')}</span></div>`;
  }).join('');
}

// Refs con el checklist abierto en el sheet — sobreviven a los re-renders
const openVariants = new Set();

let weekRailScrolled = false;
let selectedProdItem = null; // {kind:'batch'|'entry', id} → desglose abierto en el bottom sheet
// Cerrar el sheet con la ✕ o tocando el fondo oscuro
document.getElementById('prodSheetClose')?.addEventListener('click', () => { selectedProdItem = null; renderPipeline(); });
document.getElementById('prodSheetBg')?.addEventListener('click', () => { selectedProdItem = null; renderPipeline(); });
// KPIs minimalistas: toca una tarjeta para ver/ocultar el detalle de costo + PVP
document.querySelectorAll('.prod-kpi').forEach(k => k.addEventListener('click', () => k.classList.toggle('open')));
// Subida de foto por referencia (bucket calendar-photos/prod/)
document.getElementById('prodPhotoInput')?.addEventListener('change', async () => {
  const input = document.getElementById('prodPhotoInput');
  const id = input.dataset.target;
  const f = input.files && input.files[0];
  input.value = '';
  if (!id || !f) return;
  try {
    const path = `prod/${id}-${Date.now()}.jpg`;
    const { error: upErr } = await supabase.storage.from('calendar-photos').upload(path, f, { upsert: true, contentType: f.type || 'image/jpeg' });
    if (upErr) throw upErr;
    const { data: pub } = supabase.storage.from('calendar-photos').getPublicUrl(path);
    await supabase.from('product_pipeline').update({ photo_url: pub.publicUrl }).eq('id', id);
    const e = app.pipeline.find(x => x.id === id); if (e) e.photo_url = pub.publicUrl;
    renderPipeline();
  } catch(err){ alert('No se pudo subir la foto: ' + (err.message || err)); }
});
function renderWeekRail(fBatches, fStandalone, variantsByBatch){
  const rail = document.getElementById('weekRail');
  const head = document.getElementById('weekRailHead');
  if (!rail) return;
  const keepScroll = rail.scrollLeft;
  const today = new Date(Date.now() - 5*3600e3).toISOString().slice(0, 10);
  const curMon = wkMonday(today);
  const supName = id => { const s = app.suppliers.find(x => x.id === id); return s ? s.name : ''; };

  // Aplaná POR REFERENCIA (no por lote): los lotes no siempre entregan juntos,
  // así que cada diseño va a su propia semana con su propia fecha y estado.
  // Tocar una referencia abre el desglose del lote completo.
  const items = [];
  fBatches.forEach(b => {
    const vars = variantsByBatch[b.id] || [];
    if (!vars.length){
      const delivered = b.batch_stage === 'entrega';
      items.push({
        kind: 'batch', id: b.id, entryId: null, photo: findCatalogPhoto(b.name, null), name: b.name, qty: b.total_quantity || 0,
        date: b.tentative_date, delivered, partial: false, lote: '',
        promised: b.original_date || b.tentative_date || null,
        stageLbl: delivered ? '' : nextBatchStageLabelFor(b),
        supplier: supName(b.supplier_id),
      });
      return;
    }
    vars.forEach(v => {
      const delivered = v.stage === 'entrega' || v.status === 'llego';
      const promise = v.tentative_date || b.tentative_date;
      items.push({
        kind: 'batch', id: b.id, entryId: v.id, photo: prodPhoto(v),
        name: v.design_name || v.product_name, qty: v.quantity || 0,
        date: delivered ? promise : (estimatedDateOf(v) || promise),
        promised: v.original_date || b.original_date || promise,
        delivered, partial: false,
        lote: b.name,
        stageLbl: delivered ? '' : nextStageLabelFor(v),
        supplier: supName(b.supplier_id),
      });
    });
  });
  fStandalone.forEach(e => {
    const delivered = e.stage === 'entrega' || e.status === 'llego';
    items.push({
      kind: 'entry', id: e.id, entryId: null, photo: prodPhoto(e), name: e.product_name, qty: e.quantity || 0,
      date: delivered ? e.tentative_date : (estimatedDateOf(e) || e.tentative_date),
      promised: e.original_date || e.tentative_date || null,
      delivered, partial: false, lote: '',
      stageLbl: delivered ? '' : nextStageLabelFor(e),
      supplier: supName(e.supplier_id),
    });
  });
  const dated = items.filter(i => i.date);
  if (!dated.length){ rail.hidden = true; if (head) head.hidden = true; return; }
  rail.hidden = false; if (head) head.hidden = false;

  // Rango del rail: semana pasada → última semana futura con entregas (mín. actual+1)
  const addDays = (mon, n) => { const d = new Date(mon + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const futureMons = dated.map(i => wkMonday(i.date)).filter(m => m >= curMon);
  let maxMon = addDays(curMon, 7);
  futureMons.forEach(m => { if (m > maxMon) maxMon = m; });
  const mons = [];
  for (let m = addDays(curMon, -7); m <= maxMon; m = addDays(m, 7)) mons.push(m);

  // La referencia se ubica en su semana REAL (estimada por etapa) y el badge
  // compara contra la PROMETIDA original — la promesa nunca se pierde
  const wksBetween = (a, b) => Math.max(0, Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 6048e5));
  const isLateItem = i => {
    if (i.delivered || !i.date || !i.promised) return false;
    return wkMonday(i.promised) < wkMonday(i.date);
  };
  const badge = i => {
    if (i.delivered) return '<span class="wk-b ok">✓ Entregado</span>';
    let b = '';
    if (isLateItem(i)){
      const w = wksBetween(wkMonday(i.promised), wkMonday(i.date));
      b = `<span class="wk-b late">${w} sem tarde · prometida sem ${wkNum(i.promised)}</span>`;
    }
    if (i.stageLbl && i.stageLbl !== '✓ entregado') b += `<span class="wk-b go">${i.stageLbl}</span>`;
    return b;
  };
  const itHtml = (i, showMove) => `
    <div class="wk-it${selectedProdItem && selectedProdItem.kind === i.kind && selectedProdItem.id === i.id ? ' sel' : ''}${isLateItem(i) ? ' late' : ''}" data-wk-open="${i.kind}:${i.id}">
      ${i.photo ? `<div class="wk-ph" style="background-image:url('${i.photo}')"></div>` : ''}
      <div class="wk-bd">
        <div class="n">${escapeHtml(i.name || '')}</div>
        <div class="m">${i.qty ? i.qty.toLocaleString('es-CO') + 'u' : ''}${i.supplier && !currentSupplierId ? ' · ' + escapeHtml(i.supplier) : ''}</div>
        ${badge(i)}
      </div>
    </div>`;

  // Agrupá las refs de un mismo lote bajo un encabezado chiquito (menos repetición)
  const groupHtml = (arr, showMove) => {
    const byLote = {};
    arr.forEach(i => { const k = i.lote || ''; (byLote[k] = byLote[k] || []).push(i); });
    return Object.entries(byLote).map(([lote, its]) =>
      (lote && its.length > 1 ? `<div class="wk-lote">${escapeHtml(lote)}</div>` : '') + its.map(i => itHtml(i, showMove)).join('')
    ).join('');
  };
  const undated = items.filter(i => !i.date);
  rail.innerHTML = mons.map(mon => {
    const inWeek = dated.filter(i => wkMonday(i.date) === mon);
    const isCur = mon === curMon;
    const shown = inWeek;
    const totalU = shown.filter(i => !i.delivered).reduce((a, i) => a + (i.qty || 0), 0);
    const isEmpty = !shown.length;
    return `<div class="wk-card${isCur ? ' cur' : ''}${isEmpty ? ' slim' : ''}">
      <div class="wk-t">
        <span class="wk-sem">Semana ${wkNum(mon)}${isCur ? ' · hoy' : ''}</span>
        <span class="wk-rng">${wkRangeLabel(mon)}</span>
        ${totalU ? `<span class="wk-tot">${totalU.toLocaleString('es-CO')}u</span>` : ''}
      </div>
      ${shown.length ? `<div class="wk-items">${groupHtml(shown, false)}</div>` : ''}
      ${isEmpty ? '<div class="wk-empty">Sin entregas</div>' : ''}
    </div>`;
  }).join('') + (undated.length ? `<div class="wk-card">
      <div class="wk-t"><span class="wk-sem">Sin fecha</span></div>
      <div class="wk-items">${groupHtml(undated, false)}</div>
    </div>` : '');

  // Click en una referencia → abrir su desglose abajo
  rail.querySelectorAll('[data-wk-open]').forEach(card => card.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-wk-move]')) return; // el botón de reprogramar no abre desglose
    const [kind, id] = card.getAttribute('data-wk-open').split(':');
    if (selectedProdItem && selectedProdItem.kind === kind && selectedProdItem.id === id){
      selectedProdItem = null; // segundo tap: cerrar
    } else {
      selectedProdItem = { kind, id };
    }
    renderPipeline(); // abre/cierra el bottom sheet con el desglose
  }));

  // Reprogramar atrasadas a la próxima semana (lote arrastra sus diseños)
  rail.querySelectorAll('[data-wk-move]').forEach(b => b.addEventListener('click', async () => {
    const [kind, id] = b.getAttribute('data-wk-move').split(':');
    b.disabled = true; b.textContent = 'Moviendo…';
    try {
      if (kind === 'batch'){
        const bt = app.batches.find(x => x.id === id);
        const bOrig = bt && !bt.original_date ? bt.tentative_date : undefined;
        await supabase.from('production_batches').update({ tentative_date: nextMon, ...(bOrig ? { original_date: bOrig } : {}) }).eq('id', id);
        await supabase.from('product_pipeline').update({ tentative_date: nextMon }).eq('batch_id', id);
        if (bt){ bt.tentative_date = nextMon; if (bOrig) bt.original_date = bOrig; }
        app.pipeline.forEach(e => { if (e.batch_id === id) e.tentative_date = nextMon; });
      } else {
        const e = app.pipeline.find(x => x.id === id);
        const eOrig = e && !e.original_date ? e.tentative_date : undefined;
        await supabase.from('product_pipeline').update({ tentative_date: nextMon, ...(eOrig ? { original_date: eOrig } : {}) }).eq('id', id);
        if (e){ e.tentative_date = nextMon; if (eOrig) e.original_date = eOrig; }
      }
      renderPipeline();
    } catch(err){ b.disabled = false; b.textContent = 'Error, reintentá'; }
  }));

  // Primera vez: arrancá parado en la semana actual; después respetá el scroll del usuario
  if (!weekRailScrolled){
    const cur = rail.querySelector('.wk-card.cur');
    if (cur) rail.scrollLeft = Math.max(0, cur.offsetLeft - 16);
    weekRailScrolled = true;
  } else {
    rail.scrollLeft = keepScroll;
  }
}

export function renderPipeline(){
  const el = document.getElementById('timeline');
  if (!el) return;

  // Filtrado por proveedor seleccionado ("Todos" = sin filtro)
  const filterSid = currentSupplierId;
  const filteredBatches = filterSid ? app.batches.filter(b => b.supplier_id === filterSid) : app.batches.slice();
  const filteredPipeline = filterSid ? app.pipeline.filter(e => e.supplier_id === filterSid) : app.pipeline.slice();
  try { renderStageBoard(filteredBatches, filteredPipeline); } catch(e){ console.warn('tablero etapas', e); }
  try { renderVencidas(filteredPipeline); } catch(e){ console.warn('vencidas', e); }

  // Indexá las variantes por batch_id, y separá standalone
  const variantsByBatch = {};
  const standalone = [];
  filteredPipeline.forEach(e => {
    if (e.batch_id) {
      if (!variantsByBatch[e.batch_id]) variantsByBatch[e.batch_id] = [];
      variantsByBatch[e.batch_id].push(e);
    } else {
      standalone.push(e);
    }
  });

  // ═══ 4 KPI tiles ═══════════════════════════════════════════════════
  // Ventanas de fecha (Bogotá UTC-5)
  const nowStr = new Date(Date.now() - 5*60*60*1000).toISOString().slice(0,10);
  const in7d = new Date(Date.now() - 5*60*60*1000 + 7*24*60*60*1000).toISOString().slice(0,10);
  const in30d = new Date(Date.now() - 5*60*60*1000 + 30*24*60*60*1000).toISOString().slice(0,10);

  // Precio/costo por producto del catálogo (Shopify)
  // price = PVP de la primera talla con precio; cost = costo registrado en Shopify
  const productPrice = p => {
    if (!Array.isArray(p.sizes)) return 0;
    const s = p.sizes.find(x => x.price > 0);
    return s ? Number(s.price) : 0;
  };
  const productCost = p => {
    if (!Array.isArray(p.sizes)) return 0;
    const s = p.sizes.find(x => x.cost > 0);
    return s ? Number(s.cost) : 0;
  };
  // PVP promedio de jeans (para estimar PVP de producción sin producto en Shopify aún)
  let avgJeanPrice = 0;
  {
    const prices = (app.catalog || []).filter(p => (p.title||'').toUpperCase().startsWith('JEAN')).map(productPrice).filter(v => v > 0);
    if (prices.length) avgJeanPrice = prices.reduce((a,b) => a+b, 0) / prices.length;
  }
  // Busca el producto Shopify que corresponde a una entry de producción
  const matchCatalog = (e) => {
    if (e.product_gid) { const m = (app.catalog||[]).find(p => p.gid === e.product_gid); if (m) return m; }
    const name = (e.product_name || e.name || '').toLowerCase();
    if (!name) return null;
    return (app.catalog||[]).find(p => (p.title||'').toLowerCase() === name) || null;
  };

  // ─── 1) Stock actual · costo Shopify + PVP total ────────────────────
  // Si una talla no tiene costo registrado en Shopify, usa el costo promedio
  // del catálogo para no subestimar (y se reporta cuántas unidades son aprox.)
  let stockUnits = 0, stockCost = 0, stockPVP = 0, unitsSinCosto = 0;
  const allCosts = [];
  (app.catalog || []).forEach(p => {
    if (!(p.title || '').toUpperCase().startsWith('JEAN') || !Array.isArray(p.sizes)) return;
    p.sizes.forEach(sz => { if (Number(sz.cost) > 0) allCosts.push(Number(sz.cost)); });
  });
  const avgJeanCost = allCosts.length ? allCosts.reduce((a,b) => a+b, 0) / allCosts.length : 0;
  (app.catalog || []).forEach(p => {
    const t = (p.title || '').toUpperCase();
    if (!t.startsWith('JEAN')) return;
    if (!Array.isArray(p.sizes)) return;
    p.sizes.forEach(sz => {
      const qty = Math.max(0, sz.available ?? 0);
      if (!qty) return;
      stockUnits += qty;
      const c = Number(sz.cost) || 0;
      if (c > 0) stockCost += qty * c;
      else { stockCost += qty * avgJeanCost; unitsSinCosto += qty; }
      stockPVP += qty * (Number(sz.price) || 0);
    });
  });
  // ─── 2) En producción · costo con cascada completa + PVP estimado ────
  // Cascada de costo: override del lote/pieza → costo Shopify del producto
  // matcheado → default del proveedor → promedio del catálogo → $25.000
  const pvpOf = (e, qty) => {
    const m = matchCatalog(e);
    const price = m ? productPrice(m) : avgJeanPrice;
    return qty * (price || avgJeanPrice || 0);
  };
  const costOf = (e, qty) => {
    if (e.unit_cost) return qty * Number(e.unit_cost);
    const m = matchCatalog(e);
    if (m){ const c = productCost(m); if (c > 0) return qty * c; }
    const sup = app.suppliers.find(x => x.id === e.supplier_id);
    if (sup && sup.default_unit_cost && Number(sup.default_unit_cost) !== DEFAULT_COST_COP){
      return qty * Number(sup.default_unit_cost);
    }
    return qty * (avgJeanCost || (sup && Number(sup.default_unit_cost)) || DEFAULT_COST_COP);
  };
  let prodUnits = 0, prodCost = 0, prodPVP = 0;
  filteredBatches.forEach(b => {
    // Flujo simple (AXSPEN/Blessed): el lote avanza completo → si ya está entregado, sale entero
    if (b.batch_stage === 'entrega') return;
    const vars = variantsByBatch[b.id] || [];
    if (!vars.length){
      const q = b.total_quantity || 0;
      prodUnits += q;
      prodCost  += costOf({ unit_cost: b.unit_cost, product_name: b.name, supplier_id: b.supplier_id }, q);
      prodPVP   += pvpOf({ product_name: b.name }, q);
      return;
    }
    // Con referencias: solo cuenta lo que TODAVÍA no se ha entregado (entregas parciales)
    vars.forEach(v => {
      if (v.stage === 'entrega' || v.status === 'llego') return;
      const q = v.quantity || 0;
      prodUnits += q;
      prodCost  += costOf({ ...v, unit_cost: v.unit_cost || b.unit_cost, supplier_id: v.supplier_id || b.supplier_id }, q);
      prodPVP   += pvpOf(v, q);
    });
  });
  standalone.forEach(e => {
    const delivered = e.stage === 'entrega' || e.status === 'llego';
    if (!delivered){
      const q = e.quantity || 0;
      prodUnits += q;
      prodCost  += costOf(e, q);
      prodPVP   += pvpOf(e, q);
    }
  });
  // ─── 3+4) Entregas próximas (7d / 30d) ──────────────────────────────
  let weekUnits = 0, weekCost = 0, weekPVP = 0, monthUnits = 0, monthCost = 0, monthPVP = 0;
  const addToWindow = (date, qty, cost, pvp) => {
    if (!date) return;
    if (date >= nowStr && date <= in7d)  { weekUnits  += qty; weekCost  += cost; weekPVP  += pvp; }
    if (date >= nowStr && date <= in30d) { monthUnits += qty; monthCost += cost; monthPVP += pvp; }
  };
  filteredBatches.forEach(b => {
    const vars = variantsByBatch[b.id] || [];
    if (!vars.length){
      if (b.batch_stage !== 'entrega'){
        const q = b.total_quantity || 0;
        addToWindow(b.tentative_date, q, costOf({ unit_cost: b.unit_cost, product_name: b.name, supplier_id: b.supplier_id }, q), pvpOf({ product_name: b.name }, q));
      }
      return;
    }
    // Por referencia, con su fecha REAL estimada (fallback: la prometida)
    vars.forEach(v => {
      const delivered = v.stage === 'entrega' || v.status === 'llego';
      if (!delivered){
        const q = v.quantity || 0;
        addToWindow(estimatedDateOf(v) || v.tentative_date || b.tentative_date, q, costOf({ ...v, unit_cost: v.unit_cost || b.unit_cost }, q), pvpOf(v, q));
      }
    });
  });
  standalone.forEach(e => {
    const delivered = e.stage === 'entrega' || e.status === 'llego';
    if (!delivered){
      const q = e.quantity || 0;
      addToWindow(estimatedDateOf(e) || e.tentative_date, q, costOf(e, q), pvpOf(e, q));
    }
  });

  // Render KPIs · dos líneas: Costo + PVP
  const setKPI = (n, cost, pvp, el1, el2, note) => {
    const numEl = document.getElementById(el1);
    const costEl = document.getElementById(el2);
    if (numEl)  numEl.textContent  = (n || 0).toLocaleString('es-CO');
    if (costEl){
      const bits = [];
      bits.push(`<span class="pk-cost-line">Costo ${cost ? fmtCOP(cost) : '—'}${note ? ' ' + note : ''}</span>`);
      bits.push(`<span class="pk-pvp-line">PVP ${pvp ? fmtCOP(pvp) : '—'}</span>`);
      costEl.innerHTML = bits.join('');
      costEl.classList.toggle('zero', !cost && !pvp);
    }
  };
  setKPI(stockUnits, stockCost, stockPVP, 'kpiStockNum', 'kpiStockCost',
    unitsSinCosto > 0 ? `<span title="${unitsSinCosto} unidades sin costo registrado en Shopify, estimadas al promedio">(${unitsSinCosto}u aprox)</span>` : '');
  setKPI(prodUnits,  prodCost,  prodPVP,  'kpiProdNum',  'kpiProdCost');
  setKPI(weekUnits,  weekCost,  weekPVP,  'kpiWeekNum',  'kpiWeekCost');
  setKPI(monthUnits, monthCost, monthPVP, 'kpiMonthNum', 'kpiMonthCost');

  try { renderCoverage(); } catch(e) { console.warn('coverage', e); }
  try { renderRotation(); } catch(e) { console.warn('rotation', e); }
  // Rail de entregas semana a semana (swipe)
  try { renderWeekRail(filteredBatches, standalone, variantsByBatch); } catch(_) {}
  try { renderSupplierScore(); } catch(_) {}

  if (!filteredPipeline.length && !filteredBatches.length){
    el.innerHTML = `<div class="empty-state">${currentSupplierId ? 'Este proveedor no tiene nada en producción.' : 'Sin entradas. Click "+ Nuevo lote" o "+ Jean suelto".'}</div>`;
    const emptySheet = document.getElementById('prodSheet');
    if (emptySheet) emptySheet.classList.remove('on');
    return;
  }
  // El desglose vive en un BOTTOM SHEET que sube desde abajo (no en la página).
  // La selección puede desaparecer al cambiar el filtro de proveedor o al
  // borrarse el item: en ese caso el sheet se cierra solo.
  const sheet = document.getElementById('prodSheet');
  const sheetBody = document.getElementById('prodSheetBody');
  const sheetTitle = document.getElementById('prodSheetTitle');
  let html = '', sheetName = '';
  if (selectedProdItem){
    if (selectedProdItem.kind === 'batch'){
      const b = filteredBatches.find(x => x.id === selectedProdItem.id);
      if (b){ html = renderBatchSheet(b, variantsByBatch[b.id] || []); sheetName = b.name; }
    } else {
      const e = standalone.find(x => x.id === selectedProdItem.id);
      if (e){ html = renderPipelineEntry(e, false); sheetName = e.product_name; }
    }
    if (!html) selectedProdItem = null;
  }
  if (html){
    if (sheetTitle) sheetTitle.textContent = sheetName || 'Desglose';
    sheetBody.innerHTML = html;
    sheet.classList.add('on');
  } else if (sheet){
    sheet.classList.remove('on');
    if (sheetBody) sheetBody.innerHTML = '';
  }
  el.innerHTML = '';
  const wireEl = sheetBody || el;
  wireEl.querySelectorAll('[data-vtoggle]').forEach(b => b.addEventListener('click', () => {
    const id = b.getAttribute('data-vtoggle');
    if (openVariants.has(id)) openVariants.delete(id); else openVariants.add(id);
    b.closest('.tl-variant')?.classList.toggle('open');
  }));
  wireEl.querySelectorAll('[data-bulk-toggle]').forEach(b => b.addEventListener('click', () => {
    const l = b.parentElement.querySelector('.ps-bulk-list');
    if (l) l.hidden = !l.hidden;
  }));
  wireEl.querySelectorAll('[data-bulk-stage]').forEach(b => b.addEventListener('click', async () => {
    const bid = b.getAttribute('data-bulk-batch');
    const key = b.getAttribute('data-bulk-stage');
    b.disabled = true; b.textContent = 'Guardando…';
    try {
      const refs = app.pipeline.filter(p => p.batch_id === bid && !(p.stage === 'entrega' || p.status === 'llego'));
      for (const p of refs){
        const hist = stampHist(p.stage_history, key);
        const { error } = await supabase.from('product_pipeline').update({ stage: key, stage_history: hist }).eq('id', p.id);
        if (error) throw error;
        p.stage = key; p.stage_history = hist;
      }
      renderPipeline();
    } catch(err){ alert('Error al guardar: ' + (err.message || err)); renderPipeline(); }
  }));
  wireEl.querySelectorAll('[data-photo-pick]').forEach(b => b.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const input = document.getElementById('prodPhotoInput');
    input.dataset.target = b.getAttribute('data-photo-pick');
    input.click();
  }));
  wireEl.querySelectorAll('[data-toggle]').forEach(b => b.addEventListener('click', () => togglePipelineStatus(b.getAttribute('data-toggle'))));
  wireEl.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => deletePipeline(b.getAttribute('data-del'))));
  wireEl.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openEntryModal(b.getAttribute('data-edit'))));
  // CTA del pipeline: "✓ Marcar [etapa]" avanza una etapa al instante
  // (sin dialogs — equivocarse se arregla con "↩ Me equivoqué")
  const stampHist = (arr, stage) => {
    const h = Array.isArray(arr) ? arr.slice() : [];
    h.push({ stage: stage || 'none', at: new Date().toISOString(), by: (app.user && app.user.email) || 'team' });
    return h;
  };
  wireEl.querySelectorAll('[data-adv-entry],[data-undo-entry]').forEach(b => b.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    const isUndo = b.hasAttribute('data-undo-entry');
    const id = b.getAttribute(isUndo ? 'data-undo-entry' : 'data-adv-entry');
    const entry = app.pipeline.find(x => x.id === id);
    if (!entry) return;
    const stages = getFlowStages(entry);
    const idx = entry.stage ? stages.findIndex(x => x.key === entry.stage) : -1;
    const nIdx = isUndo ? idx - 1 : idx + 1;
    if (!isUndo && nIdx >= stages.length) return;
    const newStage = nIdx >= 0 ? stages[nIdx].key : null;
    const hist = stampHist(entry.stage_history, newStage);
    b.disabled = true;
    const { error } = await supabase.from('product_pipeline').update({ stage: newStage, stage_history: hist }).eq('id', id);
    if (error){ alert('Error al guardar: ' + error.message); b.disabled = false; return; }
    entry.stage = newStage;
    entry.stage_history = hist;
    renderPipeline();
  }));
  wireEl.querySelectorAll('[data-adv-batch],[data-undo-batch]').forEach(b => b.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    const isUndo = b.hasAttribute('data-undo-batch');
    const id = b.getAttribute(isUndo ? 'data-undo-batch' : 'data-adv-batch');
    const batch = app.batches.find(x => x.id === id);
    if (!batch) return;
    const bsup = app.suppliers.find(x => x.id === batch.supplier_id);
    const stages = (bsup && bsup.flow_type === 'simple') ? PROD_STAGES_SIMPLE : getBatchStages(batch.has_proceso);
    const idx = batch.batch_stage ? stages.findIndex(x => x.key === batch.batch_stage) : -1;
    const nIdx = isUndo ? idx - 1 : idx + 1;
    if (!isUndo && nIdx >= stages.length) return;
    const newStage = nIdx >= 0 ? stages[nIdx].key : null;
    const hist = stampHist(batch.batch_stage_history, newStage);
    b.disabled = true;
    const { error } = await supabase.from('production_batches').update({ batch_stage: newStage, batch_stage_history: hist }).eq('id', id);
    if (error){ alert('Error al guardar: ' + error.message); b.disabled = false; return; }
    batch.batch_stage = newStage;
    batch.batch_stage_history = hist;
    // Flujo simple: el pedido avanza completo → al llegar a Listo, todas las
    // refs quedan entregadas (y si se deshace, vuelven a pendiente)
    if (bsup && bsup.flow_type === 'simple'){
      const vHist = stampHist(null, newStage === 'entrega' ? 'entrega' : 'none');
      if (newStage === 'entrega'){
        await supabase.from('product_pipeline').update({ stage: 'entrega' }).eq('batch_id', id);
        app.pipeline.forEach(p => { if (p.batch_id === id){ p.stage = 'entrega'; } });
      } else {
        await supabase.from('product_pipeline').update({ stage: null }).eq('batch_id', id).eq('stage', 'entrega');
        app.pipeline.forEach(p => { if (p.batch_id === id && p.stage === 'entrega'){ p.stage = null; } });
      }
    }
    renderPipeline();
  }));
  // Editar lote / agregar variante / eliminar lote
  wireEl.querySelectorAll('[data-edit-batch]').forEach(b => b.addEventListener('click', () => openBatchModal(b.getAttribute('data-edit-batch'))));
  wireEl.querySelectorAll('[data-add-variant]').forEach(b => b.addEventListener('click', () => openVariantModal(b.getAttribute('data-add-variant'))));
  wireEl.querySelectorAll('[data-del-batch]').forEach(b => b.addEventListener('click', () => deleteBatch(b.getAttribute('data-del-batch'))));
}

// ═══ Producción · tablero por etapa ═══════════════════════════════════
// Una columna por etapa del proceso. Cada referencia (jean) cae en la etapa en
// la que está AHORA (stage guarda la última completada, así que la actual es la
// siguiente). Se ve cuántas referencias y unidades hay en cada paso, cuáles se
// pasaron de la meta de días, y se puede marcar la etapa desde la tarjeta.
const SB_COLS = [
  { key: 'pre', label: 'Pre · muestra', short: 'Pre' },
  { key: 'planeado', label: 'Planeado', short: 'Plan.', simple: true },
  { key: 'pagado', label: 'Pagado', short: 'Pagado', simple: true },
  { key: 'corte', label: 'Corte', short: 'Corte' },
  { key: 'confeccion', label: 'Confección', short: 'Confec.' },
  { key: 'proceso', label: 'Proceso', short: 'Proceso' },
  { key: 'lavanderia', label: 'Lavandería', short: 'Lavand.' },
  { key: 'entregado', label: 'Entregado al taller', short: 'Entreg.', simple: true },
  { key: 'terminacion', label: 'Terminación', short: 'Termin.' },
  { key: 'entrega', label: 'En entrega', short: 'Entrega' },
  { key: 'listo', label: 'Llegó', short: 'Llegó', done: true },
];
let sbFocus = null; // columna resaltada desde la tira
function sbCurrentOf(e){
  if (e.stage === 'entrega' || e.status === 'llego') return { key: 'listo', timing: null };
  const stages = getFlowStages(e);
  const t = computeStageTimings(e, stages);
  const cur = t.items[t.lastDoneIdx + 1];
  return { key: cur ? cur.stage.key : 'listo', timing: cur || null, stages, t };
}
// Referencias vencidas (ciclo de vida): nada se borra, se decide
function renderVencidas(fPipeline){
  const wrap = document.getElementById('sbVencWrap'), rail = document.getElementById('sbVenc'); if (!wrap) return;
  const rows = (fPipeline || app.pipeline).filter(e => e.status === 'vencido').sort((a, b) => String(a.tentative_date).localeCompare(String(b.tentative_date)));
  wrap.hidden = !rows.length; if (!rows.length) return;
  document.getElementById('sbVencMeta').textContent = `${rows.length}, ${rows.reduce((n, e) => n + (e.quantity || 0), 0).toLocaleString('es-CO')} unidades`;
  rail.innerHTML = rows.map(e => { const img = e.photo_url || findCatalogPhoto(e.product_name, e.product_gid); const sup = app.suppliers.find(s => s.id === e.supplier_id);
    return `<div class="inc"><div class="k">${escapeHtml(sup?.name || 'Sin taller')}</div><div class="hd">${img ? `<img src="${escapeHtml(img)}" alt="" loading="lazy">` : '<span class="gl">?</span>'}<div style="min-width:0"><div class="n">${(e.quantity || 0).toLocaleString('es-CO')}<small>unidades</small></div><div class="t">${escapeHtml(e.design_name || e.product_name)}</div></div></div>
      <div class="s">Prometida el ${rtFmtD(String(e.tentative_date_end || e.tentative_date).slice(0,10))}${e.stage ? ', iba en ' + escapeHtml(e.stage) : ''}</div>
      <div class="sh-acts" style="margin-top:6px"><button class="sh-btn" data-venc-reopen="${e.id}" style="padding:8px 12px;font-size:12px">Reabrir</button><button class="sh-btn" data-venc-cancel="${e.id}" style="padding:8px 12px;font-size:12px;color:var(--red-out)">Cancelar</button></div></div>`; }).join('');
  rail.querySelectorAll('[data-venc-reopen]').forEach(b => b.addEventListener('click', async () => {
    const d = prompt('Nueva fecha prometida (AAAA-MM-DD)', new Date(Date.now() + 14 * 86400e3).toISOString().slice(0, 10)); if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    const { error } = await supabase.from('product_pipeline').update({ status: 'pendiente', tentative_date: d, tentative_date_end: null }).eq('id', b.getAttribute('data-venc-reopen'));
    if (error) return alert('No se pudo reabrir: ' + error.message); await loadPipeline();
  }));
  rail.querySelectorAll('[data-venc-cancel]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('¿Cancelar esta referencia? Queda en el historial como cancelada.')) return;
    const { error } = await supabase.from('product_pipeline').update({ status: 'cancelado' }).eq('id', b.getAttribute('data-venc-cancel'));
    if (error) return alert('No se pudo cancelar: ' + error.message); await loadPipeline();
  }));
}
function renderStageBoard(fBatches, fPipeline){
  const board = document.getElementById('sbBoard'), hero = document.getElementById('sbHero'), strip = document.getElementById('sbStrip');
  if (!board || !hero) return;
  const todayIso = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
  const since = new Date(Date.now() - 21 * 86400e3).toISOString();
  const batchOf = id => (fBatches || app.batches).find(b => b.id === id) || null;
  const items = [];
  (fPipeline || []).forEach(e => {
    if (e.status === 'cancelado') return;
    const cur = sbCurrentOf(e);
    if (cur.key === 'listo'){
      // Solo lo que llegó hace poco, para ver el final del proceso sin llenar la columna
      const hist = Array.isArray(e.stage_history) ? e.stage_history : [];
      const at = hist.filter(h => h && h.stage === 'entrega').map(h => h.at).sort().pop() || e.created_at;
      if (!at || at < since) return;
    }
    const b = e.batch_id ? batchOf(e.batch_id) : null;
    const sup = app.suppliers.find(x => x.id === (e.supplier_id || (b && b.supplier_id)));
    const tm = cur.timing;
    const over = !!(tm && tm.goal != null && tm.days != null && tm.days > tm.goal);
    const promised = e.tentative_date || (b && b.tentative_date) || null;
    const est = cur.key === 'listo' ? null : estimatedDateOf(e);
    const lateDate = !!(promised && cur.key !== 'listo' && ((est && est > promised) || (!est && promised < todayIso)));
    items.push({ e, b, sup, col: cur.key, days: tm ? tm.days : null, goal: tm ? tm.goal : null, over, promised, est, lateDate, nextKey: cur.key, stages: cur.stages });
  });
  // Lotes sin referencias (el lote entero avanza como una sola cosa)
  (fBatches || []).forEach(b => {
    if ((fPipeline || []).some(e => e.batch_id === b.id)) return;
    const sup = app.suppliers.find(x => x.id === b.supplier_id);
    const stages = (sup && sup.flow_type === 'simple') ? PROD_STAGES_SIMPLE : getBatchStages(b.has_proceso);
    const t = computeStageTimings({ stage: b.batch_stage, stage_history: b.batch_stage_history, created_at: b.created_at, supplier_id: b.supplier_id }, stages);
    const cur = t.items[t.lastDoneIdx + 1];
    const key = b.batch_stage === 'entrega' ? 'listo' : (cur ? cur.stage.key : 'terminacion');
    if (key === 'listo') return;
    const over = !!(cur && cur.goal != null && cur.days != null && cur.days > cur.goal);
    items.push({ e: { id: b.id, design_name: b.name, product_name: b.name, quantity: b.total_quantity, photo_url: null }, b, sup, col: key, days: cur ? cur.days : null, goal: cur ? cur.goal : null, over, promised: b.tentative_date, est: null, lateDate: !!(b.tentative_date && b.tentative_date < todayIso), isBatch: true });
  });
  const unit = it => it.e.quantity || 0;
  const active = items.filter(it => it.col !== 'listo');
  const totalRefs = active.length, totalUnits = active.reduce((a, it) => a + unit(it), 0);
  const overCount = active.filter(it => it.over).length, lateCount = active.filter(it => it.lateDate).length;
  const cols = SB_COLS.filter(c => !c.simple || items.some(it => it.col === c.key));
  const byCol = {}; cols.forEach(c => byCol[c.key] = items.filter(it => it.col === c.key));
  // Hero: una frase con dónde está el grueso y qué se atrasó
  const top = cols.filter(c => !c.done).map(c => ({ c, u: byCol[c.key].reduce((a, it) => a + unit(it), 0), n: byCol[c.key].length })).sort((a, b) => b.u - a.u)[0];
  const supName = currentSupplier ? currentSupplier.name : null;
  let say = totalRefs ? `${supName ? `<b>${escapeHtml(supName)}</b> tiene` : 'Hay'} <b>${totalRefs} referencia${totalRefs === 1 ? '' : 's'}</b> en producción, ${totalUnits.toLocaleString('es-CO')} unidades.` : `${supName ? `<b>${escapeHtml(supName)}</b> no tiene` : 'No hay'} nada en producción ahora mismo.`;
  if (top && top.n) say += ` El grueso está en <em>${top.c.label}</em>, ${top.u.toLocaleString('es-CO')} unidades en ${top.n} referencia${top.n === 1 ? '' : 's'}.`;
  if (overCount) say += ` <b>${overCount}</b> ${overCount === 1 ? 'lleva' : 'llevan'} más días de la meta en su etapa.`;
  if (lateCount) say += ` <em>${lateCount}</em> ${lateCount === 1 ? 'va' : 'van'} a llegar después de lo prometido.`;
  hero.innerHTML = `<div class="k">Producción por etapa${supName ? `, ${escapeHtml(supName)}` : ''}</div><p class="say">${say}</p>`;
  // Tira: barras por etapa, proporcionales a las unidades
  const maxU = Math.max(1, ...cols.map(c => byCol[c.key].reduce((a, it) => a + unit(it), 0)));
  strip.innerHTML = cols.map((c, i) => {
    const list = byCol[c.key], u = list.reduce((a, it) => a + unit(it), 0), late = list.filter(it => it.over).length;
    const h = u ? Math.max(8, Math.round(u / maxU * 100)) : 0;
    return `${i ? '<span class="arrow">›</span>' : ''}<button class="${sbFocus === c.key ? 'on' : ''}" data-sb-col="${c.key}" title="${escapeHtml(c.label)}"><span class="bar"><i class="${u ? (late && late === list.length ? 'late' : '') : 'zero'}" style="height:${h}%"></i></span><span class="n">${list.length || '0'}</span><span class="l">${escapeHtml(c.short)}</span></button>`;
  }).join('');
  strip.querySelectorAll('[data-sb-col]').forEach(b => b.addEventListener('click', () => {
    const k = b.getAttribute('data-sb-col'); sbFocus = sbFocus === k ? null : k;
    renderStageBoard(fBatches, fPipeline);
    const col = document.querySelector(`.sb-col[data-sb-key="${k}"]`); if (col && sbFocus) col.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' });
  }));
  // Columnas
  const fmtD = iso => { if (!iso) return ''; const p = iso.split('-'); return `${parseInt(p[2])} ${MONTH_ABBR[parseInt(p[1]) - 1]}`; };
  board.style.setProperty('--sb-cols', cols.length);
  board.innerHTML = cols.map(c => {
    const list = byCol[c.key].slice().sort((a, b) => (b.over - a.over) || (b.lateDate - a.lateDate) || ((b.days || 0) - (a.days || 0)));
    const u = list.reduce((a, it) => a + unit(it), 0), late = list.filter(it => it.over).length;
    const cards = list.map(it => {
      const photo = it.isBatch ? null : prodPhoto(it.e); const name = it.e.design_name || it.e.product_name || '—';
      const fit = (!it.isBatch && it.e.product_name && it.e.design_name && it.e.product_name !== it.e.design_name) ? it.e.product_name.replace(/^JEAN\s+/i, '') : '';
      const dayStr = c.done ? '' : (it.days != null ? `<b>${it.days}d</b>${it.goal != null ? ` de ${it.goal}d` : ''}` : (c.key === 'pre' ? 'sin empezar' : 'recién'));
      const when = c.done ? 'ya en bodega' : (it.est ? `llega ~${fmtD(it.est)}` : (it.promised ? `promesa ${fmtD(it.promised)}` : ''));
      const nextLabel = (!c.done && !it.isBatch && it.stages) ? (it.stages.find(s => s.key === c.key) || {}).long : null;
      return `<div class="sb-card ${it.over || it.lateDate ? 'late' : ''}" role="button" tabindex="0" data-sb-open="${it.isBatch ? 'batch:' + it.b.id : (it.b ? 'batch:' + it.b.id + ':' + it.e.id : 'entry:' + it.e.id)}">
        <span class="im">${photo ? `<img src="${escapeHtml(photo)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="no">${escapeHtml(String(name).slice(0, 1))}</span>`}</span>
        <span class="x">
          <span class="y">${it.sup ? escapeHtml(it.sup.name) : 'Sin proveedor'}${it.isBatch ? ', lote' : ''}</span>
          <span class="t">${escapeHtml(name)}</span>
          ${fit ? `<span class="bt">${escapeHtml(fit)}</span>` : ''}
          <span class="m"><b>${unit(it).toLocaleString('es-CO')}u</b>${dayStr ? ', ' + (it.over ? `<span class="ov">${dayStr.replace(/<\/?b>/g, '')}</span>` : dayStr) : ''}${when ? `<br>${it.lateDate && !c.done ? `<span class="ov">${when}</span>` : when}` : ''}</span>
          ${nextLabel ? `<span class="adv"><button type="button" data-sb-adv="${it.e.id}" title="Marcar ${escapeHtml(nextLabel)} como terminada">✓ ${escapeHtml(nextLabel)} lista</button></span>` : ''}
        </span>
      </div>`;
    }).join('');
    return `<div class="sb-col ${c.done ? 'done' : ''} ${list.length ? '' : 'empty'}" data-sb-key="${c.key}" ${sbFocus && sbFocus !== c.key ? 'style="opacity:.45"' : ''}>
      <div class="sb-col-h"><span class="t">${escapeHtml(c.label)}</span><span class="n">${list.length}<small>${list.length === 1 ? 'ref' : 'refs'}</small></span></div>
      <div class="sb-col-s">${u ? `${u.toLocaleString('es-CO')} unidades` : 'nada aquí'}${late ? `, <b>${late} fuera de meta</b>` : ''}</div>
      ${cards || `<div class="sb-empty">${c.done ? 'Nada llegó en las últimas 3 semanas' : 'Ninguna referencia en esta etapa'}</div>`}
    </div>`;
  }).join('');
  board.querySelectorAll('[data-sb-open]').forEach(card => card.addEventListener('click', e => {
    if (e.target.closest('[data-sb-adv]')) return;
    const [kind, id, vid] = card.getAttribute('data-sb-open').split(':');
    selectedProdItem = { kind, id };
    if (vid) openVariants.add(vid);
    renderPipeline();
    const sheet = document.getElementById('prodSheet'); if (sheet) sheet.scrollIntoView({ block: 'nearest' });
  }));
  board.querySelectorAll('[data-sb-adv]').forEach(b => b.addEventListener('click', async e => {
    e.stopPropagation();
    const id = b.getAttribute('data-sb-adv'); const entry = app.pipeline.find(x => x.id === id); if (!entry) return;
    const stages = getFlowStages(entry);
    const idx = entry.stage ? stages.findIndex(x => x.key === entry.stage) : -1;
    const next = stages[idx + 1]; if (!next) return;
    const hist = (Array.isArray(entry.stage_history) ? entry.stage_history.slice() : []); hist.push({ stage: next.key, at: new Date().toISOString(), by: (app.user && app.user.email) || 'team' });
    b.disabled = true; b.textContent = 'Guardando…';
    const { error } = await supabase.from('product_pipeline').update({ stage: next.key, stage_history: hist }).eq('id', id);
    if (error){ alert('Error al guardar: ' + error.message); b.disabled = false; return; }
    entry.stage = next.key; entry.stage_history = hist;
    renderPipeline();
  }));
}

async function togglePipelineStatus(id){
  const e = app.pipeline.find(x => x.id === id);
  if (!e) return;
  const next = e.status === 'llego' ? 'pendiente' : 'llego';
  await supabase.from('product_pipeline').update({ status: next }).eq('id', id);
}
async function deletePipeline(id){
  const e = app.pipeline.find(x => x.id === id);
  if (!e || !confirm(`¿Eliminar "${e.product_name}"?`)) return;
  await supabase.from('product_pipeline').delete().eq('id', id);
}

// Entry modal (add + edit)
const entryModal = document.getElementById('entryModal');
let editingEntryId = null;

export function openEntryModal(id, prefill){
  editingEntryId = id || null;
  const e = id ? app.pipeline.find(x => x.id === id) : null;
  document.getElementById('entryModalTitle').textContent = e ? 'Editar entrada' : 'Agregar entrada';
  document.getElementById('entryProduct').value = e ? e.product_name : (prefill?.productName || '');
  document.getElementById('entryType').value = e ? e.entry_type : (prefill?.type || 'restock');
  document.getElementById('entryDate').value = e && e.tentative_date ? e.tentative_date : '';
  document.getElementById('entryDateEnd').value = e && e.tentative_date_end ? e.tentative_date_end : '';
  document.getElementById('entryNotes').value = e && e.notes ? e.notes : (prefill?.notes || '');
  document.getElementById('entryPhotoDate').value = e && e.photo_date ? e.photo_date : '';
  document.getElementById('entryQuantity').value = e && e.quantity ? e.quantity : (prefill?.quantity || '');
  document.getElementById('entryCost').value = e && e.unit_cost ? e.unit_cost : '';
  { const g = document.getElementById('entryGarra'); g.innerHTML = '<option value="">Sin garra</option>' + garraItems().map(x => `<option value="${x.id}">${escapeHtml(x.name)}</option>`).join(''); g.value = e && e.garra_id ? e.garra_id : ''; }
  document.getElementById('entryHasProceso').checked = e ? (e.has_proceso !== false) : true;
  // Curva de tallas
  const curve = (e && e.size_curve && typeof e.size_curve === 'object') ? e.size_curve : (prefill?.sizeCurve || {});
  document.querySelectorAll('#entryCurveInputs input[data-size]').forEach(input => {
    const sz = input.getAttribute('data-size');
    input.value = curve[sz] || '';
  });
  updateCurveSum();
  document.getElementById('entryError').textContent = '';
  syncPhotoRow();
  entryModal.classList.add('open');
  setTimeout(() => document.getElementById('entryProduct').focus(), 50);
}

function updateCurveSum(){
  const sum = Array.from(document.querySelectorAll('#entryCurveInputs input[data-size]'))
    .reduce((s, input) => s + (parseInt(input.value, 10) || 0), 0);
  const el = document.getElementById('entryCurveSum');
  if (el) el.textContent = sum;
  // Si la cantidad total está vacía, autocompletá con la suma
  const qtyInput = document.getElementById('entryQuantity');
  if (qtyInput && !qtyInput.value && sum > 0) qtyInput.value = sum;
}
document.querySelectorAll('#entryCurveInputs input[data-size]').forEach(input => {
  input.addEventListener('input', updateCurveSum);
});

// Photo task row: visible only for launches; auto-suggest 5 days before launch
function syncPhotoRow(){
  const isLaunch = document.getElementById('entryType').value === 'launch';
  document.getElementById('photoTaskRow').style.display = isLaunch ? '' : 'none';
  if (isLaunch && !document.getElementById('entryPhotoDate').value){
    const d = document.getElementById('entryDate').value;
    if (d){
      const dt = new Date(d + 'T00:00:00'); dt.setDate(dt.getDate() - 5);
      document.getElementById('entryPhotoDate').value = dt.toISOString().slice(0,10);
    }
  }
}
document.getElementById('entryType').addEventListener('change', syncPhotoRow);
document.getElementById('entryDate').addEventListener('change', () => {
  // Re-suggest photo date when launch date changes (only if empty)
  if (document.getElementById('entryType').value === 'launch' && !document.getElementById('entryPhotoDate').value){
    syncPhotoRow();
  }
});

document.getElementById('addEntryBtn').addEventListener('click', () => openEntryModal(null));
document.getElementById('entryCancel').addEventListener('click', () => entryModal.classList.remove('open'));
entryModal.addEventListener('click', e => { if (e.target === entryModal) entryModal.classList.remove('open'); });
document.getElementById('entrySave').addEventListener('click', async () => {
  const name = document.getElementById('entryProduct').value.trim();
  const type = document.getElementById('entryType').value;
  const date = document.getElementById('entryDate').value || null;
  let dateEnd = document.getElementById('entryDateEnd').value || null;
  const notes = document.getElementById('entryNotes').value.trim() || null;
  if (!name){ document.getElementById('entryError').textContent = 'Escribe el producto'; return; }
  if (dateEnd && date && dateEnd < date){ document.getElementById('entryError').textContent = '"Hasta" no puede ser antes de "desde"'; return; }
  if (dateEnd === date) dateEnd = null;
  const photoDate = type === 'launch' ? (document.getElementById('entryPhotoDate').value || null) : null;
  const match = app.catalog.find(p => p.title.toLowerCase() === name.toLowerCase());
  // Cantidad + curva + has_proceso (nuevos)
  const quantity = parseInt(document.getElementById('entryQuantity').value, 10) || null;
  const hasProceso = document.getElementById('entryHasProceso').checked;
  const sizeCurve = {};
  document.querySelectorAll('#entryCurveInputs input[data-size]').forEach(input => {
    const n = parseInt(input.value, 10);
    if (n > 0) sizeCurve[input.getAttribute('data-size')] = n;
  });
  const unitCost = parseFloat(document.getElementById('entryCost').value) || null;
  const payload = {
    product_name: name, product_gid: match ? match.gid : null,
    entry_type: type, tentative_date: date, tentative_date_end: dateEnd, notes,
    photo_date: photoDate,
    quantity, size_curve: sizeCurve, has_proceso: hasProceso,
    unit_cost: unitCost,
    garra_id: document.getElementById('entryGarra').value || null,
    supplier_id: currentSupplier ? currentSupplier.id : (app.suppliers[0]?.id || null),
  };
  let error;
  if (editingEntryId){
    const prevE = app.pipeline.find(x => x.id === editingEntryId);
    if (prevE && !prevE.original_date && prevE.tentative_date && payload.tentative_date !== prevE.tentative_date){
      payload.original_date = prevE.tentative_date; // la promesa original no se pierde al reprogramar
    }
    ({ error } = await supabase.from('product_pipeline').update(payload).eq('id', editingEntryId));
    if (!error){
      const prev = app.pipeline.find(x => x.id === editingEntryId);
      selectedProdItem = prev && prev.batch_id ? { kind: 'batch', id: prev.batch_id } : { kind: 'entry', id: editingEntryId };
    }
  } else {
    const res = await supabase.from('product_pipeline').insert({ ...payload, status: 'pendiente', original_date: payload.tentative_date || null }).select('id').single();
    error = res.error;
    if (!error && res.data) selectedProdItem = { kind: 'entry', id: res.data.id }; // abrí el desglose del jean nuevo
  }
  if (error){ document.getElementById('entryError').textContent = 'Error: ' + error.message; return; }
  editingEntryId = null;
  entryModal.classList.remove('open');
});

// === BATCH (LOTE) MODAL ===
const batchModal = document.getElementById('batchModal');
let editingBatchId = null;
export function openBatchModal(id, prefill){
  editingBatchId = id || null;
  const b = id ? app.batches.find(x => x.id === id) : null;
  document.getElementById('batchModalTitle').textContent = b ? 'Editar lote' : 'Nuevo lote';
  document.getElementById('batchName').value = b ? b.name : (prefill?.name || '');
  document.getElementById('batchQty').value = b && b.total_quantity ? b.total_quantity : (prefill?.totalQty || '');
  document.getElementById('batchDate').value = b && b.tentative_date ? b.tentative_date : '';
  document.getElementById('batchHasProceso').checked = b ? (b.has_proceso !== false) : true;
  document.getElementById('batchCost').value = b && b.unit_cost ? b.unit_cost : '';
  document.getElementById('batchNotes').value = b && b.notes ? b.notes : (prefill?.notes || '');
  document.getElementById('batchError').textContent = '';
  batchModal.classList.add('open');
  setTimeout(() => document.getElementById('batchName').focus(), 50);
}
document.getElementById('addBatchBtn').addEventListener('click', () => openBatchModal(null));
document.getElementById('batchCancel').addEventListener('click', () => batchModal.classList.remove('open'));
batchModal.addEventListener('click', e => { if (e.target === batchModal) batchModal.classList.remove('open'); });
document.getElementById('batchSave').addEventListener('click', async () => {
  const name = document.getElementById('batchName').value.trim();
  const qty = parseInt(document.getElementById('batchQty').value, 10) || null;
  const date = document.getElementById('batchDate').value || null;
  const hasProceso = document.getElementById('batchHasProceso').checked;
  const notes = document.getElementById('batchNotes').value.trim() || null;
  if (!name){ document.getElementById('batchError').textContent = 'Ponele un nombre al lote'; return; }
  const unitCost = parseFloat(document.getElementById('batchCost').value) || null;
  const payload = {
    name, total_quantity: qty, tentative_date: date,
    has_proceso: hasProceso, notes,
    unit_cost: unitCost,
    supplier_id: currentSupplier ? currentSupplier.id : (app.suppliers[0]?.id || null),
    updated_at: new Date().toISOString(),
  };
  let error;
  if (editingBatchId){
    const prevB = app.batches.find(x => x.id === editingBatchId);
    if (prevB && !prevB.original_date && prevB.tentative_date && payload.tentative_date !== prevB.tentative_date){
      payload.original_date = prevB.tentative_date;
    }
    ({ error } = await supabase.from('production_batches').update(payload).eq('id', editingBatchId));
    if (!error) selectedProdItem = { kind: 'batch', id: editingBatchId };
  } else {
    const res = await supabase.from('production_batches').insert({ ...payload, original_date: payload.tentative_date || null }).select('id').single();
    error = res.error;
    if (!error && res.data) selectedProdItem = { kind: 'batch', id: res.data.id }; // abrí el desglose del lote nuevo
  }
  if (error){ document.getElementById('batchError').textContent = 'Error: ' + error.message; return; }
  editingBatchId = null;
  batchModal.classList.remove('open');
  await loadPipeline(); // refrescá la timeline
});
async function deleteBatch(id){
  const b = app.batches.find(x => x.id === id);
  if (!b) return;
  if (!confirm(`¿Eliminar lote "${b.name}"? Las variantes quedan sin batch_id.`)) return;
  const { error } = await supabase.from('production_batches').delete().eq('id', id);
  if (error) alert('Error: ' + error.message);
  else await loadPipeline();
}

// === VARIANT MODAL ===
const variantModal = document.getElementById('variantModal');
let variantBatchId = null;
function openVariantModal(batchId){
  variantBatchId = batchId;
  const b = app.batches.find(x => x.id === batchId);
  document.getElementById('variantBatchName').textContent = b ? b.name : '—';
  document.getElementById('variantDesign').value = '';
  document.getElementById('variantQty').value = '';
  document.querySelectorAll('#variantCurveInputs input[data-vsize]').forEach(i => i.value = '');
  document.getElementById('variantCurveSum').textContent = '0';
  document.getElementById('variantError').textContent = '';
  variantModal.classList.add('open');
  setTimeout(() => document.getElementById('variantDesign').focus(), 50);
}
document.querySelectorAll('#variantCurveInputs input[data-vsize]').forEach(input => {
  input.addEventListener('input', () => {
    const sum = Array.from(document.querySelectorAll('#variantCurveInputs input[data-vsize]'))
      .reduce((s, i) => s + (parseInt(i.value, 10) || 0), 0);
    document.getElementById('variantCurveSum').textContent = sum;
    const qty = document.getElementById('variantQty');
    if (!qty.value && sum > 0) qty.value = sum;
  });
});
document.getElementById('variantCancel').addEventListener('click', () => variantModal.classList.remove('open'));
variantModal.addEventListener('click', e => { if (e.target === variantModal) variantModal.classList.remove('open'); });
document.getElementById('variantSave').addEventListener('click', async () => {
  const design = document.getElementById('variantDesign').value.trim();
  const qty = parseInt(document.getElementById('variantQty').value, 10) || null;
  if (!design){ document.getElementById('variantError').textContent = 'Ponele nombre al diseño'; return; }
  if (!variantBatchId){ document.getElementById('variantError').textContent = 'Lote no encontrado'; return; }
  const sizeCurve = {};
  document.querySelectorAll('#variantCurveInputs input[data-vsize]').forEach(input => {
    const n = parseInt(input.value, 10);
    if (n > 0) sizeCurve[input.getAttribute('data-vsize')] = n;
  });
  const b = app.batches.find(x => x.id === variantBatchId);
  const payload = {
    product_name: `${b ? b.name + ' · ' : ''}${design}`,
    design_name: design,
    entry_type: 'restock',
    batch_id: variantBatchId,
    quantity: qty,
    size_curve: sizeCurve,
    has_proceso: b ? b.has_proceso : true,
    tentative_date: b ? b.tentative_date : null,
    supplier_id: b ? b.supplier_id : (currentSupplier ? currentSupplier.id : null),
    status: 'pendiente',
  };
  const { error } = await supabase.from('product_pipeline').insert(payload);
  if (error){ document.getElementById('variantError').textContent = 'Error: ' + error.message; return; }
  variantModal.classList.remove('open');
  await loadPipeline();
});

// === SUPPLIER MODAL ===
const supplierModal = document.getElementById('supplierModal');
let editingSupplierId = null;
function openSupplierModal(id){
  editingSupplierId = id || null;
  const s = id ? app.suppliers.find(x => x.id === id) : null;
  document.getElementById('supplierModalTitle').textContent = s ? 'Editar proveedor' : 'Nuevo proveedor';
  document.getElementById('supName').value  = s ? s.name : '';
  document.getElementById('supPhone').value = s && s.phone ? s.phone : '';
  document.getElementById('supCost').value  = s && s.default_unit_cost ? s.default_unit_cost : '';
  document.getElementById('supFlow').value  = s && s.flow_type ? s.flow_type : 'full';
  document.getElementById('supNotes').value = s && s.notes ? s.notes : '';
  document.getElementById('supError').textContent = '';
  document.getElementById('supDelete').style.display = id ? 'inline-block' : 'none';
  supplierModal.classList.add('open');
  setTimeout(() => document.getElementById('supName').focus(), 50);
}
document.getElementById('supCancel').addEventListener('click', () => supplierModal.classList.remove('open'));
supplierModal.addEventListener('click', e => { if (e.target === supplierModal) supplierModal.classList.remove('open'); });
document.getElementById('supSave').addEventListener('click', async () => {
  const name = document.getElementById('supName').value.trim();
  const phone = document.getElementById('supPhone').value.trim() || null;
  const cost = parseFloat(document.getElementById('supCost').value) || null;
  const notes = document.getElementById('supNotes').value.trim() || null;
  if (!name){ document.getElementById('supError').textContent = 'Ponele un nombre al proveedor'; return; }
  const flowType = document.getElementById('supFlow').value || 'full';
  const payload = { name, phone, default_unit_cost: cost, notes, flow_type: flowType, updated_at: new Date().toISOString() };
  let error;
  if (editingSupplierId){
    ({ error } = await supabase.from('suppliers').update(payload).eq('id', editingSupplierId));
  } else {
    ({ error } = await supabase.from('suppliers').insert(payload));
  }
  if (error){ document.getElementById('supError').textContent = 'Error: ' + error.message; return; }
  supplierModal.classList.remove('open');
  editingSupplierId = null;
  await loadSuppliers();
  renderPipeline();
});
document.getElementById('supDelete').addEventListener('click', async () => {
  if (!editingSupplierId) return;
  const s = app.suppliers.find(x => x.id === editingSupplierId);
  if (!confirm(`¿Eliminar proveedor "${s?.name}"? Sus lotes/jeans quedarán sin proveedor.`)) return;
  const { error } = await supabase.from('suppliers').delete().eq('id', editingSupplierId);
  if (error){ document.getElementById('supError').textContent = 'Error: ' + error.message; return; }
  supplierModal.classList.remove('open');
  if (currentSupplierId === editingSupplierId) currentSupplierId = null;
  editingSupplierId = null;
  await loadSuppliers();
  renderPipeline();
});

// ── Puente desde Analytics (Jeans): insignia "Restock/Lote activo" y botones + Restock / + Lote ──

document.addEventListener('click', e => {
  const badge = e.target.closest('[data-fa-jump-prod]');
  if (!badge) return;
  const kind = badge.getAttribute('data-fa-jump-kind');
  const id = badge.getAttribute('data-fa-jump-id');
  if (kind && id) selectedProdItem = { kind, id };
  showHubSection('produccion');
  try { renderPipeline(); } catch(_) {}
});

// Acciones Fashionalytics → Producción (Restock / Lote)
document.addEventListener('click', e => {
  const btn = e.target.closest('[data-fa-action]');
  if (!btn) return;
  const action = btn.getAttribute('data-fa-action');
  const gid = btn.getAttribute('data-fa-product-gid');
  const product = app.catalog.find(p => p.gid === gid);
  if (!product) return;
  // Cantidad sugerida = u30 × 2 (cubrir ~2 meses, considerando lead time 4w)
  // Redondeada al múltiplo de 10 más cercano, mínimo 20u
  const u30 = product.units30d_native ?? product.units30d ?? product.units30d_manual ?? Math.round((product.orders7d || 0) * 4.3);
  const suggestedQty = Math.max(20, Math.round((u30 * 2) / 10) * 10);
  // Curva sugerida: proporcional al mix de tallas vendidas en 30d
  const sizes = Array.isArray(product.sizes) ? product.sizes : [];
  const totalSold = sizes.reduce((s, sz) => s + (sz.units30d || 0), 0);
  const sizeCurve = {};
  if (totalSold > 0){
    sizes.forEach(sz => {
      const sold = sz.units30d || 0;
      if (sold > 0 && !/^(default title|talla [úu]nica|[úu]nica)$/i.test(sz.size)){
        const n = Math.round(suggestedQty * sold / totalSold);
        if (n > 0) sizeCurve[sz.size] = n;
      }
    });
  }
  // Navegá a Producción
  showHubSection('produccion');
  // Abrí el modal apropiado pre-llenado
  setTimeout(() => {
    if (action === 'restock'){
      openEntryModal(null, {
        productName: product.title,
        type: 'restock',
        quantity: suggestedQty,
        sizeCurve,
        notes: `Restock sugerido desde Fashionalytics · u30=${u30}, cob=${u30 > 0 ? ((product.total || 0)/u30).toFixed(1) : '∞'}m`,
      });
    } else if (action === 'batch'){
      openBatchModal(null, {
        name: product.title,
        totalQty: suggestedQty,
        notes: `Lote desde Fashionalytics · u30=${u30}`,
      });
    }
  }, 350); // dejá que termine la transición de slide-in de la sección
});

// Pagos (Inicio) elige un proveedor y salta a Producción con sus chips ya filtrados
export function selectSupplier(id){
  currentSupplierId = id;
  currentSupplier = app.suppliers.find(x => x.id === id) || null;
  renderSupplierChips();
  updateSupplierLinkBox();
  renderPipeline();
}

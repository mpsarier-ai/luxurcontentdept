// LUXUR Ops · lanzamientos.js
// Marketing · Lanzamientos (ritmo de novedad y pauta): calendario de lanzamientos, ficha de cada uno
// (fotos, contenido, pauta, Shopify), anuncios con quién los hace y quién los sube, y tareas por
// categoría. Estado propio: launches, launchAds, launchTasks, teamAll, lcCursor, lfOpen, paFilter.
// OJO: la grilla del calendario (lcGrid/lcList) y la lista de pauta (paList) ya no están en el HTML
// desde el rediseño Q4; renderRitmo/renderPauta salen sin hacer nada. Lo que sí se usa hoy es la ficha
// (openLaunchSheet, desde el brief del Inicio). Decidir si vuelve la vista o se borra ese código.
import { app, supabase, escapeHtml, rtFmtD, shortNameFa, fmtCOP, findCatalogPhoto } from './core.js';

// RITMO DE NOVEDAD · PAUTA
// La pauta de LUXUR vive de la novedad: si una semana no tiene nada
// nuevo que anunciar, la pauta se queda sin combustible. Esta vista
// reparte los lanzamientos y reparte el trabajo de los anuncios.
// ═══════════════════════════════════════════════════════════════════
let launches = [], launchAds = [], launchTasks = [], teamAll = [];
let lcCursor = new Date();
let lfOpen = null;
let paFilter = 'all';

const AD_FORMATS = ['reel','carrusel','imagen','story'];

function mondayOf(d){
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const wd = (x.getDay() + 6) % 7;      // 0 = lunes
  x.setDate(x.getDate() - wd);
  return x;
}
function ymd(d){
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function memberOf(email){
  return teamAll.find(t => t.email === email) || null;
}
function memberName(email){
  if (!email) return 'sin asignar';
  const m = memberOf(email);
  return m ? m.name : email.split('@')[0];
}
function memberColor(email){
  const m = memberOf(email);
  return m ? m.color : '#9a948e';
}

export async function loadLaunches(){
  const [lRes, aRes, kRes, tRes] = await Promise.all([
    supabase.from('launches').select('*').order('launch_date', { ascending: true, nullsFirst: false }),
    supabase.from('launch_ads').select('*').order('position', { ascending: true }),
    supabase.from('launch_tasks').select('*').order('position', { ascending: true }),
    supabase.from('team_members').select('name,email,role,color,focus'),
  ]);
  launches    = lRes.data || [];
  launchAds   = aRes.data || [];
  launchTasks = kRes.data || [];
  teamAll     = tRes.data || [];
  renderRitmo();
  renderPauta();
}

// ─── Calendario de lanzamientos ──────────────────────────────────────
const LF_CATS = [
  { key: 'fotos',     label: 'Fotos y video' },
  { key: 'contenido', label: 'Contenido orgánico' },
  { key: 'pauta',     label: 'Anuncios de pauta' },
  { key: 'shopify',   label: 'Producto en Shopify' },
];

function launchProgress(id){
  const t = launchTasks.filter(x => x.launch_id === id);
  const a = launchAds.filter(x => x.launch_id === id);
  const total = t.length + a.length * 2;
  const done  = t.filter(x => x.done).length
              + a.filter(x => x.creative_done).length
              + a.filter(x => x.upload_done).length;
  return { done, total };
}

export function renderRitmo(){
  const grid = document.getElementById('lcGrid');
  const list = document.getElementById('lcList');
  if (!grid || !list) return;

  const MES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  const y = lcCursor.getFullYear(), m = lcCursor.getMonth();
  const mEl = document.getElementById('lcMonth');
  if (mEl) mEl.textContent = `${MES[m]} ${y}`;

  const first = new Date(y, m, 1);
  const startPad = (first.getDay() + 6) % 7;          // lunes primero
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const todayISO = ymd(new Date());

  const byDay = {};
  launches.forEach(l => {
    if (!l.launch_date || l.status === 'pausado') return;
    (byDay[l.launch_date] = byDay[l.launch_date] || []).push(l);
  });

  let cells = ['L','M','X','J','V','S','D'].map(d => `<div class="lc-dow">${d}</div>`).join('');
  for (let i = 0; i < startPad; i++){
    const d = new Date(y, m, 0 - (startPad - 1 - i));
    cells += `<div class="lc-day out"><span class="d">${d.getDate()}</span></div>`;
  }
  for (let day = 1; day <= daysInMonth; day++){
    const iso = ymd(new Date(y, m, day));
    const items = byDay[iso] || [];
    const dots = items.slice(0, 4).map(l => {
      const p = launchProgress(l.id);
      return `<span class="lc-dot ${p.total && p.done === p.total ? 'done' : ''}"></span>`;
    }).join('');
    cells += `<div class="lc-day ${items.length ? 'has' : ''} ${iso === todayISO ? 'today' : ''}" ${items.length ? `data-lc-day="${iso}"` : ''}>
      <span class="d">${day}</span>${dots ? `<span class="lc-dots">${dots}</span>` : ''}</div>`;
  }
  const tail = (7 - ((startPad + daysInMonth) % 7)) % 7;
  for (let i = 1; i <= tail; i++){
    cells += `<div class="lc-day out"><span class="d">${i}</span></div>`;
  }
  grid.innerHTML = cells;

  // Lista del mes
  const from = ymd(new Date(y, m, 1)), to = ymd(new Date(y, m, daysInMonth));
  const mine = launches
    .filter(l => l.launch_date && l.launch_date >= from && l.launch_date <= to && l.status !== 'pausado')
    .sort((a, b) => a.launch_date < b.launch_date ? -1 : 1);

  list.innerHTML = mine.length ? mine.map(l => {
    const p = launchProgress(l.id);
    const ready = p.total > 0 && p.done === p.total;
    return `<button class="lc-item ${ready ? 'ready' : ''}" data-launch="${l.id}">
      ${l.photo_url ? `<img src="${escapeHtml(l.photo_url)}" alt="" loading="lazy">` : '<img alt="">'}
      <span class="in">
        <b>${escapeHtml(l.name)}</b>
        <span>${rtFmtD(l.launch_date)}${l.qty ? ' · ' + l.qty + 'u' : ''}</span>
      </span>
      <span class="pr"><b>${p.total ? p.done + '/' + p.total : '—'}</b>${p.total ? 'tareas' : 'sin tareas'}</span>
    </button>`;
  }).join('') : `<div class="lc-none">No hay lanzamientos en ${MES[m]}.</div>`;

  // Sin fecha todavía
  const un = launches.filter(l => !l.launch_date);
  const ubox = document.getElementById('rtUnscheduled');
  if (ubox){
    ubox.innerHTML = un.length ? `<div class="rt-un">
      <h3>Sin fecha · ${un.length}</h3>
      <p>Tócalas para ponerles día de lanzamiento y que entren al calendario.</p>
      <div class="lc-list">${un.slice(0, 30).map(l => `<button class="lc-item" data-launch="${l.id}">
        ${l.photo_url ? `<img src="${escapeHtml(l.photo_url)}" alt="" loading="lazy">` : '<img alt="">'}
        <span class="in"><b>${escapeHtml(l.name)}</b><span>${l.qty ? l.qty + 'u' : 'sin fecha'}</span></span>
        <span class="pr"><b>+</b>fecha</span></button>`).join('')}</div>
    </div>` : '';
  }
}

// ─── Ficha del lanzamiento ───────────────────────────────────────────
function renderLaunchSheet(){
  if (!lfOpen) return;
  const l = launches.find(x => x.id === lfOpen);
  const body = document.getElementById('lfBody');
  if (!l || !body) return;

  document.getElementById('lfName').textContent = l.name;
  document.getElementById('lfDate').textContent = l.launch_date
    ? 'Lanza el ' + rtFmtD(l.launch_date) + (l.qty ? ' · ' + l.qty + 'u' : '')
    : 'Sin fecha de lanzamiento';
  const ph = document.getElementById('lfPhoto');
  if (ph) ph.src = l.photo_url || '';

  body.innerHTML = LF_CATS.map(cat => {
    let rows = '';
    if (cat.key === 'pauta'){
      const ads = launchAds.filter(a => a.launch_id === l.id);
      rows = ads.map(a => `
        <div class="lf-task ${a.creative_done ? 'ok' : ''}">
          <button class="lf-box ${a.creative_done ? 'on' : ''}" data-ad-creative="${a.id}">${a.creative_done ? '✓' : ''}</button>
          <span class="tk"><b>Hacer: ${escapeHtml(a.concept)}</b><span>${escapeHtml(memberName(a.creative_by))} · ${escapeHtml(a.format || '')}</span></span>
          <button class="pa-del" data-ad-del="${a.id}">×</button>
        </div>
        <div class="lf-task ${a.upload_done ? 'ok' : ''}">
          <button class="lf-box ${a.upload_done ? 'on' : ''}" data-ad-upload="${a.id}" ${a.creative_done ? '' : 'disabled'}>${a.upload_done ? '✓' : ''}</button>
          <span class="tk"><b>Subir a Meta: ${escapeHtml(a.concept)}</b><span>${escapeHtml(memberName(a.upload_by))}${a.budget_cop ? ' · ' + fmtCOP(a.budget_cop) : ''}</span></span>
        </div>`).join('');
    } else {
      const ts = launchTasks.filter(t => t.launch_id === l.id && t.category === cat.key);
      rows = ts.map(t => `
        <div class="lf-task ${t.done ? 'ok' : ''}">
          <button class="lf-box ${t.done ? 'on' : ''}" data-task="${t.id}">${t.done ? '✓' : ''}</button>
          <span class="tk"><b>${escapeHtml(t.title)}</b><span>${escapeHtml(memberName(t.assignee))}${t.due_date ? ' · ' + rtFmtD(t.due_date) : ''}</span></span>
          <button class="pa-del" data-task-del="${t.id}">×</button>
        </div>`).join('');
    }
    return `<div class="lf-sec">
      <div class="lf-sec-h">
        <span class="lf-sec-t">${cat.label}</span>
        <button class="lf-add" data-newtask="${cat.key}">+ tarea</button>
      </div>
      <div class="lf-tasks">${rows || '<div class="lf-empty">Nada todavía.</div>'}</div>
    </div>`;
  }).join('');
}

export function openLaunchSheet(id){
  lfOpen = id;
  renderLaunchSheet();
  document.getElementById('launchSheet').classList.add('open');
}

// ─── Pauta: quién hace el anuncio y quién lo sube ────────────────────
export function renderPauta(){
  const box = document.getElementById('paList');
  if (!box) return;

  // Carga por persona: creativos pendientes + subidas pendientes
  const load = {};
  launchAds.forEach(a => {
    if (a.creative_by && !a.creative_done) load[a.creative_by] = (load[a.creative_by] || 0) + 1;
    if (a.upload_by  && !a.upload_done)   load[a.upload_by]   = (load[a.upload_by]   || 0) + 1;
  });
  const people = teamAll.filter(t => t.role !== 'viewer');
  const pbox = document.getElementById('paPeople');
  if (pbox) pbox.innerHTML = `
    <button class="pa-p ${paFilter === 'all' ? 'on' : ''}" data-pa="all">Todos <span class="pa-n">${launchAds.filter(a => !a.upload_done).length}</span></button>
    ` + people.map(p => `<button class="pa-p ${paFilter === p.email ? 'on' : ''}" data-pa="${escapeHtml(p.email)}">
        <span class="pa-dot" style="background:${escapeHtml(p.color)}">${escapeHtml((p.name||'?')[0])}</span>
        ${escapeHtml(p.name)} <span class="pa-n">${load[p.email] || 0}</span></button>`).join('');

  // Lanzamientos con fecha, del más cercano al más lejano
  const today = ymd(new Date());
  const rows = launches
    .filter(l => l.status !== 'pausado')
    .sort((a, b) => (a.launch_date || '9999') < (b.launch_date || '9999') ? -1 : 1);

  const visible = rows.filter(l => {
    if (paFilter === 'all') return true;
    return launchAds.some(a => a.launch_id === l.id &&
      ((a.creative_by === paFilter && !a.creative_done) || (a.upload_by === paFilter && !a.upload_done)));
  });

  if (!visible.length){
    box.innerHTML = `<div class="empty-state">${paFilter === 'all'
      ? 'Todavía no hay lanzamientos. Programa uno desde Ritmo.'
      : 'Esta persona no tiene anuncios pendientes.'}</div>`;
    return;
  }

  box.innerHTML = visible.map(l => {
    const ads = launchAds.filter(a => a.launch_id === l.id)
      .filter(a => paFilter === 'all' ||
        (a.creative_by === paFilter && !a.creative_done) || (a.upload_by === paFilter && !a.upload_done));
    const soon = l.launch_date && l.launch_date >= today;

    const adsHtml = ads.map(a => {
      const cDone = !!a.creative_done, uDone = !!a.upload_done;
      return `<div class="pa-ad">
        <div class="pa-ad-hd">
          <span class="pa-ad-c">${escapeHtml(a.concept)}</span>
          <span class="pa-ad-f">${escapeHtml(a.format || '')}</span>
          <button class="pa-del" data-ad-del="${a.id}" title="Borrar anuncio">×</button>
        </div>
        <div class="pa-steps">
          <div class="pa-step">
            <span class="pa-dot" style="background:${escapeHtml(memberColor(a.creative_by))}">${escapeHtml((memberName(a.creative_by)||'?')[0].toUpperCase())}</span>
            <span class="who"><b>Hacer el anuncio</b><span>${escapeHtml(memberName(a.creative_by))}</span></span>
            <button class="pa-chk ${cDone ? 'done' : ''}" data-ad-creative="${a.id}">${cDone ? '✓ Listo' : 'Marcar listo'}</button>
          </div>
          <div class="pa-step">
            <span class="pa-dot" style="background:${escapeHtml(memberColor(a.upload_by))}">${escapeHtml((memberName(a.upload_by)||'?')[0].toUpperCase())}</span>
            <span class="who"><b>Subir a Meta</b><span>${escapeHtml(memberName(a.upload_by))}${a.budget_cop ? ' · ' + fmtCOP(a.budget_cop) : ''}</span></span>
            <button class="pa-chk ${uDone ? 'done' : ''}" data-ad-upload="${a.id}" ${cDone ? '' : 'disabled title="Primero hay que hacer el anuncio"'}>${uDone ? '✓ Subido' : 'Marcar subido'}</button>
          </div>
        </div>
      </div>`;
    }).join('');

    return `<div class="pa-launch ${soon ? 'soon' : ''}">
      <div class="pa-lhd">
        ${l.photo_url ? `<img src="${escapeHtml(l.photo_url)}" alt="" loading="lazy">` : '<img alt="">'}
        <span class="pa-lt">
          <b>${escapeHtml(l.name)}</b>
          <span>${l.launch_date ? 'Lanza ' + rtFmtD(l.launch_date) : 'Sin fecha de lanzamiento'}${l.qty ? ' · ' + l.qty + 'u' : ''}</span>
        </span>
      </div>
      ${adsHtml ? `<div class="pa-ads">${adsHtml}</div>` : ''}
      <button class="pa-add" data-ad-new="${l.id}">+ Anuncio para este lanzamiento</button>
    </div>`;
  }).join('');
}

// ─── Acciones ────────────────────────────────────────────────────────
let lmEditing = null, amEditing = null;

function openLaunchModal(id){
  const l = launches.find(x => x.id === id);
  if (!l) return;
  lmEditing = id;
  document.getElementById('lmTitle').textContent = l.name;
  document.getElementById('lmSub').textContent = l.arrival_date
    ? `Llega el ${rtFmtD(l.arrival_date)}. ¿Qué día se vuelve novedad?`
    : '¿Qué día se vuelve novedad esta referencia?';
  document.getElementById('lmDate').value = l.launch_date || '';
  document.getElementById('launchModal').classList.add('open');
}

async function saveLaunchDate(date){
  if (!lmEditing) return;
  const { error } = await supabase.from('launches')
    .update({ launch_date: date, updated_at: new Date().toISOString() }).eq('id', lmEditing);
  if (error){ alert('No se guardó: ' + error.message); return; }
  const l = launches.find(x => x.id === lmEditing);
  if (l) l.launch_date = date;
  document.getElementById('launchModal').classList.remove('open');
  lmEditing = null;
  renderRitmo(); renderPauta(); renderLaunchSheet();
}

function openAdModal(launchId){
  const l = launches.find(x => x.id === launchId);
  if (!l) return;
  amEditing = launchId;
  document.getElementById('amSub').textContent = `Para ${l.name}${l.launch_date ? ' · lanza ' + rtFmtD(l.launch_date) : ''}`;
  document.getElementById('amConcept').value = '';
  document.getElementById('amBudget').value = '';
  document.getElementById('amFormat').value = 'reel';

  const makers = teamAll.filter(t => ['designer','producer','lead'].includes(t.role));
  const buyers = teamAll.filter(t => ['media_buyer','lead','designer'].includes(t.role));
  const opts = arr => arr.map(t => `<option value="${escapeHtml(t.email)}">${escapeHtml(t.name)}${t.focus ? ' · ' + escapeHtml(t.focus) : ''}</option>`).join('');
  document.getElementById('amCreative').innerHTML = opts(makers);
  document.getElementById('amUpload').innerHTML   = opts(buyers);
  const felipe = buyers.find(b => b.role === 'media_buyer');
  if (felipe) document.getElementById('amUpload').value = felipe.email;
  const nati = makers.find(m => /natasha/i.test(m.name));
  if (nati) document.getElementById('amCreative').value = nati.email;

  document.getElementById('adModal').classList.add('open');
}

async function saveAd(){
  if (!amEditing) return;
  const concept = document.getElementById('amConcept').value.trim();
  if (!concept){ document.getElementById('amConcept').focus(); return; }
  const budget = Number(document.getElementById('amBudget').value) || null;
  const row = {
    launch_id: amEditing,
    concept,
    format: document.getElementById('amFormat').value,
    creative_by: document.getElementById('amCreative').value || null,
    upload_by: document.getElementById('amUpload').value || null,
    budget_cop: budget,
    position: launchAds.filter(a => a.launch_id === amEditing).length,
  };
  const { data, error } = await supabase.from('launch_ads').insert(row).select().single();
  if (error){ alert('No se guardó: ' + error.message); return; }
  launchAds.push(data);
  document.getElementById('adModal').classList.remove('open');
  amEditing = null;
  renderPauta(); renderRitmo(); renderLaunchSheet();
}

async function saveNewLaunch(){
  const name = document.getElementById('nlName').value.trim();
  if (!name){ document.getElementById('nlName').focus(); return; }
  const row = {
    name,
    launch_date: document.getElementById('nlDate').value || null,
    qty: Number(document.getElementById('nlQty').value) || null,
    photo_url: findCatalogPhoto(name, null) || null,
    status: 'planeado',
  };
  const { data, error } = await supabase.from('launches').insert(row).select().single();
  if (error){ alert('No se guardó: ' + error.message); return; }
  launches.push(data);
  document.getElementById('newLaunchModal').classList.remove('open');
  if (data.launch_date) lcCursor = new Date(data.launch_date + 'T00:00:00');
  renderRitmo(); renderPauta();
  openLaunchSheet(data.id);
}

let tmCatKey = null;

function openTaskModal(cat){
  if (!lfOpen) return;
  tmCatKey = cat;
  const label = (LF_CATS.find(c => c.key === cat) || {}).label || 'Tarea';
  document.getElementById('tmCat').textContent = label;
  document.getElementById('tmTitle').value = '';
  document.getElementById('tmDue').value = '';
  const who = document.getElementById('tmWho');
  who.innerHTML = teamAll.filter(t => t.role !== 'viewer')
    .map(t => `<option value="${escapeHtml(t.email)}">${escapeHtml(t.name)}${t.focus ? ' · ' + escapeHtml(t.focus) : ''}</option>`).join('');
  document.getElementById('taskModal').classList.add('open');
}

async function saveTask(){
  const title = document.getElementById('tmTitle').value.trim();
  if (!title){ document.getElementById('tmTitle').focus(); return; }
  const row = {
    launch_id: lfOpen,
    category: tmCatKey || 'contenido',
    title,
    assignee: document.getElementById('tmWho').value || null,
    due_date: document.getElementById('tmDue').value || null,
    position: launchTasks.filter(t => t.launch_id === lfOpen && t.category === tmCatKey).length,
  };
  const { data, error } = await supabase.from('launch_tasks').insert(row).select().single();
  if (error){ alert('No se guardó: ' + error.message); return; }
  launchTasks.push(data);
  document.getElementById('taskModal').classList.remove('open');
  renderLaunchSheet(); renderRitmo();
}

async function toggleTask(id){
  const t = launchTasks.find(x => x.id === id);
  if (!t) return;
  const patch = { done: !t.done, done_at: !t.done ? new Date().toISOString() : null };
  const { error } = await supabase.from('launch_tasks').update(patch).eq('id', id);
  if (error){ alert('No se guardó: ' + error.message); return; }
  Object.assign(t, patch);
  renderLaunchSheet(); renderRitmo();
}

async function deleteTask(id){
  const t = launchTasks.find(x => x.id === id);
  if (!t || !confirm(`¿Borrar "${t.title}"?`)) return;
  const { error } = await supabase.from('launch_tasks').delete().eq('id', id);
  if (error){ alert('No se borró: ' + error.message); return; }
  launchTasks = launchTasks.filter(x => x.id !== id);
  renderLaunchSheet(); renderRitmo();
}

async function toggleAdStep(id, step){
  const a = launchAds.find(x => x.id === id);
  if (!a) return;
  const patch = step === 'creative'
    ? { creative_done: !a.creative_done, creative_done_at: !a.creative_done ? new Date().toISOString() : null }
    : { upload_done:   !a.upload_done,   upload_done_at:   !a.upload_done   ? new Date().toISOString() : null };
  // Si se deshace el creativo, la subida no puede quedar marcada
  if (step === 'creative' && a.creative_done) { patch.upload_done = false; patch.upload_done_at = null; }
  const { error } = await supabase.from('launch_ads').update(patch).eq('id', id);
  if (error){ alert('No se guardó: ' + error.message); return; }
  Object.assign(a, patch);
  renderPauta(); renderRitmo(); renderLaunchSheet();
}

async function deleteAd(id){
  const a = launchAds.find(x => x.id === id);
  if (!a || !confirm(`¿Borrar el anuncio "${a.concept}"?`)) return;
  const { error } = await supabase.from('launch_ads').delete().eq('id', id);
  if (error){ alert('No se borró: ' + error.message); return; }
  launchAds = launchAds.filter(x => x.id !== id);
  renderPauta(); renderRitmo(); renderLaunchSheet();
}

// ─── Eventos ─────────────────────────────────────────────────────────
document.addEventListener('click', e => {
  const item = e.target.closest('[data-launch]');
  if (item){
    const id = item.getAttribute('data-launch');
    const l = launches.find(x => x.id === id);
    // Sin fecha: primero se le pone día; con fecha: se abre su ficha
    if (l && !l.launch_date) openLaunchModal(id); else openLaunchSheet(id);
    return;
  }
  const dayCell = e.target.closest('[data-lc-day]');
  if (dayCell){
    const iso = dayCell.getAttribute('data-lc-day');
    const first = launches.find(l => l.launch_date === iso && l.status !== 'pausado');
    if (first) openLaunchSheet(first.id);
    return;
  }
  if (e.target.id === 'lcPrev'){ lcCursor = new Date(lcCursor.getFullYear(), lcCursor.getMonth() - 1, 1); renderRitmo(); return; }
  if (e.target.id === 'lcNext'){ lcCursor = new Date(lcCursor.getFullYear(), lcCursor.getMonth() + 1, 1); renderRitmo(); return; }
  if (e.target.id === 'lfChangeDate'){ if (lfOpen) openLaunchModal(lfOpen); return; }
  if (e.target.id === 'lcNew'){
    document.getElementById('nlName').value = '';
    document.getElementById('nlQty').value = '';
    document.getElementById('nlDate').value = '';
    document.getElementById('newLaunchModal').classList.add('open');
    return;
  }

  const nt = e.target.closest('[data-newtask]');
  if (nt){
    if (nt.getAttribute('data-newtask') === 'pauta') openAdModal(lfOpen);
    else openTaskModal(nt.getAttribute('data-newtask'));
    return;
  }
  const tk = e.target.closest('[data-task]');
  if (tk){ toggleTask(tk.getAttribute('data-task')); return; }
  const tkd = e.target.closest('[data-task-del]');
  if (tkd){ deleteTask(tkd.getAttribute('data-task-del')); return; }

  const pa = e.target.closest('[data-pa]');
  if (pa){ paFilter = pa.getAttribute('data-pa'); renderPauta(); return; }

  const adNew = e.target.closest('[data-ad-new]');
  if (adNew){ openAdModal(adNew.getAttribute('data-ad-new')); return; }

  const adC = e.target.closest('[data-ad-creative]');
  if (adC){ toggleAdStep(adC.getAttribute('data-ad-creative'), 'creative'); return; }

  const adU = e.target.closest('[data-ad-upload]');
  if (adU){ toggleAdStep(adU.getAttribute('data-ad-upload'), 'upload'); return; }

  const adD = e.target.closest('[data-ad-del]');
  if (adD){ deleteAd(adD.getAttribute('data-ad-del')); return; }

  // Modales
  const close = e.target.closest('[data-close-modal]');
  if (close){
    const m = document.getElementById(close.getAttribute('data-close-modal'));
    if (m) m.classList.remove('open');
    lmEditing = null; amEditing = null;
    if (close.getAttribute('data-close-modal') === 'launchSheet') lfOpen = null;
    return;
  }
  if (e.target.id === 'lmSave'){ saveLaunchDate(document.getElementById('lmDate').value || null); return; }
  if (e.target.id === 'lmClear'){ saveLaunchDate(null); return; }
  if (e.target.id === 'amSave'){ saveAd(); return; }
  if (e.target.id === 'tmSave'){ saveTask(); return; }
  if (e.target.id === 'nlSave'){ saveNewLaunch(); return; }
  // Click en el fondo del modal lo cierra
  if (['launchModal','adModal','taskModal','launchSheet','newLaunchModal'].includes(e.target.id)){
    e.target.classList.remove('open');
    lmEditing = null; amEditing = null;
    if (e.target.id === 'launchSheet') lfOpen = null;
  }
});

// Abre la ficha del lanzamiento (fotos, contenido, pauta, Shopify); la crea si no existe.
export async function openLaunchForProduct(gid){
  const p = (app.catalog || []).find(x => x.gid === gid);
  if (!p) return;
  let l = (launches || []).find(x => x.product_gid === gid);
  if (!l){
    const { data, error } = await supabase.from('launches').insert({
      product_gid: gid, name: shortNameFa(p.title), photo_url: p.image || null,
      launch_date: (p.publishedAt || p.createdAt || '').slice(0, 10) || null, qty: p.total || null, status: 'planeado',
    }).select('*').single();
    if (error){ alert('No se creó el lanzamiento: ' + error.message); return; }
    l = data; launches.push(l);
  }
  openLaunchSheet(l.id);
}

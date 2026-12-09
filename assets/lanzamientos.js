// LUXUR Ops · lanzamientos.js
// Marketing · Lanzamientos (ritmo de novedad y pauta): calendario de lanzamientos, ficha de cada uno
// (fotos, contenido, pauta, Shopify), anuncios con quién los hace y quién los sube, y tareas por
// categoría. Estado propio: launches, launchAds, launchTasks, teamAll, lfOpen.
// La grilla mensual y la lista de pauta se retiraron en dic 2026 (no tenían lugar en el HTML Q4);
// hoy se entra a la ficha desde el brief del Inicio (openLaunchForProduct / openLaunchSheet).
import { app, supabase, escapeHtml, rtFmtD, shortNameFa, fmtCOP, findCatalogPhoto } from './core.js';

// RITMO DE NOVEDAD · PAUTA
// La pauta de LUXUR vive de la novedad: si una semana no tiene nada
// nuevo que anunciar, la pauta se queda sin combustible. Esta vista
// reparte los lanzamientos y reparte el trabajo de los anuncios.
// ═══════════════════════════════════════════════════════════════════
let launches = [], launchAds = [], launchTasks = [], teamAll = [];
let lfOpen = null;


function memberOf(email){
  return teamAll.find(t => t.email === email) || null;
}
function memberName(email){
  if (!email) return 'sin asignar';
  const m = memberOf(email);
  return m ? m.name : email.split('@')[0];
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
}

// ─── Calendario de lanzamientos ──────────────────────────────────────
const LF_CATS = [
  { key: 'fotos',     label: 'Fotos y video' },
  { key: 'contenido', label: 'Contenido orgánico' },
  { key: 'pauta',     label: 'Anuncios de pauta' },
  { key: 'shopify',   label: 'Producto en Shopify' },
];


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
  renderLaunchSheet();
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
  renderLaunchSheet();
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
  renderLaunchSheet();
}

async function toggleTask(id){
  const t = launchTasks.find(x => x.id === id);
  if (!t) return;
  const patch = { done: !t.done, done_at: !t.done ? new Date().toISOString() : null };
  const { error } = await supabase.from('launch_tasks').update(patch).eq('id', id);
  if (error){ alert('No se guardó: ' + error.message); return; }
  Object.assign(t, patch);
  renderLaunchSheet();
}

async function deleteTask(id){
  const t = launchTasks.find(x => x.id === id);
  if (!t || !confirm(`¿Borrar "${t.title}"?`)) return;
  const { error } = await supabase.from('launch_tasks').delete().eq('id', id);
  if (error){ alert('No se borró: ' + error.message); return; }
  launchTasks = launchTasks.filter(x => x.id !== id);
  renderLaunchSheet();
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
  renderLaunchSheet();
}

async function deleteAd(id){
  const a = launchAds.find(x => x.id === id);
  if (!a || !confirm(`¿Borrar el anuncio "${a.concept}"?`)) return;
  const { error } = await supabase.from('launch_ads').delete().eq('id', id);
  if (error){ alert('No se borró: ' + error.message); return; }
  launchAds = launchAds.filter(x => x.id !== id);
  renderLaunchSheet();
}

// ─── Eventos ─────────────────────────────────────────────────────────
document.addEventListener('click', e => {
  if (e.target.id === 'lfChangeDate'){ if (lfOpen) openLaunchModal(lfOpen); return; }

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
  // Click en el fondo del modal lo cierra
  if (['launchModal','adModal','taskModal','launchSheet'].includes(e.target.id)){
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

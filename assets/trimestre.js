// LUXUR Ops · trimestre.js
// Marketing · Trimestre dorado: metas de octubre a diciembre por canal (TD), el plan comercial
// (plan_actions) con responsable y estado, y la hoja de cada acción.
import { supabase, escapeHtml } from './core.js';

// ═══ Marketing · Trimestre dorado ═══
// La estrategia del Q4 (mezcla adquisición / autoridad / venta por mes) y el plan de acción comercial (PAC) por canal.
export const TD = {
  oct: { label: 'Octubre',   mix: [70, 0, 30],  say: 'Octubre es para <b>llegarle a más gente</b>. No es mes de venta fuerte: sostiene costos y construye la lista para noviembre.', next: [['15 oct', 'Acceso anticipado a BF'], ['31 oct', 'Cierre de octubre']] },
  nov: { label: 'Noviembre', mix: [33, 33, 34], say: 'Noviembre va en tres tiempos: <b>adquisición</b> al inicio, <b>confianza</b> a mediados y <b>venta</b> con la escalera y Black Friday al final.', next: [['13 nov', 'Quincena y puente'], ['20 nov', 'Vitrina BF lista'], ['26 nov', 'Preventa'], ['27 nov', 'Black Friday'], ['30 nov', 'Cyber Monday']] },
  dic: { label: 'Diciembre', mix: [0, 20, 80],  say: 'Del 1 al 16 es <b>la ventana fuerte del año</b>: velitas, Santa\'s Workshop, regalos y envío rápido. Del 17 al 31 vuelve la adquisición.', next: [['7 dic', 'Velitas'], ['15 dic', 'Prima'], ['18 dic', 'Último día de pedidos online'], ['24 dic', 'Cierre temprano']] },
};
let pac = null, tdMonth = null, pacPeople = null;
function tdCurrentMonth(){ const m = new Date(Date.now() - 5 * 3600_000).getUTCMonth(); return m === 9 ? 'oct' : m === 10 ? 'nov' : 'dic'; }
export async function loadPac(){
  if (pac) return;
  const [{ data, error }, tm] = await Promise.all([
    supabase.from('plan_actions').select('*').order('channel'),
    supabase.from('team_members').select('name,role').order('name'),
  ]);
  if (error){ console.warn('plan_actions', error.message); pac = []; return; }
  pac = data || [];
  pacPeople = (tm.data || []).filter(m => m.role !== 'viewer').map(m => m.name);
}
export function renderTrimestre(){
  const el = document.getElementById('tdCard');
  if (!el) return;
  tdMonth = tdMonth || tdCurrentMonth();
  const t = TD[tdMonth];
  const [a, u, v] = t.mix;
  const acts = (pac || []).filter(x => x.month === tdMonth);
  const chName = { tienda: 'Tienda', online: 'Online', whatsapp: 'WhatsApp', falabella: 'Falabella' };
  const cards = acts.map(x => `<button class="td-ch" data-pac="${x.id}">
      <span class="h"><span class="nm">${chName[x.channel] || x.channel}</span><span class="goal">${x.goal_m != null ? '$' + String(x.goal_m).replace('.', ',') : '—'}<small>M</small></span></span>
      <span class="obj">${escapeHtml(x.objective || '')}</span>
      <span class="own">dueño <b class="${x.owner ? '' : 'none'}">${x.owner ? '<i></i>' + escapeHtml(x.owner) : 'por asignar'}</b></span></button>`).join('')
    || `<div class="td-ch" style="cursor:default"><span class="nm">Sin plan de acción</span><span class="obj">Octubre no tiene PAC: la estrategia es contenido de adquisición. Las metas por canal viven en el presupuesto.</span></div>`;
  el.hidden = false;
  el.innerHTML = `<div class="td-hero"><div class="td-top"><span class="td-k">Trimestre dorado</span>
      <span class="td-seg">${['oct', 'nov', 'dic'].map(m => `<button class="${m === tdMonth ? 'on' : ''}" data-td="${m}">${TD[m].label.slice(0, 3)}</button>`).join('')}</span></div>
      <p class="td-say">${t.say}</p>
      <div class="td-mix">${a ? `<span class="adq" style="flex:${a}">${a} %</span>` : ''}${u ? `<span class="aut" style="flex:${u}">${u} %</span>` : ''}${v ? `<span class="ven" style="flex:${v}">${v} %</span>` : ''}</div>
      <div class="td-leg"><span><i style="background:var(--black)"></i>Adquisición</span><span><i style="background:var(--paper);outline:1px solid rgba(0,0,0,.15)"></i>Autoridad</span><span><i style="background:var(--rosa-deep)"></i>Venta</span></div></div>
    <div class="td-next">${t.next.map(([d, l]) => `<span><b>${d}</b>${l}</span>`).join('')}</div>
    <div class="td-rail">${cards}</div>
    <div class="td-hint">${acts.length ? 'Toca un canal para ver sus acciones, hitos y asignar dueño' : ''}</div>
    <div class="need-sheet td-sheet" id="tdSheet"><div class="bg" data-td-close></div><div class="pn" id="tdSheetBody"></div></div>`;
  el.querySelectorAll('[data-td]').forEach(b => b.addEventListener('click', () => { tdMonth = b.getAttribute('data-td'); renderTrimestre(); }));
  el.querySelectorAll('[data-pac]').forEach(b => b.addEventListener('click', () => openPacSheet(b.getAttribute('data-pac'))));
  el.querySelector('[data-td-close]').addEventListener('click', () => document.getElementById('tdSheet').classList.remove('on'));
}
function openPacSheet(id){
  const x = (pac || []).find(p => p.id === id); if (!x) return;
  const body = document.getElementById('tdSheetBody');
  const chName = { tienda: 'Tienda', online: 'Online', whatsapp: 'WhatsApp', falabella: 'Falabella' };
  const acts = String(x.actions || '').split('\n').map(l => l.replace(/^\d+\)\s*/, '').trim()).filter(Boolean);
  const hits = String(x.milestones || '').split('\n').map(l => l.trim()).filter(Boolean);
  const people = pacPeople || [];
  body.innerHTML = `<div class="gr"></div><h3>${chName[x.channel] || x.channel}, ${TD[x.month]?.label.toLowerCase() || x.month}</h3>
    <div class="sub">Meta ${x.goal_m != null ? '$' + String(x.goal_m).replace('.', ',') + ' M' : ''}. ${escapeHtml(x.objective || '')}</div>
    <div class="td-own"><span>Dueño</span><select id="pacOwner"><option value="">por asignar</option>${people.map(n => `<option ${x.owner === n ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}</select></div>
    <div class="need-sec">Acciones</div><div class="td-list">${acts.map((l, i) => `<div class="a"><i>${i + 1}</i><span>${escapeHtml(l)}</span></div>`).join('')}</div>
    <div class="need-sec">Hitos</div><div class="td-next" style="flex-wrap:wrap;margin-bottom:14px">${hits.map(h => { const [d, ...r] = h.split(':'); return `<span><b>${escapeHtml(d)}</b>${escapeHtml(r.join(':').trim())}</span>`; }).join('')}</div>
    <div class="need-sec">Se mide con</div><div class="td-kpi">${escapeHtml(x.kpi || '')}</div>
    <div class="need-foot" style="margin-top:12px">Cargo sugerido en el plan: ${escapeHtml(x.owner_role || '')}.</div>`;
  document.getElementById('tdSheet').classList.add('on');
  body.querySelector('#pacOwner').addEventListener('change', async e => {
    const owner = e.target.value || null;
    const { error } = await supabase.from('plan_actions').update({ owner }).eq('id', id);
    if (error){ console.warn('owner', error.message); return; }
    x.owner = owner; renderTrimestre();
  });
}

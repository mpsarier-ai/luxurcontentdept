// LUXUR Ops · envios.js
// Sección Envíos del hub. refresh-logistics fusiona Shopify + Envíoclick en `shipments`;
// aquí solo se clasifica: qué necesita a alguien hoy, qué va bien, qué falta despachar.
// Estado propio: shipments, envTab. Lo que el Inicio necesita sale por getShipments() y
// shipmentIssue(); cuando algo cambia se avisa con onShipmentsChanged(fn).
import { supabase, escapeHtml, rtFmtD, shortNameFa } from './core.js';

let shipments = []; // un renglón por pedido con envío
let envTab = 'atencion';
const listeners = [];
export function onShipmentsChanged(fn){ listeners.push(fn); }
export function getShipments(){ return shipments || []; }
function changed(){ listeners.forEach(fn => { try { fn(); } catch(e){ console.warn('envios listener', e); } }); }

const ENV_STEP = { '-2': 'Cancelado', '-1': 'Novedad', 0: 'Sin despachar', 1: 'Preparando', 2: 'En camino', 3: 'En reparto', 4: 'Entregado', 5: 'Devuelto' };
export async function loadShipments(){
  const { data, error } = await supabase.from('shipments').select('*').order('last_event_at', { ascending: false });
  if (error){ console.warn('shipments:', error.message); return; }
  shipments = data || [];
  renderShipments();
  changed();
}
function daysSince(iso){ return iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)) : null; }
// Clasificación: tone (bad/warn/ok/'') + motivo en palabras + días que importan
export function shipmentIssue(sh){
  const now = Date.now();
  const sinceOrder = daysSince(sh.order_created_at), sinceShip = daysSince(sh.fulfilled_at), sinceEvent = daysSince(sh.last_event_at);
  const open = sh.step >= 0 && sh.step < 4;
  if (sh.resolved_at && sh.incidence) return { tone: 'warn', why: `Novedad en gestión${sh.resolved_note ? ': ' + sh.resolved_note : ''}`, days: sinceEvent, dl: 'días' };
  if (sh.step === -1 || sh.incidence) return { tone: 'bad', why: `Novedad: ${sh.incidence_type || sh.status_label || 'transportadora reporta problema'}`, days: sinceEvent, dl: 'días' };
  if (sh.step === 5) return { tone: 'bad', why: 'Devuelto a origen', days: sinceEvent, dl: 'días' };
  if (sh.step === 0 && sinceOrder >= 2) return { tone: sinceOrder >= 4 ? 'bad' : 'warn', why: `Pagado hace ${sinceOrder} días y sin despachar`, days: sinceOrder, dl: 'sin despachar' };
  if (sh.step === 0) return { tone: '', why: 'Pagado, pendiente de despacho', days: sinceOrder, dl: 'días' };
  const tracked = sh.source === 'envioclick_live' || sh.source === 'envioclick_webhook';
  if (open && tracked && sh.eta && new Date(sh.eta).getTime() < now - 86400000) return { tone: 'bad', why: `Pasó la fecha estimada (${rtFmtD(sh.eta.slice(0,10))}) y no ha llegado`, days: sinceShip, dl: 'en camino' };
  if (open && tracked && sinceEvent >= 3) return { tone: 'bad', why: `Sin movimiento hace ${sinceEvent} días`, days: sinceShip, dl: 'en camino' };
  if (open && tracked && sinceShip >= 6) return { tone: 'warn', why: `${sinceShip} días en camino: más de lo normal`, days: sinceShip, dl: 'en camino' };
  if (open && sh.is_local && sinceShip >= 1 && sinceShip <= 3) return { tone: 'warn', why: `Mensajero local: salió hace ${sinceShip} día${sinceShip === 1 ? '' : 's'} y no está marcado entregado`, days: sinceShip, dl: 'en camino' };
  if (open && !tracked && sh.tracking_number) return { tone: '', why: `Guía ${sh.tracking_number}: esperando datos de la transportadora`, days: sinceShip, dl: 'en camino', unverified: true };
  if (open && !tracked && sinceShip > 3) return { tone: '', why: sh.is_local ? 'Mensajero local: sin confirmación de entrega' : 'Sin guía: no hay rastreo', days: sinceShip, dl: 'sin confirmar', unverified: true };
  if (sh.step === 4) return { tone: 'ok', why: `Entregado${sh.delivered_at ? ' el ' + rtFmtD(sh.delivered_at.slice(0,10)) : ''}`, days: sinceShip, dl: 'días de viaje' };
  return { tone: '', why: sh.status_label || ENV_STEP[sh.step], days: sinceShip, dl: 'en camino' };
}
export function renderShipments(){
  const el = document.getElementById('envList'), hero = document.getElementById('envHero'), hint = document.getElementById('envHint');
  if (!el) return;
  const rows = (shipments || []).map(sh => ({ sh, i: shipmentIssue(sh) }));
  const open = rows.filter(r => r.sh.step >= 0 && r.sh.step < 4);
  const attention = rows.filter(r => r.i.tone === 'bad' || r.i.tone === 'warn');
  const urgent = attention.filter(r => r.i.tone === 'bad').length;
  const delivered7 = rows.filter(r => r.sh.step === 4);
  const avgDays = delivered7.filter(r => r.sh.fulfilled_at && r.sh.delivered_at).map(r => (new Date(r.sh.delivered_at) - new Date(r.sh.fulfilled_at)) / 86400000);
  const avg = avgDays.length ? (avgDays.reduce((a,b) => a+b, 0) / avgDays.length) : null;
  const sinDesp = open.filter(r => r.sh.step === 0), sinDespOld = sinDesp.filter(r => daysSince(r.sh.order_created_at) >= 2).length;
  const camino = open.filter(r => r.sh.step >= 1 && !r.i.unverified).length, sinConf = open.filter(r => r.i.unverified).length;
  if (hero){
    let s = attention.length ? `<b>${attention.length}</b> ${attention.length === 1 ? 'envío necesita' : 'envíos necesitan'} a alguien hoy${urgent ? `, <em>${urgent} ${urgent === 1 ? 'urgente' : 'urgentes'}</em>` : ''}.` : `<b>Ningún envío</b> necesita atención hoy.`;
    s += ` Van <b>${camino}</b> en camino${sinConf ? ` y <b>${sinConf}</b> sin confirmar` : ''}.`;
    if (sinDesp.length) s += ` <b>${sinDesp.length}</b> ${sinDesp.length === 1 ? 'pagado' : 'pagados'} sin despachar${sinDespOld ? `, ${sinDespOld} desde hace más de dos días` : ''}.`;
    if (delivered7.length) s += ` Los <b>${delivered7.length}</b> entregados tardaron ${avg == null ? 'lo normal' : avg < 0.75 ? '<b>menos de un día</b>' : `<b>${avg.toFixed(1).replace('.', ',')} días</b>`}.`;
    const upd = shipments.length ? rtFmtD(new Date(Math.max(...shipments.map(x => new Date(x.updated_at)))).toISOString().slice(0,10)) : '';
    hero.innerHTML = `<div class="k">Envíos${upd ? `, actualizado ${upd}` : ''}</div><p class="say">${s}</p>`;
  }
  if (envTab === 'atencion' && !attention.length && !window.__envTabTouched){ envTab = sinDesp.length ? 'despachar' : 'camino'; }
  document.querySelectorAll('.sub-tabs[data-tabs="env"] [data-tab]').forEach(x => x.classList.toggle('on', x.getAttribute('data-tab') === envTab));
  let list;
  if (envTab === 'camino') list = open.filter(r => r.sh.step >= 1 && r.i.tone !== 'bad' && !r.i.unverified);
  else if (envTab === 'confirmar') list = open.filter(r => r.i.unverified);
  else if (envTab === 'despachar') list = sinDesp;
  else if (envTab === 'entregados') list = delivered7;
  else list = attention;
  list.sort((a, b) => (a.i.tone === 'bad' ? 0 : a.i.tone === 'warn' ? 1 : 2) - (b.i.tone === 'bad' ? 0 : b.i.tone === 'warn' ? 1 : 2) || (b.i.days || 0) - (a.i.days || 0));
  if (hint) hint.textContent = list.length ? 'Toca un envío para ver el recorrido y gestionarlo' : '';
  if (!list.length){ el.innerHTML = `<div class="fa-empty" style="flex:1 0 100%">${envTab === 'atencion' ? 'Ningún envío necesita atención' : 'Nada aquí por ahora'}</div>`; return; }
  el.innerHTML = list.slice(0, 40).map(({ sh, i }) => {
    const item = (sh.items || [])[0];
    return `<button class="shp ${i.tone}" data-env-open="${escapeHtml(sh.order_name)}">
      <span class="im">${item?.image ? `<img src="${escapeHtml(item.image)}" alt="" loading="lazy">` : ''}${i.days === 0 ? '<span class="dy" style="font-size:16px;font-weight:600">hoy</span>' : `<span class="dy">${i.days ?? '—'}<small>${escapeHtml(i.dl)}</small></span>`}</span>
      <span class="bd"><span class="nm">${escapeHtml(sh.customer_name || 'Sin nombre')}</span>
        <span class="od">${escapeHtml(sh.order_name)}${sh.city ? ', ' + escapeHtml(sh.city) : ''}</span>
        <span class="wy">${escapeHtml(i.why)}</span></span>
    </button>`;
  }).join('');
  el.querySelectorAll('[data-env-open]').forEach(b => b.addEventListener('click', () => openShipmentSheet(b.getAttribute('data-env-open'))));
}
function openShipmentSheet(orderName){
  const sh = (shipments || []).find(x => x.order_name === orderName); if (!sh) return;
  const i = shipmentIssue(sh);
  const sheet = document.getElementById('envSheet'), body = document.getElementById('envSheetBody');
  const evs = [...(sh.events || [])].reverse().slice(0, 10);
  const num = n => (n || '').replace('#', '');
  const item = (sh.items || [])[0];
  body.innerHTML = `<div class="gr"></div>
    <div style="display:flex;gap:14px;align-items:flex-start;margin-bottom:14px">
      ${item?.image ? `<img src="${escapeHtml(item.image)}" alt="" style="width:84px;height:112px;border-radius:16px;object-fit:cover;flex:none">` : ''}
      <div style="min-width:0"><div class="eyebrow" style="margin:0 0 4px">${escapeHtml(sh.order_name)}${sh.city ? ', ' + escapeHtml(sh.city) : ''}</div>
        <h3>${escapeHtml(sh.customer_name || 'Sin nombre')}</h3>
        <div class="sub">${(sh.items || []).map(x => escapeHtml(shortNameFa(x.title)) + (x.size ? ' ' + escapeHtml(x.size) : '')).join(', ')}${sh.carrier ? ', ' + escapeHtml(sh.carrier) : sh.is_local ? ', mensajero local' : ''}</div>
        <div style="font-size:13px;font-weight:500;color:${i.tone === 'bad' ? '#8f2f2a' : i.tone === 'warn' ? '#7a5e00' : i.tone === 'ok' ? '#1e7b34' : 'var(--black)'}">${escapeHtml(i.why)}</div></div>
    </div>
    <div class="eyebrow">Recorrido</div>
    ${evs.length ? evs.map(e => `<div class="env-ev ${e.incidence ? 'inc' : ''}"><span class="d">${rtFmtD(String(e.at).slice(0,10))} ${String(e.at).slice(11,16)}</span><span>${escapeHtml(e.label || '')}${e.city ? ', ' + escapeHtml(e.city) : ''}</span></div>`).join('') : '<div class="env-ev"><span class="d">—</span><span>Sin eventos de transportadora todavía</span></div>'}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px">
      <a class="av-btn" style="flex:1 1 auto;padding:12px" href="https://admin.shopify.com/store/luxurunited/orders?query=${encodeURIComponent(sh.order_name)}" target="_blank" rel="noopener">Pedido en Shopify</a>
      ${sh.tracking_number ? `<a class="av-btn" style="flex:1 1 auto;padding:12px" href="https://luxurunited.com/pages/rastrea-tu-pedido?order=${encodeURIComponent(num(sh.order_name))}" target="_blank" rel="noopener">Guía ${escapeHtml(sh.tracking_number)}</a>` : ''}
      ${(i.tone === 'bad' || i.tone === 'warn') && !sh.resolved_at ? `<button class="av-btn primary" style="flex:1 1 100%;padding:13px" data-env-resolve="${escapeHtml(sh.order_name)}">Ya lo estoy gestionando</button>` : ''}
    </div>`;
  body.querySelectorAll('[data-env-resolve]').forEach(b => b.addEventListener('click', () => { sheet.classList.remove('on'); resolveShipment(b.getAttribute('data-env-resolve')); }));
  sheet.classList.add('on');
}
document.addEventListener('click', e => { if (e.target.closest('[data-env-close]')) document.getElementById('envSheet')?.classList.remove('on'); });
async function resolveShipment(orderName){
  const note = prompt('¿Qué se hizo? (ej: llamé a la clienta, reprogramé con Coordinadora)');
  if (note === null) return;
  const { error } = await supabase.from('shipments').update({ resolved_at: new Date().toISOString(), resolved_note: note || null }).eq('order_name', orderName);
  if (error){ alert('No se guardó: ' + error.message); return; }
  const sh = shipments.find(x => x.order_name === orderName); if (sh){ sh.resolved_at = new Date().toISOString(); sh.resolved_note = note || null; }
  renderShipments(); changed();
}
document.addEventListener('click', e => {
  const t = e.target.closest('.sub-tabs[data-tabs="env"] [data-tab]');
  if (!t) return;
  envTab = t.getAttribute('data-tab'); window.__envTabTouched = true;
  renderShipments();
});


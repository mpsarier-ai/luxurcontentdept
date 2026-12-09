// LUXUR Ops · caja.js — sección Tienda (#tienda): pendientes del equipo, saldos y cambios de
// clientas, caja de efectivo y transferencias. Viene de la app de Isa (dic 2026).
// Caja y transferencias son solo para quien tiene el permiso 'caja' (team_members.perms); la RLS
// de caja_moves y pagos lo exige igual. Pendientes y saldos: todo el equipo.
// La caja suma el efectivo de los pedidos desde inv_settings.caja_inicio (shop_orders.efectivo, que
// copia inv-shopify cada 15 min) más entradas y menos salidas manuales (caja_moves).
// Nada se borra: pendientes y saldos "borrados" quedan con estado 'borrado'.
import { app, supabase, escapeHtml, hasPerm, team, canonicalEmail } from './core.js';

const PEN_EST = { pendiente: 'Pendiente', proceso: 'En proceso', cumplido: 'Cumplido', no: 'No se pudo' };
const SAL_TIPO = { favor: 'A favor de la clienta', cobrar: 'Por cobrar', cambio: 'Cambio pendiente' };
const c = { pend: [], saldos: [], caja: [], pagos: {}, ordersCaja: [], ordersDia: [], cuentas: [], inicio: null,
  penF: 'abiertos', salF: 'pend', dia: null, verTodos: false, loaded: false };

// Exacto, no aproximado: la caja tiene que cuadrar al peso. COP sin decimales: $219,000
const money = n => (n < 0 ? '−' : '') + '$' + Math.abs(Math.round(n || 0)).toLocaleString('en-US');
const me = () => canonicalEmail(app.user?.email || '') || null;
const miNombre = () => team.me?.name || (app.user?.email || '').split('@')[0];
const hoyBog = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const fechaBog = iso => { try { return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }); } catch (_) { return ''; } };
const fmtWhen = iso => { try { return new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch (_) { return ''; } };
const fmtDia = d => d ? d.split('-').reverse().slice(0, 2).join('/') : '';
const puedeCaja = () => hasPerm('caja');

export async function loadCaja(){
  const caja = puedeCaja();
  const [pe, sa, cfg] = await Promise.all([
    supabase.from('tienda_pendientes').select('*').neq('estado', 'borrado').order('created_at', { ascending: false }).limit(200),
    supabase.from('saldos').select('*').neq('estado', 'borrado').order('created_at', { ascending: false }).limit(300),
    supabase.from('inv_settings').select('key,value'),
  ]);
  c.pend = pe.data || []; c.saldos = sa.data || [];
  const s = Object.fromEntries((cfg.data || []).map(r => [r.key, r.value]));
  c.cuentas = Array.isArray(s.cuentas) ? s.cuentas : []; c.inicio = s.caja_inicio || null;
  if (caja){
    const [cm, pg, oc] = await Promise.all([
      supabase.from('caja_moves').select('*').order('created_at', { ascending: false }).limit(500),
      supabase.from('pagos').select('*').gte('fecha', new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10)),
      c.inicio ? supabase.from('shop_orders').select('numero,cliente,fecha,efectivo,pos_otra,cancelado').gte('fecha', c.inicio).neq('efectivo', 0).limit(2000) : Promise.resolve({ data: [] }),
    ]);
    c.caja = cm.data || []; c.pagos = Object.fromEntries((pg.data || []).map(p => [p.numero, p])); c.ordersCaja = (oc.data || []).filter(o => !o.pos_otra);
    await cargarDia(c.dia || hoyBog());
  }
  document.querySelectorAll('[data-tabs="cj"] [data-perm]').forEach(b => { b.hidden = !hasPerm(b.getAttribute('data-perm')); });
  c.loaded = true;
  renderTodo();
}
async function cargarDia(dia){
  c.dia = dia;
  const desde = new Date(dia + 'T00:00:00-05:00').toISOString(), hasta = new Date(new Date(dia + 'T00:00:00-05:00').getTime() + 864e5).toISOString();
  const { data } = await supabase.from('shop_orders').select('numero,cliente,fecha,total,pasarela,cancelado,pos_otra,origen').gte('fecha', desde).lt('fecha', hasta).order('fecha', { ascending: false });
  c.ordersDia = (data || []).filter(o => !o.cancelado && !o.pos_otra);
}
function renderTodo(){ renderHero(); renderPend(); renderSaldos(); if (puedeCaja()){ renderCaja(); renderPagos(); } }

function cajaCuenta(){
  const ent = c.ordersCaja.map(o => ({ fecha: o.fecha, monto: +o.efectivo, txt: `Pedido #${o.numero}${o.cliente ? ' · ' + o.cliente : ''}`, auto: true }));
  const man = c.caja.map(m => ({ fecha: m.created_at, monto: m.tipo === 'salida' ? -Math.abs(m.monto) : Math.abs(m.monto), txt: m.concepto, quien: m.quien || m.created_by }));
  const sumP = ent.reduce((a, x) => a + x.monto, 0), sumE = man.filter(x => x.monto > 0).reduce((a, x) => a + x.monto, 0), sumS = man.filter(x => x.monto < 0).reduce((a, x) => a - x.monto, 0);
  return { todo: ent.concat(man).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))), sumP, sumE, sumS, saldo: sumP + sumE - sumS };
}
const esTransf = o => /transfer|bancolombia|nequi|davi/i.test(o.pasarela || '') || c.pagos[o.numero]?.metodo === 'transferencia';

function renderHero(){
  const el = document.getElementById('cjHero'); if (!el) return;
  const ab = c.pend.filter(p => p.estado !== 'cumplido').length, sp = c.saldos.filter(s => s.estado !== 'resuelto');
  let s = ab ? `Hay <b>${ab}</b> ${ab === 1 ? 'pendiente abierto' : 'pendientes abiertos'}` : 'No hay pendientes abiertos';
  s += sp.length ? ` y <b>${sp.length}</b> ${sp.length === 1 ? 'saldo o cambio' : 'saldos y cambios'} por resolver.` : '.';
  if (puedeCaja()){
    const k = cajaCuenta();
    const sinMarcar = c.ordersDia.filter(o => esTransf(o) && !c.pagos[o.numero]).length;
    s += ` En caja: <em>${money(k.saldo)}</em>.` + (c.dia === hoyBog() && sinMarcar ? ` ${sinMarcar === 1 ? 'Una transferencia' : sinMarcar + ' transferencias'} de hoy sin cuenta.` : '');
  }
  el.innerHTML = `<div class="k">Tienda Medellín</div><p class="say">${s}</p>`;
  const tp = document.querySelector('[data-tabs="cj"] [data-tab="pendientes"]'); if (tp) tp.textContent = 'Pendientes' + (ab ? ` (${ab})` : '');
  const ts = document.querySelector('[data-tabs="cj"] [data-tab="saldos"]'); if (ts) ts.textContent = 'Saldos' + (sp.length ? ` (${sp.length})` : '');
}

// ─── Pendientes ───────────────────────────────────────────────────────────
function renderPend(){
  const el = document.getElementById('cjPend'); if (!el) return;
  if (el.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  const lista = c.pend.filter(p => c.penF === 'todos' || (c.penF === 'cumplidos' ? p.estado === 'cumplido' : p.estado !== 'cumplido'))
    .sort((a, b) => (a.estado === 'cumplido') - (b.estado === 'cumplido') || String(b.created_at).localeCompare(String(a.created_at)));
  el.innerHTML = `<form class="cj-form" id="cjPenForm" autocomplete="off"><div class="sh-lbl">Nuevo pendiente</div>
      <input class="sh-inp" name="titulo" placeholder="¿Qué hay que hacer? (ej. subir 5 Velvet Café S a tienda)" maxlength="200" required>
      <textarea class="sh-inp" name="detalle" rows="2" placeholder="Detalle (opcional)" maxlength="1000"></textarea>
      <div class="iv-row"><input class="sh-inp" name="para" placeholder="Para quién" maxlength="60"><input class="sh-inp" name="limite" type="date" aria-label="Fecha límite"></div>
      <div class="sh-acts"><button class="sh-btn primary">Agregar</button></div></form>
    <div class="iv-seg sm">${[['abiertos', 'Abiertos'], ['cumplidos', 'Cumplidos'], ['todos', 'Todos']].map(([k, t]) => `<button data-penf="${k}" class="${c.penF === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div class="ivl">${lista.length ? lista.map(p => `<div class="ivm cj-pen ${p.estado}" data-pen="${escapeHtml(p.id)}">
      <div class="hd"><span class="tp est-${escapeHtml(p.estado)}">${PEN_EST[p.estado] || p.estado}</span><span class="w">${p.para ? 'Para ' + escapeHtml(p.para) + ' · ' : ''}${p.limite ? 'hasta ' + fmtDia(p.limite) + ' · ' : ''}${fmtWhen(p.created_at)}</span></div>
      <div class="ref">${escapeHtml(p.titulo)}</div>${p.detalle ? `<div class="nt">${escapeHtml(p.detalle)}</div>` : ''}
      ${(p.historial || []).map(r => `<div class="cj-resp"><b>${escapeHtml(r.quien || 'Sin nombre')} · ${PEN_EST[r.estado] || r.estado} · ${fmtWhen(r.fecha)}</b><div>${escapeHtml(r.texto || '')}</div></div>`).join('')}
      <details class="cj-dt"><summary>Responder</summary><form data-pen-resp autocomplete="off">
        <textarea class="sh-inp" rows="2" name="texto" placeholder="¿Cómo se hizo?" maxlength="1000" required></textarea>
        <div class="iv-row"><select class="sh-inp" name="estado">${['cumplido', 'proceso', 'no', 'pendiente'].map(k => `<option value="${k}">${PEN_EST[k]}</option>`).join('')}</select><button class="sh-btn primary">Responder</button></div>
      </form></details>
      <button class="lnk" data-pen-del>Borrar</button></div>`).join('') : `<div class="fa-empty">${c.penF === 'cumplidos' ? 'Todavía no hay pendientes cumplidos' : 'No hay pendientes abiertos'}</div>`}</div>`;
}

// ─── Saldos y cambios ─────────────────────────────────────────────────────
function renderSaldos(){
  const el = document.getElementById('cjSaldos'); if (!el) return;
  if (el.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  const pend = c.saldos.filter(x => x.estado !== 'resuelto');
  const tot = k => pend.filter(x => x.tipo === k).reduce((a, x) => a + (+x.valor || 0), 0);
  const lista = c.saldos.filter(x => c.salF === 'todos' || (c.salF === 'res' ? x.estado === 'resuelto' : x.estado !== 'resuelto'));
  el.innerHTML = `<div class="cj-chips"><span>A favor de clientas <b>${money(tot('favor'))}</b></span><span>Por cobrar <b>${money(tot('cobrar'))}</b></span><span>Cambios <b>${pend.filter(x => x.tipo === 'cambio').length}</b></span></div>
    <form class="cj-form" id="cjSalForm" autocomplete="off"><div class="sh-lbl">Nuevo saldo o cambio</div>
      <select class="sh-inp" name="tipo">${Object.entries(SAL_TIPO).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      <div class="iv-row"><input class="sh-inp" name="pedido" placeholder="# pedido" inputmode="numeric" maxlength="12"><input class="sh-inp" name="nombre" placeholder="Nombre de la clienta" maxlength="80" required></div>
      <input class="sh-inp" name="valor" placeholder="Valor" inputmode="numeric" maxlength="14">
      <textarea class="sh-inp" name="detalle" rows="2" placeholder="Detalle (ej. devolvió Velvet Café M, se lleva L cuando llegue)" maxlength="600"></textarea>
      <div class="sh-acts"><button class="sh-btn primary">Agregar</button></div></form>
    <div class="iv-seg sm">${[['pend', 'Pendientes'], ['res', 'Resueltos'], ['todos', 'Todos']].map(([k, t]) => `<button data-salf="${k}" class="${c.salF === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div class="ivl">${lista.length ? lista.map(x => `<div class="ivm ${x.estado === 'resuelto' ? 'anul' : ''}" data-sal="${escapeHtml(x.id)}">
      <div class="hd"><span class="tp">${SAL_TIPO[x.tipo] || x.tipo}</span><span class="w">${x.valor ? money(x.valor) : ''}</span></div>
      <div class="ref">${x.pedido ? '#' + escapeHtml(x.pedido) + ' · ' : ''}${escapeHtml(x.nombre)}</div>
      <div class="nt">${[x.detalle ? escapeHtml(x.detalle) : '', 'Registrado ' + fmtWhen(x.created_at), x.estado === 'resuelto' && x.resuelto_at ? 'Resuelto ' + fmtWhen(x.resuelto_at) : ''].filter(Boolean).join(' · ')}</div>
      <div class="sh-acts"><button class="sh-btn ${x.estado === 'resuelto' ? '' : 'primary'}" data-sal-ok>${x.estado === 'resuelto' ? 'Volver a pendiente' : 'Marcar resuelto'}</button><button class="lnk" data-sal-del>Borrar</button></div></div>`).join('')
      : `<div class="fa-empty">${c.salF === 'res' ? 'Todavía no hay resueltos' : 'No hay saldos ni cambios pendientes'}</div>`}</div>`;
}

// ─── Caja de efectivo ─────────────────────────────────────────────────────
function renderCaja(){
  const el = document.getElementById('cjCaja'); if (!el) return;
  if (el.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  const k = cajaCuenta();
  el.innerHTML = `<div class="cj-saldo"><span>Caja de efectivo</span><b>${money(k.saldo)}</b><small>${c.inicio ? 'Suma desde ' + fmtWhen(c.inicio) + ' · efectivo de los pedidos' : 'Falta la fecha de inicio de la caja'}</small></div>
    <div class="cj-chips"><span>Ventas en efectivo <b>${money(k.sumP)}</b></span><span>Otras entradas <b>${money(k.sumE)}</b></span><span>Salidas <b>${money(k.sumS)}</b></span></div>
    <form class="cj-form" id="cjCajaForm" autocomplete="off"><div class="iv-seg sm" id="cjTipo"><button type="button" data-ct="salida" class="on">Salida</button><button type="button" data-ct="entrada">Entrada</button></div>
      <div class="iv-row"><input class="sh-inp" name="monto" inputmode="numeric" placeholder="Monto" required><input class="sh-inp" name="concepto" placeholder="Concepto (mensajero, almuerzo, consignación)" maxlength="120" required></div>
      <div class="sh-acts"><button class="sh-btn primary">Guardar</button></div></form>
    <details class="iv-det"><summary>Ver movimientos de caja (${k.todo.length})</summary><div class="ivl">${k.todo.slice(0, 200).map(x => `<div class="cj-mv"><span>${escapeHtml(x.txt)}<small>${fmtWhen(x.fecha)}${x.quien ? ' · ' + escapeHtml(x.quien) : ''}</small></span><b class="${x.monto < 0 ? 'menos' : 'mas'}">${x.monto < 0 ? '−' : '+'}${money(Math.abs(x.monto))}</b></div>`).join('')}</div></details>`;
}

// ─── Transferencias ───────────────────────────────────────────────────────
function renderPagos(){
  const el = document.getElementById('cjPagos'); if (!el) return;
  if (el.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return;
  const del = c.ordersDia.filter(o => c.verTodos || esTransf(o) || c.pagos[o.numero]);
  const sumas = Object.fromEntries(c.cuentas.map(k => [k, 0]));
  for (const o of c.ordersDia){ const g = c.pagos[o.numero]; if (g?.metodo === 'transferencia' && g.cuenta in sumas) sumas[g.cuenta] += +o.total || 0; }
  const sin = c.ordersDia.filter(o => esTransf(o) && !c.pagos[o.numero]).length;
  el.innerHTML = `<div class="iv-subhead"><label>Día <input type="date" id="cjDia" value="${c.dia}" max="${hoyBog()}"></label><button class="pill ${c.verTodos ? 'on' : ''}" id="cjTodos">${c.verTodos ? 'Solo transferencias' : 'Todos los pedidos'}</button></div>
    <div class="cj-chips">${c.cuentas.map(k => `<span>${escapeHtml(k)} <b>${money(sumas[k])}</b></span>`).join('')}${sin ? `<span class="bad">Sin cuenta <b>${sin}</b></span>` : ''}</div>
    <div class="ivl">${del.length ? del.map(o => { const g = c.pagos[o.numero]; return `<div class="cj-pg" data-pg="${escapeHtml(o.numero)}">
      <span class="bd"><b>#${escapeHtml(o.numero)} · ${money(o.total)}</b><small>${escapeHtml(o.cliente || 'Sin nombre')} · ${escapeHtml(o.pasarela || o.origen || '')}</small></span>
      <span class="acts"><button class="pill ${g?.metodo === 'efectivo' ? 'on' : ''}" data-pgm="efectivo">Efectivo</button>
      <select class="sh-inp" data-pgc aria-label="Cuenta"><option value="">Transferencia a…</option>${c.cuentas.map(k => `<option ${g?.cuenta === k ? 'selected' : ''}>${escapeHtml(k)}</option>`).join('')}</select></span></div>`; }).join('')
      : `<div class="fa-empty">${c.ordersDia.length ? 'No hay pedidos por transferencia este día' : 'No hay pedidos este día'}</div>`}</div>`;
}
async function guardarPago(numero, d){
  const o = c.ordersDia.find(x => x.numero === numero);
  if (!d){ await supabase.from('pagos').delete().eq('numero', numero); delete c.pagos[numero]; }
  else {
    const row = { numero, fecha: fechaBog(o?.fecha) || c.dia, total: o?.total ?? null, updated_at: new Date().toISOString(), updated_by: me(), ...d };
    const { error } = await supabase.from('pagos').upsert(row);
    if (error){ alertar('No se guardó: ' + error.message); return; }
    c.pagos[numero] = row;
  }
  renderPagos(); renderHero();
}
function alertar(m){ const t = document.getElementById('ivToast'); if (t){ t.textContent = m; t.classList.add('on'); setTimeout(() => t.classList.remove('on'), 3200); } else console.warn(m); }
const num = v => parseInt(String(v || '').replace(/\D/g, ''), 10) || 0;

// ─── eventos ──────────────────────────────────────────────────────────────
document.addEventListener('submit', async e => {
  const f = e.target;
  if (f.id === 'cjPenForm'){
    e.preventDefault(); const d = Object.fromEntries(new FormData(f));
    const { error } = await supabase.from('tienda_pendientes').insert({ titulo: d.titulo.trim(), detalle: d.detalle.trim() || null, para: d.para.trim() || null, limite: d.limite || null, created_by: me() });
    if (error) return alertar('No se guardó: ' + error.message);
    f.reset(); document.activeElement?.blur(); return loadCaja();
  }
  if (f.matches('[data-pen-resp]')){
    e.preventDefault(); const id = f.closest('[data-pen]').getAttribute('data-pen'), p = c.pend.find(x => x.id === id), d = Object.fromEntries(new FormData(f));
    const now = new Date().toISOString();
    const { error } = await supabase.from('tienda_pendientes').update({ estado: d.estado, historial: (p.historial || []).concat([{ quien: miNombre(), estado: d.estado, texto: d.texto.trim(), fecha: now }]), updated_at: now }).eq('id', id);
    if (error) return alertar('No se guardó: ' + error.message);
    document.activeElement?.blur(); return loadCaja();
  }
  if (f.id === 'cjSalForm'){
    e.preventDefault(); const d = Object.fromEntries(new FormData(f));
    const { error } = await supabase.from('saldos').insert({ tipo: d.tipo, pedido: String(d.pedido).replace(/\D/g, '') || null, nombre: d.nombre.trim(), valor: num(d.valor), detalle: d.detalle.trim() || null, created_by: me() });
    if (error) return alertar('No se guardó: ' + error.message);
    f.reset(); document.activeElement?.blur(); return loadCaja();
  }
  if (f.id === 'cjCajaForm'){
    e.preventDefault(); const d = Object.fromEntries(new FormData(f)), tipo = f.querySelector('[data-ct].on')?.getAttribute('data-ct') || 'salida';
    if (!num(d.monto)) return alertar('Escribe el monto');
    const { error } = await supabase.from('caja_moves').insert({ tipo, monto: num(d.monto), concepto: d.concepto.trim(), quien: miNombre(), created_by: me() });
    if (error) return alertar('No se guardó: ' + error.message);
    f.reset(); document.activeElement?.blur(); return loadCaja();
  }
});
document.addEventListener('click', async e => {
  const t = e.target;
  const pf = t.closest('[data-penf]'); if (pf){ c.penF = pf.getAttribute('data-penf'); return renderPend(); }
  const sf = t.closest('[data-salf]'); if (sf){ c.salF = sf.getAttribute('data-salf'); return renderSaldos(); }
  const ct = t.closest('[data-ct]'); if (ct){ ct.parentElement.querySelectorAll('[data-ct]').forEach(b => b.classList.toggle('on', b === ct)); return; }
  const del = t.closest('[data-pen-del], [data-sal-del]');
  if (del){
    if (del.dataset.arm !== '1'){ del.dataset.arm = '1'; del.textContent = 'Toca otra vez para borrar'; setTimeout(() => { del.dataset.arm = ''; del.textContent = 'Borrar'; }, 4000); return; }
    const pen = del.closest('[data-pen]'), sal = del.closest('[data-sal]');
    await supabase.from(pen ? 'tienda_pendientes' : 'saldos').update({ estado: 'borrado' }).eq('id', (pen || sal).getAttribute(pen ? 'data-pen' : 'data-sal'));
    return loadCaja();
  }
  const ok = t.closest('[data-sal-ok]');
  if (ok){
    const id = ok.closest('[data-sal]').getAttribute('data-sal'), x = c.saldos.find(s => s.id === id), res = x.estado !== 'resuelto';
    ok.disabled = true;
    await supabase.from('saldos').update({ estado: res ? 'resuelto' : 'pendiente', resuelto_at: res ? new Date().toISOString() : null }).eq('id', id);
    return loadCaja();
  }
  if (t.closest('#cjTodos')){ c.verTodos = !c.verTodos; return renderPagos(); }
  const pm = t.closest('[data-pgm]');
  if (pm){ const n = pm.closest('[data-pg]').getAttribute('data-pg'); return guardarPago(n, c.pagos[n]?.metodo === 'efectivo' ? null : { metodo: 'efectivo', cuenta: null }); }
});
document.addEventListener('change', async e => {
  if (e.target.matches('[data-pgc]')){ const n = e.target.closest('[data-pg]').getAttribute('data-pg'); e.target.blur(); return guardarPago(n, e.target.value ? { metodo: 'transferencia', cuenta: e.target.value } : null); }
  if (e.target.id === 'cjDia' && e.target.value){ await cargarDia(e.target.value); renderPagos(); renderHero(); }
  if (e.target.name === 'pedido' && e.target.closest('#cjSalForm')){
    const n = String(e.target.value).replace(/\D/g, ''); if (!n) return;
    const { data } = await supabase.from('shop_orders').select('cliente,total').eq('numero', n).maybeSingle();
    const f = e.target.closest('form');
    if (data){ if (!f.nombre.value) f.nombre.value = data.cliente || ''; if (!f.valor.value && data.total != null) f.valor.value = Math.round(data.total).toLocaleString('es-CO'); }
  }
});
window.addEventListener('hashchange', () => { if (location.hash === '#tienda' && c.loaded) loadCaja(); });

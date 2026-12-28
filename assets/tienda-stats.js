// LUXUR Ops · tienda-stats.js
// Pestaña Tienda de Analytics: personas que entraron (contador de la tienda, store_daily y
// store_events), ventas POS por día (pos_daily), online para comparar, y conversión.
// Estado propio: stDaily, stPos, stOnline, stMode, stCustom, stHourly.
import { supabase, rtFmtD } from './core.js';
// Pesos compactos como en el resumen: $657K, $1,2M
const fmtCOP = v => { const a = Math.abs(v || 0); return a >= 1e6 ? '$' + (a / 1e6).toFixed(1).replace('.', ',') + 'M' : '$' + Math.round(a / 1e3) + 'K'; };

// ═══ TIENDA FÍSICA · visitas + ventas POS + conversión ═══
let stDaily = {};     // day → personas que entraron (total del día)
let stPos = [];       // { day, orders, gross, units } · POS
let stOnline = [];    // igual, canal Online Store
let stMode = 'hoy';
let stCustom = { from: '', to: '' };
let stHourly = {};   // day → hora Bogotá → personas (clics del contador)
document.addEventListener('change', e => {
  if (e.target && (e.target.id === 'stFrom' || e.target.id === 'stTo')){
    stCustom = {
      from: (document.getElementById('stFrom') || {}).value || '',
      to:   (document.getElementById('stTo')   || {}).value || '',
    };
    // Tocar una fecha activa el rango solo, sin depender del chip
    stMode = 'custom';
    marcarPeriodo();
    renderStoreStats();
  }
});

function bogotaISO(shift){
  const d = new Date(Date.now() - 5*60*60*1000);
  d.setUTCDate(d.getUTCDate() + (shift || 0));
  return d.toISOString().slice(0,10);
}

// Visitas por día ya resueltas (clics del contador + taps, y el total escrito a mano manda).
// El resumen de Analytics usa esto para "Tienda hoy" en vez de contar por su cuenta.
let _storeReady; export const storeReady = new Promise(r => { _storeReady = r; });
export const visitasDelDia = day => (stDaily && stDaily[day] != null ? stDaily[day] : null);
export async function loadStoreStats(){
  try { return await _loadStoreStats(); } finally { _storeReady(); }
}
async function _loadStoreStats(){
  const kpis = document.getElementById('stKpis');
  if (!kpis) return;
  const from = bogotaISO(-365);
  const [dyRes, evRes, posRes, onRes, setRes] = await Promise.all([
    supabase.from('store_daily').select('day,visitors').gte('day', from),
    supabase.from('store_events').select('local_day').eq('kind','entry').gte('local_day', from).limit(20000),
    supabase.from('pos_daily').select('day,orders,gross,units').gte('day', from),
    supabase.from('online_daily').select('day,orders,gross,units,sessions').gte('day', from),
    supabase.from('store_settings').select('counter_token,store_name,aforo_code').eq('id',1).maybeSingle(),
  ]);
  const empty = document.getElementById('stEmpty');
  if (evRes.error){
    // La tabla aún no existe: la tienda física no está activada
    if (empty){ empty.hidden = false; empty.textContent = 'La tienda física aún no está activada. Pídele a Claude correr tienda_fisica.sql.'; }
    if (kpis) kpis.hidden = true;
    return;
  }
  // Total del día escrito por las chicas; si un día no lo tiene,
  // vale lo que se haya contado con taps (modelo viejo)
  stDaily = {};
  (evRes.data || []).forEach(r => { stDaily[r.local_day] = (stDaily[r.local_day] || 0) + 1; });
  // Clics de la extensión (contador en vivo)
  try {
    const code = setRes.data && setRes.data.aforo_code;
    if (code){
      // Una fila por hora: con más de 1.000 horas Supabase corta las últimas, así que se pide por páginas
      const hist = [];
      for (let i = 0; ; i += 1000){
        let q = supabase.rpc('pc_history', { p_code: code, p_days: 365 });
        if (q.range) q = q.range(i, i + 999);
        const { data } = await q;
        hist.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
      const porDia = {};
      stHourly = {};
      hist.forEach(h => {
        const bog = new Date(new Date(h.hour).getTime() - 5*3600*1000);
        const dia = bog.toISOString().slice(0,10);
        const hora = bog.getUTCHours();
        porDia[dia] = (porDia[dia] || 0) + Number(h.people || 0);
        if (!stHourly[dia]) stHourly[dia] = {};
        stHourly[dia][hora] = (stHourly[dia][hora] || 0) + Number(h.people || 0);
      });
      Object.entries(porDia).forEach(([dia, n]) => { if (n > 0) stDaily[dia] = n; });
    }
  } catch(e){ console.warn('aforo:', e); }
  // El total escrito a mano MANDA: es la corrección deliberada de un humano
  // (día olvidado, o clics incompletos)
  (dyRes.data || []).forEach(r => { stDaily[r.day] = r.visitors; });
  stPos = posRes.data || [];
  stOnline = onRes.data || [];
  renderStoreStats();
}

// Rango elegido arriba de los paneles de canal (Tienda, Online, WhatsApp, Falabella): es uno solo
function rangoActual(){
  const today = bogotaISO(0);
  // Semana = la calendario (lunes a hoy) · Mes = lo que va del mes
  const bogNow = new Date(Date.now() - 5*60*60*1000);
  const lunes = bogotaISO(-((bogNow.getUTCDay() + 6) % 7));
  const dia1 = today.slice(0, 8) + '01';
  const ranges = {
    hoy:    { from: today, label: 'hoy' },
    ayer:   { from: bogotaISO(-1), to: bogotaISO(-1), label: 'ayer' },
    semana: { from: lunes, label: 'esta semana · desde el lunes' },
    mes:    { from: dia1,  label: 'lo que va del mes' },
    d7:     { from: bogotaISO(-6),  label: 'últimos 7 días' },
    d14:    { from: bogotaISO(-13), label: 'últimos 14 días' },
    d30:    { from: bogotaISO(-29), label: 'últimos 30 días' },
    d60:    { from: bogotaISO(-59), label: 'últimos 60 días' },
  };
  let r = ranges[stMode] || ranges.hoy;
  if (stMode === 'custom'){
    const f = stCustom.from || today, t = stCustom.to || today;
    const from = f <= t ? f : t, to = f <= t ? t : f;
    r = { from, to: to > today ? today : to, label: `${rtFmtD(from)} – ${rtFmtD(to > today ? today : to)}` };
  }
  return { desde: r.from, hasta: r.to || today, label: r.label };
}
export const periodoCanal = rangoActual;
// Los paneles que dependen del periodo (assets/canal.js) se enteran cuando cambia
const alCambiar = [];
export const onPeriodo = fn => alCambiar.push(fn);
function marcarPeriodo(){
  document.querySelectorAll('.mk-tab[data-st]').forEach(t => t.classList.toggle('active', t.getAttribute('data-st') === stMode));
  const box = document.getElementById('stRange'); if (box) box.hidden = stMode !== 'custom';
  const bar = document.getElementById('stPeriod'), on = bar?.querySelector('.active');
  if (on) bar.scrollLeft = on.offsetLeft - bar.offsetLeft - 60;
}
// Elegir el periodo desde afuera: ('mes') o ('custom', desde, hasta)
export function verPeriodo(modo, desde, hasta){
  stMode = modo;
  if (modo === 'custom'){
    stCustom = { from: desde, to: hasta };
    const f = document.getElementById('stFrom'), t = document.getElementById('stTo');
    if (f) f.value = desde; if (t) t.value = hasta;
  }
  marcarPeriodo(); renderStoreStats();
}

function renderStoreStats(){
  const el = id => document.getElementById(id);
  if (!el('stVisitas')) return;
  const { desde, hasta, label } = rangoActual(), r = { from: desde, label };
  alCambiar.forEach(fn => { try { fn(); } catch (e) { console.warn('periodo', e); } });

  const diasVisita = Object.keys(stDaily).filter(d => d >= r.from && d <= hasta);
  const visitas = diasVisita.reduce((a,d) => a + stDaily[d], 0);
  const pos = stPos.filter(p => p.day >= r.from && p.day <= hasta);
  const ordenes = pos.reduce((a,p) => a + (p.orders||0), 0);
  const gross   = pos.reduce((a,p) => a + Number(p.gross||0), 0);

  // Un periodo pasado sin ningún día contado no tuvo 0 personas: no hay dato
  const sinConteo = !diasVisita.length && hasta < bogotaISO(0);
  el('stVisitas').textContent = sinConteo ? '—' : visitas.toLocaleString('es-CO');
  el('stVisitasSub').textContent = r.label + (sinConteo ? ' · sin conteo de personas' : '');
  // Antes del primer día guardado no hay dato: se dice, no se muestra $0
  const primerPos = stPos.reduce((a, p) => !a || p.day < a ? p.day : a, ''), sinPos = stPos.length > 0 && hasta < primerPos;
  el('stVentas').textContent = gross > 0 ? fmtCOP(gross) : (stPos.length && !sinPos ? '$0' : '—');
  el('stVentasSub').textContent = sinPos ? `hay datos desde el ${rtFmtD(primerPos)}` : stPos.length ? `${ordenes} venta${ordenes===1?'':'s'} en el POS` : 'esperando datos de Shopify';
  // Conversión honesta: solo cuentan los días que tienen AMBOS datos
  // (si faltan conteos, dividir todas las ventas entre pocas visitas infla el %)
  const setConteo = new Set(diasVisita);
  const ordenesPareadas = pos.filter(p => setConteo.has(p.day)).reduce((a,p) => a + (p.orders||0), 0);
  const conv = visitas > 0 ? (ordenesPareadas / visitas) * 100 : null;
  el('stConv').textContent = conv === null ? '—' : (conv >= 10 ? Math.round(conv) : conv.toFixed(1));
  const totalDias = Math.max(1, Math.round((new Date(hasta) - new Date(r.from)) / 86400000) + 1);
  el('stConvSub').textContent = conv === null
    ? 'aún sin visitas registradas'
    : `${ordenesPareadas} de ${visitas} personas` +
      (diasVisita.length < totalDias ? ` · solo ${diasVisita.length} de ${totalDias} días con conteo` : ' compraron');

  // Tienda online — se cuenta sola desde Shopify
  const on = stOnline.filter(p => p.day >= r.from && p.day <= hasta);
  const onOrd = on.reduce((a,p) => a + (p.orders||0), 0);
  const onGross = on.reduce((a,p) => a + Number(p.gross||0), 0);
  const onUnits = on.reduce((a,p) => a + (p.units||0), 0);
  const primerOn = stOnline.reduce((a, p) => !a || p.day < a ? p.day : a, '');
  const hayOnline = stOnline.length > 0 && hasta >= primerOn;
  el('onOrdenes').textContent = hayOnline ? onOrd.toLocaleString('es-CO') : '—';
  el('onOrdenesSub').textContent = hayOnline ? `${r.label} · ${onUnits} unidad${onUnits===1?'':'es'}` : primerOn ? `hay datos desde el ${rtFmtD(primerOn)}` : 'esperando datos de Shopify';
  el('onGross').textContent = hayOnline ? (onGross > 0 ? fmtCOP(onGross) : '$0') : '—';
  el('onGrossSub').textContent = hayOnline ? r.label : '';
  el('onTicket').textContent = onOrd > 0 ? fmtCOP(onGross / onOrd) : '—';
  el('onTicketSub').textContent = onOrd > 0 ? 'por venta' : '';

  // Conversión web = ventas online / sesiones — solo días que tienen sesiones
  const conSes = on.filter(p => p.sessions != null);
  const sesiones = conSes.reduce((a,p) => a + p.sessions, 0);
  const onOrdPareadas = conSes.reduce((a,p) => a + (p.orders||0), 0);
  if (sesiones > 0){
    const wconv = (onOrdPareadas / sesiones) * 100;
    el('onConv').textContent = wconv >= 10 ? Math.round(wconv) : wconv.toFixed(1);
    el('onConvSub').textContent = `${onOrdPareadas} de ${sesiones.toLocaleString('es-CO')} sesiones`;
  } else {
    el('onConv').textContent = '—';
    el('onConvSub').textContent = 'esperando sesiones de Shopify';
  }

  renderStoreChart(r.from, hasta);
}

// ─── Un solo día: personas por hora (clics del contador) ───
function renderStoreHourChart(day){
  const svg = document.getElementById('stChart');
  const ns = 'http://www.w3.org/2000/svg';
  const scroll = document.getElementById('stChartScroll');
  const visW = (scroll && scroll.clientWidth) ? scroll.clientWidth : 320;
  const H = 190, padT = 12, padB = 24, plotH = H - padT - padB;
  svg.setAttribute('width', visW); svg.setAttribute('height', H);
  svg.innerHTML = '';
  const tb = document.getElementById('stTable');

  const horas = stHourly[day];
  if (!horas || !Object.keys(horas).length){
    const total = stDaily[day] || 0;
    const t = document.createElementNS(ns, 'text');
    t.setAttribute('x', visW/2); t.setAttribute('y', H/2 - 8);
    t.setAttribute('text-anchor','middle');
    t.setAttribute('style','font:300 13px Poppins,sans-serif;fill:#5A5A5A');
    t.textContent = total > 0 ? `${total} personas ese día (total escrito a mano)` : 'Sin registros ese día.';
    svg.appendChild(t);
    const t2 = document.createElementNS(ns, 'text');
    t2.setAttribute('x', visW/2); t2.setAttribute('y', H/2 + 12);
    t2.setAttribute('text-anchor','middle');
    t2.setAttribute('style','font:300 11px Poppins,sans-serif;fill:#8f8a84');
    t2.textContent = 'El desglose por hora sale de los clics del contador.';
    svg.appendChild(t2);
    if (tb) tb.innerHTML = '';
    return;
  }

  const hs = Object.keys(horas).map(Number);
  const h0 = Math.min(9, ...hs), h1 = Math.max(20, ...hs);
  const serie = [];
  for (let h = h0; h <= h1; h++) serie.push({ h, n: horas[h] || 0 });
  const maxV = Math.max(1, ...serie.map(x => x.n));
  const step = visW / serie.length;
  const yOf = v => padT + plotH - (v / maxV) * plotH;
  const hLbl = h => h === 12 ? '12 pm' : (h < 12 ? `${h} am` : `${h-12} pm`);

  [0, maxV].forEach(v => {
    const l = document.createElementNS(ns, 'line');
    l.setAttribute('x1', 0); l.setAttribute('x2', visW);
    l.setAttribute('y1', yOf(v)); l.setAttribute('y2', yOf(v));
    l.setAttribute('stroke', 'rgba(0,0,0,.06)');
    svg.appendChild(l);
  });

  const barW = Math.max(6, Math.round(step * 0.55));
  serie.forEach((x, i) => {
    if (!x.n) return;
    const h = Math.max(2, (x.n / maxV) * plotH);
    const bx = i*step + (step - barW)/2, by = padT + plotH, rr = Math.min(3, barW/2);
    const rect = document.createElementNS(ns, 'path');
    rect.setAttribute('d', `M${bx},${by} L${bx},${by-h+rr} Q${bx},${by-h} ${bx+rr},${by-h} L${bx+barW-rr},${by-h} Q${bx+barW},${by-h} ${bx+barW},${by-h+rr} L${bx+barW},${by} Z`);
    rect.setAttribute('fill', '#c25a72');
    svg.appendChild(rect);
    // etiqueta directa solo en la hora pico
    if (x.n === maxV){
      const t = document.createElementNS(ns, 'text');
      t.setAttribute('x', i*step + step/2); t.setAttribute('y', yOf(x.n) - 4);
      t.setAttribute('text-anchor', 'middle');
      t.setAttribute('style', "font:600 10px 'Poppins',monospace;fill:#7a7570;paint-order:stroke;stroke:#fff;stroke-width:3px");
      t.textContent = x.n;
      svg.appendChild(t);
    }
  });

  serie.forEach((x, i) => {
    if (i % 2 !== 0) return;
    const t = document.createElementNS(ns, 'text');
    t.setAttribute('x', i*step + step/2); t.setAttribute('y', H - 8);
    t.setAttribute('text-anchor', 'middle');
    t.setAttribute('style', "font:500 9px 'Poppins',monospace;fill:#9a948e");
    t.textContent = hLbl(x.h);
    svg.appendChild(t);
  });

  const tip = document.getElementById('stTip');
  serie.forEach((x, i) => {
    const hit = document.createElementNS(ns, 'rect');
    hit.setAttribute('x', i*step); hit.setAttribute('y', 0);
    hit.setAttribute('width', step); hit.setAttribute('height', H);
    hit.setAttribute('fill', 'transparent');
    hit.addEventListener('mouseenter', () => {
      if (!tip) return;
      tip.innerHTML = `<b>${hLbl(x.h)}</b><br>${x.n} persona${x.n===1?'':'s'}`;
      tip.hidden = false;
      const card = tip.parentElement.getBoundingClientRect();
      tip.style.left = Math.max(8, Math.min(i*step + step/2 + 16, card.width - 120)) + 'px';
      tip.style.top = '44px';
    });
    hit.addEventListener('mouseleave', () => { if (tip) tip.hidden = true; });
    svg.appendChild(hit);
  });

  if (tb){
    tb.innerHTML = '<table><thead><tr><th>Hora</th><th>Personas</th></tr></thead><tbody>' +
      serie.filter(x => x.n).map(x => `<tr><td>${hLbl(x.h)}</td><td>${x.n}</td></tr>`).join('') +
      '</tbody></table>';
  }
}

// ─── Gráfico: tráfico (barras) vs ventas POS (línea) · misma escala de conteo ───
function renderStoreChart(from, to){
  const svg = document.getElementById('stChart');
  if (!svg) return;
  const title = document.querySelector('.st-chart-t');
  const legend = document.querySelector('.st-legend');
  if (from === to){
    if (title) title.textContent = `Tráfico por hora · ${rtFmtD(from)}`;
    if (legend) legend.hidden = true;
    renderStoreHourChart(from);
    return;
  }
  if (title) title.textContent = 'Tráfico vs ventas por día';
  if (legend) legend.hidden = false;
  // días del rango (máx 92 para que siga legible)
  const days = [];
  {
    const [y,m,d] = from.split('-').map(Number);
    const cur = new Date(Date.UTC(y, m-1, d));
    while (days.length < 92){
      const iso = cur.toISOString().slice(0,10);
      if (iso > to) break;
      days.push(iso);
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
  }
  const posByDay = {};
  stPos.forEach(p => { posByDay[p.day] = (posByDay[p.day] || 0) + (p.orders || 0); });
  const serie = days.map(d => ({ d, gente: stDaily[d] || 0, ventas: posByDay[d] || 0 }));
  const maxV = Math.max(1, ...serie.map(x => Math.max(x.gente, x.ventas)));

  const scroll = document.getElementById('stChartScroll');
  const visW = (scroll && scroll.clientWidth) ? scroll.clientWidth : 320;
  const step = Math.max(12, Math.floor(visW / Math.max(serie.length, 1)));
  const W = Math.max(visW, step * serie.length);
  const H = 190, padT = 10, padB = 24, plotH = H - padT - padB;
  const yOf = v => padT + plotH - (v / maxV) * plotH;
  const ns = 'http://www.w3.org/2000/svg';
  svg.setAttribute('width', W); svg.setAttribute('height', H);
  svg.innerHTML = '';

  if (!serie.some(x => x.gente || x.ventas)){
    const t = document.createElementNS(ns, 'text');
    t.setAttribute('x', visW/2); t.setAttribute('y', H/2);
    t.setAttribute('text-anchor','middle');
    t.setAttribute('style','font:300 13px Poppins,sans-serif;fill:#5A5A5A');
    t.textContent = 'Sin datos en este rango todavía.';
    svg.appendChild(t);
    const tb = document.getElementById('stTable'); if (tb) tb.innerHTML = '';
    return;
  }

  // rejilla recesiva (las etiquetas del eje van al final, encima de las barras)
  const ticks = [0, Math.ceil(maxV/2), maxV];
  ticks.forEach(v => {
    const y = yOf(v);
    const l = document.createElementNS(ns, 'line');
    l.setAttribute('x1', 0); l.setAttribute('x2', W);
    l.setAttribute('y1', y); l.setAttribute('y2', y);
    l.setAttribute('stroke', 'rgba(0,0,0,.06)');
    svg.appendChild(l);
  });

  // barras: personas (rosa), punta redondeada anclada a la base
  const barW = Math.max(5, Math.round(step * 0.5));
  serie.forEach((x, i) => {
    if (!x.gente) return;
    const h = Math.max(2, (x.gente / maxV) * plotH);
    const rect = document.createElementNS(ns, 'path');
    const bx = i*step + (step - barW)/2, by = padT + plotH, rr = Math.min(3, barW/2);
    rect.setAttribute('d', `M${bx},${by} L${bx},${by-h+rr} Q${bx},${by-h} ${bx+rr},${by-h} L${bx+barW-rr},${by-h} Q${bx+barW},${by-h} ${bx+barW},${by-h+rr} L${bx+barW},${by} Z`);
    rect.setAttribute('fill', '#c25a72');
    svg.appendChild(rect);
  });

  // línea: ventas POS (azul) + puntos
  const pts = serie.map((x, i) => `${i*step + step/2},${yOf(x.ventas)}`).join(' ');
  const pl = document.createElementNS(ns, 'polyline');
  pl.setAttribute('points', pts);
  pl.setAttribute('fill', 'none');
  pl.setAttribute('stroke', '#2a78d6');
  pl.setAttribute('stroke-width', '2');
  pl.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(pl);
  serie.forEach((x, i) => {
    if (!x.ventas && serie.length > 31) return;
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', i*step + step/2); c.setAttribute('cy', yOf(x.ventas));
    c.setAttribute('r', 3);
    c.setAttribute('fill', '#2a78d6');
    c.setAttribute('stroke', '#fff'); c.setAttribute('stroke-width', '1.5');
    svg.appendChild(c);
  });

  // etiquetas del eje y, encima de las series y con halo para que se lean
  ticks.forEach(v => {
    const t = document.createElementNS(ns, 'text');
    t.setAttribute('x', 2); t.setAttribute('y', yOf(v) - 3);
    t.setAttribute('style', "font:500 9px 'Poppins',monospace;fill:#7a7570;paint-order:stroke;stroke:#fff;stroke-width:3px");
    t.textContent = v;
    svg.appendChild(t);
  });

  // etiquetas del eje x: pocas, sin chocarse
  const MESC = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
  const every = Math.max(1, Math.ceil(serie.length / Math.floor(W / 58)));
  serie.forEach((x, i) => {
    if (i % every !== 0) return;
    const t = document.createElementNS(ns, 'text');
    t.setAttribute('x', i*step + step/2); t.setAttribute('y', H - 8);
    t.setAttribute('text-anchor', 'middle');
    t.setAttribute('style', "font:500 9px 'Poppins',monospace;fill:#9a948e");
    t.textContent = `${parseInt(x.d.slice(8))} ${MESC[parseInt(x.d.slice(5,7))-1]}`;
    svg.appendChild(t);
  });

  // capa de hover: una franja por día → tooltip
  const tip = document.getElementById('stTip');
  serie.forEach((x, i) => {
    const hit = document.createElementNS(ns, 'rect');
    hit.setAttribute('x', i*step); hit.setAttribute('y', 0);
    hit.setAttribute('width', step); hit.setAttribute('height', H);
    hit.setAttribute('fill', 'transparent');
    hit.addEventListener('mouseenter', () => {
      if (!tip) return;
      const conv = x.gente > 0 ? ((x.ventas / x.gente) * 100) : null;
      tip.innerHTML = `<b>${rtFmtD(x.d)}</b><br>${x.gente} persona${x.gente===1?'':'s'} · ${x.ventas} venta${x.ventas===1?'':'s'}` +
        (conv !== null ? `<br>conversión ${conv >= 10 ? Math.round(conv) : conv.toFixed(1)}%` : '');
      tip.hidden = false;
      const card = tip.parentElement.getBoundingClientRect();
      const scr = document.getElementById('stChartScroll');
      const px = i*step + step/2 - (scr ? scr.scrollLeft : 0) + 16;
      tip.style.left = Math.max(8, Math.min(px, card.width - 150)) + 'px';
      tip.style.top = '44px';
    });
    hit.addEventListener('mouseleave', () => { if (tip) tip.hidden = true; });
    svg.appendChild(hit);
  });

  // tabla accesible (mismo dato, para leer en vez de mirar)
  const tb = document.getElementById('stTable');
  if (tb){
    tb.innerHTML = '<table><thead><tr><th>Día</th><th>Personas</th><th>Ventas POS</th><th>Conversión</th></tr></thead><tbody>' +
      serie.filter(x => x.gente || x.ventas).map(x => {
        const conv = x.gente > 0 ? ((x.ventas / x.gente) * 100) : null;
        return `<tr><td>${rtFmtD(x.d)}</td><td>${x.gente}</td><td>${x.ventas}</td><td>${conv !== null ? (conv >= 10 ? Math.round(conv) : conv.toFixed(1)) + '%' : '—'}</td></tr>`;
      }).join('') + '</tbody></table>';
  }
}

document.addEventListener('click', e => {
  const st = e.target.closest('.mk-tab[data-st]');
  if (st){
    stMode = st.getAttribute('data-st');
    marcarPeriodo();
    if (document.getElementById('stRange')){
      if (stMode === 'custom'){
        const today = bogotaISO(0);
        const f = document.getElementById('stFrom'), t = document.getElementById('stTo');
        if (f && !f.value){ f.value = bogotaISO(-6); f.max = today; }
        if (t && !t.value){ t.value = today; t.max = today; }
        stCustom = { from: f ? f.value : '', to: t ? t.value : '' };
      }
    }
    renderStoreStats();
    return;
  }
});

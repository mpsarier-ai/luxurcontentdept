// LUXUR Ops · analytics.js
// Analytics: renderChannels (sin uso desde el Resumen integrado, assets/resumen.js) y Semáforo diario del
// presupuesto (budget_daily contra sales_channel_daily, por canal o total, en pesos o unidades).
// El Inicio reutiliza smLoad/smSummary/smVal/smMill para su frase del día.
import { app, supabase, escapeHtml } from './core.js';

// ═══ Analytics · presupuesto contra real por canal (reglas J5–J8 de Juliana) ═══
export async function renderChannels(){
  const rail = document.getElementById('anChannels');
  if (!rail) return;
  const now = new Date(Date.now() - 5 * 3600_000), today = now.toISOString().slice(0, 10), m0 = today.slice(0, 7) + '-01';
  const mEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  const [bd, sd, st] = await Promise.all([
    supabase.from('budget_daily').select('day,channel,amount').gte('day', m0).lte('day', mEnd),
    supabase.from('sales_channel_daily').select('day,channel,net,orders').gte('day', m0).lte('day', today),
    supabase.from('budget_settings').select('th_on_target,th_attention,th_pace_max,ticket').eq('id', 1).maybeSingle(),
  ]);
  const th = st.data || { th_on_target: 1, th_attention: .9, th_pace_max: 1.1 };
  const CH = [['tienda', 'Tienda'], ['online', 'Online'], ['whatsapp', 'WhatsApp'], ['falabella', 'Falabella']];
  const agg = {}; CH.forEach(([c]) => agg[c] = { month: 0, toDate: 0, real: 0, today: 0, todayGoal: 0, orders: 0 });
  (bd.data || []).forEach(r => { const a = agg[r.channel]; if (!a) return; a.month += +r.amount; if (r.day <= today) a.toDate += +r.amount; if (r.day === today) a.todayGoal = +r.amount; });
  (sd.data || []).forEach(r => { const a = agg[r.channel]; if (!a) return; a.real += +r.net; a.orders += r.orders || 0; if (r.day === today) a.today = +r.net; });
  const mill = v => '$' + (v / 1e6).toFixed(1).replace('.', ',') + ' M';
  const MESF = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  const T = { month: 0, toDate: 0, real: 0 }; CH.forEach(([c]) => { T.month += agg[c].month; T.toDate += agg[c].toDate; T.real += agg[c].real; });
  const cards = CH.map(([c, label]) => {
    const a = agg[c]; const has = a.month > 0;
    const cump = a.toDate ? a.real / a.toDate : null;
    const rest = a.month - a.toDate, falta = Math.max(0, a.month - a.real), ritmo = rest > 0 ? falta / rest : null;
    const proj = a.toDate ? a.real + rest * cump : a.month;
    const state = !has ? 'sin' : cump == null ? 'sin' : (cump < th.th_attention || (ritmo != null && ritmo > th.th_pace_max)) ? 'bad' : cump < th.th_on_target ? 'warn' : 'ok';
    const lbl = { ok: 'En meta', warn: 'Atención', bad: 'Alerta', sin: 'Sin meta' }[state];
    return `<div class="need-m ${state === 'sin' ? '' : state}" style="cursor:default"><span class="mn">${label}</span>
      <span class="gp">${has ? Math.round((cump || 0) * 100) + ' %' : mill(a.real)}</span>
      <span class="gu">${has ? `${mill(a.real)} de ${mill(a.toDate)} a la fecha` : 'vendido este mes, sin presupuesto'}</span>
      <span class="cv"><span>${has ? `proyecta <b>${mill(proj)} de ${mill(a.month)}</b>` : `<b>${a.orders} pedidos</b>`}</span><span class="chip" style="background:rgba(0,0,0,.08);border-radius:999px;padding:3px 8px;font-size:10px;font-weight:600">${lbl}</span></span>
      ${has && ritmo != null ? `<span class="gu" style="margin-top:4px">para cumplir hay que vender el ${Math.round(ritmo * 100)} % del presupuesto que queda</span>` : ''}</div>`;
  }).join('');
  rail.innerHTML = cards;
  const lbl = document.getElementById('anChannelsLbl');
  if (lbl) lbl.textContent = `Canales · ${MESF[now.getUTCMonth()]}, al ${now.getUTCDate()}`;
}

// ═══ Analytics · semáforo diario del presupuesto ═══
// Cada día: venta neta sin IVA (sales_channel_daily, la llena refresh-channels cada hora) contra budget_daily.
// Verde = cumplido (≥ th_on_target), amarillo = casi (≥ th_attention), rojo = no cumplido.
// "Atrás" = presupuesto de los días ya cerrados − lo vendido esos días. Hoy va aparte, "en curso".
// Total = Tienda + Online + WhatsApp + Falabella (Falabella no tiene presupuesto propio, pero su venta suma).
const SM_CH = [['total', 'Total'], ['tienda', 'Tienda'], ['online', 'Online'], ['whatsapp', 'WhatsApp']];
const SM_CHN = { tienda: 'Tienda', online: 'Online', whatsapp: 'WhatsApp', falabella: 'Falabella', otro: 'Otros' };
const SM_MES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const SM_DOW = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
let smCh = 'total', smMonth = null, smCache = {}, smTh = null, smRange = null, smData = null;
// Pesos o unidades. Unidades = presupuesto del día ÷ precio neto por unidad del canal (budget_settings.unit_price, jun–sep como el plan de María)
let smUnit = false, smUP = null;
try { smUnit = localStorage.getItem('smUnit') === '1'; } catch (e) {}
const smToday = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
const smUnd = v => { const a = Math.round(Math.abs(v)), sg = v < 0 && a ? '−' : ''; return sg + a.toLocaleString('es-CO') + (a === 1 ? ' und' : ' unds'); };
export const smMill = v => { if (smUnit) return smUnd(v); const a = Math.abs(v), sg = v < 0 ? '−' : ''; return sg + (a >= 1e6 ? '$' + (a / 1e6).toFixed(1).replace('.', ',') + ' M' : '$' + Math.round(a / 1e3).toLocaleString('es-CO') + ' mil'); };
const smShort = v => smUnit ? Math.round(v) + 'u' : v >= 1e6 ? '$' + (v / 1e6).toFixed(1).replace('.', ',') + 'M' : '$' + Math.round(v / 1e3) + 'k';
const smPct = (s, g) => g ? Math.floor(s / g * 100) : null; // hacia abajo: 99,6 % no es 100 %
const smLong = iso => { const d = new Date(iso + 'T12:00:00Z'); return `${SM_DOW[d.getUTCDay()]} ${d.getUTCDate()} de ${SM_MES[d.getUTCMonth()]}`; };
const smShortDay = iso => { const d = new Date(iso + 'T12:00:00Z'); return `${SM_DOW[d.getUTCDay()].slice(0, 3)} ${d.getUTCDate()}`; };

export async function smLoad(month, force){
  if (smCache[month] && !force) return smCache[month];
  const [y, m] = month.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const m0 = `${month}-01`, mEnd = `${month}-${String(n).padStart(2, '0')}`;
  const [bd, sd, st] = await Promise.all([
    supabase.from('budget_daily').select('day,channel,amount,event').gte('day', m0).lte('day', mEnd),
    supabase.from('sales_channel_daily').select('day,channel,net,units,orders,updated_at').gte('day', m0).lte('day', mEnd),
    smTh ? Promise.resolve({ data: smTh }) : supabase.from('budget_settings').select('th_on_target,th_attention,unit_price').eq('id', 1).maybeSingle(),
  ]);
  if (bd.error) throw bd.error;
  smTh = st.data || { th_on_target: 1, th_attention: .9 };
  smUP = smTh.unit_price || smUP || {};
  const days = {};
  for (let d = 1; d <= n; d++){ const k = `${month}-${String(d).padStart(2, '0')}`; days[k] = { day: k, event: null, goal: {}, sold: {}, orders: {}, goalU: {}, soldU: {} }; }
  (bd.data || []).forEach(r => { const x = days[r.day]; if (!x) return; x.goal[r.channel] = (x.goal[r.channel] || 0) + +r.amount; const up = +(smUP[r.channel] || 0); if (up) x.goalU[r.channel] = (x.goalU[r.channel] || 0) + r.amount / up; if (r.event) x.event = r.event; });
  let upd = null;
  (sd.data || []).forEach(r => { const x = days[r.day]; if (!x) return; x.sold[r.channel] = (x.sold[r.channel] || 0) + +r.net; x.soldU[r.channel] = (x.soldU[r.channel] || 0) + (+r.units || 0); x.orders[r.channel] = (x.orders[r.channel] || 0) + (r.orders || 0); if (!upd || r.updated_at > upd) upd = r.updated_at; });
  return (smCache[month] = { month, days: Object.values(days), upd });
}
export function smVal(x, ch){
  const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
  const G = smUnit ? x.goalU : x.goal, S = smUnit ? x.soldU : x.sold;
  return ch === 'total' ? { goal: sum(G), sold: sum(S), orders: sum(x.orders) } : { goal: G[ch] || 0, sold: S[ch] || 0, orders: x.orders[ch] || 0 };
}
function smState(goal, sold){
  if (!goal) return 'sin';
  const r = sold / goal, th = smTh || { th_on_target: 1, th_attention: .9 };
  return r >= th.th_on_target ? 'ok' : r >= th.th_attention ? 'warn' : 'bad';
}
export function smSummary(data, ch, today){
  const S = { goalClosed: 0, soldClosed: 0, goalMonth: 0, soldAll: 0, goalToDate: 0, goalRest: 0, daysRest: 0, ok: 0, warn: 0, bad: 0 };
  data.days.forEach(x => {
    const v = smVal(x, ch); S.goalMonth += v.goal;
    if (x.day <= today){ S.soldAll += v.sold; S.goalToDate += v.goal; }
    if (x.day < today){ S.goalClosed += v.goal; S.soldClosed += v.sold; const st = smState(v.goal, v.sold); if (S[st] != null) S[st]++; }
    else { S.goalRest += v.goal; if (v.goal) S.daysRest++; }
  });
  S.gap = S.soldClosed - S.goalClosed;
  S.falta = Math.max(0, S.goalMonth - S.soldAll);
  return S;
}
const SM_LBL = { ok: 'Cumplido', warn: 'Casi', bad: 'No cumplido', sin: 'Sin meta' };

// Abrir el semáforo en un mes (el resumen lo usa al ver meses anteriores)
export function smVerMes(month){ if (month && month !== smMonth){ smMonth = month; return renderSemaforo(); } }
export async function renderSemaforo(force){
  const cards = document.getElementById('smCards'), cal = document.getElementById('smCal');
  if (!cards || !cal) return;
  const today = smToday();
  if (!smMonth) smMonth = today.slice(0, 7);
  if (!smRange){
    // Desde el primer mes con ventas (haya o no presupuesto) hasta el último con presupuesto
    const cur = today.slice(0, 7);
    const [a, b] = await Promise.all([
      supabase.from('sales_channel_daily').select('day').order('day', { ascending: true }).limit(1).maybeSingle(),
      supabase.from('budget_daily').select('day').order('day', { ascending: false }).limit(1).maybeSingle(),
    ]);
    const fin = b.data?.day?.slice(0, 7) || cur;
    smRange = [a.data?.day?.slice(0, 7) || cur, fin > cur ? fin : cur];
  }
  const seg = document.getElementById('smSeg');
  seg.innerHTML = SM_CH.map(([c, l]) => `<button role="tab" aria-selected="${c === smCh}" class="${c === smCh ? 'on' : ''}" data-sm-ch="${c}">${l}</button>`).join('');
  seg.querySelectorAll('[data-sm-ch]').forEach(b => b.addEventListener('click', () => { smCh = b.getAttribute('data-sm-ch'); renderSemaforo(); }));
  const useg = document.getElementById('smUnitSeg');
  if (useg){
    useg.innerHTML = [[false, 'Pesos'], [true, 'Unidades']].map(([u, l]) => `<button role="tab" aria-selected="${u === smUnit}" class="${u === smUnit ? 'on' : ''}" data-sm-u="${u ? 1 : 0}">${l}</button>`).join('');
    useg.querySelectorAll('[data-sm-u]').forEach(b => b.addEventListener('click', () => { smUnit = b.getAttribute('data-sm-u') === '1'; try { localStorage.setItem('smUnit', smUnit ? '1' : '0'); } catch (e) {} renderSemaforo(); }));
  }
  const prev = document.getElementById('smPrev'), next = document.getElementById('smNext');
  prev.disabled = smMonth <= smRange[0]; next.disabled = smMonth >= smRange[1];
  prev.style.opacity = prev.disabled ? .35 : 1; next.style.opacity = next.disabled ? .35 : 1;

  const data = smData = await smLoad(smMonth, force || smMonth === today.slice(0, 7));
  const [y, m] = smMonth.split('-').map(Number);
  const S = smSummary(data, smCh, today);
  const isCur = smMonth === today.slice(0, 7), isPast = smMonth < today.slice(0, 7);
  const mesL = SM_MES[m - 1], chL = SM_CH.find(c => c[0] === smCh)[1];
  document.getElementById('smMonthLbl').textContent = `${mesL.charAt(0).toUpperCase() + mesL.slice(1)} día a día${smCh === 'total' ? '' : ', ' + chL}`;

  const out = [];
  // Ayer
  const yIso = new Date(new Date(today + 'T12:00:00Z').getTime() - 86400_000).toISOString().slice(0, 10);
  const yRow = isCur && data.days.find(x => x.day === yIso);
  if (yRow){
    const v = smVal(yRow, smCh), st = smState(v.goal, v.sold), d = v.sold - v.goal;
    out.push(`<button class="sm-card ${st === 'sin' ? '' : st}" data-sm-day="${yIso}"><span class="mn"><span>Ayer, ${smShortDay(yIso)}</span><span class="lt"><i></i>${SM_LBL[st]}</span></span>
      <span class="gp">${v.goal ? smPct(v.sold, v.goal) + ' %' : smMill(v.sold)}</span>
      <span class="gu">${smMill(v.sold)} de ${smMill(v.goal)}. ${v.goal ? (d >= 0 ? `Se pasó por <b>${smMill(d)}</b>.` : `Faltaron <b>${smMill(-d)}</b>.`) : ''}</span></button>`);
  }
  // Hoy
  const tRow = isCur && data.days.find(x => x.day === today);
  if (tRow){
    const v = smVal(tRow, smCh), p = smPct(v.sold, v.goal), f = v.goal - v.sold;
    out.push(`<button class="sm-card live" data-sm-day="${today}"><span class="mn"><span>Hoy, en curso</span><span class="lt">${tRow.event ? escapeHtml(tRow.event) : ''}</span></span>
      <span class="gp">${p != null ? p + ' %' : smMill(v.sold)}</span>
      <span class="br"><i style="width:${Math.min(100, p || 0)}%;background:var(--rosa)"></i></span>
      <span class="gu">${smMill(v.sold)} de ${smMill(v.goal)}. ${v.goal ? (f > 0 ? `Faltan <b>${smMill(f)}</b> para la meta.` : `<b>Meta cumplida</b>, va ${smMill(-f)} arriba.`) : ''}</span></button>`);
  }
  // Mes a la fecha (incluye hoy): lo vendido contra el presupuesto acumulado del 1 a hoy
  if (isCur && S.goalToDate){
    const st = smState(S.goalToDate, S.soldAll), d = S.soldAll - S.goalToDate;
    out.push(`<div class="sm-card ${st}"><span class="mn"><span>${mesL} a la fecha</span><span class="lt"><i></i>${d >= 0 ? 'Adelante' : 'Atrás'}</span></span>
      <span class="gp">${smPct(S.soldAll, S.goalToDate)} %</span>
      <span class="br"><i style="width:${Math.min(100, smPct(S.soldAll, S.goalToDate) || 0)}%"></i></span>
      <span class="gu">${smMill(S.soldAll)} de ${smMill(S.goalToDate)} que el presupuesto pide del 1 al ${+today.slice(8)}. ${d >= 0 ? `Va <b>${smMill(d)} arriba</b>` : `Faltan <b>${smMill(-d)}</b> para ir al día`}. La meta del mes es ${smMill(S.goalMonth)}.</span></div>`);
  }
  // Mes
  if (S.goalMonth){
    if (isPast){
      const st = smState(S.goalMonth, S.soldAll), d = S.soldAll - S.goalMonth;
      out.push(`<div class="sm-card ${st}"><span class="mn"><span>Cierre de ${mesL}</span><span class="lt"><i></i>${SM_LBL[st]}</span></span>
        <span class="gp">${smPct(S.soldAll, S.goalMonth)} %</span>
        <span class="gu">${smMill(S.soldAll)} de ${smMill(S.goalMonth)}. ${d >= 0 ? `Se pasó por <b>${smMill(d)}</b>` : `Quedó <b>${smMill(-d)} atrás</b>`}. ${S.ok} días en verde, ${S.warn} en amarillo y ${S.bad} en rojo.</span></div>`);
    } else if (S.goalClosed){
      const st = smState(S.goalClosed, S.soldClosed);
      const per = S.daysRest ? S.falta / S.daysRest : 0, plan = S.daysRest ? S.goalRest / S.daysRest : 0, r = S.goalRest ? Math.round(S.falta / S.goalRest * 100) : null;
      out.push(`<div class="sm-card ${st}"><span class="mn"><span>${mesL} hasta ayer</span><span class="lt"><i></i>${S.gap >= 0 ? 'Adelante' : 'Atrás'}</span></span>
        <span class="gp">${S.gap >= 0 ? '+' : ''}${smMill(S.gap)}</span>
        <span class="gu">${S.gap >= 0 ? 'por encima' : 'por debajo'} del presupuesto: ${smMill(S.soldClosed)} de ${smMill(S.goalClosed)}. ${S.ok} días en verde, ${S.warn} en amarillo y ${S.bad} en rojo.</span>
        ${S.daysRest ? `<span class="gu" style="margin-top:4px">Para cerrar en ${smMill(S.goalMonth)} cada día que queda necesita <b>${smMill(per)}</b> en promedio, el plan dice ${smMill(plan)}${r != null ? ` (${r} %)` : ''}.</span>` : ''}</div>`);
    } else {
      out.push(`<div class="sm-card"><span class="mn"><span>Meta de ${mesL}</span></span><span class="gp">${smMill(S.goalMonth)}</span>
        <span class="gu">${S.daysRest} días con presupuesto, en promedio ${smMill(S.goalMonth / (S.daysRest || 1))} por día.</span></div>`);
    }
  } else {
    out.push(`<div class="sm-card"><span class="mn"><span>${isPast ? 'Cierre de ' : ''}${mesL}</span></span>${S.soldAll ? `<span class="gp">${smMill(S.soldAll)}</span>` : ''}<span class="gu">${S.soldAll ? 'vendido. ' : ''}Este mes no tiene presupuesto cargado${smCh === 'total' ? '' : ' para ' + chL}.</span></div>`);
  }
  cards.innerHTML = out.join('');
  smRenderPace(data, today);

  // Calendario
  const first = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  let html = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map(d => `<span class="dw">${d}</span>`).join('');
  for (let i = 0; i < first; i++) html += '<span class="dc gap"></span>';
  data.days.forEach(x => {
    const v = smVal(x, smCh), dn = +x.day.slice(8);
    let cls, txt;
    if (x.day > today){ cls = 'fut'; txt = v.goal ? smShort(v.goal) : ''; }
    else if (x.day === today){ cls = 'live today'; txt = v.goal ? smPct(v.sold, v.goal) + '%' : ''; }
    else { const st = smState(v.goal, v.sold); cls = st === 'sin' ? '' : st; txt = v.goal ? smPct(v.sold, v.goal) + '%' : smShort(v.sold); }
    const lab = `${smLong(x.day)}: ${smMill(v.sold)} de ${smMill(v.goal)}${x.event ? ', ' + x.event : ''}`;
    const fill = x.day <= today && v.goal ? Math.min(100, Math.round(v.sold / v.goal * 100)) : 0;
    html += `<button class="dc ${cls}" data-sm-day="${x.day}" aria-label="${escapeHtml(lab)}" title="${escapeHtml(lab)}"><i class="fl" style="height:${fill}%"></i><span class="n">${dn}</span><span class="p">${txt}</span>${x.event ? '<span class="e"></span>' : ''}</button>`;
  });
  cal.innerHTML = html;
  document.querySelectorAll('#smCards [data-sm-day], #smCal [data-sm-day]').forEach(b => b.addEventListener('click', () => smOpenDay(b.getAttribute('data-sm-day'))));
  const mins = data.upd ? Math.round((Date.now() - new Date(data.upd).getTime()) / 60000) : null;
  document.getElementById('smFoot').textContent = smUnit ? `Unidades vendidas contra el presupuesto del día convertido a unidades con el precio neto por unidad de cada canal (jun–sep)${mins != null && isCur ? `, actualizada hace ${mins < 60 ? mins + ' min' : Math.round(mins / 60) + ' h'}` : ''}. Toca un día para ver cada canal.` : `Venta neta sin IVA contra el presupuesto diario${mins != null && isCur ? `, actualizada hace ${mins < 60 ? mins + ' min' : Math.round(mins / 60) + ' h'}` : ''}. Toca un día para ver cada canal.`;
}
// "Cómo va el mes": venta acumulada contra el presupuesto acumulado, y una barra por día
function smRenderPace(data, today){
  const el = document.getElementById('smPace'); if (!el) return;
  const days = data.days.slice().sort((a, b) => a.day.localeCompare(b.day));
  if (!days.length){ el.hidden = true; return; }
  let cg = 0, cs = 0; const pts = days.map(x => { const v = smVal(x, smCh); cg += v.goal; if (x.day <= today) cs += v.sold; return { day: x.day, g: v.goal, s: v.sold, cg, cs: x.day <= today ? cs : null }; });
  const goalMonth = cg; if (!goalMonth && !cs){ el.hidden = true; return; }
  el.hidden = false;
  const W = 700, H = 210, top = 14, base = 150, bh = 46, n = pts.length, step = W / n;
  const max = Math.max(goalMonth, cs, 1) * 1.05, y = v => base - v / max * (base - top);
  const x = i => (i + .5) * step;
  const goalLine = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.cg).toFixed(1)}`).join(' ');
  const real = pts.filter(p => p.cs != null);
  const realLine = real.map((p, i) => `${x(i).toFixed(1)},${y(p.cs).toFixed(1)}`).join(' ');
  const area = real.length ? `${x(0).toFixed(1)},${base} ${realLine} ${x(real.length - 1).toFixed(1)},${base}` : '';
  const maxDay = Math.max(1, ...pts.map(p => Math.max(p.g, p.s)));
  const bars = pts.map((p, i) => { const st = p.day > today ? 'fut' : p.day === today ? 'hoy' : smState(p.g, p.s);
    const hS = p.day <= today ? Math.max(2, p.s / maxDay * bh) : 0, hG = p.g / maxDay * bh;
    return `<rect class="g" x="${(x(i) - step * .32).toFixed(1)}" y="${(H - hG).toFixed(1)}" width="${(step * .64).toFixed(1)}" height="${hG.toFixed(1)}" rx="2"/>${hS ? `<rect class="s ${st}" x="${(x(i) - step * .32).toFixed(1)}" y="${(H - hS).toFixed(1)}" width="${(step * .64).toFixed(1)}" height="${hS.toFixed(1)}" rx="2"/>` : ''}`; }).join('');
  const last = real[real.length - 1], li = real.length - 1;
  const atToday = last ? pts[li].cg : 0, pct = atToday ? Math.round(last.cs / atToday * 100) : null;
  el.innerHTML = `<div class="sm-pace-h"><div><div class="rz-k">Cómo va el mes${smCh === 'total' ? '' : ' · ' + (SM_CHN[smCh] || smCh)}</div>
      <div class="sm-pace-n"><span class="rz-dot">${smMill(cs)}</span><span>${goalMonth ? `de ${smMill(goalMonth)}` : 'sin presupuesto'}</span></div></div>
      ${pct != null ? `<span class="rz-tag ${smState(atToday, last.cs) === 'ok' ? 'ok' : smState(atToday, last.cs) === 'warn' ? 'warn' : 'bad'}">${pct} % de lo que debía llevar</span>` : ''}</div>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="sm-pace-svg" role="img" aria-label="Venta acumulada contra presupuesto acumulado">
      <line x1="0" x2="${W}" y1="${base}" y2="${base}" class="ax"/>
      ${area ? `<polygon points="${area}" class="ar"/><polyline points="${realLine}" class="rl"/>` : ''}
      <polyline points="${goalLine}" class="gl"/>
      ${last ? `<circle cx="${x(li).toFixed(1)}" cy="${y(last.cs).toFixed(1)}" r="5" class="pt"/>` : ''}
      ${bars}
    </svg>
    <div class="sm-pace-leg"><span><i class="l1"></i>Vendido acumulado</span><span><i class="l2"></i>Presupuesto acumulado</span><span><i class="l3"></i>Cada día</span></div>`;
}

function smOpenDay(iso){
  const x = smData && smData.days.find(d => d.day === iso); if (!x) return;
  const today = smToday(), T = smVal(x, 'total'), live = iso === today, fut = iso > today;
  const XG = smUnit ? x.goalU : x.goal, XS = smUnit ? x.soldU : x.sold;
  const chs = ['tienda', 'online', 'whatsapp', 'falabella', 'otro'].filter(c => (XG[c] || 0) > 0 || (XS[c] || 0) > 0);
  const st = smState(T.goal, T.sold), d = T.sold - T.goal;
  const head = fut ? `Meta del día ${smMill(T.goal)}.` : live ? `En curso: ${smMill(T.sold)} de ${smMill(T.goal)}${T.goal ? `, faltan ${smMill(Math.max(0, -d))}` : ''}.`
    : `${SM_LBL[st]}: ${smMill(T.sold)} de ${smMill(T.goal)}${T.goal ? (d >= 0 ? `, se pasó por ${smMill(d)}` : `, faltaron ${smMill(-d)}`) : ''}.`;
  const rows = chs.map(c => {
    const g = XG[c] || 0, s = XS[c] || 0, o = x.orders[c] || 0, cs = fut ? '' : live ? 'live' : smState(g, s);
    return `<div class="sm-row"><span class="dot ${cs}"></span><span><span class="nm">${SM_CHN[c]}</span><br><span class="sb">${fut ? 'por venir' : `${o} pedido${o === 1 ? '' : 's'}`}${g ? '' : ', sin presupuesto'}</span></span>
      <span class="vl"><b>${fut ? smMill(g) : smMill(s)}</b><span>${fut ? 'meta' : g ? `de ${smMill(g)}, ${smPct(s, g)} %` : ''}</span></span></div>`;
  }).join('') || '<div class="sm-row"><span></span><span class="sb">Sin presupuesto ni ventas este día.</span><span></span></div>';
  document.getElementById('smSheetBody').innerHTML = `<div class="gr"></div><h3>${smLong(iso).charAt(0).toUpperCase() + smLong(iso).slice(1)}</h3>
    <div class="sub">${x.event ? escapeHtml(x.event) + '. ' : ''}${head}</div><div class="sm-rows">${rows}</div>
    <div class="need-foot">${smUnit ? `Unidades netas. Precio por unidad usado: ${['tienda', 'online', 'whatsapp'].filter(c => smUP && smUP[c]).map(c => `${SM_CHN[c]} $${Math.round(smUP[c]).toLocaleString('es-CO')}`).join(', ')}, sin IVA.` : `Montos sin IVA. Con IVA la meta del día es ${smMill(T.goal * 1.19)}.`}</div>`;
  document.getElementById('smSheet').classList.add('on');
}
document.getElementById('smSheet')?.querySelector('[data-sm-close]')?.addEventListener('click', () => document.getElementById('smSheet').classList.remove('on'));
document.getElementById('smPrev')?.addEventListener('click', () => { const [y, m] = smMonth.split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); smMonth = d.toISOString().slice(0, 7); renderSemaforo().catch(e => console.warn('semáforo', e)); });
document.getElementById('smNext')?.addEventListener('click', () => { const [y, m] = smMonth.split('-').map(Number); const d = new Date(Date.UTC(y, m, 1)); smMonth = d.toISOString().slice(0, 7); renderSemaforo().catch(e => console.warn('semáforo', e)); });
// La venta se actualiza cada hora: refrescar cada 10 min mientras la app está abierta
setInterval(() => { if (document.visibilityState === 'visible' && typeof app.user !== 'undefined' && app.user && smMonth === smToday().slice(0, 7)) renderSemaforo(true).catch(() => {}); }, 600_000);

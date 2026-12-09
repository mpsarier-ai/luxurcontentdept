// LUXUR Ops · plan-compra.js
// Producción · Plan de compra: la necesidad por categoría (demand_plan vigente) contra lo que ya
// está en producción (app.pipeline), con el calibre de qué tan lejos se está y la hoja por categoría.
import { app, supabase, escapeHtml, findCatalogPhoto } from './core.js';

// ═══ Plan de compra · necesidad vs producción ═══
// Regla: demanda = (presupuesto × participación − ya vendido) ÷ precio neto;
// seguridad = semanas × ritmo semanal (diciembre usa el ritmo de enero);
// a comprar = ⌈max(0, demanda + seguridad − inventario inicial)⌉. Se cruza con lo que llega según el app.pipeline.
let demandPlans = null, needCat = 'jeans', needSettings = null;
export async function loadNeedPlan(){
  if (demandPlans) return;
  const [dp, bs] = await Promise.all([
    supabase.from('demand_plan').select('*').eq('is_current', true),
    supabase.from('budget_settings').select('ss_weeks,discount_obsolete,jan_mult').eq('id', 1).maybeSingle(),
  ]);
  if (dp.error){ console.warn('demand_plan', dp.error.message); demandPlans = []; return; }
  demandPlans = dp.data || [];
  needSettings = bs.data || { ss_weeks: 8, discount_obsolete: true, jan_mult: 1 };
}
function computeNeed(plan, st){
  const B = [plan.budget.oct, plan.budget.nov, plan.budget.dic].map(Number), days = [31, 30, 31];
  const target = B.map(b => b * plan.share);
  const pending = [Math.max(0, target[0] - plan.sold_before), target[1], target[2]];
  const demand = pending.map(v => v / plan.net_price), full = target.map(v => v / plan.net_price);
  const weekly = full.map((u, i) => u / days[i] * 7);
  const ritmo = [weekly[0], weekly[1], (st.jan_mult ?? 1) * full[0] / 31 * 7];
  const ss = ritmo.map(r => (st.ss_weeks ?? 8) * r);
  const avail = plan.stock_active - (st.discount_obsolete === false ? 0 : plan.stock_obsolete);
  const inv0 = [], need = [], inv1 = []; let cur = avail;
  for (let i = 0; i < 3; i++){ inv0.push(cur); const n = Math.ceil(Math.max(0, demand[i] + ss[i] - cur)); need.push(n); cur = cur + n - demand[i]; inv1.push(cur); }
  return { target, pending, demand, full, weekly, ritmo, ss, avail, inv0, need, inv1 };
}
function needArrivals(cat, cutoff){
  const out = [0, 0, 0, 0], refs = [[], [], [], []]; let stale = 0;
  (app.pipeline || []).forEach(e => {
    if ((e.category || 'jeans') !== cat || e.status !== 'pendiente' || e.stage === 'entrega') return;
    const q = e.quantity || 0, d = e.tentative_date;
    const risk = !e.stage || e.stage === 'pre';
    let i;
    if (!d) i = 3; else if (d <= cutoff) { stale += q; return; } else { const m = d.slice(0, 7); i = m <= '2026-10' ? 0 : m === '2026-11' ? 1 : m === '2026-12' ? 2 : 3; }
    out[i] += q; refs[i].push({ name: e.design_name || e.product_name, q, d, risk, stage: e.stage, photo: e.photo_url || findCatalogPhoto(e.product_name, e.product_gid) });
  });
  return { out, refs, stale };
}
function needState(){
  const plan = demandPlans.find(p => p.category === needCat) || demandPlans[0];
  const r = computeNeed(plan, needSettings || {});
  const a = needArrivals(plan.category, plan.cutoff);
  let inv = r.avail; const close = [];
  for (let i = 0; i < 3; i++){ inv = inv + a.out[i] - r.demand[i]; close.push(inv); }
  return { plan, r, a, close };
}
const NEED_M = ['Octubre', 'Noviembre', 'Diciembre', 'Enero'];
const needN = v => Math.round(v).toLocaleString('es-CO');
function needPhotos(refs, max){
  const withPh = refs.filter(x => x.photo);
  const shown = withPh.slice(0, max).map(x => `<img src="${escapeHtml(x.photo)}" alt="" loading="lazy">`).join('');
  const rest = refs.length - Math.min(withPh.length, max);
  return `<span class="need-ph">${shown || '<i></i>'}${rest > 0 ? `<span class="more">+${rest}</span>` : ''}</span>`;
}
const needSg = v => (v >= 0 ? '+' : '−') + needN(Math.abs(v));
function needGauge(cls, pct){
  // Arco de cobertura: cuánto del mes queda cubierto con lo que llega (100 % = stock de seguridad completo)
  const p = Math.max(0, Math.min(1, pct)), r = 30, c = Math.PI * r;
  return `<svg class="need-g" viewBox="0 0 80 44" aria-hidden="true"><path class="tr" d="M8 40 A32 32 0 0 1 72 40" fill="none" stroke-width="5" stroke-linecap="round"/>
    <path class="fl" d="M8 40 A32 32 0 0 1 72 40" fill="none" stroke-width="5" stroke-linecap="round" stroke-dasharray="${(c * p).toFixed(1)} ${(c * 2).toFixed(0)}"/>
</svg>`;
}
export function renderNeed(){
  const el = document.getElementById('needCard');
  if (!el || !demandPlans || !demandPlans.length) return;
  const { plan, r, a, close } = needState();
  const cat = needCat === 'jeans' ? 'jeans' : 'tank tops';
  // Frase: el primer mes que falla manda
  const gaps = a.out.slice(0, 3).map((v, i) => v - r.need[i]);
  const firstShort = close.findIndex(v => v < 0);
  const firstGap = gaps.findIndex(g => g < 0);
  let say, tone = 'ok';
  if (firstShort >= 0){ tone = 'bad'; say = `En <b>${NEED_M[firstShort].toLowerCase()}</b> se acaban los ${cat}. Con lo que hoy está en producción faltan <em>${needN(-gaps[firstShort])}</em> para cumplir el presupuesto.`; }
  else if (firstGap >= 0){ tone = 'warn'; say = `${NEED_M[firstGap]} cierra con <b>${(Math.max(0, close[firstGap]) / r.ritmo[firstGap]).toFixed(1).replace('.', ',')} semanas</b> de ${cat}, por debajo de las <span class="chip">${needSettings?.ss_weeks ?? 8} sem</span> de seguridad. Faltan <em>${needN(-gaps[firstGap])}</em> en el mes.`; }
  else say = `Con lo que está en producción, los ${cat} alcanzan <b>todo el trimestre</b> con ${needSettings?.ss_weeks ?? 8} semanas de seguridad al cierre.`;
  const cards = NEED_M.map((m, i) => {
    if (i === 3) return `<button class="need-m later" data-need-m="3"><span class="mn">${m} o después</span><span class="gp">${needN(a.out[3])}</span><span class="gu">llegan fuera del Q4</span>${needPhotos(a.refs[3], 3)}<span class="cv"><span>${a.refs[3].length} referencias</span><b>›</b></span></button>`;
    const g = gaps[i], cls = close[i] < 0 ? 'bad' : g >= 0 ? 'ok' : 'warn';
    const cov = Math.max(0, close[i]) / r.ritmo[i], pct = cov / (needSettings?.ss_weeks ?? 8);
    return `<button class="need-m ${cls}" data-need-m="${i}"><span class="mn">${m}</span><span class="gp">${needSg(g)}</span><span class="gu">${g >= 0 ? 'de sobra' : 'faltan'}: llegan ${needN(a.out[i])} de ${needN(r.need[i])}</span>
      ${needPhotos(a.refs[i], 3)}<span class="cv"><span>cierra con<b>${close[i] < 0 ? '0' : needN(close[i])} (${cov.toFixed(1).replace('.', ',')} sem)</b></span>${needGauge(cls, pct)}</span></button>`;
  }).join('');
  el.hidden = false;
  el.innerHTML = `<div class="need-hero ${tone === 'ok' ? 'ok' : ''}"><div class="need-top"><span class="need-k">Plan de compra Q4</span>
      <span class="need-seg"><button class="${needCat === 'jeans' ? 'on' : ''}" data-need="jeans">Jeans</button><button class="${needCat === 'tank_tops' ? 'on' : ''}" data-need="tank_tops">Tank tops</button></span></div>
      <p class="need-say">${say}</p></div>
    <div class="need-rail">${cards}</div>
    <div class="need-hint">Toca un mes para ver el cálculo y las referencias que llegan${a.stale ? `. ${needN(a.stale)} unds siguen "pendientes" con fecha vieja y no se cuentan` : ''}</div>
    <div class="need-sheet" id="needSheet"><div class="bg" data-need-close></div><div class="pn" id="needSheetBody"></div></div>`;
  el.querySelectorAll('[data-need]').forEach(b => b.addEventListener('click', () => { needCat = b.getAttribute('data-need'); renderNeed(); }));
  el.querySelectorAll('[data-need-m]').forEach(b => b.addEventListener('click', () => openNeedSheet(+b.getAttribute('data-need-m'))));
  el.querySelector('[data-need-close]').addEventListener('click', () => document.getElementById('needSheet').classList.remove('on'));
}
function openNeedSheet(i){
  const { plan, r, a, close } = needState();
  const body = document.getElementById('needSheetBody');
  const refs = a.refs[i].sort((x, y) => (x.d || '9') < (y.d || '9') ? -1 : 1).map(x =>
    `<div class="r ${x.risk ? 'risk' : ''}">${x.photo ? `<img src="${escapeHtml(x.photo)}" alt="" loading="lazy">` : '<i></i>'}<div>${escapeHtml(x.name)}<small>${x.d ? x.d.slice(8, 10) + '/' + x.d.slice(5, 7) : 'sin fecha'} ${x.risk ? '— sin arrancar' : (x.stage ? '— ' + x.stage : '')}</small></div><span class="q">${needN(x.q)}</span></div>`).join('') || '<div class="need-foot">Nada en producción para este mes.</div>';
  let flow = '';
  if (i < 3){
    const rows = [['Arranca con', needN(r.inv0[i])], ['Se vende según presupuesto', '− ' + needN(r.demand[i])], ['Seguridad al cierre (' + (needSettings?.ss_weeks ?? 8) + ' sem)', '+ ' + needN(r.ss[i])],
      ['A comprar', needN(r.need[i]), 'tot'], ['Llega según producción', needN(a.out[i])], ['Brecha', `<span class="${a.out[i] - r.need[i] >= 0 ? 'pos' : 'neg'}">${needSg(a.out[i] - r.need[i])}</span>`, 'tot'],
      ['Cierra con', close[i] < 0 ? '0 (faltan ' + needN(-close[i]) + ')' : needN(close[i])]];
    flow = `<div class="need-flow">${rows.map(([k, v, c]) => `<span class="${c || ''}">${k}</span><b>${v}</b>`).join('')}</div>`;
  }
  body.innerHTML = `<div class="gr"></div><h3>${NEED_M[i]}${i === 3 ? ' o después' : ''}, ${needCat === 'jeans' ? 'jeans' : 'tank tops'}</h3>
    <div class="sub">${i < 3 ? `Presupuesto ${'$' + (r.target[i] / 1e6).toFixed(1).replace('.', ',')} M de ${needCat === 'jeans' ? 'jeans' : 'tank tops'} a $${needN(plan.net_price)} por unidad` : 'Lo que el app.pipeline tiene después de diciembre'}</div>
    ${flow}<div class="need-sec">Llega en el mes</div><div class="need-refs">${refs}</div>
    <div class="need-foot">Plan vigente: ${escapeHtml(plan.version)}. Stock al ${plan.cutoff.slice(8, 10)}/${plan.cutoff.slice(5, 7)}: ${needN(plan.stock_active)} activos, ${needN(plan.stock_obsolete)} obsoletos que no cuentan.</div>`;
  document.getElementById('needSheet').classList.add('on');
}

// LUXUR Ops · fashionalytics.js
// Analytics · Jeans (Fashionalytics): el semáforo de cada jean con ventana de 30 días y lead time
// de 4 semanas (faAnalyze), categorías r1/r2/r3/sold/broken/push/sano/sobre/liquidar, la lista con
// filtros y la insignia 'Restock/Lote activo' que cruza con app.pipeline y app.batches. Carga el
// catálogo (app.catalog) y avisa con onCatalogLoaded. Los botones Restock/Lote los atiende Producción.
import { app, supabase, escapeHtml, shortNameFa, fmtMoneyShort, sizeOrderIndex, findCatalogPhoto, SUPABASE_URL, SUPABASE_ANON_KEY } from './core.js';

// Entradas de inventario detectadas en el historial de Shopify (inv-shopify → inv_restock_eventos)
let faEntradas = null;
export async function loadProductStatus(){
  const [{ data }, ev] = await Promise.all([
    supabase.from('shopify_catalog').select('products').eq('id', 1).maybeSingle(),
    supabase.from('inv_restock_eventos').select('product_title,day,unidades').order('day', { ascending: false }).limit(5000),
  ]);
  faEntradas = new Map();
  for (const r of (ev.data || [])){ const k = fjNorm(r.product_title); if (!faEntradas.has(k)) faEntradas.set(k, []); faEntradas.get(k).push(r); }
  app.catalog = (data && Array.isArray(data.products)) ? data.products : [];
  const dl = document.getElementById('catalogList');
  if (dl) dl.innerHTML = app.catalog.map(p => `<option value="${escapeHtml(p.title)}">`).join('');
  renderProductStatus();
  // El KPI "Stock actual" de Producción lee el catálogo: se le avisa por si pintó antes
  catalogListeners.forEach(fn => { try { fn(); } catch(e){ console.warn('catalog listener', e); } });
}

function fmtK(n){ return n >= 1000000 ? `$${(n/1000000).toFixed(1)}M` : `$${Math.round(n/1000)}K`; }

// === FASHIONALYTICS · spec Paulina (ventana 30d, lead time 4 semanas) ===
// Métricas por producto y por variante (talla), con cálculo de venta perdida.
// Fuentes:
//   - units30d: ShopifyQL net_items_sold nativo si disponible, fallback a órdenes
//   - units90d: ShopifyQL nativo si disponible, sino null (no se infiere)
//   - daysSincePublished: del fetchCatalog
//   - sizes[*].units30d: ShopifyQL per-variant nativo si disponible
// Sell-through: aproximación (ShopifyQL no expone starting_inventory_units públicamente)
//   ST ≈ units30d / max(1, units30d + stock_pos)  — capeado a 100%
//   broken_inv si stock_actual + units30d <= 0 (oversold roto)

const FA_SIZE_GENERIC = /^(default title|talla [úu]nica|[úu]nica|única|única talla)$/i;

function sizeIsGeneric(s){ return FA_SIZE_GENERIC.test((s || '').trim()); }

export function faAnalyze(p){
  const stockReal = p.total || 0;       // puede ser negativo
  const stockPos = Math.max(0, stockReal);
  const age = p.daysSincePublished ?? 999;
  const isNew = age < 14;

  // Rolling 30d — preferir nativo
  const u30Native = p.units30d_native ?? null;
  const u30Manual = p.units30d_manual ?? p.units30d ?? p.units7d ?? p.orders7d ?? 0;
  let u30 = u30Native ?? u30Manual;
  // Si refresh viejo (sin fields nuevos), aproximar desde orders
  let approx = (u30Native === null || u30Native === undefined);
  if (!u30 && (p.orders7d || 0) > 0) {
    u30 = Math.round((p.orders7d || 0) * 4.3);
    approx = true;
  }

  // 90d — solo si nativo disponible (sino null, no inventamos)
  const u90 = p.units90d_native ?? p.units90d ?? null;

  // Sell-through (% mensual aproximado)
  // Inventario roto: stock_actual + sold <= 0 (oversold quedó negativo después de las ventas)
  const startApprox = stockReal + u30;            // aproximación de starting_inventory
  const brokenInv = startApprox <= 0 && stockReal < 0;
  let st = null;
  if (!brokenInv) {
    const denom = Math.max(1, u30 + stockPos);
    st = Math.min(100, Math.round((u30 / denom) * 100));
  }
  // En productos nuevos (<14d), ST no es confiable
  const stConfiable = !isNew && !brokenInv && (u30 + stockPos) > 0;

  // Cobertura en meses
  const cob = u30 > 0 ? stockPos / u30 : (stockPos > 0 ? 99 : 0);

  // === Análisis por talla ===
  const allSizes = Array.isArray(p.sizes) ? p.sizes : [];
  const hasSizeCurve = allSizes.some(s => !sizeIsGeneric(s.size));
  const sizes = hasSizeCurve ? allSizes.filter(s => !sizeIsGeneric(s.size)) : [];

  // Sum sold por variante (para detectar quiebres + venta perdida)
  let totalLostUnits = 0;
  let totalLostMoney = 0;
  const variants = sizes.map(s => {
    const sold = s.units30d ?? 0;
    const ending = s.available ?? 0;
    const price = s.price ?? null;
    // ST aprox por talla: sold / (sold + max(0, ending))
    const denomV = Math.max(1, sold + Math.max(0, ending));
    const stV = Math.min(100, Math.round((sold / denomV) * 100));
    // Quiebre: ST >= 85% O ending <= 0
    const broken = (sold + Math.max(0, ending)) > 0 && (stV >= 85 || ending <= 0);

    // Venta perdida (spec sección 5)
    // windowDays: si es nuevo, días desde lanzamiento; si no, 30
    const windowDays = isNew ? Math.max(1, Math.min(age, 30)) : 30;
    let lostUnits = 0;
    if (sold > 0 && ending <= 0) {
      // starting_inv aprox = sold (si ahora está en 0, todo se vendió)
      // ó sold + ending si ending > 0 (no aplica aquí, ending<=0)
      const startingApprox = sold;
      // días con stock ≈ (starting / sold) * windowDays, capeado a windowDays
      const daysWithStock = Math.min(windowDays, Math.max(1, (startingApprox / sold) * windowDays));
      const daysOut = Math.max(0, windowDays - daysWithStock);
      const vDaily = sold / daysWithStock;
      lostUnits = vDaily * daysOut;
      // Cap de cordura: no más de 2x lo vendido
      lostUnits = Math.min(lostUnits, sold * 2);
      lostUnits = Math.max(0, Math.round(lostUnits));
    }
    const lostMoney = price ? lostUnits * price : 0;
    totalLostUnits += lostUnits;
    totalLostMoney += lostMoney;
    return { size: s.size, sold, ending, price, stV, broken, lostUnits, lostMoney };
  }).sort((a, b) => sizeOrderIndex(a.size) - sizeOrderIndex(b.size));

  const brokenSizes = variants.filter(v => v.broken);
  const hasSizeBreak = brokenSizes.length > 0;

  // === Cascada de clasificación (spec sección 3) ===
  // 0. Producto nuevo (<14d) NUNCA va a liquidar/dead
  // 1. liquidar: rolling30 <= 1 AND u90 < 5 AND age >= 14
  // 2. sold: stock <= 0
  // 3. sobre: cob > 6m O (ST<15% con stock alto) Y maduro. Si nuevo + sobrestock → push
  // 4. r1: ST >= 80%
  // 5. r2: ST 60-79%
  // 6. r3: ST 40-59% con quiebre de talla
  // 7. push: nuevo con rolling bajo, O maduro sobrestock que vale empujar
  // 8. sano: resto
  let cat = 'sano';
  let reason = '';

  if (brokenInv) {
    cat = 'broken';
    reason = 'inventario roto · oversold doble contado, corregir';
  } else if (!isNew && u30 <= 1 && (u90 ?? 999) < 5) {
    cat = 'liquidar';
    reason = `${age}d viejo · 0-1 venta 30d · <5 en 90d`;
  } else if (stockReal <= 0) {
    cat = 'sold';
    reason = u30 > 0 ? `agotado · vendía ${u30}u/mes` : 'agotado';
  } else if (cob > 6 || (st !== null && st < 15 && stockPos > 8)) {
    if (isNew) {
      cat = 'push';
      reason = `nuevo (${age}d) con arranque lento · pauta + contenido`;
    } else {
      cat = 'sobre';
      reason = cob > 99 ? 'sin ventas · stock alto' : `cobertura ${cob.toFixed(1)}m · ST ${st ?? '—'}%`;
    }
  } else if (isNew && u30 <= 3) {
    cat = 'push';
    reason = `nuevo (${age}d) · pauta para arrancar`;
  } else if (stConfiable && st >= 80) {
    cat = 'r1';
    reason = hasSizeBreak
      ? `ST ${st}% · quiebres en ${brokenSizes.map(v=>v.size).join('/')}`
      : `ST ${st}% · agotándose rápido`;
  } else if (stConfiable && st >= 60) {
    cat = 'r2';
    reason = `ST ${st}% · planear restock`;
  } else if (stConfiable && st >= 40 && hasSizeBreak) {
    cat = 'r3';
    reason = `ST ${st}% · quiebre en ${brokenSizes.map(v=>v.size).join('/')}`;
  } else {
    cat = 'sano';
    if (isNew) reason = `nuevo (${age}d) · rolling ${u30}u`;
    else if (st !== null) reason = `ST ${st}% · cob ${cob.toFixed(1)}m`;
    else reason = `rolling ${u30}u · cob ${cob.toFixed(1)}m`;
  }

  // Trend (señal complementaria, no clasifica)
  const uPrev30 = p.unitsPrev30d ?? 0;
  const uPrev7 = p.unitsPrev7d ?? p.ordersPrev7d ?? 0;
  const u7 = p.units7d ?? p.orders7d ?? 0;
  let trend30 = 0;
  if (uPrev30 > 0) trend30 = ((u30/4.3 - uPrev30) / uPrev30) * 100; // normaliza a ventana 7d para comparar
  let trend7 = 0;
  if (uPrev7 > 0) trend7 = ((u7 - uPrev7) / uPrev7) * 100;

  return {
    cat, reason, st, cob, u30, u7, u90, age, isNew,
    stock: stockPos, stockReal, brokenInv,
    variants, hasSizeBreak, brokenSizes,
    lostUnits: totalLostUnits, lostMoney: totalLostMoney,
    trend30, trend7, approx, hasSizeCurve, stConfiable,
  };
}

// Guards de "Restock urgente": evita el falso positivo cuando ST es alto pero
// la demanda absoluta es baja, O cuando el producto recién empezó a vender (demoró en salir).
// Se ejecuta DESPUÉS de calcular stats globales del catálogo.
export function faRefineUrgency(a, medianU30){
  // Piso de velocity absoluta: 40% de la mediana del catálogo, con mínimo de 5u/mes
  const MIN_URGENT = Math.max(5, Math.round(medianU30 * 0.4));

  // Promoción: AGOTADOS con buena velocidad → Restock urgente
  // Cuando algo se agotó pero vendía bien, ES candidato a restock prioritario
  // (no quedó "agotado y olvidado"). Saltamos los otros guards porque agotado
  // por demanda ES la definición de urgente.
  if (a.cat === 'sold' && a.u30 >= MIN_URGENT){
    a.cat = 'r1';
    a.reason = `agotado · vendía ${a.u30}u/mes · restock urgente`;
    return;
  }

  if (a.cat !== 'r1') return;
  // Acceleration ratio: velocidad de los últimos 7d vs promedio mensual (u30/4.3)
  const weeklyAvg = a.u30 / 4.3;
  const accelRatio = weeklyAvg > 0.2 ? (a.u7 || 0) / weeklyAvg : 0;

  // Guard 1: demanda absoluta muy baja
  if (a.u30 < MIN_URGENT){
    a.cat = 'sano';
    a.reason = `ST ${a.st}% pero solo ${a.u30}u/mes · demanda estructuralmente baja, no urgente`;
    return;
  }
  // Guard 2: se está enfriando (vendía pero ya no)
  if (accelRatio < 0.4 && (a.u7 || 0) <= 1){
    a.cat = 'sano';
    a.reason = `ST ${a.st}% pero demanda apagándose (${a.u7 || 0}u últimos 7d) · no urgente`;
    return;
  }
  // Guard 3: recién arrancó (la mayoría de ventas son recientes — demoró en salir)
  if (accelRatio > 2.5 && a.age > 21){
    a.cat = 'r2';
    a.reason = `ST ${a.st}% pero acelerando recién (${a.age}d en tienda) · incluir en curva próxima, no urgencia`;
    return;
  }
  // Pasa los guards → urgente genuino; mantenemos cat y razón originales
}

function faTrendArrow(trend30, trend7){
  const t = Math.abs(trend7) >= 20 ? trend7 : trend30;
  if (t > 50) return '<span class="fa-trend up" title="acelerando fuerte">↑↑</span>';
  if (t > 15) return '<span class="fa-trend up" title="acelerando">↑</span>';
  if (t < -50) return '<span class="fa-trend down" title="cayendo fuerte">↓↓</span>';
  if (t < -15) return '<span class="fa-trend down" title="cayendo">↓</span>';
  return '';
}

const FA_CAT_LABEL = {
  broken: 'Inv. roto',
  sold: 'Agotado',
  r1: 'Restock urgente',
  r2: 'Restock medio',
  r3: 'Restock ligero',
  push: 'Marketing push',
  sano: 'Sanos',
  sobre: 'Sobrestock',
  liquidar: 'Liquidar',
};
const FA_CAT_ORDER = ['r1','r2','r3','sold','broken','push','sano','sobre','liquidar'];
let faActiveFilter = 'r1';



export function renderProductStatus(){
  const el = document.getElementById('prodStatus');
  if (!el) return;
  try {
    _renderProductStatusInner();
  } catch (err) {
    console.error('renderProductStatus error:', err);
    el.innerHTML = `<div class="fa-empty">Error renderizando dashboard: ${(err && err.message) || 'desconocido'}<br><small style="font-size:10px;color:var(--grey)">Marketing Dept y Producción siguen funcionando. Forzá refresh para reintentar.</small></div>`;
  }
}

function _renderProductStatusInner(){
  const el = document.getElementById('prodStatus');
  const meta = document.getElementById('prodStatusMeta');
  if (!el) return;
  if (!app.catalog.length){ el.innerHTML = '<div class="fa-empty">Sin catálogo aún. Corre el refresh de Shopify.</div>'; return; }

  // Solo JEANS activos
  const isJean = t => /^JEAN[\s·\-]/i.test((t || '').trim());
  const products = app.catalog.filter(p => isJean(p.title) && ((p.total ?? 0) !== 0 || (p.units30d_native ?? p.units30d ?? p.units7d ?? p.orders7d ?? 0) > 0));
  const analyzed = products.map(p => ({ p, a: faAnalyze(p) }));
  const anyApprox = analyzed.some(x => x.a.approx);
  const hasNative = analyzed.some(x => x.p.units30d_native !== null && x.p.units30d_native !== undefined);

  // Stats globales para calibrar el piso de "Restock urgente"
  // Mediana del u30 entre productos que venden — usado como referencia de "velocidad normal"
  const u30Values = analyzed.map(x => x.a.u30).filter(v => v > 0).sort((a,b) => a-b);
  const medianU30 = u30Values.length ? u30Values[Math.floor(u30Values.length / 2)] : 5;

  // Aplicar guards anti-falso-urgente: ST alto ≠ urgencia si demanda absoluta es baja
  // o si el producto recién empezó a vender (demoró en salir, no escasez crónica)
  analyzed.forEach(x => faRefineUrgency(x.a, medianU30));

  // Conteos por categoría (después del refine)
  const counts = {};
  FA_CAT_ORDER.forEach(k => counts[k] = 0);
  analyzed.forEach(x => { counts[x.a.cat] = (counts[x.a.cat] || 0) + 1; });

  // KPI totals
  const sold30 = analyzed.reduce((s,x) => s + (x.a.u30 || 0), 0);
  const lostUnitsTotal = analyzed.reduce((s,x) => s + (x.a.lostUnits || 0), 0);
  const lostMoneyTotal = analyzed.reduce((s,x) => s + (x.a.lostMoney || 0), 0);

  // Top rolling 30d (10 productos)
  const topRolling = analyzed
    .filter(x => x.a.u30 > 0)
    .sort((a,b) => b.a.u30 - a.a.u30)
    .slice(0, 10);
  const maxTop = Math.max(1, ...topRolling.map(x => x.a.u30));

  // Mix de tallas dinámico (sum por talla / sum total) — sobre las ventas reales
  const sizeMix = {};
  let sizeMixTotal = 0;
  analyzed.forEach(({a}) => {
    a.variants.forEach(v => {
      sizeMix[v.size] = (sizeMix[v.size] || 0) + v.sold;
      sizeMixTotal += v.sold;
    });
  });
  const sizeMixPct = {};
  Object.keys(sizeMix).forEach(s => {
    sizeMixPct[s] = sizeMixTotal > 0 ? Math.round((sizeMix[s] / sizeMixTotal) * 100) : 0;
  });

  // Stock: unidades disponibles en Shopify (todas las ubicaciones), sin contar tallas en negativo
  const stockUnits = analyzed.reduce((s, x) => s + Math.max(0, x.a.stockReal || 0), 0);
  const refsConStock = analyzed.filter(x => (x.a.stockReal || 0) > 0).length;
  const sizesEnCero = analyzed.reduce((s, x) => s + x.a.variants.filter(v => v.ending <= 0).length, 0);
  if (meta) meta.textContent = `${analyzed.length} referencias${hasNative ? '' : ' · aprox. por órdenes'}`;

  // ═══ Panel útil: qué hacer con cada jean ═══
  // Grupos de decisión (sobre las categorías de faAnalyze ya refinadas)
  // Velocidad real: unidades por mes promediando la vida del producto (90 días si los tiene; si es
  // más nuevo, desde que salió). Así un jean que tardó meses en agotarse no parece "rápido" solo
  // porque sus últimas unidades salieron este mes, y uno recién lanzado no se juzga con 30 días vacíos.
  analyzed.forEach(x => { x.rate = faRitmo(x.a); x.rs = faUltimoRestock(x.p); });
  const rates = analyzed.map(x => x.rate).filter(r => r > 0).sort((a, b) => a - b);
  const medRate = rates.length ? rates[Math.floor(rates.length / 2)] : 6;
  const rapido = x => x.rate >= Math.max(6, medRate);
  const grupoDe = x => {
    // "Nuevo" también si lo acabamos de reponer: tampoco le ha dado tiempo de venderse
    const a = x.a, nuevo = a.age < 30 || (x.rs && x.rs.dias != null && x.rs.dias < 21);
    if (a.cat === 'broken') return 'revisar';
    // Éxito temprano: recién lanzado, vendiendo rápido y con menos de 4 semanas de stock → producir ya
    if (nuevo && rapido(x) && x.rate > 0 && Math.max(0, a.stockReal) / x.rate * 4.3 < 4) return 'producir';
    if (a.cat === 'liquidar') return nuevo ? 'nuevos' : 'liquidar';
    if (a.cat === 'r1' || a.cat === 'sold') return rapido(x) ? 'producir' : nuevo ? 'nuevos' : 'lentos';
    if (a.cat === 'r3' || a.lostUnits > 0) return rapido(x) ? 'tallas' : nuevo ? 'nuevos' : 'sanos';
    if (a.cat === 'r2') return rapido(x) ? 'planear' : nuevo ? 'nuevos' : 'sanos';
    if (a.cat === 'push' || a.cat === 'sobre') return nuevo ? 'nuevos' : 'empujar';
    return nuevo ? 'nuevos' : 'sanos';
  };
  analyzed.forEach(x => { x.g = grupoDe(x); x.sug = faSugerido(x.a); });
  const G = FA_GRUPOS.map(g => ({ ...g, items: analyzed.filter(x => x.g === g.k).sort((a, b) => (b.a.lostUnits - a.a.lostUnits) || (b.a.u30 - a.a.u30)) })).filter(g => g.items.length);
  if (faGrupo !== 'todos' && !G.some(g => g.k === faGrupo)) faGrupo = 'todos';
  const n = k => (G.find(g => g.k === k)?.items.length || 0);
  const lista = faGrupo === 'todos' ? G.flatMap(g => g.items) : (G.find(g => g.k === faGrupo)?.items || []);
  const sugTotal = analyzed.filter(x => x.g === 'producir' || x.g === 'tallas').reduce((t, x) => t + x.sug.total, 0);

  const frase = [`Tienes <b>${stockUnits.toLocaleString('es-CO')}</b> jeans en stock y se vendieron <b>${sold30.toLocaleString('es-CO')}</b> en 30 días.`];
  if (n('producir')) frase.push(`<em>${n('producir')} ${n('producir') === 1 ? 'hay que producirlo' : 'hay que producirlos'} ya</em>.`);
  if (lostUnitsTotal) frase.push(`Las tallas agotadas costaron <b>${lostUnitsTotal}</b> ventas (${fmtMoneyShort(lostMoneyTotal)}).`);
  if (n('empujar')) frase.push(`${n('empujar')} ${n('empujar') === 1 ? 'necesita' : 'necesitan'} pauta para moverse.`);
  if (!n('producir') && !lostUnitsTotal && !n('empujar')) frase.push('Todo va bien, nada urgente.');

  const thumbs = items => `<span class="fj-th">${items.slice(0, 4).map(x => { const im = x.p.image || findCatalogPhoto(x.p.title, x.p.gid); return im ? `<img src="${escapeHtml(im)}" alt="" loading="lazy">` : '<i></i>'; }).join('')}${items.length > 4 ? `<b>+${items.length - 4}</b>` : ''}</span>`;

  el.innerHTML = `
    <div class="rz-card fj-hero"><div class="rz-k">Jeans · qué hacer hoy</div><p class="fj-say">${frase.join(' ')}</p>
      ${sugTotal ? `<div class="rz-mini"><span>Sugerido para producir: <b>${sugTotal} unidades</b> en ${n('producir') + n('tallas')} referencias</span><span>Cada sugerido cubre 8 semanas de venta por talla (4 de producción y 4 en tienda), menos lo que ya hay</span></div>` : ''}</div>

    <div class="fj-grupos">
      <button class="rz-card fj-g ${faGrupo === 'todos' ? 'on' : ''}" data-fa-grp="todos"><span class="rz-k">Todos</span><span class="rz-dot">${analyzed.length}</span><span class="fj-gs">jeans activos</span></button>
      ${G.map(g => `<button class="rz-card fj-g ${g.tono} ${faGrupo === g.k ? 'on' : ''}" data-fa-grp="${g.k}"><span class="rz-k">${g.t}</span><span class="rz-dot">${g.items.length}</span><span class="fj-gs">${g.s}</span>${thumbs(g.items)}</button>`).join('')}
    </div>

    <div class="fj-list">${lista.length ? lista.map(x => faJeanCard(x)).join('') : '<div class="fa-empty">Nada en este grupo</div>'}</div>

    <div class="eyebrow fj-ref"><span>Referencia</span></div>
    <div class="pn-two">
    ${faTopHtml(topRolling, maxTop)}
    ${sizeMixTotal > 0 ? `<div class="fa-mix rz-card">
      <div class="fa-top-head"><span>Mix de tallas · 30 días</span><span class="fa-top-sub">% de lo vendido</span></div>
      <div class="fa-mix-bars">
        ${Object.keys(sizeMixPct).sort((a,b) => sizeOrderIndex(a) - sizeOrderIndex(b)).map(s => `
          <div class="fa-mix-bar">
            <div class="fa-mix-pct">${sizeMixPct[s]}%</div>
            <div class="fa-mix-track"><div class="fa-mix-fill" style="height:${Math.max(4, sizeMixPct[s]*1.5)}px"></div></div>
            <div class="fa-mix-label">${escapeHtml(s)}</div>
          </div>
        `).join('')}
      </div>
      <div class="fa-mix-note">Así se reparte lo que se vende: úsalo como curva para un lote nuevo.</div>
    </div>` : ''}
    </div>
    ${!hasNative ? `<div class="rail-hint">Ventas aproximadas por órdenes (Shopify no entregó las nativas en el último refresco).</div>` : ''}
  `;
}

// ── Grupos, sugerido por talla y tarjeta de cada jean ──
let faGrupo = 'todos';
const FA_GRUPOS = [
  { k: 'producir', t: 'Producir ya', s: 'se agotan y venden bien', tono: 'bad' },
  { k: 'tallas', t: 'Tallas agotadas', s: 'pierden ventas por talla', tono: 'warn' },
  { k: 'planear', t: 'Planear restock', s: 'van rápido, aún hay', tono: 'warn' },
  { k: 'nuevos', t: 'Recién lanzados o repuestos', s: 'les falta tiempo para juzgarlos', tono: '' },
  { k: 'empujar', t: 'Empujar con pauta', s: 'más de 30 días, venden poco', tono: 'rosa' },
  { k: 'lentos', t: 'Agotados lentos', s: 'tardaron en venderse: no repetir', tono: '' },
  { k: 'liquidar', t: 'Liquidar', s: 'viejos y casi sin venta', tono: '' },
  { k: 'revisar', t: 'Revisar inventario', s: 'stock negativo en Shopify', tono: '' },
  { k: 'sanos', t: 'Van bien', s: 'nada que hacer', tono: 'ok' },
];
// Último restock que llegó (Producción: restock con status 'llego'); fecha = cuando pasó a entrega
const fjFecha = iso => { if (!iso) return ''; const d = new Date(String(iso).length <= 10 ? iso + 'T12:00:00Z' : iso);
  return d.toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', year: 'numeric' }).replace('.', ''); };
const fjDias = iso => iso ? Math.max(0, Math.floor((Date.now() - new Date(String(iso).length <= 10 ? iso + 'T12:00:00-05:00' : iso).getTime()) / 864e5)) : null;
const fjNorm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').replace(/^JEAN /, '').trim();
// Lanzamiento y restocks según el historial de inventario de Shopify: la primera entrada (o la que cae
// cerca de la publicación) es el lanzamiento; las siguientes son restocks. Si no hay historial, se usa
// lo que Producción marcó como llegado.
export function faUltimoRestock(p){
  const k = fjNorm(p.title), pub = p.publishedAt || p.createdAt;
  const ev = (faEntradas && faEntradas.get(k)) || [];
  if (ev.length){
    const asc = ev.slice().sort((a, b) => a.day.localeCompare(b.day));
    const pubDia = pub ? String(pub).slice(0, 10) : null;
    const cerca = d => pubDia && Math.abs((new Date(d) - new Date(pubDia)) / 864e5) <= 10;
    let iLanz = asc.findIndex(e => cerca(e.day)); if (iLanz < 0) iLanz = 0;
    const lanz = asc[iLanz], rs = asc.slice(iLanz + 1);
    const ult = rs[rs.length - 1];
    return { fuente: 'shopify', lanzUds: lanz ? lanz.unidades : null, lanzDia: lanz ? lanz.day : null,
      ...(ult ? { fecha: ult.day, qty: ult.unidades, dias: fjDias(ult.day), veces: rs.length } : { fecha: null, dias: null, veces: 0 }) };
  }
  const rs = (app.pipeline || []).filter(e => e.entry_type === 'restock' && e.status === 'llego' && ((p.gid && e.product_gid === p.gid) || fjNorm(e.product_name) === k))
    .map(e => { const h = (e.stage_history || []).filter(x => x.stage === 'entrega').map(x => x.at).sort().pop(); return { fecha: h || e.tentative_date, qty: e.quantity }; })
    .filter(r => r.fecha).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  return rs.length ? { fuente: 'produccion', ...rs[0], dias: fjDias(rs[0].fecha), veces: rs.length } : null;
}
// Unidades al mes promediando la vida del producto
export function faRitmo(a){
  if (a.age >= 90 && a.u90 != null) return a.u90 / 3;
  if (a.age >= 30) return a.u90 != null ? Math.min(a.u30, a.u90 / (Math.min(a.age, 90) / 30)) : a.u30;
  return a.age > 0 ? a.u30 * 30 / Math.max(7, a.age) : a.u30;   // nuevo: proyecta su ritmo diario
}
// Cubrir 8 semanas de venta (4 de producción + 4 en tienda) con lo que vende cada talla
function faSugerido(a){
  const ORD = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'], oi = t => { const i = ORD.indexOf(String(t).toUpperCase()); return i < 0 ? 99 : i; };
  const por = (a.variants || []).slice().sort((x, y) => oi(x.size) - oi(y.size)).map(v => ({ t: v.size, c: Math.max(0, Math.ceil((v.sold || 0) * 2) - Math.max(0, v.ending || 0)) })).filter(x => x.c > 0);
  return { por, total: por.reduce((s, x) => s + x.c, 0) };
}
const fjAlcance = a => {
  if (!a.u30) return a.stockReal > 0 ? 'sin ventas en 30 días' : '';
  if ((a.stockReal || 0) <= 0) return 'agotado';
  const sem = a.stockReal / a.u30 * 4.3;
  return sem < 1 ? 'alcanza para días' : sem > 26 ? 'alcanza para más de 6 meses' : `alcanza para ${Math.round(sem)} ${Math.round(sem) === 1 ? 'semana' : 'semanas'}`;
};
function faJeanCard({ p, a, g, sug, rate, rs }){
  const im = p.image || findCatalogPhoto(p.title, p.gid);
  const grp = FA_GRUPOS.find(x => x.k === g) || {};
  const ORD = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'], oi = t => { const i = ORD.indexOf(String(t).toUpperCase()); return i < 0 ? 99 : i; };
  const tallas = (a.variants || []).slice().sort((x, y) => oi(x.size) - oi(y.size)).map(v => `<span class="fj-t ${v.ending <= 0 ? 'out' : v.ending <= 5 ? 'mid' : 'ok'}"><b>${escapeHtml(v.size)}</b>${Math.max(0, v.ending)}<i>${v.sold ? v.sold + ' vend.' : ''}</i></span>`).join('');
  const que = g === 'producir' || g === 'tallas' || g === 'planear'
      ? (a.age < 30 && g === 'producir' ? `<span class="fj-hit">Éxito temprano: lleva ${a.age} días y ya se está agotando.</span> ` : '') + (sug.total ? `Producir <b>${sug.total}</b>: ${sug.por.map(x => `${escapeHtml(x.t)} ${x.c}`).join(' · ')}` : 'Revisar la curva antes de producir')
    : g === 'nuevos' ? (rs && rs.dias != null && rs.dias < 21 && a.age >= 30
        ? `Se repuso hace ${rs.dias} ${rs.dias === 1 ? 'día' : 'días'}${rs.qty ? ` (${rs.qty} uds)` : ''}. Dale unas semanas antes de decidir pauta o más producción.`
        : `Lleva ${a.age} ${a.age === 1 ? 'día' : 'días'} y va a ~${Math.max(0, Math.round(rate / 4.3 * 10) / 10)} por semana. Espera a que cumpla 30 días antes de decidir.`)
    : g === 'lentos' ? `Se agotó, pero tardó en venderse (~${Math.round(rate)} al mes en promedio). No vale la pena repetirlo igual.`
    : g === 'empujar' ? `Lleva más de 30 días y tiene stock de sobra. Pauta y contenido para moverlo.`
    : g === 'liquidar' ? `Lleva ${a.age} días y casi no se vende: descuento, bundle o sacarlo.`
    : g === 'revisar' ? 'Shopify tiene stock negativo: hacer conteo y corregir.'
    : 'Va bien. Nada que hacer por ahora.';
  return `<div class="rz-card fj-card">
    <div class="fj-top">${im ? `<img src="${escapeHtml(im)}" alt="" loading="lazy">` : '<span class="fj-noimg"></span>'}
      <div class="fj-bd"><i class="rz-badge ${grp.tono === 'bad' ? 'bad' : grp.tono === 'warn' ? 'warn' : grp.tono === 'ok' ? 'hot' : ''}">${grp.t || ''}</i>${a.isNew ? '<i class="rz-badge">Nuevo</i>' : ''}
        <div class="fj-n">${escapeHtml(shortNameFa(p.title))} ${faTrendArrow(a.trend30, a.trend7)}</div>
        <div class="fj-l">Vende <b>~${Math.round(rate)}</b> al mes${a.age < 90 && a.age < 999 ? ` · lleva ${a.age} días` : ''} · quedan <b>${Math.max(0, a.stockReal)}</b> · ${fjAlcance({ ...a, u30: rate })}</div></div></div>
    <div class="fj-fechas"><span><i>Lanzado</i>${fjFecha(p.publishedAt || p.createdAt) || '—'}${rs && rs.lanzUds ? ` · ${rs.lanzUds} uds` : ''}${a.age < 999 ? ` <small>hace ${a.age} ${a.age === 1 ? 'día' : 'días'}</small>` : ''}</span>
      <span><i>Último restock</i>${rs && rs.fecha ? `${fjFecha(rs.fecha)}${rs.qty ? ` · ${rs.qty} uds` : ''} <small>hace ${rs.dias} ${rs.dias === 1 ? 'día' : 'días'}${rs.veces > 1 ? ` · ${rs.veces} restocks` : ''}</small>` : 'Sin restock'}</span></div>
    <div class="fj-ts">${tallas}</div>
    ${a.lostUnits > 0 ? `<div class="fj-lost">Se perdieron ~${a.lostUnits} ventas${a.lostMoney ? ` (${fmtMoneyShort(a.lostMoney)})` : ''} por tallas agotadas</div>` : ''}
    <div class="fj-que">${que}</div>
    ${['producir', 'tallas', 'planear'].includes(g) ? renderFaProdAction(p) : ''}
  </div>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-fa-grp]'); if (!b) return;
  faGrupo = b.getAttribute('data-fa-grp'); renderProductStatus();
  document.querySelector('.fj-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});


// ═══ Top jeans por fechas, como los reportes de Shopify ═══
// "30 días" sale del catálogo (ya cargado); los demás periodos se piden a la función top-ventas
// (ShopifyQL sobre ventas netas) y se guardan mientras la app esté abierta.
// Por canal (Online, Tienda física, Chat) siempre sale de top-ventas, que trae el reparto de cada
// jean con los mismos canales del Semáforo (chat = whatsapp: draft orders, Shopify Mobile, conectores).
export const FA_TOP_OPTS = [['hoy', 'Hoy'], ['ayer', 'Ayer'], ['semana', 'Semana a la fecha'], ['d7', '7 días'], ['d30', '30 días'], ['mes', 'Este mes'], ['mesp', 'Mes pasado'], ['custom', 'Elegir fechas']];
export const FA_TOP_CH = [['todos', 'Todos'], ['online', 'Online'], ['tienda', 'Tienda física'], ['whatsapp', 'Chat']];
export const faTopChLbl = c => (FA_TOP_CH.find(x => x[0] === c) || FA_TOP_CH[0])[1];
// "…se vendieron online / en tienda física / por chat"
export const faTopDonde = c => ({ online: ' online', tienda: ' en tienda física', whatsapp: ' por chat' }[c] || '');
const faTop = { key: 'd30', canal: 'todos', desde: null, hasta: null, loading: false, err: null };
const bogISO = (off = 0) => new Date(Date.now() - 5 * 3600e3 + off * 864e5).toISOString().slice(0, 10);
export function faTopRange(k, custom = faTop){
  const t = bogISO(0), m0 = t.slice(0, 8) + '01';
  const prevEnd = new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1, 0)).toISOString().slice(0, 10);
  if (k === 'hoy') return [t, t];
  if (k === 'ayer') return [bogISO(-1), bogISO(-1)];
  if (k === 'semana'){ const dow = (new Date(t + 'T12:00:00Z').getUTCDay() + 6) % 7; return [bogISO(-dow), t]; }
  if (k === 'd7') return [bogISO(-6), t];
  if (k === 'mes') return [m0, t];
  if (k === 'mesp') return [prevEnd.slice(0, 8) + '01', prevEnd];
  if (k === 'custom') return [custom.desde || bogISO(-6), custom.hasta || t];
  return [bogISO(-29), t];
}
// Más vendidos entre dos fechas (lo comparten este panel, el resumen y los paneles de canal). Se
// guarda en memoria con todos los productos; si el periodo llega a hoy, se vuelve a pedir a los 10 min.
const topCache = {};
const esJean = x => /^JEAN[\s·\-]/i.test(String(x.titulo || '').trim());
const topVigente = (d, h) => { const c = topCache[d + '|' + h]; return !!c && (h < bogISO(0) || Date.now() - c.at < 600_000); };
async function fetchVentas(d, h){
  const k = d + '|' + h; if (topVigente(d, h)) return topCache[k];
  const { data: s } = await supabase.auth.getSession();
  const call = (fn, body) => fetch(SUPABASE_URL + '/functions/v1/' + fn, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + (s?.session?.access_token || '') }, body: JSON.stringify(body) });
  let porCanal = true;
  let r = await call('top-ventas', { desde: d, hasta: h }).catch(() => null);
  // Si top-ventas no responde, el total sigue saliendo de inv-shopify (sin reparto por canal)
  if (!r || !r.ok){ porCanal = false; r = await call('inv-shopify', { action: 'top', desde: d, hasta: h }); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'no se pudo consultar Shopify');
  return (topCache[k] = { rows: j.rows || [], porCanal, at: Date.now() });
}
export async function faFetchTop(d, h){ return (await fetchVentas(d, h)).rows.filter(esJean); }
export const faTopCached = (d, h) => topCache[d + '|' + h]?.rows.filter(esJean);
// Todos los productos (jeans, tops, bodys…) que vendió un canal entre dos fechas, por unidades
export async function faFetchCanal(d, h, canal){
  const c = await fetchVentas(d, h);
  if (!c.porCanal){ delete topCache[d + '|' + h]; throw new Error('Shopify no respondió por canal, intenta de nuevo'); }
  return deCanal(c.rows, canal);
}
const deCanal = (rows, canal) => rows.map(x => ({ titulo: x.titulo, unidades: x.canales?.[canal]?.u || 0, ventas: x.canales?.[canal]?.v || 0 }))
  .filter(x => x.unidades > 0).sort((a, b) => b.unidades - a.unidades || b.ventas - a.ventas);
// Filas de un periodo ya consultado, para todos los canales o uno solo (ordenadas por unidades)
export function faTopRows(d, h, canal = 'todos'){
  const rows = faTopCached(d, h) || [];
  if (canal === 'todos') return rows;
  return deCanal(rows, canal);
}
// ¿Hace falta ir a Shopify? "30 días" de todos los canales sale del catálogo
export const faTopNeedsFetch = (key, canal, d, h) => !(key === 'd30' && canal === 'todos') && !topVigente(d, h);
async function faLoadTop(){
  const [d, h] = faTopRange(faTop.key);
  if (!faTopNeedsFetch(faTop.key, faTop.canal, d, h)) return renderProductStatus();
  faTop.loading = true; faTop.err = null; renderProductStatus();
  try { await faFetchTop(d, h); } catch (e){ faTop.err = e.message || String(e); }
  faTop.loading = false; renderProductStatus();
}
export const fmtRango = (d, h) => { const f = x => { const [y, m, dd] = x.split('-'); return `${+dd} ${['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'][+m - 1]}`; }; return d === h ? f(d) : `${f(d)} – ${f(h)}`; };
function faTopHtml(topRolling, maxTop){
  const [d, h] = faTopRange(faTop.key);
  let rows;
  if (faTop.key === 'd30' && faTop.canal === 'todos') rows = topRolling.map(x => ({ n: shortNameFa(x.p.title), u: x.a.u30, v: null }));
  else rows = faTopRows(d, h, faTop.canal).slice(0, 15).map(x => ({ n: shortNameFa(x.titulo), u: x.unidades, v: x.ventas }));
  const max = Math.max(1, ...rows.map(r => r.u));
  const tot = rows.reduce((a, r) => a + r.u, 0);
  const body = faTop.loading ? '<div class="fa-empty">Consultando Shopify…</div>'
    : faTop.err ? `<div class="fa-empty">No se pudo traer: ${escapeHtml(faTop.err)}</div>`
    : !rows.length ? `<div class="fa-empty">No se vendieron jeans en ese periodo${faTopDonde(faTop.canal)}</div>`
    : rows.map(r => `<div class="fa-bar-row">
        <div class="fa-bar-name">${escapeHtml(r.n)}</div>
        <div class="fa-bar-track"><div class="fa-bar-fill" style="width:${Math.round(r.u / max * 100)}%"></div></div>
        <div class="fa-bar-val">${r.u}${r.v ? `<small>${fmtMoneyShort(r.v)}</small>` : ''}</div></div>`).join('');
  return `<div class="fa-top rz-card">
      <div class="fa-top-head"><span>Top jeans${faTop.canal === 'todos' ? '' : ' · ' + faTopChLbl(faTop.canal)}</span><span class="fa-top-sub">${fmtRango(d, h)}${rows.length && !faTop.loading ? ` · ${tot} uds` : ''}</span></div>
      <div class="sm-seg fa-top-per fa-top-ch" role="tablist" aria-label="Canal">${FA_TOP_CH.map(([k, l]) => `<button role="tab" aria-selected="${k === faTop.canal}" class="${k === faTop.canal ? 'on' : ''}" data-fa-top-ch="${k}">${l}</button>`).join('')}</div>
      <div class="sm-seg fa-top-per">${FA_TOP_OPTS.map(([k, l]) => `<button class="${k === faTop.key ? 'on' : ''}" data-fa-top="${k}">${l}</button>`).join('')}</div>
      ${faTop.key === 'custom' ? `<div class="fa-top-fechas"><label>Desde<input type="date" id="faTopDesde" value="${d}" max="${bogISO(0)}"></label><label>Hasta<input type="date" id="faTopHasta" value="${h}" max="${bogISO(0)}"></label></div>` : ''}
      ${body}
    </div>`;
}
document.addEventListener('click', e => {
  const c = e.target.closest('[data-fa-top-ch]');
  if (c){ faTop.canal = c.getAttribute('data-fa-top-ch'); faTop.err = null; return faLoadTop(); }
  const b = e.target.closest('[data-fa-top]'); if (!b) return;
  faTop.key = b.getAttribute('data-fa-top'); faLoadTop();
});
document.addEventListener('change', e => {
  if (e.target.id !== 'faTopDesde' && e.target.id !== 'faTopHasta') return;
  const d = document.getElementById('faTopDesde').value, h = document.getElementById('faTopHasta').value;
  if (!d || !h) return;
  faTop.desde = d <= h ? d : h; faTop.hasta = d <= h ? h : d; faLoadTop();
});

// Filter chip handler
document.addEventListener('click', e => {
  const chip = e.target.closest('[data-fa-filter]');
  if (!chip) return;
  faActiveFilter = chip.getAttribute('data-fa-filter');
  renderProductStatus();
});

// === Helpers para detectar restock/lote ya activo ===
const PROD_STAGE_LABEL = {
  pre: 'en Pre (muestra)', corte: 'en Corte', proceso: 'en Proceso', confeccion: 'en Confección',
  lavanderia: 'en Lavandería', terminacion: 'en Terminación', entrega: '✓ entregado',
};
const PROD_NEXT_STAGE_LABEL = {
  null: 'en Pre · muestra', undefined: 'en Pre · muestra',
  pre: 'en Corte',
  corte: 'en Confección', confeccion: 'en Proceso/Lavandería',
  proceso: 'en Lavandería', lavanderia: 'en Terminación',
  terminacion: 'en Entrega', entrega: '✓ entregado',
};
export function faFindActive(p){
  if (!p) return null;
  // 1) Standalone entry (matching gid o nombre exacto), restock pendiente
  const standalone = app.pipeline.find(e =>
    !e.batch_id &&
    (e.product_gid === p.gid || (e.product_name && e.product_name.toLowerCase() === (p.title || '').toLowerCase())) &&
    e.entry_type === 'restock' &&
    e.status !== 'llego' && e.stage !== 'entrega'
  );
  if (standalone) return { kind: 'restock', entry: standalone };
  // 2) Lote (matching nombre)
  const batch = app.batches.find(b =>
    b.name && b.name.toLowerCase() === (p.title || '').toLowerCase() &&
    b.batch_stage !== 'entrega'
  );
  if (batch) return { kind: 'batch', batch };
  return null;
}
function renderFaProdAction(p){
  const active = faFindActive(p);
  if (active){
    let label, qty, stageLabel;
    if (active.kind === 'batch'){
      label = 'Lote activo';
      qty = active.batch.total_quantity;
      stageLabel = PROD_NEXT_STAGE_LABEL[active.batch.batch_stage];
    } else {
      label = 'Restock activo';
      qty = active.entry.quantity;
      stageLabel = PROD_NEXT_STAGE_LABEL[active.entry.stage];
    }
    const bits = [`<b>${label}</b>`];
    if (qty) bits.push(`${qty}u`);
    if (stageLabel) bits.push(stageLabel);
    const jumpKind = active.kind === 'batch' ? 'batch' : 'entry';
    const jumpId = active.kind === 'batch' ? active.batch.id : active.entry.id;
    return `<div class="fa-active-badge" data-fa-jump-prod="1" data-fa-jump-kind="${jumpKind}" data-fa-jump-id="${jumpId}" title="Ir a Producción">✓ ${bits.join(' · ')}</div>`;
  }
  return `<div class="fa-actions">
    <button class="fa-act-btn" data-fa-action="restock" data-fa-product-gid="${escapeHtml(p.gid || '')}">+ Restock</button>
    <button class="fa-act-btn batch" data-fa-action="batch" data-fa-product-gid="${escapeHtml(p.gid || '')}">+ Lote</button>
  </div>`;
}

// Click en badge "Restock activo" → ir a Producción con su desglose abierto

// Producción vuelve a pintar su KPI de stock cuando llega el catálogo
const catalogListeners = [];
export function onCatalogLoaded(fn){ catalogListeners.push(fn); }

// Cuando llega Producción (restocks), redibujar Jeans para mostrar el último restock
window.addEventListener('pipeline-loaded', () => { if (app.catalog.length) renderProductStatus(); });

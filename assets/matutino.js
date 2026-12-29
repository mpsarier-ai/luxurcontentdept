// LUXUR Ops · matutino.js — Resumen matutino, uno por persona (dic 2026)
// Una sola pantalla para las 5 am: qué decidir hoy, su día, cómo cerró ayer, los jeans que se van a
// agotar, la web y el equipo. Estética de Analytics (tarjetas .rz, números de puntos).
//
// Dos fuentes:
//  · Las cifras se calculan aquí, en vivo y con los permisos de quien mira, sobre días CERRADOS (hasta
//    ayer): sales_channel_daily, budget_daily, store_funnel_daily, top-ventas (ShopifyQL), medellin_stock,
//    pipeline_abierto y calendar_pieces. Si la tarea de la mañana falla, las cifras igual están.
//  · La lectura (titular, 3 decisiones, agenda, correo, resuelto) la escribe la tarea "Resumen matutino"
//    del Claude de cada persona en resumen_personal (una fila por día y por correo). Tiene agenda y
//    correo personales: cada quien lee solo su fila (RLS por dueño + permiso 'resumen'), y la sección
//    solo se ofrece con ese permiso. Para quien lo tiene, es la pantalla con la que abre la app.
import { app, supabase, team, canonicalEmail, hasPerm, escapeHtml, shortNameFa, findCatalogPhoto, sizeOrderIndex, DOW_ABBR } from './core.js';
import { smLoad } from './analytics.js';
import { onCatalogLoaded, faFetchTop } from './fashionalytics.js';
import { storeReady, visitasDelDia } from './tienda-stats.js';
import { showHubSection } from './nav.js';

const MES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const DOWF = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
const CH = [['tienda', 'Tienda'], ['online', 'Online'], ['whatsapp', 'WhatsApp'], ['falabella', 'Falabella']];
const DIAS_ROJO = 7, DIAS_AMARILLO = 21;   // días que alcanza el stock de Medellín al ritmo de la semana

const hoyISO = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const mas = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const D = iso => new Date(iso + 'T12:00:00Z');
const dowN = iso => DOWF[D(iso).getUTCDay()];
const largo = iso => `${dowN(iso)} ${+iso.slice(8)} de ${MES[+iso.slice(5, 7) - 1]}`;
const corto = iso => `${+iso.slice(8)} ${MES[+iso.slice(5, 7) - 1].slice(0, 3)}`;
const hora12 = d => { const h = d.getUTCHours(); return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`; };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const sum = a => a.reduce((x, y) => x + (+y || 0), 0);
const vals = o => sum(Object.values(o || {}));
const mill = v => { const a = Math.abs(v || 0); return (v < 0 ? '−' : '') + (a >= 1e6 ? '$' + (a / 1e6).toFixed(1).replace('.', ',') + 'M' : '$' + Math.round(a / 1e3) + 'K'); };
const num = v => Math.round(v || 0).toLocaleString('es-CO');
const pct = (a, b) => b ? Math.floor(a / b * 100) : null;
const dec1 = v => v.toFixed(1).replace('.', ',');
const estado = r => r == null ? 'sin' : r >= 1 ? 'ok' : r >= .9 ? 'warn' : 'bad';
const lista = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1];
// Texto escrito por la tarea: se escapa siempre; **negrita** es lo único que se interpreta
const rico = s => escapeHtml(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
const cambio = (a, b) => b ? Math.round((a - b) / b * 100) : null;
const flecha = c => c == null ? '' : `<i class="rz-tag ${c >= 0 ? 'ok' : 'bad'}">${c >= 0 ? '↗ +' : '↘ −'}${Math.abs(c)} %</i>`;

let modelo = null, pintadoAt = 0, cargando = null;

export function renderMatutino(force){
  const el = document.getElementById('mtBody'); if (!el) return Promise.resolve();
  if (!hasPerm('resumen')){ el.innerHTML = '<div class="fa-empty">Este resumen es personal y tu usuario no lo tiene activo.</div>'; return Promise.resolve(); }
  if (cargando) return cargando;
  if (!force && modelo && modelo.dia === hoyISO() && Date.now() - pintadoAt < 300_000) return Promise.resolve();
  cargando = cargar(hoyISO()).then(m => { modelo = m; pintadoAt = Date.now(); el.innerHTML = matutinoHtml(m); })
    .catch(e => { console.warn('matutino', e); el.innerHTML = '<div class="fa-empty">No se pudo armar el resumen. Revisa la conexión y vuelve a entrar.</div>'; })
    .finally(() => { cargando = null; });
  return cargando;
}

async function cargar(dia){
  const ay = mas(dia, -1), d7 = mas(dia, -7), d14 = mas(dia, -14);
  const meses = [...new Set([d14.slice(0, 7), ay.slice(0, 7), dia.slice(0, 7)])];
  const [ms, fn, lec, cals] = await Promise.all([
    Promise.all(meses.map(m => smLoad(m, true))),
    supabase.from('store_funnel_daily').select('day,sessions,carts,checkouts,purchases').gte('day', d14).lte('day', ay),
    supabase.from('resumen_personal').select('dia,lectura,lectura_at').eq('dia', dia).maybeSingle(),
    supabase.from('calendars').select('id,start_date,end_date').lte('start_date', dia).gte('end_date', ay),
  ]);
  const dias = ms.flatMap(m => m.days);
  const [productos, piezas, porAprobar] = await Promise.all([
    cargarJeans(dia, d14, d7, ay), cargarPiezas(cals.data || [], ay, dia),
    supabase.from('calendar_pieces').select('id,calendars!inner(status)').eq('status', 'listo').eq('approved', false).eq('calendars.status', 'active').then(r => (r.data || []).length, () => 0),
  ]);
  await Promise.race([storeReady, new Promise(r => setTimeout(r, 6000))]);
  const visitas = {}; for (let i = 1; i <= 14; i++){ const k = mas(dia, -i), v = visitasDelDia(k); if (v) visitas[k] = v; }
  return armarModelo({ dia, dias, embudo: fn.data || [], visitas, productos, piezas, porAprobar, lectura: lec.data?.lectura || null, lecturaAt: lec.data?.lectura_at || null });
}

// Unidades de los 7 días cerrados y los 7 anteriores, tal como las reporta Shopify; stock y tallas de
// Medellín, que es de donde despacha la web; y lo que viene en producción de esa misma referencia.
async function cargarJeans(dia, d14, d7, ay){
  let act = [], prev = [], fuente = 'shopify';
  try { [act, prev] = await Promise.all([faFetchTop(d7, ay), faFetchTop(d14, mas(d7, -1))]); }
  catch (e){
    console.warn('matutino jeans', e); fuente = 'catalogo';
    act = (app.catalog || []).filter(p => /^JEAN[\s·\-]/i.test(p.title || '') && p.units7d > 0).map(p => ({ titulo: p.title, unidades: p.units7d, ventas: null })).sort((a, b) => b.unidades - a.unidades);
    prev = (app.catalog || []).map(p => ({ titulo: p.title, unidades: p.unitsPrev7d || 0 }));
  }
  const top = act.filter(x => x.unidades > 0).slice(0, 8);
  const cat = new Map((app.catalog || []).map(p => [p.title, p])), pv = new Map(prev.map(x => [x.titulo, x.unidades]));
  const gids = top.map(x => cat.get(x.titulo)?.gid).filter(Boolean);
  const [st, pa] = gids.length ? await Promise.all([
    supabase.from('medellin_stock').select('product_gid,size,available').in('product_gid', gids),
    supabase.from('pipeline_abierto').select('product_gid,quantity,tentative_date,stage,vencida').in('product_gid', gids),
  ]) : [{ data: [] }, { data: [] }];
  return { fuente, lista: top.map(x => {
    const p = cat.get(x.titulo), g = p?.gid;
    const tallas = (st.data || []).filter(r => r.product_gid === g).map(r => ({ s: r.size, n: r.available })).sort((a, b) => sizeOrderIndex(a.s) - sizeOrderIndex(b.s));
    const vienen = (pa.data || []).filter(r => r.product_gid === g && r.stage !== 'entrega' && !r.vencida && r.tentative_date >= dia);
    return { titulo: x.titulo, u: x.unidades, prev: pv.get(x.titulo) || 0, img: p?.image || findCatalogPhoto(x.titulo, g), tallas, conStock: tallas.length > 0,
      viene: vienen.length ? { q: sum(vienen.map(r => r.quantity)), fecha: vienen.map(r => r.tentative_date).sort()[0] } : null };
  }) };
}

async function cargarPiezas(cals, ay, dia){
  if (!cals.length) return [];
  const clave = iso => `${DOW_ABBR[D(iso).getUTCDay()]} ${+iso.slice(8)}`;
  const { data } = await supabase.from('calendar_pieces').select('calendar_id,day,type,title,assignee,status,approved,position').in('calendar_id', cals.map(c => c.id)).in('day', [clave(ay), clave(dia)]).order('position');
  const cal = new Map(cals.map(c => [c.id, c]));
  const de = p => { const c = cal.get(p.calendar_id); return [ay, dia].find(d => clave(d) === p.day && d >= c.start_date && d <= c.end_date); };
  return (data || []).map(p => ({ fecha: de(p), quien: team.list.find(t => t.email === canonicalEmail(p.assignee))?.name?.split(' ')[0] || 'Sin dueño', tipo: p.type, titulo: p.title, lista: p.status === 'listo' || !!p.approved })).filter(p => p.fecha);
}

// Pura: de las filas crudas a lo que se pinta (la usan la app, la prueba y la vista previa)
export function armarModelo({ dia, dias, embudo, visitas, productos, piezas, porAprobar, lectura, lecturaAt }){
  const ay = mas(dia, -1), d7 = mas(dia, -7), d14 = mas(dia, -14), m0 = ay.slice(0, 7);
  const idx = new Map(dias.map(x => [x.day, x]));
  const entre = (a, b) => dias.filter(x => x.day >= a && x.day <= b).sort((p, q) => p.day.localeCompare(q.day));
  const tot = xs => ({ v: sum(xs.map(x => vals(x.sold))), m: sum(xs.map(x => vals(x.goal))), o: sum(xs.map(x => vals(x.orders))), u: sum(xs.map(x => vals(x.soldU))) });
  const S = entre(d7, ay), P = entre(d14, mas(d7, -1)), mesDias = dias.filter(x => x.day.slice(0, 7) === m0).sort((p, q) => p.day.localeCompare(q.day));
  const canales = CH.map(([c, l]) => {
    const f = xs => sum(xs.map(x => x.sold[c])), g = xs => sum(xs.map(x => x.goal[c]));
    return { c, l, v: f(S), prev: f(P), m: g(S), o: sum(S.map(x => x.orders[c])), pts: [...P, ...S].map(x => +(x.sold[c] || 0)) };
  }).filter(x => x.v || x.prev || x.m);
  const emb = (a, b) => { const r = embudo.filter(x => x.day >= a && x.day <= b); return { sesiones: sum(r.map(x => x.sessions)), carritos: sum(r.map(x => x.carts)), pagos: sum(r.map(x => x.checkouts)), compras: sum(r.map(x => x.purchases)), dias: r.length }; };
  const tienda = xs => { const c = xs.filter(x => visitas[x.day]); return { visitas: sum(c.map(x => visitas[x.day])), ventas: sum(c.map(x => x.orders.tienda)), dias: c.length }; };
  const porPersona = f => { const m = new Map(); piezas.filter(p => p.fecha === f).forEach(p => { const r = m.get(p.quien) || { quien: p.quien, total: 0, listas: 0, faltan: [] }; r.total++; if (p.lista) r.listas++; else r.faltan.push(p); m.set(p.quien, r); }); return m; };
  const eqA = porPersona(ay), eqH = porPersona(dia);
  return {
    dia, ay, d7, d14,
    ayer: { ...tot(idx.has(ay) ? [idx.get(ay)] : []), evento: idx.get(ay)?.event || null },
    hoy: { m: vals(idx.get(dia)?.goal), evento: idx.get(dia)?.event || null },
    semana: tot(S), previa: tot(P), canales,
    mes: { nombre: MES[+m0.slice(5) - 1], ...tot(mesDias.filter(x => x.day <= ay)), meta: tot(mesDias).m, dias: mesDias.map(x => ({ d: x.day, v: vals(x.sold), m: vals(x.goal) })) },
    jeans: { fuente: productos.fuente, lista: productos.lista.map(j => { const n = sum(j.tallas.map(t => Math.max(0, t.n))); return { ...j, stock: j.conStock ? n : null, cubre: j.conStock ? (n ? Math.floor(n / (j.u / 7)) : 0) : null, cero: j.tallas.filter(t => t.n <= 0).map(t => t.s) }; }) },
    web: { act: emb(d7, ay), prev: emb(d14, mas(d7, -1)) }, tienda: { act: tienda(S), prev: tienda(P) },
    equipo: [...new Set([...eqA.keys(), ...eqH.keys()])].sort().map(q => ({ quien: q, ayer: eqA.get(q) || null, hoy: eqH.get(q) || null })), porAprobar,
    lectura, lecturaAt,
  };
}

const secc = (t, p, body, extra = '') => `<div class="rz-sec mt-full"><div class="rz-sec-h"><div><h3>${t}</h3>${p ? `<p>${p}</p>` : ''}</div>${extra}</div>${body}</div>`;
const ir = (k, l) => `<button class="rz-all" data-mt-ir="${k}">${l}</button>`;

export function matutinoHtml(m){
  const L = m.lectura, rA = m.ayer.m ? m.ayer.v / m.ayer.m : null, eA = estado(rA), rM = m.mes.m ? m.mes.v / m.mes.m : null;
  const titular = L?.titular ? rico(L.titular) : `Ayer vendiste <b>${mill(m.ayer.v)}</b>${rA != null ? `, el <b>${pct(m.ayer.v, m.ayer.m)} %</b> de la meta` : ''}`;
  const maxD = Math.max(1, ...m.mes.dias.map(x => Math.max(x.v, x.m)));
  const cS = cambio(m.semana.v, m.previa.v);

  const head = `<div class="rz-card rz-head mt-head">
      <div class="rz-k">${cap(largo(m.dia))}</div>
      <h2 class="rz-h">${titular}</h2>
      <div class="mt-hoy"><span class="rz-dot">${m.hoy.m ? mill(m.hoy.m) : '—'}</span><span>${m.hoy.m ? 'es la meta de hoy' : 'Hoy no tiene meta cargada'}${m.hoy.evento ? `<small>${escapeHtml(m.hoy.evento)}</small>` : ''}</span></div>
      <div class="rz-strip" role="img" aria-label="Venta de cada día de ${m.mes.nombre} contra su meta">
        ${m.mes.dias.map(x => { const st = x.d > m.ay ? 'fut' : x.d === m.ay ? 'hoy' : estado(x.m ? x.v / x.m : null); return `<span class="d ${st}" title="${dowN(x.d).slice(0, 3)} ${+x.d.slice(8)}: ${mill(x.v)} de ${mill(x.m)}"><i style="height:${Math.max(6, Math.round(x.v / maxD * 60))}px"></i><b></b></span>`; }).join('')}
        <span class="lbl a">${m.mes.nombre.slice(0, 3)} 1</span><span class="lbl b">${m.mes.nombre.slice(0, 3)} ${m.mes.dias.length}</span>
      </div></div>`;

  const decisiones = L?.decisiones?.length ? secc('Las 3 decisiones de hoy', '', `<div class="mt-dec">${L.decisiones.slice(0, 3).map((d, i) => `<div class="rz-card mt-d ${i ? '' : 'dark'}">
        <span class="rz-dot">${i + 1}</span><b>${rico(d.titulo)}</b><p>${rico(d.porque)}</p>${IR[d.ir] ? `<button class="mt-ir" data-mt-ir="${d.ir}">${IR[d.ir]} →</button>` : ''}</div>`).join('')}</div>`)
    : `<div class="rz-sec mt-full"><div class="rz-card mt-espera"><b>Las 3 decisiones de hoy no han llegado</b><p>Se escriben a las 5 a. m. con tu agenda y tu correo. Las cifras de abajo ya están al día.</p></div></div>`;

  const fila = (h, t, d) => `<div class="mt-row"><span class="h">${escapeHtml(h || '')}</span><span><b>${rico(t)}</b>${d ? `<small>${rico(d)}</small>` : ''}</span></div>`;
  const agenda = L ? `<div class="rz-card mt-c6"><div class="rz-k">Tu día</div>${(L.agenda || []).length ? L.agenda.map(a => fila(a.hora, a.titulo, a.nota)).join('') : '<p class="mt-nada">No tienes nada en la agenda.</p>'}</div>` : '';
  const atencion = L ? `<div class="rz-card mt-c6 mt-rosa"><div class="rz-k">Necesita tu atención</div>${(L.atencion || []).length ? L.atencion.map(a => fila(a.cuando, a.titulo, a.detalle)).join('') : '<p class="mt-nada">Nada del correo te está esperando.</p>'}</div>` : '';

  const ayer = `<div class="rz-card rz-grad ${eA} mt-c4 rz-go" data-mt-ir="fashionalytics" role="button" tabindex="0"><div class="rz-k">Ayer, ${dowN(m.ay)} ${+m.ay.slice(8)}</div>
      <span class="rz-dot huge">${rA == null ? mill(m.ayer.v) : pct(m.ayer.v, m.ayer.m)}</span><div class="rz-sub">${rA == null ? 'vendidos, sin meta cargada' : `% de la meta, ${mill(m.ayer.v)} de ${mill(m.ayer.m)}`}</div></div>`;
  const semana = `<div class="rz-card mt-c4"><div class="rz-k">7 días, del ${corto(m.d7)} al ${corto(m.ay)}</div><span class="rz-dot big">${mill(m.semana.v)}</span>
      <div class="rz-sub">${flecha(cS)} contra ${mill(m.previa.v)} de los 7 anteriores</div>
      <div class="rz-mini"><span><b>${m.semana.o}</b> pedidos, antes ${m.previa.o}</span><span><b>${m.semana.u}</b> prendas, antes ${m.previa.u}</span></div></div>`;
  const falta = m.mes.meta - m.mes.v;
  const mes = `<div class="rz-card mt-c4"><div class="rz-k">${cap(m.mes.nombre)} hasta ayer</div><span class="rz-dot big">${rM == null ? mill(m.mes.v) : pct(m.mes.v, m.mes.m) + '%'}</span>
      <div class="rz-sub">${rM == null ? 'vendidos, este mes no tiene meta cargada' : `${mill(m.mes.v)} de ${mill(m.mes.m)} que pedía la meta`}</div>
      ${m.mes.meta ? `<div class="rz-prog"><i style="width:${Math.min(100, pct(m.mes.v, m.mes.meta))}%"></i></div><div class="rz-mini"><span>${falta > 0 ? `Faltan <b>${mill(falta)}</b> para la meta del mes, ${mill(m.mes.meta)}` : `La meta del mes, ${mill(m.mes.meta)}, <b>ya está cumplida</b>`}</span></div>` : ''}</div>`;
  const canales = secc('Por canal', `7 días contra los 7 anteriores`, `<div class="rz-tiles">${m.canales.map(c => `<div class="rz-card rz-tile"><div class="rz-tile-h">${c.l}${flecha(cambio(c.v, c.prev))}</div><span class="rz-dot">${mill(c.v)}</span><div class="rz-sub">${c.o} ${c.o === 1 ? 'pedido' : 'pedidos'}, ${c.prev ? `antes ${mill(c.prev)}` : 'antes nada'}</div>${spark(c.pts)}</div>`).join('')}</div>`, ir('fashionalytics', 'Ver Analytics'));

  const corta = m.jeans.lista.filter(j => j.cubre != null && j.cubre <= DIAS_ROJO);
  const jeans = secc('Qué se vende y cuánto alcanza', `${corta.length ? `${corta.length === 1 ? 'Uno se acaba' : corta.length + ' se acaban'} en una semana o menos. ` : ''}${m.jeans.fuente === 'shopify' ? 'Vendido en 7 días' : 'Vendido en 7 días, contando hoy'} y stock de Medellín`,
    m.jeans.lista.length ? `<div class="rz-tiles rz-prods">${m.jeans.lista.map(j => {
      const b = j.cubre == null ? ['Sin stock en Shopify', 'bad'] : j.cubre === 0 ? [j.stock ? 'Se acaba hoy' : 'Agotado', 'bad'] : [`Alcanza ${j.cubre} ${j.cubre === 1 ? 'día' : 'días'}`, j.cubre <= DIAS_ROJO ? 'bad' : j.cubre <= DIAS_AMARILLO ? 'warn' : ''];
      return `<div class="rz-card rz-prod"><i class="rz-badge ${b[1]}">${b[0]}</i><div class="ph">${j.img ? `<img src="${escapeHtml(j.img)}" alt="" loading="lazy">` : '<span></span>'}</div>
        <div class="nm">${escapeHtml(shortNameFa(j.titulo))}</div><div class="rz-prod-f"><span class="rz-dot">${j.u}</span><em>vendidos, antes ${j.prev}</em><em><b>${j.stock ?? 0}</b> en stock${j.cero.length ? `, ${lista(j.cero)} en cero` : ''}</em>${j.viene ? `<em>vienen ${j.viene.q} para el ${corto(j.viene.fecha)}</em>` : ''}</div></div>`; }).join('')}</div>` : '<div class="fa-empty">No se vendieron jeans en estos 7 días.</div>', ir('bodega', 'Ver inventario'));

  const W = m.web.act, V = m.web.prev, cv = W.sesiones ? W.compras / W.sesiones * 100 : null, cvP = V.sesiones ? V.compras / V.sesiones * 100 : null;
  const T = m.tienda.act, TP = m.tienda.prev, ct = T.visitas ? T.ventas / T.visitas * 100 : null, ctP = TP.visitas ? TP.ventas / TP.visitas * 100 : null;
  const paso = (l, a, b) => `<div><span class="rz-dot">${num(a)}</span><b>${l}</b><small>antes ${num(b)}</small></div>`;
  const web = W.dias ? `<div class="rz-card mt-c8"><div class="rz-k">De la visita a la compra, 7 días en la web</div><div class="mt-emb">${paso('visitas', W.sesiones, V.sesiones)}${paso('al carrito', W.carritos, V.carritos)}${paso('empezaron a pagar', W.pagos, V.pagos)}${paso('compraron', W.compras, V.compras)}</div>
      <div class="rz-sub">De cada 100 visitas compran <b>${dec1(cv)}</b>${cvP != null ? `, antes ${dec1(cvP)}` : ''}</div></div>` : '';
  const tienda = T.dias ? `<div class="rz-card mt-c4"><div class="rz-k">Tienda, 7 días</div><span class="rz-dot big">${num(T.visitas)}</span><div class="rz-sub">personas entraron, antes ${num(TP.visitas)}</div><div class="rz-mini"><span>De cada 100 compran <b>${Math.round(ct)}</b>${ctP != null ? `, antes ${Math.round(ctP)}` : ''}</span>${T.dias < 7 ? `<span>Contadas en ${T.dias} de 7 días</span>` : ''}</div></div>` : '';

  const tA = sum(m.equipo.map(e => e.ayer?.total)), lA = sum(m.equipo.map(e => e.ayer?.listas)), fH = sum(m.equipo.map(e => e.hoy?.faltan.length));
  const equipo = m.equipo.length ? secc('El equipo', `${tA ? `Ayer entregaron ${lA} de ${tA} piezas. ` : ''}${fH ? `Hoy faltan ${fH}.` : 'Lo de hoy ya está listo.'}${m.porAprobar ? ` ${m.porAprobar} esperan tu aprobación.` : ''}`,
    `<div class="rz-tiles">${m.equipo.map(e => `<div class="rz-card rz-tile mt-eq"><div class="rz-tile-h">${escapeHtml(e.quien)}${e.ayer ? `<i class="rz-tag ${e.ayer.listas === e.ayer.total ? 'ok' : e.ayer.listas ? 'warn' : 'bad'}">Ayer ${e.ayer.listas} de ${e.ayer.total}</i>` : ''}</div>
      <span class="rz-dot">${e.hoy ? `${e.hoy.listas}/${e.hoy.total}` : '—'}</span><div class="rz-sub">${e.hoy ? 'listas para hoy' : 'nada asignado hoy'}</div>${e.hoy?.faltan.length ? `<div class="mt-falta">${e.hoy.faltan.slice(0, 3).map(p => `<span>${escapeHtml(String(p.titulo || p.tipo || '').replace(/\s*·\s*/g, ', '))}</span>`).join('')}${e.hoy.faltan.length > 3 ? `<span>y ${e.hoy.faltan.length - 3} más</span>` : ''}</div>` : ''}</div>`).join('')}</div>`, ir('marketing', 'Ver la semana')) : '';
  const resuelto = L?.resuelto?.length ? secc('Resuelto', 'Ya no tienes que pensar en esto', `<div class="rz-card mt-ok">${L.resuelto.map(r => fila('✓', r.titulo, r.detalle)).join('')}</div>`) : '';
  const hora = m.lecturaAt ? hora12(new Date(Date.parse(m.lecturaAt) - 5 * 3600e3)) : null;

  return `<div class="rz mt">${head}${decisiones}${agenda}${atencion}${ayer}${semana}${mes}${canales}${jeans}${web}${tienda}${equipo}${resuelto}
    <p class="mt-pie">Ventas netas sin IVA de Shopify, con los días completos hasta ayer, ${largo(m.ay)}. El stock es el de este momento.${hora ? ` La lectura se escribió a las ${hora}` : ''}</p></div>`;
}
const IR = { marketing: 'Ir a Marketing', produccion: 'Ir a Producción', bodega: 'Ir a Inventario', tienda: 'Ir a Tienda', envios: 'Ir a Envíos', fashionalytics: 'Ir a Analytics' };

function spark(pts){
  if (pts.length < 2) return '';
  const max = Math.max(1, ...pts), w = 100 / (pts.length - 1), last = pts.length - 1, y = v => (26 - v / max * 22).toFixed(1);
  return `<svg class="rz-spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts.map((v, i) => `${(i * w).toFixed(1)},${y(v)}`).join(' ')}"/><circle cx="${(last * w).toFixed(1)}" cy="${y(pts[last])}" r="2.2"/></svg>`;
}

// Entrada desde el hero del Inicio: una línea, solo para quien tiene el permiso
export const matutinoEntrada = () => hasPerm('resumen') ? `<button class="mt-open" data-mt-ir="matutino"><span><b>Tu resumen de hoy</b><small>Decisiones, tu día y cómo cerró ayer</small></span><i>→</i></button>` : '';

document.addEventListener('click', e => { const b = e.target.closest('[data-mt-ir]'); if (b){ e.preventDefault(); showHubSection(b.getAttribute('data-mt-ir')); } });
document.addEventListener('keydown', e => { const b = e.target.closest?.('.rz-go[data-mt-ir]'); if (b && (e.key === 'Enter' || e.key === ' ')){ e.preventDefault(); showHubSection(b.getAttribute('data-mt-ir')); } });
window.addEventListener('hashchange', () => { if (location.hash === '#matutino' && app.user) renderMatutino(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && location.hash === '#matutino' && app.user) renderMatutino(); });
onCatalogLoaded(() => { if (location.hash === '#matutino') renderMatutino(true); });

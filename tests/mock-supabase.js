// Mock de supabase-js para las pruebas de humo. Se inyecta como window.__mockSupabase
// antes de que cargue cada página y además sustituye el módulo de esm.sh, así las
// páginas que hacen `createClient(...)` directo también reciben el mock.
//
// Filosofía: nunca falla, siempre devuelve { data, error: null }. Las semillas de abajo
// cubren lo mínimo para que cada sección renderice su estado "con datos" y no el vacío.
(function () {
  const ME = { email: 'mpsarier@gmail.com', name: 'Paulina', role: 'lead', color: '#C9868E', focus: null, can_approve: true, aliases: [], perms: ['approve', 'launches', 'payments', 'collection', 'admin', 'caja', 'resumen'], active: true };
  const TEAM = [
    ME,
    { email: 'isabellasalazara13@gmail.com', name: 'Isa', role: 'designer', color: '#5a7a4f', focus: null, can_approve: false, aliases: ['isasazar@hotmail.com'], perms: ['launches', 'payments', 'collection'], active: true },
    { email: 'natashapalacio1@gmail.com', name: 'Natasha', role: 'designer', color: '#c4a04a', focus: null, can_approve: false, aliases: [], perms: [], active: true },
  ];
  const today = new Date(); const iso = d => d.toISOString().slice(0, 10);
  const mon = new Date(today); mon.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
  const CAL = { id: 'semana-test', week_number: 50, start_date: iso(mon), end_date: iso(sun), status: 'active', featured_products: [], shopify_data: null, closed_at: null };
  const PRODUCT = { gid: 'gid://shopify/Product/1', title: 'JEAN WIDE LEG FIT Dirty Azul', handle: 'jean-wide-leg-dirty-azul', total: 12, createdAt: '2026-11-20T00:00:00Z', publishedAt: '2026-11-20T00:00:00Z', image: null, sizes: [{ size: 'S', available: 4, price: 219000, units30d: 3 }, { size: 'M', available: 8, price: 219000, units30d: 5 }], units30d: 8, units7d: 2, sales7d: 438000, sales30d: 1752000 };

  // Mes pasado completo y lo que va de este, para los selectores de mes y día de Analytics (fechas de Bogotá)
  const bog = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10), masD = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const DIAS = []; for (let d = masD(bog.slice(0, 7) + '-01', -1).slice(0, 7) + '-01'; d < bog; d = masD(d, 1)) DIAS.push(d);
  const VENTAS = DIAS.flatMap((day, i) => [['tienda', 9 + i % 7, 2.1], ['online', 6 + i % 5, 1.5], ['whatsapp', 1 + i % 3, .4]].map(([channel, orders, m]) => ({ day, channel, orders, units: orders + 1, net: Math.round((m + (i % 7) * .35) * 1e6), updated_at: new Date().toISOString() })));
  const METAS = DIAS.flatMap((day, i) => [['tienda', 2.8], ['online', 2], ['whatsapp', .6]].map(([channel, m]) => ({ day, channel, amount: m * 1e6, event: null, mult: 1, source: 'model' })));
  const SEED = {
    team_members: TEAM,
    calendars: [CAL],
    calendar_pieces: [{ id: 'p1', calendar_id: CAL.id, day: `Lun ${mon.getDate()}`, type: 'Reel', color: 'push', title: 'Pieza de prueba', description: '', assignee: ME.email, status: 'listo', approved: false, platform: 'IG', position: 0, image_url: null, product_gid: PRODUCT.gid }],
    calendar_fields: [],
    shopify_catalog: [{ id: 1, products: [PRODUCT], updated_at: new Date().toISOString() }],
    product_pipeline: [{ id: 'pp1', product_name: 'JEAN WIDE LEG FIT Dirty Azul', product_gid: PRODUCT.gid, entry_type: 'restock', category: 'jean', stage: 'corte', status: 'pendiente', quantity: 60, size_curve: { S: 20, M: 40 }, tentative_date: iso(new Date(today.getTime() + 10 * 864e5)), tentative_date_end: null, original_date: null, photo_date: null, supplier_id: '4a533631-b92b-4ed2-ad34-5c6bcbe3676c', batch_id: null, design_name: null, unit_cost: 60000, photo_url: null, garra_id: null, notes: '', stage_history: [], has_proceso: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), status_changed_at: null }],
    pipeline_abierto: [{ id: 'pp1', supplier_id: '4a533631-b92b-4ed2-ad34-5c6bcbe3676c', quantity: 60, garra_id: null, insumos_consumidos: false, vencida: false, product_name: 'JEAN WIDE LEG FIT Dirty Azul', stage: 'corte', status: 'pendiente', dias_atraso: 0 }],
    production_batches: [],
    suppliers: [{ id: '4a533631-b92b-4ed2-ad34-5c6bcbe3676c', name: 'Createxa', token: 't' }],
    supply_items: [{ id: 'si1', kind: 'tache', name: 'Taches', per_jean: 2, only_supplier_id: '4a533631-b92b-4ed2-ad34-5c6bcbe3676c', reorder_point: 100, active: true }],
    supply_moves: [{ id: 1, item_id: 'si1', kind: 'compra', qty: 500, supplier_id: null, pipeline_id: null, note: null, created_by: ME.email, created_at: new Date().toISOString() }],
    supply_stock: [{ item_id: 'si1', en_luxur: 500 }],
    supply_balance: [{ item_id: 'si1', kind: 'tache', name: 'Taches', supplier_id: '4a533631-b92b-4ed2-ad34-5c6bcbe3676c', supplier_name: 'Createxa', entregado: 0, devuelto: 0, consumido: 0, tiene: 0, necesita: 120, refs: 1, falta: 120 }],
    bodega_moves: [{ id: 1, kind: 'recepcion', product_gid: PRODUCT.gid, product_title: PRODUCT.title, size: 'M', qty: 6, from_loc: 'proveedor', to_loc: 'casa', batch_name: 'Lote prueba', note: null, shopify_synced: true, shopify_error: null, created_by: ME.email, created_at: new Date().toISOString() }],
    bodega_stock: [{ product_gid: PRODUCT.gid, product_title: PRODUCT.title, size: 'M', en_casa: 6, ultimo_movimiento: new Date().toISOString() }],
    bodega_casa_tienda: [
      { product_gid: PRODUCT.gid, title: PRODUCT.title, image: null, size: 'S', medellin: 4, casa: 0, tienda: 4, foto_shopify: null },
      { product_gid: PRODUCT.gid, title: PRODUCT.title, image: null, size: 'M', medellin: 8, casa: 6, tienda: 2, foto_shopify: null },
    ],
    medellin_stock: [{ product_gid: PRODUCT.gid, size: 'M', available: 8, title: PRODUCT.title, image: null, updated_at: new Date().toISOString() }],
    inv_por_talla: [
      { product_id: 'jean-prueba', nombre: 'JEAN WIDE LEG FIT DIRTY AZUL', seccion: 'JEANS', orden: 10, archivado: false, product_gid: PRODUCT.gid, size: 'S', talla_orden: 3, tienda: 1, bodega: 6, shopify: 7, diferencia: 0, image: null, foto_shopify: null, no_subir: false },
      { product_id: 'jean-prueba', nombre: 'JEAN WIDE LEG FIT DIRTY AZUL', seccion: 'JEANS', orden: 10, archivado: false, product_gid: PRODUCT.gid, size: 'M', talla_orden: 4, tienda: 4, bodega: 2, shopify: 8, diferencia: -2, image: null, foto_shopify: null, no_subir: false },
      { product_id: 'tank-prueba', nombre: 'TANK TOP WASHED GRIS', seccion: 'TANK TOPS', orden: 20, archivado: false, product_gid: null, size: 'S', talla_orden: 3, tienda: 9, bodega: 0, shopify: null, diferencia: null, image: null, foto_shopify: null, no_subir: false },
    ],
    inv_moves: [{ id: 'venta-pos-hoy', tipo: 'venta', ubic: 'tienda', cambio: false, fecha: iso(today), ref: 'Ventas POS · 1 ud', nota: 'Pedidos: #9100', pedidos: ['#9100'], source: 'pos', created_by: 'Shopify POS', created_at: new Date().toISOString(), anulado_at: null, anulado_by: null, inv_lines: [{ product_id: 'jean-prueba', size: 'M', qty: -1, loc: 'tienda', replaced_at: null }] }],
    inv_revision: [],
    inv_settings: [{ key: 'revisar_desde', value: '2026-01-01T00:00:00Z' }, { key: 'caja_inicio', value: '2026-01-01T00:00:00Z' }, { key: 'cuentas', value: ['Daviplata', 'Bancolombia Luxur'] }],
    shop_orders: [{ numero: '9101', cliente: 'Clienta Web', fecha: new Date().toISOString(), origen: 'web', es_pos_medellin: false, pos_otra: false, cancelado: false, estado_envio: 'UNFULFILLED', total: 219000, pasarela: 'Transferencia bancaria', efectivo: 0, lineas: [{ titulo: 'JEAN WIDE LEG FIT DIRTY AZUL', talla: 'S', cantidad_original: 1, cantidad_actual: 1 }] }],
    tienda_pendientes: [{ id: 'pe1', titulo: 'Subir Velvet S', detalle: null, para: 'Isa', limite: null, estado: 'pendiente', historial: [], created_at: new Date().toISOString() }],
    saldos: [{ id: 'sa1', tipo: 'favor', pedido: '9000', nombre: 'Clienta', valor: 50000, detalle: null, estado: 'pendiente', resuelto_at: null, created_at: new Date().toISOString() }],
    caja_moves: [{ id: 'cm1', tipo: 'salida', monto: 20000, concepto: 'Mensajero', fecha: iso(today), quien: 'Isa', created_by: ME.email, created_at: new Date().toISOString() }],
    pagos: [],
    shipments: [
      { order_name: '#9001', order_created_at: iso(new Date(today - 5 * 864e5)) + 'T10:00:00Z', customer_name: 'Clienta Prueba', city: 'Bogotá', shipping_method: 'Envío nacional', is_local: false, financial_status: 'PAID', fulfillment_status: 'FULFILLED', fulfilled_at: iso(new Date(today - 4 * 864e5)) + 'T12:00:00Z', tracking_number: 'TRK1', carrier: 'Coordinadora', step: -1, status_label: 'Novedad', last_event_at: iso(new Date(today - 2 * 864e5)) + 'T12:00:00Z', eta: null, delivered_at: null, incidence: true, incidence_type: 'Dirección errada', events: [], source: 'envioclick_live', items: [{ title: PRODUCT.title, size: 'M', qty: 1, image: null }], resolved_note: null, resolved_at: null, updated_at: new Date().toISOString() },
      { order_name: '#9002', order_created_at: iso(new Date(today - 1 * 864e5)) + 'T10:00:00Z', customer_name: null, city: 'Medellín', shipping_method: 'Mensajero local', is_local: true, financial_status: 'PAID', fulfillment_status: 'UNFULFILLED', fulfilled_at: null, tracking_number: null, carrier: null, step: 0, status_label: 'Sin despachar', last_event_at: null, eta: null, delivered_at: null, incidence: false, incidence_type: null, events: [], source: 'shopify', items: [{ title: PRODUCT.title, size: 'S', qty: 2, image: null }], resolved_note: null, resolved_at: null, updated_at: new Date().toISOString() },
    ],
    launches: [{ id: 'l1', pipeline_id: null, product_gid: PRODUCT.gid, name: 'Wide Leg Dirty Azul', photo_url: null, launch_date: iso(new Date(today.getTime() + 5 * 864e5)), arrival_date: iso(today), qty: 60, status: 'planeado', notes: '', created_at: new Date().toISOString(), updated_at: new Date().toISOString() }],
    resumen_matutino: [{ dia: iso(today), lectura: { titular: 'Titular de prueba con **70 %**', decisiones: [{ titulo: 'Decisión uno', porque: 'Porque **sí**', ir: 'marketing' }, { titulo: 'Decisión dos', porque: 'Motivo', ir: 'bodega' }, { titulo: 'Decisión tres', porque: 'Motivo', ir: 'envios' }], agenda: [{ hora: '10 am', titulo: 'Reunión de prueba', nota: '' }], atencion: [], resuelto: [] }, lectura_at: new Date().toISOString() }],
    launch_ads: [{ id: 'a1', launch_id: 'l1', concept: 'Fit en movimiento', format: 'Reel', creative_by: 'isabellasalazara13@gmail.com', creative_done: false, creative_done_at: null, upload_by: 'faristizabalh@gmail.com', upload_done: false, upload_done_at: null, budget_cop: 300000, start_date: null, notes: '', position: 0, created_at: new Date().toISOString() }],
    launch_tasks: [{ id: 't1', launch_id: 'l1', category: 'fotos', title: 'Sesión de fotos', assignee: ME.email, due_date: iso(today), done: false, done_at: null, notes: '', position: 0, created_at: new Date().toISOString() }],
    plan_actions: [{ id: 'pa1', month: 'dic', channel: 'tienda', goal_m: 120, objective: 'Meta de diciembre', actions: 'Activar vitrina', milestones: '', kpi: 'Ventas', owner_role: 'lead', owner: ME.email, due_date: iso(today), status: 'en curso', created_at: new Date().toISOString() }],
    avisame_requests: [], product_intent: [], store_funnel_daily: [], store_searches: [],
    sales_channel_daily: [...VENTAS, { day: iso(today), channel: 'tienda', orders: 3, net: 600000, units: 3, updated_at: new Date().toISOString() }],
    budget_daily: [{ day: iso(today), channel: 'tienda', amount: 800000, event: null, mult: 1, source: 'model' }, ...METAS],
    pos_daily: [{ day: iso(today), orders: 3, gross: 657000, units: 3, updated_at: new Date().toISOString() }],
    online_daily: [{ day: iso(today), orders: 2, gross: 438000, units: 2, sessions: 120, updated_at: new Date().toISOString() }],
    store_daily: [{ day: iso(today), visitors: 25, updated_at: new Date().toISOString() }], store_events: [], store_settings: [{ id: 1, store_name: 'LUXUR', counter_token: 't', aforo_code: 'x' }],
    sync_health: [{ job: 'refresh-shopify-30min', label: 'Shopify', every_minutes: 30, last_ok_at: new Date().toISOString(), last_run_at: new Date().toISOString(), data_at: new Date().toISOString(), stale: false, ok: true }],
    push_tokens: [], calendar_comments: [], collection_refs: [], collection_orders: [],
  };
  const RPC = {
    team_me: ME,
    has_perm: true,
    pc_history: [],
    is_team_member: true,
  };
  window.__mockCalls = [];

  function builder(table) {
    const rows = SEED[table] || [];
    let single = false, head = false;
    const q = {};
    const chain = () => q;
    ['select', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'is', 'in', 'contains', 'or', 'and', 'not', 'order', 'limit', 'range', 'filter', 'match', 'textSearch', 'returns', 'abortSignal']
      .forEach(m => { q[m] = (...a) => { if (m === 'select' && a[1] && a[1].head) head = true; return chain(); }; });
    ['insert', 'upsert', 'update', 'delete'].forEach(m => { q[m] = (payload) => { window.__mockCalls.push({ table, op: m, payload }); return chain(); }; });
    q.maybeSingle = () => { single = true; return q; };
    q.single = () => { single = true; return q; };
    q.csv = () => Promise.resolve({ data: '', error: null });
    q.then = (res, rej) => {
      const data = head ? null : (single ? (rows[0] ?? null) : rows.slice());
      return Promise.resolve({ data, error: null, count: rows.length, status: 200 }).then(res, rej);
    };
    q.catch = (rej) => q.then(undefined, rej);
    q.finally = (f) => q.then().finally(f);
    return q;
  }
  const session = { user: { id: 'u1', email: ME.email, user_metadata: { full_name: ME.name } }, access_token: 'mock' };
  const channel = () => ({ on() { return this; }, subscribe(cb) { if (cb) try { cb('SUBSCRIBED'); } catch (_) {} return this; }, unsubscribe() { return Promise.resolve('ok'); } });
  const client = {
    __mock: true,
    from: builder,
    rpc(name, args) { window.__mockCalls.push({ rpc: name, args }); const v = name in RPC ? RPC[name] : null; return Promise.resolve({ data: v, error: null }); },
    channel, removeChannel() { return Promise.resolve('ok'); }, removeAllChannels() { return Promise.resolve([]); }, getChannels() { return []; },
    auth: {
      getSession: () => Promise.resolve({ data: { session }, error: null }),
      getUser: () => Promise.resolve({ data: { user: session.user }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signInWithOtp: () => Promise.resolve({ data: {}, error: null }),
      signInWithPassword: () => Promise.resolve({ data: { session }, error: null }),
      signOut: () => Promise.resolve({ error: null }),
    },
    storage: { from: () => ({ upload: () => Promise.resolve({ data: { path: 'x' }, error: null }), getPublicUrl: (p) => ({ data: { publicUrl: 'https://example.invalid/' + p } }), remove: () => Promise.resolve({ data: [], error: null }) }) },
    functions: { invoke: (name) => { window.__mockCalls.push({ fn: name }); return Promise.resolve({ data: { ok: true }, error: null }); } },
  };
  window.__mockSupabase = client;
})();

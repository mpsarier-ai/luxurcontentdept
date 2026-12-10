// LUXUR Ops · inv-shopify: Shopify → inventario de tienda y bodega (modelo de la app de Isa).
//
// Acciones (POST JSON):
//   {action:"sync"}                         cron cada 15 min: copia los pedidos actualizados en los últimos
//                                           3 días a shop_orders y rehace las ventas POS de hoy y ayer
//                                           (venta-pos-YYYY-MM-DD; si nada cambió, no toca nada).
//   {action:"sync", desde:"2026-11-20", after?, paginas?}   backfill por tandas (devuelve `siguiente`).
//   {action:"pos", dias:["2026-12-08"]}     rehace las ventas POS de esos días (desde shop_orders).
//   {action:"catalogo"}                     cron diario: casa product_gid y archiva lo que ya no está en
//                                           Shopify (nunca algo que todavía tenga unidades).
//   {action:"restocks", dias?}              restocks detectados en el historial de inventario de Shopify
//                                           (saltos de inventario de un día a otro) → inv_restock_eventos.
//                                           El catálogo diario lo corre con los últimos 10 días.
//   {action:"top", desde, hasta}            lo llama la app: más vendidos por producto entre dos fechas
//                                           (ShopifyQL, ventas netas). Solo equipo.
//   {action:"pedido", numero:"14150"}       lo llama la app: trae un pedido por número. Solo equipo
//                                           (verifica el JWT de quien llama con is_team_member()).
// Las escrituras van por funciones SQL (inv_upsert_shop_orders, inv_pos_dia, inv_sync_catalogo) que
// solo puede ejecutar el service role. Ver supabase/sql/inventario.sql.

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SHOP = Deno.env.get("SHOPIFY_SHOP_DOMAIN")!;
const API = "2025-10";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const ORDER_FIELDS = `name createdAt sourceName paymentGatewayNames
  transactions(first:10){ gateway kind status amountSet{ shopMoney{ amount } } }
  currentTotalPriceSet{ shopMoney{ amount } } cancelledAt displayFulfillmentStatus
  customer{ displayName } retailLocation{ name }
  lineItems(first:20){ nodes{ title variantTitle quantity currentQuantity } }`;
// Devoluciones y cambios (returns) piden el permiso read_returns en la app de Shopify de Ops, que hoy
// no lo tiene. Mientras tanto `cambios` llega vacío y los cambios se leen de cantidad_actual. Cuando se
// agregue el permiso, sumar aquí:
//   returns(first:3){ nodes{ name status returnLineItems(first:10){ nodes{ quantity ... on ReturnLineItem{
//     fulfillmentLineItem{ lineItem{ title variantTitle } } } } } exchangeLineItems(first:10){ nodes{
//     lineItems{ title variantTitle quantity } } } } }

let token = "";
async function shopToken() {
  if (token) return token;
  const r = await fetch(`https://${SHOP}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: Deno.env.get("SHOPIFY_CLIENT_ID"),
      client_secret: Deno.env.get("SHOPIFY_CLIENT_SECRET"),
      grant_type: "client_credentials",
    }),
  });
  if (!r.ok) throw new Error(`OAuth ${r.status}`);
  token = (await r.json()).access_token;
  return token;
}

async function gql(query: string, variables: Record<string, unknown> = {}) {
  for (let intento = 0; intento < 3; intento++) {
    const r = await fetch(`https://${SHOP}/admin/api/${API}/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": await shopToken() },
      body: JSON.stringify({ query, variables }),
    });
    const d = await r.json();
    const throttled = d.errors?.some?.((e: any) => e.extensions?.code === "THROTTLED");
    if (throttled) { await new Promise((ok) => setTimeout(ok, 2000)); continue; }
    if (d.errors) throw new Error(`GraphQL: ${JSON.stringify(d.errors).slice(0, 300)}`);
    return d.data;
  }
  throw new Error("Shopify limitó las consultas (THROTTLED)");
}

async function rpc(fn: string, args: Record<string, unknown>, auth = SERVICE_KEY, apikey = SERVICE_KEY) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey, Authorization: `Bearer ${auth}` },
    body: JSON.stringify(args),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${fn} ${r.status}: ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
}

const talla = (v: string | null) => {
  const s = String(v || "").trim();
  return /^(default title|talla [úu]nica|[úu]nica)$/i.test(s) ? "Única" : s;
};
const num = (m: any) => (m?.shopMoney ? +m.shopMoney.amount : null);

// Mismo formato que usaba la app de Isa (normPedido)
function normPedido(o: any) {
  const loc = o.retailLocation?.name || "";
  const pos = o.sourceName === "pos";
  return {
    numero: String(o.name || "").replace(/\D/g, ""),
    cliente: o.customer?.displayName || "",
    fecha: o.createdAt,
    origen: o.sourceName,
    es_pos_medellin: pos && /MEDELL/i.test(loc),
    pos_otra: pos && !/MEDELL/i.test(loc),
    cancelado: !!o.cancelledAt,
    estado_envio: o.displayFulfillmentStatus || "",
    total: num(o.currentTotalPriceSet),
    pasarela: (o.paymentGatewayNames || []).join(", "),
    efectivo: (o.transactions || [])
      .filter((t: any) => /^cash$/i.test(t.gateway || "") && t.status === "SUCCESS")
      .reduce((a: number, t: any) =>
        a + (["SALE", "CAPTURE"].includes(t.kind) ? 1 : ["REFUND", "CHANGE"].includes(t.kind) ? -1 : 0) * (num(t.amountSet) || 0), 0),
    lineas: (o.lineItems?.nodes || []).map((l: any) => ({
      titulo: l.title, talla: talla(l.variantTitle), cantidad_original: l.quantity, cantidad_actual: l.currentQuantity,
    })),
    cambios: (o.returns?.nodes || []).map((rt: any) => ({
      nombre: rt.name, estado: rt.status,
      devolvio: (rt.returnLineItems?.nodes || []).map((x: any) => ({
        titulo: x.fulfillmentLineItem?.lineItem?.title, talla: talla(x.fulfillmentLineItem?.lineItem?.variantTitle), cantidad: x.quantity,
      })),
      se_llevo: (rt.exchangeLineItems?.nodes || []).flatMap((x: any) => x.lineItems || []).map((x: any) => ({
        titulo: x.title, talla: talla(x.variantTitle), cantidad: x.quantity,
      })),
    })),
  };
}

const bogota = (offsetDays = 0) =>
  new Date(Date.now() - 5 * 3600e3 + offsetDays * 864e5).toISOString().slice(0, 10);

async function sync(body: any) {
  const desde = body.desde || bogota(-3);
  const paginas = Math.min(+body.paginas || 30, 60);
  let after: string | null = body.after || null, total = 0, siguiente: string | null = null;
  for (let i = 0; i < paginas; i++) {
    const d = await gql(`query($after:String){ orders(first:10, after:$after, query:"updated_at:>=${desde}", sortKey:UPDATED_AT, reverse:true){
      pageInfo{ hasNextPage endCursor } nodes{ ${ORDER_FIELDS} } } }`, { after });
    const c = d.orders;
    const lote = c.nodes.map(normPedido);
    if (lote.length) total += await rpc("inv_upsert_shop_orders", { p: lote });
    if (!c.pageInfo.hasNextPage) { siguiente = null; break; }
    after = siguiente = c.pageInfo.endCursor;
  }
  const pos = [];
  if (!body.desde) for (const dia of [bogota(-1), bogota(0)]) pos.push(await rpc("inv_pos_dia", { d: dia }));
  return { pedidos: total, desde, siguiente, pos };
}

async function catalogo() {
  const vivos: { title: string; gid: string }[] = [];
  let after: string | null = null;
  for (let i = 0; i < 20; i++) {
    const d = await gql(`query($after:String){ products(first:100, after:$after, query:"status:active OR status:draft OR status:unlisted"){
      pageInfo{ hasNextPage endCursor } nodes{ id title } } }`, { after });
    for (const n of d.products.nodes) vivos.push({ title: n.title, gid: n.id });
    if (!d.products.pageInfo.hasNextPage) {
      const cat = await rpc("inv_sync_catalogo", { p: vivos });
      const rs = await restocks(10).catch((e) => ({ error: String((e as Error).message || e) }));
      return { vivos: vivos.length, ...cat, restocks: rs };
    }
    after = d.products.pageInfo.endCursor;
  }
  return { error: "catálogo demasiado largo, no se tocó nada" };
}

// Restocks reales desde el historial de inventario de Shopify (ShopifyQL, dataset inventory):
// inventario de cierre por producto y día; un salto hacia arriba de un día al otro es mercancía que
// entró (restock o ajuste grande). Umbral: +5 unidades y al menos 10 % de lo que había.
async function restocks(dias = 7) {
  const hasta = bogota(0), eventos: any[] = [];
  const prev: Record<string, number> = {};
  let ventanas = 0;
  for (let ini = -Math.min(Math.max(dias, 2), 400); ini < 0; ini += 30) {
    const d0 = bogota(ini), d1 = ini + 30 >= 0 ? hasta : bogota(ini + 30);
    const d = await gql(`query($q:String!){ shopifyqlQuery(query:$q){ parseErrors tableData{ rows } } }`,
      { q: `FROM inventory SHOW ending_inventory_units GROUP BY product_title TIMESERIES day SINCE ${d0} UNTIL ${d1} LIMIT 20000` });
    const r = d.shopifyqlQuery;
    if (r?.parseErrors?.length) throw new Error(r.parseErrors.join("; "));
    const rows = (r?.tableData?.rows || []).filter((x: any) => x.product_title)
      .sort((a: any, b: any) => (a.product_title < b.product_title ? -1 : a.product_title > b.product_title ? 1 : String(a.day).localeCompare(String(b.day))));
    for (const x of rows) {
      const t = x.product_title, v = +x.ending_inventory_units || 0, dia = String(x.day).slice(0, 10);
      if (t in prev) {
        const delta = v - prev[t];
        if (delta >= Math.max(5, Math.round(Math.max(prev[t], 0) * 0.1))) eventos.push({ t, d: dia, u: delta, a: prev[t], b: v });
      }
      prev[t] = v;
    }
    ventanas++;
  }
  let guardados = 0;
  for (let i = 0; i < eventos.length; i += 500) guardados += await rpc("inv_upsert_restocks", { p: eventos.slice(i, i + 500) });
  return { ventanas, eventos: eventos.length, guardados };
}

async function esEquipo(req: Request) {
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt || jwt === ANON_KEY) return { status: 401, body: { error: "Inicia sesión" } };
  const ok = await rpc("is_team_member", {}, jwt, ANON_KEY).catch(() => false);
  if (ok !== true) return { status: 403, body: { error: "Solo el equipo" } };
  return null;
}

// Más vendidos entre dos fechas (Bogotá, inclusivas), como los reportes de Shopify: ShopifyQL sobre
// ventas netas (descuenta devoluciones). Solo equipo.
async function top(req: Request, body: any) {
  const no = await esEquipo(req); if (no) return no;
  const ok = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ""));
  if (!ok(body.desde) || !ok(body.hasta)) return { status: 400, body: { error: "Fechas inválidas" } };
  const d = await gql(`query($q:String!){ shopifyqlQuery(query:$q){ parseErrors tableData{ rows } } }`,
    { q: `FROM sales SHOW net_items_sold, net_sales GROUP BY product_title SINCE ${body.desde} UNTIL ${body.hasta} ORDER BY net_items_sold DESC LIMIT 300` });
  const r = d.shopifyqlQuery;
  if (r?.parseErrors?.length) return { status: 500, body: { error: r.parseErrors.join("; ") } };
  const rows = (r?.tableData?.rows || []).map((x: any) => ({ titulo: x.product_title, unidades: +x.net_items_sold || 0, ventas: Math.round(+x.net_sales || 0) }))
    .filter((x: any) => x.titulo && x.unidades !== 0);
  return { status: 200, body: { desde: body.desde, hasta: body.hasta, rows } };
}

async function pedido(req: Request, numero: string) {
  const no = await esEquipo(req); if (no) return no;
  const n = String(numero || "").replace(/\D/g, "");
  if (!n) return { status: 400, body: { error: "Falta el número" } };
  const d = await gql(`{ orders(first:1, query:"name:${n}"){ nodes{ ${ORDER_FIELDS} } } }`);
  const o = d.orders.nodes[0];
  if (!o) return { status: 200, body: { existe: false, numero: n } };
  const p = normPedido(o);
  await rpc("inv_upsert_shop_orders", { p: [p] });
  return { status: 200, body: { existe: true, ...p } };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  try {
    const body = await req.json().catch(() => ({}));
    const action = body.action || "sync";
    if (action === "pedido") { const r = await pedido(req, body.numero); return json(r.status, r.body); }
    if (action === "top") { const r = await top(req, body); return json(r.status, r.body); }
    if (action === "sync") return json(200, await sync(body));
    if (action === "pos") {
      const out = [];
      for (const d of (body.dias || []).slice(0, 31)) out.push(await rpc("inv_pos_dia", { d }));
      return json(200, { pos: out });
    }
    if (action === "catalogo") return json(200, await catalogo());
    if (action === "restocks") return json(200, await restocks(Math.min(+body.dias || 7, 400)));
    return json(400, { error: "acción desconocida" });
  } catch (e) {
    return json(500, { error: String((e as Error).message || e) });
  }
});

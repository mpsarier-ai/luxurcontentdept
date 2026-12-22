// LUXUR Ops · top-ventas: más vendidos por producto entre dos fechas, con el reparto por canal.
//
// POST {desde:"2026-12-01", hasta:"2026-12-22"}  (fechas de Bogotá, inclusivas). Lo llama la app
// (Top jeans de Analytics). Solo equipo: verifica el JWT de quien llama con is_team_member().
// ShopifyQL sobre ventas netas (descuenta devoluciones), como los reportes de Shopify.
// Canales, los mismos de refresh-channels y el Semáforo:
//   online = Online Store · tienda = Point of Sale · falabella = Falabella
//   whatsapp (chat) = Draft Orders + Shopify Mobile + conectores (Claude / CLI) · otro = el resto
// Devuelve {rows:[{titulo, unidades, ventas, canales:{online:{u,v}, tienda:{u,v}, whatsapp:{u,v}…}}]}
// ordenado por unidades. No escribe nada.

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SHOP = Deno.env.get("SHOPIFY_SHOP_DOMAIN")!;
const API = "2025-10";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function canalDe(name: string): string {
  const n = (name || "").toLowerCase();
  if (n === "point of sale") return "tienda";
  if (n === "online store") return "online";
  if (n.includes("falabella")) return "falabella";
  if (n === "draft orders" || n.startsWith("shopify mobile") || n.includes("connector")) return "whatsapp";
  return "otro";
}

async function shopToken(): Promise<string> {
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
  return (await r.json()).access_token;
}

async function esEquipo(req: Request): Promise<{ status: number; error: string } | null> {
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt || jwt === ANON_KEY) return { status: 401, error: "Inicia sesión" };
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/is_team_member`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: ANON_KEY, Authorization: `Bearer ${jwt}` },
    body: "{}",
  });
  const ok = r.ok ? await r.json().catch(() => false) : false;
  return ok === true ? null : { status: 403, error: "Solo el equipo" };
}

type Fila = { titulo: string; unidades: number; ventas: number; canales: Record<string, { u: number; v: number }> };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  try {
    const no = await esEquipo(req);
    if (no) return json(no.status, { error: no.error });
    const body = await req.json().catch(() => ({}));
    const fecha = (d: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ""));
    if (!fecha(body.desde) || !fecha(body.hasta)) return json(400, { error: "Fechas inválidas" });

    const q = `FROM sales SHOW net_items_sold, net_sales GROUP BY product_title, sales_channel SINCE ${body.desde} UNTIL ${body.hasta} ORDER BY net_items_sold DESC LIMIT 1000`;
    const r = await fetch(`https://${SHOP}/admin/api/${API}/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": await shopToken() },
      body: JSON.stringify({
        query: `query($q:String!){ shopifyqlQuery(query:$q){ parseErrors tableData{ rows } } }`,
        variables: { q },
      }),
    });
    const d = await r.json();
    if (d.errors) throw new Error(`GraphQL: ${JSON.stringify(d.errors).slice(0, 300)}`);
    const res = d.data?.shopifyqlQuery;
    if (res?.parseErrors?.length) return json(500, { error: res.parseErrors.join("; ") });

    const por: Record<string, Fila> = {};
    for (const x of (res?.tableData?.rows || [])) {
      const t = x.product_title;
      if (!t) continue;
      const u = +x.net_items_sold || 0, v = +x.net_sales || 0, c = canalDe(String(x.sales_channel || ""));
      const p = (por[t] ||= { titulo: t, unidades: 0, ventas: 0, canales: {} });
      p.unidades += u; p.ventas += v;
      const k = (p.canales[c] ||= { u: 0, v: 0 });
      k.u += u; k.v += v;
    }
    const rows = Object.values(por)
      .filter((p) => p.unidades !== 0 || Object.values(p.canales).some((k) => k.u !== 0))
      .map((p) => ({
        titulo: p.titulo, unidades: p.unidades, ventas: Math.round(p.ventas),
        canales: Object.fromEntries(Object.entries(p.canales).map(([c, k]) => [c, { u: k.u, v: Math.round(k.v) }])),
      }))
      .sort((a, b) => b.unidades - a.unidades);
    return json(200, { desde: body.desde, hasta: body.hasta, rows });
  } catch (e) {
    return json(500, { error: String((e as Error).message || e) });
  }
});

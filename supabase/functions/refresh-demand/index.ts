// LUXUR Ops · refresh-demand
// Intención por producto, embudo diario de la tienda y búsquedas, desde ShopifyQL.
// Comparte los secretos de refresh-shopify. Correr cada 6 h.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "https://nrpgtlcdvtesjbxpkxha.supabase.co";
// Los RPC de escritura (rpc_upsert_*) ya no son ejecutables por anon: esta función corre
// como service role. (Seguridad, dic 2026)
const SUPABASE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_ANON_KEY")!;
const CLIENT_ID = Deno.env.get("SHOPIFY_CLIENT_ID")!;
const CLIENT_SECRET = Deno.env.get("SHOPIFY_CLIENT_SECRET")!;
const SHOP = Deno.env.get("SHOPIFY_SHOP_DOMAIN")!;
const API = "2025-04";

async function token(): Promise<string> {
  const r = await fetch(`https://${SHOP}/admin/oauth/access_token`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: "client_credentials" }),
  });
  if (!r.ok) throw new Error(`OAuth ${r.status}: ${await r.text()}`);
  return (await r.json()).access_token;
}

async function ql(t: string, q: string): Promise<Record<string, any>[]> {
  const r = await fetch(`https://${SHOP}/admin/api/${API}/graphql.json`, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": t },
    body: JSON.stringify({ query: `query($q: String!) { shopifyqlQuery(query: $q) { parseErrors tableData { columns { name } rows } } }`, variables: { q } }),
  });
  const j = await r.json();
  if (j.errors) throw new Error(`GraphQL: ${JSON.stringify(j.errors).slice(0, 300)}`);
  const res = j.data?.shopifyqlQuery;
  if (res?.parseErrors?.length) throw new Error(`ShopifyQL: ${res.parseErrors.join('; ')}`);
  const cols: string[] = (res?.tableData?.columns || []).map((c: any) => c.name);
  return (res?.tableData?.rows || []).map((row: any) => Array.isArray(row) ? Object.fromEntries(cols.map((c, i) => [c, row[i]])) : row);
}

async function rpc(fn: string, body: unknown) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST", headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (r.status >= 400) throw new Error(`RPC ${fn}: ${r.status} ${await r.text()}`);
}

const n = (v: unknown) => parseInt(String(v ?? "0"), 10) || 0;

// Sesiones que aterrizan en /products/<handle>: la intención más limpia que
// expone ShopifyQL sin Plus. No cuenta a quien entra por la home y navega al
// producto, así que es un piso, no el total.
async function intentByProduct(t: string, since: string, until: string) {
  const rows = await ql(t, `FROM sessions SHOW sessions, sessions_with_cart_additions, sessions_that_reached_checkout, sessions_that_completed_checkout GROUP BY landing_page_path ORDER BY sessions DESC LIMIT 400 SINCE ${since} UNTIL ${until}`);
  const out: Record<string, { s: number; c: number; k: number; p: number }> = {};
  for (const r of rows) {
    const m = String(r.landing_page_path || "").match(/^\/products\/([^/?#]+)/);
    if (!m) continue;
    const h = m[1];
    const cur = out[h] || { s: 0, c: 0, k: 0, p: 0 };
    cur.s += n(r.sessions); cur.c += n(r.sessions_with_cart_additions); cur.k += n(r.sessions_that_reached_checkout); cur.p += n(r.sessions_that_completed_checkout);
    out[h] = cur;
  }
  return out;
}

// Búsquedas: qué piden y si encontraron algo. Dos datasets: search_queries (clics)
// y searches (si hubo resultados).
async function searches(t: string) {
  const [q, s] = await Promise.all([
    ql(t, `FROM search_queries SHOW search_queries, search_queries_with_clicks GROUP BY search_query ORDER BY search_queries DESC LIMIT 200 SINCE -30d UNTIL today`),
    ql(t, `FROM searches SHOW searches GROUP BY search_query, search_results_were_returned ORDER BY searches DESC LIMIT 400 SINCE -30d UNTIL today`),
  ]);
  const noResults = new Set(s.filter(r => String(r.search_results_were_returned) === "false").map(r => String(r.search_query).toLowerCase().trim()));
  return q.map(r => ({ query: String(r.search_query).toLowerCase().trim(), searches30: n(r.search_queries), clicks30: n(r.search_queries_with_clicks), had_results: !noResults.has(String(r.search_query).toLowerCase().trim()) }))
    .filter(r => r.query);
}

Deno.serve(async () => {
  const started = Date.now();
  const out: Record<string, unknown> = {};
  try {
    const t = await token();
    const [d30, d7, prev] = await Promise.all([
      intentByProduct(t, "-30d", "today"), intentByProduct(t, "-7d", "today"), intentByProduct(t, "-60d", "-31d"),
    ]);
    const handles = new Set([...Object.keys(d30), ...Object.keys(d7), ...Object.keys(prev)]);
    const rows = [...handles].map(h => ({
      handle: h,
      sessions30: d30[h]?.s ?? 0, carts30: d30[h]?.c ?? 0, checkouts30: d30[h]?.k ?? 0, purchases30: d30[h]?.p ?? 0,
      sessions7: d7[h]?.s ?? 0, carts7: d7[h]?.c ?? 0, purchases7: d7[h]?.p ?? 0,
      sessions_prev30: prev[h]?.s ?? 0, carts_prev30: prev[h]?.c ?? 0, purchases_prev30: prev[h]?.p ?? 0,
    }));
    await rpc("rpc_upsert_product_intent", { rows });
    out.products = rows.length;

    const funnel = await ql(t, `FROM sessions SHOW sessions, sessions_with_cart_additions, sessions_that_reached_checkout, sessions_that_completed_checkout TIMESERIES day SINCE -60d UNTIL today`);
    const days = funnel.map(r => ({ day: String(r.day).slice(0, 10), sessions: n(r.sessions), carts: n(r.sessions_with_cart_additions), checkouts: n(r.sessions_that_reached_checkout), purchases: n(r.sessions_that_completed_checkout) }))
      .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d.day));
    await rpc("rpc_upsert_store_funnel", { rows: days });
    out.funnel_days = days.length;

    try {
      const sq = await searches(t);
      await rpc("rpc_replace_store_searches", { rows: sq });
      out.searches = sq.length;
    } catch (e) { out.searches_error = String(e); }

    out.seconds = (Date.now() - started) / 1000;
    return Response.json(out);
  } catch (e) {
    console.error("refresh-demand:", e);
    return Response.json({ ...out, error: String(e) }, { status: 500 });
  }
});

// LUXUR Ops · inv-subir-alertas — aviso de "hay que subir" (push)
// Corre cada 15 min (pg_cron → sync_call), justo después de que inv-shopify descuenta las ventas POS.
// Una talla entra al aviso cuando se acaba en la tienda (tienda <= 0), hay en la bodega (bodega > 0),
// el producto no está archivado y la talla no está marcada "no subir". Todo sale de la vista
// inv_por_talla (regla 1). Se avisa UNA vez por talla: inv_subir_avisos guarda lo ya avisado y la fila
// se borra cuando la talla vuelve a tener unidades en tienda (o se acaba también en bodega), así que la
// próxima vez que se agote vuelve a avisar. Lo nuevo de una corrida va en una sola notificación.
// A quién: team_members activos con el permiso 'subir' (regla 2: permisos como datos).

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const APNS_KEY_ID = Deno.env.get("APNS_KEY_ID") || "";
const APNS_TEAM_ID = Deno.env.get("APNS_TEAM_ID") || "";
const APNS_BUNDLE_ID = Deno.env.get("APNS_BUNDLE_ID") || "com.psalazar.luxurops";
const APNS_PRIVATE_KEY = Deno.env.get("APNS_PRIVATE_KEY") || "";
const APNS_ENDPOINT = "https://api.push.apple.com";
const APP_URL = (Deno.env.get("APP_BASE_URL") || "https://ops.luxurjeans.com").replace(/\/+$/, "");
const H = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json" };

const rest = async (path: string, init: RequestInit = {}) => {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`${path.split("?")[0]}: ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : await r.json().catch(() => null);
};

// ── APNs (igual que inventory-alerts) ──
let jwtCache: { token: string; exp: number } | null = null;
const b64url = (b: Uint8Array | string) => btoa(typeof b === "string" ? b : String.fromCharCode(...b)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
async function apnsJWT() {
  const now = Math.floor(Date.now() / 1000);
  if (jwtCache && jwtCache.exp > now + 60) return jwtCache.token;
  if (!APNS_KEY_ID || !APNS_TEAM_ID || !APNS_PRIVATE_KEY) throw new Error("APNs no configurado");
  const pem = APNS_PRIVATE_KEY.replace(/-----BEGIN PRIVATE KEY-----/, "").replace(/-----END PRIVATE KEY-----/, "").replace(/\s+/g, "");
  const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)).buffer, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = `${b64url(JSON.stringify({ alg: "ES256", kid: APNS_KEY_ID, typ: "JWT" }))}.${b64url(JSON.stringify({ iss: APNS_TEAM_ID, iat: now }))}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(head));
  jwtCache = { token: `${head}.${b64url(new Uint8Array(sig))}`, exp: now + 3000 };
  return jwtCache.token;
}
async function push(emails: string[], title: string, body: string) {
  if (!emails.length) return { tokens: 0, ok: 0 };
  const q = new URLSearchParams({ select: "device_token,platform", user_email: `in.(${emails.map((e) => `"${e.toLowerCase()}"`).join(",")})` });
  const tokens = ((await rest(`push_tokens?${q}`)) || []).filter((t: any) => t.platform === "ios");
  if (!tokens.length) return { tokens: 0, ok: 0 };
  const jwt = await apnsJWT();
  const payload = JSON.stringify({ aps: { alert: { title, body }, sound: "default" }, alertType: "subir", appUrl: `${APP_URL}/#bodega` });
  let ok = 0;
  await Promise.all(tokens.map(async (t: any) => {
    try {
      const r = await fetch(`${APNS_ENDPOINT}/3/device/${t.device_token}`, { method: "POST", headers: { authorization: `bearer ${jwt}`, "apns-topic": APNS_BUNDLE_ID, "apns-push-type": "alert", "apns-priority": "10", "content-type": "application/json" }, body: payload });
      if (r.ok) ok++; else await r.text();
    } catch (_) { /* un dispositivo caído no tumba la corrida */ }
  }));
  return { tokens: tokens.length, ok };
}

const corto = (n: string) => String(n || "").replace(/^JEAN\s+/i, "").replace(/\s+/g, " ").trim().toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()).slice(0, 34);
const ORDEN = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "Única"];

// Pura: de las tallas agotadas nuevas al texto de la notificación
export function mensaje(nuevas: { nombre: string; size: string }[]) {
  const porProd = new Map<string, string[]>();
  for (const x of nuevas) porProd.set(x.nombre, [...(porProd.get(x.nombre) || []), x.size]);
  const partes = [...porProd].map(([n, ts]) => `${corto(n)} ${ts.sort((a, b) => ORDEN.indexOf(a) - ORDEN.indexOf(b)).join(", ")}`);
  const ver = partes.slice(0, 4), resto = partes.length - ver.length;
  const n = nuevas.length;
  return {
    title: n === 1 ? "Hay que subir 1 talla a la tienda" : `Hay que subir ${n} tallas a la tienda`,
    body: `Se ${n === 1 ? "acabó" : "acabaron"} en tienda y hay en bodega: ${ver.join(" · ")}${resto > 0 ? ` y ${resto} ${resto === 1 ? "producto" : "productos"} más` : ""}`.slice(0, 230),
  };
}

Deno.serve(async () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  try {
    const [filas, avisos, quien] = await Promise.all([
      rest("inv_por_talla?select=product_id,nombre,size,tienda,bodega,no_subir&archivado=is.false&tienda=lte.0&bodega=gt.0"),
      rest("inv_subir_avisos?select=product_id,size"),
      rest("team_members?select=email&active=is.true&perms=cs.{subir}"),
    ]);
    const k = (x: any) => `${x.product_id}|${x.size}`;
    const agotadas = (filas || []).filter((x: any) => !x.no_subir);
    const ya = new Set((avisos || []).map(k)), ahora = new Set(agotadas.map(k));
    // Lo que ya no está agotado (o ya no hay en bodega) se rearma para la próxima vez
    const rearmar = (avisos || []).filter((x: any) => !ahora.has(k(x)));
    for (const x of rearmar) await rest(`inv_subir_avisos?product_id=eq.${encodeURIComponent(x.product_id)}&size=eq.${encodeURIComponent(x.size)}`, { method: "DELETE" });
    const nuevas = agotadas.filter((x: any) => !ya.has(k(x)));
    if (!nuevas.length) return json(200, { status: "ok", agotadas: agotadas.length, nuevas: 0, rearmadas: rearmar.length });
    const emails = (quien || []).map((t: any) => t.email);
    const m = mensaje(nuevas);
    const res = await push(emails, m.title, m.body);
    // Solo se da por avisado si la notificación le llegó al menos a un dispositivo; si no, se reintenta
    if (res.ok > 0) await rest("inv_subir_avisos", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(nuevas.map((x: any) => ({ product_id: x.product_id, size: x.size }))) });
    return json(200, { status: "ok", agotadas: agotadas.length, nuevas: nuevas.length, rearmadas: rearmar.length, destinatarios: emails.length, dispositivos: res.tokens, entregadas: res.ok, titulo: m.title });
  } catch (e) {
    console.error("inv-subir-alertas", e);
    return json(500, { status: "error", error: String((e as Error).message || e) });
  }
});

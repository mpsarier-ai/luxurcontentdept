// LUXUR Ops · prueba de humo
// Abre cada página con Supabase simulado y falla si hay un error de JavaScript, un
// console.error propio de la app, o si no aparece el elemento que prueba que la
// página terminó de pintar. Corre local (`node tests/smoke.mjs`) y en GitHub Actions
// antes de que Netlify publique.
//
// Qué NO prueba: datos reales, Shopify, estilos. Para eso están los ojos.
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = Number(process.env.SMOKE_PORT || 4173);
const EXEC = process.env.SMOKE_CHROMIUM || undefined; // ruta a un chromium alterno (sandbox)
const SHOW = process.argv.includes('--verbose');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon' };

// Páginas y la señal de que cargaron. `ready` se evalúa en la página.
const PAGES = [
  { url: '/index.html', name: 'Inicio (hub)', ready: () => document.getElementById('hubGreeting')?.textContent.trim().length > 0 && !document.getElementById('loginOverlay')?.classList.contains('show') },
  { url: '/index.html#marketing', name: 'Marketing', ready: () => !document.getElementById('hubMarketing')?.hidden && (document.getElementById('tdCard')?.textContent || '').trim().length > 0 && !!document.getElementById('launchSheet') },
  { url: '/index.html#produccion', name: 'Producción', ready: () => !document.getElementById('hubProduccion')?.hidden && (document.getElementById('inHero')?.textContent || '').trim().length > 0 && document.querySelectorAll('#inItems .inc').length > 0 && !/Cargando/.test(document.getElementById('sbHero')?.textContent || 'Cargando') },
  { url: '/index.html#fashionalytics', name: 'Analytics', ready: () => !document.getElementById('hubFashionalytics')?.hidden && document.querySelectorAll('#anResumen .rz-tile').length === 4 && !!document.querySelector('#anResumen .rz-head .rz-strip .d') && document.querySelectorAll('#smCards .sm-card').length > 0 && document.querySelectorAll('#prodStatus .fj-g').length > 1 && document.querySelectorAll('#prodStatus .fj-card').length > 0 && !!document.getElementById('stKpis'), act: analyticsActs },
  { url: '/index.html#bodega', name: 'Inventario', ready: () => !document.getElementById('hubBodega')?.hidden && document.querySelectorAll('#ivTienda .ivc').length > 0 && !/Cargando/.test(document.getElementById('ivHero')?.textContent || 'Cargando') && document.querySelectorAll('#ivRevisar .ivo').length > 0 && document.querySelectorAll('#ivSubir .ivr').length > 0 && document.querySelectorAll('#ivMovs .ivm').length > 0 },
  { url: '/index.html#tienda', name: 'Tienda (caja y pendientes)', ready: () => !document.getElementById('hubTienda')?.hidden && !/Cargando/.test(document.getElementById('cjHero')?.textContent || 'Cargando') && document.querySelectorAll('#cjPend .ivm').length > 0 && /\$/.test(document.getElementById('cjCaja')?.textContent || '') && !!document.getElementById('cjDia') },
  { url: '/index.html#envios', name: 'Envíos', ready: () => !document.getElementById('hubEnvios')?.hidden && (document.getElementById('envHero')?.textContent || '').trim().length > 0 && document.querySelectorAll('#envList .shp').length > 0 },
  { url: '/index.html#matutino', name: 'Resumen matutino', ready: () => !document.getElementById('hubMatutino')?.hidden && document.querySelectorAll('#mtBody .mt-d').length === 3 && !!document.querySelector('#mtBody .rz-strip .d') && !/NaN|undefined/.test(document.getElementById('mtBody')?.textContent || '') },
  { url: '/calendars/calendar.html?id=semana-test', name: 'Calendario semanal', ready: () => /Semana/.test(document.getElementById('heroK')?.textContent || '') },
  { url: '/coleccion.html', name: 'Atelier (colección)', ready: () => document.getElementById('gate')?.style.display === 'none' },
  { url: '/bodega.html', name: 'Bodega 3D', ready: () => !!document.querySelector('canvas') || !!document.querySelector('.sheet, [class*="sh"]'), optional: true },
  { url: '/supplier.html', name: 'Portal proveedor (sin token)', ready: () => document.body.textContent.trim().length > 0 },
  { url: '/tienda.html', name: 'Tienda', ready: () => document.body.textContent.trim().length > 0 },
];

// Analytics: ver otro mes, otro día y lo más vendido al entrar a cada canal
async function analyticsActs(page) {
  const txt = (sel) => page.locator(sel).first().innerText();
  const espera = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000 });
  const mes = await txt('#anResumen .rz-head .rz-pick');
  await page.click('[data-rz-mes][aria-label="Mes anterior"]');
  await espera(() => /Cerró en/.test(document.querySelector('#anResumen .rz-h')?.textContent || ''));
  if (await txt('#anResumen .rz-head .rz-pick') === mes) throw new Error('el mes no cambió');
  await page.click('#anResumen .rz-tile[data-rz-tab="tienda"]');
  await espera(() => document.querySelectorAll('#anTopList li').length === 2 && document.querySelector('[data-st="custom"]').classList.contains('active'));
  await page.click('[data-rz-back]');
  await page.click('[data-rz-mes][aria-label="Mes siguiente"]');
  await espera(() => /Vamos en|Llevamos/.test(document.querySelector('#anResumen .rz-h')?.textContent || ''));
  await page.click('[data-rz-dia][aria-label="Día anterior"]');
  await espera(() => document.querySelector('#anResumen .rz-today .rz-pick')?.textContent.trim() === 'Ayer');
  for (const [c, n] of [['online', 1], ['whatsapp', 1], ['falabella', 0]]) {
    await page.click(`#anResumen .rz-tile[data-rz-tab="${c}"]`);
    await espera(([k]) => !/Consultando/.test(document.getElementById('anTopList').textContent) && document.querySelectorAll('#anTopList li').length === k, [n]);
    await page.click('[data-rz-back]');
  }
}

// Ruido que no es culpa de la app: red bloqueada, fuentes, CDNs, Capacitor fuera del iPhone.
const IGNORE = [
  /Failed to load resource/i, /net::ERR_/i, /ERR_NAME_NOT_RESOLVED/i, /fonts\.g(oogle|static)apis/i,
  /cdn\.jsdelivr|unpkg|esm\.sh\/@capacitor/i, /push init|pushLog|no native PushNotifications/i,
  /WebGL|GPU stall|swiftshader/i, /favicon/i, /third-party cookie/i,
];
const isNoise = (t) => IGNORE.some(r => r.test(t));

function serve() {
  return new Promise((ok) => {
    const srv = createServer(async (req, res) => {
      const u = new URL(req.url, 'http://x');
      let p = normalize(decodeURIComponent(u.pathname)).replace(/^(\.\.[/\\])+/, '');
      if (p === '/' || p === '\\') p = '/index.html';
      const file = join(ROOT, p);
      try {
        const st = await stat(file);
        if (!st.isFile()) throw new Error('dir');
        res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        createReadStream(file).pipe(res);
      } catch { res.writeHead(404); res.end('not found'); }
    });
    srv.listen(PORT, '127.0.0.1', () => ok(srv));
  });
}

async function main() {
  const srv = await serve();
  const mock = await readFile(join(ROOT, 'tests/mock-supabase.js'), 'utf8');
  const browser = await chromium.launch({ executablePath: EXEC, args: ['--use-gl=swiftshader', '--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 414, height: 896 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(mock);
  // supabase-js desde esm.sh → módulo falso que devuelve el mock (así las páginas que no miran
  // window.__mockSupabase también quedan simuladas). El resto de CDNs sigue a la red.
  await ctx.route(/esm\.sh\/@supabase\/supabase-js/, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: 'export function createClient(){ return window.__mockSupabase; }' }));
  await ctx.route(/esm\.sh\/@capacitor/, (route) => route.abort());
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
  await ctx.route(/functions\/v1\/top-ventas/, (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, body: JSON.stringify({ rows: [
    { titulo: 'JEAN WIDE LEG FIT Dirty Azul', unidades: 9, ventas: 1656302, canales: { tienda: { u: 6, v: 1104201 }, online: { u: 3, v: 552101 } } },
    { titulo: 'TANK TOP WASHED GRIS', unidades: 3, ventas: 199159, canales: { tienda: { u: 2, v: 132773 }, whatsapp: { u: 1, v: 66386 } } },
  ] }) }));

  let failed = 0;
  for (const pg of PAGES) {
    const page = await ctx.newPage();
    const errors = [], logs = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { const t = m.text(); logs.push(`${m.type()}: ${t}`); if (m.type() === 'error' && !isNoise(t)) errors.push(`console.error: ${t}`); });
    let ready = false, why = '';
    try {
      await page.goto(`http://127.0.0.1:${PORT}${pg.url}`, { waitUntil: 'load', timeout: 20000 });
      await page.waitForFunction(pg.ready, null, { timeout: 12000 });
      if (pg.act) await pg.act(page);
      ready = true;
    } catch (e) { why = e.message.split('\n')[0]; }
    const cdnDown = logs.some(l => /cdn\.jsdelivr.*(ERR_|Failed)/i.test(l) || /Failed to fetch dynamically imported module/i.test(l)) || errors.some(e => /Failed to fetch dynamically imported module|importmap|three/i.test(e));
    const realErrors = errors.filter(e => !(pg.optional && cdnDown && /three|import/i.test(e)));
    const ok = (ready || (pg.optional && cdnDown)) && realErrors.length === 0;
    if (!ok) failed++;
    console.log(`${ok ? '✓' : '✗'} ${pg.name}  ${pg.url}${ok ? '' : `\n    ${ready ? '' : 'no pintó: ' + why}`}`);
    if (!ok || SHOW) { realErrors.forEach(e => console.log('    ' + e)); if (SHOW) logs.slice(0, 40).forEach(l => console.log('      · ' + l)); }
    if (pg.optional && cdnDown && ready === false) console.log('    (3D omitida: el CDN de three.js no está al alcance en esta red)');
    await page.close();
  }
  await browser.close(); srv.close();
  console.log(failed ? `\n${failed} página(s) con problemas` : '\nTodo en orden');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

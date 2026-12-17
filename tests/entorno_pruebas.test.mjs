// El CRM de PRUEBAS nunca habla con la base real (Mood Manager 0.3.0, entorno aislado).
//
//   node tests/entorno_pruebas.test.mjs
//
// · config.js en el navegador: en cualquier dirección que no sea la del CRM de pruebas, la base real (como siempre); en la del CRM de
//   pruebas, la base de pruebas que dan las variables de Vercel, y si no se puede, NADA (nunca la real), con un cartel fijo.
// · api/_entorno.js: /api/catalogo?_f=config solo existe en pruebas; un CRM de pruebas sin su base queda SIN base en _catalogo.js
//   y compartir.js (antes caían a la real); la Bandeja (fija al servidor y la base reales) no anda en pruebas.
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const RAIZ = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const CONFIG = fs.readFileSync(RAIZ + 'config.js', 'utf8');
const REAL = 'https://oqvmiozafgogfcclwseu.supabase.co';
const PRUEBA = 'https://abcdefghijklmnopqrst.supabase.co';

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + det}`); };

// ── config.js con un navegador de mentira ──────────────────────────────────────────────────────────────────────────────
function correrConfig(host, respuesta) {
  const pedidos = [];
  const hijos = [];
  const doc = {
    title: 'CRM', body: { appendChild: (n) => hijos.push(n) },
    getElementById: (id) => hijos.find((h) => h.id === id) || null,
    createElement: () => ({ style: {}, setAttribute() {} }),
    addEventListener() {}
  };
  class XHR {
    open(m, u, asinc) { this.m = m; this.u = u; this.asinc = asinc; }
    send() {
      pedidos.push({ m: this.m, u: this.u, asinc: this.asinc });
      if (respuesta instanceof Error) throw respuesta;
      this.status = respuesta.status; this.responseText = JSON.stringify(respuesta.json);
    }
  }
  const win = { location: { hostname: host } };
  vm.runInNewContext(CONFIG, { window: win, document: doc, XMLHttpRequest: XHR, JSON, String });
  return { cfg: win.__APP_CONFIG__, pedidos, cartel: hijos.find((h) => h.id === 'cartel-entorno-pruebas'), titulo: doc.title };
}

const bien = { status: 200, json: { SUPABASE_URL: PRUEBA, SUPABASE_ANON_KEY: 'anon-pruebas', ENTORNO: 'pruebas' } };
for (const host of ['iphonemood.com', 'www.iphonemood.com', 'WWW.IPHONEMOOD.COM']) {
  const r = correrConfig(host, bien);
  check(`config.js en ${host} (el CRM real): la base real, sin pedir nada ni cartel`, r.cfg.SUPABASE_URL === REAL && r.pedidos.length === 0 && !r.cartel, JSON.stringify(r.cfg));
}
const real = { status: 200, json: { ENTORNO: 'produccion' } };
for (const host of ['iphonemood-crm.vercel.app', 'iphonemood-crm-git-main-imgroup.vercel.app', 'localhost']) {
  const r = correrConfig(host, real);
  check(`config.js en ${host}: pregunta, su servidor dice "produccion" → la base real, sin cartel`, r.cfg.SUPABASE_URL === REAL && r.pedidos.length === 1 && !r.cartel, JSON.stringify(r.cfg));
}
for (const host of ['pruebas.iphonemood.com.ar', 'iphonemood-crm-pruebasx.vercel.app', 'crm.otro-dominio.com']) {
  const r = correrConfig(host, bien);
  check(`config.js en ${host} (un dominio propio del proyecto de pruebas): su servidor dice "pruebas" → la base de PRUEBAS (nunca la real)`, r.cfg.SUPABASE_URL === PRUEBA && !!r.cartel, JSON.stringify(r.cfg));
}
for (const [n, resp] of [['404', { status: 404, json: {} }], ['red', new Error('red')], ['produccion con claves', { status: 200, json: { ENTORNO: 'produccion', SUPABASE_URL: PRUEBA, SUPABASE_ANON_KEY: 'x' } }], ['sin ENTORNO', { status: 200, json: { SUPABASE_URL: PRUEBA, SUPABASE_ANON_KEY: 'x' } }]]) {
  const r = correrConfig('pruebas.iphonemood.com.ar', resp);
  check(`config.js en una dirección desconocida con ${n}: configuración VACÍA (nunca la real por descarte)`, r.cfg.SUPABASE_URL === '' && /SIN CONFIGURAR/.test(r.cartel?.textContent || ''), JSON.stringify(r.cfg));
}
for (const host of ['iphonemood-crm-pruebas.vercel.app', 'iphonemood-crm-pruebas-git-claude-mm-bloque-a-imgroup.vercel.app', 'IPHONEMOOD-CRM-PRUEBAS.vercel.app']) {
  const r = correrConfig(host, bien);
  check(`config.js en ${host}: la base de pruebas, pedida una vez y sincrónica`, r.cfg.SUPABASE_URL === PRUEBA && r.cfg.SUPABASE_ANON_KEY === 'anon-pruebas'
    && r.pedidos.length === 1 && r.pedidos[0].u === '/api/catalogo?_f=config' && r.pedidos[0].asinc === false, JSON.stringify(r));
  check(`config.js en ${host}: cartel ENTORNO DE PRUEBAS y título marcado`, !!r.cartel && /ENTORNO DE PRUEBAS · base de pruebas/.test(r.cartel.textContent) && r.titulo.startsWith('[PRUEBAS]'));
}
const malas = [
  ['sin respuesta (red)', new Error('red')],
  ['503', { status: 503, json: { error: 'x' } }],
  ['la base REAL', { status: 200, json: { SUPABASE_URL: REAL, SUPABASE_ANON_KEY: 'x' } }],
  ['un dominio propio', { status: 200, json: { SUPABASE_URL: 'https://base.iphonemood.com.ar', SUPABASE_ANON_KEY: 'x' } }],
  ['sin clave', { status: 200, json: { SUPABASE_URL: PRUEBA } }],
  ['con camino', { status: 200, json: { SUPABASE_URL: PRUEBA + '/rest', SUPABASE_ANON_KEY: 'x' } }],
];
for (const [n, resp] of malas) {
  const r = correrConfig('iphonemood-crm-pruebas.vercel.app', resp);
  check(`config.js de pruebas con ${n}: configuración VACÍA (nunca la real) y cartel de "sin configurar"`, r.cfg.SUPABASE_URL === '' && r.cfg.SUPABASE_ANON_KEY === ''
    && !!r.cartel && /SIN CONFIGURAR/.test(r.cartel.textContent), JSON.stringify(r.cfg));
}

// ── api/_entorno.js y los módulos que caían a la base real ─────────────────────────────────────────────────────────────
function cargarLimpio(env) {
  for (const k of Object.keys(process.env)) if (['MM_ENTORNO', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'VERCEL'].includes(k) || k.startsWith('VERCEL_')) delete process.env[k];
  Object.assign(process.env, env);
  for (const k of Object.keys(require.cache)) if (k.includes(`${'api'}`)) delete require.cache[k];
}
function respuesta() {
  const r = { code: 0, headers: {}, body: null, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  return r;
}

cargarLimpio({});
let ent = require(RAIZ + 'api/_entorno.js');
check('fuera de Vercel (esta computadora): local; los módulos usan la variable o el respaldo, como siempre', ent.identidad() === 'local' && ent.esPruebas() === false && ent.base('R', 'A').url === 'R');
let r = respuesta(); ent.config({ method: 'GET' }, r);
check('fuera de Vercel: _f=config NO dice "produccion" (503, sin base): config.js nunca elige la real por descarte (Codex 1)', r.code === 503 && !r.body.ENTORNO && !r.body.SUPABASE_URL);
check('fuera de Vercel: _catalogo.js carga con la base real de respaldo (como siempre)', require(RAIZ + 'api/_catalogo.js').SUPABASE_URL === REAL);
// Un proyecto de Vercel que no se reconoce (sin MM_ENTORNO, otro dominio; o el real sin sus variables de sistema): NINGUNA base.
for (const env of [{ VERCEL: '1' }, { VERCEL_ENV: 'preview' }, { VERCEL_PROJECT_ID: 'p' }, { VERCEL_REGION: 'gru1' }, { VERCEL: '1', VERCEL_PROJECT_PRODUCTION_URL: 'otro-proyecto.vercel.app', VERCEL_URL: 'otro-proyecto-abc.vercel.app' }]) {
  cargarLimpio(env);
  ent = require(RAIZ + 'api/_entorno.js'); r = respuesta(); ent.config({ method: 'GET' }, r);
  check(`proyecto que no se reconoce (${JSON.stringify(env)}): ni producción ni pruebas; sin base, _f=config 503, la Bandeja cerrada (Codex 1)`,
    ent.identidad() === null && ent.esPruebas() === true && ent.base('R', 'A').url === '' && r.code === 503 && require(RAIZ + 'api/_catalogo.js').SUPABASE_URL === '', JSON.stringify(r.body));
}

for (const [n, env] of [['VERCEL_PROJECT_PRODUCTION_URL', { VERCEL_PROJECT_PRODUCTION_URL: 'iphonemood-crm-pruebas.vercel.app' }],
  ['VERCEL_URL', { VERCEL_URL: 'iphonemood-crm-pruebas-abc123-imgroup.vercel.app' }],
  ['VERCEL_URL aunque MM_ENTORNO diga produccion', { MM_ENTORNO: 'produccion', VERCEL_URL: 'iphonemood-crm-pruebas-abc123-imgroup.vercel.app' }]]) {
  cargarLimpio(env);
  check(`proyecto de pruebas sin MM_ENTORNO (${n}): nunca producción y sin SUPABASE_URL queda SIN base`, require(RAIZ + 'api/_entorno.js').esPruebas() && require(RAIZ + 'api/_entorno.js').identidad() !== 'produccion' && require(RAIZ + 'api/_catalogo.js').SUPABASE_URL === '');
}
cargarLimpio({ VERCEL: '1', VERCEL_PROJECT_PRODUCTION_URL: 'iphonemood.com', VERCEL_URL: 'iphonemood-crm-git-x-imgroup.vercel.app' });
ent = require(RAIZ + 'api/_entorno.js'); r = respuesta(); ent.config({ method: 'GET' }, r);
check('el proyecto real en Vercel (su dominio de producción es iphonemood.com, también en una vista previa): producción; _f=config dice "produccion"',
  ent.identidad() === 'produccion' && ent.esPruebas() === false && require(RAIZ + 'api/_catalogo.js').SUPABASE_URL === REAL && r.code === 200 && r.body.ENTORNO === 'produccion');
cargarLimpio({ VERCEL: '1', MM_ENTORNO: 'produccion' });
ent = require(RAIZ + 'api/_entorno.js'); r = respuesta(); ent.config({ method: 'GET' }, r);
check('MM_ENTORNO=produccion: no es pruebas; _f=config dice "produccion" sin claves', ent.esPruebas() === false && r.code === 200 && r.body.ENTORNO === 'produccion' && !r.body.SUPABASE_URL);

for (const [n, env] of [
  ['sin SUPABASE_URL', { MM_ENTORNO: 'pruebas', SUPABASE_ANON_KEY: 'a' }],
  ['con la base REAL', { MM_ENTORNO: 'pruebas', SUPABASE_URL: REAL, SUPABASE_ANON_KEY: 'a' }],
  ['con la base real con barra', { MM_ENTORNO: 'pruebas', SUPABASE_URL: REAL + '/', SUPABASE_ANON_KEY: 'a' }],
  ['sin SUPABASE_ANON_KEY', { MM_ENTORNO: 'pruebas', SUPABASE_URL: PRUEBA }],
]) {
  cargarLimpio(env);
  const cat = require(RAIZ + 'api/_catalogo.js');
  let fallo = false; const fr = globalThis.fetch; let pedidos = 0; globalThis.fetch = async (u) => { pedidos++; return fr(u); };
  try { await cat.supa('/rest/v1/configuracion?select=valor'); } catch { fallo = true; } finally { globalThis.fetch = fr; }
  check(`pruebas ${n}: _catalogo.js queda SIN base (vacía, antes caía a la real) y un pedido falla sin salir`, cat.SUPABASE_URL === '' && cat.SUPABASE_ANON === '' && fallo && pedidos <= 1);
  require(RAIZ + 'api/compartir.js');
  ent = require(RAIZ + 'api/_entorno.js'); r = respuesta(); ent.config({ method: 'GET' }, r);
  check(`pruebas ${n}: _f=config da 503 y no entrega ninguna base`, r.code === 503 && !r.body.SUPABASE_URL);
}

cargarLimpio({ MM_ENTORNO: 'pruebas', SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_ANON_KEY: 'a' });
check('pruebas automáticas en esta computadora: _catalogo.js usa la imitación local', require(RAIZ + 'api/_catalogo.js').SUPABASE_URL === 'http://127.0.0.1:54321');
cargarLimpio({ MM_ENTORNO: 'pruebas', SUPABASE_URL: PRUEBA + '/', SUPABASE_ANON_KEY: 'anon-pruebas' });
check('pruebas bien configurado: _catalogo.js usa la base de pruebas', require(RAIZ + 'api/_catalogo.js').SUPABASE_URL === PRUEBA + '/');
ent = require(RAIZ + 'api/_entorno.js'); r = respuesta(); ent.config({ method: 'GET' }, r);
check('pruebas bien configurado: _f=config da la base de pruebas, sin caché', r.code === 200 && r.body.SUPABASE_URL === PRUEBA && r.body.SUPABASE_ANON_KEY === 'anon-pruebas' && r.headers['cache-control'] === 'no-store');
r = respuesta(); ent.config({ method: 'POST' }, r);
check('pruebas: _f=config solo GET', r.code === 405);
r = respuesta(); await require(RAIZ + 'api/catalogo.js')({ method: 'GET', query: { _f: 'config' }, headers: {}, url: '/api/catalogo?_f=config' }, r);
check('pruebas: /api/catalogo?_f=config llega a la configuración (sin clave del catálogo)', r.code === 200 && r.body.SUPABASE_URL === PRUEBA);

// La Bandeja en pruebas: 503 sin llamar a nada (apunta fija al servidor y la base reales).
process.env.INBOX_USER = 'u'; process.env.INBOX_PASSWORD = 'p';
const fetchReal = globalThis.fetch; let llamadas = 0; globalThis.fetch = async () => { llamadas++; throw new Error('no'); };
cargarLimpio({ MM_ENTORNO: 'pruebas', SUPABASE_URL: PRUEBA, SUPABASE_ANON_KEY: 'a' });
r = respuesta(); await require(RAIZ + 'api/bandeja.js')({ method: 'GET', headers: { 'x-crm-token': 't' }, url: '/api/bandeja/chats', socket: { remoteAddress: '1.2.3.4' } }, r);
check('pruebas: la Bandeja da 503 y no llama a nada', r.code === 503 && llamadas === 0, `${r.code} ${llamadas}`);
cargarLimpio({});
r = respuesta(); await require(RAIZ + 'api/bandeja.js')({ method: 'GET', headers: {}, url: '/api/bandeja/chats', socket: { remoteAddress: '1.2.3.5' } }, r);
check('CRM real: la Bandeja sigue igual (sin token → 401)', r.code === 401, String(r.code));
globalThis.fetch = fetchReal;

console.log(`\n${ok} pasan, ${fail} fallan`);
process.exit(fail ? 1 : 0);

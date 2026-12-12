// Pruebas de la entrada de Mood Manager (api/_mm.js, atendida por api/catalogo.js por la reescritura /api/mm/*), con Supabase
// SIMULADO. Carga el código real. La lógica de la base se prueba en tests/sql/mm_base.sql.test.mjs; la integración de este
// archivo con la base real (pglite detrás de una imitación de PostgREST), en tests/sql/mm_endpoint.integracion.test.mjs.
//
//   node tests/mm_endpoint.test.mjs
//
// Contrato 1.2, tarea C3: clave mala → 401 (comparación en tiempo constante, por hash); una clave por entorno; sin redirecciones;
// sin logs de cuerpos ni claves; nunca GET hacia la base; la incertidumbre de una escritura se informa como tal.
import fs from 'node:fs';
import { createRequire } from 'node:module';

process.env.MM_ENTORNO = 'pruebas';
process.env.MM_KEY_PRUEBAS = 'clave-de-mood-manager-PRUEBAS-0001-abcdef';
process.env.MM_KEY_PRODUCCION = 'clave-de-mood-manager-PRODUCCION-0002-abcdef';
process.env.MM_RPC_SECRET = 'secreto-rpc-mm-de-prueba-0003-abcdefabcdefabcdef';
process.env.SUPABASE_URL = 'https://abcdefghijpruebas123.supabase.co';
process.env.SUPABASE_ANON_KEY = 'anon-de-prueba';

const require = createRequire(import.meta.url);
const RAIZ = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const catalogo = require(RAIZ + 'api/catalogo.js');

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + det}`); };

const ACTOR = 'U-1000000000000003';
const OP = '6f1c2a54-3b7e-4c1d-9a8e-2f4b6c8d0e1f';
const llamadas = [];
let respuestaBase = { status: 200, json: { status: 200, cuerpo: { ok: true, operacionId: OP, estado: 'hecha' } } };
let falloRed = null;
const logs = [];
console.error = (...a) => { logs.push(a.join(' ')); };
console.log = ((orig) => (...a) => { const t = a.join(' '); if (t.startsWith('mm:')) logs.push(t); else orig(...a); })(console.log);

globalThis.fetch = async (url, opts = {}) => {
  llamadas.push({ url: String(url), method: opts.method, headers: opts.headers, redirect: opts.redirect, body: opts.body ? JSON.parse(opts.body) : null });
  if (falloRed) { const e = new Error('fallo con datos privados 5493415550000'); e.name = falloRed; throw e; }
  return { ok: respuestaBase.status < 300, status: respuestaBase.status, json: async () => respuestaBase.json };
};

let ipN = 0;
async function pedir({ metodo = 'POST', ruta = `operaciones/${OP}/reconciliar`, clave = process.env.MM_KEY_PRUEBAS, actor = ACTOR, cuerpo = { negocio: 'im' }, ip = null, query = null } = {}) {
  const headers = { 'x-forwarded-for': ip || `10.0.${Math.floor(++ipN / 250)}.${ipN % 250}` };
  if (clave !== null) headers['x-mm-key'] = clave;
  if (actor !== null) headers['x-mm-actor'] = actor;
  const req = { method: metodo, headers, query: query || { _f: 'mm', ruta }, url: `/api/catalogo?_f=mm&ruta=${encodeURIComponent(ruta)}`, body: metodo === 'GET' ? undefined : cuerpo };
  const res = { code: 200, headers: {}, body: null, status(c) { this.code = c; return this; }, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, json(b) { this.body = b; return this; } };
  await catalogo(req, res);
  return res;
}
const reset = () => { llamadas.length = 0; logs.length = 0; falloRed = null; respuestaBase = { status: 200, json: { status: 200, cuerpo: { ok: true, operacionId: OP, estado: 'hecha' } } }; };

console.log('\n══ Entrada de Mood Manager al CRM (api/_mm.js) ══\n');

// ── 1 · Clave y entorno ─────────────────────────────────────────────────────
{
  reset();
  const sin = await pedir({ clave: null }), mala = await pedir({ clave: 'una-clave-cualquiera-que-no-es-0000000' }), prod = await pedir({ clave: process.env.MM_KEY_PRODUCCION });
  check('1 Sin clave, con una clave mala o con la de OTRO entorno (producción en el CRM de pruebas): 401 y nunca se llama a la base',
    sin.code === 401 && mala.code === 401 && prod.code === 401 && llamadas.length === 0, `${sin.code} ${mala.code} ${prod.code} ${llamadas.length}`);
  check('1 … con el formato de error del contrato ({ ok:false, codigo, error })', mala.body.ok === false && mala.body.codigo === 'NO_AUTORIZADO' && typeof mala.body.error === 'string');
  const bien = await pedir();
  check('1 Con la clave del entorno, pasa', bien.code === 200 && llamadas.length === 1);
  process.env.MM_KEY_PRUEBAS_SIGUIENTE = 'clave-nueva-de-rotacion-PRUEBAS-0004-abcdef';
  const vieja = await pedir(), nueva = await pedir({ clave: process.env.MM_KEY_PRUEBAS_SIGUIENTE });
  check('1 Durante una rotación valen la vigente y la siguiente', vieja.code === 200 && nueva.code === 200);
  delete process.env.MM_KEY_PRUEBAS_SIGUIENTE;
  const src = fs.readFileSync(RAIZ + 'api/_mm.js', 'utf8');
  check('1 La clave se compara en tiempo constante, por hash de 32 bytes, y se comparan las dos sin cortar en la primera',
    /timingSafeEqual/.test(src) && /createHash\('sha256'\)/.test(src) && /const vigente = coincide[^\n]+\n\s*const siguiente = coincide[^\n]+\n\s*return vigente \|\| siguiente/.test(src));
}

// ── 2 · Cerrado si falta configuración; nunca la base de producción desde otro entorno ──
{
  reset();
  const guardar = { ...process.env };
  delete process.env.MM_RPC_SECRET;
  const a = await pedir();
  process.env.MM_RPC_SECRET = guardar.MM_RPC_SECRET; delete process.env.MM_ENTORNO;
  const b = await pedir();
  process.env.MM_ENTORNO = 'pruebas';
  check('2 Sin MM_RPC_SECRET o sin MM_ENTORNO: 500 NO_CONFIGURADO (cerrado, nunca abierto) y sin llamar a la base', a.code === 500 && a.body.codigo === 'NO_CONFIGURADO' && b.code === 500 && llamadas.length === 0);
  // Otro proceso con SUPABASE_URL de producción: se carga _mm.js de nuevo con esa variable.
  const ruta = require.resolve(RAIZ + 'api/_mm.js'), rutaCat = require.resolve(RAIZ + 'api/_catalogo.js');
  delete require.cache[ruta]; delete require.cache[rutaCat];
  process.env.SUPABASE_URL = 'https://oqvmiozafgogfcclwseu.supabase.co';
  const mmProd = require(ruta);
  const res = { code: 0, headers: {}, status(c) { this.code = c; return this; }, setHeader() {}, json(b) { this.body = b; } };
  await mmProd({ method: 'POST', headers: { 'x-mm-key': process.env.MM_KEY_PRUEBAS, 'x-mm-actor': ACTOR, 'x-forwarded-for': '7.7.7.7' }, query: { ruta: `operaciones/${OP}/reconciliar` }, body: {} }, res);
  check('2 Un CRM de PRUEBAS que apunta a la base de PRODUCCIÓN se niega a arrancar (NO_CONFIGURADO, sin llamar a nada)', res.code === 500 && res.body.codigo === 'NO_CONFIGURADO' && llamadas.length === 0, JSON.stringify(res.body));
  // Protocolo y destino (revisión de Codex, ronda 16): el secreto solo viaja a un proyecto de Supabase que no sea el real, o a esta computadora.
  const probar = async (url, entornoProbado = 'pruebas') => {
    delete require.cache[ruta]; delete require.cache[rutaCat];
    process.env.SUPABASE_URL = url; process.env.MM_ENTORNO = entornoProbado;
    if (entornoProbado === 'produccion') process.env.MM_KEY_PRODUCCION = process.env.MM_KEY_PRUEBAS;
    const r = { code: 0, headers: {}, status(c) { this.code = c; return this; }, setHeader() {}, json(b) { this.body = b; } };
    await require(ruta)({ method: 'POST', headers: { 'x-mm-key': process.env.MM_KEY_PRUEBAS, 'x-mm-actor': ACTOR, 'x-forwarded-for': '7.7.7.8' }, query: { ruta: `operaciones/${OP}/reconciliar` }, body: { negocio: 'im' } }, r);
    delete process.env.MM_KEY_PRODUCCION; process.env.MM_ENTORNO = 'pruebas';
    return r.code === 500 && r.body.codigo === 'NO_CONFIGURADO' ? 'cerrado' : 'abierto';
  };
  const casos = [
    ['http://abcdefghijpruebas123.supabase.co', 'cerrado'],            // sin TLS
    ['https://crm.iphonemood.com.ar', 'cerrado'],                       // un dominio propio podría apuntar a producción
    ['https://abcdefghijpruebas123.supabase.co.otro.com', 'cerrado'],
    ['https://usuario:clave@abcdefghijpruebas123.supabase.co', 'cerrado'],
    ['https://abcdefghijpruebas123.supabase.co/otra/ruta', 'cerrado'],
    ['https://abcdefghijpruebas123.supabase.co:8443', 'cerrado'],
    ['https://OQVMIOZAFGOGFCCLWSEU.supabase.co', 'cerrado'],
    ['no es una url', 'cerrado'],
    ['http://127.0.0.1:54321', 'abierto'],                              // las pruebas locales
    ['https://abcdefghijpruebas123.supabase.co', 'abierto'],
  ];
  const mal = [];
  for (const [url, esperado] of casos) { llamadas.length = 0; const r = await probar(url); if (r !== esperado || (esperado === 'cerrado' && llamadas.length)) mal.push(`${url} → ${r}`); }
  check('2 Solo https://<proyecto>.supabase.co de un proyecto que no sea el real, o esta computadora; todo lo demás no arranca (sin llamar a nada)', mal.length === 0, mal.join(' | '));
  check('2 El CRM de PRODUCCIÓN solo habla con su propio proyecto', await probar('https://abcdefghijpruebas123.supabase.co', 'produccion') === 'cerrado'
    && await probar('https://oqvmiozafgogfcclwseu.supabase.co', 'produccion') === 'abierto');
  llamadas.length = 0;
  delete require.cache[ruta]; delete require.cache[rutaCat];
  process.env.SUPABASE_URL = 'https://abcdefghijpruebas123.supabase.co';
  require(ruta);
}

// ── 3 · Rutas, métodos y actor ───────────────────────────────────────────────
{
  reset();
  const otra = await pedir({ ruta: 'ventas/registrar' }), viaje = await pedir({ ruta: '../../rest/v1/stock' }), vacia = await pedir({ ruta: '' });
  check('3 Una ruta que no está en la tabla (o con ../): 404 NO_DISPONIBLE, sin llamar a la base', otra.code === 404 && otra.body.codigo === 'NO_DISPONIBLE' && viaje.code === 404 && vacia.code === 404 && llamadas.length === 0);
  const get = await pedir({ metodo: 'GET' });
  check('3 Reconciliar por GET no existe: 405 (es un POST, así ninguna precarga descarta una operación)', get.code === 405 && get.headers.allow === 'POST' && llamadas.length === 0);
  const sinActor = await pedir({ actor: null }), nombre = await pedir({ actor: 'lautaro' });
  check('3 Sin actor o con un nombre en vez del ID interno: 403 ACTOR_DESCONOCIDO sin llamar a la base', sinActor.code === 403 && sinActor.body.codigo === 'ACTOR_DESCONOCIDO' && nombre.code === 403 && llamadas.length === 0);
  const mal = await pedir({ ruta: 'operaciones/no-es-un-uuid/reconciliar' });
  check('3 Un id de operación que no es UUID: 400 SIN_OPERACION sin llamar a la base', mal.code === 400 && mal.body.codigo === 'SIN_OPERACION' && llamadas.length === 0);
  await pedir({ cuerpo: { negocio: 'im', actor: { mm_usuario_id: 'U-a000000000000001' }, rol: 'admin' } });
  check('3 El actor sale SOLO de la cabecera: lo que diga el cuerpo (otro actor, un rol) no llega a la base', llamadas.length === 1 && JSON.stringify(llamadas[0].body.p_actor) === JSON.stringify({ mm_usuario_id: ACTOR })
    && !('rol' in llamadas[0].body) && !('actor' in llamadas[0].body));
  reset();
  const grande = await pedir({ cuerpo: { negocio: 'im', relleno: 'x'.repeat(70 * 1024) } });
  check('3 Un cuerpo de más de 64 KiB: 400 DATOS_INVALIDOS sin llamar a la base', grande.code === 400 && grande.body.codigo === 'DATOS_INVALIDOS' && llamadas.length === 0);
}

// ── 4 · Cómo se llama a la base ──────────────────────────────────────────────
{
  reset();
  const r = await pedir();
  const l = llamadas[0];
  check('4 Por POST a /rest/v1/rpc/mm_operacion_reconciliar del proyecto configurado, con la clave pública', l.method === 'POST' && l.url === 'https://abcdefghijpruebas123.supabase.co/rest/v1/rpc/mm_operacion_reconciliar' && l.headers.apikey === 'anon-de-prueba');
  check('4 Con el secreto de la base, el actor y el id en minúsculas; sin seguir redirecciones', l.body.p_secreto === process.env.MM_RPC_SECRET && l.body.p_operacion_id === OP && l.redirect === 'error');
  check('4 Devuelve EXACTAMENTE el estado y el cuerpo que decidió la base, con Cache-Control: no-store', r.code === 200 && JSON.stringify(r.body) === JSON.stringify({ ok: true, operacionId: OP, estado: 'hecha' }) && r.headers['cache-control'] === 'no-store');
  reset();
  respuestaBase = { status: 200, json: { status: 409, cuerpo: { ok: false, codigo: 'OPERACION_DESCARTADA', error: 'x', operacionId: OP } } };
  const r409 = await pedir();
  check('4 Un rechazo decidido por la base (409) pasa tal cual, con su operacionId', r409.code === 409 && r409.body.codigo === 'OPERACION_DESCARTADA' && r409.body.operacionId === OP);
  reset();
  await pedir({ metodo: 'GET', ruta: 'identidad' });
  check('4 Una lectura (identidad) también va por POST a la base: el secreto nunca viaja en una URL', llamadas[0].method === 'POST' && llamadas[0].url.endsWith('/rpc/mm_identidad') && !llamadas[0].url.includes('secreto'));
}

// ── 5 · Errores de la base → estados HTTP; incertidumbre ──────────────────────
{
  const casos = [
    ['ACTOR_DESCONOCIDO', 403], ['NO_AUTORIZADO', 403], ['CAMPO_NO_PERMITIDO', 400], ['METODO_NO_PERMITIDO', 405],
  ];
  const mal = [];
  for (const [codigo, estado] of casos) {
    reset(); respuestaBase = { status: 400, json: { code: 'P0001', message: codigo, details: null } };
    const r = await pedir();
    if (r.code !== estado || r.body.codigo !== codigo) mal.push(`${codigo}: ${r.code} ${r.body.codigo}`);
  }
  check('5 Los códigos que la base tira antes de registrar nada → su estado HTTP y su código', mal.length === 0, mal.join(' | '));
  reset(); respuestaBase = { status: 400, json: { code: 'P0001', message: 'no autorizado' } };
  const cfg = await pedir();
  check('5 La base rechaza el secreto del servidor: 500 CONFIGURACION_INVALIDA (no es culpa de Mood Manager) y se avisa en el log', cfg.code === 500 && cfg.body.codigo === 'CONFIGURACION_INVALIDA' && logs.some((x) => /MM_RPC_SECRET/.test(x)));
  reset(); respuestaBase = { status: 500, json: { code: 'XX000', message: 'algo raro con el cliente Juan Pérez 5493415550000' } };
  const raro = await pedir();
  check('5 Una respuesta rara en una ESCRITURA: 502 INCIERTO con el operacionId (Mood Manager reconcilia, nunca reintenta solo)', raro.code === 502 && raro.body.codigo === 'INCIERTO' && raro.body.operacionId === OP);
  check('5 … y el texto de la base (que puede traer datos de una persona) no sale ni a la respuesta ni al log', !/Juan|5493415550000/.test(JSON.stringify(raro.body)) && !logs.some((x) => /Juan|5493415550000/.test(x)));
  reset(); respuestaBase = { status: 200, json: { status: 200, cuerpo: { ok: false, codigo: 'X' } } };
  const contradice = await pedir();
  check('5 Una respuesta de la base que se contradice (200 con ok:false) también es INCIERTO, nunca un éxito', contradice.code === 502 && contradice.body.codigo === 'INCIERTO');
  const otros = [];
  for (const cuerpo of [{ ok: true, estado: 'hecha' }, { ok: true, operacionId: '00000000-0000-4000-8000-000000000000', estado: 'hecha' }]) {
    for (const st of [200, 409]) {
      reset(); respuestaBase = { status: 200, json: { status: st, cuerpo: st === 200 ? cuerpo : { ok: false, codigo: 'OPERACION_CAMBIADA', error: 'x', operacionId: cuerpo.operacionId } } };
      const r = await pedir();
      if (!(r.code === 502 && r.body.codigo === 'INCIERTO' && r.body.operacionId === OP)) otros.push(`${st}:${JSON.stringify(r.body)}`);
    }
  }
  check('5 Una respuesta de ESCRITURA (éxito o rechazo) sin el operacionId pedido, o con otro: 502 INCIERTO con el id pedido', otros.length === 0, otros.join(' | '));
  reset(); falloRed = 'AbortError';
  const tiempo = await pedir();
  reset(); falloRed = 'TypeError';
  const red = await pedir();
  check('5 La base no contesta (tiempo agotado o red) en una escritura: 502 INCIERTO con el operacionId', tiempo.code === 502 && tiempo.body.codigo === 'INCIERTO' && tiempo.body.operacionId === OP && red.code === 502 && red.body.codigo === 'INCIERTO');
  reset(); falloRed = 'TypeError';
  const lect = await pedir({ metodo: 'GET', ruta: 'identidad' });
  check('5 … en una lectura: 503 CRM_NO_DISPONIBLE (no hay nada incierto)', lect.code === 503 && lect.body.codigo === 'CRM_NO_DISPONIBLE');
}

// ── 6 · Nada privado en los logs ni en las respuestas; límite antes de la clave ──
{
  reset();
  await pedir({ cuerpo: { negocio: 'im', observaciones: 'cliente Juan Pérez, DNI 12345678' } });
  await pedir({ clave: 'clave-equivocada-0000000000000000000000' });
  const todo = logs.join('\n');
  check('6 Los logs no tienen claves, secreto, actor ni cuerpo (solo método, ruta y estado)', !todo.includes(process.env.MM_KEY_PRUEBAS) && !todo.includes(process.env.MM_RPC_SECRET)
    && !todo.includes(ACTOR) && !/Juan|12345678|equivocada/.test(todo) && logs.some((x) => /^mm: POST operaciones\/:id\/reconciliar: 200$/.test(x)), todo);
  reset();
  const codigos = [];
  for (let i = 0; i < 605; i++) codigos.push((await pedir({ clave: 'x'.repeat(40), ip: '8.8.8.8' })).code);
  check('6 El límite de pedidos va ANTES de la clave (probar claves a lo loco termina en 429)', codigos.slice(0, 600).every((c) => c === 401) && codigos.slice(600).every((c) => c === 429), String(codigos.slice(598, 603)));
  check('6 Ninguna respuesta es una redirección', ![...codigos].some((c) => c >= 300 && c < 400));
}

// ── 7 · La reescritura y el tope de funciones de Vercel ──────────────────────
{
  const v = JSON.parse(fs.readFileSync(RAIZ + 'vercel.json', 'utf8'));
  const rw = v.rewrites.find((r) => r.source === '/api/mm/:ruta*');
  check('7 vercel.json reescribe /api/mm/* a /api/catalogo?_f=mm&ruta=… (sin sumar funciones)', rw && rw.destination === '/api/catalogo?_f=mm&ruta=:ruta*');
  const funciones = fs.readdirSync(RAIZ + 'api', { recursive: true }).filter((f) => String(f).endsWith('.js') && !String(f).split(/[\\/]/).pop().startsWith('_'));
  check(`7 Siguen siendo 12 funciones de Vercel (${funciones.length})`, funciones.length === 12, funciones.join(','));
}

process.stdout.write(`\n${ok} pasan, ${fail} fallan de ${ok + fail}\n`);
process.exit(fail ? 1 : 0);

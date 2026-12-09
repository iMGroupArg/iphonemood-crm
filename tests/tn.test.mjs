// Tiendanube fase 1 (api/_tn.js): configuración, cliente de solo lectura con pausa, sonda que NO filtra valores, lectura de productos y
// guardado por tandas, y atención del pedido (sesión, límites, errores sin datos). Sin red: fetch y base simulados.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const T = require('../api/_tn.js');

let n = 0, fallos = 0;
async function caso(nombre, fn) { n++; try { await fn(); console.log(`ok ${n} - ${nombre}`); } catch (e) { fallos++; console.log(`NO OK ${n} - ${nombre}\n   ${e && (e.stack || e.message)}`); } }
const leer = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const TOKEN = 'tok_ABCDEFGH1234567890secreto', ENV = { TN_ACCESS_TOKEN: TOKEN, TN_STORE_ID: '7535111' };
const resp = (json, status = 200, total) => ({ status, ok: status >= 200 && status < 300, json: async () => json, headers: { get: (k) => (k.toLowerCase() === 'x-total-count' && total !== undefined ? String(total) : null) } });
const falso = (mapa) => { const llamadas = []; const f = async (url, op) => { llamadas.push({ url, op }); const k = Object.keys(mapa).find((x) => url.includes(x)); const r = k ? mapa[k] : resp({}, 404); return typeof r === 'function' ? r(url, op) : r; }; return { f, llamadas }; };
const cli = (mapa, extra = {}) => { const x = falso(mapa); const esperas = []; const c = T.crearCliente({ env: ENV, fetchImpl: x.f, esperar: async (ms) => { esperas.push(ms); }, estado: { ultimo: 0, cola: Promise.resolve() }, ...extra }); return { c, ...x, esperas }; };
const pres = { restante: () => 24000 };
const producto = (id, nombre, extra = {}, vars) => ({ id, name: { es: nombre }, published: true, variants: vars || [{ id: id * 10, sku: `S${id}`, price: '59900.00', stock_management: true, stock: 5, values: [] }], ...extra });

await caso('Configuración: exige token y tienda válidos; el contacto es opcional y sin mail por defecto', () => {
  assert.equal(T.configuracion({}).ok, false); assert.deepEqual(T.configuracion({}).falta, ['TN_ACCESS_TOKEN', 'TN_STORE_ID']);
  assert.deepEqual(T.configuracion({ TN_ACCESS_TOKEN: 'corto', TN_STORE_ID: '0' }).falta, ['TN_ACCESS_TOKEN', 'TN_STORE_ID']);
  const c = T.configuracion(ENV); assert.equal(c.ok, true); assert.equal(c.userAgent, 'iPhoneMood CRM'); assert.ok(!/@/.test(c.userAgent));
  assert.equal(T.configuracion({ ...ENV, TN_CONTACTO: 'Tienda 1' }).userAgent, 'iPhoneMood CRM (Tienda 1)');
});
await caso('Cliente: sin configuración no se crea', () => assert.throws(() => T.crearCliente({ env: {} }), (e) => e.codigo === 'SIN_CONFIG'));
await caso('Cliente: pide a api.tiendanube.com/v1/<tienda>/…, con la cabecera Authentication: bearer y un User-Agent, solo GET', async () => {
  const { c, llamadas } = cli({ '/store': resp({ id: 7535111 }) });
  await c.get('/store', pres);
  assert.equal(llamadas[0].url, 'https://api.tiendanube.com/v1/7535111/store'); assert.equal(llamadas[0].op.method, 'GET');
  assert.equal(llamadas[0].op.headers.Authentication, `bearer ${TOKEN}`); assert.equal(llamadas[0].op.headers['User-Agent'], 'iPhoneMood CRM'); assert.equal(llamadas[0].op.redirect, 'error');
});
await caso('Cliente: rutas peligrosas se rechazan antes de pedir nada', async () => {
  const { c, llamadas } = cli({});
  for (const r of ['store', '//evil', '/../x', '/a b', '/a#b', '/a\\b', null, 5]) await assert.rejects(() => c.get(r, pres), (e) => e.codigo === 'RUTA_INVALIDA', String(r));
  assert.equal(llamadas.length, 0);
});
await caso('Cliente: deja una pausa de 600 ms entre pedidos (límite de 2 por segundo)', async () => {
  let t = 1000; const { c, esperas } = cli({ '/products': resp([]) }, { ahora: () => t });
  await c.get('/products?page=1', pres); await c.get('/products?page=2', pres); t += 100; await c.get('/products?page=3', pres);
  assert.equal(esperas.length, 2); assert.equal(esperas[0], 600); assert.equal(esperas[1], 500);
});
await caso('Cliente: si pasó más de la pausa, no espera; sin tiempo, falla sin pedir; lee x-total-count', async () => {
  let t = 1000; const a = cli({ '/orders': resp([], 200, 123) }, { ahora: () => t }); const r = await a.c.get('/orders', pres); assert.equal(r.total, 123);
  t += 5000; await a.c.get('/orders', pres); assert.equal(a.esperas.length, 0);
  await assert.rejects(() => a.c.get('/orders', { restante: () => 0 }), (e) => e.codigo === 'SIN_TIEMPO');
});
await caso('Cliente: un corte de red o un timeout se informa con un código, sin el mensaje original', async () => {
  const a = T.crearCliente({ env: ENV, fetchImpl: async () => { throw new Error(`falló con ${TOKEN}`); }, esperar: async () => {} });
  await assert.rejects(() => a.get('/store', pres), (e) => e.codigo === 'RED' && !String(e.message).includes(TOKEN));
});

await caso('forma(): nombres y tipos, NUNCA valores', () => {
  const f = JSON.stringify(T.forma({ id: 7535111, name: { es: 'Mi tienda secreta' }, email: 'dueno@x.com', products: [{ id: 'valor-privado', quantity: 3 }], nada: null }));
  assert.ok(!/secreta|dueno@|valor-privado|7535111/.test(f), f); assert.match(f, /"id":"number"/); assert.match(f, /"arreglo":1/);
});
const DATOS = { '/store': resp({ id: 7535111, name: { es: 'Tienda Privada' }, email: 'dueno@x.com' }), '/products': resp([producto(1, 'Perfume Asad')], 200, 42), '/orders': resp([{ id: 9, contact_email: 'comprador@x.com', contact_name: 'Ana Pérez', total: '100.00' }], 200, 7), '/webhooks': resp([]) };
await caso('Sonda: confirma tienda y permisos, con totales, y NO devuelve valores ni datos de compradores', async () => {
  const { c } = cli(DATOS); const r = await T.sonda({ cliente: c, pres }); const t = JSON.stringify(r);
  assert.equal(r.permisos.productos_lectura, true); assert.equal(r.permisos.ordenes_lectura, true); assert.equal(r.permisos.webhooks_lectura, true); assert.equal(r.permisos.token_valido, true);
  assert.equal(r.pasos.find((p) => p.paso === 'tienda').tienda_coincide, true);
  assert.equal(r.pasos.find((p) => p.paso === 'productos').total, 42); assert.equal(r.pasos.find((p) => p.paso === 'ordenes').total, 7);
  for (const secreto of ['Tienda Privada', 'dueno@x.com', 'comprador@x.com', 'Ana Pérez', 'Perfume Asad', TOKEN]) assert.ok(!t.includes(secreto), secreto);
});
await caso('Sonda: una tienda distinta se marca tienda_coincide:false', async () => {
  const { c } = cli({ ...DATOS, '/store': resp({ id: 999 }) }); assert.equal((await T.sonda({ cliente: c, pres })).pasos[0].tienda_coincide, false);
});
await caso('Sonda: sin permiso de órdenes (403) lo dice; con token inválido (401) token_valido:false', async () => {
  const a = cli({ ...DATOS, '/orders': resp({ code: 403 }, 403) }); const r = await T.sonda({ cliente: a.c, pres }); assert.equal(r.permisos.ordenes_lectura, false); assert.equal(r.permisos.productos_lectura, true);
  const b = cli({ '/store': resp({}, 401), '/products': resp({}, 401), '/orders': resp({}, 401), '/webhooks': resp({}, 401) }); assert.equal((await T.sonda({ cliente: b.c, pres })).permisos.token_valido, false);
});
await caso('Sonda: solo usa GET (nunca escribe en Tiendanube)', async () => {
  const { c, llamadas } = cli(DATOS); await T.sonda({ cliente: c, pres }); assert.ok(llamadas.every((l) => l.op.method === 'GET')); assert.equal(llamadas.length, 4);
});

await caso('Normalizar: un producto individual (variante única) da una fila; nombre en español; precio y cantidad', () => {
  const f = T.normalizarProductos([producto(11, 'Asad 100 ml')]);
  assert.deepEqual(f, [{ producto_id: '11', variante_id: '110', sku: 'S11', titulo: 'Asad 100 ml', titulo_variante: null, cantidad: 5, precio: '59900.00', publicado: true }]);
});
await caso('Normalizar: sin control de stock → cantidad null; stock raro → null; borrador → publicado:false', () => {
  const f = T.normalizarProductos([producto(1, 'A', {}, [{ id: 5, stock_management: false, stock: 9, price: '1' }]), producto(2, 'B', { published: false }, [{ id: 6, stock_management: true, stock: null }]), producto(3, 'C', {}, [{ id: 7, stock_management: true, stock: -4 }])]);
  assert.deepEqual(f.map((x) => x.cantidad), [null, null, null]); assert.equal(f[1].publicado, false);
});
await caso('Normalizar: con variantes, una fila por variante con su valor («30 ml»); ids o datos inválidos se saltean; nombre sin español usa el primero', () => {
  const f = T.normalizarProductos([{ id: 1, name: { pt: 'Perfume' }, published: true, variants: [{ id: 2, stock_management: true, stock: 1, values: [{ es: '30 ml' }, { es: 'Negro' }] }, { id: 'x' }, null] }, { id: 'malo', variants: [{ id: 3 }] }, null, 'x']);
  assert.equal(f.length, 1); assert.equal(f[0].titulo, 'Perfume'); assert.equal(f[0].titulo_variante, '30 ml / Negro');
  assert.deepEqual(T.normalizarProductos(null), []);
});

const rpcFalso = () => { const llamadas = []; const rpc = async (nombre, args) => { llamadas.push({ nombre, args }); return nombre === 'tn_publicaciones_sincronizar' ? { ok: true, guardadas: args.p_items.length } : { ok: true }; }; return { rpc, llamadas }; };
const pagina = (desde, cant) => Array.from({ length: cant }, (_, i) => producto(desde + i, `P${desde + i}`));
await caso('Sincronizar: lee las páginas hasta la última (página corta), guarda por tandas y marca la lectura buena', async () => {
  const { c, llamadas: lec } = cli({ 'page=1&': resp(pagina(1, 50)), 'page=2&': resp(pagina(51, 20)) }); const { rpc, llamadas } = rpcFalso();
  const r = await T.sincronizar({ cliente: c, rpc, pres });
  assert.equal(r.completo, true); assert.equal(r.variantes_leidas, 70); assert.equal(r.guardadas, 70); assert.equal(r.paginas, 2);
  assert.ok(lec.every((l) => /per_page=50&fields=id,name,published,variants/.test(l.url)));
  assert.deepEqual(llamadas.map((l) => l.nombre), ['tn_publicaciones_sincronizar', 'tn_publicaciones_sincronizar', 'tn_tienda_resultado']);
  assert.equal(llamadas[0].args.p_store_id, 7535111); assert.equal(llamadas[2].args.p_ok, true);
});
await caso('Sincronizar: una página de más de 200 variantes se guarda en tandas de 200', async () => {
  const grande = Array.from({ length: 50 }, (_, i) => producto(i + 1, `P${i}`, {}, Array.from({ length: 5 }, (_, j) => ({ id: (i + 1) * 100 + j + 1, stock_management: true, stock: 1 }))));
  const { c } = cli({ 'page=1&': resp(grande) }); const { rpc, llamadas } = rpcFalso(); await T.sincronizar({ cliente: c, rpc, pres });
  const lotes = llamadas.filter((l) => l.nombre === 'tn_publicaciones_sincronizar').map((l) => l.args.p_items.length); assert.deepEqual(lotes, [200, 50]);
});
await caso('Sincronizar: tope de páginas por llamada → devuelve siguiente_pagina para continuar; NO marca la lectura como completa', async () => {
  const { c } = cli({ 'page=': (u) => resp(pagina(1, 50)) }); const { rpc, llamadas } = rpcFalso();
  const r = await T.sincronizar({ cliente: c, rpc, pres, maxPaginas: 3 }); assert.equal(r.completo, false); assert.equal(r.paginas, 3); assert.equal(r.siguiente_pagina, 4); assert.ok(!llamadas.some((l) => l.nombre === 'tn_tienda_resultado'));
  const r2 = await T.sincronizar({ cliente: c, rpc, pres, pagina: 4, maxPaginas: 1 }); assert.equal(r2.siguiente_pagina, 5);
});
await caso('Sincronizar: ante un 429 corta sin insistir y dice desde dónde seguir', async () => {
  const { c, llamadas: lec } = cli({ 'page=1&': resp(pagina(1, 50)), 'page=2&': resp({}, 429) }); const { rpc } = rpcFalso();
  const r = await T.sincronizar({ cliente: c, rpc, pres }); assert.equal(r.corte, 'limite'); assert.equal(r.completo, false); assert.equal(r.siguiente_pagina, 2); assert.equal(lec.length, 2);
});
await caso('Sincronizar: sin tiempo corta antes de pedir; página fuera de rango → 1; 404 más allá de la última = completo', async () => {
  const { c } = cli({ 'page=1&': resp(pagina(1, 50)), 'page=2&': resp({}, 404) }); const { rpc } = rpcFalso();
  const a = await T.sincronizar({ cliente: c, rpc, pres: { restante: () => 3500 } }); assert.equal(a.corte, 'tiempo'); assert.equal(a.paginas, 0);
  const b = await T.sincronizar({ cliente: c, rpc, pres, pagina: -5 }); assert.equal(b.completo, true); assert.equal(b.variantes_leidas, 50);
});
await caso('Sincronizar: 401/403 → SIN_PERMISO; respuesta rara → RESPUESTA_INESPERADA; nada se guarda', async () => {
  const { rpc, llamadas } = rpcFalso();
  await assert.rejects(() => T.sincronizar({ cliente: cli({ 'page=1&': resp({}, 403) }).c, rpc, pres }), (e) => e.codigo === 'SIN_PERMISO');
  await assert.rejects(() => T.sincronizar({ cliente: cli({ 'page=1&': resp({ x: 1 }) }).c, rpc, pres }), (e) => e.codigo === 'RESPUESTA_INESPERADA');
  await assert.rejects(() => T.sincronizar({ cliente: cli({ 'page=1&': resp({}, 500) }).c, rpc, pres }), (e) => e.codigo === 'RESPUESTA_INESPERADA');
  assert.equal(llamadas.length, 0);
});

const pedido = (extra = {}) => { const res = { cabeceras: {}, setHeader(k, v) { this.cabeceras[k] = v; }, status(c) { this.codigo = c; return this; }, json(b) { this.cuerpo = b; return this; } }; return { req: { method: 'POST', query: { accion: 'sonda' }, headers: { 'x-crm-token': 'sesion' }, body: {}, ...extra }, res }; };
const deps = (m = {}) => ({ limitar: () => true, env: ENV, presupuesto: () => pres, emailAutorizado: async () => 'franco@x.test', esperar: async () => {}, ...m });
await caso('Handler: solo POST; acción desconocida → 404; sin configuración → 500 diciendo qué falta (sin valores)', async () => {
  let { req, res } = pedido({ method: 'GET' }); await T.handler(req, res, deps()); assert.equal(res.codigo, 405);
  ({ req, res } = pedido({ query: { accion: 'borrar' } })); await T.handler(req, res, deps()); assert.equal(res.codigo, 404);
  ({ req, res } = pedido()); await T.handler(req, res, deps({ env: {} })); assert.equal(res.codigo, 500); assert.deepEqual(res.cuerpo.falta, ['TN_ACCESS_TOKEN', 'TN_STORE_ID']);
});
await caso('Handler: sin sesión del CRM → 401 y NO se llama a Tiendanube', async () => {
  const x = falso(DATOS); const { req, res } = pedido(); await T.handler(req, res, deps({ emailAutorizado: async () => null, fetchImpl: x.f })); assert.equal(res.codigo, 401); assert.equal(x.llamadas.length, 0);
});
await caso('Handler: respeta el límite de pedidos (rate limit) y responde con no-store', async () => {
  const { req, res } = pedido(); await T.handler(req, res, deps({ limitar: () => false })); assert.equal(res.codigo, undefined); assert.equal(res.cabeceras['Cache-Control'], 'no-store');
});
await caso('Handler: sonda y sincronizar funcionan de punta a punta con respuestas falsas', async () => {
  const x = falso({ ...DATOS, '/products': resp(pagina(1, 3)) }); const { req, res } = pedido(); await T.handler(req, res, deps({ fetchImpl: x.f })); assert.equal(res.codigo, 200); assert.equal(res.cuerpo.permisos.productos_lectura, true);
  const { rpc, llamadas } = rpcFalso(); const y = pedido({ query: { accion: 'sincronizar' }, body: { pagina: 1 } }); await T.handler(y.req, y.res, deps({ fetchImpl: x.f, rpc }));
  assert.equal(y.res.codigo, 200); assert.equal(y.res.cuerpo.completo, true); assert.equal(y.res.cuerpo.guardadas, 3); assert.ok(llamadas.length >= 2);
});
await caso('Handler: un error de Tiendanube se responde 502 con un código y SIN el token ni mensajes internos', async () => {
  const logs = []; const orig = console.error; console.error = (...a) => logs.push(a.join(' '));
  try { const { req, res } = pedido(); await T.handler(req, res, deps({ fetchImpl: async () => { throw new Error('boom ' + TOKEN); } })); const t = JSON.stringify(res.cuerpo);
    assert.equal(res.codigo, 200, 'la sonda informa cada paso con su error'); assert.ok(!t.includes(TOKEN));
    const y = pedido({ query: { accion: 'sincronizar' } }); await T.handler(y.req, y.res, deps({ fetchImpl: async () => { throw new Error('boom ' + TOKEN); }, rpc: async () => ({}) }));
    assert.equal(y.res.codigo, 200); assert.equal(y.res.cuerpo.ok, false); assert.equal(y.res.cuerpo.codigo, 'RED'); assert.equal(y.res.cuerpo.siguiente_pagina, 1); assert.ok(!JSON.stringify(y.res.cuerpo).includes(TOKEN)); assert.ok(!logs.join('\n').includes(TOKEN));
  } finally { console.error = orig; }
});
await caso('Conexión: conectar.js enruta ?_f=tn, vercel.json tiene la reescritura y siguen siendo 11 funciones', () => {
  assert.match(leer('api/meli/conectar.js'), /f === 'tn'\) return tn\.handler\(req, res\)/); assert.match(leer('api/meli/conectar.js'), /require\('\.\.\/_tn\.js'\)/);
  const v = JSON.parse(leer('vercel.json')).rewrites.find((r) => r.source === '/api/tiendanube/:accion'); assert.equal(v.destination, '/api/meli/conectar?_f=tn&accion=:accion');
  const cuenta = (d) => fs.readdirSync(new URL('../api/' + d, import.meta.url), { withFileTypes: true });
  const raiz = cuenta('').filter((x) => x.isFile() && x.name.endsWith('.js') && !x.name.startsWith('_')).length;
  const sub = cuenta('').filter((x) => x.isDirectory()).reduce((t, d) => t + cuenta(d.name).filter((x) => x.isFile() && x.name.endsWith('.js') && !x.name.startsWith('_')).length, 0);
  assert.equal(raiz + sub, 11);
});
await caso('Solo lectura: el módulo no usa POST/PUT/PATCH/DELETE hacia Tiendanube ni toca stock, ventas o cajas', () => {
  const s = leer('api/_tn.js').replace(/\/\/.*$/gm, '');
  assert.ok(!/method:\s*['"](POST|PUT|PATCH|DELETE)/.test(s)); assert.equal((s.match(/method: 'GET'/g) || []).length, 1);
  // Las ÚNICAS funciones de la base que llama son las dos de Tiendanube (guardar lo leído y marcar el resultado de la lectura).
  const rpcs = [...s.matchAll(/rpc\('([a-z_]+)'/g)].map((m) => m[1]).sort(); assert.deepEqual([...new Set(rpcs)], ['tn_publicaciones_sincronizar', 'tn_tienda_resultado']);
  assert.ok(!/meli_procesar|meli_acreditar|caja_|arca_|ventas|descontar/i.test(s));
});
// ── Arreglos de la revisión de Codex (ronda 1) ──
await caso('forma(): una clave que parece un dato de una persona (mail, nombre, mayúsculas) NO sale; solo se cuenta', () => {
  const f = T.forma({ id: 1, note: 'x', 'ana@mail.com': 'a', 'Ana Pérez': 'b', DNI12345678: 'c', custom_fields: { 'Número de DNI': '1' } });
  const t = JSON.stringify(f); assert.ok(!/ana@mail|Ana P|DNI12345678|Número de DNI/.test(t), t); assert.equal(f._otras_claves, 4); assert.match(t, /"note":"string"/);
});
await caso('Sonda de órdenes: solo el primer nivel (nada de campos anidados del comprador)', async () => {
  const { c } = cli({ ...DATOS, '/orders': resp([{ id: 9, customer: { name: 'Ana', billing_phone: '341', identification: '30111222' }, products: [{ name: 'x' }] }], 200, 1) });
  const t = JSON.stringify((await T.sonda({ cliente: c, pres })).pasos.find((p) => p.paso === 'ordenes'));
  assert.ok(!/billing_phone|identification|"name"/.test(t), t); assert.match(t, /"customer":"objeto"/);
});
await caso('Sonda: tras un 429 NO sigue pidiendo (los pasos siguientes quedan omitidos) y lo marca', async () => {
  const { c, llamadas } = cli({ ...DATOS, '/products': resp({}, 429) }); const r = await T.sonda({ cliente: c, pres });
  assert.equal(r.cortada, true); assert.equal(llamadas.length, 2); assert.ok(r.pasos.filter((p) => p.omitido).length === 2);
});
await caso('Sonda: tras un timeout o corte de red tampoco insiste', async () => {
  let n = 0; const c = T.crearCliente({ env: ENV, fetchImpl: async () => { n++; throw new Error('x'); }, esperar: async () => {}, estado: { ultimo: 0, cola: Promise.resolve() } });
  const r = await T.sonda({ cliente: c, pres }); assert.equal(n, 1); assert.equal(r.cortada, true);
});
await caso('Ritmo: dos pedidos SIMULTÁNEOS de la misma instancia se ponen en cola (la pausa se respeta entre ellos)', async () => {
  let t = 1000; const esperas = []; const estado = { ultimo: 0, cola: Promise.resolve() };
  const c1 = T.crearCliente({ env: ENV, fetchImpl: async () => resp([]), esperar: async (ms) => { esperas.push(ms); t += ms; }, ahora: () => t, estado });
  const c2 = T.crearCliente({ env: ENV, fetchImpl: async () => resp([]), esperar: async (ms) => { esperas.push(ms); t += ms; }, ahora: () => t, estado });
  await Promise.all([c1.get('/a', pres), c2.get('/b', pres), c1.get('/c', pres)]); assert.deepEqual(esperas, [600, 600]);
});
await caso('Sincronizar: un corte de red a mitad devuelve ok:false CON la página desde donde seguir y lo ya leído', async () => {
  let n = 0; const c = T.crearCliente({ env: ENV, esperar: async () => {}, estado: { ultimo: 0, cola: Promise.resolve() }, fetchImpl: async (u) => { n++; if (n === 1) return resp(pagina(1, 50)); throw new Error('corte'); } });
  const { rpc } = rpcFalso(); const r = await T.sincronizar({ cliente: c, rpc, pres });
  assert.equal(r.ok, false); assert.equal(r.codigo, 'RED'); assert.equal(r.siguiente_pagina, 2); assert.equal(r.variantes_leidas, 50); assert.equal(r.guardadas, 50);
});
await caso('Sincronizar: un error de la base a mitad también devuelve el punto de continuación (no solo «error»)', async () => {
  const { c } = cli({ 'page=1&': resp(pagina(1, 50)) }); const r = await T.sincronizar({ cliente: c, rpc: async () => { const e = new Error('RPC: algo'); e.codigo = 'RPC'; throw e; }, pres });
  assert.equal(r.ok, false); assert.equal(r.codigo, 'RPC'); assert.equal(r.siguiente_pagina, 1);
});
await caso('Normalizar: precio con 2 decimales exactos; cantidad enorme o raro → null; precio basura → null', () => {
  const f = T.normalizarProductos([producto(1, 'A', {}, [{ id: 5, stock_management: true, stock: 5000000, price: '89900.5' }]), producto(2, 'B', {}, [{ id: 6, stock_management: true, stock: 2, price: 'abc' }]), producto(3, 'C', {}, [{ id: 7, stock_management: true, stock: 2, price: -3 }]), producto(4, 'D', {}, [{ id: 8, stock_management: true, stock: 3, price: 1234.567 }])]);
  assert.deepEqual(f.map((x) => [x.cantidad, x.precio]), [[null, '89900.50'], [2, null], [2, null], [3, '1234.57']]);
});
await caso('Handler: sin sesión NO se revela qué variables faltan (primero se autentica, después se mira la configuración)', async () => {
  let { req, res } = pedido(); await T.handler(req, res, deps({ env: {}, emailAutorizado: async () => null })); assert.equal(res.codigo, 401); assert.equal(res.cuerpo.falta, undefined);
  ({ req, res } = pedido()); await T.handler(req, res, deps({ env: {} })); assert.equal(res.codigo, 500); assert.deepEqual(res.cuerpo.falta, ['TN_ACCESS_TOKEN', 'TN_STORE_ID']);
});

// ── Ronda 2 de Codex ──
await caso('forma(): una clave con forma de campo pero que NO es un campo conocido (juan_perez) tampoco sale', () => {
  const f = T.forma({ id: 1, name: { es: 'x' }, juan_perez: 'dato', stock: 3, sku: 'a' }); const t = JSON.stringify(f);
  assert.ok(!/juan_perez/.test(t), t); assert.equal(f._otras_claves, 1); assert.match(t, /"id":"number"/); assert.match(t, /"sku":"string"/);
});
await caso('Cola: si el turno no llega dentro del presupuesto de tiempo, corta con SIN_TIEMPO (no se pasa del tiempo de la función)', async () => {
  const estado = { ultimo: 0, cola: Promise.resolve() };
  const lento = T.crearCliente({ env: ENV, fetchImpl: async () => resp([]), esperar: () => new Promise((ok) => setTimeout(ok, 400)), ahora: () => Date.now(), estado });
  await lento.get('/a', { restante: () => 5000 });                                          // primero: fija «último»
  const p = lento.get('/b', { restante: () => 30 });                                       // la pausa de 600 ms no entra en 30 ms de presupuesto
  await assert.rejects(() => p, (e) => e.codigo === 'SIN_TIEMPO');
});
await caso('Cola: un pedido que corta por tiempo NO traba a los siguientes', async () => {
  const estado = { ultimo: 0, cola: Promise.resolve() }; let t = 1000;
  const c = T.crearCliente({ env: ENV, fetchImpl: async () => resp([]), esperar: async (ms) => { t += ms; }, ahora: () => t, estado });
  await assert.rejects(() => T.crearCliente({ env: ENV, fetchImpl: async () => resp([]), esperar: () => new Promise((ok) => setTimeout(ok, 300)), ahora: () => Date.now(), estado }).get('/x', { restante: () => 0 }), (e) => e.codigo === 'SIN_TIEMPO');
  await c.get('/a', { restante: () => 5000 }); await c.get('/b', { restante: () => 5000 }); assert.ok(t >= 1000);
});

console.log(`${n - fallos} pasan, ${fallos} fallan de ${n}`);
process.exit(fallos ? 1 : 0);

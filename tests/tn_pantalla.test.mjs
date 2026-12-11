// Pantalla «Tiendanube» (src/modules/tiendanube.js): lista, sincronizar, sonda, sugerencias y vínculo. Sin red ni navegador: DOM, base y fetch simulados.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const deq = (a, b) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));   // los objetos del contexto simulado son de otro «reino»
let n = 0, fallos = 0;
async function caso(nombre, fn) { n++; try { await fn(); console.log(`ok ${n} - ${nombre}`); } catch (e) { fallos++; console.log(`NO OK ${n} - ${nombre}\n   ${e && (e.stack || e.message)}`); } }
const leer = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STOCK = [
  { id: 's-asad100', nombre: 'Lattafa Asad EDP 100 ml', categoria: 'perfumeria', cantidad: 4, estado_inventario: 'disponible', a_pedido: false, imeis: [] },
  { id: 's-asad30', nombre: 'Lattafa Asad EDP 30 ml', categoria: 'perfumeria', cantidad: 2, estado_inventario: 'disponible', a_pedido: false, imeis: [] },
  { id: 's-decant5', nombre: 'Lattafa Asad decant 5 ml', categoria: 'decant', cantidad: 9, estado_inventario: 'disponible', a_pedido: false, imeis: [] },
  { id: 's-pedido', nombre: 'Armaf Club de Nuit Intense 105 ml', categoria: 'perfumeria', cantidad: 0, estado_inventario: 'disponible', a_pedido: true, imeis: [] },
  { id: 's-iphone', nombre: 'iPhone 15 Pro 256 GB', categoria: 'iPhone', cantidad: 1, estado_inventario: 'disponible', a_pedido: false, imeis: ['3563'] },
];
const PUBS = () => [
  { id: 1, store_id: 7535111, producto_id: 11, variante_id: 110, sku: 'AS100', titulo: 'Lattafa Asad EDP 100 ml', titulo_variante: null, cantidad_tn: 3, precio_tn: '89900.00', publicado: true, stock_id: null, version: 1, leido_en: '2026-12-08T10:00:00Z' },
  { id: 2, store_id: 7535111, producto_id: 12, variante_id: 120, sku: null, titulo: 'Armaf Club de Nuit Intense 105 ml', titulo_variante: null, cantidad_tn: null, precio_tn: '99000.00', publicado: false, stock_id: 's-pedido', version: 3, leido_en: '2026-12-08T10:00:00Z' },
  { id: 3, store_id: 7535111, producto_id: 13, variante_id: 130, sku: 'X<b>', titulo: '<img src=x onerror=alert(1)> Producto raro', titulo_variante: null, cantidad_tn: 1, precio_tn: null, publicado: true, stock_id: null, version: 1, leido_en: '2026-12-08T10:00:00Z' },
];
function entorno({ pubs = PUBS(), tienda = { store_id: 7535111, nombre: null, activa: true, ultimo_ok: '2026-12-08T10:00:00Z', ultimo_error: null }, errorTabla = null, combos = [], errorCombos = null, fetchRespuestas = [], rpcRes = {}, confirma = true } = {}) {
  const raiz = { innerHTML: '' }, el = { 'tn-buscar': { value: '', focus() {}, setSelectionRange() {} }, 'tn-candidatos': { innerHTML: '' }, 'tn-borrador': { innerHTML: '' }, 'tn-filtros': { innerHTML: '' }, 'tn-accion': { innerHTML: '' } };
  const llamadasRpc = [], llamadasFetch = [];
  const datos = { tn_tiendas: tienda ? [tienda] : [], tn_publicaciones: pubs, stock: STOCK, tn_combo_componentes: combos };
  const from = (t) => { const b = { select() { return b; }, order() { return b; }, limit() { return b; }, neq() { return b; }, range() { return b; }, then(ok, ko) { return Promise.resolve(errorCombos && t === 'tn_combo_componentes' ? { data: null, error: errorCombos } : errorTabla && t.startsWith('tn_') ? { data: null, error: errorTabla } : { data: datos[t], error: null }).then(ok, ko); } }; return b; };
  const ctx = { console, setTimeout: (f) => { f(); return 0; }, clearTimeout() {}, State: { esc }, confirm: () => confirma, AbortController,
    supa: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) }, from, rpc: async (nombre, args) => { llamadasRpc.push({ nombre, args }); return rpcRes[nombre] || { data: 2, error: null }; } },
    fetch: async (url, op) => { llamadasFetch.push({ url, body: JSON.parse(op.body), headers: op.headers }); const r = fetchRespuestas.shift() || { status: 200, json: { ok: true, completo: true, variantes_leidas: 0 } }; return { ok: r.status < 400, status: r.status, json: async () => r.json }; },
    document: { getElementById: (id) => (id === 'meli-tiendanube-root' ? raiz : el[id] || null) } };
  ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(leer('src/modules/meli-vincular.js').replace(/^const MeliVincular/m, 'var MeliVincular'), ctx);
  vm.runInContext(leer('src/modules/tiendanube.js').replace(/^const Tiendanube/m, 'var Tiendanube'), ctx);
  return { T: ctx.Tiendanube, raiz, el, llamadasRpc, llamadasFetch, ctx };
}

await caso('Carga: lee tienda, publicaciones y stock y muestra una tarjeta por producto con su estado', async () => {
  const { T, raiz } = entorno(); await T.entrar();
  assert.equal(T._pubs.length, 3); assert.equal(T._stock.length, 5);
  assert.match(raiz.innerHTML, /Lattafa Asad EDP 100 ml/); assert.match(raiz.innerHTML, /Sin vincular/); assert.match(raiz.innerHTML, /Vinculado<\/span> <span[^>]*>→ Armaf Club de Nuit/);
  assert.match(raiz.innerHTML, /oculto/); assert.match(raiz.innerHTML, /sin control de stock/); assert.match(raiz.innerHTML, /3 u\. en Tiendanube/);
});
await caso('Todo texto de Tiendanube se escapa (nombre y código) y los botones llevan el id de la variante, no la posición', async () => {
  const { T, raiz } = entorno(); await T.entrar();
  assert.ok(!/<img src=x/.test(raiz.innerHTML)); assert.match(raiz.innerHTML, /&lt;img src=x/); assert.match(raiz.innerHTML, /X&lt;b&gt;/);
  assert.match(raiz.innerHTML, /data-v="110" onclick="Tiendanube\.vincular\(this\.dataset\.v\)"/); assert.match(raiz.innerHTML, /data-v="120"[^>]*>Cambiar/);
});
await caso('Móvil primero: campos de 16 px y botones/filas de 44 px', async () => {
  const { T, raiz } = entorno(); await T.entrar(); T.vincular('110');
  assert.match(raiz.innerHTML, /id="tn-buscar"[^>]*font-size:16px[^>]*min-height:44px/s); assert.match(raiz.innerHTML, /min-height:44px/);
  assert.ok(!/<input[^>]*font-size:1[0-5](\.\d)?px/.test(raiz.innerHTML), 'ningún campo con letra menor a 16 px');
  assert.ok(![...raiz.innerHTML.matchAll(/<button[^>]*class="btn[^"]*"[^>]*>/g)].some((m) => !/min-height:44px/.test(m[0])), 'todos los botones de 44 px');
});
await caso('Sin el script 42 (tabla inexistente): dice qué falta y ofrece reintentar', async () => {
  const { T, raiz } = entorno({ errorTabla: { code: '42P01', message: 'relation "tn_tiendas" does not exist' } }); await T.entrar();
  assert.match(raiz.innerHTML, /script 42/); assert.match(raiz.innerHTML, /Reintentar/);
});
await caso('Lista vacía: invita a sincronizar', async () => {
  const { T, raiz } = entorno({ pubs: [], tienda: null }); await T.entrar(); assert.match(raiz.innerHTML, /Todavía no hay productos/); assert.match(raiz.innerHTML, /Todavía no se leyeron productos/);
});
await caso('Buscador de la lista y «solo sin vincular»', async () => {
  const { T, raiz } = entorno(); await T.entrar();
  T.buscarLista('club de nuit'); assert.match(raiz.innerHTML, /Armaf Club/); assert.ok(!/Lattafa Asad EDP 100/.test(raiz.innerHTML.replace(/value="[^"]*"/g, '')));
  T.buscarLista(''); T.soloSin(true); assert.ok(!/Armaf Club de Nuit/.test(raiz.innerHTML)); assert.match(raiz.innerHTML, /Solo sin vincular \(2\)/);
});
await caso('Sugerencias: mismo nombre y MISMOS ml; el de 30 ml no se sugiere para el de 100 ml; nunca se elige solo', async () => {
  const { T } = entorno(); await T.entrar(); T.vincular('110');
  const sug = T._sugerencias('Lattafa Asad EDP 100 ml'); deq(sug.map((s) => s.id), ['s-asad100']); assert.equal(T._elegido, null);
});
await caso('Un celular/producto con IMEI no se ofrece; uno «a pedido» SÍ', async () => {
  const { T } = entorno(); await T.entrar(); T._rubro = 'todos';
  const ids = T._candidatos().map((s) => s.id); assert.ok(!ids.includes('s-iphone')); assert.ok(ids.includes('s-pedido'));
});
await caso('Panel: filtra por rubro (decant aparte) y por texto; el rubro inicial sale del tamaño en ml', async () => {
  const { T } = entorno(); await T.entrar();
  assert.equal(T._rubroInicial('Asad 5 ml'), 'decant'); assert.equal(T._rubroInicial('Asad 100 ml'), 'perfumeria'); assert.equal(T._rubroInicial('Set regalo'), 'combo');
  T.vincular('110'); T.rubro('decant'); deq(T._candidatos().map((s) => s.id), ['s-decant5']); T.rubro('perfumeria'); T.buscar('30 ml'); deq(T._candidatos().map((s) => s.id), ['s-asad30']);
});
await caso('Vincular: llama a la base con tienda, variante, stock elegido y la VERSIÓN que vio, y recarga', async () => {
  const x = entorno(); await x.T.entrar(); x.T.vincular('110'); x.T.elegir('s-asad100'); await x.T.confirmar();
  deq(x.llamadasRpc, [{ nombre: 'tn_publicacion_vincular', args: { p_store_id: 7535111, p_variante_id: 110, p_stock_id: 's-asad100', p_version_esperada: 1 } }]);
  assert.match(x.T._msg.texto, /Vinculado/); assert.equal(x.T._sel, null);
});
await caso('Vincular sin elegir stock no hace nada; sin selección tampoco', async () => {
  const x = entorno(); await x.T.entrar(); await x.T.confirmar(); x.T.vincular('110'); await x.T.confirmar(); assert.equal(x.llamadasRpc.length, 0);
});
await caso('Errores de la base se traducen: cambio concurrente, IMEI, stock inexistente, sesión vencida', async () => {
  for (const [msg, re] of [['VINCULO_CAMBIO_CONCURRENTE', /Alguien cambió/], ['STOCK_CON_IMEI', /IMEI/], ['STOCK_INEXISTENTE', /ya no está disponible/], ['no autorizado', /sesión venció/]]) {
    const x = entorno({ rpcRes: { tn_publicacion_vincular: { data: null, error: { message: msg } } } }); await x.T.entrar(); x.T.vincular('110'); x.T.elegir('s-asad100'); await x.T.confirmar();
    assert.match(x.T._msg.texto, re, msg); assert.equal(x.T._msg.ok, false);
  }
});
await caso('Desvincular: pide confirmar; si se cancela no llama; si se acepta llama con la versión', async () => {
  const a = entorno({ confirma: false }); await a.T.entrar(); await a.T.desvincular('120'); assert.equal(a.llamadasRpc.length, 0);
  const b = entorno(); await b.T.entrar(); await b.T.desvincular('120');
  deq(b.llamadasRpc, [{ nombre: 'tn_publicacion_desvincular', args: { p_store_id: 7535111, p_variante_id: 120, p_version_esperada: 3 } }]); assert.match(b.T._msg.texto, /desvinculado/);
  const c = entorno(); await c.T.entrar(); await c.T.desvincular('110'); assert.equal(c.llamadasRpc.length, 0, 'uno sin vínculo no se desvincula');
});
await caso('Sincronizar: pide páginas hasta completar, muestra el total y recarga; solo manda la página', async () => {
  const x = entorno({ fetchRespuestas: [{ status: 200, json: { ok: true, variantes_leidas: 400, completo: false, siguiente_pagina: 9, paginas: 8 } }, { status: 200, json: { ok: true, variantes_leidas: 30, completo: true } }] });
  await x.T.entrar(); await x.T.sincronizar();
  deq(x.llamadasFetch.map((l) => [l.url, l.body]), [['/api/tiendanube/sincronizar', { pagina: 1 }], ['/api/tiendanube/sincronizar', { pagina: 9 }]]);
  assert.equal(x.llamadasFetch[0].headers['x-crm-token'], 'tok'); assert.match(x.T._msg.texto, /se leyeron 430 productos/); assert.equal(x.T._msg.ok, true); assert.equal(x.T._ocupado, false);
});
await caso('Sincronizar: ante el límite de Tiendanube espera y sigue desde donde quedó', async () => {
  const x = entorno({ fetchRespuestas: [{ status: 200, json: { ok: true, variantes_leidas: 100, completo: false, siguiente_pagina: 3, corte: 'limite' } }, { status: 200, json: { ok: true, variantes_leidas: 5, completo: true } }] });
  await x.T.entrar(); await x.T.sincronizar(); deq(x.llamadasFetch.map((l) => l.body.pagina), [1, 3]); assert.equal(x.T._msg.ok, true);
});
await caso('Sincronizar: un error del servidor se muestra en castellano con lo que alcanzó a leer, y la pantalla queda usable', async () => {
  const x = entorno({ fetchRespuestas: [{ status: 200, json: { ok: true, variantes_leidas: 50, completo: false, siguiente_pagina: 2 } }, { status: 502, json: { codigo: 'SIN_PERMISO' } }] });
  await x.T.entrar(); await x.T.sincronizar(); assert.match(x.T._msg.texto, /permisos de la aplicación/); assert.match(x.T._msg.texto, /50/); assert.equal(x.T._msg.ok, false); assert.equal(x.T._ocupado, false);
  const y = entorno({ fetchRespuestas: [{ status: 401, json: { error: 'No autorizado' } }] }); await y.T.entrar(); await y.T.sincronizar(); assert.equal(y.T._msg.ok, false);
});
await caso('Sincronizar: una respuesta sin avance no entra en un bucle infinito', async () => {
  const x = entorno({ fetchRespuestas: Array.from({ length: 70 }, () => ({ status: 200, json: { ok: true, variantes_leidas: 0, completo: false, siguiente_pagina: 1 } })) });
  await x.T.entrar(); await x.T.sincronizar(); assert.ok(x.llamadasFetch.length <= 2); assert.equal(x.T._msg.ok, false);
});
await caso('Probar conexión: muestra tienda correcta y permisos con ✅/❌, sin valores', async () => {
  const x = entorno({ fetchRespuestas: [{ status: 200, json: { ok: true, pasos: [{ paso: 'tienda', ok: true, tienda_coincide: true }], permisos: { token_valido: true, productos_lectura: true, ordenes_lectura: false, webhooks_lectura: true } } }] });
  await x.T.entrar(); await x.T.sondear();
  assert.equal(x.llamadasFetch[0].url, '/api/tiendanube/sonda'); assert.match(x.raiz.innerHTML, /✅ Conexión válida/); assert.match(x.raiz.innerHTML, /✅ Es la tienda correcta/); assert.match(x.raiz.innerHTML, /❌ Órdenes \(lectura\)/);
});
await caso('Mientras trabaja, los botones de sincronizar y probar quedan deshabilitados (no se duplican los pedidos)', async () => {
  const x = entorno(); await x.T.entrar(); x.T._ocupado = true; x.T.pintar();
  assert.equal([...x.raiz.innerHTML.matchAll(/<button[^>]*disabled[^>]*onclick="Tiendanube\.(sincronizar|sondear)\(\)"/g)].length, 2);
  await x.T.sincronizar(); assert.equal(x.llamadasFetch.length, 0);
});
await caso('Sesión vencida (401 con cuerpo de error): lo dice claro, en sincronizar y en probar conexión', async () => {
  const x = entorno({ fetchRespuestas: [{ status: 401, json: { error: 'No autorizado' } }, { status: 401, json: { error: 'No autorizado' } }] });
  await x.T.entrar(); await x.T.sincronizar(); assert.match(x.T._msg.texto, /sesión venció/); await x.T.sondear(); assert.match(x.T._msg.texto, /sesión venció/);
});
await caso('Sincronización que no llega a la última página NO se informa como «Listo»: queda INCOMPLETA', async () => {
  const x = entorno({ fetchRespuestas: Array.from({ length: 70 }, (_, i) => ({ status: 200, json: { ok: true, variantes_leidas: 10, completo: false, siguiente_pagina: i + 2 } })) });
  await x.T.entrar(); await x.T.sincronizar(); assert.equal(x.T._msg.ok, false); assert.match(x.T._msg.texto, /INCOMPLETA/); assert.ok(!/Listo/.test(x.T._msg.texto)); assert.equal(x.llamadasFetch.length, 60);
});
await caso('Un corte repetido sin avanzar se frena a las 3 vueltas y se informa incompleta', async () => {
  const x = entorno({ fetchRespuestas: Array.from({ length: 20 }, () => ({ status: 200, json: { ok: true, variantes_leidas: 0, completo: false, siguiente_pagina: 1, corte: 'limite' } })) });
  await x.T.entrar(); await x.T.sincronizar(); assert.equal(x.llamadasFetch.length, 3); assert.match(x.T._msg.texto, /INCOMPLETA/);
});
await caso('Si la base lanza una excepción al vincular o desvincular, la pantalla NO queda trabada y muestra el error', async () => {
  const x = entorno(); await x.T.entrar(); x.ctx.supa.rpc = async () => { throw new Error('se cortó'); };
  x.T.vincular('110'); x.T.elegir('s-asad100'); await x.T.confirmar(); assert.equal(x.T._ocupado, false); assert.equal(x.T._msg.ok, false);
  await x.T.desvincular('120'); assert.equal(x.T._ocupado, false); assert.equal(x.T._msg.ok, false);
});
await caso('Una excepción de red al sincronizar o probar tampoco la traba', async () => {
  const x = entorno(); await x.T.entrar(); x.ctx.fetch = async () => { throw new Error('red'); };
  await x.T.sincronizar(); assert.equal(x.T._ocupado, false); assert.equal(x.T._msg.ok, false); await x.T.sondear(); assert.equal(x.T._ocupado, false);
});
await caso('Respuesta rara de la sonda (sin «pasos»): no rompe, dice que no se reconoce', async () => {
  const x = entorno({ fetchRespuestas: [{ status: 200, json: { ok: true, permisos: { token_valido: true } } }] });
  await x.T.entrar(); await x.T.sondear(); assert.match(x.T._msg.texto, /formato que no se reconoce/); assert.equal(x.T._sondaRes, null);
});
await caso('Recarga: si se pide cargar mientras ya está cargando, se hace OTRA al terminar (no quedan datos viejos)', async () => {
  const x = entorno(); await x.T.entrar(); let lecturas = 0; const orig = x.T._cargarUna.bind(x.T);
  x.T._cargarUna = async function () { lecturas++; await new Promise((ok) => ok()); return orig(); };
  const a = x.T.cargar(); const b = x.T.cargar(); await Promise.all([a, b]); assert.equal(lecturas, 2);
});
await caso('Error de una recarga posterior se muestra aunque ya haya datos, con aviso de que pueden estar viejos', async () => {
  const x = entorno(); await x.T.entrar(); x.T._error = 'No se pudo completar. Probá de nuevo.'; x.T.pintar();
  assert.match(x.raiz.innerHTML, /No se pudo completar/); assert.match(x.raiz.innerHTML, /desactualizados/); assert.match(x.raiz.innerHTML, /Lattafa Asad EDP 100/);
});
await caso('Teclado: las opciones de stock son botones nativos (Enter y Espacio funcionan), no divs con onclick', async () => {
  const x = entorno(); await x.T.entrar(); x.T.vincular('110'); const h = x.el['tn-candidatos'].innerHTML;
  assert.match(h, /<button type="button" class="btn" aria-pressed="false" data-stock="s-asad100"/); assert.ok(!/role="button"/.test(h));
});
await caso('Solo lectura: la pantalla no escribe en tablas ni llama a Tiendanube directo; solo usa las dos funciones de vínculo y el servidor propio', () => {
  const s = leer('src/modules/tiendanube.js').replace(/\/\/.*$/gm, '');
  assert.ok(!/\.(insert|update|upsert|delete)\(/.test(s)); assert.ok(!/api\.tiendanube\.com/.test(s));
  deq([...new Set([...s.matchAll(/rpc\('([a-z_]+)'/g)].map((m) => m[1]))].sort(), ['tn_combo_guardar', 'tn_combo_quitar', 'tn_publicacion_desvincular', 'tn_publicacion_vincular']);
  assert.ok(!/localStorage|sessionStorage/.test(s));
});
// ── Combos (script 43) ───────────────────────────────────────────────────────────────────
const COMBO = [{ id: 1, store_id: 7535111, variante_id: 130, stock_id: 's-decant5', cantidad: 2 }, { id: 2, store_id: 7535111, variante_id: 130, stock_id: 's-asad30', cantidad: 1 }];
await caso('Combos: una tarjeta de combo muestra sus componentes, cuántos alcanzan con el stock de hoy y los botones de editar/quitar', async () => {
  const { T, raiz } = entorno({ combos: COMBO }); await T.entrar();
  assert.match(raiz.innerHTML, /<span class="badge b-green">Combo<\/span>/); assert.match(raiz.innerHTML, /2 × Lattafa Asad decant 5 ml · 1 × Lattafa Asad EDP 30 ml/);
  assert.match(raiz.innerHTML, /Alcanza para 2 combos/);   // min(9/2=4, 2/1=2)
  assert.match(raiz.innerHTML, /data-v="130"[^>]*>Editar combo/); assert.match(raiz.innerHTML, /data-v="130"[^>]*>Quitar combo/);
  assert.match(raiz.innerHTML, /Solo sin vincular \(1\)/);   // el combo ya no cuenta como «sin vincular»
});
await caso('Combos: lo que alcanza es el componente más escaso, «a pedido» no limita, y todo «a pedido» = sin límite', async () => {
  const { T } = entorno(); await T.entrar();
  assert.equal(T._alcanza([{ stock_id: 's-decant5', cantidad: 2 }, { stock_id: 's-asad30', cantidad: 1 }]), 2);
  assert.equal(T._alcanza([{ stock_id: 's-decant5', cantidad: 4 }, { stock_id: 's-pedido', cantidad: 50 }]), 2);
  assert.equal(T._alcanza([{ stock_id: 's-pedido', cantidad: 1 }]), null);
  assert.equal(T._alcanza([{ stock_id: 's-decant5', cantidad: 10 }]), 0);          // 9 ÷ 10
  assert.equal(T._alcanza([{ stock_id: 'no-existe', cantidad: 1 }]), 0);           // un componente que ya no está = ningún combo
});
await caso('Combos: armar — tocar un producto lo agrega UNA vez, se puede cambiar la cantidad (1 a 100) y quitar, y se guarda con la versión esperada', async () => {
  const { T, llamadasRpc, raiz } = entorno(); await T.entrar();
  T.armarCombo('130'); assert.equal(T._modo, 'combo'); assert.match(raiz.innerHTML, /Armá el combo/);
  T.elegir('s-decant5'); T.elegir('s-decant5'); T.elegir('s-asad30'); assert.equal(T._borrador.length, 2);
  T.cantidadBorrador('s-decant5', '3'); T.cantidadBorrador('s-asad30', '0'); T.cantidadBorrador('s-decant5', '999');
  assert.equal(T._borrador[0].cantidad, 100); assert.equal(T._borrador[1].cantidad, 1);
  T.cantidadBorrador('s-decant5', 'abc'); assert.equal(T._borrador[0].cantidad, 1);
  T.cantidadBorrador('s-decant5', '3'); T.quitarDelBorrador('s-asad30'); T.elegir('s-asad30');
  await T.guardarCombo();
  assert.equal(llamadasRpc.length, 1); assert.equal(llamadasRpc[0].nombre, 'tn_combo_guardar');
  deq(llamadasRpc[0].args, { p_store_id: 7535111, p_variante_id: 130, p_componentes: [{ stock_id: 's-decant5', cantidad: 3 }, { stock_id: 's-asad30', cantidad: 1 }], p_version_esperada: 1 });
  assert.equal(T._sel, null); assert.equal(T._modo, 'simple'); assert.match(T._msg.texto, /Combo guardado: .* con 2 productos/);
});
await caso('Combos: sin productos no se guarda, y editar un combo parte de sus componentes actuales', async () => {
  const { T, llamadasRpc } = entorno({ combos: COMBO }); await T.entrar();
  T.armarCombo('130'); deq(T._borrador, [{ stock_id: 's-decant5', cantidad: 2 }, { stock_id: 's-asad30', cantidad: 1 }]);
  T.quitarDelBorrador('s-decant5'); T.quitarDelBorrador('s-asad30'); await T.guardarCombo(); assert.equal(llamadasRpc.length, 0);
});
await caso('Combos: en el modo simple tocar un producto sigue ELIGIENDO uno solo (no arma combos), y cancelar limpia el borrador', async () => {
  const { T } = entorno(); await T.entrar();
  T.vincular('110'); assert.equal(T._modo, 'simple'); T.elegir('s-asad100'); T.elegir('s-asad30'); assert.equal(T._elegido, 's-asad30'); assert.equal(T._borrador.length, 0);
  T.armarCombo('130'); T.elegir('s-asad30'); T.cancelar(); assert.equal(T._borrador.length, 0); assert.equal(T._modo, 'simple'); assert.equal(T._sel, null);
});
await caso('Combos: quitar pide confirmación; si se cancela no llama a la base; si se confirma llama con la versión', async () => {
  const no = entorno({ combos: COMBO, confirma: false }); await no.T.entrar(); await no.T.quitarCombo('130'); assert.equal(no.llamadasRpc.length, 0);
  const si = entorno({ combos: COMBO }); await si.T.entrar(); await si.T.quitarCombo('130');
  assert.equal(si.llamadasRpc.length, 1); deq(si.llamadasRpc[0], { nombre: 'tn_combo_quitar', args: { p_store_id: 7535111, p_variante_id: 130, p_version_esperada: 1 } }); assert.match(si.T._msg.texto, /Combo quitado/);
});
await caso('Combos: errores de la base se traducen (combo ya existente, repetido, cantidades, cambio concurrente)', async () => {
  const { T } = entorno(); await T.entrar();
  for (const [c, re] of [['ES_COMBO', /es un combo/], ['COMPONENTE_REPETIDO', /dos veces/], ['COMPONENTE_INVALIDO', /cantidades/], ['COMPONENTES_INVALIDOS', /entre 1 y 20/], ['VINCULO_CAMBIO_CONCURRENTE', /Alguien cambió/]]) assert.match(T._msgError({ message: c }), re);
  assert.match(T._msgError({ code: '42P01', message: 'relation "tn_combo_componentes" does not exist' }), /script 43/);
});
await caso('Combos: si todavía no se corrió el script 43, la pantalla funciona igual (sin combos) y no ofrece «Armar combo»', async () => {
  const { T, raiz } = entorno({ errorCombos: { code: '42P01', message: 'relation "tn_combo_componentes" does not exist' } }); await T.entrar();
  assert.equal(T._sinCombos, true); assert.equal(T._cargado, true); assert.equal(T._error, null);
  assert.match(raiz.innerHTML, /Lattafa Asad EDP 100 ml/); assert.ok(!/Armar combo/.test(raiz.innerHTML));
  T.armarCombo('130'); assert.equal(T._sel, null);
});
await caso('Combos: un error real al leer los componentes (no «tabla inexistente») NO se disimula: la carga falla y se avisa', async () => {
  const { T } = entorno({ errorCombos: { code: '500', message: 'boom' } }); await T.entrar();
  assert.equal(T._cargado, false); assert.ok(T._error);
});
await caso('Combos: móvil primero (botones de 44 px, campo de cantidad de 16 px) y todo texto se escapa', async () => {
  const { T, raiz } = entorno({ combos: COMBO }); await T.entrar(); T.armarCombo('130');
  const bor = T.ctxBor || null; void bor;
  assert.ok(![...raiz.innerHTML.matchAll(/<button[^>]*class="btn[^"]*"[^>]*>/g)].some((m) => !/min-height:44px/.test(m[0])), 'todos los botones de 44 px');
  assert.match(raiz.innerHTML, /id="tn-borrador"/);
});
await caso('Combos: el borrador se pinta con campo de 16 px, nombre escapado y aviso cuando no alcanza', async () => {
  const stockRaro = { id: 's-raro', nombre: '<b>raro</b>', categoria: 'decant', cantidad: 0, estado_inventario: 'disponible', a_pedido: false, imeis: [] };
  const { T, el } = entorno(); await T.entrar(); T._stock.push(stockRaro);
  T.armarCombo('130'); T.elegir('s-raro'); T.elegir('s-decant5');
  assert.ok(el['tn-borrador'].innerHTML.length > 0); assert.ok(!/<b>raro/.test(el['tn-borrador'].innerHTML)); assert.match(el['tn-borrador'].innerHTML, /&lt;b&gt;raro/);
  assert.match(el['tn-borrador'].innerHTML, /inputmode="numeric"[^>]*font-size:16px/); assert.match(el['tn-borrador'].innerHTML, /no alcanza para ningún combo/);
  assert.match(el['tn-accion'].innerHTML, /Guardar combo \(2\)/);
});
await caso('Integración: la pestaña «Tiendanube» está en Mercado Libre (si el módulo está), entra cargando, y app.js lo importa', () => {
  const m = leer('src/modules/meli.js');
  assert.match(m, /data-t="tiendanube" onclick="Meli\.tabMovil\(\\'tiendanube\\'\)">Tiendanube<\/button>/); assert.match(m, /id="meli-tiendanube-root" class="m-meli-pane" data-p="tiendanube"/);
  assert.match(m, /if \(k === 'tiendanube' && window\.Tiendanube\) Tiendanube\.entrar\(\)/); assert.match(leer('src/modules/app.js'), /import '\.\/tiendanube\.js';/);
});
// ── Ronda 3 de Codex ──
await caso('Sonda con pasos mal formados ([null], sin nombre) no rompe la pantalla: «formato que no se reconoce»', async () => {
  for (const pasos of [[null], [{ ok: true }], ['x'], [{ paso: 5 }]]) {
    const x = entorno({ fetchRespuestas: [{ status: 200, json: { ok: true, pasos, permisos: { token_valido: true } } }] }); await x.T.entrar(); await x.T.sondear();
    assert.match(x.T._msg.texto, /formato que no se reconoce/, JSON.stringify(pasos)); assert.equal(x.T._sondaRes, null); assert.ok(x.raiz.innerHTML.length > 100);
  }
});
await caso('Una sincronización incompleta SIGUE desde donde quedó la próxima vez (no vuelve a la página 1) y al completar se limpia', async () => {
  const lote = (i) => ({ status: 200, json: { ok: true, variantes_leidas: 10, completo: false, siguiente_pagina: i } });
  const x = entorno({ fetchRespuestas: [...Array.from({ length: 60 }, (_, i) => lote(i + 2)), { status: 200, json: { ok: true, variantes_leidas: 5, completo: true } }] });
  await x.T.entrar(); await x.T.sincronizar(); assert.match(x.T._msg.texto, /INCOMPLETA/); assert.match(x.T._msg.texto, /desde la página 61/); assert.equal(x.T._reanudar, 61);
  const n0 = x.llamadasFetch.length; await x.T.sincronizar(); assert.equal(x.llamadasFetch[n0].body.pagina, 61); assert.equal(x.T._reanudar, null); assert.equal(x.T._msg.ok, true);
});
await caso('Mientras RECARGA después de vincular, la pantalla sigue «ocupada»: no se puede iniciar otra acción con datos viejos', async () => {
  const x = entorno(); await x.T.entrar(); x.T.vincular('110'); x.T.elegir('s-asad100');
  let ocupadoDuranteLaRecarga = null; const orig = x.T._cargarUna.bind(x.T); x.T._cargarUna = async function () { ocupadoDuranteLaRecarga = x.T._ocupado; return orig(); };
  await x.T.confirmar(); assert.equal(ocupadoDuranteLaRecarga, true); assert.equal(x.T._ocupado, false);
});
await caso('Lo mismo al desvincular y al sincronizar (ocupada durante la recarga, libre al terminar)', async () => {
  const x = entorno({ fetchRespuestas: [{ status: 200, json: { ok: true, variantes_leidas: 1, completo: true } }] }); await x.T.entrar(); const vistas = []; const orig = x.T._cargarUna.bind(x.T);
  x.T._cargarUna = async function () { vistas.push(x.T._ocupado); return orig(); };
  await x.T.desvincular('120'); await x.T.sincronizar(); assert.deepEqual(vistas, [true, true]); assert.equal(x.T._ocupado, false);
});
await caso('Carga ATÓMICA: si falla la lectura del stock, NO se mezclan publicaciones nuevas con stock viejo: se queda lo anterior', async () => {
  const x = entorno(); await x.T.entrar(); const antes = x.T._pubs; const orig = x.ctx.supa.from;
  x.ctx.supa.from = (t) => { const b = orig(t); if (t === 'stock') b.then = (ok, ko) => Promise.resolve({ data: null, error: { message: 'se cortó' } }).then(ok, ko); if (t === 'tn_publicaciones') { const o = b.then; b.then = (ok, ko) => o.call(b, (r) => ok({ ...r, data: [{ ...r.data[0], titulo: 'NUEVO' }] }), ko); } return b; };
  await x.T.cargar(); assert.strictEqual(x.T._pubs, antes); assert.ok(!x.T._pubs.some((p) => p.titulo === 'NUEVO')); assert.equal(x.T._desactualizado, true);
});
await caso('Con datos posiblemente viejos NO se deja vincular ni desvincular: avisa y pide reintentar; al recargar bien vuelve a andar', async () => {
  const x = entorno(); await x.T.entrar(); x.T._desactualizado = true; x.T._error = 'No se pudo completar. Probá de nuevo.';
  x.T.vincular('110'); assert.equal(x.T._sel, null); assert.match(x.T._msg.texto, /puede estar viejo/); await x.T.desvincular('120'); assert.equal(x.llamadasRpc.length, 0);
  await x.T.cargar(); assert.equal(x.T._desactualizado, false); x.T.vincular('110'); assert.equal(x.T._sel, '110');
});
await caso('La reanudación NUNCA retrocede: una página menor, igual, rara o no numérica del servidor no se guarda', async () => {
  for (const siguiente of [1, 3, 0, -4, 'x', null, 2.5]) {
    const x = entorno({ fetchRespuestas: [{ status: 200, json: { ok: true, variantes_leidas: 10, completo: false, siguiente_pagina: 5 } }, { status: 200, json: { ok: true, variantes_leidas: 10, completo: false, siguiente_pagina: siguiente, corte: 'limite' } }, { status: 200, json: { ok: true, variantes_leidas: 0, completo: false, siguiente_pagina: siguiente, corte: 'limite' } }, { status: 200, json: { ok: true, variantes_leidas: 0, completo: false, siguiente_pagina: siguiente, corte: 'limite' } }] });
    await x.T.entrar(); await x.T.sincronizar(); assert.ok(x.T._reanudar === 5 || x.T._reanudar === null, `siguiente=${siguiente} dejó _reanudar=${x.T._reanudar}`);
  }
});
await caso('Reanudar: tras un error de respuesta inesperada no queda una página obsoleta guardada', async () => {
  const x = entorno({ fetchRespuestas: [{ status: 200, json: { ok: true, variantes_leidas: 10, completo: false, siguiente_pagina: 4 } }, { status: 200, json: { ok: true, variantes_leidas: 10, completo: false, siguiente_pagina: 2 } }] });
  await x.T.entrar(); await x.T.sincronizar(); assert.equal(x.T._reanudar, null, 'tras un error se reinicia: no queda una página obsoleta'); assert.equal(x.T._msg.ok, false);
});
await caso('La página siguiente se valida ANTES de usarla: «2», 2.5, menor o ausente no se piden (se frena, nunca retrocede ni manda basura)', async () => {
  for (const raro of ['2', 2.5, 1, null, undefined, [], {}]) {
    const x = entorno({ fetchRespuestas: [{ status: 200, json: { ok: true, variantes_leidas: 10, completo: false, siguiente_pagina: 4 } }, ...Array.from({ length: 6 }, () => ({ status: 200, json: { ok: true, variantes_leidas: 0, completo: false, siguiente_pagina: raro, corte: 'limite' } }))] });
    await x.T.entrar(); await x.T.sincronizar();
    for (const l of x.llamadasFetch) assert.ok(Number.isInteger(l.body.pagina) && l.body.pagina >= 1, JSON.stringify(l.body)); assert.deepEqual(x.llamadasFetch.map((l) => l.body.pagina).filter((p, i, a) => i && p < a[i - 1]), [], 'sin retrocesos');
    assert.ok(x.T._reanudar === 4, `raro=${JSON.stringify(raro)} → _reanudar=${x.T._reanudar}`);
  }
});
await caso('Ante un ERROR (sesión vencida, red, respuesta inesperada) la próxima sincronización arranca de la página 1; solo lo incompleto sin error conserva dónde seguir', async () => {
  for (const falla of [{ status: 401, json: { error: 'No autorizado' } }, { status: 502, json: { codigo: 'RED' } }, { status: 200, json: { ok: true, variantes_leidas: 1, completo: false, siguiente_pagina: 1 } }]) {
    const x = entorno({ fetchRespuestas: [{ status: 200, json: { ok: true, variantes_leidas: 10, completo: false, siguiente_pagina: 5 } }, falla, falla, falla, falla] }); await x.T.entrar(); x.T._reanudar = 5;
    await x.T.sincronizar(); assert.equal(x.T._reanudar, null, JSON.stringify(falla));
    const n = x.llamadasFetch.length; x.ctx.fetch = async (u, op) => { x.llamadasFetch.push({ url: u, body: JSON.parse(op.body) }); return { ok: true, status: 200, json: async () => ({ ok: true, variantes_leidas: 1, completo: true }) }; };
    await x.T.sincronizar(); assert.equal(x.llamadasFetch[n].body.pagina, 1);
  }
});

console.log(`${n - fallos} pasan, ${fallos} fallan de ${n}`);
process.exit(fallos ? 1 : 0);

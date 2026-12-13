// 0.3.0, decisión 2.4: los formularios del CRM web que cargan iPhones usados piden estado estético, funcional y batería
// ANTES de mandar nada a la base (que con el script 48 aplica la misma regla). Corre los módulos REALES (state.js,
// supabase-config.js, stock.js, proveedores.js, ventas.js) con DOM y base simulados.
//
//   node tests/estado_usado_web.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';

const RAIZ = new URL('../', import.meta.url);
const leer = (r) => fs.readFileSync(new URL(r, RAIZ), 'utf8');
let n = 0;
async function caso(nombre, fn) { n++; await fn(); console.log(`ok ${n} - ${nombre}`); }

function entorno() {
  const valores = {};
  const el = (id) => ({ id, style: {}, classList: { add() {}, remove() {} }, remove() {}, focus() {}, addEventListener() {}, set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html || ''; },
    get value() { return valores[id] ?? ''; }, set value(v) { valores[id] = v; }, get checked() { return !!valores[id]; }, set disabled(v) {}, textContent: '' });
  const toasts = [];
  const respuestas = [];   // lo que "escribe" quien usa el CRM en cada prompt (null = Cancelar)
  const insertados = [], actualizados = [];
  // supabase simulado: guarda lo que el CRM web mandaría a la tabla stock.
  const supa = {
    from(tabla) {
      const q = { _t: tabla, _op: null, _row: null,
        insert(row) { this._op = 'insert'; this._row = row; return this; }, update(row) { this._op = 'update'; this._row = row; return this; },
        select() { return this; }, eq() { return this; }, order() { return this; }, limit() { return this; },
        single() { if (this._op === 'insert') insertados.push(this._row); return Promise.resolve({ data: { id: 'nuevo-' + insertados.length }, error: null }); },
        then(r) { if (this._op === 'update') actualizados.push(this._row); return Promise.resolve({ error: null, count: 1, data: [] }).then(r); } };
      return q;
    },
    rpc: async () => ({ data: null, error: null }), storage: { from: () => ({}) }, auth: { onAuthStateChange() {}, getSession: async () => ({ data: {} }) },
  };
  const ctx = {
    document: { getElementById: (id) => (id === 'toast' ? { set innerHTML(v) { toasts.push(String(v)); }, classList: { add() {}, remove() {} } } : el(id)), querySelectorAll: () => [], createElement: () => el('creado'), body: { appendChild() {} }, addEventListener() {} },
    localStorage: { getItem: () => null, setItem() {} }, confirm: () => true, prompt: () => (respuestas.length ? respuestas.shift() : null), alert() {}, Sheets: new Proxy({}, { get: () => () => {} }),
    Auth: { usuario: { nombre: 'Test' } }, Reportes: { NICHOS: [] }, App: { goTo() {} }, setTimeout: () => 0, clearTimeout() {}, Event: class {},
    supabase: { createClient: () => supa },
    console, Date, Math, Number, JSON, String, Promise, Error, Object, Array, Set, Map, RegExp, parseInt, parseFloat, isNaN, encodeURIComponent,
  };
  ctx.window = ctx; ctx.window.__APP_CONFIG__ = { SUPABASE_URL: 'http://x.invalid', SUPABASE_ANON_KEY: 'anon' };
  vm.createContext(ctx);
  for (const m of ['state.js', 'supabase-config.js', 'stock.js', 'proveedores.js', 'ventas.js']) vm.runInContext(leer('src/modules/' + m), ctx, { filename: m });
  ctx.DB = ctx.window.DB;
  return { ctx, State: ctx.window.State, DB: ctx.window.DB, Stock: ctx.window.Stock, Proveedores: ctx.window.Proveedores, Ventas: ctx.window.Ventas, toasts, insertados, actualizados, valores, respuestas };
}

await caso('State.faltaEstadoUsado: solo iPhone; nuevo sin más datos; usado con funcional de la lista y batería entera de 1 a 100', () => {
  const { State } = entorno();
  assert.strictEqual(State.faltaEstadoUsado({ cat: 'iphone', estadoProducto: 'Nuevo / Sellado' }), '');
  assert.strictEqual(State.faltaEstadoUsado({ cat: 'iphone', estadoProducto: 'Excelente', estadoFuncional: 'Funciona todo', bateriaPct: 88 }), '');
  assert.match(State.faltaEstadoUsado({ cat: 'iphone', estadoProducto: '' }), /estado del producto/);
  assert.match(State.faltaEstadoUsado({ cat: 'iphone', estadoProducto: 'Usado' }), /estado del producto/);
  assert.match(State.faltaEstadoUsado({ cat: 'iphone', estadoProducto: 'Bueno', bateriaPct: 80 }), /estado funcional/);
  assert.match(State.faltaEstadoUsado({ cat: 'iphone', estadoProducto: 'Bueno', estadoFuncional: 'Anda', bateriaPct: 80 }), /estado funcional/);
  for (const b of [null, 0, 101, 85.5]) assert.match(State.faltaEstadoUsado({ cat: 'iphone', estadoProducto: 'Bueno', estadoFuncional: 'Con fallas', bateriaPct: b }), /batería/, String(b));
  assert.strictEqual(State.faltaEstadoUsado({ cat: 'android', estadoProducto: 'Bueno' }), '', 'los otros rubros no cambian');
  assert.strictEqual(State.faltaEstadoUsado({ cat: 'accesorio' }), '');
});

await caso('State.exigeEstadoUsadoAlEditar: un usado de antes incompleto se edita sin completar si no se tocó el estado; si se toca, o si ya estaba completo, se exige', () => {
  const { State } = entorno();
  const viejo = { cat: 'iphone', estadoProducto: 'Excelente', estadoFuncional: null, bateriaPct: null };
  assert.strictEqual(State.exigeEstadoUsadoAlEditar(viejo, { ...viejo, precioARS: 1 }), false);
  assert.strictEqual(State.exigeEstadoUsadoAlEditar(viejo, { ...viejo, bateriaPct: 80 }), true);
  assert.strictEqual(State.exigeEstadoUsadoAlEditar({ ...viejo, estadoFuncional: 'Funciona todo', bateriaPct: 80 }, { ...viejo, estadoFuncional: 'Funciona todo', bateriaPct: 80 }), true);
  assert.strictEqual(State.exigeEstadoUsadoAlEditar(null, viejo), true, 'un alta siempre se exige');
});

await caso('DB.guardarProductoStock manda estado_funcional a la base (alta y edición) y la carga lo lee', async () => {
  const { DB, insertados, actualizados } = entorno();
  await DB.guardarProductoStock({ cat: 'iphone', nombre: 'iPhone 13', estadoProducto: 'Bueno', estadoFuncional: 'Con fallas', bateriaPct: 77 }, null);
  await DB.guardarProductoStock({ cat: 'iphone', nombre: 'iPhone 13', estadoProducto: 'Bueno', estadoFuncional: 'Funciona todo', bateriaPct: 77 }, 'id-1');
  assert.strictEqual(insertados[0].estado_funcional, 'Con fallas');
  assert.strictEqual(insertados[0].bateria_pct, 77);
  assert.strictEqual(actualizados[0].estado_funcional, 'Funciona todo');
  assert.match(leer('src/modules/supabase-config.js'), /estadoFuncional: s\.estado_funcional \|\| null/);
});

await caso('Stock: el formulario tiene el estado funcional (solo iPhone) y la batería de 1 a 100; separar un lote de usados incompleto se frena sin crear nada', async () => {
  const { Stock, State, toasts, insertados } = entorno();
  const html = leer('src/modules/stock.js');
  assert.match(html, /id="f-funcional"/);
  assert.match(html, /set\('f-funcional-wrap', cat === 'iphone'/);
  State.stock = [{ id: 'lote', cat: 'iphone', nombre: 'iPhone 13', cantidad: 3, imeis: [], estadoProducto: 'Excelente', estadoFuncional: null, bateriaPct: 90 }];
  Stock.stockReal = () => 3;
  await Stock.separarUnidades('lote');
  assert.strictEqual(insertados.length, 0);
  assert.match(toasts.at(-1), /editá el lote y cargá el estado funcional/);
});

await caso('Proveedores: la recepción no da de alta nada si un iPhone usado no tiene sus datos por unidad (funcional y batería)', async () => {
  const { Proveedores, toasts, insertados, ctx } = entorno();
  const items = [
    { id: 1, loteId: 9, nombre: 'iPhone 14 nuevo', cat: 'iphone', estadoProducto: 'Nuevo / Sellado', cantidad: 2, precioUsd: 500, unidades: [] },
    { id: 2, loteId: 9, nombre: 'iPhone 13 usado', cat: 'iphone', estadoProducto: 'Muy bueno', cantidad: 2, precioUsd: 300,
      unidades: [{ imei: '1', bateriaPct: 85, estadoFuncional: 'Funciona todo' }, { imei: '2', bateriaPct: 85 }] },
    { id: 3, loteId: 9, nombre: 'iPhone 12 usado sin datos', cat: 'iphone', estadoProducto: 'Bueno', cantidad: 1, precioUsd: 200, unidades: [] },
    { id: 4, loteId: 9, nombre: 'Samsung usado', cat: 'android', estadoProducto: 'Bueno', cantidad: 1, precioUsd: 200, unidades: [] },
  ];
  assert.deepEqual([...Proveedores.recepcionIncompleta(items)], ['iPhone 13 usado', 'iPhone 12 usado sin datos']);
  items[1].unidades[1].estadoFuncional = 'Con fallas';
  items.splice(2, 1);
  assert.deepEqual([...Proveedores.recepcionIncompleta(items)], []);
  ctx.window.State.loteItems = [items[1], { ...items[1], id: 5, nombre: 'otro usado', unidades: [] }];
  ctx.window.State.lotesCompra = [{ id: 9 }]; ctx.window.State.lotePagos = []; ctx.window.State.proveedores = [];
  await Proveedores.__confirmarRecepcionInterno(9);
  assert.strictEqual(insertados.length, 0, 'ni siquiera el ítem completo: nada a medias');
  assert.match(toasts.at(-1), /otro usado/);
  assert.match(leer('src/modules/proveedores.js'), /class="ud-funcional"/);
});

await caso('Proveedores: una recepción completa manda el estado funcional de cada unidad', async () => {
  const { Proveedores, insertados, ctx } = entorno();
  ctx.window.State.loteItems = [{ id: 2, loteId: 9, nombre: 'iPhone 13', cat: 'iphone', estadoProducto: 'Muy bueno', cantidad: 2, precioUsd: 300,
    unidades: [{ imei: '1', bateriaPct: 85, estadoFuncional: 'Funciona todo' }, { imei: '2', bateriaPct: 70, estadoFuncional: 'Con fallas' }] }];
  ctx.window.State.lotesCompra = [{ id: 9 }]; ctx.window.State.lotePagos = []; ctx.window.State.proveedores = []; ctx.window.State.stock = [];
  ctx.DB.registrarMovimientoStock = async () => {}; ctx.DB.actualizarEstadoLote = async () => true;
  await Proveedores.__confirmarRecepcionInterno(9).catch(() => {});
  assert.deepEqual(insertados.map((r) => [r.estado_funcional, r.bateria_pct]), [['Funciona todo', 85], ['Con fallas', 70]]);
});

await caso('Ventas: el trade-in de un iPhone usado sin estado funcional no deja seguir; el alta del trade-in lleva el estado funcional; el ingreso tardío de uno viejo pide lo que falta', async () => {
  const { Ventas, State, toasts, insertados, valores, respuestas, DB } = entorno();
  Object.assign(valores, { 'vf-ti-active': true, 'vf-ti-modelo': 'iPhone 13', 'vf-ti-estado': 'Excelente', 'vf-ti-bateria': '90', 'vf-ti-funcional': '', 'vf-ti-valor': '300' });
  Ventas._tiCat = 'iphone'; Ventas.step = 1; Ventas.draft = { items: [] };
  let avanzo = false; Ventas.render = () => { avanzo = true; }; Ventas.renderStep = Ventas.render;
  Ventas.nextStep();
  assert.match(toasts.at(-1) || '', /falta el estado funcional/);
  assert.strictEqual(Ventas.step, 1);
  valores['vf-ti-funcional'] = 'Funciona todo';
  assert.strictEqual(Ventas._leerTradeIn().estadoFuncional, 'Funciona todo');
  assert.strictEqual(Ventas._leerTradeIn().bateriaPct, 90);
  const alta = await Ventas._altaTradeIn(Ventas._leerTradeIn(), 'Cliente Ficticio');
  assert.ok(alta.id);
  assert.strictEqual(insertados.at(-1).estado_funcional, 'Funciona todo');
  State.ventas = [{ id: 7, cliente: 'Cliente Ficticio', tradeIn: { cat: 'iphone', modelo: 'iPhone 12', valor: 200, estadoProducto: 'Bueno', bateriaPct: 80 } }];
  State.stock = [];
  const antes = insertados.length;
  // Cancelar la pregunta: no se ingresa nada.
  await Ventas.ingresarTradeInAlStock(7);
  assert.strictEqual(insertados.length, antes);
  // Una respuesta que no está en la lista: tampoco.
  respuestas.push('Anda');
  await Ventas.ingresarTradeInAlStock(7);
  assert.strictEqual(insertados.length, antes);
  assert.match(toasts.at(-1), /Escribí 1 o 2/);
  // Con el equipo a la vista, completa el estado funcional: entra con ese dato (la venta no se toca).
  DB.actualizarNotasStock = async () => {}; DB.registrarMovimientoStock = async () => {}; Ventas.viewSale = () => {};
  respuestas.push('2');
  await Ventas.ingresarTradeInAlStock(7);
  assert.strictEqual(insertados.length, antes + 1);
  assert.strictEqual(insertados.at(-1).estado_funcional, 'Con fallas');
  assert.strictEqual(insertados.at(-1).bateria_pct, 80);
  assert.strictEqual(State.ventas[0].tradeIn.estadoFuncional, undefined, 'la venta guardada no se reescribe');
  // Sin estado estético ni batería: los pide también; una batería con decimales no se acepta.
  State.ventas.push({ id: 8, cliente: 'Cliente Ficticio', tradeIn: { cat: 'iphone', modelo: 'iPhone 11', valor: 150 } });
  respuestas.push('3', '1', '85,5');
  await Ventas.ingresarTradeInAlStock(8);
  assert.strictEqual(insertados.length, antes + 1);
  assert.match(toasts.at(-1), /sin decimales/);
  respuestas.push('3', '1', '85');
  await Ventas.ingresarTradeInAlStock(8);
  assert.strictEqual(insertados.length, antes + 2);
  assert.deepEqual([insertados.at(-1).estado_producto, insertados.at(-1).estado_funcional, insertados.at(-1).bateria_pct], ['Muy bueno', 'Funciona todo', 85]);
  // Un canje viejo de otro rubro entra como siempre, sin preguntas.
  State.ventas.push({ id: 9, cliente: 'Cliente Ficticio', tradeIn: { cat: 'android', modelo: 'Galaxy S21', valor: 100 } });
  const preguntasAntes = respuestas.length;
  respuestas.push('NO-DEBE-USARSE');
  await Ventas.ingresarTradeInAlStock(9);
  assert.strictEqual(insertados.length, antes + 3);
  assert.strictEqual(respuestas.length, preguntasAntes + 1, 'no se preguntó nada');
  respuestas.length = 0;
  assert.ok(avanzo === false || Ventas.step === 1);
});


await caso('Stock (decisión 2.1): el cajón de un producto muestra sus cambios de precio (antes → después, quién y cuándo); sin el script 49, lo dice', async () => {
  const { DB, Stock, ctx } = entorno();
  let pedido = null;
  const host = { innerHTML: '' };
  ctx.document.getElementById = (id) => (id === 'precios-producto-host' ? host : { style: {}, classList: { add() {}, remove() {} } });
  DB.historialPreciosStock = async (id) => { pedido = id; return { cambios: [
    { producto: 'iPhone 15', anterior: { usd: 1000, ars: 1200000 }, nuevo: { usd: 1150, ars: 1380000 }, usuario: 'empleado@prueba.invalid', en: '2026-12-13T12:00:00Z' },
    { producto: 'iPhone 15', anterior: { usd: null, ars: null }, nuevo: { usd: 1000, ars: 1200000 }, usuario: 'franco@prueba.invalid', en: '2026-12-01T12:00:00Z' }] }; };
  await Stock.renderPreciosProducto('s-1');
  assert.strictEqual(pedido, 's-1');
  assert.match(host.innerHTML, /USD 1\.000.*→.*USD 1\.150/s);
  assert.match(host.innerHTML, /empleado@prueba\.invalid/);
  assert.match(host.innerHTML, /Alta/);
  DB.historialPreciosStock = async () => ({ cambios: [], error: 'El historial de precios llega con el script 49 (todavía no está corrido).' });
  await Stock.renderPreciosProducto('s-1');
  assert.match(host.innerHTML, /script 49/);
});

await caso('La batería nunca se redondea: 85,5 o un texto se rechazan (stock, recepción por unidad y trade-in), en cualquier rubro', async () => {
  const { State, Ventas, toasts, valores } = entorno();
  assert.strictEqual(State.bateriaDeTexto(''), null);
  assert.strictEqual(State.bateriaDeTexto(' 85 '), 85);
  assert.strictEqual(State.bateriaDeTexto('85,5'), 85.5);
  for (const b of [85.5, 0, 101, NaN]) assert.strictEqual(State.bateriaInvalida(b), true, String(b));
  for (const b of [null, 1, 100]) assert.strictEqual(State.bateriaInvalida(b), false, String(b));
  Object.assign(valores, { 'vf-ti-active': true, 'vf-ti-modelo': 'iPhone 13', 'vf-ti-estado': 'Excelente', 'vf-ti-bateria': '85.5', 'vf-ti-funcional': 'Funciona todo', 'vf-ti-valor': '300' });
  Ventas._tiCat = 'iphone'; Ventas.step = 1; Ventas.draft = { items: [] }; Ventas.render = () => {}; Ventas.renderStep = Ventas.render;
  Ventas.nextStep();
  assert.match(toasts.at(-1) || '', /sin decimales/);
  assert.strictEqual(Ventas.step, 1);
  for (const m of ['stock.js', 'proveedores.js', 'ventas.js']) {
    const src = leer('src/modules/' + m);
    assert.doesNotMatch(src, /parseInt\([^)]*bateri/i, m + ': la batería no se lee con parseInt');
  }
  assert.match(leer('src/modules/stock.js'), /bateriaInvalida\(bateriaPct\)/);
  assert.match(leer('src/modules/proveedores.js'), /bateriaInvalida\(u\.bateriaPct\)/);
});

console.log(`\n${n} casos bien`);

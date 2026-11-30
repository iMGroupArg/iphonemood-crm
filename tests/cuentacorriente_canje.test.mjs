// Cuenta corriente: el canje (trade-in) y el diferencial de tarjeta cuentan igual que en Ventas.
//   node tests/cuentacorriente_canje.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';

const RAIZ = new URL('../', import.meta.url).pathname;
const codigo = fs.readFileSync(process.env.CC_RUTA || RAIZ + 'src/modules/cuentacorriente.js', 'utf8');          // CC_RUTA: para probar contra otra copia (p. ej. la versión anterior)
let n = 0;
const caso = (nombre, fn) => { n++; fn(); console.log(`ok ${n} - ${nombre}`); };

// El criterio es el de las pantallas de Ventas para una venta YA guardada: pagos (su monto) + canje.
function cargar({ ventas = [], deudas = [], errorCierre = null, filasCierre = 1 } = {}) {
  const ins = [], abiertos = [], escritos = [], toasts = [], consultas = [], alertas = [];
  const ctx = { console, Math, Number, Array, Object, String, Date, Intl, window: { innerWidth: 1200, __APP_CONFIG__: { SUPABASE_URL: 'u', SUPABASE_ANON_KEY: 'k' }, open: (url) => { abiertos.push(url); return { document: { write: (h) => escritos.push(h), close() {} } }; } }, document: {}, toast: (t) => toasts.push(String(t)), DB: { personaId: () => 'p1' }, __cfg: 1,
    alert: (t) => alertas.push(String(t)), confirm: () => true,
    supabase: { createClient: () => ({ from: (t) => {
      const st = { t, op: 'select' };
      const b = {
        select() { st.sel = true; return b; }, insert(o) { st.op = 'insert'; st.ins = o; ins.push([st.t, o]); return b; }, update(o) { st.op = 'update'; st.val = o; return b; }, delete() { st.op = 'delete'; return b; },
        eq(c, v) { st.id = v; return b; }, single() { st.single = true; return b; },
        then(res, rej) {
          consultas.push([st.t, st.val, st.id, st.op]);
          let r = { data: null, error: null };
          if (st.t === 'ventas' && st.op === 'update') r = errorCierre ? { data: null, error: errorCierre } : { data: st.sel ? Array.from({ length: filasCierre }, () => ({ id: st.id })) : null, error: null };
          else if (st.t === 'deuda_pagos' && st.op === 'insert') r = { data: { id: 77 }, error: null };
          else if (st.t === 'deuda_pagos' && st.op === 'select' && st.single) r = { data: { monto: 10 }, error: null };
          else if (st.t === 'deuda_pagos' && st.op === 'select') r = { data: [{ monto: 5 }], error: null };
          else if (st.t === 'venta_pagos' && st.op === 'insert') r = { data: { id: 78 }, error: null };
          return Promise.resolve(r).then(res, rej);
        },
      };
      return b;
    } }) },
    State: { ventas, deudas, deudaPagos: [], refBlue: 1500, parseFecha: (f) => new Date(f), esc: (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) } };
  vm.createContext(ctx);
  vm.runInContext(`${codigo}\nthis.__CC = CuentaCorriente;`, ctx);
  return { CC: ctx.__CC, ctx, ins, abiertos, escritos, toasts, consultas, alertas };
}
const venta = (id, { total = 700, pagos = [], canje = 0, cliente = 'Cliente A', tel = '3411111111', tipo = 'minorista', canjeModelo = 'iPhone 12' } = {}) => ({
  id, cliente, clienteTel: tel, fecha: '10/11/2026', fechaISO: '2026-11-10', estado: 'abierta', tipoVenta: tipo, items: [{ nombre: 'iPhone 15', precio: total }], pagos,
  tradeIn: canje ? { modelo: canjeModelo, valor: canje } : null,
});
const pago = (monto, o = {}) => ({ persona: 'Franco', bolsillo: 'USD cash', monto, esTarjeta: false, diferencialArs: 0, ...o });

{
  const modo = 'Cuenta corriente';
  caso(`${modo}: una venta con canje que cubre todo NO figura como deuda (ni en la lista de clientes)`, () => {
    const v = venta(1, { total: 700, canje: 700 });
    const { CC } = cargar({ ventas: [v] });
    assert.strictEqual(CC.saldoVenta(v), 0);
    assert.strictEqual(CC.getClientesConDeuda().length, 0);
    assert.strictEqual(CC.totalCuentasPorCobrar(), 0);
  });
  caso(`${modo}: canje parcial y un pago: saldo = total − pagos − canje`, () => {
    const v = venta(2, { total: 700, canje: 350, pagos: [pago(100)] });
    const { CC } = cargar({ ventas: [v] });
    assert.strictEqual(CC.saldoVenta(v), 250);
    assert.strictEqual(CC.pagadoVenta(v), 450);
    const c = CC.getClientesConDeuda();
    assert.strictEqual(c.length, 1);
    assert.strictEqual(CC.totalSaldoCliente(c[0]), 250);
  });
  caso(`${modo}: sin canje nada cambia (pagos 200 de 700 → 500)`, () => {
    const v = venta(3, { total: 700, pagos: [pago(200)] });
    const { CC } = cargar({ ventas: [v] });
    assert.strictEqual(CC.saldoVenta(v), 500);
  });
  caso(`${modo}: un pago con tarjeta con diferencial cuenta por su monto, igual que las pantallas de Ventas de una venta guardada (105 → saldo 595)`, () => {
    const v = venta(4, { total: 700, pagos: [pago(105, { bolsillo: 'ARS transferencia', esTarjeta: true, diferencialArs: 7500, cotizacionDiferencial: 1500 })] });
    const { CC } = cargar({ ventas: [v] });
    assert.strictEqual(CC.pagoCubre(v.pagos[0]), 105);
    assert.strictEqual(CC.saldoVenta(v), 595);
  });
  caso(`${modo}: canje + pago con tarjeta + deuda manual del mismo cliente suman bien en el saldo total`, () => {
    const v = venta(5, { total: 700, canje: 300, pagos: [pago(105, { esTarjeta: true, diferencialArs: 7500, cotizacionDiferencial: 1500 })] });
    const { CC } = cargar({ ventas: [v], deudas: [{ id: 9, cliente: 'Cliente A', clienteTel: '3411111111', moneda: 'USD', monto: 50, montoPagado: 10, estado: 'activa', descripcion: 'x' }] });
    const c = CC.getClientesConDeuda();
    assert.strictEqual(c.length, 1);
    assert.strictEqual(CC.totalSaldoCliente(c[0]), (700 - 300 - 105) + 40);
  });
}
caso('una venta de Mercado Libre abierta no es deuda de un cliente (sigue igual)', () => {
  const v = venta(6, { total: 700, tipo: 'mercadolibre' });
  const { CC } = cargar({ ventas: [v] });
  assert.strictEqual(CC.getClientesConDeuda().length, 0);
});
caso('el WhatsApp de cobro y la tarjeta de la venta muestran el saldo CON el canje descontado', () => {
  const v = venta(7, { total: 700, canje: 350, pagos: [pago(100)] });
  const { CC, abiertos } = cargar({ ventas: [v] });
  const c = CC.getClientesConDeuda()[0];
  CC._enviarWhatsapp(c, CC.totalSaldoCliente(c));
  const texto = decodeURIComponent(abiertos[0]);
  assert.ok(texto.includes('Saldo total pendiente: USD 250.00') && texto.includes('Venta #7') && texto.includes('USD 250.00 pendiente'), texto);
  assert.ok(!texto.includes('USD 600.00'));
  const html = CC._cardVenta(v);
  assert.ok(html.includes('USD 250.00') && html.includes('Pagado: USD 450.00') && html.includes('incluye canje USD 350.00'), html);
});
caso('el comprobante muestra el canje como pago recibido y el saldo correcto', () => {
  const v = venta(8, { total: 700, canje: 350, pagos: [pago(100)], canjeModelo: 'iPhone 12 Pro' });
  const { CC, escritos } = cargar({ ventas: [v] });
  CC.generarComprobante(v, { nombre: 'Cliente A', tel: '3411111111' });
  const h = escritos.join('');
  assert.ok(h.includes('Canje: iPhone 12 Pro') && h.includes('USD 350.00') && /saldo-val">USD 250\.00/.test(h), h.slice(-900));
});
caso('sin canje la tarjeta no dice «incluye canje»', () => {
  const v = venta(9, { total: 700, pagos: [pago(100)] });
  const { CC } = cargar({ ventas: [v] });
  assert.ok(!CC._cardVenta(v).includes('incluye canje'));
});
caso('el modelo del canje (texto libre) se escapa en el historial y en el comprobante', () => {
  const malo = '<img src=x onerror=alert(1)>';
  const v = venta(10, { total: 700, canje: 100, canjeModelo: malo });
  const { CC, escritos } = cargar({ ventas: [v] });
  const fila = CC._filaCanje(v);
  assert.ok(!fila.includes('<img') && fila.includes('&lt;img'), fila);
  CC.generarComprobante(v, { nombre: 'Cliente A', tel: '' });
  const h = escritos.join('');
  assert.ok(!h.includes('<img src=x') && h.includes('&lt;img'), h.slice(-700));
});
const caso2 = (nombre, fn) => { n++; return fn().then(() => console.log(`ok ${n} - ${nombre}`)); };
await caso2('al cobrar lo que falta de una venta con canje, la venta se cierra (el canje cuenta) y se guarda el cierre en la base', async () => {
  const v = venta(11, { total: 700, canje: 600, pagos: [] });
  const { CC, consultas } = cargar({ ventas: [v] });
  await CC._pagarVenta(11, 100, 'USD', 'Franco', 'USD cash');
  assert.strictEqual(v.estado, 'cerrada');
  assert.ok(consultas.some((c) => c[0] === 'ventas' && c[1].estado === 'cerrada' && c[2] === 11));
});
await caso2('si la base falla al cerrar la venta, NO se marca cerrada en pantalla y se avisa (el cobro ya quedó registrado)', async () => {
  const v = venta(12, { total: 700, canje: 600, pagos: [] });
  const { CC } = cargar({ ventas: [v], errorCierre: { message: 'falló' } });
  const r = await CC._pagarVenta(12, 100, 'USD', 'Franco', 'USD cash');
  assert.strictEqual(v.estado, 'abierta');
  assert.ok(r && r.aviso.includes('venta #12') && r.aviso.includes('NO se pudo marcar como cerrada') && r.aviso.includes('no lo repitas'), JSON.stringify(r));
});
await caso2('si el cobro no alcanza para cubrir (con el canje), la venta no se cierra ni se toca la base', async () => {
  const v = venta(13, { total: 700, canje: 300, pagos: [] });
  const { CC, consultas } = cargar({ ventas: [v] });
  await CC._pagarVenta(13, 100, 'USD', 'Franco', 'USD cash');
  assert.strictEqual(v.estado, 'abierta');
  assert.ok(!consultas.some((c) => c[0] === 'ventas'));
});
n++;
{   // El PDF de detalle de Ventas también resta el canje (mismo bug de plata)
  const rutaVentas = RAIZ + ['src', 'modules', 'ventas'].join('/') + '.js';
  const src = fs.readFileSync(rutaVentas, 'utf8').replace(/export default [A-Za-z]+;?\s*$/m, '');
  const htmls = [];
  const ctx = { console, Math, Number, Array, Object, String, Date, Intl, JSON, Set, Map, window: {}, document: {}, localStorage: { getItem: () => null, setItem() {} },
    State: { ventas: [venta(20, { total: 700, canje: 350, pagos: [pago(100)], canjeModelo: '<img src=x onerror=alert(1)>' })], stock: [], refBlue: 1500, esc: (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), fmtUSD: (x) => 'USD ' + Number(x).toFixed(2), fmtARS: (x) => String(x) },
    toast() {}, Stock: {}, DB: {} };
  vm.createContext(ctx);
  vm.runInContext(`${src}\nthis.__V = Ventas;`, ctx);
  ctx.__V._abrirVentanaPDF = (h) => htmls.push(h);
  ctx.__V.generarDetallePDF(20);
  const h = htmls[0] || '';
  assert.ok(/Total Pagado: <b>\$450\.00 USD/.test(h) && /Saldo: <b>\$-250\.00 USD/.test(h) && h.includes('Total Venta: <b>$700.00 USD') && h.includes('Canje: &lt;img src=x') && !h.includes('<img src=x') && h.includes('<td>USD 350.00</td>'), h.slice(-700));
  console.log(`ok ${n} - el PDF de detalle de Ventas descuenta el canje (pagado 450; el saldo pendiente de 250 sale como −250, la convención de ese PDF) y lo lista entre los pagos`);
}
await caso2('un update que NO toca ninguna fila (sin error, por ejemplo por permisos) tampoco cuenta como cerrado: la venta sigue abierta y se avisa', async () => {
  const v = venta(14, { total: 700, canje: 600, pagos: [] });
  const { CC } = cargar({ ventas: [v], filasCierre: 0 });
  const r = await CC._pagarVenta(14, 100, 'USD', 'Franco', 'USD cash');
  assert.strictEqual(v.estado, 'abierta');
  assert.ok(r && r.aviso.includes('venta #14'));
});
await caso2('cobrar la deuda manual de una venta cubierta cierra la venta; si la base falla, avisa sin pedir repetir el cobro', async () => {
  for (const [errorCierre, cierra] of [[null, true], [{ message: 'x' }, false]]) {
    const v = venta(15, { total: 700, canje: 600, pagos: [] });
    const { CC, ctx } = cargar({ ventas: [v], errorCierre, deudas: [{ id: 5, cliente: 'Cliente A', clienteTel: '3411111111', moneda: 'USD', monto: 100, montoPagado: 0, estado: 'activa', concepto: '15', descripcion: 'venta' }] });
    const r = await CC._pagarDeudaManual(5, 100, 'USD', 'Franco', 'USD cash', '', 1);
    assert.strictEqual(v.estado === 'cerrada', cierra);
    assert.strictEqual(!!(r && r.aviso), !cierra);
  }
});
await caso2('borrar el pago que cubría una venta cerrada: si la base no reabre, la venta queda marcada cerrada en pantalla y se avisa con una alerta (no un toast que se pisa)', async () => {
  const v = venta(16, { total: 700, canje: 0, pagos: [pago(700)] }); v.estado = 'cerrada';
  const { CC, ctx, alertas, toasts } = cargar({ ventas: [v], errorCierre: { message: 'x' }, deudas: [{ id: 6, cliente: 'Cliente A', clienteTel: '3411111111', moneda: 'USD', monto: 700, montoPagado: 700, estado: 'pagada', concepto: '16', descripcion: 'venta' }] });
  ctx.State.showToast = () => {}; ctx.State.deudaPagos = [{ id: 77, deudaId: 6 }]; CC._rerender = () => {};
  await CC.borrarPagoDeuda(77, 6, 700);
  assert.strictEqual(v.estado, 'cerrada');
  assert.ok(alertas.some((a) => a.includes('venta #16') && a.includes('CERRADA')), alertas.join('|'));
});
await caso2('borrar el pago y reabrir la venta cuando la base confirma: queda abierta y sin alertas', async () => {
  const v = venta(17, { total: 700, canje: 0, pagos: [pago(700)] }); v.estado = 'cerrada';
  const { CC, ctx, alertas } = cargar({ ventas: [v], deudas: [{ id: 7, cliente: 'Cliente A', clienteTel: '3411111111', moneda: 'USD', monto: 700, montoPagado: 700, estado: 'pagada', concepto: '17', descripcion: 'venta' }] });
  ctx.State.showToast = () => {}; ctx.State.deudaPagos = [{ id: 77, deudaId: 7 }]; CC._rerender = () => {};
  await CC.borrarPagoDeuda(77, 7, 700);
  assert.strictEqual(v.estado, 'abierta');
  assert.strictEqual(alertas.length, 0);
});
await caso2('cobro por el Colegio de Ingenieros: la venta guarda el bruto como pago y el neto / la comisión; la venta se cierra por el bruto', async () => {
  const v = venta(21, { total: 350, pagos: [] });
  const { CC, ctx, ins } = cargar({ ventas: [v] });
  ctx.DB._camposColegio = (p) => ({ es_colegio: true, comision_pct: p.comisionPct, comision_usd: p.comisionUsd, neto_caja: p.netoCaja });
  ctx.State.COLEGIO_CAJAS = { ars: { persona: 'Franco', bolsillo: 'ARS transferencia' }, usd: { persona: 'Caja de ingenieros', bolsillo: 'USD transferencia' } };
  await CC._pagarVenta(21, 350, 'USD', 'Caja de ingenieros', 'USD transferencia', { comisionPct: 4, comisionUsd: 14, netoCaja: 336 });
  const fila = ins.find((x) => x[0] === 'venta_pagos')[1];
  assert.strictEqual(fila.monto, 350);
  assert.strictEqual(fila.es_colegio, true); assert.strictEqual(fila.neto_caja, 336); assert.strictEqual(fila.comision_usd, 14);
  assert.strictEqual(v.estado, 'cerrada');
  assert.strictEqual(v.pagos[0].esColegio, true); assert.strictEqual(v.pagos[0].netoCaja, 336);
  assert.strictEqual(CC._colegioSel('__colegio_ars').bolsillo, 'ARS transferencia');
  assert.strictEqual(CC._colegioSel('USD cash'), null);
});
console.log(`\n${n} casos ok`);

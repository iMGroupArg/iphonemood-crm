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
function cargar({ ventas = [], deudas = [] } = {}) {
  const abiertos = [], escritos = [];
  const ctx = { console, Math, Number, Array, Object, String, Date, Intl, window: { innerWidth: 1200, open: (url) => { abiertos.push(url); return { document: { write: (h) => escritos.push(h), close() {} } }; } }, document: {}, State: { ventas, deudas, deudaPagos: [], refBlue: 1500, parseFecha: (f) => new Date(f), esc: (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) } };
  vm.createContext(ctx);
  vm.runInContext(`${codigo}\nthis.__CC = CuentaCorriente;`, ctx);
  return { CC: ctx.__CC, ctx, abiertos, escritos };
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
console.log(`\n${n} casos ok`);

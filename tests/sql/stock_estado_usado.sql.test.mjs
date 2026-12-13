// Banco de pruebas de db/pendientes/stock_estado_usado_estricto.sql (script 48: estado del usado estricto, decisión 2.4 de
// Angel del 13/12) contra un Postgres REAL (pglite), sobre los scripts 44–47 y 49, con los privilegios de Supabase.
//
//   cd tests/sql && node stock_estado_usado.sql.test.mjs
//
// Aceptación: un iPhone entra con estado estético de la lista; si es usado, con estado funcional y batería entera de 1 a 100.
// Vale para cualquier ruta (el CRM web como authenticated, una función SECURITY DEFINER, la base directa). Los usados
// anteriores incompletos no se tocan y siguen pudiendo venderse, reservarse o cambiar de precio o cantidad; solo al tocar
// su estado se exigen los tres. Los otros rubros no cambian. Idempotente; la vuelta atrás deja todo como antes.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs';
import { SQL, ESQUEMA_MINIMO, SECRETO_MM, hashMm, cargarActores, comoWeb } from './lib/base_mm.mjs';

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + String(det).slice(0, 700)}`); };
const falla = async (fn) => { try { await fn(); return null; } catch (e) { return String(e.message || e).slice(0, 300); } };
const RAIZ = new URL('../../', import.meta.url);
const leer = (r) => fs.readFileSync(new URL(r, RAIZ), 'utf8');

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(ESQUEMA_MINIMO);
await db.exec('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
await db.exec(SQL('catalogo_modelos_publico.sql'));
await db.exec(SQL('mm_base.sql'));
await db.query(`INSERT INTO public.mm_config (clave, valor) VALUES ('rpc_secret_sha256', $1)`, [hashMm(SECRETO_MM)]);
await cargarActores((s, p) => db.query(s, p));
await db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1500'), ('pagos_config', '{"contado_factor":1,"lista_factor":1.45,"otros":{"cuotas":[]},"promo":{"cuotas":[]}}')`);
await db.exec(SQL('mm_canje.sql'));
await db.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('franco@prueba.invalid', true), ('empleado@prueba.invalid', true)`);
await db.exec(SQL('mm_comercial.sql'));
await comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`UPDATE public.configuracion SET valor = '1500' WHERE clave = 'ref_blue'`));
await db.exec(SQL('mm_autorizaciones.sql'));
await db.exec(SQL('mm_presupuestos.sql'));

// Un usado de ANTES de la regla: sin estado funcional ni batería (como los históricos de producción).
const ins = (c) => `INSERT INTO public.stock (nombre, categoria, modelo, storage, estado_producto, estado_funcional, bateria_pct, precio_ars, cotizacion, costo_usd, cantidad, estado_inventario)
  VALUES ('x', $1, 'iPhone 13', '128GB', $2, $3, $4, 600000, 1200, 300, 1, 'disponible') RETURNING id`;
const { rows: [viejo] } = await db.query(ins(), ['iphone', 'Excelente', null, null]);
const { rows: [viejoSinEstado] } = await db.query(ins(), ['iphone', null, null, null]);

console.log('\n── 1 · El script ──');
const res = await db.exec(SQL('stock_estado_usado_estricto.sql'));
const verif = res.at(-2).rows, info = res.at(-1).rows[0];
check('1 La verificación 48.1–48.4 da todo ✅', verif.length === 4 && verif.every((r) => r.resultado === '✅'), JSON.stringify(verif));
check('1 Informa cuántos iPhone usados quedaron incompletos de antes (2) sin tocarlos', Number(info.iphone_usados_incompletos_anteriores) === 2, JSON.stringify(info));
const res2 = await db.exec(SQL('stock_estado_usado_estricto.sql'));
check('1 Correrlo dos veces no cambia nada (idempotente): sigue todo ✅ y hay un solo disparador',
  res2.at(-2).rows.every((r) => r.resultado === '✅') && Number((await db.query(`SELECT count(*) AS n FROM pg_trigger WHERE tgname = 'stock_estado_usado_estricto'`)).rows[0].n) === 1);
check('1 Las dos copias (pendientes y para-correr/48_) son idénticas',
  leer('db/pendientes/stock_estado_usado_estricto.sql') === leer('db/para-correr/48_stock_estado_usado_estricto.sql'));
const sinPrevio = new PGlite({ extensions: { pgcrypto } });
await sinPrevio.exec(ESQUEMA_MINIMO);
const ePrevio = await falla(() => sinPrevio.exec(SQL('stock_estado_usado_estricto.sql')));
await sinPrevio.exec('ROLLBACK');
check('1 Sin el 45 corrido, el script se niega y no deja nada a medias', /tiene que estar corrido el 45/.test(ePrevio || '')
  && (await sinPrevio.query(`SELECT to_regprocedure('public.stock__estado_usado_estricto()') AS f`)).rows[0].f === null, ePrevio);

console.log('\n── 2 · Altas desde el CRM web (authenticated, como un empleado) ──');
const web = (sql, p) => comoWeb(db, 'authenticated', 'empleado@prueba.invalid', () => db.query(sql, p));
check('2 iPhone nuevo (Nuevo / Sellado) sin funcional ni batería: entra', await falla(() => web(ins(), ['iphone', 'Nuevo / Sellado', null, null])) === null);
check('2 iPhone usado completo: entra', await falla(() => web(ins(), ['iphone', 'Muy bueno', 'Con fallas', 81])) === null);
for (const [nombre, args, espera] of [
  ['sin estado del producto', ['iphone', null, 'Funciona todo', 90], /estado del producto/],
  ['con un estado que no está en la lista ("Usado")', ['iphone', 'Usado', 'Funciona todo', 90], /estado del producto/],
  ['usado sin estado funcional', ['iphone', 'Excelente', null, 90], /estado funcional/],
  ['usado con un estado funcional inventado', ['iphone', 'Excelente', 'Anda', 90], /estado_funcional_fk|foreign key|violates/i],
  ['usado sin batería', ['iphone', 'Excelente', 'Funciona todo', null], /batería/],
  ['usado con batería 0', ['iphone', 'Excelente', 'Funciona todo', 0], /batería/],
  ['usado con batería 101', ['iphone', 'Excelente', 'Funciona todo', 101], /batería/],
]) {
  const e = await falla(() => web(ins(), args));
  check(`2 iPhone ${nombre}: no entra`, espera.test(e || ''), e);
}
check('2 Batería en los bordes (1 y 100): entra', await falla(() => web(ins(), ['iphone', 'Bueno', 'Funciona todo', 1])) === null && await falla(() => web(ins(), ['iphone', 'Bueno', 'Funciona todo', 100])) === null);
check('2 Otros rubros (Android usado sin funcional ni batería; accesorio sin estado): sin cambios', await falla(() => web(ins(), ['android', 'Excelente', null, null])) === null
  && await falla(() => web(ins(), ['accesorio', null, null, null])) === null);
check('2 Un iPhone a pedido (nuevo, sin IMEI, stock 0) entra', await falla(() => db.query(`ALTER TABLE public.stock DROP CONSTRAINT IF EXISTS stock_a_pedido_sin_imei`).then(() =>
  web(`INSERT INTO public.stock (nombre, categoria, modelo, estado_producto, precio_ars, cotizacion, costo_usd, cantidad, estado_inventario, a_pedido) VALUES ('x','iphone','iPhone 17','Nuevo / Sellado',1,1,1,0,'disponible',true)`))) === null);
const eDirecta = await falla(() => db.query(ins(), ['iphone', 'Excelente', null, 90]));
check('2 Tampoco entra por la base directa ni por una función SECURITY DEFINER (la regla es de la tabla)', /estado funcional/.test(eDirecta || ''), eDirecta);

console.log('\n── 3 · Los usados de antes ──');
const sigue = async (sql, nombre) => { const e = await falla(() => web(sql, [viejo.id])); check(`3 Un usado de antes incompleto: ${nombre}`, e === null, e); };
await sigue(`UPDATE public.stock SET precio_ars = 650000 WHERE id = $1`, 'un empleado le cambia el precio');
await sigue(`UPDATE public.stock SET cantidad = 0, estado_inventario = 'vendido' WHERE id = $1`, 'se vende (cantidad 0, vendido)');
await sigue(`UPDATE public.stock SET estado_inventario = 'reservado' WHERE id = $1`, 'se reserva');
await sigue(`UPDATE public.stock SET color = 'Azul' WHERE id = $1`, 'se le cambia el color');
// Lo que manda el formulario de edición: TODAS las columnas, con los mismos valores del estado.
await sigue(`UPDATE public.stock SET precio_ars = 640000, estado_producto = 'Excelente', estado_funcional = NULL, bateria_pct = NULL WHERE id = $1`, 'el formulario de edición lo guarda sin tocar el estado');
check('3 Un usado de antes sin estado del producto también puede cambiar de precio', await falla(() => web(`UPDATE public.stock SET precio_ars = 1 WHERE id = $1`, [viejoSinEstado.id])) === null);
const eSolo = await falla(() => web(`UPDATE public.stock SET bateria_pct = 88 WHERE id = $1`, [viejo.id]));
check('3 Si se le toca el estado, hay que completar los tres: solo la batería no alcanza', /estado funcional/.test(eSolo || ''), eSolo);
check('3 Completando estado, funcional y batería, queda', await falla(() => web(`UPDATE public.stock SET bateria_pct = 88, estado_funcional = 'Funciona todo' WHERE id = $1`, [viejo.id])) === null);
const eVaciar = await falla(() => web(`UPDATE public.stock SET estado_funcional = NULL WHERE id = $1`, [viejo.id]));
check('3 Uno ya completo no se puede vaciar', /estado funcional/.test(eVaciar || ''), eVaciar);
const eRubro = await falla(() => web(`UPDATE public.stock SET categoria = 'iphone' WHERE categoria = 'android' AND estado_funcional IS NULL`));
check('3 Pasar un usado incompleto de otro rubro a iPhone: se exige el estado', /estado funcional/.test(eRubro || ''), eRubro);
const { rows: [hist] } = await db.query(`SELECT count(*) AS n FROM public.stock_precios_historial WHERE stock_id = $1`, [viejo.id]);
check('3 El historial de precios (49) sigue anotando los cambios de precio del usado de antes', Number(hist.n) >= 2, hist.n);

console.log('\n── 4 · Vuelta atrás ──');
await db.exec(`DROP TRIGGER IF EXISTS stock_estado_usado_estricto ON public.stock; DROP FUNCTION IF EXISTS public.stock__estado_usado_estricto();`);
check('4 La vuelta atrás del encabezado quita la regla sin perder datos', await falla(() => db.query(ins(), ['iphone', 'Excelente', null, null])) === null
  && Number((await db.query(`SELECT count(*) AS n FROM public.stock WHERE id = $1 AND estado_funcional = 'Funciona todo'`, [viejo.id])).rows[0].n) === 1);
const res3 = await db.exec(SQL('stock_estado_usado_estricto.sql'));
check('4 Y se puede volver a correr después (todo ✅)', res3.at(-2).rows.every((r) => r.resultado === '✅'));

console.log(`\n${ok} bien, ${fail} mal`);
process.exit(fail ? 1 : 0);

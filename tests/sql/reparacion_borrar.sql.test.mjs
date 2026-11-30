// Script 41 (db/pendientes/reparacion_borrar.sql): «Borrar orden» de una reparación, atómico, contra Postgres real (pglite).
//   cd tests/sql && node reparacion_borrar.sql.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SQL = fs.readFileSync(path.join(AQUI, '../../db/pendientes/reparacion_borrar.sql'), 'utf8');
const COPIA = fs.readFileSync(path.join(AQUI, '../../db/para-correr/41_reparacion_borrar.sql'), 'utf8');
let ok = 0, fail = 0;
const check = (n, c, d = '') => { c ? ok++ : fail++; console.log(`${c ? '  ok  ' : ' FALLA'} │ ${n}${c ? '' : '  → ' + d}`); };
const falla = async (fn) => { try { await fn(); return null; } catch (e) { return String(e.message || e); } };

const db = new PGlite();
await db.exec(`
  CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
  CREATE SCHEMA IF NOT EXISTS auth;
  CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  CREATE TABLE public.usuarios_autorizados (email TEXT PRIMARY KEY, activo BOOLEAN DEFAULT true);
  CREATE OR REPLACE FUNCTION public.is_authorized_user() RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM public.usuarios_autorizados WHERE email = (auth.jwt() ->> 'email') AND activo = true) $$;
  CREATE TABLE public.reparaciones (id TEXT PRIMARY KEY, cliente TEXT);
  CREATE TABLE public.reparacion_pagos (id BIGSERIAL PRIMARY KEY, reparacion_id TEXT REFERENCES public.reparaciones(id), bolsillo TEXT, monto NUMERIC);
  CREATE TABLE public.reparacion_repuestos (id BIGSERIAL PRIMARY KEY, reparacion_id TEXT REFERENCES public.reparaciones(id), nombre TEXT, de_stock BOOLEAN DEFAULT false);
  CREATE TABLE public.seguimiento_comentarios (id BIGSERIAL PRIMARY KEY, reparacion_id TEXT REFERENCES public.reparaciones(id), texto TEXT);
  CREATE TABLE public.caja_ledger (id BIGSERIAL PRIMARY KEY, persona TEXT, bolsillo TEXT, delta NUMERIC, tipo TEXT, referencia TEXT);
  INSERT INTO public.usuarios_autorizados VALUES ('franco@x.com', true), ('baja@x.com', false);
  INSERT INTO public.reparaciones VALUES ('R1','Ana'),('R2','Beto'),('R3','Cora'),('R4','Dani'),('R5','Eli');
  INSERT INTO public.reparacion_pagos (reparacion_id, bolsillo, monto) VALUES ('R2','ARS cash',1000);
  INSERT INTO public.reparacion_repuestos (reparacion_id, nombre, de_stock) VALUES ('R3','pantalla',true),('R4','tornillos',false),('R5','pantalla',true);
  INSERT INTO public.seguimiento_comentarios (reparacion_id, texto) VALUES ('R4','hola'),('R1','sin movimientos');
`);
check('El archivo de pendientes y la copia de para-correr son idénticos', SQL === COPIA);
check('Corre limpio', (await falla(() => db.exec(SQL))) === null);
check('Corre de nuevo sin romper (idempotente)', (await falla(() => db.exec(SQL))) === null);
const como = (email) => db.exec(`SELECT set_config('request.jwt.claims', '${JSON.stringify(email ? { email } : {})}', false)`);
const n = async (t, id) => (await db.query(`SELECT count(*)::int AS c FROM public.${t} WHERE ${t === 'reparaciones' ? 'id' : 'reparacion_id'} = $1`, [id])).rows[0].c;
const borrar = (id) => db.query(`SELECT public.reparacion_borrar($1) AS r`, [id]);

await como(null);
check('Sin sesión: «no autorizado» y no se borra nada', /no autorizado/.test(await falla(() => borrar('R1')) || '') && (await n('reparaciones', 'R1')) === 1);
await como('baja@x.com');
check('Usuario dado de baja: «no autorizado»', /no autorizado/.test(await falla(() => borrar('R1')) || ''));
await como('franco@x.com');
let r = await borrar('R1');
check('Una orden sin movimientos se borra (con sus mensajes)', r.rows[0].r.ok === true && (await n('reparaciones', 'R1')) === 0 && (await n('seguimiento_comentarios', 'R1')) === 0);
check('Con un PAGO: no borra nada y dice TIENE_MOVIMIENTOS', /TIENE_MOVIMIENTOS/.test(await falla(() => borrar('R2')) || '') && (await n('reparaciones', 'R2')) === 1 && (await n('reparacion_pagos', 'R2')) === 1);
check('Con un repuesto DE STOCK: no borra nada', /TIENE_MOVIMIENTOS/.test(await falla(() => borrar('R3')) || '') && (await n('reparaciones', 'R3')) === 1 && (await n('reparacion_repuestos', 'R3')) === 1);
r = await borrar('R4');
check('Con un repuesto anotado SIN stock y mensajes: se borra todo junto', r.rows[0].r.ok === true && (await n('reparaciones', 'R4')) === 0 && (await n('reparacion_repuestos', 'R4')) === 0 && (await n('seguimiento_comentarios', 'R4')) === 0);
check('Una orden que no existe: ORDEN_INEXISTENTE', /ORDEN_INEXISTENTE/.test(await falla(() => borrar('R99')) || ''));
check('Un id vacío o nulo: ORDEN_INEXISTENTE', /ORDEN_INEXISTENTE/.test(await falla(() => borrar('  ')) || '') && /ORDEN_INEXISTENTE/.test(await falla(() => db.query(`SELECT public.reparacion_borrar(NULL)`)) || ''));
// Todo o nada: algo desconocido que cuelga de la orden hace fallar el borrado y NO se pierde nada de lo demás
await db.exec(`CREATE TABLE public.otra_cosa (id SERIAL PRIMARY KEY, reparacion_id TEXT REFERENCES public.reparaciones(id));
  INSERT INTO public.reparaciones VALUES ('R6','Fer'); INSERT INTO public.reparacion_repuestos (reparacion_id, nombre) VALUES ('R6','cinta');
  INSERT INTO public.seguimiento_comentarios (reparacion_id, texto) VALUES ('R6','msg'); INSERT INTO public.otra_cosa (reparacion_id) VALUES ('R6');`);
check('Si no se puede borrar la orden (algo más cuelga de ella): falla ENTERO, no se pierden ni los mensajes ni los repuestos anotados',
  (await falla(() => borrar('R6'))) !== null && (await n('reparaciones', 'R6')) === 1 && (await n('seguimiento_comentarios', 'R6')) === 1 && (await n('reparacion_repuestos', 'R6')) === 1);
// Libro de cajas: plata de la orden que entró y NO volvió → no se borra; con el reverso sí; un reverso solo (orden vieja) no bloquea
await db.exec(`INSERT INTO public.reparaciones VALUES ('R7','Gus'),('R8','Hugo'),('R9','Ines');
  INSERT INTO public.caja_ledger (persona, bolsillo, delta, tipo, referencia) VALUES ('Franco','ARS cash',5000,'reparacion','R7');
  INSERT INTO public.caja_ledger (persona, bolsillo, delta, tipo, referencia) VALUES ('Franco','ARS cash',5000,'reparacion','R8'), ('Franco','ARS cash',-5000,'reparacion_cancelada','R8');
  INSERT INTO public.caja_ledger (persona, bolsillo, delta, tipo, referencia) VALUES ('Franco','ARS cash',-3000,'reparacion_cancelada','R9');`);
check('Plata de la orden que entró a la caja y NO volvió (cobro a medio hacer de otra pestaña): CAJA_CON_COBRO y no se borra',
  /CAJA_CON_COBRO/.test(await falla(() => borrar('R7')) || '') && (await n('reparaciones', 'R7')) === 1);
check('Con el reverso en el libro (entró y volvió) se borra', (await borrar('R8')).rows[0].r.ok === true && (await n('reparaciones', 'R8')) === 0);
check('Una orden vieja con solo un reverso (sin el cobro original, de antes del libro) NO queda bloqueada', (await borrar('R9')).rows[0].r.ok === true);
const { rows: [p] } = await db.query(`SELECT has_function_privilege('anon','public.reparacion_borrar(text)','EXECUTE') AS a, has_function_privilege('authenticated','public.reparacion_borrar(text)','EXECUTE') AS u, has_function_privilege('public','public.reparacion_borrar(text)','EXECUTE') AS pu`);
check('Permisos: visitantes sin sesión NO, usuarios con sesión SÍ', p.a === false && p.u === true && p.pu === false, JSON.stringify(p));
console.log(`\n${ok} pasan, ${fail} fallan`);
process.exit(fail ? 1 : 0);

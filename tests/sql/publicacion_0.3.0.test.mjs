// Banco de pruebas de la publicación de Mood Manager 0.3.0 en la base real: db/publicacion-0.3.0/00_revision_previa.sql
// (solo lectura) y 99_vuelta_atras.sql, contra un Postgres REAL (pglite) con el CRM de antes (políticas del 2026-07-01,
// privilegios de Supabase, regla "a pedido" del CRM) y los scripts 44 a 51 en el orden de la publicación.
//
//   cd tests/sql && node publicacion_0.3.0.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { SQL, ESQUEMA_MINIMO, SECRETO_MM, hashMm, cargarActores, comoWeb } from './lib/base_mm.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PUB = (f) => fs.readFileSync(path.join(AQUI, '../../db/publicacion-0.3.0', f), 'utf8');
const PARA_CORRER = (f) => fs.readFileSync(path.join(AQUI, '../../db/para-correr', f), 'utf8');

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + String(det).slice(0, 900)}`); };
const falla = async (fn) => { try { await fn(); return null; } catch (e) { return String(e.message || e).slice(0, 300); } };

// El CRM de antes: usuarios_autorizados con las políticas de db/migrations/20260701_rls_politicas.sql tal cual.
const USUARIOS_CRM = `
  DROP TABLE public.usuarios_autorizados CASCADE;
  CREATE TABLE public.usuarios_autorizados (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), email TEXT NOT NULL UNIQUE,
    nombre TEXT, activo BOOLEAN NOT NULL DEFAULT true, creado_en TIMESTAMPTZ NOT NULL DEFAULT now());
  CREATE OR REPLACE FUNCTION public.is_authorized_user() RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM public.usuarios_autorizados WHERE email = (auth.jwt() ->> 'email') AND activo = true) $$;
  CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('role', true) $$;
  ALTER TABLE public.usuarios_autorizados ENABLE ROW LEVEL SECURITY;
  CREATE POLICY "usuarios_autorizados_select_own" ON public.usuarios_autorizados FOR SELECT
    USING (auth.role() = 'authenticated' AND email = (auth.jwt() ->> 'email'));
  CREATE POLICY "usuarios_autorizados_select_all" ON public.usuarios_autorizados FOR SELECT USING (public.is_authorized_user());
  CREATE POLICY "usuarios_autorizados_insert" ON public.usuarios_autorizados FOR INSERT WITH CHECK (public.is_authorized_user());
  CREATE POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados FOR UPDATE USING (public.is_authorized_user());
  CREATE POLICY "usuarios_autorizados_delete" ON public.usuarios_autorizados FOR DELETE USING (public.is_authorized_user());
  GRANT ALL ON public.usuarios_autorizados TO anon, authenticated;
  INSERT INTO public.usuarios_autorizados (email, nombre) VALUES
    ('angel@prueba.invalid', 'Angel'), ('franco@prueba.invalid', 'Franco'), ('empleado@prueba.invalid', 'Empleado');
  -- Configuración y datos de antes (inventados): dólar, pagos, stock y una venta vieja.
  INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1500'),
    ('pagos_config', '{"contado_factor":1,"lista_factor":1.45,"otros":{"cuotas":[{"n":6,"coef":1,"mostrar":true}]}}');
  INSERT INTO public.stock (nombre, categoria, modelo, storage, estado_producto, bateria_pct, precio_ars, cotizacion, cantidad, imeis)
    VALUES ('iPhone 15 128GB (PRUEBA)', 'iphone', 'iPhone 15', '128GB', 'Excelente', 90, 1200000, 1500, 1, '{351111111111111}'),
           ('Funda (PRUEBA)', 'accesorios', NULL, NULL, 'Nuevo / Sellado', NULL, 20000, 1500, 7, '{}');
  INSERT INTO public.ventas (cliente, estado, tipo_venta, fecha_venta) VALUES ('Cliente inventado', 'completada', 'local', current_date - 40);
  INSERT INTO public.venta_items (venta_id, stock_id, nombre, costo_usd, precio_usd)
    SELECT v.id, s.id, s.nombre, 500, 800 FROM public.ventas v, public.stock s WHERE s.categoria = 'iphone';
`;

async function baseDeAntes() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(ESQUEMA_MINIMO);
  await db.exec('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
  await db.exec(USUARIOS_CRM);
  await db.exec(SQL('catalogo_modelos_publico.sql'));
  await db.exec(SQL('stock_a_pedido.sql'));
  return db;
}
// Los scripts en el orden de la publicación (la copia de db/para-correr, la que se pega en el SQL Editor).
async function publicar(db, { con48 = true } = {}) {
  const v = {};
  const correr = async (f) => { v[f] = (await db.exec(PARA_CORRER(f))).at(-1).rows; };
  await correr('44_mm_base.sql');
  await db.query(`INSERT INTO public.mm_config (clave, valor) VALUES ('rpc_secret_sha256', $1) ON CONFLICT DO NOTHING`, [hashMm(SECRETO_MM)]);
  await cargarActores((s, p) => db.query(s, p));
  await correr('45_mm_canje.sql');
  await correr('46_mm_comercial.sql');
  await correr('47_mm_autorizaciones.sql');
  await correr('49_mm_presupuestos.sql');
  await correr('50_crm_usuarios_admin.sql');
  await correr('51_stock_iphone_a_pedido.sql');
  if (con48) await correr('48_stock_estado_usado_estricto.sql');
  return v;
}
const revision = async (db) => Object.fromEntries((await db.exec(PUB('00_revision_previa.sql'))).at(-1).rows.map((r) => [r.orden, r]));
// La "forma" de las tablas que ya existían: disparadores, políticas, regla a pedido, RLS y las filas de antes.
async function forma(db) {
  const q = async (s) => (await db.query(s)).rows;
  return {
    disparadores: await q(`SELECT c.relname || '.' || g.tgname AS d, pg_get_triggerdef(g.oid) AS def FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
                           WHERE NOT g.tgisinternal AND c.relname IN ('stock','venta_items','ventas','configuracion','usuarios_autorizados') ORDER BY 1`),
    politicas: await q(`SELECT policyname, cmd, roles::text, qual, with_check FROM pg_policies WHERE tablename = 'usuarios_autorizados' ORDER BY 1`),
    regla: await q(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'stock_a_pedido_sin_imei'`),
    rls: await q(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'public.usuarios_autorizados'::regclass`),
    stock: await q(`SELECT id, nombre, categoria, modelo, storage, estado_producto, bateria_pct, precio_ars, cotizacion, cantidad, imeis, a_pedido FROM public.stock ORDER BY id`),
    ventas: await q(`SELECT * FROM public.ventas ORDER BY id`),
    items: await q(`SELECT id, venta_id, stock_id, imei, nombre, costo_usd, precio_usd, es_regalo FROM public.venta_items ORDER BY id`),
    usuarios: await q(`SELECT id, email, nombre, activo FROM public.usuarios_autorizados ORDER BY email`),
    config: await q(`SELECT * FROM public.configuracion ORDER BY clave`),
  };
}
const J = (x) => JSON.stringify(x);
// Controles de DATOS que se completan después de correr (no son errores): el secreto (44.5), la carga inicial de personas
// (44.6) y la fecha del dólar, que un admin pone actualizándolo una vez desde el CRM web (46.6).
const DE_DATOS = new Set(['44.5', '44.6', '46.6']);
const sin51 = (ds) => ds.filter((d) => !/venta_items__sin_iphone_a_pedido|stock__vendido_no_pasa_a_pedido/.test(d.d));

// ── 1 · La revisión previa es solo lectura y no muestra datos ───────────────────────────────────────────────────
{
  const txt = PUB('00_revision_previa.sql');
  const codigo = txt.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");
  check('1 La revisión previa es UNA sola sentencia (un SELECT con WITH)', codigo.split(';').filter((s) => s.trim()).length === 1 && /^\s*WITH\b/i.test(codigo), codigo.slice(0, 200));
  check('1 No tiene ninguna palabra que escriba o cambie la base', !/\b(INSERT|UPDATE|DELETE|MERGE|ALTER|CREATE|DROP|GRANT|REVOKE|TRUNCATE|COPY|CALL|DO|EXECUTE|SET|LOCK|VACUUM|NOTIFY|PERFORM)\b/i.test(codigo),
    (codigo.match(/\b(INSERT|UPDATE|DELETE|MERGE|ALTER|CREATE|DROP|GRANT|REVOKE|TRUNCATE|COPY|CALL|DO|EXECUTE|SET|LOCK|VACUUM|NOTIFY|PERFORM)\b/i) || [])[0]);
  check('1 No lee columnas con datos de personas (correo solo para contar repetidos; nada de clientes, nombres ni montos)',
    !/\b(cliente|nombre|telefono|precio_ars|precio_usd|costo_usd|valor)\b/i.test(codigo.replace(/s\.estado_producto|s\.categoria|s\.imeis|s\.cantidad|s\.a_pedido/g, '')));
  const db = await baseDeAntes();
  const e = await falla(async () => { await db.exec('BEGIN TRANSACTION READ ONLY'); await db.exec(txt); await db.exec('COMMIT'); });
  check('1 Corre entera dentro de una transacción de SOLO LECTURA', e === null, e);
  const r = await revision(db);
  const malos = Object.values(r).filter((x) => x.estado !== '✅' && x.estado !== 'ℹ️');
  check('1 En la base de antes: todo ✅ (nada de 0.3.0, requisitos completos, políticas como el repositorio)', malos.length === 0, J(malos));
  check('1 A1–A4 dicen "ninguna"', ['A1', 'A2', 'A3', 'A4'].every((k) => r[k].detalle === 'ninguna'), J(['A1', 'A2', 'A3', 'A4'].map((k) => r[k])));
  check('1 C4 muestra los permisos de hoy por rol (anon, authenticated y service_role)', /anon: .*\| authenticated: .*\| service_role: /.test(r.C4.detalle), r.C4.detalle);
  check('1 C5 muestra la regla "a pedido" de hoy', /a_pedido/.test(r.C5.detalle), r.C5.detalle);
  check('1 D1 cuenta las filas (sin mostrarlas)', /^stock 2 · ventas 1 · venta_items 1 · usuarios 3 · configuracion 2$/.test(r.D1.detalle), r.D1.detalle);

  // Una base que ya tiene algo de 0.3.0, o a la que le falta un requisito, o con políticas distintas: no da todo ✅.
  const db2 = await baseDeAntes();
  await db2.exec(PARA_CORRER('44_mm_base.sql'));
  const r2 = await revision(db2);
  check('1 Con el 44 ya corrido, A1 y A3 lo detectan (❌ con los nombres)', r2.A1.estado === '❌' && /mm_config/.test(r2.A1.detalle) && r2.A3.estado === '❌', J([r2.A1, r2.A3]));
  const db3 = await baseDeAntes();
  await db3.exec(`DELETE FROM public.configuracion WHERE clave = 'pagos_config';
                  DROP POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados;
                  CREATE POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados FOR UPDATE USING (true);
                  CREATE OR REPLACE FUNCTION public.x_tg() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
                  CREATE TRIGGER venta_items_algo AFTER UPDATE ON public.venta_items FOR EACH ROW EXECUTE FUNCTION public.x_tg();
                  INSERT INTO public.usuarios_autorizados (email) VALUES ('Angel@prueba.invalid ');`);
  const r3 = await revision(db3);
  check('1 Falta pagos_config → B5 ❌', r3.B5.estado === '❌', J(r3.B5));
  check('1 Una política distinta de la del repositorio → C1 ⚠️ (se frena hasta revisarla)', r3.C1.estado === '⚠️' && /usa\(true\)/.test(r3.C1.detalle), J(r3.C1));
  check('1 Un disparador de UPDATE en venta_items (el 47 actualiza las ventas viejas) → C6 ⚠️ con su definición', r3['C6 venta_items'].estado === '⚠️' && /venta_items_algo/.test(r3['C6 venta_items'].detalle), J(r3['C6 venta_items']));
  check('1 Correos repetidos escritos distinto → B7 ❌', r3.B7.estado === '❌' && r3.B7.detalle === '1', J(r3.B7));
}

// ── 2 · Publicar y volver atrás: el CRM queda como antes, sin perder datos ───────────────────────────────────────
{
  const db = await baseDeAntes();
  const antes = await forma(db);
  const empleadoDolarAntes = await falla(() => comoWeb(db, 'authenticated', 'empleado@prueba.invalid', () => db.query(`UPDATE public.configuracion SET valor = '1510' WHERE clave = 'ref_blue'`)));
  await db.query(`UPDATE public.configuracion SET valor = '1500' WHERE clave = 'ref_blue'`);
  check('2 Antes de publicar, un empleado del CRM cambia el dólar (así es hoy)', empleadoDolarAntes === null, empleadoDolarAntes);

  const v = await publicar(db);
  const conError = Object.entries(v).filter(([, rows]) => rows.some((r) => r.resultado && /❌/.test(r.resultado) && !DE_DATOS.has(r.id)));
  check('2 Los scripts 44 a 51 y el 48 corren en el orden de la publicación sin ❌', conError.length === 0, J(conError));
  const tras = await revision(db);
  check('2 Después de publicar, la revisión previa marca que 0.3.0 ya está (A1–A4 ❌)', ['A1', 'A2', 'A3', 'A4'].every((k) => tras[k].estado === '❌'), J(['A1', 'A2', 'A3', 'A4'].map((k) => tras[k])));
  const empleadoDolar = await falla(() => comoWeb(db, 'authenticated', 'empleado@prueba.invalid', () => db.query(`UPDATE public.configuracion SET valor = '1510' WHERE clave = 'ref_blue'`)));
  check('2 Con 0.3.0, un empleado ya no cambia el dólar (decisión: solo admins)', empleadoDolar !== null, empleadoDolar);
  const publicada = await forma(db);
  check('2 Publicar no cambió ninguna fila existente (stock, ventas, renglones, usuarios, configuración)',
    J([publicada.stock, publicada.ventas, publicada.items, publicada.usuarios, publicada.config]) === J([antes.stock, antes.ventas, antes.items, antes.usuarios, antes.config]));

  const vuelta = (await db.exec(PUB('99_vuelta_atras.sql'))).at(-1).rows;
  check('2 La vuelta atrás termina con todos los controles ✅', vuelta.length === 3 && vuelta.every((r) => r.resultado === '✅'), J(vuelta));
  const despues = await forma(db);
  check('2 Disparadores de las tablas de antes: iguales a antes de publicar (quedan solo los dos del 51, a propósito)',
    J(sin51(despues.disparadores)) === J(antes.disparadores) && despues.disparadores.length === antes.disparadores.length + 2, J({ antes: antes.disparadores, despues: despues.disparadores }));
  check('2 Políticas de usuarios del CRM: exactamente las de antes', J(despues.politicas) === J(antes.politicas), J({ antes: antes.politicas, despues: despues.politicas }));
  check('2 RLS de usuarios del CRM: igual que antes', J(despues.rls) === J(antes.rls));
  check('2 Ninguna fila existente cambió ni se perdió', J([despues.stock, despues.ventas, despues.items, despues.usuarios, despues.config]) === J([antes.stock, antes.ventas, antes.items, antes.usuarios, antes.config]));
  const n = (await db.query(`SELECT (SELECT count(*) FROM public.comercial_usuarios)::int + (SELECT count(*) FROM public.canje_configuracion)::int AS n`)).rows[0].n;
  check('2 Lo cargado con 0.3.0 queda guardado (no se borra ninguna tabla)', n > 0, n);
  const e2 = await falla(() => comoWeb(db, 'authenticated', 'empleado@prueba.invalid', () => db.query(`UPDATE public.configuracion SET valor = '1520' WHERE clave = 'ref_blue'`)));
  const e3 = await falla(() => comoWeb(db, 'authenticated', 'empleado@prueba.invalid', () => db.query(`INSERT INTO public.usuarios_autorizados (email) VALUES ('nuevo@prueba.invalid')`)));
  check('2 Después de la vuelta atrás, el CRM se comporta como antes (un empleado cambia el dólar y da acceso)', e2 === null && e3 === null, J([e2, e3]));
  const e4 = await falla(() => db.query(`INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad) VALUES ('iPhone usado sin estado (PRUEBA)', 'iphone', 'Bueno', 1)`));
  check('2 Y deja cargar un usado sin estado funcional, como antes del 48', e4 === null, e4);
  const e5 = await falla(() => db.exec(PUB('99_vuelta_atras.sql')));
  check('2 La vuelta atrás se puede correr dos veces', e5 === null, e5);

  // Volver a publicar después de la vuelta atrás: los scripts son idempotentes y todo vuelve.
  await db.query(`DELETE FROM public.usuarios_autorizados WHERE email = 'nuevo@prueba.invalid'`);
  await db.query(`DELETE FROM public.stock WHERE nombre = 'iPhone usado sin estado (PRUEBA)'`);
  const v2 = await publicar(db);
  const conError2 = Object.entries(v2).filter(([, rows]) => rows.some((r) => r.resultado && /❌/.test(r.resultado) && !DE_DATOS.has(r.id)));
  const otraVez = await forma(db);
  check('2 Volver a publicar después de la vuelta atrás: sin ❌ y con los mismos disparadores y políticas que la primera vez',
    conError2.length === 0 && J(otraVez.disparadores) === J(publicada.disparadores) && J(otraVez.politicas) === J(publicada.politicas), J({ conError2, a: publicada.disparadores, b: otraVez.disparadores }));
}

// ── 4 · Carga inicial de las personas (10_carga_inicial.sql) ─────────────────────────────────────────────────────
{
  const llenar = (txt, m) => Object.entries(m).reduce((s, [a, b]) => s.split(a).join(b), txt);
  const BIEN = { "U-REEMPLAZAR_ANGEL": "U-a000000000000001", "U-REEMPLAZAR_FRANCO": "U-f000000000000002", "U-REEMPLAZAR_LAUTARO": "U-1000000000000003",
    "CORREO_CRM_DE_ANGEL": "Angel@Prueba.invalid ", "CORREO_CRM_DE_FRANCO": "franco@prueba.invalid" };
  const cuantos = async (db) => (await db.query("SELECT count(*)::int n FROM public.comercial_usuarios")).rows[0].n;
  const db = await baseDeAntes();
  await db.exec(PARA_CORRER("44_mm_base.sql"));
  const e0 = await falla(() => db.exec(PUB("10_carga_inicial.sql")));
  await db.exec("ROLLBACK");
  check("4 Sin completar (quedan los textos REEMPLAZAR), no carga nada y dice qué fila", /Fila 1: el ID de Mood Manager/.test(e0 || "") && (await cuantos(db)) === 0, e0);
  const e1 = await falla(() => db.exec(llenar(PUB("10_carga_inicial.sql"), { ...BIEN, "CORREO_CRM_DE_FRANCO": "nadie@prueba.invalid" })));
  await db.exec("ROLLBACK");
  check("4 Un correo sin cuenta del CRM web: no carga a nadie (tampoco las filas buenas)", /Fila 2: ese correo nunca entró/.test(e1 || "") && (await cuantos(db)) === 0, e1);
  const e2 = await falla(() => db.exec(llenar(PUB("10_carga_inicial.sql"), { ...BIEN, "U-1000000000000003": "U-f000000000000002" })));
  await db.exec("ROLLBACK");
  check("4 Dos filas con el mismo ID: no carga nada", /mismo ID/.test(e2 || "") && (await cuantos(db)) === 0, e2);
  const filas = (await db.exec(llenar(PUB("10_carga_inicial.sql"), BIEN))).at(-1).rows;
  check("4 Completo: Angel y Franco admins vinculados al CRM web, Lautaro vendedor sin cuenta web; el resultado no muestra correos",
    filas.length === 3 && filas.filter((f) => f.rol === "admin" && f.vinculado_al_crm_web).length === 2 && filas.some((f) => f.nombre === "Lautaro" && f.rol === "vendedor" && !f.vinculado_al_crm_web)
    && !JSON.stringify(filas).includes("@"), JSON.stringify(filas));
  const otra = (await db.exec(llenar(PUB("10_carga_inicial.sql"), BIEN))).at(-1).rows;
  check("4 Correrlo dos veces no duplica a nadie", otra.length === 3, JSON.stringify(otra));
  await db.query("INSERT INTO public.mm_config (clave, valor) VALUES ('rpc_secret_sha256', $1) ON CONFLICT DO NOTHING", [hashMm(SECRETO_MM)]);
  const e3 = await falla(async () => { for (const f of ["45_mm_canje.sql", "46_mm_comercial.sql", "47_mm_autorizaciones.sql", "49_mm_presupuestos.sql", "50_crm_usuarios_admin.sql"]) await db.exec(PARA_CORRER(f)); });
  const admins = (await db.query("SELECT email FROM public.usuarios_autorizados WHERE es_admin ORDER BY email")).rows.map((r) => r.email);
  check("4 Con esa carga, el 45 al 50 corren y el 50 deja como admins del CRM a Angel y Franco, nadie más", e3 === null && JSON.stringify(admins) === JSON.stringify(["angel@prueba.invalid", "franco@prueba.invalid"]), JSON.stringify([e3, admins]));
}

// ── 3 · Las dos copias de cada script (db/para-correr y db/pendientes) son iguales ─────────────────────────────
{
  const pares = [['44_mm_base.sql', 'mm_base.sql'], ['45_mm_canje.sql', 'mm_canje.sql'], ['46_mm_comercial.sql', 'mm_comercial.sql'],
    ['47_mm_autorizaciones.sql', 'mm_autorizaciones.sql'], ['48_stock_estado_usado_estricto.sql', 'stock_estado_usado_estricto.sql'],
    ['49_mm_presupuestos.sql', 'mm_presupuestos.sql'], ['50_crm_usuarios_admin.sql', 'crm_usuarios_admin.sql'], ['51_stock_iphone_a_pedido.sql', 'stock_iphone_a_pedido.sql']];
  const norm = (s) => s.replace(/\r\n/g, '\n');
  const distintas = pares.filter(([a, b]) => norm(PARA_CORRER(a)) !== norm(SQL(b)));
  check('3 Las dos copias de los scripts 44 a 51 son iguales (lo probado es lo que se pega)', distintas.length === 0, J(distintas));
}

console.log(`\n${ok} pasan, ${fail} fallan`);
process.exit(fail ? 1 : 0);

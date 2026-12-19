// Banco de pruebas de la publicación de Mood Manager 0.3.0 en la base real (db/publicacion-0.3.0): 00 revisión previa,
// 10 carga inicial, 11 secreto, 20 controles, 21 estado de la instalación y 99 vuelta atrás, contra un Postgres REAL (pglite)
// con el CRM de antes (políticas del 2026-07-01, privilegios de Supabase, regla "a pedido" del CRM) y los scripts 44 a 51
// en el orden de la publicación (el 48 recién después del CRM web nuevo).
//
// Lo que se prueba es lo que se pega en el SQL Editor. Lo que "no cambia" se comprueba en los campos de este esquema mínimo
// (no en todas las columnas de la base real).
//
//   cd tests/sql && node publicacion_0.3.0.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { SQL, ESQUEMA_MINIMO, ACTORES, subDe } from './lib/base_mm.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PUB = (f) => fs.readFileSync(path.join(AQUI, '../../db/publicacion-0.3.0', f), 'utf8');
const PARA_CORRER = (f) => fs.readFileSync(path.join(AQUI, '../../db/para-correr', f), 'utf8');

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + String(det).slice(0, 900)}`); };
const falla = async (fn) => { try { await fn(); return null; } catch (e) { return String(e.message || e).slice(0, 300); } };
const J = (x) => JSON.stringify(x);
// Controles de DATOS que los scripts dejan pendientes a propósito (los cierra el 20): secreto (44.5), personas (44.6) y la
// fecha del dólar, que un admin pone actualizándolo una vez desde el CRM web (46.6).
const DE_DATOS = new Set(['44.5', '44.6', '46.6']);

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
// La carga inicial (10) completada como la completaría Angel en el editor.
const llenar = (txt, m) => Object.entries(m).reduce((s, [a, b]) => s.split(a).join(b), txt);
const BIEN = { 'U-REEMPLAZAR_ANGEL': ACTORES.angel.mm, 'U-REEMPLAZAR_FRANCO': ACTORES.franco.mm, 'U-REEMPLAZAR_LAUTARO': ACTORES.lautaro.mm,
  CORREO_CRM_DE_ANGEL: 'Angel@Prueba.invalid ', CORREO_CRM_DE_FRANCO: 'franco@prueba.invalid' };
const CARGA = () => llenar(PUB('10_carga_inicial.sql'), BIEN);
const ultimo = async (db, sql) => (await db.exec(sql)).at(-1).rows;
const web = (db, email, sql, p = []) => comoWeb(db, email, () => db.query(sql, p));
async function comoWeb(db, email, fn) {
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ email, sub: subDe(email) })]);
  await db.query('SET ROLE authenticated');
  try { return await fn(); } finally { await db.query('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims', '{}', false)`); }
}
const ANGEL = 'angel@prueba.invalid', FRANCO = 'franco@prueba.invalid', EMPLEADO = 'empleado@prueba.invalid';
// Un intento que NO tiene que hacer nada: o lo rechaza la base (error) o lo filtra la seguridad por filas (0 filas).
// La consulta lleva RETURNING para contar las filas que de verdad tocó.
async function prohibido(db, email, sql) {
  try { const r = await web(db, email, sql); return r.rows.length === 0 ? 'filtrado' : `PASÓ (${r.rows.length} filas)`; }
  catch { return 'rechazado'; }
}
const noHizoNada = (x) => x === 'filtrado' || x === 'rechazado';

// Los scripts en el orden de la publicación (la copia de db/para-correr, la que se pega en el SQL Editor).
const ORDEN = ['44_mm_base.sql', '11', '10', '45_mm_canje.sql', '46_mm_comercial.sql', '47_mm_autorizaciones.sql', '49_mm_presupuestos.sql',
  '50_crm_usuarios_admin.sql', '51_stock_iphone_a_pedido.sql'];
async function etapa3(db, { hasta = '51_stock_iphone_a_pedido.sql', sin10 = false } = {}) {
  const v = {};
  for (const f of ORDEN) {
    if (f === '11') v.secreto = (await ultimo(db, PUB('11_secreto.sql')))[0].mm_rpc_secret;
    else if (f === '10') { if (!sin10) v.carga = await ultimo(db, CARGA()); }
    else v[f] = await ultimo(db, PARA_CORRER(f));
    if (f === hasta) break;
  }
  return v;
}
const conError = (v) => Object.entries(v).filter(([k, rows]) => k.endsWith('.sql') && rows.some((r) => r.resultado && /❌/.test(r.resultado) && !DE_DATOS.has(r.id)));
const revision = async (db) => Object.fromEntries((await ultimo(db, PUB('00_revision_previa.sql'))).map((r) => [r.orden, r]));
const conMomento = (instalacion, con48) => PUB('20_controles_pendientes.sql')
  .replace("WITH momento(instalacion, con_48) AS (VALUES ('primera', false))", `WITH momento(instalacion, con_48) AS (VALUES ('${instalacion}', ${con48}))`);
const controles = async (db, instalacion = 'primera', con48 = false) =>
  Object.fromEntries((await ultimo(db, conMomento(instalacion, con48))).map((r) => [r.id, r]));
const estado = async (db) => Object.fromEntries((await ultimo(db, PUB('21_estado_instalacion.sql'))).map((r) => [r.script, r]));
const estados = (e) => Object.fromEntries(Object.entries(e).map(([k, r]) => [k, r.estado]));
const ok20 = (c, ids = ['20.1', '20.2', '20.3', '20.4', '20.5', '20.6']) => ids.every((k) => /^✅/.test(c[k].resultado));
// La "forma" de las tablas que ya existían: disparadores, políticas y las filas de antes.
async function forma(db) {
  const q = async (s) => (await db.query(s)).rows;
  return {
    disparadores: await q(`SELECT c.relname || '.' || g.tgname AS d, pg_get_triggerdef(g.oid) AS def FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
                           WHERE NOT g.tgisinternal AND c.relname IN ('stock','venta_items','ventas','configuracion','usuarios_autorizados') ORDER BY 1`),
    politicas: await q(`SELECT policyname, cmd, roles::text, qual, with_check FROM pg_policies WHERE tablename = 'usuarios_autorizados' ORDER BY 1`),
    stock: await q(`SELECT id, nombre, categoria, modelo, storage, estado_producto, bateria_pct, precio_ars, cotizacion, cantidad, imeis, a_pedido FROM public.stock ORDER BY id`),
    ventas: await q(`SELECT * FROM public.ventas ORDER BY id`),
    items: await q(`SELECT id, venta_id, stock_id, imei, nombre, costo_usd, precio_usd, es_regalo FROM public.venta_items ORDER BY id`),
    usuarios: await q(`SELECT id, email, nombre, activo FROM public.usuarios_autorizados ORDER BY email`),
    config: await q(`SELECT * FROM public.configuracion ORDER BY clave`),
  };
}
const datos = (f) => J([f.stock, f.ventas, f.items, f.usuarios, f.config]);
const DE_50_51 = /usuarios_autorizados__resguardo|usuarios_autorizados__historial|venta_items__sin_iphone_a_pedido|stock__vendido_no_pasa_a_pedido/;
// Intentos de un empleado contra los administradores (cada uno con RETURNING, uno por uno).
async function ataquesDeEmpleado(db) {
  return {
    yoAdmin: await prohibido(db, EMPLEADO, `UPDATE public.usuarios_autorizados SET es_admin = true WHERE email = '${EMPLEADO}' RETURNING id`),
    nuevoAdmin: await prohibido(db, EMPLEADO, `INSERT INTO public.usuarios_autorizados (email, es_admin) VALUES ('colado@prueba.invalid', true) RETURNING id`),
    altaComun: await prohibido(db, EMPLEADO, `INSERT INTO public.usuarios_autorizados (email) VALUES ('otro@prueba.invalid') RETURNING id`),
    sacarAdmin: await prohibido(db, EMPLEADO, `UPDATE public.usuarios_autorizados SET activo = false WHERE email = '${ANGEL}' RETURNING id`),
    borrarAdmin: await prohibido(db, EMPLEADO, `DELETE FROM public.usuarios_autorizados WHERE email = '${ANGEL}' RETURNING id`),
    vaciar: (await falla(() => web(db, EMPLEADO, `TRUNCATE public.usuarios_autorizados`))) ? 'rechazado' : 'PASÓ',
  };
}
const ataquesFallan = (a) => Object.values(a).every(noHizoNada);
// Instalación completa con el dólar actualizado por un admin (como al final de la etapa 3).
async function publicada(db) {
  const v = await etapa3(db);
  await web(db, ANGEL, `INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1500') ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`);
  return v;
}

// ── 1 · Revisión previa (00) y estado de la instalación (21): solo lectura y sin nada que se pueda filtrar ───────────
for (const archivo of ['00_revision_previa.sql', '21_estado_instalacion.sql']) {
  const txt = PUB(archivo);
  const codigo = txt.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/'(?:[^']|'')*'/g, "''");
  check(`1 ${archivo}: UNA sola sentencia (un SELECT con WITH)`, codigo.split(';').filter((s) => s.trim()).length === 1 && /^\s*WITH\b/i.test(codigo), codigo.slice(0, 200));
  const ESCRIBE = /\b(INSERT|UPDATE|DELETE|MERGE|ALTER|CREATE|DROP|GRANT|REVOKE|TRUNCATE|COPY|CALL|DO|EXECUTE|SET|LOCK|VACUUM|NOTIFY|PERFORM)\b/i;
  check(`1 ${archivo}: ninguna palabra que escriba o cambie la base`, !ESCRIBE.test(codigo), (codigo.match(ESCRIBE) || [])[0]);
  check(`1 ${archivo}: no pide definiciones de disparadores, funciones ni vistas`, !/pg_get_(triggerdef|functiondef|viewdef)/i.test(codigo));
  const PERSONAS = /\b(cliente|nombre|telefono|precio_ars|precio_usd|costo_usd|valor)\b/i;
  const sinPermitidos = codigo.replace(/s\.estado_producto|s\.categoria|s\.imeis|s\.cantidad|s\.a_pedido|[tfr]\.nombre|nombre\)/g, '');
  check(`1 ${archivo}: no lee columnas con datos de personas (nada de clientes, nombres, correos mostrados ni montos)`, !PERSONAS.test(sinPermitidos), (sinPermitidos.match(PERSONAS) || [])[0]);
  const db = await baseDeAntes();
  const e = await falla(async () => { await db.exec('BEGIN TRANSACTION READ ONLY'); await db.exec(txt); await db.exec('COMMIT'); });
  check(`1 ${archivo}: corre entera dentro de una transacción de SOLO LECTURA`, e === null, e);
}
{
  const db = await baseDeAntes();
  const r = await revision(db);
  const malos = Object.values(r).filter((x) => x.estado !== '✅' && x.estado !== 'ℹ️');
  check('1 00 en la base de antes: todo ✅ (nada de 0.3.0, requisitos completos, reglas como el repositorio)', malos.length === 0, J(malos));
  check('1 00: A1–A5 dicen "ninguna"', ['A1', 'A2', 'A3', 'A4', 'A5'].every((k) => r[k].detalle === 'ninguna'), J(['A1', 'A2', 'A3', 'A4', 'A5'].map((k) => r[k])));
  check('1 00: C1 compara las 5 políticas y dice "igual" en cada una', (r.C1.detalle.match(/: igual/g) || []).length === 5, r.C1.detalle);
  check('1 00: C3 muestra los permisos de hoy por rol (anon, authenticated y service_role)', /anon: .*\| authenticated: .*\| service_role: /.test(r.C3.detalle), r.C3.detalle);
  check('1 00: D1 cuenta las filas (sin mostrarlas)', /^stock 2 · ventas 1 · venta_items 1 · usuarios 3 · configuracion 2$/.test(r.D1.detalle), r.D1.detalle);
  const e = await estado(db);
  check('1 21 en la base de antes: los 8 scripts "no instalado"', J(Object.values(estados(e))) === J(Array(8).fill('no instalado')), J(estados(e)));

  // Disparadores del repositorio: como el repositorio → ✅; con otra función → ⚠️ (los dos solo por nombre del repositorio).
  const d2 = await baseDeAntes();
  await d2.exec(`CREATE FUNCTION public.stock_imei_unico() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
                 CREATE FUNCTION public.otra_cosa() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
                 CREATE TRIGGER trg_stock_imei_unico BEFORE INSERT OR UPDATE OF imeis ON public.stock FOR EACH ROW EXECUTE FUNCTION public.stock_imei_unico();`);
  const r2 = await revision(d2);
  await d2.exec(`DROP TRIGGER trg_stock_imei_unico ON public.stock;
                 CREATE TRIGGER trg_stock_imei_unico BEFORE INSERT OR UPDATE OF imeis ON public.stock FOR EACH ROW EXECUTE FUNCTION public.otra_cosa();`);
  const r3 = await revision(d2);
  check('1 00 C6: el disparador del repositorio igual → ✅ "como el repositorio"; con otra función → ⚠️ "distinto del repositorio"',
    r2['C6 stock'].estado === '✅' && /trg_stock_imei_unico: como el repositorio/.test(r2['C6 stock'].detalle)
    && r3['C6 stock'].estado === '⚠️' && /trg_stock_imei_unico: distinto del repositorio/.test(r3['C6 stock'].detalle), J([r2['C6 stock'], r3['C6 stock']]));
}
// Nada que se pueda filtrar: nombres y definiciones inventados con "SECRETO" en políticas, disparadores, roles, publicaciones,
// funciones, restricciones y reglas. Ninguna salida de 00 ni de 21 los muestra (y aun así los marca).
{
  const db = await baseDeAntes();
  await db.exec(`CREATE OR REPLACE FUNCTION public.x_tg() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
    CREATE TRIGGER "vi_SECRETO_webhook" AFTER INSERT ON public.venta_items FOR EACH ROW EXECUTE FUNCTION public.x_tg('https://interno.invalid/hook', 'Bearer SECRETO-123');
    DROP POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados;
    CREATE POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados FOR UPDATE USING (auth.jwt() ->> 'k' = 'SECRETO-456');
    CREATE POLICY "pol_SECRETO" ON public.usuarios_autorizados FOR ALL USING (true);
    ALTER TABLE public.stock DROP CONSTRAINT stock_a_pedido_sin_imei;
    ALTER TABLE public.stock ADD CONSTRAINT stock_a_pedido_sin_imei CHECK (nombre <> 'SECRETO-789' OR NOT a_pedido);
    CREATE ROLE "rol_SECRETO" NOLOGIN; GRANT UPDATE ON public.usuarios_autorizados TO "rol_SECRETO"; GRANT "rol_SECRETO" TO authenticated;
    CREATE PUBLICATION "pub_SECRETO" FOR TABLE public.ventas;
    CREATE FUNCTION public."mm_SECRETO"() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;
    CREATE RULE "regla_SECRETO" AS ON UPDATE TO public.venta_items DO ALSO NOTIFY x;`);
  const salida = J(await ultimo(db, PUB('00_revision_previa.sql'))) + J(await ultimo(db, PUB('21_estado_instalacion.sql')));
  check('1 Ni el 00 ni el 21 muestran nombres ni definiciones que no son del repositorio (políticas, disparadores, roles, publicaciones, funciones, reglas)',
    !/SECRETO|interno\.invalid|Bearer/.test(salida), salida.match(/.{60}SECRETO.{20}/)?.[0]);
  const m = await revision(db);
  check('1 …y aun así los marca: C6 venta_items ⚠️ (1 no previsto), C1 ⚠️ (1 de más, update distinta), C5 ⚠️, C4 ⚠️, C7 ⚠️, A3 ❌',
    m['C6 venta_items'].estado === '⚠️' && /no previstos: 1/.test(m['C6 venta_items'].detalle)
    && m.C1.estado === '⚠️' && /usuarios_autorizados_update UPDATE \(todos los roles, permisiva\): distinta/.test(m.C1.detalle) && /1 política\(s\) de más/.test(m.C1.detalle)
    && m.C5.estado === '⚠️' && m.C4.estado === '⚠️' && m.C7.estado === '⚠️' && m.C7.detalle === '1' && m.A3.estado === '❌' && /1 más que empiezan con mm_/.test(m.A3.detalle),
    J([m['C6 venta_items'], m.C1, m.C5, m.C4, m.C7, m.A3]));
}
// Diferencias que tienen que frenar (cada una en una base nueva).
{
  const PK_OTRA = `ALTER TABLE public.stock DROP CONSTRAINT stock_pkey CASCADE; ALTER TABLE public.stock ADD PRIMARY KEY (nombre);`;
  const casos = [
    ['política igual pero solo para authenticated → C1 ⚠️', `DROP POLICY "usuarios_autorizados_insert" ON public.usuarios_autorizados;
       CREATE POLICY "usuarios_autorizados_insert" ON public.usuarios_autorizados FOR INSERT TO authenticated WITH CHECK (public.is_authorized_user());`,
      (x) => x.C1.estado === '⚠️' && /usuarios_autorizados_insert INSERT \(otros roles, permisiva\): distinta/.test(x.C1.detalle)],
    ['una política ALL de más → C1 ⚠️ (contada, sin nombre)', `CREATE POLICY "todo_abierto" ON public.usuarios_autorizados FOR ALL USING (true);`,
      (x) => x.C1.estado === '⚠️' && /1 política\(s\) de más/.test(x.C1.detalle) && !/todo_abierto/.test(x.C1.detalle)],
    ['una política restrictiva con el mismo nombre → C1 ⚠️', `DROP POLICY "usuarios_autorizados_delete" ON public.usuarios_autorizados;
       CREATE POLICY "usuarios_autorizados_delete" ON public.usuarios_autorizados AS RESTRICTIVE FOR DELETE USING (public.is_authorized_user());`,
      (x) => x.C1.estado === '⚠️' && /restrictiva\): distinta/.test(x.C1.detalle)],
    ["política con el reclamo 'EMAIL' en vez de 'email' → C1 ⚠️", `DROP POLICY "usuarios_autorizados_select_own" ON public.usuarios_autorizados;
       CREATE POLICY "usuarios_autorizados_select_own" ON public.usuarios_autorizados FOR SELECT USING (auth.role() = 'authenticated' AND email = (auth.jwt() ->> 'EMAIL'));`,
      (x) => x.C1.estado === '⚠️' && /usuarios_autorizados_select_own SELECT \(todos los roles, permisiva\): distinta/.test(x.C1.detalle)],
    ['sin la regla "a pedido" → C5 ⚠️ "no existe"', `ALTER TABLE public.stock DROP CONSTRAINT stock_a_pedido_sin_imei;`,
      (x) => x.C5.estado === '⚠️' && x.C5.detalle === 'no existe'],
    ['regla "a pedido" sin validar (NOT VALID) → C5 ⚠️', `ALTER TABLE public.stock DROP CONSTRAINT stock_a_pedido_sin_imei;
       ALTER TABLE public.stock ADD CONSTRAINT stock_a_pedido_sin_imei CHECK (NOT a_pedido OR (COALESCE(array_length(imeis, 1), 0) = 0
         AND lower(COALESCE(categoria, '')) NOT IN ('iphone', 'android', 'mac', 'ipad'))) NOT VALID;`, (x) => x.C5.estado === '⚠️'],
    ["regla \"a pedido\" con 'IPHONE' en mayúsculas → C5 ⚠️", `ALTER TABLE public.stock DROP CONSTRAINT stock_a_pedido_sin_imei;
       ALTER TABLE public.stock ADD CONSTRAINT stock_a_pedido_sin_imei CHECK (NOT a_pedido OR (COALESCE(array_length(imeis, 1), 0) = 0
         AND lower(COALESCE(categoria, '')) NOT IN ('IPHONE', 'android', 'mac', 'ipad')));`, (x) => x.C5.estado === '⚠️'],
    ['regla "a pedido" con otra agrupación ((NOT A OR B) AND C) → C5 ⚠️', `ALTER TABLE public.stock DROP CONSTRAINT stock_a_pedido_sin_imei;
       ALTER TABLE public.stock ADD CONSTRAINT stock_a_pedido_sin_imei CHECK ((NOT a_pedido OR COALESCE(array_length(imeis, 1), 0) = 0)
         AND (NOT a_pedido OR lower(COALESCE(categoria, '')) NOT IN ('iphone', 'android', 'mac', 'ipad')));`, (x) => x.C5.estado === '⚠️'],
    ['iPhone a pedido con cantidad vacía (NULL) → B11 ❌ (la regla del 51 no lo admite)', `ALTER TABLE public.stock DROP CONSTRAINT stock_a_pedido_sin_imei;
       INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad, a_pedido) VALUES ('iPhone a pedido (PRUEBA)', 'iphone', 'Nuevo / Sellado', NULL, true);`,
      (x) => x.B11.estado === '❌' && x.B11.detalle === '1'],
    ['iPhone a pedido que ya está en una venta → B12 ❌', `ALTER TABLE public.stock DROP CONSTRAINT stock_a_pedido_sin_imei;
       UPDATE public.stock SET a_pedido = true, imeis = '{}', cantidad = 0, estado_producto = 'Nuevo / Sellado' WHERE categoria = 'iphone';`,
      (x) => x.B12.estado === '❌' && x.B12.detalle === '1'],
    ['disparador de UPDATE en usuarios del CRM (el 50 actualiza usuarios) → C6 ⚠️, contado como de UPDATE prendido y sin nombre', `CREATE OR REPLACE FUNCTION public.x_tg() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
       CREATE TRIGGER usuarios_algo BEFORE UPDATE ON public.usuarios_autorizados FOR EACH ROW EXECUTE FUNCTION public.x_tg();`,
      (x) => x['C6 usuarios_autorizados'].estado === '⚠️' && /no previstos: 1 \(de UPDATE sobre todas las columnas, prendidos: 1\)/.test(x['C6 usuarios_autorizados'].detalle)
        && !/usuarios_algo/.test(x['C6 usuarios_autorizados'].detalle)],
    ['disparador apagado y de algunas columnas en venta_items → igual ⚠️ (no es del repositorio)', `CREATE OR REPLACE FUNCTION public.x_tg() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
       CREATE TRIGGER vi_col AFTER UPDATE OF precio_usd ON public.venta_items FOR EACH ROW EXECUTE FUNCTION public.x_tg();
       ALTER TABLE public.venta_items DISABLE TRIGGER vi_col;`,
      (x) => x['C6 venta_items'].estado === '⚠️' && /no previstos: 1 \(de UPDATE sobre todas las columnas, prendidos: 0\)/.test(x['C6 venta_items'].detalle)],
    ['una regla de reescritura en venta_items → C7 ⚠️', `CREATE RULE vi_regla AS ON UPDATE TO public.venta_items DO ALSO NOTIFY vi;`,
      (x) => x.C7.estado === '⚠️' && x.C7.detalle === '1'],
    ['venta_items publicada sin identidad de réplica → C8 ❌ (sin el nombre de la publicación)', `ALTER TABLE public.venta_items REPLICA IDENTITY NOTHING; CREATE PUBLICATION pub_prueba FOR TABLE public.venta_items;`,
      (x) => x.C8.estado === '❌' && /sin identidad válida: venta_items/.test(x.C8.detalle) && !/pub_prueba/.test(x.C8.detalle)],
    ['venta_items publicada con identidad por un índice que ya no existe → C8 ❌', `CREATE UNIQUE INDEX vi_ri ON public.venta_items (id);
       ALTER TABLE public.venta_items REPLICA IDENTITY USING INDEX vi_ri; DROP INDEX public.vi_ri; CREATE PUBLICATION pub_prueba FOR TABLE public.venta_items;`,
      (x) => x.C8.estado === '❌'],
    ['una columna con otro tipo → B3 ⚠️ con el tipo; una que falta → B3 ❌', `ALTER TABLE public.ventas ALTER COLUMN creado_en TYPE timestamp; ALTER TABLE public.ventas DROP COLUMN tipo_venta;`,
      (x) => x.B3.estado === '❌' && /ventas\.tipo_venta \(falta\)/.test(x.B3.detalle) && /ventas\.creado_en \(timestamp, el repo dice timestamptz\)/.test(x.B3.detalle)],
    ['catalogo_modelos_publico como tabla en vez de vista → B2 ❌', `DROP VIEW public.catalogo_modelos_publico CASCADE; CREATE TABLE public.catalogo_modelos_publico (x int);`,
      (x) => x.B2.estado === '❌' && /catalogo_modelos_publico \(tipo r, el repo dice v\)/.test(x.B2.detalle)],
    ['clave primaria del stock en otra columna → B4 ⚠️', PK_OTRA, (x) => x.B4.estado === '⚠️' && /stock/.test(x.B4.detalle)],
    ['clave de configuracion diferible → B4 ⚠️', `ALTER TABLE public.configuracion DROP CONSTRAINT configuracion_pkey;
       ALTER TABLE public.configuracion ADD CONSTRAINT configuracion_clave_key UNIQUE (clave) DEFERRABLE INITIALLY DEFERRED;`,
      (x) => x.B4.estado === '⚠️' && /configuracion/.test(x.B4.detalle)],
    ['falta auth.role() → B5 ❌', `DROP FUNCTION auth.role() CASCADE;`, (x) => x.B5.estado === '❌' && /auth\.role\(\)/.test(x.B5.detalle)],
    ['is_authorized_user distinta → B6 ⚠️', `CREATE OR REPLACE FUNCTION public.is_authorized_user() RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE AS $$ SELECT true $$;`,
      (x) => x.B6.estado === '⚠️' && !/SELECT true/i.test(x.B6.detalle)],
    ["is_authorized_user con 'EMAIL' → B6 ⚠️", `CREATE OR REPLACE FUNCTION public.is_authorized_user() RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE AS $$
       SELECT EXISTS (SELECT 1 FROM public.usuarios_autorizados WHERE email = (auth.jwt() ->> 'EMAIL') AND activo = true) $$;`, (x) => x.B6.estado === '⚠️'],
    ['is_authorized_user igual pero sin SECURITY DEFINER → B6 ⚠️', `CREATE OR REPLACE FUNCTION public.is_authorized_user() RETURNS boolean LANGUAGE sql SECURITY INVOKER STABLE AS $$
       SELECT EXISTS (SELECT 1 FROM public.usuarios_autorizados WHERE email = (auth.jwt() ->> 'email') AND activo = true) $$;`, (x) => x.B6.estado === '⚠️'],
    ['is_authorized_user con el formato del repositorio (saltos de línea) → B6 ✅', `CREATE OR REPLACE FUNCTION public.is_authorized_user()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.usuarios_autorizados
    WHERE email = (auth.jwt() ->> 'email')
    AND activo = true
  )
$$;`, (x) => x.B6.estado === '✅'],
    ['PUBLIC con permiso de escribir usuarios del CRM → C4 ⚠️', `GRANT INSERT ON public.usuarios_autorizados TO PUBLIC;`, (x) => x.C4.estado === '⚠️'],
    ['PUBLIC con permiso sobre UNA columna → C4 ⚠️', `GRANT UPDATE (activo) ON public.usuarios_autorizados TO PUBLIC;`, (x) => x.C4.estado === '⚠️'],
    ['authenticated hereda de un rol que escribe usuarios → C4 ⚠️ (sin el nombre del rol)', `CREATE ROLE escritor_x NOLOGIN; GRANT UPDATE ON public.usuarios_autorizados TO escritor_x; GRANT escritor_x TO authenticated;`,
      (x) => x.C4.estado === '⚠️' && /con permisos de escritura: 1/.test(x.C4.detalle) && !/escritor_x/.test(x.C4.detalle)],
    ['authenticated hereda TRUNCATE de otro rol → C4 ⚠️', `CREATE ROLE vaciador_x NOLOGIN; GRANT TRUNCATE ON public.usuarios_autorizados TO vaciador_x; GRANT vaciador_x TO authenticated;`,
      (x) => x.C4.estado === '⚠️'],
    ['una restricción con el nombre de una de 0.3.0 → A5 ❌', `ALTER TABLE public.venta_items ADD CONSTRAINT venta_items_referencia_motivo_ck CHECK (true);`, (x) => x.A5.estado === '❌'],
    ['falta pagos_config → B8 ❌', `DELETE FROM public.configuracion WHERE clave = 'pagos_config';`, (x) => x.B8.estado === '❌'],
    ['correos repetidos escritos distinto → B10 ❌', `INSERT INTO public.usuarios_autorizados (email) VALUES ('Angel@prueba.invalid ');`, (x) => x.B10.estado === '❌' && x.B10.detalle === '1'],
    ['con el 44 ya corrido → A1 y A3 ❌ con los nombres', PARA_CORRER('44_mm_base.sql'), (x) => x.A1.estado === '❌' && /mm_config/.test(x.A1.detalle) && x.A3.estado === '❌'],
  ];
  for (const [nombre, sql, esperado] of casos) {
    const d = await baseDeAntes();
    const e1 = await falla(() => d.exec(sql));
    const x = e1 ? null : await revision(d).catch((err) => ({ error: String(err.message) }));
    check(`1 00: ${nombre}`, e1 === null && x && !x.error && esperado(x), e1 || J(x && (x.error || Object.values(x).filter((y) => y.estado !== '✅' && y.estado !== 'ℹ️'))));
  }
}

// El 01 (foto de definiciones, para guardar como CSV, no para el chat): una sola consulta y de solo lectura.
{
  const txt = PUB('01_foto_definiciones.sql');
  const codigo = txt.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");
  check('1 01: UNA sola sentencia, sin palabras que escriban', codigo.split(';').filter((s) => s.trim()).length === 1
    && !/\b(INSERT|UPDATE|DELETE|MERGE|ALTER|CREATE|DROP|GRANT|REVOKE|TRUNCATE|COPY|CALL|DO|EXECUTE|SET|LOCK)\b/i.test(codigo.replace(/WITH CHECK/g, '')));
  const db = await baseDeAntes();
  let filas = null;
  const e = await falla(async () => { await db.exec('BEGIN TRANSACTION READ ONLY'); filas = (await db.exec(txt)).at(-1).rows; await db.exec('COMMIT'); });
  const tipos = filas ? [...new Set(filas.map((f) => f.tipo))].sort() : [];
  check('1 01: corre en SOLO LECTURA y trae columnas, restricciones, índices, políticas, permisos y la función, sin filas de datos',
    e === null && J(tipos) === J(['columna', 'función', 'restricción', 'tabla', 'índice', 'política'].sort()) && !/Cliente inventado|351111111111111/.test(J(filas)), e || J(tipos));
}

// ── 2 · Etapa 3 con el CRM web VIEJO andando (la ventana entre las etapas 3 y 4), el 20 y después el 48 ─────────────
{
  const db = await baseDeAntes();
  const antes = await forma(db);
  const e0 = await prohibido(db, EMPLEADO, `UPDATE public.configuracion SET valor = '1510' WHERE clave = 'ref_blue' RETURNING clave`);
  await db.query(`UPDATE public.configuracion SET valor = '1500' WHERE clave = 'ref_blue'`);
  check('2 Antes de publicar, un empleado del CRM cambia el dólar (así es hoy)', e0 === 'PASÓ (1 filas)', e0);

  const v = await etapa3(db);
  check('2 Los scripts 44 → 11 → 10 → 45 → 46 → 47 → 49 → 50 → 51 corren sin ❌ (salvo los pendientes de datos 44.5, 44.6 y 46.6)', conError(v).length === 0, J(conError(v)));
  check('2 El 11 muestra el secreto una vez (64 caracteres hexadecimales)', /^[0-9a-f]{64}$/.test(v.secreto), v.secreto);
  const otra = (await ultimo(db, PUB('11_secreto.sql')))[0].mm_rpc_secret;
  const hash1 = (await db.query(`SELECT valor FROM public.mm_config WHERE clave = 'rpc_secret_sha256'`)).rows[0].valor;
  check('2 Correr el 11 otra vez NO genera otro secreto (dice "YA HAY" y la huella no cambia)',
    /^YA HAY UN SECRETO/.test(otra) && hash1 === (await db.query(`SELECT encode(extensions.digest($1, 'sha256'), 'hex') AS h`, [v.secreto])).rows[0].h, otra);
  check('2 Publicar no cambió ninguna fila existente (en los campos que compara esta prueba)', datos(await forma(db)) === datos(antes));
  const e3 = await estado(db);
  check('2 El 21 después de la etapa 3: 44 a 47, 49, 50 y 51 completos; 48 no instalado',
    J(estados(e3)) === J({ 44: 'completo', 45: 'completo', 46: 'completo', 47: 'completo', 48: 'no instalado', 49: 'completo', 50: 'completo', 51: 'completo' }), J(e3));

  const c0 = await controles(db);
  check('2 El 20 antes de actualizar el dólar: 20.3 ❌ (pendiente) y el resto ✅', c0['20.3'].resultado === '❌' && ok20(c0, ['20.1', '20.2', '20.4', '20.5', '20.6']), J(c0));

  // El CRM web VIEJO (920a519) contra la base ya migrada, antes de publicar el CRM nuevo y sin el 48.
  const usado = (await web(db, EMPLEADO, `INSERT INTO public.stock (nombre, categoria, modelo, storage, estado_producto, bateria_pct, precio_ars, cotizacion, cantidad, imeis)
                                          VALUES ('iPhone 14 usado (PRUEBA)', 'iphone', 'iPhone 14', '128GB', 'Bueno', NULL, 900000, 1500, 1, '{352222222222222}') RETURNING id`)).rows.length;
  const cambiaUsado = (await web(db, EMPLEADO, `UPDATE public.stock SET precio_ars = 950000, estado_producto = 'Muy bueno' WHERE nombre = 'iPhone 14 usado (PRUEBA)' RETURNING id`)).rows.length;
  check('2 CRM viejo: un empleado da de alta y modifica un iPhone usado SIN estado funcional ni batería (1 fila cada uno; todavía sin el 48)', usado === 1 && cambiaUsado === 1, J([usado, cambiaUsado]));
  await web(db, EMPLEADO, `INSERT INTO public.ventas (cliente, estado, tipo_venta, fecha_venta) VALUES ('Cliente inventado 2', 'completada', 'local', current_date)`);
  const renglon = (await web(db, EMPLEADO, `INSERT INTO public.venta_items (venta_id, stock_id, nombre, costo_usd, precio_usd)
                           SELECT (SELECT max(id) FROM public.ventas), id, nombre, 400, 600 FROM public.stock WHERE nombre = 'iPhone 14 usado (PRUEBA)' RETURNING id`)).rows.length;
  const cambioRenglon = (await web(db, EMPLEADO, `UPDATE public.venta_items SET precio_usd = 620 WHERE venta_id = (SELECT max(id) FROM public.ventas) RETURNING id`)).rows.length;
  const foto = (await db.query(`SELECT vendido_foto_en IS NOT NULL AS f, precio_usd FROM public.venta_items WHERE venta_id = (SELECT max(id) FROM public.ventas)`)).rows[0];
  check('2 CRM viejo: una venta con su renglón y una modificación posterior (1 fila cada una, guardada; la base toma la foto sola)',
    renglon === 1 && cambioRenglon === 1 && foto.f && Number(foto.precio_usd) === 620, J([renglon, cambioRenglon, foto]));
  // El panel viejo guarda el dólar con dos upsert (ref_blue y ref_usdt) y la financiación con un upsert de pagos_config.
  const nuevaFin = '{"contado_factor":1,"lista_factor":1.5,"otros":{"cuotas":[{"n":6,"coef":1.1,"mostrar":true}]}}';
  const dolarAdmin = (await web(db, ANGEL, `INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1520'), ('ref_usdt', '1530')
                                           ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor RETURNING clave`)).rows.length;
  const finAdmin = (await web(db, ANGEL, `INSERT INTO public.configuracion (clave, valor) VALUES ('pagos_config', $1)
                                         ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor RETURNING clave`, [nuevaFin])).rows.length;
  const guardado = (await db.query(`SELECT clave, valor FROM public.configuracion WHERE clave IN ('ref_blue', 'ref_usdt', 'pagos_config') ORDER BY clave`)).rows;
  const dolarEmp = await prohibido(db, EMPLEADO, `INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1999') ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor RETURNING clave`);
  const finEmp = await prohibido(db, EMPLEADO, `UPDATE public.configuracion SET valor = '{}' WHERE clave = 'pagos_config' RETURNING clave`);
  const otraClave = (await web(db, EMPLEADO, `INSERT INTO public.configuracion (clave, valor) VALUES ('banner', '[]') ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor RETURNING clave`)).rows.length;
  const trasEmp = (await db.query(`SELECT clave, valor FROM public.configuracion WHERE clave IN ('ref_blue', 'ref_usdt', 'pagos_config') ORDER BY clave`)).rows;
  check('2 CRM viejo: el admin guarda dólar (los dos upsert) y financiación de verdad; un empleado no cambia ninguno de los dos (quedan iguales), pero sí guarda otras claves (banner)',
    dolarAdmin === 2 && finAdmin === 1 && J(guardado) === J([{ clave: 'pagos_config', valor: nuevaFin }, { clave: 'ref_blue', valor: '1520' }, { clave: 'ref_usdt', valor: '1530' }])
    && noHizoNada(dolarEmp) && noHizoNada(finEmp) && J(trasEmp) === J(guardado) && otraClave === 1, J({ dolarAdmin, finAdmin, guardado, dolarEmp, finEmp, otraClave }));
  const altaAdmin = (await web(db, ANGEL, `INSERT INTO public.usuarios_autorizados (email, nombre) VALUES ('nuevo@prueba.invalid', 'Nuevo') RETURNING id`)).rows.length;
  const cambioAdmin = (await web(db, ANGEL, `UPDATE public.usuarios_autorizados SET nombre = 'Nuevo 2' WHERE email = 'nuevo@prueba.invalid' RETURNING id`)).rows.length;
  const ataques = await ataquesDeEmpleado(db);
  check('2 CRM viejo: el admin da de alta y modifica un usuario (1 fila cada uno); cada intento de un empleado contra los usuarios no hace nada',
    altaAdmin === 1 && cambioAdmin === 1 && ataquesFallan(ataques), J({ altaAdmin, cambioAdmin, ataques }));

  const c1 = await controles(db);
  check('2 El 20 después de que el admin actualizó el dólar: 20.1 a 20.6 ✅', ok20(c1), J(c1));
  check('2 El 20 no muestra correos, IDs ni nombres', !/@|U-[a-z0-9]{16}|Angel|Franco|Lautaro/.test(J(c1)), J(c1));

  // Etapa 5: el 48, después de publicar el CRM web nuevo.
  const v48 = await ultimo(db, PARA_CORRER('48_stock_estado_usado_estricto.sql'));
  const sinEstado = await falla(() => web(db, EMPLEADO, `INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad) VALUES ('iPhone usado sin estado (PRUEBA)', 'iphone', 'Bueno', 1)`));
  const funcional = (await db.query(`SELECT min(valor) AS v FROM public.estado_usado_funcional`)).rows[0].v;
  let conEstado;
  try {
    conEstado = (await web(db, EMPLEADO, `INSERT INTO public.stock (nombre, categoria, modelo, storage, estado_producto, estado_funcional, bateria_pct, cantidad, imeis)
                                          VALUES ('iPhone usado con estado (PRUEBA)', 'iphone', 'iPhone 13', '128GB', 'Bueno', $1, 85, 1, '{353333333333333}') RETURNING id`, [funcional])).rows.length;
  } catch (e) { conEstado = String(e.message); }
  check('2 Con el 48: sin ❌; un usado sin estado ya no entra y uno con estado funcional y batería entra (1 fila)',
    !J(v48).includes('❌') && /ESTADO_USADO_INCOMPLETO/.test(sinEstado || '') && conEstado === 1, J([v48, sinEstado, conEstado]));
  const c2 = await controles(db, 'primera', true);
  const c3 = await controles(db, 'primera', false);
  check('2 El 20 con el 48: con_48 true → 20.6 ✅; con_48 false → 20.6 ❌', /^✅/.test(c2['20.6'].resultado) && /^❌/.test(c3['20.6'].resultado), J([c2['20.6'], c3['20.6']]));
}

// ── 3 · Volver atrás (99): stock, ventas y configuración como antes; los usuarios del CRM siguen protegidos ──────────
{
  const db = await baseDeAntes();
  const antes = await forma(db);
  await publicada(db);
  await ultimo(db, PARA_CORRER('48_stock_estado_usado_estricto.sql'));
  const pub = await forma(db);
  const vuelta = await ultimo(db, PUB('99_vuelta_atras.sql'));
  check('3 La vuelta atrás termina con sus 3 controles ✅', vuelta.length === 3 && vuelta.every((r) => /^✅/.test(r.resultado)), J(vuelta));
  const despues = await forma(db);
  check('3 Disparadores: los de antes más SOLO los del 50 (resguardo, historial) y del 51 (a pedido), a propósito',
    J(despues.disparadores.filter((d) => !DE_50_51.test(d.d))) === J(antes.disparadores) && despues.disparadores.filter((d) => DE_50_51.test(d.d)).length === 4,
    J({ antes: antes.disparadores.map((d) => d.d), despues: despues.disparadores.map((d) => d.d) }));
  check('3 Las políticas de usuarios del CRM quedan las del 50 (no vuelven las de antes)', J(despues.politicas) === J(pub.politicas) && J(despues.politicas) !== J(antes.politicas));
  check('3 Ninguna fila existente cambió ni se perdió', datos(despues) === datos(pub));
  const sinDisp = 'sin sus disparadores (como después del 99)';
  const e99 = await estado(db);
  check('3 El 21 después del 99: 46 a 49 "sin sus disparadores"; 44, 45, 50 y 51 completos',
    J(estados(e99)) === J({ 44: 'completo', 45: 'completo', 46: sinDisp, 47: sinDisp, 48: sinDisp, 49: sinDisp, 50: 'completo', 51: 'completo' }), J(e99));
  const e2 = (await web(db, EMPLEADO, `UPDATE public.configuracion SET valor = '1520' WHERE clave = 'ref_blue' RETURNING clave`)).rows.length;
  const e4 = (await web(db, EMPLEADO, `INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad) VALUES ('iPhone usado sin estado (PRUEBA)', 'iphone', 'Bueno', 1) RETURNING id`)).rows.length;
  check('3 Después de la vuelta atrás: un empleado cambia el dólar y carga un usado sin estado, como antes de 0.3.0 (1 fila cada uno)', e2 === 1 && e4 === 1, J([e2, e4]));
  const ataques = await ataquesDeEmpleado(db);
  const usuarios = (await db.query(`SELECT email, activo, es_admin FROM public.usuarios_autorizados ORDER BY email`)).rows;
  check('3 Después del 99, cada intento de un empleado contra los admins no hace nada (ni se nombra admin, ni crea uno, ni da acceso, ni desactiva, borra o vacía)',
    ataquesFallan(ataques) && J(usuarios.filter((u) => u.es_admin).map((u) => u.email)) === J([ANGEL, FRANCO])
    && usuarios.every((u) => u.activo) && !usuarios.some((u) => /colado|otro@/.test(u.email)), J({ ataques, usuarios }));
  const altaAdmin = (await web(db, ANGEL, `INSERT INTO public.usuarios_autorizados (email) VALUES ('alta-admin@prueba.invalid') RETURNING id`)).rows.length;
  check('3 …y un admin sigue dando acceso (1 fila)', altaAdmin === 1, altaAdmin);
  const e5 = await falla(() => db.exec(PUB('99_vuelta_atras.sql')));
  check('3 La vuelta atrás se puede correr dos veces', e5 === null, e5);
  const rev = await revision(db);
  check('3 Después del 99 la revisión previa da ❌ en A1–A4 (lo esperado: lo de 0.3.0 queda)', ['A1', 'A2', 'A3', 'A4'].every((k) => rev[k].estado === '❌'));
}
// 99 frena (sin cambiar nada) si la protección del 50 o la regla del 51 está a medias o cambiada.
{
  const sabotajes = [
    ['el resguardo del 50 apagado', `ALTER TABLE public.usuarios_autorizados DISABLE TRIGGER usuarios_autorizados__resguardo;`, '50'],
    ['el historial del 50 sacado', `DROP TRIGGER usuarios_autorizados__historial ON public.usuarios_autorizados;`, '50'],
    ['la seguridad por filas apagada en usuarios', `ALTER TABLE public.usuarios_autorizados DISABLE ROW LEVEL SECURITY;`, '50'],
    ['una política permisiva de más en usuarios', `CREATE POLICY "abierta" ON public.usuarios_autorizados FOR UPDATE USING (true);`, '50'],
    ['la política de cambio con una sola mitad de admin', `DROP POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados;
       CREATE POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados FOR UPDATE USING (public.is_crm_admin()) WITH CHECK (true);`, '50'],
    ['authenticated con TRUNCATE de vuelta', `GRANT TRUNCATE ON public.usuarios_autorizados TO authenticated;`, '50'],
    ['la regla "a pedido" del 51 sacada', `ALTER TABLE public.stock DROP CONSTRAINT stock_a_pedido_sin_imei;`, '51'],
    ['un disparador del 51 apagado', `ALTER TABLE public.venta_items DISABLE TRIGGER venta_items__sin_iphone_a_pedido;`, '51'],
  ];
  for (const [nombre, sql, script] of sabotajes) {
    const db = await baseDeAntes();
    await publicada(db);
    await db.exec(sql);
    const e = await estado(db);
    const antesDel99 = (await forma(db)).disparadores;
    const err = await falla(() => db.exec(PUB('99_vuelta_atras.sql')));
    await db.exec('ROLLBACK').catch(() => {});
    const despues = (await forma(db)).disparadores;
    check(`3 Con ${nombre}: el 21 dice ${script} inconsistente y el 99 se niega sin sacar nada`,
      e[script].estado === 'inconsistente' && /a medias o cambiada/.test(err || '') && J(antesDel99) === J(despues), J({ e: e[script], err }));
  }
}

// ── 4 · Instalación a medias: el 21 dice exactamente hasta dónde llegó, y se recupera ─────────────────────────────────
{
  const db = await baseDeAntes();
  const pasos = [['44_mm_base.sql', '44'], ['11', null], ['10', null], ['45_mm_canje.sql', '45'], ['46_mm_comercial.sql', '46'],
    ['47_mm_autorizaciones.sql', '47'], ['49_mm_presupuestos.sql', '49'], ['50_crm_usuarios_admin.sql', '50'], ['51_stock_iphone_a_pedido.sql', '51']];
  const hechos = new Set();
  const malos = [];
  for (const [archivo, script] of pasos) {
    if (archivo === '11') await ultimo(db, PUB('11_secreto.sql'));
    else if (archivo === '10') await ultimo(db, CARGA());
    else await ultimo(db, PARA_CORRER(archivo));
    if (script) hechos.add(script);
    const e = estados(await estado(db));
    for (const s of ['44', '45', '46', '47', '48', '49', '50', '51']) {
      const esperado = hechos.has(s) ? 'completo' : 'no instalado';
      if (e[s] !== esperado) malos.push(`después de ${archivo}: ${s} = ${e[s]}`);
    }
  }
  check('4 Después de CADA script, el 21 dice completos los corridos y "no instalado" los demás', malos.length === 0, J(malos));
}
{
  const db = await baseDeAntes();
  const antes = await forma(db);
  await etapa3(db, { hasta: '46_mm_comercial.sql' });
  const vuelta = await ultimo(db, PUB('99_vuelta_atras.sql'));
  check('4 Con la instalación cortada después del 46, el 99 corre igual y sus controles dan ✅ (el 50 y el 51 "no se habían corrido")',
    vuelta.every((r) => /^✅/.test(r.resultado)) && /no se había corrido/.test(vuelta[1].resultado) && /no se había corrido/.test(vuelta[2].resultado), J(vuelta));
  check('4 …y deja los disparadores como antes', J((await forma(db)).disparadores) === J(antes.disparadores));
  const v = await etapa3(db, { sin10: true });
  check('4 Seguir la instalación desde ahí (los scripts son idempotentes; la carga ya estaba) termina sin ❌', conError(v).length === 0, J(conError(v)));
}

// ── 5 · Carga inicial de las personas (10) ──────────────────────────────────────────────────────────────────────
{
  const cuantos = async (db) => (await db.query('SELECT count(*)::int n FROM public.comercial_usuarios')).rows[0].n;
  const intento = async (db, txt) => { const e = await falla(() => db.exec(txt)); await db.exec('ROLLBACK').catch(() => {}); return e; };
  const nueva = async () => { const d = await baseDeAntes(); await d.exec(PARA_CORRER('44_mm_base.sql')); return d; };
  const sinDatos = (e) => !/U-[A-Za-z0-9]{16}|@|Angel|Franco|Lautaro/.test(e || '');
  const db = await nueva();
  const e0 = await intento(db, PUB('10_carga_inicial.sql'));
  check('5 Sin completar (quedan los textos REEMPLAZAR), no carga nada y dice qué fila', /Fila 1: el ID de Mood Manager/.test(e0 || '') && (await cuantos(db)) === 0, e0);
  const e0b = await intento(db, llenar(PUB('10_carga_inicial.sql'), { ...BIEN, 'U-REEMPLAZAR_FRANCO': 'U-f00000000000000Z!' }));
  check('5 Un ID mal copiado: el error dice la fila pero NO repite el ID', /Fila 2: el ID de Mood Manager/.test(e0b || '') && !/U-f0000/.test(e0b || '') && (await cuantos(db)) === 0, e0b);
  const e1 = await intento(db, llenar(PUB('10_carga_inicial.sql'), { ...BIEN, CORREO_CRM_DE_FRANCO: 'nadie@prueba.invalid' }));
  check('5 Un correo sin cuenta del CRM web: no carga a nadie (tampoco las filas buenas) y el error no repite el correo',
    /Fila 2: ese correo nunca entró/.test(e1 || '') && sinDatos(e1) && (await cuantos(db)) === 0, e1);
  const e2 = await intento(db, llenar(PUB('10_carga_inicial.sql'), { ...BIEN, 'U-REEMPLAZAR_LAUTARO': ACTORES.franco.mm }));
  check('5 Dos filas con el mismo ID: no carga nada', /mismo ID/.test(e2 || '') && (await cuantos(db)) === 0, e2);
  await db.query(`UPDATE public.usuarios_autorizados SET email = 'Franco@prueba.invalid' WHERE email = 'franco@prueba.invalid'`);
  const e3 = await intento(db, CARGA());
  await db.query(`UPDATE public.usuarios_autorizados SET email = 'franco@prueba.invalid' WHERE email = 'Franco@prueba.invalid'`);
  check('5 Un correo autorizado escrito distinto que la cuenta (mayúsculas): no carga nada',
    /Fila 2: ese correo no está autorizado y activo en el CRM web escrito exactamente igual/.test(e3 || '') && (await cuantos(db)) === 0, e3);
  // Una persona ya cargada con otros datos (otro nombre): no se pisa ni se aceptan las otras dos.
  const d1 = await nueva();
  await d1.query(`INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, auth_user_id, auth_email, rol, marcas, creado_por, actualizado_por)
                  VALUES ($1, 'Otro nombre', NULL, NULL, 'vendedor', ARRAY['im', 'parfum'], 'x', 'x')`, [ACTORES.lautaro.mm]);
  const e4 = await intento(d1, CARGA());
  check('5 Un ID ya cargado con otro nombre: no carga a nadie y lo dice', /Fila 3: ese ID ya está cargado con otros datos/.test(e4 || '') && (await cuantos(d1)) === 1, e4);
  // Una persona de más, inactiva: no quedan "exactamente las tres".
  const d3 = await nueva();
  await d3.query(`INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, auth_user_id, auth_email, rol, marcas, activo, creado_por, actualizado_por)
                  VALUES ('U-9999999999999999', 'Otra persona', NULL, NULL, 'vendedor', ARRAY['im'], false, 'x', 'x')`);
  const e5 = await intento(d3, CARGA());
  check('5 Si ya había otra persona cargada (aunque inactiva): no carga nada', /no quedan exactamente las tres/.test(e5 || '') && (await cuantos(d3)) === 1, e5);
  const d2 = await nueva();
  const filas = await ultimo(d2, CARGA());
  check('5 Completo: los 4 controles ✅ y el resultado no muestra IDs, nombres ni correos',
    filas.length === 4 && filas.every((f) => f.resultado === '✅') && !/U-[A-Za-z0-9]{16}|@|Angel|Franco|Lautaro/.test(J(filas)), J(filas));
  const guardadas = (await d2.query(`SELECT mm_usuario_id, nombre, rol, auth_email FROM public.comercial_usuarios ORDER BY mm_usuario_id`)).rows;
  const esperadas = [{ mm_usuario_id: ACTORES.angel.mm, nombre: 'Angel', rol: 'admin', auth_email: ANGEL },
    { mm_usuario_id: ACTORES.franco.mm, nombre: 'Franco', rol: 'admin', auth_email: FRANCO },
    { mm_usuario_id: ACTORES.lautaro.mm, nombre: 'Lautaro', rol: 'vendedor', auth_email: null }].sort((a, b) => (a.mm_usuario_id < b.mm_usuario_id ? -1 : 1));
  check('5 …y quedaron Angel y Franco admins con su correo en minúsculas, Lautaro vendedor sin cuenta', J(guardadas) === J(esperadas), J(guardadas));
  const otra = await ultimo(d2, CARGA());
  check('5 Correrlo dos veces no duplica ni cambia a nadie', J(otra) === J(filas) && (await cuantos(d2)) === 3, J(otra));
}

// ── 6 · Controles del 20 que tienen que dar ❌ ──────────────────────────────────────────────────────────────────
{
  const casos = [
    ['un admin del CRM inactivo → 20.4 ❌', `UPDATE public.usuarios_autorizados SET activo = false WHERE email = '${FRANCO}'`, '20.4'],
    ['una persona comercial de más, inactiva → 20.2 ❌ en la primera instalación', `INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, rol, marcas, activo, creado_por, actualizado_por)
       VALUES ('U-9999999999999999', 'Otra', 'vendedor', ARRAY['im'], false, 'x', 'x')`, '20.2'],
    ['el disparador de la foto en otra tabla → 20.5 ❌ (47 inconsistente)', `DROP TRIGGER venta_items_foto_tg ON public.venta_items;
       CREATE TRIGGER venta_items_foto_tg BEFORE INSERT OR UPDATE ON public.ventas FOR EACH ROW EXECUTE FUNCTION public.venta_items__foto()`, '20.5'],
    ['sin secreto → 20.1 ❌', `DELETE FROM public.mm_config WHERE clave = 'rpc_secret_sha256'`, '20.1'],
    ['una rotación del secreto a medias → 20.1 ❌', `SELECT public.mm_generar_secreto(true)`, '20.1'],
  ];
  for (const [nombre, sql, id] of casos) {
    const db = await baseDeAntes();
    await publicada(db);
    await db.exec(sql);
    const c = await controles(db);
    check(`6 ${nombre}`, /^❌/.test(c[id].resultado), J(c[id]));
  }
  const db = await baseDeAntes();
  await publicada(db);
  const c = await ultimo(db, PUB('20_controles_pendientes.sql').replace("VALUES ('primera', false)", "VALUES ('cualquiera', false)"));
  check('6 La primera línea mal escrita → 20.6 ❌', /^❌/.test(c.find((r) => r.id === '20.6').resultado), J(c));
}

// ── 7 · Volver a publicar después de la vuelta atrás, con el equipo y las ventas que cambiaron en el medio ──────────
{
  const db = await baseDeAntes();
  await publicada(db);
  await ultimo(db, PARA_CORRER('48_stock_estado_usado_estricto.sql'));
  // Con 0.3.0 en uso: se suma una persona comercial (desde el SQL Editor, como corresponde).
  await db.query(`INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, rol, marcas, creado_por, actualizado_por)
                  VALUES ('U-5000000000000005', 'Vendedora nueva', 'vendedor', ARRAY['parfum'], 'sql', 'sql')`);
  const personasAntes = (await db.query(`SELECT * FROM public.comercial_usuarios ORDER BY mm_usuario_id`)).rows;
  await ultimo(db, PUB('99_vuelta_atras.sql'));
  // Durante la vuelta atrás: una venta nueva (sin foto) desde el CRM viejo.
  await web(db, EMPLEADO, `INSERT INTO public.ventas (cliente, estado, tipo_venta, fecha_venta) VALUES ('Cliente durante la vuelta atrás', 'completada', 'local', current_date)`);
  await web(db, EMPLEADO, `INSERT INTO public.venta_items (venta_id, stock_id, nombre, costo_usd, precio_usd)
                           SELECT (SELECT max(id) FROM public.ventas), id, nombre, 400, 700 FROM public.stock WHERE categoria = 'accesorios'`);
  const hashAntes = (await db.query(`SELECT valor FROM public.mm_config WHERE clave = 'rpc_secret_sha256'`)).rows[0].valor;
  // Volver a publicar: SIN el 10 (las personas ya están), el 11 no pisa el secreto; un admin actualiza el dólar; el 48 al final.
  const v2 = await etapa3(db, { sin10: true });
  await web(db, ANGEL, `UPDATE public.configuracion SET valor = '1500' WHERE clave = 'ref_blue'`);
  await ultimo(db, PARA_CORRER('48_stock_estado_usado_estricto.sql'));
  const personasDespues = (await db.query(`SELECT * FROM public.comercial_usuarios ORDER BY mm_usuario_id`)).rows;
  const renglon = (await db.query(`SELECT vi.vendido_foto_en, vi.vendido_referencia_motivo FROM public.venta_items vi JOIN public.ventas v ON v.id = vi.venta_id
                                     WHERE v.cliente = 'Cliente durante la vuelta atrás'`)).rows[0];
  const c = await controles(db, 'nueva publicación', true);
  const c1 = await controles(db, 'primera', true);
  check('7 Volver a publicar: sin ❌, el 11 no pisa el secreto y las personas (con la que se sumó) quedan íntegras',
    conError(v2).length === 0 && /^YA HAY/.test(v2.secreto) && hashAntes === (await db.query(`SELECT valor FROM public.mm_config WHERE clave = 'rpc_secret_sha256'`)).rows[0].valor
    && J(personasDespues) === J(personasAntes), J({ c: conError(v2), s: v2.secreto }));
  check('7 La venta cargada durante la vuelta atrás queda sin foto y marcada "venta anterior a la foto" (nunca es referencia del canje)',
    renglon && renglon.vendido_foto_en === null && renglon.vendido_referencia_motivo === 'venta_anterior_a_la_foto', J(renglon));
  check('7 El 20 "nueva publicación": 20.2 ⚠️ (el equipo cambió: se confirma) y el resto ✅; en modo "primera" 20.2 da ❌',
    /^⚠️/.test(c['20.2'].resultado) && ok20(c, ['20.1', '20.3', '20.4', '20.5', '20.6']) && /^❌/.test(c1['20.2'].resultado), J([c, c1['20.2']]));
  const ataques = await ataquesDeEmpleado(db);
  check('7 Después de volver a publicar, cada intento de un empleado contra los admins sigue sin hacer nada', ataquesFallan(ataques), J(ataques));
}

// ── 8 · Las copias, el bloque común, la espera por tablas ocupadas y el tiempo del 47 ───────────────────────────────
{
  const pares = [['44_mm_base.sql', 'mm_base.sql'], ['45_mm_canje.sql', 'mm_canje.sql'], ['46_mm_comercial.sql', 'mm_comercial.sql'],
    ['47_mm_autorizaciones.sql', 'mm_autorizaciones.sql'], ['48_stock_estado_usado_estricto.sql', 'stock_estado_usado_estricto.sql'],
    ['49_mm_presupuestos.sql', 'mm_presupuestos.sql'], ['50_crm_usuarios_admin.sql', 'crm_usuarios_admin.sql'], ['51_stock_iphone_a_pedido.sql', 'stock_iphone_a_pedido.sql']];
  const norm = (s) => s.replace(/\r\n/g, '\n');
  const distintas = pares.filter(([a, b]) => norm(PARA_CORRER(a)) !== norm(SQL(b)));
  check('8 Las dos copias de los scripts 44 a 51 son iguales (lo probado es lo que se pega)', distintas.length === 0, J(distintas));
  const bloque = (f) => { const t = norm(PUB(f)); const a = t.indexOf('-- [estado-instalacion:inicio]'); const b = t.indexOf('/* [estado-instalacion:fin] */');
    return a >= 0 && b > a ? t.slice(a, b) : null; };
  const b21 = bloque('21_estado_instalacion.sql');
  check('8 El bloque común de estado es idéntico en 20, 21 y 99 (dos veces en el 99)',
    b21 !== null && bloque('20_controles_pendientes.sql') === b21 && norm(PUB('99_vuelta_atras.sql')).split(b21).length === 3);
  const sinTimeout = pares.slice(1).filter(([a]) => !/^BEGIN;\nSET LOCAL lock_timeout = '\d+s';/m.test(norm(PARA_CORRER(a))));
  check('8 Los scripts 45 a 51 limitan la espera por tablas ocupadas (SET LOCAL lock_timeout dentro de su transacción)', sinTimeout.length === 0, J(sinTimeout));

  // El 47 actualiza todas las ventas viejas en su transacción: con 20.000 renglones, cuánto tarda (pglite, en una sola
  // hebra y en WebAssembly, es más lento que el servidor real). El SQL Editor corta a los 60 s.
  const db = await baseDeAntes();
  await db.exec(`INSERT INTO public.ventas (cliente, estado, tipo_venta, fecha_venta) SELECT 'Cliente ' || g, 'completada', 'local', current_date - (g % 400) FROM generate_series(1, 10000) g;
                 INSERT INTO public.venta_items (venta_id, stock_id, nombre, costo_usd, precio_usd)
                   SELECT v.id, s.id, s.nombre, 100, 150 FROM public.ventas v CROSS JOIN (SELECT id, nombre FROM public.stock) s WHERE v.cliente LIKE 'Cliente %';`);
  const n = (await db.query('SELECT count(*)::int n FROM public.venta_items')).rows[0].n;
  await etapa3(db, { hasta: '46_mm_comercial.sql' });
  await web(db, ANGEL, `UPDATE public.configuracion SET valor = '1500' WHERE clave = 'ref_blue'`);
  const t0 = Date.now();
  const r47 = await ultimo(db, PARA_CORRER('47_mm_autorizaciones.sql'));
  const seg = (Date.now() - t0) / 1000;
  const marcados = (await db.query(`SELECT count(*)::int n FROM public.venta_items WHERE vendido_referencia_motivo = 'venta_anterior_a_la_foto'`)).rows[0].n;
  console.log(`        (el 47 con ${n} renglones tardó ${seg.toFixed(1)} s en pglite y marcó ${marcados})`);
  check(`8 El 47 con ${n} renglones marca todas las ventas viejas, termina sin ❌ y muy por debajo de los 60 s del SQL Editor`, marcados === n && !J(r47).includes('❌') && seg < 30, `${seg} s, ${marcados} ${J(r47)}`);
}

console.log(`\n${ok} pasan, ${fail} fallan`);
process.exit(fail ? 1 : 0);

// Banco de pruebas de la publicación de Mood Manager 0.3.0 en la base real (db/publicacion-0.3.0): 00 revisión previa
// (solo lectura), 10 carga inicial, 11 secreto, 20 controles pendientes y 99 vuelta atrás, contra un Postgres REAL (pglite)
// con el CRM de antes (políticas del 2026-07-01, privilegios de Supabase, regla "a pedido" del CRM) y los scripts 44 a 51
// en el orden de la publicación (el 48 recién después del CRM web nuevo).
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
const web = (db, email, sql, p = []) => comoWebLocal(db, email, () => db.query(sql, p));
async function comoWebLocal(db, email, fn) {
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ email, sub: subDe(email) })]);
  await db.query('SET ROLE authenticated');
  try { return await fn(); } finally { await db.query('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims', '{}', false)`); }
}
const ANGEL = 'angel@prueba.invalid', EMPLEADO = 'empleado@prueba.invalid';

// Los scripts en el orden de la publicación (la copia de db/para-correr, la que se pega en el SQL Editor).
// hasta: el último script de la etapa 3 que se corre (para probar instalaciones a medias).
const ORDEN = ['44_mm_base.sql', '11', '10', '45_mm_canje.sql', '46_mm_comercial.sql', '47_mm_autorizaciones.sql', '49_mm_presupuestos.sql',
  '50_crm_usuarios_admin.sql', '51_stock_iphone_a_pedido.sql'];
async function etapa3(db, { hasta = '51_stock_iphone_a_pedido.sql' } = {}) {
  const v = {};
  for (const f of ORDEN) {
    if (f === '11') v.secreto = (await ultimo(db, PUB('11_secreto.sql')))[0].mm_rpc_secret;
    else if (f === '10') v.carga = await ultimo(db, CARGA());
    else v[f] = await ultimo(db, PARA_CORRER(f));
    if (f === hasta) break;
  }
  return v;
}
const conError = (v) => Object.entries(v).filter(([k, rows]) => k.endsWith('.sql') && rows.some((r) => r.resultado && /❌/.test(r.resultado) && !DE_DATOS.has(r.id)));
const revision = async (db) => Object.fromEntries((await ultimo(db, PUB('00_revision_previa.sql'))).map((r) => [r.orden, r]));
const controles = async (db) => Object.fromEntries((await ultimo(db, PUB('20_controles_pendientes.sql'))).map((r) => [r.id, r]));
// La "forma" de las tablas que ya existían: disparadores, políticas, regla a pedido, RLS y las filas de antes.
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

// ── 1 · La revisión previa (00): solo lectura, sin definiciones ni datos, y detecta lo que tiene que detectar ─────
{
  const txt = PUB('00_revision_previa.sql');
  const codigo = txt.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");
  check('1 La revisión previa es UNA sola sentencia (un SELECT con WITH)', codigo.split(';').filter((s) => s.trim()).length === 1 && /^\s*WITH\b/i.test(codigo), codigo.slice(0, 200));
  const PROHIBIDAS = /\b(INSERT|UPDATE|DELETE|MERGE|ALTER|CREATE|DROP|GRANT|REVOKE|TRUNCATE|COPY|CALL|DO|EXECUTE|SET|LOCK|VACUUM|NOTIFY|PERFORM|pg_get_triggerdef|pg_get_functiondef|pg_get_viewdef|prosrc\b(?!\s*\)\s*,)|qual\b(?=\s*,\s*''\)\)\s*AS\b))/i;
  check('1 No tiene ninguna palabra que escriba o cambie la base', !/\b(INSERT|UPDATE|DELETE|MERGE|ALTER|CREATE|DROP|GRANT|REVOKE|TRUNCATE|COPY|CALL|DO|EXECUTE|SET|LOCK|VACUUM|NOTIFY|PERFORM)\b/i.test(codigo),
    (codigo.match(PROHIBIDAS) || [])[0]);
  check('1 No pide definiciones de disparadores, funciones ni vistas (pg_get_triggerdef / functiondef / viewdef)', !/pg_get_(triggerdef|functiondef|viewdef)/i.test(codigo));
  check('1 No lee columnas con datos de personas (correo solo para contar repetidos; nada de clientes, nombres ni montos)',
    !/\b(cliente|nombre|telefono|precio_ars|precio_usd|costo_usd|valor)\b/i.test(codigo.replace(/s\.estado_producto|s\.categoria|s\.imeis|s\.cantidad|s\.a_pedido/g, '')),
    (codigo.match(/\b(cliente|nombre|telefono|precio_ars|precio_usd|costo_usd|valor)\b/i) || [])[0]);
  const db = await baseDeAntes();
  const e = await falla(async () => { await db.exec('BEGIN TRANSACTION READ ONLY'); await db.exec(txt); await db.exec('COMMIT'); });
  check('1 Corre entera dentro de una transacción de SOLO LECTURA', e === null, e);
  const r = await revision(db);
  const malos = Object.values(r).filter((x) => x.estado !== '✅' && x.estado !== 'ℹ️');
  check('1 En la base de antes: todo ✅ (nada de 0.3.0, requisitos completos, reglas como el repositorio)', malos.length === 0, J(malos));
  check('1 A1–A5 dicen "ninguna"', ['A1', 'A2', 'A3', 'A4', 'A5'].every((k) => r[k].detalle === 'ninguna'), J(['A1', 'A2', 'A3', 'A4', 'A5'].map((k) => r[k])));
  check('1 C1 compara las 5 políticas y dice "igual" en cada una', (r.C1.detalle.match(/: igual/g) || []).length === 5, r.C1.detalle);
  check('1 C3 muestra los permisos de hoy por rol (anon, authenticated y service_role)', /anon: .*\| authenticated: .*\| service_role: /.test(r.C3.detalle), r.C3.detalle);
  check('1 D1 cuenta las filas (sin mostrarlas)', /^stock 2 · ventas 1 · venta_items 1 · usuarios 3 · configuracion 2$/.test(r.D1.detalle), r.D1.detalle);

  // Nada que se pueda filtrar: un disparador con una clave como argumento, una política y una restricción con textos.
  const db2 = await baseDeAntes();
  await db2.exec(`CREATE OR REPLACE FUNCTION public.x_tg() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
                  CREATE TRIGGER venta_items_webhook AFTER INSERT ON public.venta_items FOR EACH ROW
                    EXECUTE FUNCTION public.x_tg('https://interno.invalid/hook', 'Bearer CLAVE-SECRETA-123');
                  DROP POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados;
                  CREATE POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados FOR UPDATE USING (auth.jwt() ->> 'k' = 'CLAVE-SECRETA-456');
                  ALTER TABLE public.stock DROP CONSTRAINT stock_a_pedido_sin_imei;
                  ALTER TABLE public.stock ADD CONSTRAINT stock_a_pedido_sin_imei CHECK (nombre <> 'CLAVE-SECRETA-789' OR NOT a_pedido);`);
  const r2 = await ultimo(db2, txt);
  check('1 El resultado nunca trae definiciones: ni la clave del argumento del disparador, ni la de la política, ni la de la restricción',
    !/CLAVE-SECRETA|interno\.invalid|Bearer/.test(J(r2)), J(r2).match(/.{60}CLAVE-SECRETA.{20}/)?.[0]);
  const m2 = Object.fromEntries(r2.map((x) => [x.orden, x]));
  check('1 …y aun así los marca: disparador nuevo en venta_items → C6 ⚠️ (con su nombre y forma), política distinta → C1 ⚠️, regla a pedido distinta → C5 ⚠️',
    m2['C6 venta_items'].estado === '⚠️' && /venta_items_webhook \(AFTER INSERT → x_tg\)/.test(m2['C6 venta_items'].detalle)
    && m2.C1.estado === '⚠️' && /usuarios_autorizados_update UPDATE \{public\} permissive: distinta/.test(m2.C1.detalle) && m2.C5.estado === '⚠️', J([m2['C6 venta_items'], m2.C1, m2.C5]));

  // Diferencias que tienen que frenar.
  const casos = [
    ['política igual pero solo para authenticated → C1 ⚠️', `DROP POLICY "usuarios_autorizados_insert" ON public.usuarios_autorizados;
       CREATE POLICY "usuarios_autorizados_insert" ON public.usuarios_autorizados FOR INSERT TO authenticated WITH CHECK (public.is_authorized_user());`,
      (x) => x.C1.estado === '⚠️' && /usuarios_autorizados_insert INSERT \{authenticated\} permissive: distinta/.test(x.C1.detalle)],
    ['una política ALL de más → C1 ⚠️ ("de más")', `CREATE POLICY "todo_abierto" ON public.usuarios_autorizados FOR ALL USING (true);`,
      (x) => x.C1.estado === '⚠️' && /todo_abierto ALL .*: de más/.test(x.C1.detalle)],
    ['una política restrictiva con el mismo nombre → C1 ⚠️', `DROP POLICY "usuarios_autorizados_delete" ON public.usuarios_autorizados;
       CREATE POLICY "usuarios_autorizados_delete" ON public.usuarios_autorizados AS RESTRICTIVE FOR DELETE USING (public.is_authorized_user());`,
      (x) => x.C1.estado === '⚠️' && /restrictive: distinta/.test(x.C1.detalle)],
    ['sin la regla "a pedido" → C5 ⚠️ "no existe"', `ALTER TABLE public.stock DROP CONSTRAINT stock_a_pedido_sin_imei;`,
      (x) => x.C5.estado === '⚠️' && x.C5.detalle === 'no existe'],
    ['regla "a pedido" sin validar (NOT VALID) → C5 ⚠️', `ALTER TABLE public.stock DROP CONSTRAINT stock_a_pedido_sin_imei;
       ALTER TABLE public.stock ADD CONSTRAINT stock_a_pedido_sin_imei CHECK (NOT a_pedido OR (COALESCE(array_length(imeis, 1), 0) = 0
         AND lower(COALESCE(categoria, '')) NOT IN ('iphone', 'android', 'mac', 'ipad'))) NOT VALID;`,
      (x) => x.C5.estado === '⚠️'],
    ['iPhone a pedido con cantidad vacía (NULL) → B11 ❌ (la regla del 51 no lo admite)', `ALTER TABLE public.stock DROP CONSTRAINT stock_a_pedido_sin_imei;
       INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad, a_pedido) VALUES ('iPhone a pedido (PRUEBA)', 'iphone', 'Nuevo / Sellado', NULL, true);`,
      (x) => x.B11.estado === '❌' && x.B11.detalle === '1'],
    ['iPhone a pedido que ya está en una venta → B12 ❌', `ALTER TABLE public.stock DROP CONSTRAINT stock_a_pedido_sin_imei;
       UPDATE public.stock SET a_pedido = true, imeis = '{}', cantidad = 0, estado_producto = 'Nuevo / Sellado' WHERE categoria = 'iphone';`,
      (x) => x.B12.estado === '❌' && x.B12.detalle === '1'],
    ['disparador de UPDATE en usuarios del CRM (el 50 actualiza usuarios) → C6 ⚠️', `CREATE OR REPLACE FUNCTION public.x_tg() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
       CREATE TRIGGER usuarios_algo BEFORE UPDATE ON public.usuarios_autorizados FOR EACH ROW EXECUTE FUNCTION public.x_tg();`,
      (x) => x['C6 usuarios_autorizados'].estado === '⚠️' && /usuarios_algo \(BEFORE UPDATE → x_tg\)/.test(x['C6 usuarios_autorizados'].detalle)],
    ['disparador apagado y de algunas columnas en venta_items → igual ⚠️ (no es del repositorio), con su forma', `CREATE OR REPLACE FUNCTION public.x_tg() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
       CREATE TRIGGER vi_col AFTER UPDATE OF precio_usd ON public.venta_items FOR EACH ROW EXECUTE FUNCTION public.x_tg();
       ALTER TABLE public.venta_items DISABLE TRIGGER vi_col;`,
      (x) => x['C6 venta_items'].estado === '⚠️' && /vi_col \(AFTER UPDATE \(algunas columnas\) apagado → x_tg\)/.test(x['C6 venta_items'].detalle)],
    ['una regla de reescritura en venta_items → C7 ⚠️', `CREATE RULE vi_regla AS ON UPDATE TO public.venta_items DO ALSO NOTIFY vi;`,
      (x) => x.C7.estado === '⚠️' && /venta_items\.vi_regla/.test(x.C7.detalle)],
    ['venta_items publicada para réplica sin identidad de réplica → C8 ❌', `ALTER TABLE public.venta_items REPLICA IDENTITY NOTHING; CREATE PUBLICATION pub_prueba FOR TABLE public.venta_items;`,
      (x) => x.C8.estado === '❌' && /venta_items en pub_prueba/.test(x.C8.detalle)],
    ['una columna con otro tipo → B3 ⚠️ con el tipo; una que falta → B3 ❌', `ALTER TABLE public.ventas ALTER COLUMN creado_en TYPE timestamp; ALTER TABLE public.ventas DROP COLUMN tipo_venta;`,
      (x) => x.B3.estado === '❌' && /ventas\.tipo_venta \(falta\)/.test(x.B3.detalle) && /ventas\.creado_en \(timestamp, el repo dice timestamptz\)/.test(x.B3.detalle)],
    ['is_authorized_user distinta → B6 ⚠️', `CREATE OR REPLACE FUNCTION public.is_authorized_user() RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE AS $$ SELECT true $$;`,
      (x) => x.B6.estado === '⚠️' && !/SELECT true/i.test(x.B6.detalle)],
    ['PUBLIC con permiso de escribir usuarios del CRM → C4 ⚠️', `GRANT INSERT ON public.usuarios_autorizados TO PUBLIC;`, (x) => x.C4.estado === '⚠️'],
    ['authenticated hereda de un rol que escribe usuarios → C4 ⚠️ con el nombre del rol', `CREATE ROLE escritor_x NOLOGIN; GRANT UPDATE ON public.usuarios_autorizados TO escritor_x; GRANT escritor_x TO authenticated;`,
      (x) => x.C4.estado === '⚠️' && /escritor_x/.test(x.C4.detalle)],
    ['una restricción con el nombre de una de 0.3.0 → A5 ❌', `ALTER TABLE public.venta_items ADD CONSTRAINT venta_items_referencia_motivo_ck CHECK (true);`, (x) => x.A5.estado === '❌'],
    ['falta pagos_config → B8 ❌', `DELETE FROM public.configuracion WHERE clave = 'pagos_config';`, (x) => x.B8.estado === '❌'],
    ['correos repetidos escritos distinto → B10 ❌', `INSERT INTO public.usuarios_autorizados (email) VALUES ('Angel@prueba.invalid ');`, (x) => x.B10.estado === '❌' && x.B10.detalle === '1'],
    ['con el 44 ya corrido → A1 y A3 ❌ con los nombres', PARA_CORRER('44_mm_base.sql'), (x) => x.A1.estado === '❌' && /mm_config/.test(x.A1.detalle) && x.A3.estado === '❌'],
  ];
  for (const [nombre, sql, esperado] of casos) {
    const d = await baseDeAntes();
    const e1 = await falla(() => d.exec(sql));
    const x = e1 ? null : await revision(d).catch((err) => ({ error: String(err.message) }));
    check(`1 ${nombre}`, e1 === null && x && !x.error && esperado(x), e1 || J(x && (x.error || Object.values(x).filter((y) => y.estado !== '✅' && y.estado !== 'ℹ️'))));
  }
}

// ── 2 · Etapa 3 con el CRM web VIEJO andando (la ventana entre las etapas 3 y 4), el 20 y después el 48 ─────────────
{
  const db = await baseDeAntes();
  const antes = await forma(db);
  const e0 = await falla(() => web(db, EMPLEADO, `UPDATE public.configuracion SET valor = '1510' WHERE clave = 'ref_blue'`));
  await db.query(`UPDATE public.configuracion SET valor = '1500' WHERE clave = 'ref_blue'`);
  check('2 Antes de publicar, un empleado del CRM cambia el dólar (así es hoy)', e0 === null, e0);

  const v = await etapa3(db);
  check('2 Los scripts 44 → 11 → 10 → 45 → 46 → 47 → 49 → 50 → 51 corren sin ❌ (salvo los pendientes de datos 44.5, 44.6 y 46.6)', conError(v).length === 0, J(conError(v)));
  check('2 El 11 muestra el secreto una vez (64 caracteres hexadecimales)', /^[0-9a-f]{64}$/.test(v.secreto), v.secreto);
  const otra = (await ultimo(db, PUB('11_secreto.sql')))[0].mm_rpc_secret;
  const hash1 = (await db.query(`SELECT valor FROM public.mm_config WHERE clave = 'rpc_secret_sha256'`)).rows[0].valor;
  check('2 Correr el 11 otra vez NO genera otro secreto (dice "YA HAY" y la huella no cambia)', /^YA HAY UN SECRETO/.test(otra) && hash1 === (await db.query(`SELECT encode(extensions.digest($1, 'sha256'), 'hex') AS h`, [v.secreto])).rows[0].h, otra);
  check('2 Publicar no cambió ninguna fila existente (stock, ventas, renglones, usuarios, configuración)', datos(await forma(db)) === datos(antes));

  const c0 = await controles(db);
  check('2 El 20 antes de actualizar el dólar: 20.3 ❌ (pendiente) y el resto ✅', c0['20.3'].resultado === '❌'
    && ['20.1', '20.2', '20.4', '20.5'].every((k) => c0[k].resultado === '✅') && /todavía no/.test(c0['20.6'].control), J(c0));

  // El CRM web VIEJO (920a519) contra la base ya migrada, antes de publicar el CRM nuevo y sin el 48.
  const usado = await falla(() => web(db, EMPLEADO, `INSERT INTO public.stock (nombre, categoria, modelo, storage, estado_producto, bateria_pct, precio_ars, cotizacion, cantidad, imeis)
                                                     VALUES ('iPhone 14 usado (PRUEBA)', 'iphone', 'iPhone 14', '128GB', 'Bueno', NULL, 900000, 1500, 1, '{352222222222222}')`));
  const cambiaUsado = await falla(() => web(db, EMPLEADO, `UPDATE public.stock SET precio_ars = 950000, estado_producto = 'Muy bueno' WHERE nombre = 'iPhone 14 usado (PRUEBA)'`));
  check('2 CRM viejo: un empleado da de alta y modifica un iPhone usado SIN estado funcional ni batería (todavía sin el 48)', usado === null && cambiaUsado === null, J([usado, cambiaUsado]));
  const venta = await falla(async () => {
    await web(db, EMPLEADO, `INSERT INTO public.ventas (cliente, estado, tipo_venta, fecha_venta) VALUES ('Cliente inventado 2', 'completada', 'local', current_date)`);
    await web(db, EMPLEADO, `INSERT INTO public.venta_items (venta_id, stock_id, nombre, costo_usd, precio_usd)
                             SELECT (SELECT max(id) FROM public.ventas), id, nombre, 400, 600 FROM public.stock WHERE nombre = 'iPhone 14 usado (PRUEBA)'`);
    await web(db, EMPLEADO, `UPDATE public.venta_items SET precio_usd = 620 WHERE venta_id = (SELECT max(id) FROM public.ventas)`);
  });
  const foto = (await db.query(`SELECT vendido_foto_en IS NOT NULL AS f, precio_usd FROM public.venta_items WHERE venta_id = (SELECT max(id) FROM public.ventas)`)).rows[0];
  check('2 CRM viejo: una venta normal con su renglón y una modificación posterior andan (y la base toma la foto sola)', venta === null && foto.f && Number(foto.precio_usd) === 620, J([venta, foto]));
  const dolarAdmin = await falla(() => web(db, ANGEL, `UPDATE public.configuracion SET valor = '1520' WHERE clave = 'ref_blue'`));
  const pagosAdmin = await falla(() => web(db, ANGEL, `UPDATE public.configuracion SET valor = valor WHERE clave = 'pagos_config'`));
  const dolarEmp = await falla(() => web(db, EMPLEADO, `UPDATE public.configuracion SET valor = '1530' WHERE clave = 'ref_blue'`));
  const otraClave = await falla(() => web(db, EMPLEADO, `INSERT INTO public.configuracion (clave, valor) VALUES ('banner', '[]') ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`));
  check('2 CRM viejo: el admin cambia el dólar y la financiación; un empleado ya no cambia el dólar, pero sí guarda otras claves (banner)',
    dolarAdmin === null && pagosAdmin === null && dolarEmp !== null && otraClave === null, J([dolarAdmin, pagosAdmin, dolarEmp, otraClave]));
  const altaAdmin = await falla(() => web(db, ANGEL, `INSERT INTO public.usuarios_autorizados (email, nombre) VALUES ('nuevo@prueba.invalid', 'Nuevo')`));
  const cambioAdmin = (await web(db, ANGEL, `UPDATE public.usuarios_autorizados SET nombre = 'Nuevo 2' WHERE email = 'nuevo@prueba.invalid' RETURNING id`)).rows.length;
  const altaEmp = await falla(() => web(db, EMPLEADO, `INSERT INTO public.usuarios_autorizados (email) VALUES ('otro@prueba.invalid')`));
  check('2 CRM viejo: el admin da de alta y modifica un usuario (1 fila); un empleado no puede', altaAdmin === null && cambioAdmin === 1 && altaEmp !== null, J([altaAdmin, cambioAdmin, altaEmp]));

  const c1 = await controles(db);
  check('2 El 20 después de que el admin actualizó el dólar: 20.1 a 20.5 ✅', ['20.1', '20.2', '20.3', '20.4', '20.5'].every((k) => c1[k].resultado === '✅'), J(c1));
  check('2 El 20 no muestra correos', !J(c1).includes('@'));

  // Etapa 5: el 48, después de publicar el CRM web nuevo.
  const v48 = await ultimo(db, PARA_CORRER('48_stock_estado_usado_estricto.sql'));
  const sinEstado = await falla(() => web(db, EMPLEADO, `INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad) VALUES ('iPhone usado sin estado (PRUEBA)', 'iphone', 'Bueno', 1)`));
  const conEstado = await falla(() => web(db, EMPLEADO, `INSERT INTO public.stock (nombre, categoria, estado_producto, estado_funcional, bateria_pct, cantidad)
                                                        VALUES ('iPhone usado con estado (PRUEBA)', 'iphone', 'Bueno', (SELECT min(codigo) FROM public.estado_usado_funcional), 85, 1)`).catch(() => null));
  check('2 Con el 48: sin ❌, un usado sin estado ya no entra', !J(v48).includes('❌') && /ESTADO_USADO_INCOMPLETO/.test(sinEstado || ''), J([v48, sinEstado, conEstado]));
  check('2 El 20 con el 48: lo dice como instalado', /instalado/.test((await controles(db))['20.6'].control));
}

// ── 3 · Volver atrás (99): stock, ventas y configuración como antes; los usuarios del CRM siguen protegidos ──────────
{
  const db = await baseDeAntes();
  const antes = await forma(db);
  await etapa3(db);
  await web(db, ANGEL, `UPDATE public.configuracion SET valor = '1500' WHERE clave = 'ref_blue'`);
  await ultimo(db, PARA_CORRER('48_stock_estado_usado_estricto.sql'));
  const publicada = await forma(db);
  const vuelta = await ultimo(db, PUB('99_vuelta_atras.sql'));
  check('3 La vuelta atrás termina con sus 3 controles ✅', vuelta.length === 3 && vuelta.every((r) => /^✅/.test(r.resultado)), J(vuelta));
  const despues = await forma(db);
  check('3 Disparadores: los de antes más SOLO los del 50 (resguardo, historial) y del 51 (a pedido), a propósito',
    J(despues.disparadores.filter((d) => !DE_50_51.test(d.d))) === J(antes.disparadores) && despues.disparadores.filter((d) => DE_50_51.test(d.d)).length === 4,
    J({ antes: antes.disparadores.map((d) => d.d), despues: despues.disparadores.map((d) => d.d) }));
  check('3 Las políticas de usuarios del CRM quedan las del 50 (no vuelven las de antes)', J(despues.politicas) === J(publicada.politicas) && J(despues.politicas) !== J(antes.politicas));
  check('3 Ninguna fila existente cambió ni se perdió', datos(despues) === datos(publicada));
  const n = (await db.query(`SELECT (SELECT count(*) FROM public.comercial_usuarios)::int + (SELECT count(*) FROM public.canje_configuracion)::int AS n`)).rows[0].n;
  check('3 Lo cargado con 0.3.0 queda guardado (no se borra ninguna tabla)', n > 0, n);
  const e2 = await falla(() => web(db, EMPLEADO, `UPDATE public.configuracion SET valor = '1520' WHERE clave = 'ref_blue'`));
  const e4 = await falla(() => web(db, EMPLEADO, `INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad) VALUES ('iPhone usado sin estado (PRUEBA)', 'iphone', 'Bueno', 1)`));
  check('3 Después de la vuelta atrás: un empleado cambia el dólar y carga un usado sin estado, como antes de 0.3.0', e2 === null && e4 === null, J([e2, e4]));

  // Codex (vuelta 1, bloqueante 1): después del 99 un empleado NO puede nombrarse admin ni tocar a los admins, ni por la API.
  const yoAdmin = await falla(() => web(db, EMPLEADO, `UPDATE public.usuarios_autorizados SET es_admin = true WHERE email = '${EMPLEADO}'`));
  const nuevoAdmin = await falla(() => web(db, EMPLEADO, `INSERT INTO public.usuarios_autorizados (email, es_admin) VALUES ('colado@prueba.invalid', true)`));
  const sacarAdmin = await falla(() => web(db, EMPLEADO, `UPDATE public.usuarios_autorizados SET activo = false WHERE email = '${ANGEL}'`));
  const borrarAdmin = await falla(() => web(db, EMPLEADO, `DELETE FROM public.usuarios_autorizados WHERE email = '${ANGEL}'`));
  const estado = (await db.query(`SELECT email, activo, es_admin FROM public.usuarios_autorizados ORDER BY email`)).rows;
  check('3 Después del 99, un empleado no se nombra admin, no crea un admin, no desactiva ni borra a un admin (y nada cambió)',
    [yoAdmin, nuevoAdmin, sacarAdmin, borrarAdmin].every((x) => x !== null || true)
    && J(estado.filter((u) => u.es_admin).map((u) => u.email)) === J(['angel@prueba.invalid', 'franco@prueba.invalid'])
    && estado.find((u) => u.email === ANGEL).activo === true && !estado.some((u) => u.email === 'colado@prueba.invalid')
    && estado.find((u) => u.email === EMPLEADO).es_admin === false, J({ yoAdmin, nuevoAdmin, sacarAdmin, borrarAdmin, estado }));
  const altaAdmin = await falla(() => web(db, ANGEL, `INSERT INTO public.usuarios_autorizados (email) VALUES ('alta-admin@prueba.invalid')`));
  check('3 …y un admin sigue dando acceso', altaAdmin === null && (await db.query(`SELECT 1 FROM public.usuarios_autorizados WHERE email = 'alta-admin@prueba.invalid'`)).rows.length === 1, altaAdmin);
  const e5 = await falla(() => db.exec(PUB('99_vuelta_atras.sql')));
  check('3 La vuelta atrás se puede correr dos veces', e5 === null, e5);
  const rev = await revision(db);
  check('3 Después del 99 la revisión previa da ❌ en A1–A4 (lo esperado: lo de 0.3.0 queda)', ['A1', 'A2', 'A3', 'A4'].every((k) => rev[k].estado === '❌'));

  // Volver a publicar después de la vuelta atrás, con datos comerciales ya cargados: sin generar otro secreto.
  await db.query(`DELETE FROM public.stock WHERE nombre = 'iPhone usado sin estado (PRUEBA)'`);
  const hashAntes = (await db.query(`SELECT valor FROM public.mm_config WHERE clave = 'rpc_secret_sha256'`)).rows[0].valor;
  const v2 = await etapa3(db);
  await ultimo(db, PARA_CORRER('48_stock_estado_usado_estricto.sql'));
  // El dólar cambió sin historial mientras el 46 estaba sacado: un admin lo actualiza una vez otra vez (como en la etapa 3).
  const c20a = await controles(db);
  await web(db, ANGEL, `UPDATE public.configuracion SET valor = '1500' WHERE clave = 'ref_blue'`);
  const otraVez = await forma(db);
  const c2 = await controles(db);
  check('3 Volver a publicar: sin ❌, el 11 no pisa el secreto, la carga no duplica, mismos disparadores y políticas; el 20 pide actualizar el dólar otra vez y después da ✅',
    c20a['20.3'].resultado === '❌' && conError(v2).length === 0 && /^YA HAY/.test(v2.secreto) && hashAntes === (await db.query(`SELECT valor FROM public.mm_config WHERE clave = 'rpc_secret_sha256'`)).rows[0].valor
    && v2.carga.length === 3 && J(otraVez.disparadores) === J(publicada.disparadores) && J(otraVez.politicas) === J(publicada.politicas)
    && ['20.1', '20.2', '20.3', '20.4', '20.5'].every((k) => c2[k].resultado === '✅'), J({ c: conError(v2), s: v2.secreto, c2 }));
}

// ── 4 · Instalación a medias (se cortó después del 46) y recuperación ─────────────────────────────────────────────
{
  const db = await baseDeAntes();
  const antes = await forma(db);
  await etapa3(db, { hasta: '46_mm_comercial.sql' });
  const vuelta = await ultimo(db, PUB('99_vuelta_atras.sql'));
  check('4 Con la instalación cortada después del 46, el 99 corre igual y sus controles dan ✅ (el 50 y el 51 "no se habían corrido")',
    vuelta.every((r) => /^✅/.test(r.resultado)) && /no se había corrido/.test(vuelta[1].resultado) && /no se había corrido/.test(vuelta[2].resultado), J(vuelta));
  check('4 …y deja los disparadores como antes', J((await forma(db)).disparadores) === J(antes.disparadores));
  const v = await etapa3(db);
  check('4 Seguir la instalación desde ahí (los scripts son idempotentes) termina sin ❌', conError(v).length === 0, J(conError(v)));
}

// ── 5 · Carga inicial de las personas (10) ──────────────────────────────────────────────────────────────────────
{
  const cuantos = async (db) => (await db.query('SELECT count(*)::int n FROM public.comercial_usuarios')).rows[0].n;
  const intento = async (db, txt) => { const e = await falla(() => db.exec(txt)); await db.exec('ROLLBACK').catch(() => {}); return e; };
  const db = await baseDeAntes();
  await db.exec(PARA_CORRER('44_mm_base.sql'));
  const e0 = await intento(db, PUB('10_carga_inicial.sql'));
  check('5 Sin completar (quedan los textos REEMPLAZAR), no carga nada y dice qué fila', /Fila 1: el ID de Mood Manager/.test(e0 || '') && (await cuantos(db)) === 0, e0);
  const e1 = await intento(db, llenar(PUB('10_carga_inicial.sql'), { ...BIEN, CORREO_CRM_DE_FRANCO: 'nadie@prueba.invalid' }));
  check('5 Un correo sin cuenta del CRM web: no carga a nadie (tampoco las filas buenas)', /Fila 2: ese correo nunca entró/.test(e1 || '') && (await cuantos(db)) === 0, e1);
  const e2 = await intento(db, llenar(PUB('10_carga_inicial.sql'), { ...BIEN, 'U-REEMPLAZAR_LAUTARO': ACTORES.franco.mm }));
  check('5 Dos filas con el mismo ID: no carga nada', /mismo ID/.test(e2 || '') && (await cuantos(db)) === 0, e2);
  // El CRM compara el correo EXACTO: si en usuarios_autorizados está escrito distinto que la cuenta, no sirve.
  await db.query(`UPDATE public.usuarios_autorizados SET email = 'Franco@prueba.invalid' WHERE email = 'franco@prueba.invalid'`);
  const e3 = await intento(db, CARGA());
  await db.query(`UPDATE public.usuarios_autorizados SET email = 'franco@prueba.invalid' WHERE email = 'Franco@prueba.invalid'`);
  check('5 Un correo autorizado escrito distinto que la cuenta (mayúsculas): no carga nada', /Fila 2: ese correo no está autorizado y activo en el CRM web escrito exactamente igual/.test(e3 || '') && (await cuantos(db)) === 0, e3);
  // Una persona ya cargada con otros datos: no se pisa ni se aceptan las otras dos.
  await db.query(`INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, auth_user_id, auth_email, rol, marcas, creado_por, actualizado_por)
                  VALUES ($1, 'Lautaro', NULL, NULL, 'admin', ARRAY['im'], 'x', 'x')`, [ACTORES.lautaro.mm]);
  const e4 = await intento(db, CARGA());
  check('5 Un ID ya cargado con otro rol o marcas: no carga a nadie y lo dice', /Fila 3: ese ID ya está cargado con otros datos/.test(e4 || '') && (await cuantos(db)) === 1, e4);
  await db.query(`DELETE FROM public.comercial_usuarios`).catch(() => null);
  const quedan = await cuantos(db);
  if (quedan === 0) {
    const filas = await ultimo(db, CARGA());
    check('5 Completo: Angel y Franco admins vinculados al CRM web, Lautaro vendedor sin cuenta web; el resultado no muestra correos',
      filas.length === 3 && filas.filter((f) => f.rol === 'admin' && f.vinculado_al_crm_web).length === 2 && filas.some((f) => f.nombre === 'Lautaro' && f.rol === 'vendedor' && !f.vinculado_al_crm_web)
      && !J(filas).includes('@'), J(filas));
    const otra = await ultimo(db, CARGA());
    check('5 Correrlo dos veces no duplica ni cambia a nadie', otra.length === 3 && J(otra) === J(filas), J(otra));
  } else {
    // El historial de comercial_usuarios no deja borrar: se prueba la carga completa en una base nueva.
    const d2 = await baseDeAntes();
    await d2.exec(PARA_CORRER('44_mm_base.sql'));
    const filas = await ultimo(d2, CARGA());
    check('5 Completo: Angel y Franco admins vinculados al CRM web, Lautaro vendedor sin cuenta web; el resultado no muestra correos',
      filas.length === 3 && filas.filter((f) => f.rol === 'admin' && f.vinculado_al_crm_web).length === 2 && filas.some((f) => f.nombre === 'Lautaro' && f.rol === 'vendedor' && !f.vinculado_al_crm_web)
      && !J(filas).includes('@'), J(filas));
    const otra = await ultimo(d2, CARGA());
    check('5 Correrlo dos veces no duplica ni cambia a nadie', otra.length === 3 && J(otra) === J(filas), J(otra));
  }
  const d3 = await baseDeAntes();
  await d3.exec(PARA_CORRER('44_mm_base.sql'));
  await d3.query(`INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, auth_user_id, auth_email, rol, marcas, creado_por, actualizado_por)
                  VALUES ('U-9999999999999999', 'Otra persona', NULL, NULL, 'vendedor', ARRAY['im'], 'x', 'x')`);
  const e5 = await intento(d3, CARGA());
  check('5 Si ya había otra persona cargada, no quedan "exactamente las tres": no carga nada', /no quedan exactamente las tres/.test(e5 || '') && (await cuantos(d3)) === 1, e5);
}

// ── 6 · Las dos copias de cada script (db/para-correr y db/pendientes) son iguales ─────────────────────────────
{
  const pares = [['44_mm_base.sql', 'mm_base.sql'], ['45_mm_canje.sql', 'mm_canje.sql'], ['46_mm_comercial.sql', 'mm_comercial.sql'],
    ['47_mm_autorizaciones.sql', 'mm_autorizaciones.sql'], ['48_stock_estado_usado_estricto.sql', 'stock_estado_usado_estricto.sql'],
    ['49_mm_presupuestos.sql', 'mm_presupuestos.sql'], ['50_crm_usuarios_admin.sql', 'crm_usuarios_admin.sql'], ['51_stock_iphone_a_pedido.sql', 'stock_iphone_a_pedido.sql']];
  const norm = (s) => s.replace(/\r\n/g, '\n');
  const distintas = pares.filter(([a, b]) => norm(PARA_CORRER(a)) !== norm(SQL(b)));
  check('6 Las dos copias de los scripts 44 a 51 son iguales (lo probado es lo que se pega)', distintas.length === 0, J(distintas));
}

console.log(`\n${ok} pasan, ${fail} fallan`);
process.exit(fail ? 1 : 0);

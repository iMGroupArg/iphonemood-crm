// Paso 1 SIN la clave de la base real: la FOTO de la estructura (db/entorno-pruebas/foto_estructura.sql, corrida en el SQL
// Editor de Supabase) y su carga en la base de pruebas (armar.mjs foto). Contra dos Postgres reales de esta computadora:
// uno hace de base "real" (con filas que NO se tienen que copiar) y otros de proyecto nuevo de Supabase (vacíos).
//
//   node entorno_pruebas_foto.test.mjs
//
// LÍMITE HONESTO: acá no hay SQL Editor; la consulta se corre con el mismo cliente que usa la herramienta y el CSV se arma
// como lo baja Supabase (comillas solo cuando hacen falta; y otra variante con todo entre comillas).
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ESQUEMA_MINIMO } from './lib/base_mm.mjs';
import { SQL } from './lib/base_meli.mjs';
import {
  sentencias, leerCsv, unirPartes, fotoDeCsv, validarFoto, revisarFoto, compararFotos, consultaFoto, FORMATO_FOTO, EXT_PROHIBIDAS,
} from '../../db/entorno-pruebas/armar.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const HERRAMIENTA = path.resolve(AQUI, '../../db/entorno-pruebas/armar.mjs');
const RAIZ = path.resolve(AQUI, '../..');
let ok = 0, fail = 0;
const check = (n, c, det = '') => { c ? ok++ : fail++; console.log(`${c ? '  ok  ' : ' FALLA'} │ ${n}${c ? '' : '  → ' + String(det).slice(0, 900)}`); };
const md5 = (t) => crypto.createHash('md5').update(t, 'utf8').digest('hex');

// ── La consulta: una sola sentencia SELECT, sin nada que escriba ───────────────────────────────────────────────────────
{
  const sql = consultaFoto();
  const sinComentarios = sql.replace(/--[^\n]*/g, '');
  const sinTextos = sinComentarios.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"])*"/g, '""');
  check('La consulta es UNA sola sentencia (un solo ";", al final)', sinTextos.split(';').length === 2 && /;\s*$/.test(sinTextos));
  check('La consulta empieza con WITH y termina en un SELECT', /^\s*WITH\b/i.test(sinTextos) && /\bSELECT\b[^;]*ORDER BY n;\s*$/i.test(sinTextos));
  const prohibidas = /\b(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|GRANT|REVOKE|TRUNCATE|COPY|CALL|DO|SET|RESET|LOCK|VACUUM|ANALYZE|EXECUTE|PERFORM|COMMENT|SECURITY|REFRESH|NOTIFY|LISTEN|CLUSTER|REINDEX|IMPORT|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|set_config|pg_terminate_backend|pg_cancel_backend|pg_read_file|pg_read_binary_file|pg_ls_dir|lo_import|lo_export|dblink|nextval|setval|currval|pg_advisory|txid_current|pg_sleep|pg_reload_conf|pg_rotate_logfile|pg_switch_wal)\b/i;
  const m = prohibidas.exec(sinTextos);
  check('La consulta no tiene nada que escriba, ejecute o cambie algo (fuera de los textos)', !m, m && m[0]);
  check('La consulta no lee la bóveda, las tareas programadas ni la configuración de la base', !/\b(vault|cron\.|pg_db_role_setting|pg_settings|pg_authid|pg_shadow|pg_user_mapping|decrypted)/i.test(sinComentarios));
  check('La consulta solo lee tablas del catálogo (ninguna FROM/JOIN sobre public.*, auth.*, storage.*)', !/\b(FROM|JOIN)\s+(public|auth|storage|vault|extensions)\./i.test(sinComentarios));
  check('La consulta está en ASCII (se copia y pega sin problemas de acentos)', /^[\x09\x0a\x0d\x20-\x7e]*$/.test(sql));
}

// ── CSV, partes, huella ───────────────────────────────────────────────────────────────────────────────────────────────
{
  const filas = leerCsv('\uFEFFa,b,c\r\n1,"dos, con ""comillas""\ny salto",3\n');
  check('CSV: BOM, comillas dobles, coma y salto de línea dentro de un campo', filas.length === 2 && filas[1][1] === 'dos, con "comillas"\ny salto' && filas[1][2] === '3', JSON.stringify(filas));
  let tiro = null; try { leerCsv('a,b\n1,"sin cerrar'); } catch (e) { tiro = e.message; }
  check('CSV cortado en medio de un texto entre comillas → error', /se cortó/.test(tiro || ''));
  const texto = JSON.stringify({ formato: FORMATO_FOTO, x: 'ñandú 😀' }), h = md5(texto);
  const p = (n, de, c, hh = h) => ({ marca: FORMATO_FOTO, parte: String(n), de: String(de), md5_total: hh, contenido: c });
  const mitad = Math.floor(texto.length / 2);
  check('Partes: se unen en orden aunque lleguen desordenadas, con acentos y emojis', unirPartes([p(2, 2, texto.slice(mitad)), p(1, 2, texto.slice(0, mitad))]).foto.x === 'ñandú 😀');
  const err = (fn) => { try { fn(); return ''; } catch (e) { return e.message; } };
  check('Partes: falta una → error', /faltan partes/.test(err(() => unirPartes([p(1, 2, texto.slice(0, mitad))]))));
  check('Partes: una repetida → error', /repetida/.test(err(() => unirPartes([p(1, 2, texto.slice(0, mitad)), p(1, 2, texto.slice(0, mitad))]))));
  check('Partes: un carácter cambiado → la huella no coincide', /huella md5 no coincide/.test(err(() => unirPartes([p(1, 1, texto.replace('ñandú', 'nandu'))]))));
  check('Partes: de dos fotos distintas → error', /dos fotos/.test(err(() => unirPartes([p(1, 2, 'a'), p(2, 2, 'b', md5('otra'))]))));
  check('Un CSV sin la marca de la consulta → "no es la foto"', /no es la foto|columnas/.test(err(() => fotoDeCsv('a,b\n1,2\n'))));
}

// ── Revisión de credenciales y datos personales ────────────────────────────────────────────────────────────────────────
{
  const conDdl = (ddl) => ({ objetos: [{ clase: 'funcion', nombre: 'public.f()', ddl }], rls: { politicas: [] }, excluidos: [] });
  const casos = [
    ['token JWT', `SELECT 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.abc'`],
    ['clave de Supabase', `SELECT 'sb_secret_abcdefghijklmnop'`],
    ['clave de OpenAI/Anthropic', `SELECT 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz'`],
    ['dirección con clave', `SELECT 'postgresql://postgres:miclave@db.x.supabase.co:5432/postgres'`],
    ['Bearer con token', `SELECT 'Bearer abcdefghijklmnop1234567890'`],
    ['secreto asignado', `v_secret := 'abcdefgh12345678';`],
    ['texto largo al azar', `SELECT 'Zx81kLmQ2pR7sT9uVw3yA5bC6dE0fG4h'`],
    ['hex largo', `SELECT '${'ab12'.repeat(12)}'`],
    ['SET de una variable propia', `ALTER FUNCTION f() SET app.clave TO 'x'`],
  ];
  for (const [n, ddl] of casos) check(`Revisión: detecta ${n}`, revisarFoto(conDdl(ddl)).credenciales.length > 0);
  check('Revisión: detecta un correo y un teléfono', revisarFoto(conDdl(`SELECT 'ana@gmail.com', '+54 9 11 5555-1234'`)).personales.length === 2);
  check('Revisión: la clave leída de la bóveda (no escrita) y "Bearer " || variable NO son credenciales; la llamada y la dirección se informan',
    (() => { const r = revisarFoto(conDdl(`SELECT s.decrypted_secret INTO v_clave FROM vault.decrypted_secrets s WHERE s.name = 'disparador_secret'; SELECT net.http_get(url := 'https://iphonemood.com/api/meli/worker?modo=push', headers := jsonb_build_object('Authorization', 'Bearer ' || v_clave));`));
      return r.credenciales.length === 0 && r.personales.length === 0 && r.llamadas.length === 1 && r.direcciones[0].hosts[0] === 'iphonemood.com'; })());
  // Sin falsos positivos con lo que de verdad hay en la base: los scripts del repo (las funciones de la real salen de acá).
  const dir = path.join(RAIZ, 'db', 'para-correr');
  // Solo lo que viaja en una foto (funciones, vistas, políticas, disparadores, tablas); las filas que cargan los scripts (INSERT) no.
  const objetos = fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).flatMap((x) => sentencias(fs.readFileSync(path.join(dir, x), 'utf8'))
    .map((s) => s.replace(/--[^\n]*/g, '').trim()).filter((s) => /^CREATE (OR REPLACE )?(FUNCTION|PROCEDURE|VIEW|POLICY|TRIGGER|TABLE|INDEX|UNIQUE INDEX)\b/i.test(s))
    .map((s, k) => ({ clase: 'funcion', nombre: `${x} #${k + 1}`, ddl: s })));
  const r = revisarFoto({ objetos, rls: { politicas: [] }, excluidos: [] });
  check(`Revisión: las ${objetos.length} funciones, vistas, políticas, disparadores, tablas e índices de los scripts del repo no dan credenciales ni datos personales`, r.credenciales.length === 0 && r.personales.length === 0, JSON.stringify([...r.credenciales, ...r.personales].slice(0, 10)));
}

// ── Dos Postgres: "real" y "pruebas" ──────────────────────────────────────────────────────────────────────────────────
const SUPABASE_NUEVO = `
  CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions;
  DO $r$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
  END $r$;
  GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
  CREATE SCHEMA IF NOT EXISTS auth;
  CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt() ->> 'sub', '')::uuid $$;
  CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
  CREATE PUBLICATION supabase_realtime;`;
// La estructura de la "real": la misma que usa la prueba del paso con conexión, más lo que la foto tiene que saber copiar.
const estructuraPublic = sentencias(ESQUEMA_MINIMO).filter((x) => !/^(CREATE ROLE|CREATE SCHEMA|GRANT USAGE|ALTER DEFAULT|INSERT|DO )|^CREATE (OR REPLACE )?(FUNCTION|TABLE)( IF NOT EXISTS)? auth\./.test(x.trim()))
  .join('\n') + '\n' + SQL('stock_a_pedido.sql') + `
  CREATE PROCEDURE public.proc_prueba() LANGUAGE sql AS $$ SELECT 1 $$;
  ALTER TABLE public.stock ENABLE ROW LEVEL SECURITY; ALTER TABLE public.cajas ENABLE ROW LEVEL SECURITY; ALTER TABLE public.cajas FORCE ROW LEVEL SECURITY;
  CREATE POLICY stock_leer ON public.stock FOR SELECT TO authenticated USING (public.is_authorized_user());
  ALTER TABLE public.usuarios_autorizados ENABLE ROW LEVEL SECURITY;
  CREATE POLICY "usuarios_autorizados_insert" ON public.usuarios_autorizados FOR INSERT WITH CHECK (public.is_authorized_user());
  CREATE POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados FOR UPDATE USING (public.is_authorized_user());
  CREATE POLICY "usuarios_autorizados_delete" ON public.usuarios_autorizados FOR DELETE USING (public.is_authorized_user());
  CREATE POLICY stock_zona ON public.stock FOR UPDATE TO authenticated USING (categoria <> 'Zona Sur');
  CREATE POLICY cajas_propias ON public.cajas AS RESTRICTIVE FOR ALL TO authenticated USING (auth.jwt() ->> 'email' IS NOT NULL) WITH CHECK (public.is_authorized_user());
  -- Lo que la foto tiene que copiar igual: tipo enum, secuencia con dueño, identidad, columna calculada, intercalación, CHECK,
  -- relación, índice parcial por expresión, función que devuelve filas de una tabla, disparadores (uno apagado), vistas
  -- (una con security_invoker y otra sobre ella), Realtime.
  CREATE TYPE public.color AS ENUM ('rojo', 'verde', 'azul con espacio');
  CREATE SEQUENCE public.folio_seq START 100 INCREMENT 5;
  CREATE TABLE public.extra (id bigint GENERATED ALWAYS AS IDENTITY (START WITH 7) PRIMARY KEY, folio int NOT NULL DEFAULT nextval('public.folio_seq'),
    color public.color DEFAULT 'rojo', nombre text COLLATE "C", total numeric(12,2) CHECK (total >= 0), doble numeric GENERATED ALWAYS AS (total * 2) STORED,
    stock_id uuid REFERENCES public.stock(id) ON DELETE SET NULL, UNIQUE (folio));
  ALTER SEQUENCE public.folio_seq OWNED BY public.extra.folio;
  CREATE TABLE public.con_serial (id serial PRIMARY KEY, x text);
  CREATE INDEX extra_nombre_lower ON public.extra (lower(nombre)) WHERE nombre IS NOT NULL;
  CREATE FUNCTION public.extra_filas() RETURNS SETOF public.extra LANGUAGE sql STABLE AS $$ SELECT * FROM public.extra $$;
  CREATE FUNCTION public.extra_tocar() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$ BEGIN NEW.nombre := coalesce(NEW.nombre, 'x'); RETURN NEW; END $$;
  CREATE TRIGGER extra_tocar BEFORE INSERT ON public.extra FOR EACH ROW EXECUTE FUNCTION public.extra_tocar();
  CREATE TRIGGER extra_apagado BEFORE UPDATE ON public.extra FOR EACH ROW WHEN (OLD.total IS DISTINCT FROM NEW.total) EXECUTE FUNCTION public.extra_tocar();
  ALTER TABLE public.extra DISABLE TRIGGER extra_apagado;
  CREATE VIEW public.extra_vista WITH (security_invoker = true) AS SELECT id, nombre FROM public.extra;
  CREATE VIEW public.extra_vista2 AS SELECT count(*) AS n FROM public.extra_vista;
  -- Como el reloj de la real: llama a iphonemood.com con pg_net (acá no existe; el cuerpo plpgsql no se valida al crearla).
  CREATE FUNCTION public.reloj_llamar() RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    DECLARE v bigint; BEGIN SELECT net.http_get(url := 'https://iphonemood.com/api/meli/worker?modo=push') INTO v; RETURN v; END $$;
  REVOKE ALL ON FUNCTION public.reloj_llamar() FROM PUBLIC;
  -- Un webhook de Supabase con una clave en sus argumentos: NO tiene que viajar en la foto.
  CREATE SCHEMA supabase_functions;
  CREATE FUNCTION supabase_functions.http_request() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
  CREATE TRIGGER webhook_stock AFTER INSERT ON public.stock FOR EACH ROW EXECUTE FUNCTION supabase_functions.http_request('https://abc.supabase.co/functions/v1/x', 'POST', '{"Authorization":"Bearer eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.firmaSecreta"}', '{}', '1000');
  ALTER PUBLICATION supabase_realtime ADD TABLE public.stock;`;

async function levantar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-foto-')); const port = 59000 + Math.floor(Math.random() * 2500);
  const srv = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'x', port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
  await srv.initialise(); await srv.start();
  const c = new pg.Client({ host: '127.0.0.1', port, user: 'postgres', password: 'x', database: 'postgres' }); await c.connect();
  return { srv, dir, port, c, uri: `postgresql://postgres:x@127.0.0.1:${port}/postgres` };
}
// CSV como lo baja Supabase: encabezado y comillas solo cuando hacen falta (o todo entre comillas, la otra forma común).
const campo = (v, todo) => { const s = v == null ? '' : String(v); return todo || /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const aCsv = (rows, todo = false) => ['marca,parte,de,md5_total,contenido', ...rows.map((r) => ['marca', 'parte', 'de', 'md5_total', 'contenido'].map((k) => campo(r[k], todo)).join(','))].join('\r\n') + '\r\n';
// Una foto cambiada a propósito, con su huella recalculada (como si la consulta la hubiera dado así).
const csvDeFoto = (foto) => { const t = JSON.stringify(foto); return aCsv([{ marca: FORMATO_FOTO, parte: 1, de: 1, md5_total: md5(t), contenido: t }]); };

const real = await levantar();
const prueba = await levantar();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'armar-foto-'));
function correr(paso, respuestas, archivoFoto) {
  const r = spawnSync(process.execPath, [HERRAMIENTA, paso], {
    env: { ...process.env, ARMAR_LOCAL: '1', ARMAR_FOTO: archivoFoto || '', ARMAR_RESPUESTAS: respuestas.join('\n') }, encoding: 'utf8', timeout: 180000,
  });
  return { code: r.status, out: String(r.stdout || '') + String(r.stderr || '') };
}
const cuenta = async (c, q) => Number((await c.query(q)).rows[0].n);
const tablasPublic = (c) => cuenta(c, `SELECT count(*) n FROM pg_tables WHERE schemaname='public'`);

try {
  await real.c.query(SUPABASE_NUEVO); await real.c.query(estructuraPublic);
  await real.c.query(`INSERT INTO public.stock (nombre, categoria, cantidad) VALUES ('FILA REAL QUE NO SE COPIA', 'iphone', 1)`);
  await real.c.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('real@real.invalid', true)`);
  await real.c.query(`INSERT INTO public.extra (total, nombre) VALUES (10, 'VENTA REAL')`);
  await real.c.query(`REVOKE ALL ON public.stock FROM anon; REVOKE EXECUTE ON FUNCTION public.is_authorized_user() FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.is_authorized_user() TO authenticated`);
  await real.c.query(`GRANT SELECT (nombre) ON public.stock TO anon; GRANT SELECT ON public.usuarios_autorizados TO authenticated WITH GRANT OPTION;
    REVOKE ALL ON PROCEDURE public.proc_prueba() FROM PUBLIC; GRANT EXECUTE ON PROCEDURE public.proc_prueba() TO service_role`);
  // El SQL Editor de Supabase corre con este search_path.
  await real.c.query(`SET search_path = "$user", public, extensions`);
  await prueba.c.query(SUPABASE_NUEVO);
  await prueba.c.query(`INSERT INTO auth.users (email) VALUES ('angel.prueba@prueba.invalid'), ('empleado.prueba@prueba.invalid')`);

  // La foto, como la daría el SQL Editor de la real.
  const filasFoto = (await real.c.query(consultaFoto())).rows;
  const csv = aCsv(filasFoto), csvTodo = aCsv(filasFoto, true);
  const archivo = path.join(tmp, 'Supabase Snippet foto.csv'); fs.writeFileSync(archivo, csv);
  const { foto } = fotoDeCsv(csv);
  check(`Foto: ${filasFoto.length} parte(s), se arma igual con comillas solo donde hacen falta y con todo entre comillas`, fotoDeCsv(csvTodo).huella === fotoDeCsv(csv).huella);
  check('Foto: válida (stock, sin marca de pruebas, nada que no se sepa copiar)', validarFoto(foto).length === 0, validarFoto(foto).join('; '));
  check('Foto: NINGUNA fila de la real (ni stock, ni usuarios, ni ventas)', !/FILA REAL|real@real\.invalid|VENTA REAL/.test(csv));
  check('Foto: el webhook va SIN su definición (ni la dirección ni la clave)', !/firmaSecreta|abc\.supabase\.co|Bearer eyJ/.test(csv) && foto.excluidos.some((x) => x.nombre === 'public.stock.webhook_stock'));
  check('Foto: no trae el valor actual de ninguna secuencia (cuántas ventas hubo)', !/last_value|is_called/.test(csv));
  const clases = new Set(foto.objetos.map((o) => o.clase));
  check('Foto: trae tipos, secuencias, tablas, funciones, procedimientos, vistas, dueños de secuencias, restricciones, índices, relaciones y disparadores',
    ['tipo', 'secuencia', 'tabla', 'funcion', 'procedimiento', 'vista', 'secuencia_de', 'restriccion', 'indice', 'clave_foranea', 'disparador'].every((k) => clases.has(k)), [...clases].join(','));
  check('Foto: la revisión no encuentra credenciales ni datos personales; informa la llamada del reloj', (() => { const r = revisarFoto(foto); return !r.credenciales.length && !r.personales.length && r.llamadas.some((x) => /reloj_llamar/.test(x.objeto)); })());

  // ── Lo que tiene que FRENAR sin tocar la base de pruebas ──
  const variante = (nombre, cambiar) => { const f = JSON.parse(JSON.stringify(foto)); cambiar(f); const a = path.join(tmp, nombre); fs.writeFileSync(a, csvDeFoto(f)); return a; };
  const cortado = path.join(tmp, 'cortado.csv'); fs.writeFileSync(cortado, csv.slice(0, Math.floor(csv.length * 0.8)) + '"\r\n');
  const cambiado = path.join(tmp, 'cambiado.csv'); fs.writeFileSync(cambiado, csv.replace('public.extra_tocar', 'public.extra_tocaR'));
  let r = correr('foto', [prueba.uri, 'no'], cortado);
  check('Foto cortada al bajarla: FRENA antes de pedir la base de pruebas', r.code === 1 && /no está completa/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-400));
  r = correr('foto', [prueba.uri, 'no'], cambiado);
  check('Foto con un carácter cambiado: FRENA (huella md5)', r.code === 1 && /huella md5 no coincide/.test(r.out), r.out.slice(-400));
  r = correr('foto', [prueba.uri, 'no'], variante('cred.csv', (f) => { f.objetos.find((o) => /^(public\.)?extra_tocar\(\)$/.test(o.nombre)).ddl += `\n-- 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZSJ9.secretito'`; }));
  check('Foto con una clave escrita en una función: FRENA, dice dónde y NO muestra el valor', r.code === 1 && /credenciales o datos personales/.test(r.out) && /extra_tocar\(\)/.test(r.out) && !/secretito|eyJhbGci/.test(r.out), r.out.slice(-500));
  r = correr('foto', [prueba.uri, 'no'], variante('mail.csv', (f) => { f.rls.politicas[0].usando = `(auth.jwt() ->> 'email') = 'duenio@gmail.com'`; }));
  check('Foto con un correo escrito en una política: FRENA y no lo muestra', r.code === 1 && /datos personales/.test(r.out) && !/duenio@gmail/.test(r.out), r.out.slice(-400));
  r = correr('foto', [prueba.uri, 'no'], variante('part.csv', (f) => { f.no_soportado.tablas_particionadas = 1; }));
  check('Foto con algo que no se sabe copiar igual (tabla particionada): FRENA', r.code === 1 && /tablas particionadas/.test(r.out), r.out.slice(-400));
  r = correr('foto', [prueba.uri, 'no'], variante('pruebas.csv', (f) => { f.tiene_marca_pruebas = true; }));
  check('Foto de la base de PRUEBAS (con la marca): FRENA', r.code === 1 && /foto de la de pruebas/.test(r.out), r.out.slice(-400));
  r = correr('foto', [prueba.uri, 'no'], variante('sinstock.csv', (f) => { f.tiene_stock = false; }));
  check('Foto de otra base (sin stock): FRENA', r.code === 1 && /no es la base del CRM/.test(r.out), r.out.slice(-400));
  r = correr('foto', [prueba.uri, 'no'], path.join(tmp, 'no-existe.csv'));
  check('Sin foto: FRENA y dice dónde la busca', r.code === 1 && /no encontré la foto/.test(r.out), r.out.slice(-300));
  // Base de pruebas con una extensión que podría llamar a internet (dblink trae el Postgres de estas pruebas).
  const hayDblink = await cuenta(prueba.c, `SELECT count(*) n FROM pg_available_extensions WHERE name = 'dblink'`);
  if (hayDblink) {
    await prueba.c.query('CREATE EXTENSION dblink');
    r = correr('foto', [prueba.uri, 'no'], archivo);
    check('Base de pruebas con dblink (podría llamar afuera): FRENA y dice cómo apagarla', r.code === 1 && /tiene dblink/.test(r.out) && /Database → Extensions/.test(r.out), r.out.slice(-400));
    await prueba.c.query('DROP EXTENSION dblink');
  } else check('Base de pruebas con dblink: (este Postgres no trae dblink; se prueba con un servidor externo)', true);
  await prueba.c.query(`CREATE FOREIGN DATA WRAPPER fdw_falso; CREATE SERVER srv_falso FOREIGN DATA WRAPPER fdw_falso`);
  r = correr('foto', [prueba.uri, 'no'], archivo);
  check('Base de pruebas con un servidor externo (foreign server): FRENA', r.code === 1 && /servidor\(es\) externo/.test(r.out), r.out.slice(-400));
  await prueba.c.query(`DROP SERVER srv_falso; DROP FOREIGN DATA WRAPPER fdw_falso`);
  check('Nada de lo anterior tocó la base de pruebas', await tablasPublic(prueba.c) === 0);
  check('La lista de extensiones prohibidas incluye pg_net, http, dblink y pg_cron', ['pg_net', 'http', 'dblink', 'pg_cron'].every((x) => EXT_PROHIBIDAS.includes(x)));

  // ── La carga buena ──
  r = correr('foto', [prueba.uri, 'no'], archivo);
  check('Foto: "Estructura copiada", con la integridad de ANTES y de DESPUÉS', r.code === 0 && /Estructura copiada/.test(r.out) && /Integridad de la foto \(ANTES/.test(r.out) && /Integridad DESPUÉS de cargar: la misma consulta/.test(r.out), r.out.slice(-1500));
  check('Foto: informa lo que no se copia (webhook) y la función que llama a internet', /disparador\(es\) que llaman a internet NO se copian: public\.stock\.webhook_stock/.test(r.out) && /reloj_llamar/.test(r.out) && /iphonemood\.com/.test(r.out), r.out.slice(0, 1500));
  check('Foto: permisos y RLS iguales a los de la real', /Permisos de anon, authenticated, service_role y PUBLIC: iguales/.test(r.out) && /Seguridad por filas \(RLS\) y políticas: iguales a las de la real \(3 de \d+ tablas con RLS, 6 políticas\)/.test(r.out), r.out.slice(-1200));
  check('Foto: el archivo NO se borró sin el SI', fs.existsSync(archivo));
  // Comprobación independiente: la misma consulta en las dos bases da los mismos objetos.
  await prueba.c.query(`SET search_path = "$user", public, extensions`);
  const fotoPrueba = unirPartes((await prueba.c.query(consultaFoto())).rows).foto;
  const d = compararFotos(foto, fotoPrueba);
  check('Comprobación aparte: los mismos objetos, idénticos, en la real y en la de pruebas', !d.faltan.length && !d.sobran.length && !d.distintos.length, JSON.stringify(d));
  check('Comprobación aparte: los mismos permisos (por objeto, columna y "puede darlo a otros")', JSON.stringify(fotoPrueba.permisos.filas) === JSON.stringify(foto.permisos.filas));
  check('Comprobación aparte: la misma RLS y las mismas políticas', JSON.stringify(fotoPrueba.rls) === JSON.stringify(foto.rls));
  check('Ninguna fila de la real en la de pruebas', await cuenta(prueba.c, 'SELECT count(*) n FROM public.stock') === 0 && await cuenta(prueba.c, 'SELECT count(*) n FROM public.usuarios_autorizados') === 0 && await cuenta(prueba.c, 'SELECT count(*) n FROM public.extra') === 0);
  check('El disparador apagado sigue apagado; el webhook no existe', await cuenta(prueba.c, `SELECT count(*) n FROM pg_trigger WHERE tgname='extra_apagado' AND tgenabled='D'`) === 1 && await cuenta(prueba.c, `SELECT count(*) n FROM pg_trigger WHERE tgname='webhook_stock'`) === 0);
  let llamo = ''; try { await prueba.c.query('SELECT public.reloj_llamar()'); } catch (e) { llamo = e.message; }
  check('La función que en la real llama a iphonemood.com, en la de pruebas NO puede (no existe pg_net)', /schema "net" does not exist|net\.http_get/.test(llamo), llamo);
  check('Realtime: stock avisa en vivo, como en la real', await cuenta(prueba.c, `SELECT count(*) n FROM pg_publication_tables WHERE pubname='supabase_realtime' AND tablename='stock'`) === 1);
  check('La identidad sigue empezando donde en la real (7), no donde iba la real', (await prueba.c.query(`INSERT INTO public.extra (total) VALUES (1) RETURNING id`)).rows[0].id === '7');
  await prueba.c.query(`DELETE FROM public.extra`);
  check('Marca de base de pruebas, con la huella de la foto, cerrada para anon/authenticated/service_role',
    await cuenta(prueba.c, `SELECT count(*) n FROM public.entorno_pruebas WHERE clave='copiado_de' AND valor = 'foto ${fotoDeCsv(csv).huella}'`) === 1
    && await cuenta(prueba.c, `SELECT count(*) n FROM information_schema.role_table_grants WHERE table_name='entorno_pruebas' AND grantee IN ('anon','authenticated','service_role')`) === 0);
  check('La real no cambió', await cuenta(real.c, `SELECT count(*) n FROM pg_tables WHERE schemaname='public' AND tablename='entorno_pruebas'`) === 0 && await cuenta(real.c, 'SELECT count(*) n FROM public.stock') === 1);
  r = correr('foto', [prueba.uri, 'no'], archivo);
  check('Foto otra vez: FRENA (la base de pruebas ya tiene tablas)', r.code === 1 && /ya tiene/.test(r.out), r.out.slice(-300));

  // El paso siguiente anda sobre la base armada con la foto.
  r = correr('scripts', [prueba.uri, 'angel.prueba@prueba.invalid', 'empleado.prueba@prueba.invalid', 'U-a000000000000001', '']);
  const orden = [...r.out.matchAll(/▸ (\d+)_/g)].map((m) => m[1]).join(',');
  check('Después de la foto, el paso 2 corre 6, 44, 45, 46, 47, 49, 50 y 51; el 50 y el 51 todos ✅', r.code === 0 && orden === '6,44,45,46,47,49,50,51'
    && /50_crm_usuarios_admin\.sql: \d+ controles, todos ✅/.test(r.out) && /51_stock_iphone_a_pedido\.sql: \d+ controles, todos ✅/.test(r.out), `${orden} · ${r.out.slice(-800)}`);

  // Borrar la foto al final, con SI (en una copia).
  const copia = path.join(tmp, 'copia.csv'); fs.copyFileSync(archivo, copia);
  const otra = await levantar();
  try {
    await otra.c.query(SUPABASE_NUEVO);
    r = correr('foto', [otra.uri, 'SI'], copia);
    check('Con SI al final, la foto se borra de la carpeta', r.code === 0 && /Foto borrada/.test(r.out) && !fs.existsSync(copia), r.out.slice(-400));
  } finally { await otra.c.end().catch(() => {}); await otra.srv.stop().catch(() => {}); fs.rmSync(otra.dir, { recursive: true, force: true }); }

  r = correr('consulta', []);
  check('"consulta" muestra la misma consulta (en Windows la copia al portapapeles)', r.code === 0 && r.out.includes('MOOD MANAGER 0.3.0 - FOTO DE LA ESTRUCTURA'), r.out.slice(0, 300));
} finally {
  for (const x of [real, prueba]) { await x.c.end().catch(() => {}); await x.srv.stop().catch(() => {}); fs.rmSync(x.dir, { recursive: true, force: true }); }
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${ok} pasan, ${fail} fallan`);
process.exit(fail ? 1 : 0);

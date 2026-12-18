// Paso 1 SIN la clave de la base real: la FOTO de la estructura (db/entorno-pruebas/foto_estructura.sql, corrida en el SQL
// Editor de Supabase) y su carga en la base de pruebas (armar.mjs foto). Contra Postgres reales de esta computadora: uno hace
// de base "real" (con filas que NO se tienen que copiar) y otros de proyecto nuevo de Supabase (vacíos).
//
//   node entorno_pruebas_foto.test.mjs
//
// LÍMITE HONESTO: acá no hay SQL Editor; la consulta se corre con el mismo cliente que usa la herramienta y el CSV se arma
// como lo baja Supabase (Papa Parse: comillas solo cuando hacen falta; y otra variante con todo entre comillas). El Postgres
// de estas pruebas es el 18.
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
  sentencias, leerCsv, unirPartes, fotoDeCsv, validarFoto, revisarFoto, compararFotos, consultaFoto, patronesFoto, sanear, otrosDuenos,
  FORMATO_FOTO, EXT_PROHIBIDAS, EXT_PERMITIDAS,
} from '../../db/entorno-pruebas/armar.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const HERRAMIENTA = path.resolve(AQUI, '../../db/entorno-pruebas/armar.mjs');
const RAIZ = path.resolve(AQUI, '../..');
let ok = 0, fail = 0;
const check = (n, c, det = '') => { c ? ok++ : fail++; console.log(`${c ? '  ok  ' : ' FALLA'} │ ${n}${c ? '' : '  → ' + String(det).slice(0, 900)}`); };
const md5 = (t) => crypto.createHash('md5').update(t, 'utf8').digest('hex');
const err = (fn) => { try { fn(); return ''; } catch (e) { return e.message; } };

// ── La consulta: una sola sentencia SELECT, sin nada que escriba ───────────────────────────────────────────────────────
const SQL_FOTO = consultaFoto();
{
  // Lector simple de SQL: comentarios (--), textos ('...' con '') e identificadores ("..."), en orden (un "--" dentro de un texto es texto).
  const leer = (s) => { let sc = '', st = '', i = 0;
    while (i < s.length) {
      if (s.startsWith('--', i)) { const f = s.indexOf('\n', i); i = f < 0 ? s.length : f; continue; }
      if (s[i] === "'") { let j = i + 1; for (;;) { if (j >= s.length) throw new Error('texto sin cerrar'); if (s[j] === "'") { if (s[j + 1] === "'") { j += 2; continue; } break; } j++; }
        sc += s.slice(i, j + 1); st += "''"; i = j + 1; continue; }
      if (s[i] === '"') { const j = s.indexOf('"', i + 1); sc += s.slice(i, j + 1); st += '""'; i = j + 1; continue; }
      sc += s[i]; st += s[i]; i++;
    }
    return { sinComentarios: sc, sinTextos: st }; };
  const { sinComentarios, sinTextos } = leer(SQL_FOTO);
  check('La consulta es UNA sola sentencia (un solo ";", al final)', sinTextos.split(';').length === 2 && /;\s*$/.test(sinTextos));
  check('La consulta empieza con WITH y termina en un SELECT ordenado', /^\s*WITH\b/i.test(sinTextos) && /ORDER BY 2;\s*$/i.test(sinTextos));
  const prohibidas = /\b(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|GRANT|REVOKE|TRUNCATE|COPY|CALL|DO|SET|RESET|LOCK|VACUUM|ANALYZE|EXECUTE|PERFORM|COMMENT|SECURITY|REFRESH|NOTIFY|LISTEN|CLUSTER|REINDEX|IMPORT|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|set_config|pg_terminate_backend|pg_cancel_backend|pg_read_file|pg_read_binary_file|pg_ls_dir|lo_import|lo_export|dblink|nextval|setval|currval|pg_advisory\w*|txid_current|pg_sleep|pg_reload_conf|pg_rotate_logfile|pg_switch_wal|pg_notify)\b/i;
  const m = prohibidas.exec(sinTextos);
  check('La consulta no tiene nada que escriba, ejecute o cambie algo (fuera de los textos)', !m, m && m[0]);
  check('La consulta no lee la bóveda, las tareas programadas ni la configuración de la base', !/\b(vault|cron\.job|pg_db_role_setting|pg_settings|pg_authid|pg_shadow|pg_user_mapping|decrypted)/i.test(sinTextos));
  check('La consulta solo lee tablas del catálogo (ninguna FROM/JOIN sobre public.*, auth.*, storage.*, vault.*)', !/\b(FROM|JOIN)\s+(public|auth|storage|vault|extensions|cron)\./i.test(sinTextos));
  check('La consulta está en ASCII (se copia y pega sin problemas de acentos)', /^[\x09\x0a\x0d\x20-\x7e]*$/.test(SQL_FOTO));
  check('La lista de patrones se lee de la consulta (una sola fuente para la consulta y la herramienta)', patronesFoto().length >= 18);
}

// ── CSV estricto, partes, huella ──────────────────────────────────────────────────────────────────────────────────────
{
  const filas = leerCsv('\uFEFFa,b,c\r\n1,"dos, con ""comillas""\ny salto",3\n');
  check('CSV: BOM, comillas dobles, coma y salto de línea dentro de un campo', filas.length === 2 && filas[1][1] === 'dos, con "comillas"\ny salto' && filas[1][2] === '3', JSON.stringify(filas));
  check('CSV cortado en medio de un texto entre comillas → error', /se cortó/.test(err(() => leerCsv('a,b\n1,"sin cerrar'))));
  check('CSV con comillas en medio de un campo → error (Codex H12)', /en medio de un campo/.test(err(() => leerCsv('a,b\n1,ab"c"\n'))));
  check('CSV con texto pegado después de unas comillas de cierre → error (Codex H12)', /pegado/.test(err(() => leerCsv('a,b\n1,"ab"c\n'))));
  const texto = JSON.stringify({ formato: FORMATO_FOTO, x: 'ñandú 😀' }), h = md5(texto);
  const p = (n, de, c, hh = h) => ({ marca: FORMATO_FOTO, parte: String(n), de: String(de), md5_total: hh, contenido: c });
  const mitad = Math.floor(texto.length / 2);
  check('Partes: se unen en orden aunque lleguen desordenadas, con acentos y emojis', unirPartes([p(2, 2, texto.slice(mitad)), p(1, 2, texto.slice(0, mitad))]).foto.x === 'ñandú 😀');
  check('Partes: falta una → error', /faltan partes/.test(err(() => unirPartes([p(1, 2, texto.slice(0, mitad))]))));
  check('Partes: una repetida → error', /repetida/.test(err(() => unirPartes([p(1, 2, texto.slice(0, mitad)), p(1, 2, texto.slice(0, mitad))]))));
  check('Partes: un carácter cambiado → la huella no coincide', /huella md5 no coincide/.test(err(() => unirPartes([p(1, 1, texto.replace('ñandú', 'nandu'))]))));
  check('Partes: de dos fotos distintas → error', /dos fotos/.test(err(() => unirPartes([p(1, 2, 'a'), p(2, 2, 'b', md5('otra'))]))));
  check('Partes: una fila de otra cosa mezclada → error (Codex H12)', /no son de esta foto/.test(err(() => unirPartes([p(1, 1, texto), { ...p(1, 1, texto), marca: 'otra' }]))));
  const cab = 'marca,parte,de,md5_total,contenido\r\n';
  check('CSV sin las columnas exactas → error', /exactamente las columnas/.test(err(() => fotoDeCsv('a,b\n1,2\n'))));
  check('CSV con una columna de más en una fila → error (Codex H12)', /otra cantidad de columnas/.test(err(() => fotoDeCsv(`${cab}${FORMATO_FOTO},1,1,${h},"x",extra\r\n`))));
  const rech = fotoDeCsvRechazo();
  function fotoDeCsvRechazo() { try { fotoDeCsv(`${cab}mm-foto-RECHAZADA,1,1,,"[{""clase"":""funcion"",""nombre"":""f()"",""que"":""token JWT""}]"\r\n`); return null; } catch (e) { return e; } }
  check('Una foto rechazada por la consulta: se informa la lista (nombres y qué parece), sin valores', rech && rech.rechazada && rech.rechazada[0] === 'funcion f() (token JWT)', rech && rech.message);
}

// ── Revisión: casos, sin falsos positivos con la base real, y la misma respuesta en la consulta (PostgreSQL) y acá ─────
const conDdl = (ddl) => ({ objetos: [{ clase: 'funcion', nombre: 'public.f()', ddl }], rls: { politicas: [] }, excluidos: [] });
const CASOS = [
  ['token JWT', `SELECT 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.abc'`],
  ['clave de Supabase', `SELECT 'sb_secret_abcdefghijklmnop'`],
  ['clave de OpenAI/Anthropic', `SELECT 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz'`],
  ['dirección con clave', `SELECT 'postgresql://postgres:miclave@db.x.supabase.co:5432/postgres'`],
  ['Bearer con token', `SELECT 'Bearer abcdefghijklmnop1234567890'`],
  ['secreto asignado', `v_secret := 'abcdefgh12345678';`],
  ['texto largo al azar', `SELECT 'Zx81kLmQ2pR7sT9uVw3yA5bC6dE0fG4h'`],
  ['hex largo', `SELECT '${'ab12'.repeat(12)}'`],
  ['SET de una variable propia', `ALTER FUNCTION f() SET app.clave TO 'x'`],
  // Los siete que la revisión de Codex encontró sin detectar (H2), con valores inventados:
  ['clave en un constructor JSON (Codex H2)', `SELECT jsonb_build_object('apikey','ejemplo12345')`],
  ['clave dentro de un JSON (Codex H2)', `SELECT '{"x-api-key":"ejemplo12345"}'`],
  ['clave en una cadena de conexión libpq (Codex H2)', `SELECT 'host=example.invalid user=test password=ejemplo12345'`],
  ['clave en una variable declarada con tipo (Codex H2)', `DECLARE v_token text := 'ejemplo12345';`],
  ['token en una dirección web (Codex H2)', `SELECT 'https://example.invalid/webhook?token=ejemplo12345'`],
  ['configuración con varios puntos (Codex H2)', `SET "app.settings.api_key" TO 'ejemplo12345'`],
  ['función que instala una extensión', `EXECUTE 'CREATE EXTENSION pg_net'`],
];
const PERSONALES = [
  ['correo', `SELECT 'ana@gmail.com'`], ['teléfono internacional', `SELECT '+54 9 11 5555-1234'`],
  ['teléfono local (Codex H2)', `SELECT '11 5555-1234'`], ['CUIT', `SELECT '20-12345678-9'`], ['DNI', `SELECT '12.345.678'`],
];
const NEGATIVO_RELOJ = `SELECT s.decrypted_secret INTO v_clave FROM vault.decrypted_secrets s WHERE s.name = 'disparador_secret'; SELECT net.http_get(url := 'https://iphonemood.com/api/meli/worker?modo=push', headers := jsonb_build_object('Authorization', 'Bearer ' || v_clave));`;
for (const [n, ddl] of CASOS) check(`Revisión: detecta ${n}`, revisarFoto(conDdl(ddl)).credenciales.length > 0);
for (const [n, ddl] of PERSONALES) check(`Revisión: detecta un dato personal (${n})`, revisarFoto(conDdl(ddl)).personales.length > 0);
check('Revisión: la clave leída de la bóveda (no escrita) y "Bearer " || variable NO son credenciales; la llamada y la dirección se informan',
  (() => { const r = revisarFoto(conDdl(NEGATIVO_RELOJ)); return r.credenciales.length === 0 && r.personales.length === 0 && r.llamadas.length === 1 && r.direcciones[0].hosts[0] === 'iphonemood.com'; })());
// Lo que viaja en una foto (funciones, vistas, políticas, disparadores, tablas e índices) de los scripts del repo, sin comentarios.
const dirScripts = path.join(RAIZ, 'db', 'para-correr');
const DEL_REPO = fs.readdirSync(dirScripts).filter((x) => x.endsWith('.sql')).flatMap((x) => sentencias(fs.readFileSync(path.join(dirScripts, x), 'utf8'))
  .map((s) => s.replace(/--[^\n]*/g, '').trim()).filter((s) => /^CREATE (OR REPLACE )?(FUNCTION|PROCEDURE|VIEW|POLICY|TRIGGER|TABLE|INDEX|UNIQUE INDEX)\b/i.test(s))
  .map((s, k) => ({ clase: 'funcion', nombre: `${x} #${k + 1}`, ddl: s })));
{
  const r = revisarFoto({ objetos: DEL_REPO, rls: { politicas: [] }, excluidos: [] });
  check(`Revisión: las ${DEL_REPO.length} funciones, vistas, políticas, disparadores, tablas e índices de los scripts del repo no dan credenciales ni datos personales`, r.credenciales.length === 0 && r.personales.length === 0, JSON.stringify([...r.credenciales, ...r.personales].slice(0, 10)));
  const s = sanear(`valor inválido "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZSJ9.abc" para ana@gmail.com`);
  check('Mensajes de error: sin credenciales ni correos (Codex H6)', !/eyJhbGci|ana@gmail/.test(s) && /\*\*\*/.test(s), s);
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
  -- Una vista que necesita la clave primaria para su GROUP BY (Codex H9) y una tabla con REPLICA IDENTITY FULL (H8).
  CREATE VIEW public.extra_agrupada AS SELECT e.id, e.nombre, count(*) AS n FROM public.extra e GROUP BY e.id;
  ALTER TABLE public.con_serial REPLICA IDENTITY FULL;
  -- Un disparador que llama a internet a traves de una funcion PROPIA (H4): su definicion y sus argumentos no viajan.
  CREATE FUNCTION public.avisar_afuera() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM net.http_post(url := TG_ARGV[0]); RETURN NEW; END $$;
  CREATE TRIGGER avisar_afuera AFTER INSERT ON public.con_serial FOR EACH ROW EXECUTE FUNCTION public.avisar_afuera('https://hook-indirecto.example.invalid/x');
  ALTER PUBLICATION supabase_realtime ADD TABLE public.stock;`;

async function levantar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-foto-')); const port = 56000 + Math.floor(Math.random() * 5000);
  const srv = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'x', port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
  await srv.initialise(); await srv.start();
  const c = new pg.Client({ host: '127.0.0.1', port, user: 'postgres', password: 'x', database: 'postgres' }); await c.connect();
  return { srv, dir, port, c, uri: `postgresql://postgres:x@127.0.0.1:${port}/postgres` };
}
const apagar = async (x) => { await x.c.end().catch(() => {}); await x.srv.stop().catch(() => {}); fs.rmSync(x.dir, { recursive: true, force: true }); };
// CSV como lo baja Supabase: encabezado y comillas solo cuando hacen falta (o todo entre comillas, la otra forma común).
const campo = (v, todo) => { const s = v == null ? '' : String(v); return todo || /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const aCsv = (rows, todo = false) => ['marca,parte,de,md5_total,contenido', ...rows.map((r) => ['marca', 'parte', 'de', 'md5_total', 'contenido'].map((k) => campo(r[k], todo)).join(','))].join('\r\n') + '\r\n';
// Una foto cambiada a propósito, con su huella recalculada (como si alguien la hubiera cambiado en la carpeta).
const csvDeFoto = (foto) => { const t = JSON.stringify(foto); return { csv: aCsv([{ marca: FORMATO_FOTO, parte: 1, de: 1, md5_total: md5(t), contenido: t }]), h8: md5(t).slice(0, 8) }; };

const real = await levantar();
const prueba = await levantar();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'armar-foto-'));
function correr(paso, respuestas, archivoFoto) {
  const r = spawnSync(process.execPath, [HERRAMIENTA, paso], {
    env: { ...process.env, ARMAR_LOCAL: '1', ARMAR_FOTO: archivoFoto || '', ARMAR_RESPUESTAS: respuestas.join('\n') }, encoding: 'utf8', timeout: 240000,
  });
  return { code: r.status, out: String(r.stdout || '') + String(r.stderr || '') };
}
const cuenta = async (c, q) => Number((await c.query(q)).rows[0].n);
const tablasPublic = (c) => cuenta(c, `SELECT count(*) n FROM pg_tables WHERE schemaname='public'`);
const fotoDe = async (c) => (await c.query(SQL_FOTO)).rows;

try {
  // ── La misma revisión en PostgreSQL (la que corre la consulta) y acá: mismos aciertos en todos los textos ──
  {
    const bloque = SQL_FOTO.slice(SQL_FOTO.indexOf('-- PATRONES-INICIO'), SQL_FOTO.indexOf('-- PATRONES-FIN')).split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
    const textos = [...CASOS.map((x) => x[1]), ...PERSONALES.map((x) => x[1]), NEGATIVO_RELOJ, ...DEL_REPO.map((o) => o.ddl)];
    const { rows } = await real.c.query(`SELECT t.n::int AS n, pt.tipo FROM unnest($1::text[]) WITH ORDINALITY AS t(x, n)
      JOIN (VALUES ${bloque}) AS pt(categoria, tipo, re, i) ON CASE WHEN pt.i THEN t.x ~* pt.re ELSE t.x ~ pt.re END`, [textos]);
    const enPg = new Set(rows.map((r) => `${r.n} ${r.tipo}`));
    const enJs = new Set(textos.flatMap((t, k) => patronesFoto().filter((p) => p.re.test(t)).map((p) => `${k + 1} ${p.tipo}`)));
    const solo = [...enPg].filter((x) => !enJs.has(x)).concat([...enJs].filter((x) => !enPg.has(x)).map((x) => 'js ' + x));
    check(`Revisión: PostgreSQL y la herramienta dan exactamente lo mismo en ${textos.length} textos (casos, negativos y scripts del repo)`, solo.length === 0, solo.slice(0, 8).join('; '));
  }

  await real.c.query(SUPABASE_NUEVO); await real.c.query(estructuraPublic);
  await real.c.query(`INSERT INTO public.stock (nombre, categoria, cantidad) VALUES ('FILA REAL QUE NO SE COPIA', 'iphone', 1)`);
  await real.c.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('real@real.invalid', true)`);
  await real.c.query(`INSERT INTO public.extra (total, nombre) VALUES (10, 'VENTA REAL')`);
  await real.c.query(`REVOKE ALL ON public.stock FROM anon; REVOKE EXECUTE ON FUNCTION public.is_authorized_user() FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.is_authorized_user() TO authenticated`);
  await real.c.query(`GRANT SELECT (nombre) ON public.stock TO anon; GRANT SELECT ON public.usuarios_autorizados TO authenticated WITH GRANT OPTION;
    REVOKE ALL ON PROCEDURE public.proc_prueba() FROM PUBLIC; GRANT EXECUTE ON PROCEDURE public.proc_prueba() TO service_role;
    REVOKE USAGE ON TYPE public.color FROM PUBLIC; GRANT USAGE ON TYPE public.color TO authenticated`);
  // El SQL Editor de Supabase corre con este search_path.
  await real.c.query(`SET search_path = "$user", public, extensions`);
  await prueba.c.query(SUPABASE_NUEVO);
  await prueba.c.query(`INSERT INTO auth.users (email) VALUES ('angel.prueba@prueba.invalid'), ('empleado.prueba@prueba.invalid')`);

  // ── La consulta misma rechaza (sin entregar nada) lo sospechoso ──
  await real.c.query(`CREATE FUNCTION public.con_clave() RETURNS text LANGUAGE sql AS $c$ SELECT jsonb_build_object('apikey','ejemplo12345')::text $c$;
    CREATE FUNCTION public.con_config() RETURNS int LANGUAGE sql SET app.settings.algo = 'x' AS $c$ SELECT 1 $c$`);
  let filas = await fotoDe(real.c);
  check('La consulta, con una clave escrita en una función: NO entrega la foto, solo "mm-foto-RECHAZADA" con el nombre y qué parece (Codex H1)',
    filas.length === 1 && filas[0].marca === 'mm-foto-RECHAZADA' && /con_clave\(\)/.test(filas[0].contenido) && /JSON/.test(filas[0].contenido) && !/ejemplo12345/.test(JSON.stringify(filas)), JSON.stringify(filas).slice(0, 400));
  check('La consulta rechaza una configuración propia de función fuera de la lista (solo dice el nombre del parámetro) (Codex H1)', /con_config\(\).*configuracion propia de la funcion \(app\.settings\.algo\)/.test(filas[0].contenido) && !/'x'/.test(filas[0].contenido), filas[0].contenido);
  const rechazada = path.join(tmp, 'rechazada.csv'); fs.writeFileSync(rechazada, aCsv(filas));
  let r = correr('foto', ['no'], rechazada);
  check('La herramienta con la foto rechazada: muestra la lista, ofrece borrarla y FRENA sin pedir la base', r.code === 1 && /NO entregó la foto/.test(r.out) && /con_clave\(\)/.test(r.out) && /Borro la foto/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-600));
  await real.c.query(`DROP FUNCTION public.con_clave(); DROP FUNCTION public.con_config()`);

  // ── Lo que la consulta marca como "no soportado" ──
  await real.c.query(`CREATE UNLOGGED SEQUENCE public.sec_sin_log; CREATE VIEW public.vista_con_default AS SELECT id, nombre FROM public.extra; ALTER VIEW public.vista_con_default ALTER COLUMN nombre SET DEFAULT 'x'`);
  let ns = unirPartes(await fotoDe(real.c)).foto.no_soportado;
  check('La consulta marca una secuencia UNLOGGED y una vista con valor por defecto como "no soportado" (Codex H8)', ns.secuencias_unlogged === 1 && ns.vistas_con_valores_por_defecto === 1, JSON.stringify(ns));
  await real.c.query(`DROP SEQUENCE public.sec_sin_log; DROP VIEW public.vista_con_default`);

  // ── Un objeto de otro dueño (por ejemplo una función SECURITY DEFINER): frena (Codex H7) ──
  await real.c.query(`CREATE ROLE otro_dueno NOLOGIN; CREATE FUNCTION public.de_otro() RETURNS int LANGUAGE sql SECURITY DEFINER AS $c$ SELECT 1 $c$; ALTER FUNCTION public.de_otro() OWNER TO otro_dueno`);
  const fotoOtro = unirPartes(await fotoDe(real.c));
  check('La foto dice el dueño de cada objeto; uno de otro dueño aparece', otrosDuenos(fotoOtro.foto).some((x) => /de_otro\(\) \(de otro_dueno\)/.test(x)));
  const archOtro = path.join(tmp, 'otro.csv'); fs.writeFileSync(archOtro, aCsv(await fotoDe(real.c)));
  r = correr('foto', [fotoOtro.huella.slice(0, 8), prueba.uri, 'no'], archOtro);
  check('Con un objeto de otro dueño: FRENA antes de pedir la base de pruebas', r.code === 1 && /otro dueño/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-400));
  await real.c.query(`DROP FUNCTION public.de_otro(); DROP ROLE otro_dueno`);

  // ── La foto buena, como la daría el SQL Editor de la real ──
  const filasFoto = await fotoDe(real.c);
  const csv = aCsv(filasFoto), csvTodo = aCsv(filasFoto, true);
  const archivo = path.join(tmp, 'Supabase Snippet foto.csv'); fs.writeFileSync(archivo, csv);
  const F = fotoDeCsv(csv); const { foto } = F; const H8 = F.huella.slice(0, 8);
  check(`Foto: ${filasFoto.length} parte(s), se arma igual con comillas solo donde hacen falta y con todo entre comillas`, fotoDeCsv(csvTodo).huella === F.huella);
  check('Foto: válida (formato estricto, stock, sin marca de pruebas, nada que no se sepa copiar)', validarFoto(foto).length === 0, validarFoto(foto).join('; '));
  check('Foto: NINGUNA fila de la real (ni stock, ni usuarios, ni ventas)', !/FILA REAL|real@real\.invalid|VENTA REAL/.test(csv));
  check('Foto: el webhook va SIN su definición (ni la dirección ni la clave)', !/firmaSecreta|abc\.supabase\.co|Bearer eyJ/.test(csv) && foto.excluidos.some((x) => x.nombre === 'public.stock.webhook_stock'));
  check('Foto: el disparador que llama a internet por una función PROPIA tampoco viaja (ni sus argumentos) (Codex H4)', !/hook-indirecto/.test(csv) && foto.excluidos.some((x) => x.nombre === 'public.con_serial.avisar_afuera'));
  check('Foto: no trae el valor actual de ninguna secuencia (cuántas ventas hubo)', !/last_value|is_called/.test(csv));
  const clases = new Set(foto.objetos.map((o) => o.clase));
  check('Foto: trae tipos, secuencias, tablas, funciones, procedimientos, vistas, dueños de secuencias, restricciones, índices, identidad de réplica, relaciones y disparadores',
    ['tipo', 'secuencia', 'tabla', 'funcion', 'procedimiento', 'vista', 'secuencia_de', 'restriccion', 'indice', 'identidad_replica', 'clave_foranea', 'disparador'].every((k) => clases.has(k)), [...clases].join(','));
  check('Foto: el estado del disparador apagado va aparte de su definición (Codex H3)', foto.objetos.some((o) => o.nombre === 'public.extra.extra_apagado' && o.estado === 'D' && !/ALTER TABLE/.test(o.ddl)));
  check('Foto: la revisión no encuentra credenciales ni datos personales; informa la llamada del reloj', (() => { const x = revisarFoto(foto); return !x.credenciales.length && !x.personales.length && x.llamadas.some((y) => /reloj_llamar/.test(y.objeto)); })());

  // ── Lo que tiene que FRENAR sin tocar la base de pruebas ──
  const variante = (nombre, cambiar) => { const f = JSON.parse(JSON.stringify(foto)); cambiar(f); const v = csvDeFoto(f); const a = path.join(tmp, nombre); fs.writeFileSync(a, v.csv); return { a, h8: v.h8 }; };
  const cortado = path.join(tmp, 'cortado.csv'); fs.writeFileSync(cortado, csv.slice(0, Math.floor(csv.length * 0.8)) + '"\r\n');
  const cambiado = path.join(tmp, 'cambiado.csv'); fs.writeFileSync(cambiado, csv.replace('extra_tocar', 'extra_tocaR'));
  r = correr('foto', [H8, prueba.uri, 'no'], cortado);
  check('Foto cortada al bajarla: FRENA antes de pedir la base de pruebas', r.code === 1 && /no está completa/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-400));
  r = correr('foto', [H8, prueba.uri, 'no'], cambiado);
  check('Foto con un carácter cambiado: FRENA (huella md5)', r.code === 1 && /huella md5 no coincide/.test(r.out), r.out.slice(-400));
  let v = variante('otra-huella.csv', (f) => { f.version_texto += ' '; });
  r = correr('foto', [H8, prueba.uri, 'no'], v.a);
  check('Foto cambiada con su huella recalculada: FRENA porque no coincide con lo que se vio en el SQL Editor (Codex H3)', r.code === 1 && /no coincide con la del SQL Editor/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-400));
  v = variante('dos-sentencias.csv', (f) => { f.objetos.find((o) => o.clase === 'tabla').ddl += '; DROP TABLE public.stock'; });
  r = correr('foto', [v.h8, prueba.uri, 'no'], v.a);
  check('Foto con una sentencia de más escondida en una definición: FRENA antes de tocar ninguna base (Codex H3)', r.code === 1 && /no es UNA sentencia del tipo que corresponde/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-400));
  v = variante('otra-clase.csv', (f) => { f.objetos.find((o) => o.clase === 'indice').ddl = 'GRANT ALL ON public.stock TO anon'; });
  r = correr('foto', [v.h8, prueba.uri, 'no'], v.a);
  check('Foto con un GRANT disfrazado de índice: FRENA (Codex H3)', r.code === 1 && /no es UNA sentencia del tipo que corresponde/.test(r.out), r.out.slice(-400));
  v = variante('repetido.csv', (f) => { f.objetos.push({ ...f.objetos[0] }); });
  r = correr('foto', [v.h8, prueba.uri, 'no'], v.a);
  check('Foto con un objeto repetido: FRENA (Codex H11)', r.code === 1 && /objeto repetido/.test(r.out), r.out.slice(-400));
  v = variante('sin-categoria.csv', (f) => { delete f.no_soportado.reglas; });
  r = correr('foto', [v.h8, prueba.uri, 'no'], v.a);
  check('Foto a la que le falta una categoría de "no soportado": FRENA (Codex H11)', r.code === 1 && /categorías de "no soportado"/.test(r.out), r.out.slice(-400));
  v = variante('campo-de-mas.csv', (f) => { f.extra = 1; });
  r = correr('foto', [v.h8, prueba.uri, 'no'], v.a);
  check('Foto con un campo de más: FRENA (Codex H11)', r.code === 1 && /exactamente los campos/.test(r.out), r.out.slice(-400));
  v = variante('cred.csv', (f) => { f.objetos.find((o) => /extra_tocar\(\)$/.test(o.nombre)).ddl += `\n-- 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZSJ9.secretito'`; });
  r = correr('foto', [v.h8, 'no'], v.a);
  check('Foto con una clave escrita (que la consulta no habría dejado salir): FRENA, dice dónde, NO muestra el valor y ofrece borrarla', r.code === 1 && /credenciales o datos personales/.test(r.out) && /extra_tocar\(\)/.test(r.out) && !/secretito|eyJhbGci/.test(r.out) && /Borro la foto/.test(r.out), r.out.slice(-500));
  v = variante('mail.csv', (f) => { f.rls.politicas[0].usando = `(auth.jwt() ->> 'email') = 'duenio@gmail.com'`; });
  r = correr('foto', [v.h8, 'no'], v.a);
  check('Foto con un correo escrito en una política: FRENA y no lo muestra', r.code === 1 && /datos personales/.test(r.out) && !/duenio@gmail/.test(r.out), r.out.slice(-400));
  v = variante('part.csv', (f) => { f.no_soportado.tablas_particionadas = 1; });
  r = correr('foto', [v.h8, prueba.uri, 'no'], v.a);
  check('Foto con algo que no se sabe copiar igual (tabla particionada): FRENA', r.code === 1 && /tablas particionadas/.test(r.out), r.out.slice(-400));
  v = variante('pruebas.csv', (f) => { f.tiene_marca_pruebas = true; });
  r = correr('foto', [v.h8, prueba.uri, 'no'], v.a);
  check('Foto de la base de PRUEBAS (con la marca): FRENA', r.code === 1 && /foto de la de pruebas/.test(r.out), r.out.slice(-400));
  v = variante('sinstock.csv', (f) => { f.tiene_stock = false; });
  r = correr('foto', [v.h8, prueba.uri, 'no'], v.a);
  check('Foto de otra base (sin stock): FRENA', r.code === 1 && /no es la base del CRM/.test(r.out), r.out.slice(-400));
  v = variante('search-path.csv', (f) => { f.search_path = 'pg_catalog, public'; });
  r = correr('foto', [v.h8, prueba.uri, 'no'], v.a);
  check('Foto con un search_path que nombra pg_catalog: FRENA (Codex H5)', r.code === 1 && /search_path no es el esperado/.test(r.out), r.out.slice(-400));
  v = variante('ext-no-revisada.csv', (f) => { f.extensiones.push({ nombre: 'plv8', esquema: 'extensions', version: '3' }); });
  r = correr('foto', [v.h8, prueba.uri, 'no'], v.a);
  check('Foto con una extensión que no está en la lista revisada: FRENA antes de pedir la base (Codex H4)', r.code === 1 && /no están revisadas/.test(r.out) && /plv8/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-400));
  v = variante('ext-ausente.csv', (f) => { f.extensiones.push({ nombre: 'pgjwt', esquema: 'extensions', version: '0.2.0' }); });
  r = correr('foto', [v.h8, prueba.uri, 'no'], v.a);
  check('Foto con una extensión revisada que la base de pruebas no puede crear: FRENA y no deja nada (Codex, prueba 6)', r.code === 1 && /pgjwt, que la real usa, no se pudo crear/.test(r.out) && await tablasPublic(prueba.c) === 0, r.out.slice(-400));
  v = variante('falla-tarde.csv', (f) => { f.objetos.push({ clase: 'disparador', nombre: 'public.stock.tarde', ddl: 'CREATE TRIGGER tarde AFTER INSERT ON public.stock FOR EACH ROW EXECUTE FUNCTION public.no_existe()', dueno: null, estado: 'O' }); });
  r = correr('foto', [v.h8, prueba.uri, 'no'], v.a);
  check('Un error al final de la carga (un disparador sin su función): FRENA y la base de pruebas queda vacía (Codex, prueba 12)', r.code === 1 && /se deshizo todo/.test(r.out) && /public\.stock\.tarde/.test(r.out) && await tablasPublic(prueba.c) === 0, r.out.slice(-500));
  r = correr('foto', [H8, prueba.uri, 'no'], path.join(tmp, 'no-existe.csv'));
  check('Sin foto: FRENA y dice dónde la busca', r.code === 1 && /no encontré la foto/.test(r.out), r.out.slice(-300));
  // Base de pruebas con una extensión que podría llamar a internet (dblink viene con el Postgres de estas pruebas).
  if (await cuenta(prueba.c, `SELECT count(*) n FROM pg_available_extensions WHERE name = 'dblink'`)) {
    await prueba.c.query('CREATE EXTENSION dblink');
    r = correr('foto', [H8, prueba.uri, 'no'], archivo);
    check('Base de pruebas con dblink (podría llamar afuera): FRENA y dice cómo apagarla', r.code === 1 && /tiene dblink/.test(r.out) && /Database → Extensions/.test(r.out), r.out.slice(-400));
    await prueba.c.query('DROP EXTENSION dblink');
  } else check('Base de pruebas con dblink: (este Postgres no trae dblink; se prueba con un servidor externo)', true);
  await prueba.c.query(`CREATE FOREIGN DATA WRAPPER fdw_falso; CREATE SERVER srv_falso FOREIGN DATA WRAPPER fdw_falso`);
  r = correr('foto', [H8, prueba.uri, 'no'], archivo);
  check('Base de pruebas con un servidor externo (foreign server): FRENA', r.code === 1 && /servidor\(es\) externo/.test(r.out), r.out.slice(-400));
  await prueba.c.query(`DROP SERVER srv_falso; DROP FOREIGN DATA WRAPPER fdw_falso`);
  check('Nada de lo anterior tocó la base de pruebas', await tablasPublic(prueba.c) === 0);
  check('Las listas de extensiones: pg_net, http, dblink y pg_cron prohibidas; ninguna prohibida en la lista permitida', ['pg_net', 'http', 'dblink', 'pg_cron'].every((x) => EXT_PROHIBIDAS.includes(x)) && !EXT_PERMITIDAS.some((x) => EXT_PROHIBIDAS.includes(x)));

  // ── La carga buena ──
  r = correr('foto', [H8, prueba.uri, 'no'], archivo);
  check('Foto: "Estructura copiada", con la integridad de ANTES (también con el SQL Editor) y de DESPUÉS', r.code === 0 && /Estructura copiada/.test(r.out) && /huella md5 verificada \(también con el SQL Editor\)/.test(r.out) && /Integridad DESPUÉS de cargar: la misma consulta/.test(r.out), r.out.slice(-1500));
  check('Foto: informa lo que no se copia (los dos disparadores que llaman a internet) y la función del reloj', /2 disparador\(es\) que llaman a internet NO se copian/.test(r.out) && /reloj_llamar/.test(r.out) && /iphonemood\.com/.test(r.out), r.out.slice(0, 1800));
  check('Foto: permisos y RLS iguales a los de la real', /Permisos de anon, authenticated, service_role y PUBLIC: iguales/.test(r.out) && /Seguridad por filas \(RLS\) y políticas: iguales a las de la real \(3 de \d+ tablas con RLS, 6 políticas\)/.test(r.out), r.out.slice(-1200));
  check('Foto: el mensaje de la revisión dice "no se detectaron coincidencias con los patrones" (Codex H2)', /no se detectaron coincidencias con los patrones/.test(r.out));
  check('Foto: el archivo NO se borró sin el SI', fs.existsSync(archivo));
  // Comprobación independiente: la misma consulta en las dos bases da lo mismo.
  await prueba.c.query(`SET search_path = "$user", public, extensions`);
  const fotoPrueba = unirPartes(await fotoDe(prueba.c)).foto;
  const d = compararFotos(foto, fotoPrueba);
  check('Comprobación aparte: los mismos objetos (definición, dueño y estado) en la real y en la de pruebas', !d.faltan.length && !d.sobran.length && !d.distintos.length, JSON.stringify(d));
  check('Comprobación aparte: los mismos permisos (por objeto, columna, esquema y tipos)', JSON.stringify(fotoPrueba.permisos.filas) === JSON.stringify(foto.permisos.filas)
    && JSON.stringify(fotoPrueba.permisos_esquema) === JSON.stringify(foto.permisos_esquema) && JSON.stringify(fotoPrueba.permisos_tipos) === JSON.stringify(foto.permisos_tipos));
  check('Comprobación aparte: la misma RLS, las mismas políticas y el mismo Realtime', JSON.stringify(fotoPrueba.rls) === JSON.stringify(foto.rls) && JSON.stringify(fotoPrueba.publicacion) === JSON.stringify(foto.publicacion));
  check('Ninguna fila de la real en la de pruebas', await cuenta(prueba.c, 'SELECT count(*) n FROM public.stock') === 0 && await cuenta(prueba.c, 'SELECT count(*) n FROM public.usuarios_autorizados') === 0 && await cuenta(prueba.c, 'SELECT count(*) n FROM public.extra') === 0);
  check('El disparador apagado sigue apagado; los que llaman a internet no existen', await cuenta(prueba.c, `SELECT count(*) n FROM pg_trigger WHERE tgname='extra_apagado' AND tgenabled='D'`) === 1 && await cuenta(prueba.c, `SELECT count(*) n FROM pg_trigger WHERE tgname IN ('webhook_stock', 'avisar_afuera')`) === 0);
  check('La vista que necesita la clave primaria (GROUP BY) y la identidad de réplica FULL quedaron (Codex H8, H9)', await cuenta(prueba.c, `SELECT count(*) n FROM pg_views WHERE viewname='extra_agrupada'`) === 1 && await cuenta(prueba.c, `SELECT count(*) n FROM pg_class WHERE relname='con_serial' AND relreplident='f'`) === 1);
  let llamo = ''; try { await prueba.c.query('SELECT public.reloj_llamar()'); } catch (e) { llamo = e.message; }
  check('La función que en la real llama a iphonemood.com, en la de pruebas NO puede (no existe pg_net)', /schema "net" does not exist|net\.http_get/.test(llamo), llamo);
  check('Realtime: stock avisa en vivo, como en la real', await cuenta(prueba.c, `SELECT count(*) n FROM pg_publication_tables WHERE pubname='supabase_realtime' AND tablename='stock'`) === 1);
  check('La identidad sigue empezando donde en la real (7), no donde iba la real', (await prueba.c.query(`INSERT INTO public.extra (total) VALUES (1) RETURNING id`)).rows[0].id === '7');
  await prueba.c.query(`DELETE FROM public.extra`);
  check('Marca de base de pruebas, con la huella de la foto, cerrada para anon/authenticated/service_role',
    await cuenta(prueba.c, `SELECT count(*) n FROM public.entorno_pruebas WHERE clave='copiado_de' AND valor = 'foto ${F.huella}'`) === 1
    && await cuenta(prueba.c, `SELECT count(*) n FROM information_schema.role_table_grants WHERE table_name='entorno_pruebas' AND grantee IN ('anon','authenticated','service_role')`) === 0);
  check('La real no cambió', await cuenta(real.c, `SELECT count(*) n FROM pg_tables WHERE schemaname='public' AND tablename='entorno_pruebas'`) === 0 && await cuenta(real.c, 'SELECT count(*) n FROM public.stock') === 1);
  r = correr('foto', [H8, prueba.uri, 'no'], archivo);
  check('Foto otra vez: FRENA (la base de pruebas ya tiene tablas)', r.code === 1 && /ya tiene/.test(r.out), r.out.slice(-300));

  // El paso siguiente anda sobre la base armada con la foto.
  r = correr('scripts', [prueba.uri, 'angel.prueba@prueba.invalid', 'empleado.prueba@prueba.invalid', 'U-a000000000000001', '']);
  const orden = [...r.out.matchAll(/▸ (\d+)_/g)].map((m) => m[1]).join(',');
  check('Después de la foto, el paso 2 corre 6, 44, 45, 46, 47, 49, 50 y 51; el 50 y el 51 todos ✅', r.code === 0 && orden === '6,44,45,46,47,49,50,51'
    && /50_crm_usuarios_admin\.sql: \d+ controles, todos ✅/.test(r.out) && /51_stock_iphone_a_pedido\.sql: \d+ controles, todos ✅/.test(r.out), `${orden} · ${r.out.slice(-800)}`);

  // Borrar la foto al final, con SI (en una copia), y no borrarla si cambió.
  const copia = path.join(tmp, 'copia.csv'); fs.copyFileSync(archivo, copia);
  const otra = await levantar();
  try {
    await otra.c.query(SUPABASE_NUEVO);
    r = correr('foto', [H8, otra.uri, 'SI'], copia);
    check('Con SI al final, la foto se borra de la carpeta', r.code === 0 && /Foto borrada/.test(r.out) && !fs.existsSync(copia), r.out.slice(-400));
  } finally { await apagar(otra); }

  r = correr('consulta', []);
  check('"consulta" muestra la misma consulta (en Windows la copia al portapapeles)', r.code === 0 && r.out.includes('MOOD MANAGER 0.3.0 - FOTO DE LA ESTRUCTURA'), r.out.slice(0, 300));
} finally {
  for (const x of [real, prueba]) await apagar(x);
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${ok} pasan, ${fail} fallan`);
process.exit(fail ? 1 : 0);

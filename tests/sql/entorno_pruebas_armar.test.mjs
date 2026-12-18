// La herramienta que arma la BASE DE PRUEBAS (db/entorno-pruebas/armar.mjs), contra dos Postgres reales de esta computadora:
// uno hace de base "real" (con filas que NO se tienen que copiar) y otro de proyecto nuevo de Supabase (vacío).
//
//   node entorno_pruebas_armar.test.mjs
//
// LÍMITE HONESTO: acá no hay pg_dump; la estructura "leída" de la real es el esquema mínimo de las pruebas (ARMAR_ESTRUCTURA_DE).
// Lo demás es lo de verdad: los resguardos, el orden 6 → 44 → 45 → 46 → 47 → 49 → 50 → 51 (el 48 aparte), las cuentas, el
// secreto nuevo, el stock inventado y la marca que impide correr los pasos 2 y 3 en una base sin ella.
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ESQUEMA_MINIMO } from './lib/base_mm.mjs';
import { SQL } from './lib/base_meli.mjs';
import { proyectoDe, sentencias, limpiarDump, ORDEN, REF_REAL, igualarPermisos, compararRls, conClave, tieneMarcaClave, marcaEnLaClave } from '../../db/entorno-pruebas/armar.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const HERRAMIENTA = path.resolve(AQUI, '../../db/entorno-pruebas/armar.mjs');
let ok = 0, fail = 0;
const check = (n, c, det = '') => { c ? ok++ : fail++; console.log(`${c ? '  ok  ' : ' FALLA'} │ ${n}${c ? '' : '  → ' + det}`); };

// ── Sin base: direcciones, separador de sentencias y limpieza ───────────────────────────────────────────────────────
const P = 'abcdefghijklmnopqrst';
check('Session pooler de la real → el proyecto real', proyectoDe(`postgresql://postgres.${REF_REAL}:x@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`).ref === REF_REAL);
check('Session pooler de otro proyecto → ese proyecto', proyectoDe(`postgresql://postgres.${P}:x@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`).ref === P);
check('Directa → el proyecto', proyectoDe(`postgresql://postgres:x@db.${P}.supabase.co:5432/postgres`).ref === P);
check('Una dirección con ?sslmode=… (u otra opción) se rechaza: no puede apagar la verificación del certificado', !!proyectoDe(`postgresql://postgres.${P}:clave@aws-0-sa-east-1.pooler.supabase.com:5432/postgres?sslmode=disable`).error);
check('Sin clave ([YOUR-PASSWORD] sin reemplazar no cuenta como clave vacía, pero sin clave sí frena)', !!proyectoDe(`postgresql://postgres.${P}@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`).error);
{
  const conMarca = `postgresql://postgres.${P}:[YOUR-PASSWORD]@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`;
  check('Con [YOUR-PASSWORD] sin reemplazar → error claro (no intenta entrar con el marcador como clave)', /YOUR-PASSWORD/.test(proyectoDe(conMarca).error || ''));
  check('tieneMarcaClave: detecta el marcador; sin marcador, no', tieneMarcaClave(conMarca) && !tieneMarcaClave(conMarca.replace('[YOUR-PASSWORD]', 'x')));
  const clave = 'a@b:c/d#e?f%g [h]';
  const armada = conClave(conMarca, clave);
  const u = new URL(armada);
  check('conClave: la clave queda en su lugar y se lee igual (con @ : / # ? % espacio y corchetes)', decodeURIComponent(u.password) === clave && u.hostname === 'aws-0-sa-east-1.pooler.supabase.com' && !u.search && !u.hash, armada);
  check('conClave: la dirección armada es del mismo proyecto', proyectoDe(armada).ref === P);
  const host2 = `postgresql://postgres.${P}:[YOUR-PASSWORD]@[YOUR-PASSWORD].pooler.supabase.com:5432/postgres`;
  const enUsuario = `postgresql://[YOUR-PASSWORD]:x@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`;
  const enRuta = `postgresql://postgres.${P}:x@aws-0-sa-east-1.pooler.supabase.com:5432/[YOUR-PASSWORD]`;
  const rutaNormalizada = `postgresql://postgres:%5BYOUR-PASSWORD%5D@db.${P}.supabase.co:5432/[YOUR-PASSWORD]/../postgres`;
  check('El marcador en una ruta que URL normaliza (/[YOUR-PASSWORD]/../postgres) con la clave ya codificada como marcador: se rechaza (Codex, vuelta 2)', !marcaEnLaClave(rutaNormalizada));
  let tiro = 0; for (const d of [host2, enUsuario, enRuta, rutaNormalizada]) { try { conClave(d, 'abc123'); } catch { tiro++; } }
  check('El marcador fuera de la clave o repetido (en el servidor, el usuario o la ruta) se rechaza y la clave no se pone en ningún lado (Codex)', !marcaEnLaClave(host2) && !marcaEnLaClave(enUsuario) && !marcaEnLaClave(enRuta) && tiro === 4 && marcaEnLaClave(conMarca));
  check('conClave: una clave con espacios al principio o al final queda tal cual (Codex)', decodeURIComponent(new URL(conClave(conMarca, ' clave123 ')).password) === ' clave123 ');
  check('conClave: una dirección sin marcador queda igual', conClave('  postgresql://postgres.x:y@h/postgres ', 'otra') === 'postgresql://postgres.x:y@h/postgres');
}
check('Otro servidor (no Supabase) → error', !!proyectoDe(`postgresql://postgres.${P}:x@otro.com:5432/postgres`).error && !!proyectoDe('postgresql://u:x@127.0.0.1:5432/p').error);
check('Cualquier otra cosa → error', !!proyectoDe('hola').error && !!proyectoDe(`https://${P}.supabase.co`).error);
const s = sentencias(`SET a = 1;\n-- comentario; con punto y coma\nCREATE FUNCTION f() RETURNS int LANGUAGE plpgsql AS $_$ BEGIN RETURN 1; END $_$;\nCOMMENT ON TABLE t IS 'a;b''c';\n/* x; */ SELECT ";" ;`);
check('El separador respeta $$, comillas, comentarios', s.length === 4 && s[1].includes('RETURN 1; END') && s[2].includes("'a;b''c'"), JSON.stringify(s));
check('Limpieza: fuera \\restrict, SET transaction_timeout y CREATE SCHEMA public', limpiarDump('\\restrict abc\nSET transaction_timeout = 0;\nCREATE SCHEMA public;\nCREATE TABLE x ();\n\\unrestrict abc') === 'CREATE TABLE x ();');
check('Orden de los scripts: 6, 44, 45, 46, 47, 49, 50, 51 (el 48 aparte, al final)', ORDEN.join(',') === '6,44,45,46,47,49,50,51');

// ── Dos Postgres: "real" y "pruebas" ──────────────────────────────────────────────────────────────────────────────────
// Lo que trae un proyecto NUEVO de Supabase (roles, auth, extensiones), sin ninguna tabla en public.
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
  CREATE TABLE IF NOT EXISTS auth.users (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), email TEXT UNIQUE);`;
// La estructura de public "leída" de la real: el esquema mínimo sin lo que ya trae Supabase, más stock_a_pedido (corrido en la real).
const estructuraPublic = sentencias(ESQUEMA_MINIMO).filter((x) => !/^(CREATE ROLE|CREATE SCHEMA|GRANT USAGE|ALTER DEFAULT|INSERT|DO )|^CREATE (OR REPLACE )?(FUNCTION|TABLE)( IF NOT EXISTS)? auth\./i.test(x.replace(/--[^\n]*\n/g, '').trim()))
  .join('\n') + '\n' + SQL('stock_a_pedido.sql') + '\nCREATE PROCEDURE public.proc_prueba() LANGUAGE sql AS $$ SELECT 1 $$;\n'
  // Seguridad por filas como en la real: RLS prendida (una forzada) y políticas con roles y condiciones (pedido de Angel, 18/12).
  + `ALTER TABLE public.stock ENABLE ROW LEVEL SECURITY;\nALTER TABLE public.cajas ENABLE ROW LEVEL SECURITY;\nALTER TABLE public.cajas FORCE ROW LEVEL SECURITY;\n`
  + `CREATE POLICY stock_leer ON public.stock FOR SELECT TO authenticated USING (public.is_authorized_user());\n`
  // Las de usuarios_autorizados, como en la real (las que el 50 cambia; su encabezado tiene la vuelta atrás con estas mismas).
  + `ALTER TABLE public.usuarios_autorizados ENABLE ROW LEVEL SECURITY;\n`
  + `CREATE POLICY "usuarios_autorizados_insert" ON public.usuarios_autorizados FOR INSERT WITH CHECK (public.is_authorized_user());\n`
  + `CREATE POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados FOR UPDATE USING (public.is_authorized_user());\n`
  + `CREATE POLICY "usuarios_autorizados_delete" ON public.usuarios_autorizados FOR DELETE USING (public.is_authorized_user());\n`
  + `CREATE POLICY stock_zona ON public.stock FOR UPDATE TO authenticated USING (categoria <> 'Zona Sur');\n`
  + `CREATE POLICY cajas_propias ON public.cajas AS RESTRICTIVE FOR ALL TO authenticated USING (auth.jwt() ->> 'email' IS NOT NULL) WITH CHECK (public.is_authorized_user());\n`;

async function levantar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-armar-')); const port = 62000 + Math.floor(Math.random() * 3000);
  const srv = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'x', port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
  await srv.initialise(); await srv.start();
  const c = new pg.Client({ host: '127.0.0.1', port, user: 'postgres', password: 'x', database: 'postgres' }); await c.connect();
  return { srv, dir, port, c, uri: `postgresql://postgres:x@127.0.0.1:${port}/postgres` };
}
const real = await levantar();
const prueba = await levantar();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'armar-est-'));
const archivo = path.join(tmp, 'estructura.sql'); fs.writeFileSync(archivo, estructuraPublic);

function correr(paso, respuestas) {
  const r = spawnSync(process.execPath, [HERRAMIENTA, paso], {
    env: { ...process.env, ARMAR_LOCAL: '1', ARMAR_ESTRUCTURA_DE: archivo, ARMAR_RESPUESTAS: respuestas.join('\n') }, encoding: 'utf8', timeout: 120000,
  });
  return { code: r.status, out: String(r.stdout || '') + String(r.stderr || '') };
}
const cuenta = async (c, q) => Number((await c.query(q)).rows[0].n);

try {
  await real.c.query(SUPABASE_NUEVO); await real.c.query(estructuraPublic);
  await real.c.query(`INSERT INTO public.stock (nombre, categoria, cantidad) VALUES ('FILA REAL QUE NO SE COPIA', 'iphone', 1)`);
  await real.c.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('real@real.invalid', true)`);
  // La real es más cerrada que lo que Supabase da por defecto a lo nuevo (pg_dump no escribe estos REVOKE).
  await real.c.query(`REVOKE ALL ON public.stock FROM anon; REVOKE EXECUTE ON FUNCTION public.is_authorized_user() FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.is_authorized_user() TO authenticated`);
  // Permisos por columna, con "puede darlo a otros" y un procedimiento (revisión de Codex, vuelta 2).
  await real.c.query(`GRANT SELECT (nombre) ON public.stock TO anon; GRANT SELECT ON public.usuarios_autorizados TO authenticated WITH GRANT OPTION;
    REVOKE ALL ON PROCEDURE public.proc_prueba() FROM PUBLIC; GRANT EXECUTE ON PROCEDURE public.proc_prueba() TO service_role`);
  await prueba.c.query(SUPABASE_NUEVO);
  // Las dos cuentas de Google de prueba ya entraron una vez al CRM de pruebas (auth.users las tiene).
  await prueba.c.query(`INSERT INTO auth.users (email) VALUES ('angel.prueba@prueba.invalid'), ('empleado.prueba@prueba.invalid')`);

  // Paso 2 ANTES del 1: la base de pruebas no tiene la marca → frena sin tocar nada.
  let r = correr('scripts', [prueba.uri, 'angel.prueba@prueba.invalid', 'empleado.prueba@prueba.invalid', 'U-a000000000000001', '']);
  check('Paso 2 sin el paso 1: FRENA (sin marca de base de pruebas)', r.code === 1 && /marca de "base de pruebas"/.test(r.out), r.out.slice(-300));
  r = correr('estructura', [prueba.uri, real.uri]);
  check('Paso 1 con las direcciones al revés: FRENA (la "real" no tiene stock)', r.code === 1 && /FRENADO/.test(r.out) && await cuenta(prueba.c, `SELECT count(*) n FROM pg_tables WHERE schemaname='public'`) === 0, r.out.slice(-300));
  r = correr('estructura', [real.uri, real.uri]);
  check('Paso 1 con la misma dirección dos veces: FRENA', r.code === 1 && /misma dirección|ya tiene/.test(r.out), r.out.slice(-300));

  // Con [YOUR-PASSWORD] y sin escribir la clave: frena sin tocar nada.
  r = correr('estructura', [real.uri.replace(':x@', ':[YOUR-PASSWORD]@'), '']);
  check('Paso 1 con [YOUR-PASSWORD] y la clave vacía: FRENA', r.code === 1 && /no se escribió la clave/.test(r.out) && await cuenta(prueba.c, `SELECT count(*) n FROM pg_tables WHERE schemaname='public'`) === 0, r.out.slice(-300));

  r = correr('estructura', [`postgresql://postgres:[YOUR-PASSWORD]@127.0.0.1:${real.port}/[YOUR-PASSWORD]`, 'x']);
  check('Paso 1 con el marcador también fuera de la clave: FRENA antes de pedir la clave', r.code === 1 && /una sola vez, en el lugar de la clave/.test(r.out) && !/Clave de la base/.test(r.out), r.out.slice(-300));

  // Paso 1 bien, como lo guarda Angel: cada dirección con [YOUR-PASSWORD] y la clave aparte (pedida oculta).
  // La de pruebas, con una clave con espacios al principio y al final: si la herramienta la recortara, no entraría (Codex).
  await prueba.c.query(`ALTER ROLE postgres PASSWORD ' x '`);
  r = correr('estructura', [real.uri.replace(':x@', ':[YOUR-PASSWORD]@'), 'x', prueba.uri.replace(':x@', ':[YOUR-PASSWORD]@'), ' x ']);
  await prueba.c.query(`ALTER ROLE postgres PASSWORD 'x'`);
  check('Paso 1: pide la clave aparte cuando la dirección trae [YOUR-PASSWORD], sin mostrarla, y una clave con espacios entra tal cual', /Clave de la base REAL: \(oculto\)/.test(r.out) && /Clave de la base de PRUEBAS: \(oculto\)/.test(r.out) && r.code === 0 && /Estructura copiada/.test(r.out), r.out.slice(-600));
  check('Paso 1: estructura copiada', r.code === 0 && /Estructura copiada/.test(r.out), r.out.slice(-600));
  check('Paso 1: ninguna fila de la real (stock y usuarios vacíos)', await cuenta(prueba.c, 'SELECT count(*) n FROM public.stock') === 0 && await cuenta(prueba.c, 'SELECT count(*) n FROM public.usuarios_autorizados') === 0);
  check('Paso 1: la marca de base de pruebas, cerrada para anon/authenticated/service_role', await cuenta(prueba.c, `SELECT count(*) n FROM public.entorno_pruebas WHERE clave='proyecto'`) === 1
    && await cuenta(prueba.c, `SELECT count(*) n FROM information_schema.role_table_grants WHERE table_name='entorno_pruebas' AND grantee IN ('anon','authenticated','service_role')`) === 0);
  const priv = async (c) => (await c.query(`SELECT has_table_privilege('anon', 'public.stock', 'SELECT') a, has_table_privilege('authenticated', 'public.stock', 'SELECT') b,
    has_function_privilege('anon', 'public.is_authorized_user()', 'EXECUTE') f, has_function_privilege('authenticated', 'public.is_authorized_user()', 'EXECUTE') g`)).rows[0];
  check('Paso 1: los permisos de anon/authenticated/PUBLIC quedan IGUALES a los de la real (aunque Supabase dé más por defecto)', JSON.stringify(await priv(prueba.c)) === JSON.stringify(await priv(real.c))
    && (await priv(prueba.c)).a === false && (await priv(prueba.c)).f === false && /iguales a los de la real/.test(r.out), JSON.stringify([await priv(prueba.c), await priv(real.c)]));
  const priv2 = async (c) => (await c.query(`SELECT has_column_privilege('anon', 'public.stock', 'nombre', 'SELECT') col, has_column_privilege('anon', 'public.stock', 'cantidad', 'SELECT') otra,
    has_table_privilege('authenticated', 'public.usuarios_autorizados', 'SELECT WITH GRANT OPTION') da, has_table_privilege('anon', 'public.usuarios_autorizados', 'SELECT') anonu,
    has_function_privilege('service_role', 'public.proc_prueba()', 'EXECUTE') proc, has_function_privilege('anon', 'public.proc_prueba()', 'EXECUTE') procanon`)).rows[0];
  const p2 = await priv2(prueba.c);
  check('Paso 1: también iguales los permisos por COLUMNA, el WITH GRANT OPTION y los de un PROCEDIMIENTO (Codex 13, N4)', JSON.stringify(p2) === JSON.stringify(await priv2(real.c))
    && p2.col === true && p2.otra === false && p2.da === true && p2.proc === true && p2.procanon === false, JSON.stringify([p2, await priv2(real.c)]));
  const rlsDe = async (c) => (await c.query(`SELECT (SELECT string_agg(relname || ':' || relrowsecurity || relforcerowsecurity, ',' ORDER BY relname) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname IN ('stock','cajas')) t,
    (SELECT string_agg(policyname || ':' || permissive || cmd || roles::text || coalesce(qual,'') || coalesce(with_check,''), ',' ORDER BY policyname) FROM pg_policies WHERE schemaname = 'public') p`)).rows[0];
  const rlsP = await rlsDe(prueba.c);
  check('Paso 1: la seguridad por filas (RLS, también la forzada) y las 6 políticas quedan iguales a las de la real, y lo dice (pedido de Angel)',
    JSON.stringify(rlsP) === JSON.stringify(await rlsDe(real.c)) && /stock:truefalse/.test(rlsP.t) && /cajas:truetrue/.test(rlsP.t) && /RESTRICTIVE/.test(rlsP.p)
    && /RLS\) y políticas: iguales a las de la real \(3 de \d+ tablas con RLS, 6 políticas\)/.test(r.out), JSON.stringify([rlsP, r.out.slice(-400)]));
  // Si en la de pruebas una tabla perdiera la RLS, o una política cambiara o sobrara, la comparación lo dice.
  const freno = async (sqlRompe, sqlArregla) => { await prueba.c.query(sqlRompe); let m = ''; try { await compararRls(real.c, prueba.c); } catch (e) { m = e.message; } await prueba.c.query(sqlArregla); return m; };
  const f1 = await freno('ALTER TABLE public.stock DISABLE ROW LEVEL SECURITY', 'ALTER TABLE public.stock ENABLE ROW LEVEL SECURITY');
  const f2 = await freno('ALTER POLICY stock_leer ON public.stock TO anon, authenticated', 'ALTER POLICY stock_leer ON public.stock TO authenticated');
  const f3 = await freno('CREATE POLICY de_mas ON public.stock FOR SELECT TO anon USING (true)', 'DROP POLICY de_mas ON public.stock');
  const f4 = await freno('ALTER TABLE public.cajas NO FORCE ROW LEVEL SECURITY', 'ALTER TABLE public.cajas FORCE ROW LEVEL SECURITY');
  const f5 = await freno("ALTER POLICY stock_zona ON public.stock USING (categoria <> 'Zona  Sur')", "ALTER POLICY stock_zona ON public.stock USING (categoria <> 'Zona Sur')");
  let fOk = 'sin error'; try { await compararRls(real.c, prueba.c); } catch (e) { fOk = e.message; }
  check('Comparar RLS: una tabla sin RLS, una política con otro rol, una política de más, la RLS forzada quitada o un espacio de más dentro de un texto de la condición (Codex) → la dice; igual → pasa',
    /public\.stock: real rls=true/.test(f1) && /stock_leer/.test(f2) && /de_mas: real \(no está\)/.test(f3) && /forzada=true \/ pruebas rls=true forzada=false/.test(f4) && /stock_zona/.test(f5) && fOk === 'sin error',
    JSON.stringify([f1, f2, f3, f4, f5, fOk]).slice(0, 600));
  check('Paso 1: la real no cambió (solo lectura)', await cuenta(real.c, 'SELECT count(*) n FROM public.stock') === 1 && await cuenta(real.c, `SELECT count(*) n FROM pg_tables WHERE tablename='entorno_pruebas'`) === 0);
  r = correr('estructura', [real.uri, prueba.uri]);
  check('Paso 1 otra vez: FRENA (la base de pruebas ya tiene tablas)', r.code === 1 && /ya tiene/.test(r.out));
  // authenticated (que puede darlo) le dio SELECT a otro rol: REVOKE ... CASCADE lo borraría sin que la comparación lo vea.
  // Se frena antes de tocar nada (revisión de Codex, vuelta 3, N10).
  await prueba.c.query(`CREATE ROLE tercero NOLOGIN; SET ROLE authenticated; GRANT SELECT ON public.usuarios_autorizados TO tercero; RESET ROLE`);
  let frenoDep = '';
  try { await igualarPermisos(real.c, prueba.c); } catch (e) { frenoDep = e.message; }
  const sigue = (await prueba.c.query(`SELECT has_table_privilege('tercero', 'public.usuarios_autorizados', 'SELECT') t, has_table_privilege('authenticated', 'public.usuarios_autorizados', 'SELECT WITH GRANT OPTION') a`)).rows[0];
  check('Copiar permisos con un permiso que authenticated le dio a otro rol: FRENA antes de revocar y no borra nada (Codex N10)',
    /authenticated le dio a tercero/.test(frenoDep) && sigue.t === true && sigue.a === true, frenoDep + ' ' + JSON.stringify(sigue));
  await prueba.c.query(`SET ROLE authenticated; REVOKE SELECT ON public.usuarios_autorizados FROM tercero; RESET ROLE; DROP ROLE tercero`);

  // Paso 2 apuntando a la "real": no tiene la marca → frena.
  r = correr('scripts', [real.uri, 'angel.prueba@prueba.invalid', 'empleado.prueba@prueba.invalid', 'U-a000000000000001', '']);
  check('Paso 2 contra la base real: FRENA (sin marca) y no la toca', r.code === 1 && /marca/.test(r.out) && await cuenta(real.c, `SELECT count(*) n FROM pg_tables WHERE tablename='comercial_usuarios'`) === 0, r.out.slice(-300));
  r = correr('scripts', [prueba.uri, 'nadie@prueba.invalid', 'empleado.prueba@prueba.invalid', 'U-a000000000000001', '']);
  check('Paso 2 con una cuenta que nunca entró al CRM: FRENA y lo dice', r.code === 1 && /todavía no entró/.test(r.out), String(r.code) + ' ' + r.out.slice(-400));
  r = correr('scripts', [prueba.uri, 'angel.prueba@prueba.invalid', 'empleado.prueba@prueba.invalid', 'U-mal', '']);
  check('Paso 2 con un ID interno mal escrito: FRENA', r.code === 1 && /ID interno/.test(r.out));

  // Paso 2 bien.
  r = correr('scripts', [prueba.uri, 'angel.prueba@prueba.invalid', 'empleado.prueba@prueba.invalid', 'U-a000000000000001', 'U-1000000000000003']);
  const orden = [...r.out.matchAll(/▸ (\d+)_/g)].map((m) => m[1]).join(',');
  check('Paso 2: corre 6, 44, 45, 46, 47, 49, 50 y 51 en ese orden (sin el 48)', r.code === 0 && orden === '6,44,45,46,47,49,50,51', `${orden} · ${r.out.slice(-800)}`);
  check('Paso 2: el 50 y el 51 quedan todos ✅', /50_crm_usuarios_admin\.sql: \d+ controles, todos ✅/.test(r.out) && /51_stock_iphone_a_pedido\.sql: \d+ controles, todos ✅/.test(r.out), r.out);
  check('Paso 2: el 48 NO se corrió', await cuenta(prueba.c, `SELECT count(*) n FROM pg_trigger WHERE tgname='stock_estado_usado_estricto'`) === 0);
  const sec = /│ ([0-9a-f]{64}) │/.exec(r.out);
  check('Paso 2: secreto NUEVO mostrado una vez y su huella en la base', !!sec && await cuenta(prueba.c, `SELECT count(*) n FROM public.mm_config WHERE clave='rpc_secret_sha256' AND valor = encode(extensions.digest('${sec && sec[1]}', 'sha256'), 'hex')`) === 1);
  check('Paso 2: Angel admin (vinculado a su cuenta) y es_admin; el empleado no', await cuenta(prueba.c, `SELECT count(*) n FROM public.comercial_usuarios c JOIN auth.users u ON u.id = c.auth_user_id WHERE c.mm_usuario_id='U-a000000000000001' AND c.rol='admin'`) === 1
    && await cuenta(prueba.c, `SELECT count(*) n FROM public.usuarios_autorizados WHERE es_admin`) === 1
    && await cuenta(prueba.c, `SELECT count(*) n FROM public.usuarios_autorizados WHERE es_admin AND email='angel.prueba@prueba.invalid'`) === 1);
  check('Paso 2: vendedor de prueba y vendedora Parfum inventada', await cuenta(prueba.c, `SELECT count(*) n FROM public.comercial_usuarios WHERE rol='vendedor'`) === 2);
  check('Paso 2: stock inventado (nuevo, usado, a pedido, agotado), con el a pedido sin IMEI y en 0', await cuenta(prueba.c, `SELECT count(*) n FROM public.stock WHERE nombre LIKE '%(PRUEBA%'`) === 4
    && await cuenta(prueba.c, `SELECT count(*) n FROM public.stock WHERE a_pedido AND cantidad = 0 AND cardinality(imeis) = 0`) === 1);
  r = correr('scripts', [prueba.uri, 'angel.prueba@prueba.invalid', 'empleado.prueba@prueba.invalid', 'U-a000000000000001', 'U-1000000000000003']);
  check('Paso 2 otra vez: no duplica nada ni cambia el secreto', r.code === 0 && !/│ [0-9a-f]{64} │/.test(r.out) && await cuenta(prueba.c, `SELECT count(*) n FROM public.stock WHERE nombre LIKE '%(PRUEBA%'`) === 4
    && await cuenta(prueba.c, 'SELECT count(*) n FROM public.comercial_usuarios') === 3, r.out.slice(-500));

  // Paso 3: el 48, solo con "SI" y con la marca.
  r = correr('48', ['no']);
  check('Paso 3 sin confirmar los formularios: FRENA', r.code === 1 && /formularios/.test(r.out));
  r = correr('48', ['SI', real.uri]);
  check('Paso 3 contra la real: FRENA (sin marca)', r.code === 1 && /marca/.test(r.out));
  r = correr('48', ['SI', prueba.uri]);
  check('Paso 3: 48 corrido y su trigger puesto', r.code === 0 && /48 corrido/.test(r.out) && await cuenta(prueba.c, `SELECT count(*) n FROM pg_trigger WHERE tgname='stock_estado_usado_estricto'`) === 1, r.out.slice(-500));
  check('Nada de lo corrido tocó la real', await cuenta(real.c, `SELECT count(*) n FROM pg_tables WHERE schemaname='public' AND tablename IN ('comercial_usuarios','mm_config','entorno_pruebas')`) === 0);
} finally {
  for (const x of [real, prueba]) { await x.c.end().catch(() => {}); await x.srv.stop().catch(() => {}); fs.rmSync(x.dir, { recursive: true, force: true }); }
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${ok} pasan, ${fail} fallan`);
process.exit(fail ? 1 : 0);

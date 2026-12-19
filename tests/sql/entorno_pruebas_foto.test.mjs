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
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ESQUEMA_MINIMO } from './lib/base_mm.mjs';
import { SQL } from './lib/base_meli.mjs';
import {
  sentencias, leerCsv, unirPartes, fotoDeCsv, validarFoto, revisarFoto, compararFotos, consultaFoto, patronesFoto, sanear, otrosDuenos,
  sinClavesRepetidas, nivelSuperior, rolesNoContemplados, errorCorto, funcionesQueLlaman, clasificarLlamadas, conValoresPorDefecto, sinComentariosSql, esArchivoDeFoto,
  FORMATO_FOTO, EXT_PROHIBIDAS, EXT_PERMITIDAS, normalizarSql, llamaAFirma, cuerpoDe, exclusionesSinConfirmar, disparadoresConLlamadas, rolesConPermisosNoCopiados, revisarInertes,
  revisarFinalInertes, FORMAS_LLAMADA, nombreBase,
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
  // Codex H5: ninguna tabla ni función del catálogo sin su esquema (un objeto de public no puede ocupar su lugar).
  const sinEsquema = /(?<![.\w"])(pg_[a-z_]+)\b(?!\s*\()/g, tablasSin = [...sinTextos.matchAll(sinEsquema)].map((x) => x[1]).filter((x) => !/^pg_catalog$/.test(x));
  check('La consulta nombra todas las tablas del catálogo con pg_catalog. (Codex H5)', tablasSin.length === 0, [...new Set(tablasSin)].join(','));
  const llamadas = [...sinTextos.matchAll(/(?<![.\w"])([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)].map((x) => x[1].toLowerCase())
    .filter((x) => !['coalesce', 'exists', 'in', 'as', 'values', 'over', 'filter', 'any', 'all', 'and', 'or', 'not', 'on', 'array', 'recursive', 'from', 'where', 'then', 'else', 'when', 'case', 'select', 'join', 'lateral', 'union', 'by', 'operator', 'materialized'].includes(x))
    .filter((x) => !/^(patrones|pub|yo|rel|funcs|identidad|columnas|lex_piezas|lex_bloques|lex|lex_res|llaman_directa|llaman|trig_funcs|disparadores|objetos|perm_o|perm_todos|perm_filas|acl_esquema|acl_tipos|predeterminados|rls_tablas|politicas|contemplados|foto|textos_crudos|textos|config|sospechas_obj|hojas|sospechas|rechazo|k|n|cfg|h|p)$/.test(x));
  check('La consulta llama a todas las funciones con pg_catalog. (Codex H5)', llamadas.length === 0, [...new Set(llamadas)].join(','));
  // Codex v3 H3: un operador sin esquema se resuelve por el search_path (un operador de public con la firma exacta ganaría).
  const sinOps = sinTextos.replace(/OPERATOR\(pg_catalog\.[+\-*/<>=~!@#%^&|]+\)/g, ' ').replace(/\(\*\)/g, ' ');
  const opSueltos = [...sinOps.matchAll(/[+\-*/<>=~!@#%^&|]+/g)].map((x) => x[0]);
  check('La consulta escribe cada operador como OPERATOR(pg_catalog.x) (Codex v3 H3)', opSueltos.length === 0, [...new Set(opSueltos)].join(' '));
  // Todos los OPERATOR(...) tienen la misma precedencia (de izquierda a derecha): a = b + 1 se leería (a = b) + 1. Una comparación
  // seguida de otro operador, sin paréntesis, palabra clave ni coma en el medio, está mal escrita.
  const encadenados = [...sinTextos.matchAll(/OPERATOR\(pg_catalog\.(?:=|<>|<|>|<=|>=|~\*?|!~\*?)\)((?:(?!\b(?:AND|OR|THEN|ELSE|END|WHEN|ON|WHERE|AS|NOT)\b)[^,();])*)OPERATOR\(/g)].map((m) => m[0]);
  check('La consulta no encadena una comparación con otro operador sin paréntesis (todos los OPERATOR(...) tienen la misma precedencia)', encadenados.length === 0, encadenados.slice(0, 3).join(' · '));
  const implicitos = /\bIN\s*\(|\b(BETWEEN|LIKE|ILIKE|SIMILAR|NULLIF|OVERLAPS)\b|\bIS\s+(NOT\s+)?DISTINCT\b|\bUSING\s*\(|\bCASE\s+(?!WHEN\b)/i.exec(sinOps);
  check('La consulta no usa construcciones que buscan un operador por su cuenta (IN, BETWEEN, LIKE, CASE x WHEN, NULLIF, IS DISTINCT, JOIN USING) (Codex v3 H3)', !implicitos, implicitos && implicitos[0]);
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
  check('CSV con el encabezado en UNA sola columna entre comillas → error (Codex H12)', /exactamente las columnas/.test(err(() => fotoDeCsv(`"marca,parte,de,md5_total,contenido"\r\n${FORMATO_FOTO},1,1,${h},x\r\n`))));
  check('CSV con el encabezado en mayúsculas → error (encabezado exacto)', /exactamente las columnas/.test(err(() => fotoDeCsv(`MARCA,parte,de,md5_total,contenido\r\n${FORMATO_FOTO},1,1,${h},x\r\n`))));
  const repe = '{"a":1,"b":{"c":2,"c":3}}';
  check('JSON con una clave repetida (que JSON.parse taparía) → error (Codex H11)', /clave repetida/.test(err(() => sinClavesRepetidas(repe))) && err(() => sinClavesRepetidas('{"a":[1,{"b":"x\\"y"}],"c":null}')) === '');
  check('Partes: una clave repetida en el contenido, con la huella bien → error (Codex H11)', /clave repetida/.test(err(() => unirPartes([p(1, 1, repe, md5(repe))]))));
  check('Una fila de rechazo mezclada con otras → error (Codex H12)', /rechazo mezclada/.test(err(() => unirPartes([{ marca: 'mm-foto-RECHAZADA', parte: '1', de: '1', md5_total: '', contenido: '[]' }, p(1, 1, texto)]))));
  check('Lector de SQL: comas y ";" de primer nivel, paréntesis, textos y $$', (() => {
    const a = nivelSuperior("ALTER TABLE t ADD CONSTRAINT c CHECK (a IN ('x,y', 'z')), ADD COLUMN n text"), b = nivelSuperior("x = ')' AND y = $$;$$"), c = nivelSuperior('true) OR (true');
    return a.comas === 1 && a.balanceado && b.balanceado && b.puntoycoma === 0 && !c.balanceado; })());
  check('Lector de SQL: las comas dentro de ARRAY[...] no separan (también anidados) (Codex v4 H8)', nivelSuperior('ARRAY[1, 2], ARRAY[[1, 2], [3, 4]]').comas === 1 && nivelSuperior("ARRAY['a', 'b']").comas === 0);
  check('Sin comentarios: anidados, dentro del cuerpo de la función, y sin confundir un "--" dentro de un texto (Codex v4 H2)', (() => {
    const a = sinComentariosSql("AS $function$ BEGIN PERFORM net.http_post /* nota /* interna */ fin */ (url := u); END $function$");
    const b = sinComentariosSql("PERFORM 'hola--'; PERFORM public.f /* x */ (1);");
    return /net\.http_post\s+\(url/.test(a) && /'hola--'; PERFORM public\.f\s+\(1\)/.test(b); })());
  {
    const fn = (nombre, cuerpo) => ({ clase: 'funcion', nombre, ddl: `CREATE OR REPLACE FUNCTION public.${nombre.replace(/\(.*$/, '')}()\n RETURNS void\n LANGUAGE plpgsql\nAS $function$ ${cuerpo} $function$`, dueno: 'postgres', estado: null });
    const objetos = [fn('audit_http_get()', 'SELECT 1'), fn('solo_comentario()', 'BEGIN\n  -- antes usábamos net.http_post(url := u)\n  RETURN; END'),
      fn('con_http()', 'BEGIN PERFORM http((\'GET\', u, NULL, NULL, NULL)::extensions.http_request); END'), fn('anidada()', 'BEGIN PERFORM net.http_post /* nota /* interna */ fin */ (url := u); END'),
      fn('dinamica()', "BEGIN EXECUTE 'SELECT net.http_get(''x'')'; END")];
    const c = clasificarLlamadas({ objetos });
    check('Llamadas: http() sin esquema y con comentarios anidados quedan inertes; un nombre que contiene http_get no; una mención solo en un comentario o solo dentro de un texto (SQL dinámico) es "dudosa" (Codex v4 H2, H9; v5 H6)',
      c.inertes.map((o) => o.nombre).sort().join(',') === 'anidada(),con_http()' && c.dudosas.map((o) => o.nombre).sort().join(',') === 'dinamica(),solo_comentario()', JSON.stringify([c.inertes.map((o) => o.nombre), c.dudosas.map((o) => o.nombre)]));
    // Codex v5 H6: se mira el CUERPO, no el encabezado; una función propia con nombre de llamada; literales y ayudantes.
    const conArgsFn = (nombre, args, cuerpo) => ({ clase: 'funcion', nombre, ddl: `CREATE OR REPLACE FUNCTION public.${nombre.replace(/\(.*$/, '')}(${args})\n RETURNS text\n LANGUAGE plpgsql\nAS $function$ ${cuerpo} $function$`, dueno: 'postgres', estado: null });
    const c6 = clasificarLlamadas({ objetos: [conArgsFn('http_get(text)', 'u text', 'BEGIN RETURN u; END'), fn('usa_mi_http()', "BEGIN PERFORM public.http_get('x'); END"),
      fn('devuelve_ejemplo()', "BEGIN RETURN 'net.http_post(url := u)'::text; END"), fn('usa_header()', "BEGIN PERFORM extensions.http_header('a', 'b'); END"),
      fn('con_sf()', "BEGIN RETURN 'supabase_functions.algo'; END"), fn('citada()', 'BEGIN PERFORM "net"."http_post"(url := u); END')] });
    check('Llamadas: una función propia llamada http_get se conserva y quien la llama es "dudosa"; un literal con una llamada, http_header y supabase_functions sin llamar son "dudosas"; "net"."http_post"( queda inerte (Codex v5 H6)',
      c6.inertes.map((o) => o.nombre).join(',') === 'citada()' && c6.dudosas.map((o) => o.nombre).sort().join(',') === 'con_sf(),devuelve_ejemplo(),usa_header(),usa_mi_http()',
      JSON.stringify([c6.inertes.map((o) => o.nombre), c6.dudosas.map((o) => o.nombre)]));
    check('Lector: el cuerpo se lee aparte; un $q$--$q$ adentro es un texto (no un comentario) y lo que sigue es código; sin cerrar → no se pudo leer (Codex v5 H1, v6 H1)', (() => {
      const l = normalizarSql(cuerpoDe("CREATE FUNCTION public.f()\n RETURNS void\n LANGUAGE plpgsql\nAS $function$ BEGIN PERFORM $q$--$q$; PERFORM net.http_post(url := u); END $function$\n"));
      const m = normalizarSql(cuerpoDe("CREATE FUNCTION public.f()\n RETURNS void\n LANGUAGE plpgsql\nAS $function$ BEGIN PERFORM 'sin cerrar; END $function$\n"));
      const a = normalizarSql("SELECT jsonb_build_array(\n  '--', jsonb_build_object('apikey', -- nota\n  'ejemplo12345'))"), b = normalizarSql("SELECT jsonb_build_array('/*', jsonb_build_object('apikey', /* nota */ 'ejemplo12345'), '*/')");
      return /net\.http_post\(url := u\)/.test(l.n2) && l.ok && !m.ok && /'apikey', \n  'ejemplo12345'/.test(a.n1) && /'apikey',\s+'ejemplo12345'\), '\*\/'/.test(b.n1)
        && nombreBase('"Raro"(integer)') === 'Raro' && nombreBase('public.encolar_aviso(text)') === 'encolar_aviso'; })());
    // Codex v6 H6, H8: a quién se llama (esquema, tabla, mayúsculas), y un alias con forma de llamada.
    check('A quién se llama: pg_catalog.lower no es public.lower; INSERT INTO encolar_aviso(...) no es una llamada; "Avisar"() no es avisar(); public."Avisar"() sí (Codex v6 H6, H8)',
      !llamaAFirma('PERFORM pg_catalog.lower(NEW.nombre);', 'lower(text)') && llamaAFirma('PERFORM lower(x);', 'lower(text)')
      && !llamaAFirma('INSERT INTO public.encolar_aviso(id) VALUES (NEW.id);', 'encolar_aviso(text)') && llamaAFirma('PERFORM public.encolar_aviso(NEW.id);', 'encolar_aviso(text)')
      && !llamaAFirma('PERFORM public.avisar();', '"Avisar"()') && llamaAFirma('EXECUTE FUNCTION public."Avisar"()', '"Avisar"()') && !llamaAFirma('PERFORM public."Avisar"();', 'avisar()'));
    const alias = clasificarLlamadas({ objetos: [fn('alias_raro()', 'BEGIN PERFORM 1 AS "net.http_post("; END')] });
    check('Un alias "net.http_post(" no deja la función inerte (queda "dudosa") (Codex v6 H8)', !alias.inertes.length && alias.dudosas.length === 1);
    // Codex v5 H7: disparadores excluidos que se confirman (o no).
    const ov = [fn('encolar_aviso()', 'BEGIN END'), { ...conArgsFn('encolar_aviso(text)', 't text', 'BEGIN PERFORM net.http_post(url := t); END') }, fn('usa_aviso()', 'BEGIN PERFORM public.encolar_aviso(); RETURN NULL; END')];
    const exc = [{ clase: 'disparador', nombre: 'public.t.t1', motivo: 'm', funcion: 'usa_aviso()', por: 'cadena' }, { clase: 'disparador', nombre: 'public.t.t2', motivo: 'm', funcion: 'encolar_aviso(text)', por: 'llama' },
      { clase: 'disparador', nombre: 'public.t.t3', motivo: 'm', funcion: 'supabase_functions.http_request()', por: 'externa' }];
    const f7 = { objetos: ov, excluidos: exc }, f7b = { objetos: ov.slice(1), excluidos: exc };
    check('Exclusiones: con una sobrecarga que no llama, la exclusión "por cadena" no se confirma (frena); sin esa sobrecarga, sí; las externas y las de inertes, siempre (Codex v5 H7)',
      exclusionesSinConfirmar(f7, clasificarLlamadas(f7).inertes).map((x) => x.nombre).join(',') === 'public.t.t1' && exclusionesSinConfirmar(f7b, clasificarLlamadas(f7b).inertes).length === 0);
    check('Un disparador que se copiaría con una función inerte o dudosa se ve, también con el nombre entre comillas (Codex v6 H8)', disparadoresConLlamadas({ objetos: [{ clase: 'disparador', nombre: 'public.t.x', ddl: 'CREATE TRIGGER x AFTER INSERT ON public.t FOR EACH ROW EXECUTE FUNCTION encolar_aviso()' }] }, [ov[0]]).join(',') === 'public.t.x'
      && disparadoresConLlamadas({ objetos: [{ clase: 'disparador', nombre: 'public.t.y', ddl: 'CREATE TRIGGER y AFTER INSERT ON public.t FOR EACH ROW EXECUTE FUNCTION public."Avisar"()' }] }, [{ nombre: '"Avisar"()' }]).join(',') === 'public.t.y');
    // Codex v6 H6, H7: una tabla con el nombre de la función, y las exclusiones por la condición WHEN, nunca se confirman solas.
    const f7c = { objetos: [...ov.slice(1), { clase: 'tabla', nombre: 'public.encolar_aviso', ddl: '', dueno: 'postgres', estado: null }], excluidos: exc };
    const f7d = { objetos: ov.slice(1), excluidos: [{ clase: 'disparador', nombre: 'public.t.t4', motivo: 'm', funcion: 'encolar_aviso(text)', por: 'condicion' }] };
    check('Exclusiones: con una tabla propia del mismo nombre que la función, la cadena no se confirma; una por la condición WHEN nunca se confirma sola (Codex v6 H6, H7)',
      exclusionesSinConfirmar(f7c, clasificarLlamadas(f7c).inertes).map((x) => x.nombre).join(',') === 'public.t.t1' && exclusionesSinConfirmar(f7d, clasificarLlamadas(f7d).inertes).length === 1);
  // Codex v5 H4: un rol de la API que usa o puede asumir un rol cuyos permisos no se copian.
  check('Roles: un rol de la API que pertenece a agentes_ro de cualquier forma (también sin heredar ni poder asumirlo directo, por ejemplo con SET a un rol intermedio que lo hereda) se ve; el usuario que carga no cuenta (Codex v5 H4, v6 H5)', rolesConPermisosNoCopiados({ usuario: 'postgres', otros_roles: ['agentes_ro'],
    roles: [{ rol: 'authenticated', efectivos: [{ rol: 'agentes_ro', usa: true, set: false }] }, { rol: 'anon', efectivos: [{ rol: 'puente', usa: false, set: true }, { rol: 'agentes_ro', usa: false, set: false }] }, { rol: 'postgres', efectivos: [{ rol: 'agentes_ro', usa: true, set: true }] }] }).join(',') === 'authenticated → agentes_ro,anon → agentes_ro');
  // Codex v5 H8: las comprobaciones de las inertes, con casos que tienen que fallar.
  {
    const a = new Map([['1', { k: 'f', retset: false, ident: 'a integer', args: 'a integer', res: 'void', nom: 'public.f' }]]), e = new Map([['1', 'CUERPO']]);
    const bien = { oid: '1', k: 'f', retset: false, ident: 'a integer', args: 'a integer', res: 'void', prosrc: 'CUERPO', prosecdef: false, sin_config: true, nd: 0, lang: 'plpgsql', estricta: false, volatil: 'v', paralelo: 'u', sin_fugas: false };
    const casos = [[{ args: 'a bigint', ident: 'a bigint' }, 'cambió'], [{ res: 'text' }, 'cambió'], [{ retset: true }, 'cambió'], [{ prosrc: 'otro' }, 'cuerpo'], [{ prosecdef: true }, 'atributos'], [{ sin_config: false }, 'atributos'], [{ lang: 'sql' }, 'atributos'],
      [{ estricta: true }, 'atributos'], [{ volatil: 'i' }, 'atributos'], [{ paralelo: 's' }, 'atributos'], [{ sin_fugas: true }, 'atributos']];
    check('Inertes: el estado previsto pasa; cambiar argumentos, resultado, SETOF, cuerpo, SECURITY DEFINER, configuración, lenguaje, STRICT, volatilidad, PARALLEL o LEAKPROOF FALLA; falta o sobra una → FALLA (Codex v5 H8, v6 H11)',
      revisarInertes(a, [bien], e).length === 0 && casos.every(([cambio, que]) => revisarInertes(a, [{ ...bien, ...cambio }], e).some((x) => x.includes(que)))
      && revisarInertes(a, [], e).length > 0 && revisarInertes(a, [bien, { ...bien, oid: '2' }], e).length > 0);
    const o = (nombre, ddl, dueno = 'postgres') => ({ clase: 'funcion', nombre, ddl, dueno, estado: null });
    const fotoA = { objetos: [o('f()', 'A'), o('g()', 'B')] }, inertesA = [fotoA.objetos[0]];
    const despues = (cambios) => ({ objetos: [o('f()', "RAISE 'MM-INERTE'"), o('g()', 'B')].map((x) => ({ ...x, ...(cambios[x.nombre] || {}) })).filter((x) => !x.borrar) });
    check('Comparación final: solo cambian las inertes previstas, con su dueño y el cuerpo inerte; otra función cambiada, una inerte sin cambiar, de otro dueño, faltante o con otro cuerpo → FALLA (Codex v5 H8)',
      revisarFinalInertes(fotoA, despues({}), inertesA).length === 0
      && [{ 'g()': { ddl: 'C' } }, { 'f()': { ddl: 'A' } }, { 'f()': { dueno: 'otro' } }, { 'f()': { borrar: true } }, { 'f()': { ddl: 'otro cuerpo' } }].every((x) => revisarFinalInertes(fotoA, despues(x), inertesA).length > 0));
  }
    const conArgs = (args) => ({ ddl: `CREATE OR REPLACE FUNCTION public.f(${args})\n RETURNS void\n LANGUAGE plpgsql\nAS $function$ BEGIN END $function$` });
    check('Valores por defecto en los argumentos: se ven (DEFAULT, =) y no se confunden con el cuerpo (Codex v4 H3)', conValoresPorDefecto(conArgs("p_id bigint DEFAULT nextval('public.folio_seq'::regclass)"))
      && conValoresPorDefecto(conArgs('a integer = 1')) && !conValoresPorDefecto(conArgs('a integer, OUT b text')) && !conValoresPorDefecto(conArgs('')));
  }
  check('CSV: el encabezado con cada campo entre comillas también se reconoce; un encabezado mal cerrado no (Codex v4 H11)',
    esArchivoDeFoto(`"marca","parte","de","md5_total","contenido"\r\n"${FORMATO_FOTO}","1","1","x","y"`) && esArchivoDeFoto(`marca,parte,de,md5_total,contenido\r\n${FORMATO_FOTO},1,1,x,y`)
    && !esArchivoDeFoto(`"marca,parte,de,md5_total,contenido\r\n${FORMATO_FOTO},1,1,x,y`) && !esArchivoDeFoto(`marca,parte,de,md5_total,contenido\r\notra,1,1,x,y`));
  check('Lector de SQL: comentarios anidados, E-strings con \\\' y etiquetas $ de cualquier largo (Codex v3 H7)', (() => {
    const a = nivelSuperior('x /* a /* b */ , c */ , y'), b = nivelSuperior("E'a\\',b', c"), et = '$' + 'e'.repeat(80) + '$', c = nivelSuperior(`${et};,${et}`);
    return a.comas === 1 && b.comas === 1 && c.comas === 0 && c.puntoycoma === 0 && c.balanceado; })());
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
  // Los que la revisión de Codex encontró sin detectar en la vuelta 2 (H2), con valores inventados:
  ['constructor JSON en varias líneas (Codex v2)', "SELECT jsonb_build_object('apikey',\n    'ejemplo12345')"],
  ['autenticación HTTP Basic (Codex v2)', `SELECT jsonb_build_object('Authorization', 'Basic dXNlcjpwYXNz')`],
  ['Bearer corto (Codex v2)', `SELECT jsonb_build_object('Authorization', 'Bearer abc12345')`],
  ['clave entre $$ (Codex v2)', 'DECLARE v_token text := $$ejemplo12345$$;'],
  ['contraseña con espacios (Codex v2)', `v_password := 'clave con espacios';`],
  ['clave en la ruta de un webhook (Codex v2)', `SELECT 'https://example.invalid/hooks/ejemplo12345'`],
  // Los que la revisión de Codex encontró sin detectar en la vuelta 3 (H1), con valores inventados:
  ['contraseña en un texto E\'...\' (Codex v3)', `v_password := E'ejemplo12345';`],
  ['constructor JSON con el valor entre $$ (Codex v3)', 'SELECT jsonb_build_object(\'apikey\', $$ejemplo12345$$)'],
  ['etiqueta $t1$ con dígitos (Codex v3)', 'v_token := $t1$ejemplo12345$t1$;'],
  ['clave escrita y concatenada (Codex v3)', `SELECT jsonb_build_object('apikey', 'ejemplo12345' || v_sufijo)`],
  // Codex v4 H1 (valores inventados):
  ['Bearer concatenado con una clave escrita (Codex v4)', `SELECT jsonb_build_object('Authorization', 'Bearer ' || 'ejemplo12345')`],
  ['un comentario antes del valor (Codex v4)', `SELECT jsonb_build_object('apikey', /* proveedor */ 'ejemplo12345')`],
  ['contraseña con una comilla duplicada adentro (Codex v4)', `v_password := 'abc''defghijk';`],
  ['etiqueta $t1$ con un $ adentro del valor (Codex v4)', 'v_token := $t1$abc$defghijk$t1$;'],
  ['token de renovación (refresh_token) (Codex v4)', `SELECT jsonb_build_object('refresh_token', 'ejemplo12345')`],
  // Vuelta 5 (Codex H1, H2):
  ['un "--" dentro de un texto y un comentario antes del valor (Codex v5 H1)', `SELECT jsonb_build_array('--', jsonb_build_object('apikey', /* nota */ 'ejemplo12345'))`],
  ['clave entre $ en varias líneas (Codex v5 H2)', 'v_token := $q$abc\ndefghijk$q$;'],
  ['contraseña E\'\' con \\\' adentro (Codex v5 H2)', "v_password := E'ab\\'cdefghijk';"],
  ['Bearer concatenado con una clave entre paréntesis (Codex v5 H2)', `SELECT jsonb_build_object('Authorization', 'Bearer ' || ('ejemplo12345'))`],
  ['clave JSON entre paréntesis y con conversión (Codex v5 H2)', `SELECT jsonb_build_object('apikey', ('ejemplo12345'::text))`],
  ['clave JSON con una comilla doble adentro (Codex v5 H2)', `SELECT jsonb_build_object('apikey', 'abc"defghijk')`],
  ['refresh_token en una dirección web (Codex v5 H2)', `SELECT 'https://example.invalid/x?refresh_token=ejemplo12345'`],
  ['id_token en una dirección web (Codex v5 H2)', `SELECT 'https://example.invalid/x?a=1&id_token=ejemplo12345'`],
  ['client_secret en una dirección web (Codex v5 H2)', `SELECT 'https://example.invalid/x?client_secret=ejemplo12345'`],
  // Vuelta 6 (Codex H1, H2, H9):
  ['un "--" en un texto, la clave y un comentario de línea de verdad (Codex v6 H1)', "SELECT jsonb_build_array(\n  '--', jsonb_build_object('apikey', -- nota\n  'ejemplo12345'))"],
  ['textos "/*" y "*/" alrededor de una clave con un comentario de verdad (Codex v6 H1)', "SELECT jsonb_build_array(\n  '/*',\n  jsonb_build_object('apikey', /* nota */ 'ejemplo12345'),\n  '*/')"],
  ['clave JSON con ::text (Codex v6 H2)', `SELECT jsonb_build_object('apikey'::text, 'ejemplo12345')`],
  ['valor U&\'\' (Codex v6 H2)', `v_token := U&'ejemplo12345';`],
  ['valor entre $ñ$ (Codex v6 H2)', 'v_token := $ñ$ejemplo12345$ñ$;'],
  ['dos textos cortos pegados por un salto de línea (Codex v6 H2)', "v_token := 'abcd'\n           'efghijkl';"],
  ['ocho caracteres con una barra invertida común (Codex v6 H2)', "v_token := 'abc\\defg';"],
  ['textos cortos concatenados (Codex v6 H2)', `SELECT jsonb_build_object('apikey', 'abc' || 'defghijk')`],
  ['un nombre de metadato con un valor que no es una palabra (Codex v6 H9)', `DECLARE v_token_header text := 'ejemplo12345';`],
];
// Textos legítimos que NO tienen que frenar (falsos positivos que encontró Codex en la vuelta 2):
const NEGATIVOS = [
  ['un nombre largo en CamelCase', 'CREATE TABLE public.StockPorSucursalActualizadoEn2026 (id int)'],
  ['un UUID con grupos numéricos', `SELECT '11111111-1111-4111-8111-111111111111'::uuid`],
  ['otro UUID', `SELECT '54321abc-1234-4234-8234-abcd12345678'::uuid`],
  ['una contraseña calculada (no escrita)', `UPDATE public.usuarios SET password = crypt(v_clave, gen_salt('bf')) WHERE id = 1`],
  ['un mensaje de error', `RAISE EXCEPTION 'Token expirado, volvé a entrar'`],
  ['un monto redondo en un comentario', `-- de 1 a 1.000.000 USD (límite técnico)`],
  ['la búsqueda del secreto en la bóveda', `SELECT s.decrypted_secret FROM vault.decrypted_secrets s WHERE s.name = 'push_secret'`],
  // Falsos positivos que encontró Codex en la vuelta 3 (H12):
  ['una ruta legítima con letras y números', `SELECT 'https://proyecto.supabase.co/functions/v1/cliente-2025'`],
  ['un UUID en una ruta', `SELECT 'https://example.invalid/items/54321abc-1234-4234-8234-abcd12345678'`],
  ['el nombre de un encabezado en una variable de token (Codex v5)', `DECLARE v_token_header text := 'Authorization';`],
  ['el tipo de token en una variable (Codex v5)', `DECLARE v_token_type text := 'refresh_token';`],
  ['un estado de token (Codex v6 H9)', `DECLARE v_token_status text := 'pendiente';`],
  ['un vencimiento de token (Codex v6 H9)', `DECLARE v_token_expiration text := 'infinity';`],
  ['una columna entre comillas como valor de un JSON (Codex v6 H9)', `SELECT jsonb_build_object('token', "token_actual") FROM public.integraciones`],
  ['otra columna con el mismo nombre (Codex v6 H9)', `SELECT jsonb_build_object('refresh_token', "refresh_token") FROM public.integraciones`],
  ['un texto corto entre $q$ en una variable de token (Codex v6 H9)', 'v_token := $q$x$q$; PERFORM $q$y$q$;'],
  ['un texto vacío entre $q$ (Codex v6 H9)', 'DECLARE v_token text := $q$$q$;'],
];
const PERSONALES = [
  ['correo', `SELECT 'ana@gmail.com'`], ['teléfono internacional', `SELECT '+54 9 11 5555-1234'`],
  ['teléfono local (Codex H2)', `SELECT '11 5555-1234'`], ['CUIT', `SELECT '20-12345678-9'`], ['DNI', `SELECT '12.345.678'`],
  ['teléfono sin separadores, con contexto (Codex v2)', `v_telefono := '1123456789';`],
  ['CUIT sin separadores, con contexto (Codex v2)', `IF p_cuit = '20123456789' THEN`], ['DNI sin separadores, con contexto (Codex v2)', `v_dni := '12345678';`],
  ['DNI con puntos que termina en 000, con contexto (Codex v3)', `v_dni := '12.345.000';`],
];
const NEGATIVO_RELOJ = `SELECT s.decrypted_secret INTO v_clave FROM vault.decrypted_secrets s WHERE s.name = 'disparador_secret'; SELECT net.http_get(url := 'https://iphonemood.com/api/meli/worker?modo=push', headers := jsonb_build_object('Authorization', 'Bearer ' || v_clave));`;
for (const [n, ddl] of CASOS) check(`Revisión: detecta ${n}`, revisarFoto(conDdl(ddl)).credenciales.length > 0);
for (const [n, ddl] of PERSONALES) check(`Revisión: detecta un dato personal (${n})`, revisarFoto(conDdl(ddl)).personales.length > 0);
for (const [n, ddl] of NEGATIVOS) { const r = revisarFoto(conDdl(ddl)); check(`Revisión: NO frena por ${n} (Codex v2)`, !r.credenciales.length && !r.personales.length, JSON.stringify([...r.credenciales, ...r.personales])); }
check('Revisión: la clave leída de la bóveda (no escrita) y "Bearer " || variable NO son credenciales; la llamada y la dirección se informan',
  (() => { const r = revisarFoto(conDdl(NEGATIVO_RELOJ)); return r.credenciales.length === 0 && r.personales.length === 0 && r.llamadas.length === 1 && r.direcciones[0].hosts[0] === 'iphonemood.com'; })());
// Lo que viaja en una foto (funciones, vistas, políticas, disparadores, tablas e índices) de los scripts del repo, CON sus
// comentarios (pg_get_functiondef los conserva dentro del cuerpo). Más abajo, además, sobre lo que da pg_get_functiondef de verdad.
const dirScripts = path.join(RAIZ, 'db', 'para-correr');
const DEL_REPO = fs.readdirSync(dirScripts).filter((x) => x.endsWith('.sql')).flatMap((x) => sentencias(fs.readFileSync(path.join(dirScripts, x), 'utf8'))
  .map((s) => s.trim()).filter((s) => !/^--/.test(s) || /\n\s*CREATE/i.test(s)).map((s) => s.replace(/^(\s*--[^\n]*\n)+/, '').trim()).filter((s) => /^CREATE (OR REPLACE )?(FUNCTION|PROCEDURE|VIEW|POLICY|TRIGGER|TABLE|INDEX|UNIQUE INDEX)\b/i.test(s))
  .map((s, k) => ({ clase: 'funcion', nombre: `${x} #${k + 1}`, ddl: s })));
{
  const r = revisarFoto({ objetos: DEL_REPO, rls: { politicas: [] }, excluidos: [] });
  check(`Revisión: las ${DEL_REPO.length} funciones, vistas, políticas, disparadores, tablas e índices de los scripts del repo no dan credenciales ni datos personales`, r.credenciales.length === 0 && r.personales.length === 0, JSON.stringify([...r.credenciales, ...r.personales].slice(0, 10)));
  const s = sanear(`valor inválido "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZSJ9.abc" para ana@gmail.com`);
  check('Mensajes de error: sin credenciales ni correos (Codex H6)', !/eyJhbGci|ana@gmail/.test(s) && /\*\*\*/.test(s), s);
  const s2 = sanear('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.firmaSecreta');
  check('Mensajes de error: no sobrevive NINGÚN segmento del token, tampoco la firma (Codex v2 H6)', !/firmaSecreta|eyJ|\.abc/.test(s2) && !/\.abc/.test(s), `${s2} · ${s}`);
  const s3 = sanear('Authorization: Basic dXNlcjpwYXNz'), s4 = sanear('Authorization: Bearer abc12345');
  const e5 = errorCorto({ code: '22P02', message: 'invalid input syntax for type integer: "ejemplo12345"' }, new Set(['stock'])), e6 = errorCorto({ code: '42P01', message: 'relation "stock" does not exist' }, new Set(['stock']));
  check('Mensajes de error: encabezados sin comillas y valores entre comillas que no son nombres de la foto, tapados (Codex v3 H11)',
    !/dXNlcjpwYXNz/.test(s3) && !/abc12345/.test(s4) && !/ejemplo12345/.test(e5) && /^22P02: /.test(e5) && /"stock"/.test(e6), [s3, s4, e5, e6].join(' · '));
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
  -- Y a traves de DOS funciones propias (Codex v2 H4): tampoco.
  CREATE FUNCTION public.encolar_aviso(u text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN PERFORM net.http_post(url := u); END $$;
  CREATE FUNCTION public.avisar_doble() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM public.encolar_aviso(TG_ARGV[0]); RETURN NEW; END $$;
  CREATE TRIGGER avisar_doble AFTER UPDATE ON public.con_serial FOR EACH ROW EXECUTE FUNCTION public.avisar_doble('https://hook-doble.example.invalid/x');
  -- Una funcion de public con el nombre de una del catalogo y una firma mas especifica (Codex v2 H5): la consulta NUNCA la usa.
  CREATE FUNCTION public.array_to_string(text[], text) RETURNS text LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'NO SE TENIA QUE EJECUTAR'; END $$;
  -- El dueno se saco a si mismo un permiso (Codex v2 H7): se conserva.
  REVOKE TRUNCATE ON public.con_serial FROM postgres;
  -- Un rol revisado (contemplado) con permisos: se informa, no se copia.
  DO $r$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agentes_ro') THEN CREATE ROLE agentes_ro NOLOGIN; END IF; END $r$;
  GRANT SELECT ON public.stock TO agentes_ro;
  -- Un disparador que llama a internet a traves de una funcion PROPIA (H4): su definicion y sus argumentos no viajan.
  CREATE FUNCTION public.avisar_afuera() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM net.http_post(url := TG_ARGV[0]); RETURN NEW; END $$;
  CREATE TRIGGER avisar_afuera AFTER INSERT ON public.con_serial FOR EACH ROW EXECUTE FUNCTION public.avisar_afuera('https://hook-indirecto.example.invalid/x');
  -- Codex v3: llamadas con el nombre entre comillas y con un comentario en el medio (H4); un disparador INSTEAD OF sobre una
  -- vista (H8); una tabla llamada token (H12: en el JSON entero parecia un par clave-valor); el dueno sin USAGE en un tipo (H5 D).
  CREATE FUNCTION public.avisar_citado() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM "net"."http_post"(url := TG_ARGV[0]); RETURN NEW; END $$;
  CREATE TRIGGER avisar_citado AFTER INSERT ON public.cajas FOR EACH ROW EXECUTE FUNCTION public.avisar_citado('https://hook-citado.example.invalid/x');
  CREATE FUNCTION public.avisar_comentado() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM "public"."encolar_aviso" /* comentario */ (TG_ARGV[0]); RETURN NEW; END $$;
  CREATE TRIGGER avisar_comentado AFTER DELETE ON public.con_serial FOR EACH ROW EXECUTE FUNCTION public.avisar_comentado('https://hook-comentado.example.invalid/x');
  CREATE FUNCTION public.vista_escribir() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
  CREATE TRIGGER vista_escribir INSTEAD OF INSERT ON public.extra_vista FOR EACH ROW EXECUTE FUNCTION public.vista_escribir();
  CREATE TABLE public.token (id int PRIMARY KEY);
  REVOKE USAGE ON TYPE public.color FROM postgres;
  -- Codex v4: funciones que llaman de verdad, con todas las formas que se vuelven inertes (TABLE con http() sin esquema; SETOF
  -- con SECURITY DEFINER y search_path; OUT/INOUT con comentarios anidados; VARIADIC; un procedimiento); una cadena con
  -- comentarios anidados y un '--' dentro de un texto; un nombre que contiene http_get; columnas y argumentos que antes se
  -- rechazaban por error (unique_id, check_in, likes, checklist, ARRAY[1, 2]).
  CREATE FUNCTION public.llama_tabla(u text) RETURNS TABLE(a integer, b text) LANGUAGE plpgsql AS $$ BEGIN PERFORM http(('GET', u, NULL, NULL, NULL)::http_request); RETURN; END $$;
  CREATE FUNCTION public.llama_setof() RETURNS SETOF public.stock LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$ BEGIN PERFORM net.http_get('https://setof.example.invalid/x'); RETURN; END $$;
  CREATE FUNCTION public.llama_out(IN a integer, OUT b integer, INOUT c text) LANGUAGE plpgsql AS $$ BEGIN PERFORM net.http_post /* nota /* interna */ fin */ (url := c); b := a; END $$;
  CREATE FUNCTION public.llama_variadic(VARIADIC xs text[]) RETURNS integer LANGUAGE plpgsql AS $$ BEGIN PERFORM net.http_get(xs[1]); RETURN 1; END $$;
  CREATE PROCEDURE public.llama_proc(p integer) LANGUAGE plpgsql AS $$ BEGIN PERFORM net.http_get('https://proc.example.invalid/x'); END $$;
  CREATE FUNCTION public.avisar_anidado() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM 'hola--'; PERFORM public.encolar_aviso /* nota /* interna */ fin */ (TG_ARGV[0]); RETURN NEW; END $$;
  CREATE TRIGGER avisar_anidado AFTER UPDATE ON public.cajas FOR EACH ROW EXECUTE FUNCTION public.avisar_anidado('https://hook-anidado.example.invalid/x');
  CREATE FUNCTION public.audit_http_get() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$;
  CREATE TABLE public.columnas_raras (id integer PRIMARY KEY, unique_id uuid, check_in timestamp without time zone, likes integer, checklist text, constraint_name text,
    etiquetas integer[] DEFAULT ARRAY[1, 2], matriz integer[] DEFAULT ARRAY[[1, 2], [3, 4]]);
  CREATE FUNCTION public.con_arreglo(p integer[] DEFAULT ARRAY[1, 2], OUT n integer, INOUT m text[] DEFAULT ARRAY['a', 'b']) LANGUAGE plpgsql AS $$ BEGIN n := cardinality(p); END $$;
  ALTER PUBLICATION supabase_realtime ADD TABLE public.stock;`;

// Con PG_BIN (la carpeta bin de un PostgreSQL, por ejemplo el 17 de producción) se usan esos programas en vez del de las pruebas.
async function levantar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-foto-')); const port = 56000 + Math.floor(Math.random() * 5000);
  let srv;
  if (process.env.PG_BIN) {
    const bin = (x) => path.join(process.env.PG_BIN, process.platform === 'win32' ? `${x}.exe` : x);
    const pw = path.join(dir, 'pw'); fs.writeFileSync(pw, 'x');
    const datos = path.join(dir, 'datos');
    const r1 = spawnSync(bin('initdb'), ['-D', datos, '-U', 'postgres', '--pwfile', pw, '-A', 'scram-sha-256', '--encoding=UTF8', '--locale=C'], { encoding: 'utf8' });
    if (r1.status !== 0) throw new Error('initdb: ' + (r1.stderr || r1.error));
    // stdio 'ignore': en Windows el servidor hereda la salida de pg_ctl y spawnSync esperaría para siempre.
    const r2 = spawnSync(bin('pg_ctl'), ['-D', datos, '-o', `-p ${port} -c listen_addresses=127.0.0.1`, '-l', path.join(dir, 'log'), '-w', 'start'], { stdio: 'ignore', timeout: 60000 });
    if (r2.status !== 0) throw new Error('pg_ctl: ' + (fs.existsSync(path.join(dir, 'log')) ? fs.readFileSync(path.join(dir, 'log'), 'utf8') : r2.error));
    srv = { stop: async () => { spawnSync(bin('pg_ctl'), ['-D', datos, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', timeout: 60000 }); } };
  } else {
    srv = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'x', port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
    await srv.initialise(); await srv.start();
  }
  const c = new pg.Client({ host: '127.0.0.1', port, user: 'postgres', password: 'x', database: 'postgres' }); await c.connect();
  return { srv, dir, port, c, uri: `postgresql://postgres:x@127.0.0.1:${port}/postgres` };
}
const apagar = async (x) => { await x.c.end().catch(() => {}); await x.srv.stop().catch(() => {}); fs.rmSync(x.dir, { recursive: true, force: true }); };
// CSV como lo baja Supabase: encabezado y comillas solo cuando hacen falta (o todo entre comillas, la otra forma común).
const campo = (v, todo) => { const s = v == null ? '' : String(v); return todo || /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const aCsv = (rows, todo = false) => [['marca', 'parte', 'de', 'md5_total', 'contenido'].map((k) => campo(k, todo)).join(','), ...rows.map((r) => ['marca', 'parte', 'de', 'md5_total', 'contenido'].map((k) => campo(r[k], todo)).join(','))].join('\r\n') + '\r\n';
// Una foto cambiada a propósito, con su huella recalculada (como si alguien la hubiera cambiado en la carpeta).
const csvDeTexto = (t) => ({ csv: aCsv([{ marca: FORMATO_FOTO, parte: 1, de: 1, md5_total: md5(t), contenido: t }]), h: md5(t) });
const csvDeFoto = (foto) => csvDeTexto(JSON.stringify(foto));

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
// Con SQL_ANTERIOR=<archivo>: en varios estados de las bases, la consulta tiene que dar EXACTAMENTE lo mismo que esa versión
// anterior (para cambios que no deben cambiar el resultado, como escribir los operadores con OPERATOR(pg_catalog.x)).
const SQL_ANTERIOR = process.env.SQL_ANTERIOR ? fs.readFileSync(process.env.SQL_ANTERIOR, 'utf8') : null;
const igualQueAnterior = async (c, donde) => {
  if (!SQL_ANTERIOR) return;
  const a = JSON.stringify((await c.query(SQL_ANTERIOR)).rows), b = JSON.stringify((await c.query(SQL_FOTO)).rows);
  check(`La consulta da EXACTAMENTE lo mismo que la versión anterior (${donde}, ${b.length} caracteres)`, a === b, `${a.slice(0, 200)} ≠ ${b.slice(0, 200)}`);
};

try {
  console.log(`  (PostgreSQL de estas pruebas: ${(await real.c.query('SHOW server_version')).rows[0].server_version})`);
  // ── La misma revisión en PostgreSQL (la que corre la consulta) y acá: mismos aciertos en todos los textos ──
  {
    const bloque = SQL_FOTO.slice(SQL_FOTO.indexOf('-- PATRONES-INICIO'), SQL_FOTO.indexOf('-- PATRONES-FIN')).split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
    const textos = [...CASOS.map((x) => x[1]), ...PERSONALES.map((x) => x[1]), ...NEGATIVOS.map((x) => x[1]), NEGATIVO_RELOJ, ...DEL_REPO.map((o) => o.ddl)];
    const { rows } = await real.c.query(`SELECT t.n::int AS n, pt.tipo FROM unnest($1::text[]) WITH ORDINALITY AS t(x, n)
      JOIN (VALUES ${bloque}) AS pt(categoria, tipo, re, i) ON CASE WHEN pt.i THEN t.x ~* pt.re ELSE t.x ~ pt.re END`, [textos]);
    const enPg = new Set(rows.map((r) => `${r.n} ${r.tipo}`));
    const enJs = new Set(textos.flatMap((t, k) => patronesFoto().filter((p) => p.re.test(t)).map((p) => `${k + 1} ${p.tipo}`)));
    const solo = [...enPg].filter((x) => !enJs.has(x)).concat([...enJs].filter((x) => !enPg.has(x)).map((x) => 'js ' + x));
    check(`Revisión: PostgreSQL y la herramienta dan exactamente lo mismo en ${textos.length} textos (casos, negativos y scripts del repo)`, solo.length === 0, solo.slice(0, 8).join('; '));
    // Codex v5 H3: toda llamada que la herramienta reconoce (y deja inerte) la consulta también la ve como mención (así su
    // disparador ya quedó afuera), con cualquier cosa delante.
    const muestras = ['net.http_post(', '"net"."http_get" (', 'NET . http_delete(', 'http(', 'http_get(', '"http_post"(', 'extensions.http_get(', '"extensions"."http"(',
      'dblink(', 'dblink_exec (', 'cron.schedule(', '"cron"."unschedule"(', 'cron . alter_job(', 'supabase_functions.http_request(', 'pg_background_launch(', 'pg_background_result ('];
    const antes = ['', ' ', '(', ',', ';', '=', ':=', '/', '*/', '\n', 'PERFORM ', 'SELECT ', '||', '[', '-', '@', '.', '+', '*', '%', '^', '0-', 'postgres.', 'PERFORM -']; // los diez últimos: Codex v6 H3
    const combos = muestras.flatMap((m) => antes.map((a) => `${a}${m}`));
    const reJs = new RegExp(FORMAS_LLAMADA.join('|'), 'i');
    const llam = patronesFoto().find((p) => p.categoria === 'llamada');
    const { rows: men } = await real.c.query(`SELECT t.x FROM unnest($1::text[]) AS t(x) JOIN (VALUES ${bloque}) AS pt(categoria, tipo, re, i) ON pt.categoria = 'llamada' AND t.x ~* pt.re`, [combos]);
    const vistos = new Set(men.map((r) => r.x));
    const faltan = combos.filter((x) => reJs.test(x) && (!vistos.has(x) || !llam.re.test(x)));
    check(`Llamadas: cada una de las ${combos.length} formas que la herramienta deja inertes también es una mención para la consulta (PostgreSQL y JS) (Codex v5 H3)`, faltan.length === 0 && combos.every((x) => reJs.test(x)), faltan.slice(0, 6).join(' · '));
    // Codex v6 H1/H10: el lector de SQL de la consulta (sus CTE, tal cual, sobre estos textos) y normalizarSql dan EXACTAMENTE lo
    // mismo (n1, n2 y si se pudo leer), en los casos, los scripts del repo y una lista de bordes.
    const BORDES = ['', "'", "''", "'''", "''''", "'it''s'", "E'a\\'b'", "E'a\\\\'", "e'x\\\\\\'y'", "U&'d\\0061t'", "x E'a'", "xE'a'", '"a""b"', '"net.http_post("', '$$a$$',
      '$a$ $b$ x $b$ $a$', '$ñ$x$ñ$', 'a$b$c', '$1 + $2', '$$', '$q$ sin cerrar', '-- c\nx', '-- c\r\nx', '-- c\rx', 'a--b', 'a - -b', '/* a /* b */ c */ x', '/*/ x */ y', '/* ** */ z', '**/',
      '/* sin cerrar', 'x /* a */ /* b */ y', "'--' -- c\n'v'", "'/*' /* c */ '*/'", "E'\\\\' 'x'", "'😀😀😀😀'", '"😀"', '$😀$x$😀$', "SELECT 'a'\n'b'", '\\', 'x\\y', "E'\\\n'",
      "v_token := E'abc\\\ndefghijk';", "PERFORM -cron.schedule('* * * * *', TG_ARGV[0]);", "PERFORM '/*'; PERFORM cron /* nota */ .schedule('a'); PERFORM '*/';", '"a"."b"("c")', "'a'::text || 'b'",
      "$f$ $g$ $f$", "$$ '' $$", '-', '/', '*', '-/', '/-', "E'\\'", "'\\'", 'x"y', "$a$b$a$c$a$",
      // Codex v7 H1: continuación de un E'...' (como xqs de PostgreSQL).
      "SELECT E'a'\n'b\\'c'", "SELECT jsonb_build_array(E'a'\n'b\\'--', jsonb_build_object('apikey', /* nota */ 'ejemplo12345'))",
      "BEGIN\n  PERFORM E'a'\n'b\\'--'; PERFORM cron /* nota */ .schedule('* * * * *', TG_ARGV[0]);\n  RETURN NEW;\nEND", "E'a' -- c\n  'b\\'c'", "E'a' /* c */\n'b\\'c'",
      "E'a'\r\n'b\\'c'", "E'a'\n\n  'x\\'y' 'z'", "E'a' 'b'", "E'a'\nE'b\\'c'", "E'a' x\n'b'", "E'a'\n -- uno\n -- dos\n'b\\'c'", "'a'\n'b\\'c'"];
    // Codex v7 (prueba 26): delimitadores justo en los bordes de las listas de a 50 piezas.
    for (const pos of [47, 48, 49, 50, 51, 97, 98, 99, 100, 101]) for (const tk of ['--c\n', '/* c */', "''", '""', "E'\\''", "$t$ x $t$", "'a''b'", "E'a'\n'b\\'c'"]) BORDES.push(`x${'-y'.repeat(pos)}${tk} z`);
    // Y JS contra el resultado esperado escrito a mano (la igualdad PG/JS no descubre un error compartido).
    const ESPERADOS = [["SELECT E'a'\n'b\\'c'", "SELECT E'a'\n'b\\''c'", true],
      ["SELECT jsonb_build_array(E'a'\n'b\\'--', jsonb_build_object('apikey', /* nota */ 'ejemplo12345'))", "SELECT jsonb_build_array(E'a'\n'b\\''--', jsonb_build_object('apikey',    'ejemplo12345'))", true],
      ["E'a' -- c\n  'b\\'c'", "E'a' \n  'b\\''c'", true], ["E'a' /* c */\n'b\\'c'", "E'a'   \n'b\\'c'", false], ["'a'\n'b\\'c'", "'a'\n'b\\'c'", false],
      ["x $q$ it's -- no $q$ -- si\ny", "x ' it''s -- no ' \ny", true], ['/* a /* b */ c */x', '  x', true], ["E'\\\\'", "E'\\\\'", true]];
    const malEsperados = ESPERADOS.filter(([t, n1, ok]) => { const j = normalizarSql(t); return j.n1 !== n1 || j.ok !== ok; }).map(([t]) => JSON.stringify(t));
    check('Lector: resultados esperados escritos a mano (continuación de E, comentarios, $etiqueta$) (Codex v7 H1)', malEsperados.length === 0, malEsperados.join(' · '));
    const ini = SQL_FOTO.indexOf('lex_piezas AS MATERIALIZED ('), fin = SQL_FOTO.indexOf('-- Funciones propias que mencionan una llamada');
    const lexSql = SQL_FOTO.slice(ini, fin).trim().replace(/,$/, '');
    const corpus = [...textos, ...DEL_REPO.filter((o) => o.clase === 'funcion' || o.clase === 'procedimiento').map((o) => cuerpoDe(o.ddl)), ...BORDES];
    const { rows: lx } = await real.c.query(`WITH RECURSIVE funcs(oid, cuerpo) AS (SELECT u.n::oid, u.t FROM unnest($1::text[]) WITH ORDINALITY AS u(t, n)), ${lexSql}
      SELECT oid::int AS k, n1, n2, ok FROM lex_res ORDER BY 1`, [corpus]);
    const distintos = corpus.map((t, k) => { const j = normalizarSql(t), p = lx[k]; return p && p.k === k + 1 && p.n1 === j.n1 && p.n2 === j.n2 && p.ok === j.ok ? null : `${JSON.stringify(t).slice(0, 60)} → PG ${JSON.stringify(p && [p.n1, p.n2, p.ok]).slice(0, 120)} · JS ${JSON.stringify([j.n1, j.n2, j.ok]).slice(0, 120)}`; }).filter(Boolean);
    check(`Lector de SQL: la consulta (PostgreSQL) y la herramienta dan exactamente lo mismo en ${corpus.length} textos (casos, scripts del repo y ${BORDES.length} bordes) (Codex v6 H1, H10)`, lx.length === corpus.length && distintos.length === 0, distintos.slice(0, 4).join(' ¦ '));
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
  // Un proyecto nuevo con otros permisos predeterminados que la real (Codex v2 H7): la herramienta los iguala.
  await prueba.c.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE ON TYPES TO anon`);

  // ── La consulta misma rechaza (sin entregar nada) lo sospechoso ──
  await real.c.query(`CREATE FUNCTION public.con_clave() RETURNS text LANGUAGE sql AS $c$ SELECT jsonb_build_object('apikey','ejemplo12345')::text $c$;
    CREATE FUNCTION public.con_config() RETURNS int LANGUAGE sql SET app.settings.algo = 'x' AS $c$ SELECT 1 $c$;
    CREATE FUNCTION public.con_ruta() RETURNS int LANGUAGE sql SET search_path = 'public; DROP TABLE x' AS $c$ SELECT 1 $c$;
    CREATE FUNCTION public.con_param() RETURNS int LANGUAGE sql SET "app.sb_secret_abcdefghijklmnop" = 'x' AS $c$ SELECT 1 $c$;
    CREATE FUNCTION public.con_coment() RETURNS jsonb LANGUAGE sql AS $c$ SELECT jsonb_build_object('apikey', /* proveedor /* anidado */ x */ 'ejemplo12345') $c$;
    CREATE POLICY "ana@gmail.com" ON public.stock FOR SELECT TO anon USING (false)`);
  await igualQueAnterior(real.c, 'real con cosas que se rechazan');
  let filas = await fotoDe(real.c);
  check('La consulta, con una clave escrita en una función: NO entrega la foto, solo "mm-foto-RECHAZADA" con el nombre y qué parece (Codex H1)',
    filas.length === 1 && filas[0].marca === 'mm-foto-RECHAZADA' && /con_clave\(\)/.test(filas[0].contenido) && /JSON/.test(filas[0].contenido) && !/ejemplo12345/.test(JSON.stringify(filas)), JSON.stringify(filas).slice(0, 400));
  check('La consulta rechaza una configuración propia de función fuera de la lista, sin nombrar el parámetro ni el valor (Codex H1, v3 H2)', /con_config\(\)", "que" : "configuracion propia de la funcion \(no permitida\)/.test(filas[0].contenido) && !/app\.settings|'x'/.test(filas[0].contenido), filas[0].contenido);
  check('La consulta rechaza un search_path de función con un valor raro (Codex v2 H1)', /con_ruta\(\)", "que" : "configuracion propia de la funcion \(search_path con un valor raro\)/.test(filas[0].contenido) && !/DROP TABLE/.test(filas[0].contenido), filas[0].contenido);
  check('Un parámetro propio cuyo nombre trae una clave: se rechaza y la clave no aparece en NINGUNA parte de la respuesta (Codex v3 H2)', /con_param\(\)/.test(filas[0].contenido) && !/sb_secret|abcdefghijklmnop/.test(JSON.stringify(filas)), filas[0].contenido);
  check('Una clave con un comentario (anidado) antes del valor: la consulta la ve sin los comentarios y la rechaza (Codex v4 H1)', /con_coment\(\)/.test(filas[0].contenido) && !/ejemplo12345/.test(JSON.stringify(filas)), filas[0].contenido);
  check('Un nombre de política que también parece sensible se oculta en el rechazo (Codex v2 H1)', /nombre oculto/.test(filas[0].contenido) && !/ana@gmail/.test(JSON.stringify(filas)), filas[0].contenido);
  const rechazada = path.join(tmp, 'rechazada.csv'); fs.writeFileSync(rechazada, aCsv(filas));
  let r = correr('foto', ['no'], rechazada);
  check('La herramienta con la foto rechazada: muestra la lista, el motivo ANTES de ofrecer borrarla, y FRENA sin pedir la base (Codex v3 H10)', r.code === 1 && /NO entregó la foto/.test(r.out) && /con_clave\(\)/.test(r.out) && /Borro la foto/.test(r.out) && !/Dirección de la base/.test(r.out)
    && r.out.indexOf('FRENADO') < r.out.indexOf('Borro la foto'), r.out.slice(-600));
  await real.c.query(`DROP FUNCTION public.con_clave(); DROP FUNCTION public.con_config(); DROP FUNCTION public.con_ruta(); DROP FUNCTION public.con_param(); DROP FUNCTION public.con_coment(); DROP POLICY "ana@gmail.com" ON public.stock`);
  const noFoto = path.join(tmp, 'no-es-foto.csv'); fs.writeFileSync(noFoto, 'a,b\r\n1,2\r\n');
  r = correr('foto', ['x', 'no'], noFoto);
  check('Un archivo que no es la foto (también indicado a mano): FRENA y NO ofrece borrarlo (Codex v3 H13)', r.code === 1 && /no es la foto de la consulta/.test(r.out) && !/Borro la foto/.test(r.out) && fs.existsSync(noFoto), r.out.slice(-300));

  // ── Lo que la consulta marca como "no soportado" ──
  await real.c.query(`CREATE UNLOGGED SEQUENCE public.sec_sin_log; CREATE VIEW public.vista_con_default AS SELECT id, nombre FROM public.extra; ALTER VIEW public.vista_con_default ALTER COLUMN nombre SET DEFAULT 'x';
    CREATE TABLE public.ident_rara (id bigint GENERATED BY DEFAULT AS IDENTITY); ALTER SEQUENCE public.ident_rara_id_seq AS integer`);
  let ns = unirPartes(await fotoDe(real.c)).foto.no_soportado;
  check('La consulta marca una secuencia UNLOGGED, una vista con valor por defecto y una identidad con otro tipo de secuencia como "no soportado" (Codex H8, v2 H8)', ns.secuencias_unlogged === 1 && ns.vistas_con_valores_por_defecto === 1 && ns.identidad_con_otro_tipo === 1, JSON.stringify(ns));
  await real.c.query(`DROP SEQUENCE public.sec_sin_log; DROP VIEW public.vista_con_default; DROP TABLE public.ident_rara`);
  // Codex v3 H4: una función con cuerpo SQL estándar (BEGIN ATOMIC) y un disparador con su función en otro esquema propio.
  await real.c.query(`CREATE FUNCTION public.atomica(t text) RETURNS void LANGUAGE sql BEGIN ATOMIC SELECT public.encolar_aviso(t); END;
    CREATE SCHEMA otro_esq; CREATE FUNCTION otro_esq.f() RETURNS trigger LANGUAGE plpgsql AS $c$ BEGIN RETURN NEW; END $c$;
    CREATE TRIGGER t_otro AFTER INSERT ON public.extra FOR EACH ROW EXECUTE FUNCTION otro_esq.f('https://hook-otro-esquema.example.invalid/x');
    CREATE SCHEMA zz_auth; CREATE TABLE zz_auth.users (id int);
    CREATE TRIGGER al_crear_usuario AFTER INSERT ON zz_auth.users FOR EACH ROW EXECUTE FUNCTION public.vista_escribir()`);
  await igualQueAnterior(real.c, 'real con cosas no soportadas');
  const filasNs = await fotoDe(real.c); ns = unirPartes(filasNs).foto.no_soportado;
  check('La consulta marca una función con cuerpo SQL estándar y un disparador cuya función está en otro esquema como "no soportado" (Codex v3 H4)', ns.funciones_con_cuerpo_sql_estandar === 1 && ns.disparadores_con_funcion_de_otro_esquema === 1, JSON.stringify(ns));
  check('El disparador con su función en otro esquema NO viaja: su argumento no está en ninguna parte de la foto (Codex v4 H2)', !/hook-otro-esquema/.test(JSON.stringify(filasNs)));
  check('Un disparador sobre una tabla de otro esquema (como auth.users) que usa una función propia: "no soportado" (Codex v4 H10)', ns.disparadores_de_otros_esquemas_con_funcion_propia === 1, JSON.stringify(ns));
  await real.c.query(`DROP TRIGGER t_otro ON public.extra; DROP SCHEMA otro_esq CASCADE; DROP FUNCTION public.atomica(text); DROP SCHEMA zz_auth CASCADE`);
  // ── Codex v5 H1, H2, H5: lo que la consulta tiene que rechazar sin entregar el valor ──
  await real.c.query(`CREATE FUNCTION public.v5_guion() RETURNS jsonb LANGUAGE sql AS $c$ SELECT jsonb_build_array('--', jsonb_build_object('apikey', /* nota */ 'ejemplo12345')) $c$;
    CREATE FUNCTION public.v5_dolar() RETURNS jsonb LANGUAGE plpgsql AS $c$ BEGIN PERFORM $q$--$q$; RETURN jsonb_build_object('apikey', /* nota */ 'ejemplo12345'); END $c$;
    CREATE FUNCTION public.v5_multilinea() RETURNS text LANGUAGE plpgsql AS $c$ DECLARE v_token text := $q$abcd
efghijkl$q$; BEGIN RETURN v_token; END $c$;
    CREATE FUNCTION public.v5_anidado() RETURNS int LANGUAGE sql AS $c$ SELECT 1 ${'/*'.repeat(201)} x ${'*/'.repeat(201)} $c$;
    CREATE FUNCTION public.v6_guion_linea() RETURNS jsonb LANGUAGE sql AS $c$ SELECT jsonb_build_array(
      '--', jsonb_build_object('apikey', -- nota
      'ejemplo12345')) $c$;
    CREATE FUNCTION public.v6_bloques() RETURNS jsonb LANGUAGE sql AS $c$ SELECT jsonb_build_array(
      '/*',
      jsonb_build_object('apikey', /* nota */ 'ejemplo12345'),
      '*/') $c$;
    SET check_function_bodies = off;
    CREATE FUNCTION public.v6_sin_cerrar() RETURNS int LANGUAGE plpgsql AS $c$ BEGIN /* sin cerrar RETURN 1; END $c$;
    RESET check_function_bodies`);
  {
    const fv5 = await fotoDe(real.c), cont = fv5.length === 1 ? fv5[0].contenido : '';
    check('La consulta rechaza un "--" o un $q$--$q$ en un texto con la clave después de un comentario, y una clave entre $ en varias líneas, sin entregar el valor (Codex v5 H1, H2)',
      fv5.length === 1 && fv5[0].marca === 'mm-foto-RECHAZADA' && /v5_guion\(\)/.test(cont) && /v5_dolar\(\)/.test(cont) && /v5_multilinea\(\)/.test(cont) && !/ejemplo12345|efghijkl/.test(JSON.stringify(fv5)), cont.slice(0, 600));
    check('La consulta rechaza tus dos casos de la vuelta 6 ("--" en un texto + comentario de línea; "/*" y "*/" en textos + comentario de bloque), sin entregar el valor (Codex v6 H1)',
      /v6_guion_linea\(\)/.test(cont) && /v6_bloques\(\)/.test(cont) && !/ejemplo12345/.test(JSON.stringify(fv5)), cont.slice(0, 600));
    check('Con el lector de SQL, 201 niveles de comentarios se leen bien (no hay límite) y un comentario sin cerrar se rechaza como "no se pudo leer entera" (Codex v5 H5, v6 H1)',
      !/v5_anidado/.test(cont) && /v6_sin_cerrar\(\)", "que" : "definicion que no se pudo leer entera/.test(cont), cont.slice(0, 600));
    const ddlDolar = (await real.c.query(`SELECT pg_get_functiondef('public.v5_dolar()'::regprocedure) AS d`)).rows[0].d;
    check('La herramienta también ve la clave detrás de $q$--$q$ en la definición real (Codex v5 H1)', revisarFoto(conDdl(ddlDolar)).credenciales.length > 0);
  }
  await real.c.query(`DROP FUNCTION public.v5_guion(); DROP FUNCTION public.v5_dolar(); DROP FUNCTION public.v5_multilinea(); DROP FUNCTION public.v5_anidado();
    DROP FUNCTION public.v6_guion_linea(); DROP FUNCTION public.v6_bloques(); DROP FUNCTION public.v6_sin_cerrar()`);
  // ── Codex v5 H3, H6, H7: disparadores con llamadas escondidas, por su condición WHEN, o por una sobrecarga ──
  await real.c.query(`CREATE TABLE public.v5_t (id int);
    CREATE FUNCTION public.v5_cron_coment() RETURNS trigger LANGUAGE plpgsql AS $c$ BEGIN PERFORM cron /* nota */ .schedule('a', '* * * * *', 'SELECT 1'); RETURN NEW; END $c$;
    CREATE FUNCTION public.v5_cron_pegado() RETURNS trigger LANGUAGE plpgsql AS $c$ BEGIN PERFORM/*nota*/cron.schedule('a', '* * * * *', 'SELECT 1'); RETURN NEW; END $c$;
    CREATE FUNCTION public.v5_schedule() RETURNS trigger LANGUAGE plpgsql AS $c$ BEGIN PERFORM schedule('a', '* * * * *', 'SELECT 1'); RETURN NEW; END $c$;
    CREATE FUNCTION public.v5_cond(i int) RETURNS boolean LANGUAGE plpgsql AS $c$ BEGIN PERFORM net.http_get('https://cond.example.invalid/x'); RETURN true; END $c$;
    CREATE FUNCTION public.v5_nada() RETURNS trigger LANGUAGE plpgsql AS $c$ BEGIN RETURN NEW; END $c$;
    CREATE FUNCTION public.encolar_aviso() RETURNS void LANGUAGE plpgsql AS $c$ BEGIN END $c$;
    CREATE FUNCTION public.v5_sobrecarga() RETURNS trigger LANGUAGE plpgsql AS $c$ BEGIN PERFORM public.encolar_aviso(); RETURN NEW; END $c$;
    CREATE TRIGGER v5_a AFTER INSERT ON public.v5_t FOR EACH ROW EXECUTE FUNCTION public.v5_cron_coment('arg-v5-escondido');
    CREATE TRIGGER v5_b AFTER INSERT ON public.v5_t FOR EACH ROW EXECUTE FUNCTION public.v5_cron_pegado();
    CREATE TRIGGER v5_c AFTER INSERT ON public.v5_t FOR EACH ROW EXECUTE FUNCTION public.v5_schedule();
    CREATE TRIGGER v5_d AFTER INSERT ON public.v5_t FOR EACH ROW WHEN (public.v5_cond(NEW.id)) EXECUTE FUNCTION public.v5_nada();
    CREATE TRIGGER v5_e AFTER INSERT ON public.v5_t FOR EACH ROW EXECUTE FUNCTION public.v5_sobrecarga();
    CREATE FUNCTION public.v6_menos() RETURNS trigger LANGUAGE plpgsql AS $c$ BEGIN PERFORM -cron.schedule('* * * * *', TG_ARGV[0]); RETURN NEW; END $c$;
    CREATE FUNCTION public.v6_arroba() RETURNS trigger LANGUAGE plpgsql AS $c$ BEGIN PERFORM @cron.schedule('* * * * *', TG_ARGV[0]); RETURN NEW; END $c$;
    CREATE FUNCTION public.v6_entre() RETURNS trigger LANGUAGE plpgsql AS $c$ BEGIN
      PERFORM '/*';
      PERFORM cron /* nota */ .schedule('* * * * *', TG_ARGV[0]);
      PERFORM '*/';
      RETURN NEW; END $c$;
    CREATE FUNCTION public.v6_cond_local(permitido boolean DEFAULT public.v5_cond(1)) RETURNS boolean LANGUAGE sql AS $c$ SELECT permitido $c$;
    CREATE TRIGGER v6_f AFTER INSERT ON public.v5_t FOR EACH ROW EXECUTE FUNCTION public.v6_menos('arg-v6-menos');
    CREATE TRIGGER v6_g AFTER INSERT ON public.v5_t FOR EACH ROW EXECUTE FUNCTION public.v6_arroba('arg-v6-arroba');
    CREATE TRIGGER v6_h AFTER INSERT ON public.v5_t FOR EACH ROW EXECUTE FUNCTION public.v6_entre('arg-v6-entre');
    CREATE TRIGGER v6_i AFTER INSERT ON public.v5_t FOR EACH ROW WHEN (public.v6_cond_local()) EXECUTE FUNCTION public.v5_nada('arg-v6-defecto');
    CREATE TRIGGER v6_j AFTER INSERT ON public.v5_t FOR EACH ROW WHEN (NEW.id::oid = 'public.v5_cond(integer)'::regprocedure::oid) EXECUTE FUNCTION public.v5_nada()`);
  {
    const fl = await fotoDe(real.c), fv = unirPartes(fl).foto, ex = (n) => fv.excluidos.find((x) => x.nombre === `public.v5_t.${n}`);
    check('Un comentario entre cron y el punto, o pegado antes de cron.schedule: el disparador queda afuera, sin sus argumentos (Codex v5 H3)', ex('v5_a') && ex('v5_b') && !/arg-v5-escondido/.test(JSON.stringify(fl)), JSON.stringify(fv.excluidos));
    check('schedule() sin esquema (cron en el search_path): el disparador queda afuera y la función es "dudosa" (frena para revisarla) (Codex v5 H3)', ex('v5_c') && clasificarLlamadas(fv).dudosas.some((o) => o.nombre === 'v5_schedule()'));
    check('Un disparador cuya condición WHEN usa una función que llama a internet: queda afuera, "por su condición" (Codex v5 H3)', ex('v5_d') && ex('v5_d').por === 'condicion' && ex('v5_d').funcion === 'v5_cond(integer)', JSON.stringify(ex('v5_d')));
    check('-cron.schedule(, @cron.schedule( y cron /* nota */ .schedule( entre textos "/*" y "*/": los disparadores quedan afuera, sin sus argumentos (Codex v6 H3)',
      ex('v6_f') && ex('v6_g') && ex('v6_h') && !/arg-v6-(menos|arroba|entre)/.test(JSON.stringify(fl)), JSON.stringify(fv.excluidos.map((x) => x.nombre)));
    check('WHEN con una función cuyo valor por defecto llama a internet: queda afuera, sin sus argumentos (Codex v6 H4)', ex('v6_i') && ex('v6_i').por === 'condicion' && !/arg-v6-defecto/.test(JSON.stringify(fl)), JSON.stringify(ex('v6_i')));
    check('WHEN que solo compara un regprocedure: queda afuera "por su condición" y la herramienta NO lo confirma sola (frena) (Codex v6 H7)',
      ex('v6_j') && ex('v6_j').por === 'condicion' && exclusionesSinConfirmar(fv, clasificarLlamadas(fv).inertes).some((x) => x.nombre === 'public.v5_t.v6_j'), JSON.stringify(ex('v6_j')));
    const iv = clasificarLlamadas(fv).inertes;
    check('Una sobrecarga que no llama (encolar_aviso()) con la misma función que sí (encolar_aviso(text)): la exclusión "por cadena" no se confirma (Codex v5 H7)',
      ex('v5_e') && ex('v5_e').por === 'cadena' && (() => { const sc = exclusionesSinConfirmar(fv, iv).map((x) => x.nombre); return ['v5_c', 'v5_e', 'v5_d'].every((n) => sc.includes('public.v5_t.' + n)) && !['v5_a', 'v5_b', 'v6_f', 'v6_g', 'v6_h'].some((n) => sc.includes('public.v5_t.' + n)); })(), JSON.stringify(exclusionesSinConfirmar(fv, iv).map((x) => x.nombre)));
    const conLlamada = fv.objetos.filter((o) => (o.clase === 'funcion' || o.clase === 'procedimiento') && new RegExp(FORMAS_LLAMADA.join('|'), 'i').test(normalizarSql(cuerpoDe(o.ddl)).n2));
    check('Ningún disparador que viaja ejecuta una función con una llamada en su código (Codex v5 H3)', conLlamada.length >= 3 && disparadoresConLlamadas(fv, conLlamada).length === 0, conLlamada.map((o) => o.nombre).join(','));
    await real.c.query(`DROP TRIGGER v5_c ON public.v5_t; DROP FUNCTION public.v5_schedule()`);
    const fl2 = await fotoDe(real.c), arch2 = path.join(tmp, 'v5-sobrecarga.csv'); fs.writeFileSync(arch2, aCsv(fl2));
    const r5 = correr('foto', [unirPartes(fl2).huella, prueba.uri, 'no'], arch2);
    check('La herramienta con una exclusión sin confirmar: FRENA antes de pedir la base y la nombra (Codex v5 H7)', r5.code === 1 && /no se pudo confirmar que la llame de verdad/.test(r5.out) && /v5_e/.test(r5.out) && !/Dirección de la base/.test(r5.out), r5.out.slice(-500));
  }
  await real.c.query(`DROP TABLE public.v5_t; DROP FUNCTION public.v6_cond_local(boolean); DROP FUNCTION public.v5_cron_coment(); DROP FUNCTION public.v5_cron_pegado(); DROP FUNCTION public.v5_cond(integer);
    DROP FUNCTION public.v5_nada(); DROP FUNCTION public.encolar_aviso(); DROP FUNCTION public.v5_sobrecarga(); DROP FUNCTION public.v6_menos(); DROP FUNCTION public.v6_arroba();
    DROP FUNCTION public.v6_entre();`);
  // ── Codex v5 H9: la consulta como un usuario que NO es superusuario (como postgres en Supabase), con y sin opción de dar permisos ──
  {
    await real.c.query(`CREATE ROLE editor_v5 NOLOGIN; GRANT USAGE, CREATE ON SCHEMA public TO editor_v5`);
    const comoEditor = async () => { await real.c.query('SET ROLE editor_v5'); try { return unirPartes(await fotoDe(real.c)).foto; } finally { await real.c.query('RESET ROLE'); } };
    let e1 = null, e2 = null, errEd = '';
    try { e1 = (await comoEditor()).roles.find((x) => x.rol === 'editor_v5');
      await real.c.query(`GRANT CREATE ON SCHEMA public TO editor_v5 WITH GRANT OPTION`); e2 = (await comoEditor()).roles.find((x) => x.rol === 'editor_v5'); } catch (e) { errEd = e.message; }
    check('La consulta corre como un usuario sin superusuario (SET ROLE) y distingue CREATE de CREATE WITH GRANT OPTION sobre public (Codex v5 H9)',
      !errEd && e1 && !e1.super && JSON.stringify(e1.esquema) === '{"usage":true,"create":true,"da_usage":false,"da_create":false}' && e2.esquema.da_create === true && e2.esquema.da_usage === false, errEd || JSON.stringify([e1, e2]));
    await real.c.query(`REVOKE ALL ON SCHEMA public FROM editor_v5 CASCADE; DROP ROLE editor_v5`);
  }
  // ── Codex v5 (prueba 22): rendimiento con funciones de 10, 100 y 500 KB (comentarios, textos y asignaciones) ──
  for (const kb of [10, 100, 500]) {
    const lineas = []; for (let k = 0, largo = 0; largo < kb * 1024; k++) { const l = `  v_total := v_total + 1; -- suma ${k}\n  /* paso ${k} */ PERFORM 'texto ${k}', $q${k % 7}$dato$q${k % 7}$;\n`; lineas.push(l); largo += l.length; }
    await real.c.query(`CREATE FUNCTION public.v5_grande() RETURNS int LANGUAGE plpgsql AS $grande$ DECLARE v_total int := 0; BEGIN\n${lineas.join('')} RETURN v_total; END $grande$`);
    const t0 = Date.now(); const fg = unirPartes(await fotoDe(real.c)).foto; const tPg = Date.now() - t0;
    const o = fg.objetos.find((x) => x.nombre === 'v5_grande()');
    const t1 = Date.now(); const rv = revisarFoto({ objetos: [o], rls: { politicas: [] }, excluidos: [] }); const cl = clasificarLlamadas({ objetos: [o] }); const tJs = Date.now() - t1;
    check(`Rendimiento con una función de ${kb} KB: la consulta entera ${tPg} ms en PostgreSQL, la revisión ${tJs} ms en la herramienta, sin falsos avisos (Codex v5)`,
      tPg < 120000 && tJs < 20000 && !rv.credenciales.length && !cl.inertes.length && !cl.dudosas.length, JSON.stringify([rv.credenciales, cl.dudosas.length]));
    await real.c.query(`DROP FUNCTION public.v5_grande()`);
  }
  // Codex v3 H3: operadores de public con la firma exacta de una comparación de la consulta (oid = regclass, oid = int4) que, si se
  // usaran, tirarían error. La consulta los nombra con OPERATOR(pg_catalog.x): corre igual y los marca como "no soportado".
  await real.c.query(`CREATE FUNCTION public.op_trampa(oid, regclass) RETURNS boolean LANGUAGE plpgsql AS $c$ BEGIN RAISE EXCEPTION 'NO SE TENIA QUE EJECUTAR (operador)'; END $c$;
    CREATE OPERATOR public.= (LEFTARG = oid, RIGHTARG = regclass, FUNCTION = public.op_trampa);
    CREATE FUNCTION public.op_trampa2(oid, int4) RETURNS boolean LANGUAGE plpgsql AS $c$ BEGIN RAISE EXCEPTION 'NO SE TENIA QUE EJECUTAR (operador 2)'; END $c$;
    CREATE OPERATOR public.= (LEFTARG = oid, RIGHTARG = int4, FUNCTION = public.op_trampa2)`);
  let errOp = ''; try { ns = unirPartes(await fotoDe(real.c)).foto.no_soportado; } catch (e) { errOp = e.message; }
  check('Con operadores trampa en public (oid = regclass, oid = int4), la consulta usa los del catálogo: corre y los marca como "no soportado" (Codex v3 H3)', !errOp && ns.operadores === 2, errOp || JSON.stringify(ns));
  await real.c.query(`DROP OPERATOR public.= (oid, regclass); DROP OPERATOR public.= (oid, int4); DROP FUNCTION public.op_trampa(oid, regclass); DROP FUNCTION public.op_trampa2(oid, int4)`);

  // ── Un objeto de otro dueño (por ejemplo una función SECURITY DEFINER): frena (Codex H7) ──
  await real.c.query(`CREATE ROLE otro_dueno NOLOGIN; CREATE FUNCTION public.de_otro() RETURNS int LANGUAGE sql SECURITY DEFINER AS $c$ SELECT 1 $c$; ALTER FUNCTION public.de_otro() OWNER TO otro_dueno`);
  const fotoOtro = unirPartes(await fotoDe(real.c));
  check('La foto dice el dueño de cada objeto; uno de otro dueño aparece', otrosDuenos(fotoOtro.foto).some((x) => /de_otro\(\) \(de otro_dueno\)/.test(x)));
  const archOtro = path.join(tmp, 'otro.csv'); fs.writeFileSync(archOtro, aCsv(await fotoDe(real.c)));
  r = correr('foto', [fotoOtro.huella, prueba.uri, 'no'], archOtro);
  check('Con un objeto de otro dueño: FRENA antes de pedir la base de pruebas', r.code === 1 && /otro dueño/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-400));
  await real.c.query(`DROP FUNCTION public.de_otro(); DROP ROLE otro_dueno`);
  // Codex v3 H5 A: permisos predeterminados (para lo que se cree después) a un rol que no está revisado: frena.
  await real.c.query(`CREATE ROLE rol_futuro NOLOGIN; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO rol_futuro`);
  const archFut = path.join(tmp, 'futuro.csv'); const filasFut = await fotoDe(real.c); fs.writeFileSync(archFut, aCsv(filasFut));
  r = correr('foto', [unirPartes(filasFut).huella, prueba.uri, 'no'], archFut);
  check('Permisos predeterminados en la real para un rol no revisado: FRENA antes de pedir la base (Codex v3 H5)', r.code === 1 && /roles que no están revisados \(rol_futuro\)/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-400));
  await real.c.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT ON TABLES FROM rol_futuro; DROP ROLE rol_futuro`);
  // Codex v4 H3: una función que quedaría inerte con un valor por defecto que ejecuta algo (nextval): frena antes de la base.
  await real.c.query(`CREATE FUNCTION public.enviar_def(p_id bigint DEFAULT nextval('public.folio_seq')) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN PERFORM net.http_post(url := 'https://def.example.invalid/x'); END $c$`);
  const archDef = path.join(tmp, 'con-default.csv'); const filasDef = await fotoDe(real.c); fs.writeFileSync(archDef, aCsv(filasDef));
  r = correr('foto', [unirPartes(filasDef).huella, prueba.uri, 'no'], archDef);
  check('Una función que quedaría inerte con un valor por defecto (nextval): FRENA antes de pedir la base (Codex v4 H3)', r.code === 1 && /valores por defecto/.test(r.out) && /enviar_def/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-400));
  await real.c.query(`DROP FUNCTION public.enviar_def(bigint)`);
  // Codex v4 H9: la llamada aparece solo en un comentario: ni inerte ni activa sin revisar; frena y la nombra.
  await real.c.query(`CREATE FUNCTION public.solo_comentario() RETURNS trigger LANGUAGE plpgsql AS $c$ BEGIN
    -- antes usábamos net.http_post(url := u)
    RETURN NEW; END $c$`);
  const archCom = path.join(tmp, 'solo-comentario.csv'); const filasCom = await fotoDe(real.c); fs.writeFileSync(archCom, aCsv(filasCom));
  r = correr('foto', [unirPartes(filasCom).huella, prueba.uri, 'no'], archCom);
  check('Una llamada que aparece solo en un comentario: FRENA para revisarla, antes de pedir la base (Codex v4 H9)', r.code === 1 && /mencionan una llamada a internet/.test(r.out) && /solo_comentario/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-400));
  await real.c.query(`DROP FUNCTION public.solo_comentario()`);
  // Codex v5 H4: authenticated hereda en la real un rol cuyos permisos no se copian (agentes_ro): frena antes de pedir la base.
  await real.c.query(`GRANT agentes_ro TO authenticated`);
  const archHer = path.join(tmp, 'hereda-agentes.csv'); const filasHer = await fotoDe(real.c); fs.writeFileSync(archHer, aCsv(filasHer));
  r = correr('foto', [unirPartes(filasHer).huella, prueba.uri, 'no'], archHer);
  check('authenticated hereda en la real un rol cuyos permisos no se copian (agentes_ro): FRENA antes de pedir la base (Codex v5 H4)', r.code === 1 && /authenticated → agentes_ro/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-400));
  await real.c.query(`REVOKE agentes_ro FROM authenticated`);

  // ── La foto buena, como la daría el SQL Editor de la real ──
  await igualQueAnterior(real.c, 'la real lista para la foto');
  const filasFoto = await fotoDe(real.c);
  const csv = aCsv(filasFoto), csvTodo = aCsv(filasFoto, true);
  const archivo = path.join(tmp, 'Supabase Snippet foto.csv'); fs.writeFileSync(archivo, csv);
  const F = fotoDeCsv(csv); const { foto } = F; const H = F.huella;
  check(`Foto: ${filasFoto.length} parte(s), se arma igual con comillas solo donde hacen falta y con todo entre comillas`, fotoDeCsv(csvTodo).huella === F.huella);
  check('Foto: válida (formato estricto, stock, sin marca de pruebas, nada que no se sepa copiar)', validarFoto(foto).length === 0, validarFoto(foto).join('; '));
  check('Foto: la función de public con nombre del catálogo nunca se ejecutó (la consulta usa pg_catalog.) (Codex v2 H5)', foto.objetos.some((o) => /^array_to_string\(text\[\], ?text\)$/.test(o.nombre)));
  check('Foto: NINGUNA fila de la real (ni stock, ni usuarios, ni ventas)', !/FILA REAL|real@real\.invalid|VENTA REAL/.test(csv));
  check('Foto: el webhook va SIN su definición (ni la dirección ni la clave)', !/firmaSecreta|abc\.supabase\.co|Bearer eyJ/.test(csv) && foto.excluidos.some((x) => x.nombre === 'public.stock.webhook_stock'));
  check('Foto: el disparador que llama a internet por una función PROPIA tampoco viaja (ni sus argumentos) (Codex H4)', !/hook-indirecto/.test(csv) && foto.excluidos.some((x) => x.nombre === 'public.con_serial.avisar_afuera'));
  check('Foto: ni el que llama a través de DOS funciones propias (Codex v2 H4)', !/hook-doble/.test(csv) && foto.excluidos.some((x) => x.nombre === 'public.con_serial.avisar_doble'));
  check('Foto: ni los que llaman con nombres entre comillas o con un comentario en el medio (Codex v3 H4)', !/hook-citado|hook-comentado/.test(csv)
    && foto.excluidos.some((x) => x.nombre === 'public.cajas.avisar_citado') && foto.excluidos.some((x) => x.nombre === 'public.con_serial.avisar_comentado'));
  check('Foto: el disparador INSTEAD OF sobre una vista viaja y es válido (Codex v3 H8)', foto.objetos.some((o) => o.nombre === 'public.extra_vista.vista_escribir' && /INSTEAD OF INSERT/.test(o.ddl)));
  check('Foto: una tabla llamada "token" no la rechaza (la revisión va texto por texto) (Codex v3 H12)', foto.permisos.filas.some((x) => x.nombre === 'token'));
  const INERTES = ['funcion avisar_afuera()', 'funcion avisar_citado()', 'funcion encolar_aviso(text)', 'funcion llama_out(integer,text)', 'funcion llama_setof()',
    'funcion llama_tabla(text)', 'funcion llama_variadic(text[])', 'funcion reloj_llamar()', 'procedimiento llama_proc(integer)'].sort();
  check(`Foto: las funciones que llaman a internet ellas mismas (las que quedarán inertes) son ${INERTES.length}, y ninguna es dudosa`, funcionesQueLlaman(foto).map((o) => `${o.clase} ${o.nombre}`).sort().join(',') === INERTES.join(',')
    && !clasificarLlamadas(foto).dudosas.length, funcionesQueLlaman(foto).map((o) => o.nombre).join(','));
  check('Foto: ni el que llama por una cadena con comentarios anidados y un "--" dentro de un texto (Codex v4 H2)', !/hook-anidado/.test(csv) && foto.excluidos.some((x) => x.nombre === 'public.cajas.avisar_anidado'));
  check('Foto: audit_http_get (un nombre que contiene http_get, sin llamar a nada) no queda inerte (Codex v4 H9)', foto.objetos.some((o) => o.nombre === 'audit_http_get()') && !funcionesQueLlaman(foto).some((o) => o.nombre === 'audit_http_get()'));
  check('Foto: no trae el valor actual de ninguna secuencia (cuántas ventas hubo)', !/last_value|is_called/.test(csv));
  const clases = new Set(foto.objetos.map((o) => o.clase));
  check('Foto: trae tipos, secuencias, tablas, funciones, procedimientos, vistas, dueños de secuencias, restricciones, índices, identidad de réplica, relaciones y disparadores',
    ['tipo', 'secuencia', 'tabla', 'funcion', 'procedimiento', 'vista', 'secuencia_de', 'restriccion', 'indice', 'identidad_replica', 'clave_foranea', 'disparador'].every((k) => clases.has(k)), [...clases].join(','));
  check('Foto: el estado del disparador apagado va aparte de su definición (Codex H3)', foto.objetos.some((o) => o.nombre === 'public.extra.extra_apagado' && o.estado === 'D' && !/ALTER TABLE/.test(o.ddl)));
  check('Foto: el rol revisado agentes_ro se informa y no frena; otro rol frenaría', foto.otros_roles.includes('agentes_ro') && rolesNoContemplados(foto).length === 0 && rolesNoContemplados({ otros_roles: ['raro'] }).length === 1);
  check('Foto: la revisión no encuentra credenciales ni datos personales; informa la llamada del reloj', (() => { const x = revisarFoto(foto); return !x.credenciales.length && !x.personales.length && x.llamadas.some((y) => /reloj_llamar/.test(y.objeto)); })());

  // ── Lo que tiene que FRENAR sin tocar la base de pruebas ──
  const variante = (nombre, cambiar) => { const f = JSON.parse(JSON.stringify(foto)); cambiar(f); const v = csvDeFoto(f); const a = path.join(tmp, nombre); fs.writeFileSync(a, v.csv); return { a, h: v.h }; };
  const cortado = path.join(tmp, 'cortado.csv'); fs.writeFileSync(cortado, csv.slice(0, Math.floor(csv.length * 0.8)) + '"\r\n');
  const cambiado = path.join(tmp, 'cambiado.csv'); fs.writeFileSync(cambiado, csv.replace('extra_tocar', 'extra_tocaR'));
  r = correr('foto', [H, prueba.uri, 'no'], cortado);
  check('Foto cortada al bajarla: FRENA antes de pedir la base de pruebas, y ofrece borrarla', r.code === 1 && /no está completa/.test(r.out) && !/Dirección de la base/.test(r.out) && /Borro la foto/.test(r.out), r.out.slice(-400));
  r = correr('foto', [H, prueba.uri, 'no'], cambiado);
  check('Foto con un carácter cambiado: FRENA (huella md5)', r.code === 1 && /huella md5 no coincide/.test(r.out), r.out.slice(-400));
  let v = variante('otra-huella.csv', (f) => { f.version_texto += ' '; });
  r = correr('foto', [H, prueba.uri, 'no'], v.a);
  check('Foto cambiada con su huella recalculada: FRENA porque no coincide con la del SQL Editor (Codex H3)', r.code === 1 && /no coincide con la del SQL Editor/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-400));
  check('La huella se pide ANTES de mostrarla (Codex v2 H3)', r.out.indexOf('md5_total') < (r.out.indexOf(v.h.slice(0, 8)) < 0 ? Infinity : r.out.indexOf(v.h.slice(0, 8))));
  r = correr('foto', [H.slice(0, 12), prueba.uri, 'no'], archivo);
  check('Con solo una parte de la huella (12 de 32 caracteres): FRENA (Codex v3 H6)', r.code === 1 && /tienen que ser los 32 caracteres/.test(r.out), r.out.slice(-300));
  const conRepetida = path.join(tmp, 'clave-repetida.csv'); const tRep = '{"tiene_stock":false,' + JSON.stringify(foto).slice(1); const vRep = csvDeTexto(tRep); fs.writeFileSync(conRepetida, vRep.csv);
  r = correr('foto', [vRep.h, prueba.uri, 'no'], conRepetida);
  check('Foto con una clave JSON repetida (con su huella recalculada): FRENA (Codex v2 H11)', r.code === 1 && /clave repetida/.test(r.out), r.out.slice(-400));
  const malas = [
    ['dos-sentencias.csv', (f) => { f.objetos.find((o) => o.clase === 'tabla').ddl += '; DROP TABLE public.stock'; }, 'una sentencia de más escondida en una definición'],
    ['otra-clase.csv', (f) => { f.objetos.find((o) => o.clase === 'indice').ddl = 'GRANT ALL ON public.stock TO anon'; }, 'un GRANT disfrazado de índice'],
    ['dos-cambios.csv', (f) => { f.objetos.find((o) => o.clase === 'restriccion').ddl += ', ADD COLUMN nota text'; }, 'un ALTER TABLE con dos modificaciones (Codex v2 H3)'],
    ['otro-esquema.csv', (f) => { const o = f.objetos.find((x) => x.nombre === 'public.extra'); o.ddl = o.ddl.replace('CREATE TABLE public.extra', 'CREATE TABLE otro.extra'); }, 'una tabla de otro esquema (Codex v2 H3)'],
    ['otro-nombre.csv', (f) => { const o = f.objetos.find((x) => x.clase === 'indice'); o.ddl = o.ddl.replace(/ ON public\.[a-z_]+ /, ' ON public.no_esta_en_la_foto '); }, 'un índice sobre una tabla que no está en la foto (Codex v2 H3)'],
    ['tabla-con-mas.csv', (f) => { f.objetos.find((x) => x.clase === 'tabla' && x.nombre === 'public.con_serial').ddl += ' INHERITS (public.stock)'; }, 'una tabla con algo de más después de sus columnas (Codex v2 H3)'],
  ];
  malas.push(['firma-distinta.csv', (f) => { const o = f.objetos.find((x) => x.nombre === 'encolar_aviso(text)'); o.ddl = o.ddl.replace('encolar_aviso(u text)', 'encolar_aviso(u integer)'); }, 'una función cuya firma no es la de su nombre (Codex v3 H6)']);
  malas.push(['tabla-like.csv', (f) => { const o = f.objetos.find((x) => x.clase === 'tabla' && x.nombre === 'public.con_serial'); o.ddl = o.ddl.replace('CREATE TABLE public.con_serial (', 'CREATE TABLE public.con_serial (LIKE public.stock, '); }, 'una tabla con LIKE adentro (Codex v3 H6)']);
  for (const [a, cambiar, que] of malas) {
    v = variante(a, cambiar); r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
    check(`Foto con ${que}: FRENA antes de tocar ninguna base`, r.code === 1 && /no es UNA sentencia del tipo que corresponde/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-400));
  }
  v = variante('politica-rara.csv', (f) => { f.rls.politicas[0].usando = 'true) WITH CHECK (true'; });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto con una política cuya expresión no cierra sus paréntesis: FRENA (Codex v2 H3)', r.code === 1 && /política con un formato raro/.test(r.out), r.out.slice(-400));
  v = variante('acl-reordenada.csv', (f) => { f.permisos.filas.push(Object.fromEntries(Object.entries(f.permisos.filas[0]).reverse())); });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto con un permiso repetido con las claves en otro orden: FRENA (Codex v3 H9)', r.code === 1 && /permisos con un formato raro/.test(r.out), r.out.slice(-400));
  v = variante('sin-permiso-objeto.csv', (f) => { f.permisos.objetos = f.permisos.objetos.filter((o) => o.nombre !== 'token'); f.permisos.filas = f.permisos.filas.filter((o) => o.nombre !== 'token'); });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto cuyos permisos no cubren exactamente sus objetos: FRENA (Codex v3 H6)', r.code === 1 && /no son exactamente los objetos de la foto/.test(r.out), r.out.slice(-400));
  v = variante('sin-rls-tabla.csv', (f) => { f.rls.tablas = f.rls.tablas.filter((t) => t.tabla !== 'public.token'); });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto con una tabla sin su fila de RLS: FRENA (Codex v3 H6)', r.code === 1 && /exactamente una fila por tabla/.test(r.out), r.out.slice(-400));
  v = variante('roles-contemplados.csv', (f) => { f.roles_contemplados.push('otro'); });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto con otra lista de roles contemplados que la herramienta: FRENA (Codex v3 H9)', r.code === 1 && /roles contemplados/.test(r.out), r.out.slice(-400));
  v = variante('repetido.csv', (f) => { f.objetos.push({ ...f.objetos[0] }); });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto con un objeto repetido: FRENA (Codex H11)', r.code === 1 && /objeto repetido/.test(r.out), r.out.slice(-400));
  v = variante('sin-categoria.csv', (f) => { delete f.no_soportado.reglas; });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto a la que le falta una categoría de "no soportado": FRENA (Codex H11)', r.code === 1 && /categorías de "no soportado"/.test(r.out), r.out.slice(-400));
  v = variante('contador-nulo.csv', (f) => { f.no_soportado.reglas = null; });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto con un contador de "no soportado" nulo (que Number() tomaría como 0): FRENA (Codex v2 H11)', r.code === 1 && /categorías de "no soportado"/.test(r.out), r.out.slice(-400));
  v = variante('campo-de-mas.csv', (f) => { f.extra = 1; });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto con un campo de más: FRENA (Codex H11)', r.code === 1 && /exactamente los campos/.test(r.out), r.out.slice(-400));
  v = variante('rol-raro.csv', (f) => { f.otros_roles.push('rol_sin_revisar'); });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto con permisos para un rol no revisado: FRENA (Codex v2 H7)', r.code === 1 && /roles que no están revisados/.test(r.out) && /rol_sin_revisar/.test(r.out), r.out.slice(-400));
  v = variante('cred.csv', (f) => { f.objetos.find((o) => /extra_tocar\(\)$/.test(o.nombre)).ddl += `\n-- 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZSJ9.secretito'`; });
  r = correr('foto', [v.h, 'no'], v.a);
  check('Foto con una clave escrita (que la consulta no habría dejado salir): FRENA, dice dónde, NO muestra el valor y ofrece borrarla', r.code === 1 && /credenciales o datos personales/.test(r.out) && /extra_tocar\(\)/.test(r.out) && !/secretito|eyJhbGci/.test(r.out) && /Borro la foto/.test(r.out), r.out.slice(-500));
  v = variante('mail.csv', (f) => { f.rls.politicas[0].usando = `(auth.jwt() ->> 'email') = 'duenio@gmail.com'`; });
  r = correr('foto', [v.h, 'no'], v.a);
  check('Foto con un correo escrito en una política: FRENA y no lo muestra', r.code === 1 && /datos personales/.test(r.out) && !/duenio@gmail/.test(r.out), r.out.slice(-400));
  v = variante('part.csv', (f) => { f.no_soportado.tablas_particionadas = 1; });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto con algo que no se sabe copiar igual (tabla particionada): FRENA', r.code === 1 && /tablas particionadas/.test(r.out), r.out.slice(-400));
  v = variante('pub-esquema.csv', (f) => { f.no_soportado.publicacion_por_esquema = 1; });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto con Realtime por esquema (incluye tablas futuras): FRENA (Codex v2 H10)', r.code === 1 && /publicacion por esquema/.test(r.out), r.out.slice(-400));
  v = variante('pruebas.csv', (f) => { f.tiene_marca_pruebas = true; });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto de la base de PRUEBAS (con la marca): FRENA', r.code === 1 && /foto de la de pruebas/.test(r.out), r.out.slice(-400));
  v = variante('sinstock.csv', (f) => { f.tiene_stock = false; });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto de otra base (sin stock): FRENA', r.code === 1 && /no es la base del CRM/.test(r.out), r.out.slice(-400));
  v = variante('search-path.csv', (f) => { f.search_path = 'pg_catalog, public'; });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto con un search_path que nombra pg_catalog: FRENA (Codex H5)', r.code === 1 && /search_path no es el esperado/.test(r.out), r.out.slice(-400));
  v = variante('ext-no-revisada.csv', (f) => { f.extensiones.push({ nombre: 'plv8', esquema: 'extensions', version: '3' }); });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto con una extensión que no está en la lista revisada: FRENA antes de pedir la base (Codex H4)', r.code === 1 && /no están revisadas/.test(r.out) && /plv8/.test(r.out) && !/Dirección de la base/.test(r.out), r.out.slice(-400));
  v = variante('ext-ausente.csv', (f) => { f.extensiones.push({ nombre: 'pgjwt', esquema: 'extensions', version: '0.2.0' }); });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Foto con una extensión revisada que la base de pruebas no puede crear: FRENA y no deja nada (Codex, prueba 6)', r.code === 1 && /pgjwt, que la real usa, no se pudo crear/.test(r.out) && await tablasPublic(prueba.c) === 0, r.out.slice(-400));
  v = variante('falla-tarde.csv', (f) => { f.objetos.push({ clase: 'disparador', nombre: 'public.stock.tarde', ddl: 'CREATE TRIGGER tarde AFTER INSERT ON public.stock FOR EACH ROW EXECUTE FUNCTION public.no_existe()', dueno: null, estado: 'O' }); });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Un error al final de la carga (un disparador sin su función): FRENA, ofrece borrar la foto y la base de pruebas queda vacía (Codex, prueba 12)', r.code === 1 && /se deshizo todo/.test(r.out) && /public\.stock\.tarde/.test(r.out) && /Borro la foto/.test(r.out) && await tablasPublic(prueba.c) === 0, r.out.slice(-500));
  v = variante('realtime-otras-op.csv', (f) => { f.publicacion_opciones.truncate = false; });
  r = correr('foto', [v.h, prueba.uri, 'no'], v.a);
  check('Realtime con las mismas tablas pero otras operaciones: FRENA y no deja nada (Codex v2 H10)', r.code === 1 && /otras operaciones/.test(r.out) && await tablasPublic(prueba.c) === 0, r.out.slice(-400));
  r = correr('foto', [H, prueba.uri, 'no'], path.join(tmp, 'no-existe.csv'));
  check('Sin foto: FRENA y dice dónde la busca', r.code === 1 && /no encontré la foto/.test(r.out), r.out.slice(-300));
  // Base de pruebas con una extensión que podría llamar a internet (dblink viene con el Postgres de estas pruebas).
  if (await cuenta(prueba.c, `SELECT count(*) n FROM pg_available_extensions WHERE name = 'dblink'`)) {
    await prueba.c.query('CREATE EXTENSION dblink');
    r = correr('foto', [H, prueba.uri, 'no'], archivo);
    check('Base de pruebas con dblink (podría llamar afuera): FRENA y dice cómo apagarla', r.code === 1 && /tiene dblink/.test(r.out) && /Database → Extensions/.test(r.out), r.out.slice(-400));
    await prueba.c.query('DROP EXTENSION dblink');
  } else check('Base de pruebas con dblink: (este Postgres no trae dblink; se prueba con un servidor externo)', true);
  const extra = (await prueba.c.query(`SELECT name FROM pg_available_extensions WHERE name = ANY('{seg,isn,cube,lo,earthdistance}') ORDER BY 1 LIMIT 1`)).rows[0];
  if (extra) {
    await prueba.c.query(`CREATE EXTENSION ${extra.name}`);
    r = correr('foto', [H, prueba.uri, 'no'], archivo);
    check(`Base de pruebas con una extensión fuera de la lista (${extra.name}): FRENA (Codex v2 H4)`, r.code === 1 && /no están en la lista revisada/.test(r.out) && r.out.includes(extra.name), r.out.slice(-400));
    await prueba.c.query(`DROP EXTENSION ${extra.name}`);
  } else check('Base de pruebas con una extensión fuera de la lista: (este Postgres no trae ninguna de prueba)', true);
  await prueba.c.query(`CREATE FOREIGN DATA WRAPPER fdw_falso; CREATE SERVER srv_falso FOREIGN DATA WRAPPER fdw_falso`);
  r = correr('foto', [H, prueba.uri, 'no'], archivo);
  check('Base de pruebas con un servidor externo (foreign server): FRENA', r.code === 1 && /servidor\(es\) externo/.test(r.out), r.out.slice(-400));
  await prueba.c.query(`DROP SERVER srv_falso; DROP FOREIGN DATA WRAPPER fdw_falso`);
  // Codex v3 H5 B: la base de pruebas da permisos predeterminados a un rol no revisado: carga, lo ve después y deshace todo.
  await prueba.c.query(`CREATE ROLE rol_destino NOLOGIN; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO rol_destino`);
  r = correr('foto', [H, prueba.uri, 'no'], archivo);
  check('Base de pruebas que reparte permisos a un rol no revisado: FRENA después de cargar y no deja nada (Codex v3 H5)', r.code === 1 && /roles que no están revisados \(rol_destino\)/.test(r.out) && await tablasPublic(prueba.c) === 0, r.out.slice(-400));
  await prueba.c.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT ON TABLES FROM rol_destino; DROP ROLE rol_destino`);
  // Codex v3 H5 C: la misma pertenencia, con otra opción de herencia en la de pruebas: frena.
  await real.c.query(`GRANT service_role TO authenticated`);
  await prueba.c.query(`GRANT service_role TO authenticated WITH INHERIT FALSE`);
  const archMiembro = path.join(tmp, 'miembro.csv'); const filasMiembro = await fotoDe(real.c); fs.writeFileSync(archMiembro, aCsv(filasMiembro));
  r = correr('foto', [unirPartes(filasMiembro).huella, prueba.uri, 'no'], archMiembro);
  check('La misma pertenencia de un rol con otra opción de herencia en la de pruebas: FRENA y no deja nada (Codex v3 H5)', r.code === 1 && /authenticated no pertenece a los mismos roles \(con las mismas opciones\)/.test(r.out) && await tablasPublic(prueba.c) === 0, r.out.slice(-400));
  await real.c.query(`REVOKE service_role FROM authenticated`); await prueba.c.query(`REVOKE service_role FROM authenticated`);
  // Codex v3 H10: la confirmación (COMMIT) falla: vuelve a conectar, ve que no quedó la marca y lo dice.
  await prueba.c.query(`CREATE SCHEMA zz_corte;
    CREATE FUNCTION zz_corte.fallar() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'corte simulado al confirmar'; END $f$;
    CREATE FUNCTION zz_corte.al_crear() RETURNS event_trigger LANGUAGE plpgsql AS $f$ DECLARE r record; BEGIN
      FOR r IN SELECT * FROM pg_event_trigger_ddl_commands() WHERE command_tag = 'CREATE TABLE' AND object_identity = 'public.entorno_pruebas' LOOP
        EXECUTE 'CREATE CONSTRAINT TRIGGER corte AFTER INSERT ON public.entorno_pruebas DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION zz_corte.fallar()';
      END LOOP; END $f$;
    CREATE EVENT TRIGGER zz_corte ON ddl_command_end WHEN TAG IN ('CREATE TABLE') EXECUTE FUNCTION zz_corte.al_crear()`);
  r = correr('foto', [H, prueba.uri, 'no'], archivo);
  check('Si la confirmación (COMMIT) falla: vuelve a conectar, ve que la marca no está, lo dice, y la base de pruebas queda vacía (Codex v3 H10)', r.code === 1 && /la confirmación falló/.test(r.out) && /esta transacción fue descartada/.test(r.out) && await tablasPublic(prueba.c) === 0, r.out.slice(-600));
  await prueba.c.query(`DROP EVENT TRIGGER zz_corte; DROP SCHEMA zz_corte CASCADE`);
  // Codex v4 H4: las pertenencias directas son iguales pero las EFECTIVAS no (a través de otro rol): frena.
  await real.c.query(`CREATE ROLE grupo_app NOLOGIN; GRANT grupo_app TO authenticated; GRANT service_role TO grupo_app`);
  await prueba.c.query(`CREATE ROLE grupo_app NOLOGIN; GRANT grupo_app TO authenticated`);
  const archTrans = path.join(tmp, 'transitiva.csv'); const filasTrans = await fotoDe(real.c); fs.writeFileSync(archTrans, aCsv(filasTrans));
  r = correr('foto', [unirPartes(filasTrans).huella, prueba.uri, 'no'], archTrans);
  check('Mismas pertenencias directas, pero otra herencia a través de otro rol: FRENA y no deja nada (Codex v4 H4)', r.code === 1 && /authenticated no hereda los mismos roles/.test(r.out) && await tablasPublic(prueba.c) === 0, r.out.slice(-400));
  await real.c.query(`DROP ROLE grupo_app`); await prueba.c.query(`DROP ROLE grupo_app`);
  // Codex v4 H4: el usuario que carga pertenece a pg_read_all_data en la real y no en la de pruebas (acceso general a datos): frena.
  const yo = (await real.c.query('SELECT current_user AS u')).rows[0].u;
  await real.c.query(`GRANT pg_read_all_data TO ${yo}`);
  const archDatos = path.join(tmp, 'datos-generales.csv'); const filasDatos = await fotoDe(real.c); fs.writeFileSync(archDatos, aCsv(filasDatos));
  r = correr('foto', [unirPartes(filasDatos).huella, prueba.uri, 'no'], archDatos);
  check('El usuario pertenece a pg_read_all_data en una sola de las bases: FRENA y no deja nada (Codex v4 H4)', r.code === 1 && /pertenece a pg_read_all_data/.test(r.out) && await tablasPublic(prueba.c) === 0, r.out.slice(-400));
  await real.c.query(`REVOKE pg_read_all_data FROM ${yo}`);
  // Codex v4 H4: un rol de la API puede crear en public a través de otro rol solo en la de pruebas: frena.
  await prueba.c.query(`CREATE ROLE grupo_esq NOLOGIN; GRANT CREATE ON SCHEMA public TO grupo_esq; GRANT grupo_esq TO anon`);
  r = correr('foto', [H, prueba.uri, 'no'], archivo);
  check('Un rol de la API con otro permiso efectivo sobre el esquema public (heredado) en la de pruebas: FRENA y no deja nada (Codex v4 H4)', r.code === 1 && /anon no tiene los mismos permisos sobre el esquema public|anon → grupo_esq/.test(r.out) && await tablasPublic(prueba.c) === 0, r.out.slice(-400));
  await prueba.c.query(`REVOKE CREATE ON SCHEMA public FROM grupo_esq; DROP ROLE grupo_esq`);
  // Codex v4 H6: qué pasó con una transacción, por su número (pg_xact_status): en curso → no se sabe; descartada → no quedó;
  // confirmada sin la marca → inconsistente.
  {
    const drv = `import { verificarMarca } from ${JSON.stringify(pathToFileURL(HERRAMIENTA).href)}; console.log('RESULTADO=' + JSON.stringify(await verificarMarca(process.argv[1], 'x', process.argv[2], { intentos: 2, espera: 100 })));`;
    const ver = (xid) => { const s = spawnSync(process.execPath, ['--input-type=module', '-e', drv, prueba.uri, xid], { env: { ...process.env, ARMAR_LOCAL: '1' }, encoding: 'utf8', timeout: 60000 }); return (/RESULTADO=(.*)/.exec(s.stdout) || [])[1] || s.stdout + s.stderr; };
    const otra = new pg.Client({ connectionString: prueba.uri }); await otra.connect();
    await otra.query('BEGIN'); const x1 = (await otra.query('SELECT pg_current_xact_id()::text AS x')).rows[0].x;
    const enCurso = ver(x1); await otra.query('ROLLBACK'); const descartada = ver(x1);
    await otra.query('BEGIN'); const x2 = (await otra.query('SELECT pg_current_xact_id()::text AS x')).rows[0].x; await otra.query('COMMIT');
    const confirmada = ver(x2); await otra.end();
    check('Después de una confirmación sin respuesta: en curso → "no se sabe", descartada → false, confirmada sin la marca → "inconsistente" (Codex v4 H6)',
      enCurso === 'null' && descartada === 'false' && confirmada === '"inconsistente"', [enCurso, descartada, confirmada].join(' · '));
    // Codex v5: confirmada con la marca → true; en curso que después se confirma → espera y da true.
    const conMarca = async (c) => { await c.query(`CREATE TABLE public.entorno_pruebas (clave text PRIMARY KEY, valor text NOT NULL)`); await c.query(`INSERT INTO public.entorno_pruebas VALUES ('copiado_de', 'foto x')`); };
    const o2 = new pg.Client({ connectionString: prueba.uri }); await o2.connect();
    await o2.query('BEGIN'); await conMarca(o2); const x3 = (await o2.query('SELECT pg_current_xact_id()::text AS x')).rows[0].x; await o2.query('COMMIT');
    const conLaMarca = ver(x3);
    await o2.query('DROP TABLE public.entorno_pruebas');
    await o2.query('BEGIN'); await conMarca(o2); const x4 = (await o2.query('SELECT pg_current_xact_id()::text AS x')).rows[0].x;
    const drv2 = drv.replace('{ intentos: 2, espera: 100 }', '{ intentos: 20, espera: 300 }');
    const hijo = spawn(process.execPath, ['--input-type=module', '-e', drv2, prueba.uri, x4], { env: { ...process.env, ARMAR_LOCAL: '1' } });
    let salida = ''; hijo.stdout.on('data', (b) => { salida += b; }); hijo.stderr.on('data', (b) => { salida += b; });
    const termino = new Promise((res) => hijo.on('close', res));
    await new Promise((res) => setTimeout(res, 1500)); await o2.query('COMMIT'); await termino;
    const despuesConfirma = (/RESULTADO=(.*)/.exec(salida) || [])[1] || salida;
    await o2.query('DROP TABLE public.entorno_pruebas'); await o2.end();
    check('Confirmada con la marca de esta foto → true; en curso que después se confirma → espera y da true (Codex v5)', conLaMarca === 'true' && despuesConfirma === 'true', [conLaMarca, despuesConfirma].join(' · '));
  }
  check('Nada de lo anterior tocó la base de pruebas', await tablasPublic(prueba.c) === 0);
  check('Las listas de extensiones: pg_net, http, dblink y pg_cron prohibidas; ninguna prohibida en la lista permitida', ['pg_net', 'http', 'dblink', 'pg_cron'].every((x) => EXT_PROHIBIDAS.includes(x)) && !EXT_PERMITIDAS.some((x) => EXT_PROHIBIDAS.includes(x)));

  // ── La carga buena ──
  r = correr('foto', [H, prueba.uri, 'no'], archivo);
  check('Foto: "Estructura copiada", con la integridad de ANTES (también con el SQL Editor) y de DESPUÉS', r.code === 0 && /Estructura copiada/.test(r.out) && /verificada \(también con el SQL Editor\)/.test(r.out) && /Integridad DESPUÉS de cargar verificada/.test(r.out), r.out.slice(-1500));
  check('Foto: informa lo que no se copia (los seis disparadores que llaman a internet), la función del reloj y el rol revisado', /6 disparador\(es\) que llaman a internet NO se copian/.test(r.out) && /reloj_llamar/.test(r.out) && /iphonemood\.com/.test(r.out) && /agentes_ro/.test(r.out), r.out.slice(0, 2000));
  check(`Foto: las ${INERTES.length} funciones que en la real llaman a internet quedan INERTES en la de pruebas (y lo dice antes y después) (Codex v3 H4)`, new RegExp(`${INERTES.length} función\\(es\\) que en la real llaman a internet quedan INERTES`).test(r.out)
    && new RegExp(`Funciones que en la real llaman a internet: ${INERTES.length}, inertes`).test(r.out), r.out.slice(-2000));
  check('Foto: permisos y RLS iguales a los de la real', /Permisos de anon, authenticated, service_role y PUBLIC: iguales/.test(r.out) && /Seguridad por filas \(RLS\) y políticas: iguales a las de la real \(3 de \d+ tablas con RLS, 6 políticas\)/.test(r.out), r.out.slice(-1200));
  check('Foto: los permisos que el dueño se sacó (TRUNCATE en una tabla, USAGE en un tipo) y los predeterminados distintos se igualan (Codex v2 H7, v3 H5)', /Permisos del dueño \(2 objeto\/s\) y predeterminados \(1 grupo\/s\): igualados/.test(r.out), r.out.slice(-1500));
  check('Foto: el mensaje de la revisión dice "no se detectaron coincidencias con los patrones" (Codex H2)', /no se detectaron coincidencias con los patrones/.test(r.out));
  check('Foto: el archivo NO se borró sin el SI', fs.existsSync(archivo));
  // Comprobación independiente: la misma consulta en las dos bases da lo mismo.
  await prueba.c.query(`SET search_path = "$user", public, extensions`);
  await igualQueAnterior(prueba.c, 'la de pruebas recién cargada');
  const fotoPrueba = unirPartes(await fotoDe(prueba.c)).foto;
  const d = compararFotos(foto, fotoPrueba);
  check(`Comprobación aparte: los mismos objetos (definición, dueño y estado) en la real y en la de pruebas, salvo el cuerpo de las ${INERTES.length} inertes`, !d.faltan.length && !d.sobran.length
    && d.distintos.sort().join(',') === INERTES.join(','), JSON.stringify(d));
  const igualJ = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check('Comprobación aparte: los mismos permisos (roles de Supabase, dueño, esquema, tipos y predeterminados)', igualJ(fotoPrueba.permisos.filas, foto.permisos.filas) && igualJ(fotoPrueba.permisos_dueno, foto.permisos_dueno)
    && igualJ(fotoPrueba.permisos_esquema, foto.permisos_esquema) && igualJ(fotoPrueba.permisos_tipos, foto.permisos_tipos) && igualJ(fotoPrueba.permisos_predeterminados, foto.permisos_predeterminados));
  check('Comprobación aparte: la misma RLS, las mismas políticas y el mismo Realtime (tablas y operaciones)', igualJ(fotoPrueba.rls, foto.rls) && igualJ(fotoPrueba.publicacion, foto.publicacion) && igualJ(fotoPrueba.publicacion_opciones, foto.publicacion_opciones));
  check('El dueño sigue sin TRUNCATE sobre con_serial, como en la real', await cuenta(prueba.c, `SELECT (NOT has_table_privilege('postgres', 'public.con_serial', 'TRUNCATE'))::int n`) === 1 || await cuenta(prueba.c, `SELECT count(*) n FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE c.relname = 'con_serial' AND a.grantee = c.relowner AND a.privilege_type = 'TRUNCATE'`) === 0);
  check('Ninguna fila de la real en la de pruebas', await cuenta(prueba.c, 'SELECT count(*) n FROM public.stock') === 0 && await cuenta(prueba.c, 'SELECT count(*) n FROM public.usuarios_autorizados') === 0 && await cuenta(prueba.c, 'SELECT count(*) n FROM public.extra') === 0);
  check('El disparador apagado sigue apagado; los que llaman a internet no existen; el INSTEAD OF de la vista sí', await cuenta(prueba.c, `SELECT count(*) n FROM pg_trigger WHERE tgname='extra_apagado' AND tgenabled='D'`) === 1
    && await cuenta(prueba.c, `SELECT count(*) n FROM pg_trigger WHERE tgname IN ('webhook_stock', 'avisar_afuera', 'avisar_doble', 'avisar_citado', 'avisar_comentado')`) === 0
    && await cuenta(prueba.c, `SELECT count(*) n FROM pg_trigger WHERE tgname = 'vista_escribir'`) === 1);
  check('El dueño sigue sin USAGE en el tipo color, como en la real (Codex v3 H5 D)', await cuenta(prueba.c, `SELECT count(*) n FROM pg_type t CROSS JOIN LATERAL aclexplode(t.typacl) a WHERE t.typname = 'color' AND a.grantee = t.typowner`) === 0);
  check('La vista que necesita la clave primaria (GROUP BY) y la identidad de réplica FULL quedaron (Codex H8, H9)', await cuenta(prueba.c, `SELECT count(*) n FROM pg_views WHERE viewname='extra_agrupada'`) === 1 && await cuenta(prueba.c, `SELECT count(*) n FROM pg_class WHERE relname='con_serial' AND relreplident='f'`) === 1);
  let llamo = ''; try { await prueba.c.query('SELECT public.reloj_llamar()'); } catch (e) { llamo = e.message; }
  check('La función que en la real llama a iphonemood.com, en la de pruebas es INERTE: da un error claro y conserva sus permisos (Codex v3 H4)', /MM-INERTE: public\.reloj_llamar no se ejecuta en el entorno de pruebas/.test(llamo)
    && await cuenta(prueba.c, `SELECT (NOT has_function_privilege('anon', 'public.reloj_llamar()', 'EXECUTE'))::int n`) === 1
    && await cuenta(prueba.c, `SELECT count(*) n FROM public.entorno_pruebas WHERE clave = 'funciones_inertes' AND valor LIKE '%reloj_llamar()%'`) === 1, llamo);
  {
    const error = async (q) => { try { await prueba.c.query(q); return ''; } catch (e) { return e.message; } };
    const e1 = await error(`SELECT * FROM public.llama_tabla('x')`), e2 = await error('CALL public.llama_proc(1)'), e3 = await error('SELECT * FROM public.llama_out(1, $$x$$)'), e4 = await error(`SELECT public.llama_variadic('a', 'b')`);
    check('Las inertes de todas las formas (TABLE, procedimiento, OUT/INOUT, VARIADIC) dan MM-INERTE; la SETOF quedó sin SECURITY DEFINER ni configuración; audit_http_get sigue andando (Codex v4 H5)',
      [e1, e2, e3, e4].every((e) => /MM-INERTE/.test(e)) && await cuenta(prueba.c, `SELECT count(*) n FROM pg_proc WHERE proname = 'llama_setof' AND NOT prosecdef AND proconfig IS NULL`) === 1
      && await cuenta(prueba.c, 'SELECT public.audit_http_get() AS n') === 1, [e1, e2, e3, e4].join(' · '));
  }
  check('Realtime: stock avisa en vivo, como en la real', await cuenta(prueba.c, `SELECT count(*) n FROM pg_publication_tables WHERE pubname='supabase_realtime' AND tablename='stock'`) === 1);
  check('La identidad sigue empezando donde en la real (7), no donde iba la real', (await prueba.c.query(`INSERT INTO public.extra (total) VALUES (1) RETURNING id`)).rows[0].id === '7');
  await prueba.c.query(`DELETE FROM public.extra`);
  check('Marca de base de pruebas, con la huella de la foto, cerrada para anon/authenticated/service_role',
    await cuenta(prueba.c, `SELECT count(*) n FROM public.entorno_pruebas WHERE clave='copiado_de' AND valor = 'foto ${F.huella}'`) === 1
    && await cuenta(prueba.c, `SELECT count(*) n FROM information_schema.role_table_grants WHERE table_name='entorno_pruebas' AND grantee IN ('anon','authenticated','service_role')`) === 0);
  check('La real no cambió', await cuenta(real.c, `SELECT count(*) n FROM pg_tables WHERE schemaname='public' AND tablename='entorno_pruebas'`) === 0 && await cuenta(real.c, 'SELECT count(*) n FROM public.stock') === 1);
  r = correr('foto', [H, prueba.uri, 'no'], archivo);
  check('Foto otra vez: FRENA (la base de pruebas ya tiene tablas)', r.code === 1 && /ya tiene/.test(r.out), r.out.slice(-300));

  // El paso siguiente anda sobre la base armada con la foto.
  r = correr('scripts', [prueba.uri, 'angel.prueba@prueba.invalid', 'empleado.prueba@prueba.invalid', 'U-a000000000000001', '']);
  const orden = [...r.out.matchAll(/▸ (\d+)_/g)].map((m) => m[1]).join(',');
  check('Después de la foto, el paso 2 corre 6, 44, 45, 46, 47, 49, 50 y 51; el 50 y el 51 todos ✅', r.code === 0 && orden === '6,44,45,46,47,49,50,51'
    && /50_crm_usuarios_admin\.sql: \d+ controles, todos ✅/.test(r.out) && /51_stock_iphone_a_pedido\.sql: \d+ controles, todos ✅/.test(r.out), `${orden} · ${r.out.slice(-800)}`);
  // Codex v2 H14: la consulta sobre lo que da pg_get_functiondef DE VERDAD (con comentarios) después de correr los scripts del CRM.
  {
    await igualQueAnterior(prueba.c, 'la de pruebas con los scripts del CRM');
    const filas2 = await fotoDe(prueba.c);
    const rechazo = filas2.length === 1 && filas2[0].marca === 'mm-foto-RECHAZADA';
    check('Con los scripts del CRM ya cargados (definiciones reales de PostgreSQL, con comentarios), la consulta no rechaza nada y la revisión no encuentra nada',
      !rechazo && (() => { const x = revisarFoto(unirPartes(filas2).foto); return !x.credenciales.length && !x.personales.length; })(), rechazo ? filas2[0].contenido.slice(0, 600) : '');
  }

  // Borrar la foto al final, con SI (en una copia), y no borrarla si cambió.
  const copia = path.join(tmp, 'copia.csv'); fs.copyFileSync(archivo, copia);
  const otra = await levantar();
  try {
    await otra.c.query(SUPABASE_NUEVO);
    r = correr('foto', [H, otra.uri, 'SI'], copia);
    check('Con SI al final, la foto se borra de la carpeta', r.code === 0 && /Foto borrada/.test(r.out) && !fs.existsSync(copia), r.out.slice(-400));
  } finally { await apagar(otra); }

  // Codex v3 H13: si el archivo cambió después de leerlo, con SI igual no se borra.
  {
    const a = path.join(tmp, 'cambia.csv'); fs.writeFileSync(a, 'uno');
    const vieja = crypto.createHash('sha256').update('uno').digest('hex'); fs.writeFileSync(a, 'dos');
    const drv = `import { ofrecerBorrar } from ${JSON.stringify(pathToFileURL(HERRAMIENTA).href)}; await ofrecerBorrar(${JSON.stringify(a)}, ${JSON.stringify(vieja)});`;
    const r2 = spawnSync(process.execPath, ['--input-type=module', '-e', drv], { env: { ...process.env, ARMAR_LOCAL: '1', ARMAR_RESPUESTAS: 'SI' }, encoding: 'utf8' });
    check('Si la foto cambió después de leerla, con SI igual NO se borra (Codex v3 H13)', /cambió desde que lo leí/.test(r2.stdout) && fs.existsSync(a), r2.stdout + r2.stderr);
  }
  r = correr('consulta', []);
  check('"consulta" muestra la misma consulta (en Windows la copia al portapapeles)', r.code === 0 && r.out.includes('MOOD MANAGER 0.3.0 - FOTO DE LA ESTRUCTURA'), r.out.slice(0, 300));
} finally {
  for (const x of [real, prueba]) await apagar(x);
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${ok} pasan, ${fail} fallan`);
process.exit(fail ? 1 : 0);

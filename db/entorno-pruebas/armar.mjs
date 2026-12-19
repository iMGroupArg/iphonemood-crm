// Arma la BASE DE PRUEBAS de Mood Manager 0.3.0 (entorno aislado). Nunca escribe en la base real.
//
// Uso (desde la carpeta del repo, en una terminal; las direcciones se pegan cuando las pide y NO se ven en pantalla):
//   node db/entorno-pruebas/armar.mjs consulta     → copia al portapapeles la consulta de SOLO LECTURA para el SQL Editor de la real
//   node db/entorno-pruebas/armar.mjs foto         → carga en la de pruebas la FOTO (CSV) que dio esa consulta; sin conectarse a la real
//   node db/entorno-pruebas/armar.mjs estructura   → lo mismo, pero leyendo la real con su clave (pg_dump); copia SOLO la estructura
//   node db/entorno-pruebas/armar.mjs scripts      → cuentas inventadas + scripts 6, 44, 45, 46, 47, 49, 50 y 51 + stock inventado
//   node db/entorno-pruebas/armar.mjs 48           → el 48, recién DESPUÉS de probar los formularios (§4, paso 8)
//
// Guía completa: docs/fase2-crm/ENTORNO_AISLADO_0.3.0.md (repo de Mood Manager), §3.
//
// Resguardos (ninguno se puede saltear):
//   · La base REAL solo se LEE: la conexión va en modo solo lectura (default_transaction_read_only) y se usa únicamente para
//     pg_dump --schema-only (estructura: tablas, funciones, políticas; ninguna fila). Tiene que ser el proyecto real.
//   · La base de PRUEBAS tiene que ser OTRO proyecto de Supabase. "estructura" exige que esté vacía y le deja una marca
//     (tabla public.entorno_pruebas con su propio identificador). "scripts" y "48" exigen esa marca: en la base real no existe,
//     así que nunca pueden correr ahí, aunque se pegue la dirección equivocada.
//   · Nada se guarda: las direcciones (con su clave) viven solo mientras corre el programa. La estructura copiada queda en un
//     archivo temporal de esta computadora y se borra al terminar.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import tls from 'node:tls';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '..', '..');
const require = createRequire(path.join(RAIZ, 'tests', 'sql', 'package.json'));
const pg = require('pg');

export const REF_REAL = 'oqvmiozafgogfcclwseu';
// Solo para las pruebas automáticas de esta herramienta (dos Postgres en esta computadora). Nunca en Supabase.
const LOCAL = process.env.ARMAR_LOCAL === '1';

// ── Direcciones ────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * El proyecto de Supabase de una dirección de conexión. Acepta las dos que da Supabase (botón "Connect"):
 *   · Session pooler: postgresql://postgres.<ref>:<clave>@aws-0-<región>.pooler.supabase.com:5432/postgres
 *   · Directa:        postgresql://postgres:<clave>@db.<ref>.supabase.co:5432/postgres
 * Devuelve { ref } o { error }.
 */
// Supabase muestra la dirección con este marcador en lugar de la clave. Angel guarda la dirección con el marcador y la clave
// aparte: la herramienta pide la clave por separado (oculta) y la pone ella, así nunca hay que juntarlas en una nota.
export const MARCA_CLAVE = '[YOUR-PASSWORD]';
const MARCA_CLAVE_URL = /^(\[|%5B)YOUR-PASSWORD(\]|%5D)$/i;
export function tieneMarcaClave(uri) { return String(uri || '').includes(MARCA_CLAVE); }
/** El marcador aparece UNA sola vez y ocupa exactamente el lugar de la clave (no el servidor, el usuario ni nada más):
 *  si no, la clave podría terminar en el nombre del servidor y salir en consultas DNS o en errores (revisión de Codex). */
export function marcaEnLaClave(uri) {
  const s = String(uri || '').trim();
  if (s.split(MARCA_CLAVE).length !== 2) return false;
  // Se mira dónde cae el reemplazo en sí: el marcador escrito, cambiado por otra cosa, tiene que quedar como la clave
  // (una ruta como /[YOUR-PASSWORD]/../postgres la normaliza URL y no alcanza con mirar u.password; revisión de Codex).
  // Las dos cosas: antes, la clave de la dirección es el marcador; después del reemplazo, la clave es lo reemplazado.
  const PRUEBA = 'mmReemplazoDePrueba7';
  try { return MARCA_CLAVE_URL.test(new URL(s).password) && new URL(s.replace(MARCA_CLAVE, PRUEBA)).password === PRUEBA; } catch { return false; }
}
/** Pone la clave en lugar del marcador, codificada para la dirección (una clave con @, :, / o # no la rompe). La clave va
 *  tal cual, sin recortar espacios. Si la dirección no trae el marcador, queda igual. */
export function conClave(uri, clave) {
  const s = String(uri || '').trim();
  if (!tieneMarcaClave(s)) return s;
  if (!marcaEnLaClave(s)) throw new Error('el marcador [YOUR-PASSWORD] tiene que estar una sola vez, en el lugar de la clave.');
  return s.replace(MARCA_CLAVE, encodeURIComponent(String(clave ?? '')));
}

export function proyectoDe(uri) {
  let u;
  try { u = new URL(String(uri || '').trim()); } catch { return { error: 'No es una dirección de conexión (tiene que empezar con postgresql://).' }; }
  if (u.protocol !== 'postgresql:' && u.protocol !== 'postgres:') return { error: 'Tiene que empezar con postgresql://' };
  const usuario = decodeURIComponent(u.username || '');
  const host = u.hostname.toLowerCase();
  if (LOCAL && (host === '127.0.0.1' || host === 'localhost')) return { ref: `local-${u.port}`, local: true };
  if (!u.password) return { error: 'Falta la clave de la base en la dirección (reemplazá [YOUR-PASSWORD] por la clave).' };
  if (MARCA_CLAVE_URL.test(u.password)) return { error: 'La dirección todavía tiene [YOUR-PASSWORD] en lugar de la clave.' };
  // Sin ?opciones: una como sslmode=disable pisaría la verificación del certificado.
  if (u.search || u.hash) return { error: 'La dirección no lleva nada después de /postgres (sacá lo que empieza con ?).' };
  let m = /^postgres\.([a-z0-9]{20})$/.exec(usuario);
  if (m && /\.pooler\.supabase\.com$/.test(host)) return { ref: m[1] };
  m = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(host);
  if (m && usuario === 'postgres') return { ref: m[1] };
  return { error: 'No parece una dirección de Supabase (Connect → Session pooler).' };
}

// TLS VERIFICADO (revisión de Codex): el servidor tiene que mostrar un certificado firmado por la autoridad de Supabase
// (prod-ca-2021.crt, se baja del panel de Supabase) o por una autoridad pública, y con el nombre de la dirección. Si no,
// no se conecta: así nadie en el medio puede leer la clave de la base real.
let CA = null;
function certificados() {
  if (CA) return CA;
  const casa = os.homedir();
  const candidatos = [process.env.ARMAR_CA, path.join(casa, 'Downloads', 'prod-ca-2021.crt'), path.join(casa, 'Descargas', 'prod-ca-2021.crt')].filter(Boolean);
  const f = candidatos.find((x) => fs.existsSync(x));
  if (!f) frenar('falta el certificado de Supabase (prod-ca-2021.crt) en la carpeta Descargas. Bajalo del proyecto de PRUEBAS: Project Settings → Database → SSL Configuration → Download certificate (guía §3, paso 2).');
  const supabase = fs.readFileSync(f, 'utf8');
  if (!/-----BEGIN CERTIFICATE-----/.test(supabase)) frenar(`${f} no es un certificado.`);
  const todos = [supabase, ...tls.rootCertificates];
  // Para pg_dump: un solo archivo con todas (se borra al terminar).
  const archivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mm-ca-')), 'ca.pem');
  fs.writeFileSync(archivo, todos.join('\n'));
  process.on('exit', () => { try { fs.rmSync(path.dirname(archivo), { recursive: true, force: true }); } catch { /* nada */ } });
  CA = { lista: todos, archivo };
  return CA;
}

function conexion(uri, { soloLectura = false } = {}) {
  const u = new URL(uri.trim());
  const local = LOCAL && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  return new pg.Client({
    connectionString: uri.trim(),
    ssl: local ? false : { ca: certificados().lista, rejectUnauthorized: true, servername: u.hostname },
    options: soloLectura ? '-c default_transaction_read_only=on' : undefined,
    application_name: 'mm-entorno-pruebas',
    statement_timeout: 120000,
    connectionTimeoutMillis: 20000, // si la base no responde al conectar, no se queda esperando para siempre
    query_timeout: 150000,
  });
}

// ── Preguntas en la terminal (lo pegado NO se muestra) ─────────────────────────────────────────────────────────────────
// Pruebas automáticas: las respuestas vienen en orden, separadas por saltos de línea (una vacía = Enter). Sin la variable,
// se pregunta en la terminal.
const RESPUESTAS = process.env.ARMAR_RESPUESTAS === undefined ? null : process.env.ARMAR_RESPUESTAS.split('\n');
// Las respuestas automáticas son SOLO para las pruebas de esta herramienta (dos Postgres de mentira en esta computadora): así
// el secreto nunca se imprime en una ejecución automática contra Supabase (revisión de Codex).
if (RESPUESTAS && !LOCAL) { console.error('ARMAR_RESPUESTAS es solo para las pruebas automáticas (con ARMAR_LOCAL=1).'); process.exit(1); }
// sinRecortar: para una clave, que puede empezar o terminar con espacios (revisión de Codex).
function preguntar(texto, { oculto = false, sinRecortar = false } = {}) {
  const limpiar = (v) => (sinRecortar ? String(v ?? '') : String(v ?? '').trim());
  if (RESPUESTAS) {
    const v = RESPUESTAS.shift();
    console.log(texto + (oculto ? '(oculto)' : v)); return Promise.resolve(limpiar(v));
  }
  return new Promise((resolver) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (oculto) {
      rl._writeToOutput = (s) => { if (s.includes(texto)) rl.output.write(texto); else if (s === '\r\n' || s === '\n') rl.output.write(s); else rl.output.write('*'); };
    }
    rl.question(texto, (v) => { rl.close(); if (oculto) process.stdout.write('\n'); resolver(limpiar(v)); });
  });
}

const titulo = (t) => console.log(`\n━━ ${t} ${'━'.repeat(Math.max(3, 100 - t.length))}`);
// En el modo foto, un freno vuelve a quien llama (para ofrecer borrar el archivo antes de salir).
// El motivo se muestra SIEMPRE primero (y en el modo foto, saneado: nada que parezca una credencial o un dato personal).
class Frenado extends Error {}
let frenarLanza = false;
function frenar(motivo, cola = 'No se cambió nada en ninguna base. Revisá y volvé a correrlo.') {
  let m = String(motivo);
  if (frenarLanza) { try { m = sanear(m, undefined, 700); } catch { /* sin la consulta no hay patrones */ } }
  console.log(`\n✋ FRENADO: ${m}\n   ${cola}`);
  if (frenarLanza) throw new Frenado(m);
  process.exit(1);
}

// Pide una dirección; si trae [YOUR-PASSWORD], pide la clave aparte (oculta) y la pone en su lugar. Nada se imprime ni se guarda.
async function pedirDireccion(cual, aclaracion = '') {
  const uri = await preguntar(`Dirección de la base ${cual} (Session pooler; puede venir con [YOUR-PASSWORD]${aclaracion}): `, { oculto: true });
  if (!tieneMarcaClave(uri)) return uri;
  if (!marcaEnLaClave(uri)) frenar(`base ${cual}: el marcador [YOUR-PASSWORD] tiene que estar una sola vez, en el lugar de la clave (pegá la dirección tal como la da Supabase).`);
  const clave = await preguntar(`Clave de la base ${cual}: `, { oculto: true, sinRecortar: true });
  if (!clave) frenar(`base ${cual}: no se escribió la clave.`);
  return conClave(uri, clave);
}

async function pedirPruebas() {
  const uri = await pedirDireccion('de PRUEBAS');
  const p = proyectoDe(uri);
  if (p.error) frenar(`base de pruebas: ${p.error}`);
  if (p.ref === REF_REAL) frenar('esa es la base REAL. Acá va la de PRUEBAS (el proyecto nuevo).');
  return { uri, ref: p.ref };
}

// ── Separar el SQL de pg_dump en sentencias (respeta comillas, $$ y comentarios) ───────────────────────────────────────
export function sentencias(sql) {
  const out = []; let i = 0, ini = 0; const n = sql.length;
  while (i < n) {
    const c = sql[i];
    if (c === '-' && sql[i + 1] === '-') { const f = sql.indexOf('\n', i); i = f < 0 ? n : f + 1; continue; }
    if (c === '/' && sql[i + 1] === '*') { const f = sql.indexOf('*/', i + 2); i = f < 0 ? n : f + 2; continue; }
    if (c === "'") { i++; while (i < n) { if (sql[i] === "'" && sql[i + 1] === "'") i += 2; else if (sql[i] === "'") { i++; break; } else i++; } continue; }
    if (c === '"') { const f = sql.indexOf('"', i + 1); i = f < 0 ? n : f + 1; continue; }
    if (c === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 64));
      if (m) { const f = sql.indexOf(m[0], i + m[0].length); i = f < 0 ? n : f + m[0].length; continue; }
    }
    if (c === ';') { const s = sql.slice(ini, i + 1).trim(); if (s.replace(/--[^\n]*\n?/g, '').trim() !== ';') out.push(s); ini = i + 1; }
    i++;
  }
  const resto = sql.slice(ini).trim();
  if (resto && resto.replace(/--[^\n]*(\n|$)/g, '').trim()) out.push(resto);
  return out;
}

/** Limpia lo que pg_dump agrega y no corresponde (o no se puede) correr en otro proyecto de Supabase. */
export function limpiarDump(sql) {
  return sql.split(/\r?\n/).filter((l) => !/^\\(restrict|unrestrict)\b/.test(l)                   // comandos de psql (pg_dump 17.6+)
    && !/^SET transaction_timeout\b/.test(l)                                                      // pg_dump 17 sobre un Postgres 15
    && !/^CREATE SCHEMA public;/.test(l) && !/^COMMENT ON SCHEMA public IS/.test(l)).join('\n');
}

// Sentencias "accesorias": si fallan en el proyecto nuevo (roles o publicaciones de Supabase que no son del usuario postgres), se
// avisa y se sigue. Todo lo demás (tablas, funciones, políticas, índices…) tiene que entrar, o no entra nada.
const ACCESORIA = /^(GRANT|REVOKE|ALTER DEFAULT PRIVILEGES|ALTER PUBLICATION|COMMENT ON|SECURITY LABEL)\b/i;

// ── Permisos: los de la base de pruebas quedan IGUALES a los de la real (revisión de Codex) ──────────────────────────────
// pg_dump escribe los permisos comparando contra los de fábrica de PostgreSQL, pero Supabase les da permisos a anon,
// authenticated y service_role a todo lo nuevo. Sin esto, una tabla que en la real NO es de anon podría quedar de anon en la
// de pruebas. Para esos cuatro (PUBLIC, anon, authenticated, service_role) se copia exactamente lo de la real, objeto por
// objeto: tablas, vistas y secuencias (también los permisos por COLUMNA), funciones y procedimientos de public, cada uno con
// su "puede dar este permiso a otros" (WITH GRANT OPTION). Después se comprueba que quedaron iguales. Si algo no coincide,
// no entra nada.
const ROLES_PERMISOS = ['anon', 'authenticated', 'service_role'];
const SQL_OBJETOS_BASE = `
    SELECT CASE p.prokind WHEN 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END AS tipo, p.oid::regprocedure::text AS nombre,
           COALESCE(p.proacl, acldefault('f'::"char", p.proowner)) AS acl, NULL::oid AS rel
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    UNION ALL
    SELECT CASE WHEN c.relkind = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, c.oid::regclass::text,
           COALESCE(c.relacl, acldefault((CASE WHEN c.relkind = 'S' THEN 's' ELSE 'r' END)::"char", c.relowner)), c.oid
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S') AND c.relname <> 'entorno_pruebas'
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')`;
const SQL_OBJETOS = `SELECT tipo, nombre FROM (${SQL_OBJETOS_BASE}) o`;
const SQL_PERMISOS = `
  WITH o AS (${SQL_OBJETOS_BASE}),
  todos AS (
    SELECT o.tipo, o.nombre, NULL::text AS columna, a.grantee, a.privilege_type, a.is_grantable
      FROM o CROSS JOIN LATERAL aclexplode(o.acl) a
    UNION ALL
    SELECT o.tipo, o.nombre, att.attname::text, a.grantee, a.privilege_type, a.is_grantable
      FROM o JOIN pg_attribute att ON att.attrelid = o.rel AND att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL
      CROSS JOIN LATERAL aclexplode(att.attacl) a
  )
  SELECT t.tipo, t.nombre, t.columna, CASE WHEN t.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END AS rol, t.privilege_type AS priv, t.is_grantable AS da
    FROM todos t LEFT JOIN pg_roles r ON r.oid = t.grantee
   WHERE t.grantee = 0 OR r.rolname = ANY($1::text[])`;

// Permisos que uno de esos roles le dio a OTRO rol (con su WITH GRANT OPTION): revocar los dejaría colgando y la
// comparación no los mira. Si hay alguno, se frena antes de tocar nada (revisión de Codex, vuelta 3).
const SQL_DEPENDIENTES = `
  WITH o AS (${SQL_OBJETOS_BASE}),
  todos AS (
    SELECT o.nombre, a.grantor, a.grantee FROM o CROSS JOIN LATERAL aclexplode(o.acl) a
    UNION ALL
    SELECT o.nombre, a.grantor, a.grantee
      FROM o JOIN pg_attribute att ON att.attrelid = o.rel AND att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL
      CROSS JOIN LATERAL aclexplode(att.attacl) a
  )
  SELECT DISTINCT t.nombre, g.rolname AS da, CASE WHEN t.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END AS recibe
    FROM todos t JOIN pg_roles g ON g.oid = t.grantor LEFT JOIN pg_roles r ON r.oid = t.grantee
   WHERE g.rolname = ANY($1::text[]) AND t.grantee <> 0 AND NOT (r.rolname = ANY($1::text[]))`;

const clavePermiso = (x) => JSON.stringify([x.tipo, x.nombre, x.columna || null, x.rol, x.priv, Boolean(x.da)]);
// c: una conexión, o los datos ya leídos de la foto del SQL Editor ({ objetos, permisos }: las mismas consultas, en foto_estructura.sql).
async function permisosDe(c) {
  const { rows: objetos } = typeof c.query === 'function' ? await c.query(SQL_OBJETOS) : { rows: c.objetos };
  const { rows } = typeof c.query === 'function' ? await c.query(SQL_PERMISOS, [ROLES_PERMISOS]) : { rows: c.permisos };
  return { objetos: new Map(objetos.map((o) => [`${o.tipo} ${o.nombre}`, o])), permisos: new Map(rows.map((x) => [clavePermiso(x), x])) };
}

export async function igualarPermisos(real, prueba) {
  const r = await permisosDe(real), p = await permisosDe(prueba);
  const faltan = [...r.objetos.keys()].filter((n) => !p.objetos.has(n)), sobran = [...p.objetos.keys()].filter((n) => !r.objetos.has(n));
  if (faltan.length || sobran.length) throw new Error(`los objetos no coinciden con la real (faltan: ${faltan.slice(0, 5).join(', ') || '—'}; sobran: ${sobran.slice(0, 5).join(', ') || '—'})`);
  const roles = (await prueba.query(`SELECT rolname FROM pg_roles WHERE rolname = ANY($1::text[])`, [ROLES_PERMISOS])).rows.map((x) => pg.escapeIdentifier(x.rolname));
  const dep = (await prueba.query(SQL_DEPENDIENTES, [ROLES_PERMISOS])).rows;
  if (dep.length) throw new Error(`hay permisos que ${dep[0].da} le dio a ${dep[0].recibe} (${dep.slice(0, 5).map((x) => x.nombre).join(', ')}): copiar los permisos los borraría. No se tocó nada; avisale a Claude`);
  // REVOKE ALL sobre una tabla también saca los permisos de sus columnas (PostgreSQL): se arranca de cero y se pone lo de la real.
  // RESTRICT (nunca CASCADE): si entre la consulta de arriba y acá apareciera un permiso que depende de estos, PostgreSQL da
  // error y la transacción entera se deshace; no se borra nada de nadie más (revisión de Codex, vuelta 4).
  for (const o of p.objetos.values()) await prueba.query(`REVOKE ALL ON ${o.tipo} ${o.nombre} FROM PUBLIC${roles.length ? ', ' + roles.join(', ') : ''} RESTRICT`);
  for (const x of r.permisos.values()) {
    const a = x.rol === 'PUBLIC' ? 'PUBLIC' : pg.escapeIdentifier(x.rol);
    const cols = x.columna ? ` (${pg.escapeIdentifier(x.columna)})` : '';
    await prueba.query(`GRANT ${x.priv}${cols} ON ${x.tipo} ${x.nombre} TO ${a}${x.da ? ' WITH GRANT OPTION' : ''}`);
  }
  const despues = await permisosDe(prueba);
  const distintos = [...r.permisos.keys()].filter((k) => !despues.permisos.has(k)).concat([...despues.permisos.keys()].filter((k) => !r.permisos.has(k)));
  if (distintos.length) throw new Error(`los permisos no quedaron iguales a los de la real: ${distintos.slice(0, 5).join('; ')}`);
  return r.permisos.size;
}

// ── RLS: cada tabla de public con la seguridad por filas (RLS) y las políticas IGUALES a las de la real ───────────────────
// pg_dump las copia con la estructura, pero se comprueba igual (pedido de Angel, 18/12): si una tabla quedara sin RLS o una
// política distinta, el CRM de pruebas no probaría lo mismo que la real. Si algo no coincide, no entra nada. Las condiciones se
// comparan EXACTAS, letra por letra (un espacio de más dentro de un texto cambia qué filas deja ver; revisión de Codex): si la real
// y la de pruebas las escribieran distinto solo en la forma, se frena igual (mejor frenar de más).
const SQL_RLS = `
  SELECT format('%I.%I', n.nspname, c.relname) AS tabla, c.relrowsecurity AS rls, c.relforcerowsecurity AS forzada
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> 'entorno_pruebas'
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')`;
const SQL_POLITICAS = `
  SELECT format('%I.%I', schemaname, tablename) AS tabla, policyname AS nombre, permissive AS tipo, roles::text[] AS roles, cmd AS orden,
         qual AS usando, with_check AS chequeo
    FROM pg_policies WHERE schemaname = 'public' AND tablename <> 'entorno_pruebas'`;
// c: una conexión, o los datos de la foto ({ tablas, politicas }: las mismas consultas, en foto_estructura.sql).
async function rlsDe(c) {
  const leer = async (sql, filas) => (typeof c.query === 'function' ? (await c.query(sql)).rows : filas);
  const tablas = new Map((await leer(SQL_RLS, c.tablas)).map((x) => [x.tabla, `rls=${x.rls} forzada=${x.forzada}`]));
  // Solo las políticas de las tablas de arriba (sin las de extensiones; revisión de Codex).
  const politicas = new Map((await leer(SQL_POLITICAS, c.politicas)).filter((x) => tablas.has(x.tabla)).map((x) => [`${x.tabla} · ${x.nombre}`,
    JSON.stringify([x.tipo, [...(x.roles || [])].sort(), x.orden, x.usando, x.chequeo])]));
  return { tablas, politicas };
}
const diferencias = (a, b) => [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k))
  .map((k) => `${k}: real ${a.get(k) ?? '(no está)'} / pruebas ${b.get(k) ?? '(no está)'}`);
export async function compararRls(real, prueba) {
  const r = await rlsDe(real), p = await rlsDe(prueba);
  const dif = [...diferencias(r.tablas, p.tablas), ...diferencias(r.politicas, p.politicas)];
  if (dif.length) throw new Error(`la seguridad por filas (RLS) o las políticas no quedaron iguales a las de la real: ${dif.slice(0, 5).join('; ')}`);
  return { tablas: r.tablas.size, conRls: [...r.tablas.values()].filter((v) => v.startsWith('rls=true')).length, politicas: r.politicas.size };
}

// ── Paso 1 SIN la clave de la base real: la FOTO de la estructura (SQL Editor de Supabase) ────────────────────────────────
// Angel no tiene la clave de la base real (18/12) y no se restablece. En su lugar corre en el SQL Editor del proyecto real UNA
// consulta de solo lectura (foto_estructura.sql: un SELECT sobre el catálogo, ninguna fila de ninguna tabla) y baja el resultado
// en CSV. Esta herramienta nunca se conecta a la base real: lee ese archivo. Resguardos (revisión de Codex, vueltas 1 a 3):
//   · La consulta misma revisa TODO lo que entregaría ANTES de entregarlo (credenciales, datos personales, configuración propia
//     de las funciones): si algo coincide, no entrega la foto, solo la lista (y oculta un nombre que también parezca sensible).
//     Acá se revisa otra vez con LA MISMA lista de patrones. Todas las tablas, funciones y operadores del catálogo van con
//     pg_catalog (los operadores, con OPERATOR(pg_catalog.x)): ningún objeto de la base real puede ocupar su lugar.
//   · El archivo no se toma como confiable: huella md5 + la huella que Angel copia del SQL Editor (se pide ANTES de mostrarla);
//     JSON sin claves repetidas; formato estricto (cada campo, cada tipo, sin repetidos); cada definición es UNA sola sentencia,
//     del tipo exacto de su clase, sobre el objeto de public que dice su nombre y que está en la foto; los ALTER TABLE con una
//     sola modificación; las expresiones de las políticas, balanceadas y sin ";"; y todo se manda al servidor de a una
//     sentencia (protocolo extendido: dos sentencias juntas no entran).
//   · Se carga TODO o NADA, en una transacción, en la base de PRUEBAS; después se corre LA MISMA consulta allí y tiene que dar
//     lo mismo: objetos (definición, dueño, estado), permisos (de los roles de Supabase, del dueño, del esquema, de los tipos y
//     los predeterminados), RLS, políticas, Realtime (tablas y operaciones), extensiones y atributos de los roles.
//   · Internet: las tareas programadas no vienen; los disparadores que llaman a internet (directo, o por funciones propias a
//     cualquier profundidad) vienen sin su definición ni sus argumentos y no se crean; solo se crean extensiones de una lista
//     revisada, y la base de pruebas no puede tener NINGUNA extensión fuera de esa lista (ni servidores externos): antes,
//     después de crear las extensiones y antes de confirmar. Además, cada función que en la real llama a internet queda
//     INERTE en la de pruebas (misma firma, dueño y permisos; si se usa, da un error claro): aunque algún día se instalara
//     pg_net, no podría llamar a producción.
//   · Límites honestos: los patrones no garantizan encontrar cualquier secreto escrito de cualquier forma; la detección de
//     llamadas indirectas es por nombre (SQL armado en texto con EXECUTE no se sigue); el usuario postgres de Supabase puede
//     instalar extensiones después (por eso se rechazan funciones que lo hacen y el paso 10 vuelve a comprobarlo); y Supabase
//     no ofrece cortar la salida a internet del proyecto de pruebas.
export const FORMATO_FOTO = 'mm-foto-estructura-4';
const MARCA_RECHAZADA = 'mm-foto-RECHAZADA';
const ARCHIVO_CONSULTA = path.join(AQUI, 'foto_estructura.sql');
export const EXT_PROHIBIDAS = ['pg_net', 'http', 'dblink', 'postgres_fdw', 'pg_cron', 'wrappers', 'pg_background'];
// Extensiones que se pueden crear (y tener) en la de pruebas: revisadas, no llaman a internet ni corren código de afuera.
// Otra que aparezca (en la real o en la de pruebas) frena: se revisa y, si corresponde, se agrega acá.
export const EXT_PERMITIDAS = ['pgcrypto', 'uuid-ossp', 'pg_stat_statements', 'pg_graphql', 'supabase_vault', 'pgsodium', 'pgjwt', 'pg_trgm', 'unaccent',
  'citext', 'btree_gist', 'btree_gin', 'fuzzystrmatch', 'hstore', 'ltree', 'intarray', 'tablefunc', 'moddatetime', 'pg_hashids', 'pg_jsonschema', 'vector',
  'index_advisor', 'hypopg', 'pgtap'];
// Las de la plataforma, que Supabase actualiza sola: la versión puede diferir entre proyectos (se informa). Las demás, igual.
const EXT_VERSION_LIBRE = ['pg_graphql', 'pg_stat_statements', 'supabase_vault', 'pgsodium', 'index_advisor', 'hypopg', 'pg_jsonschema', 'vector', 'pgtap'];
// Roles con permisos en la real que se informan y no se copian (no existen en un proyecto nuevo, o son de la plataforma).
// Cualquier otro rol con permisos en public frena: se revisa antes de seguir.
const ROLES_CONTEMPLADOS = ['agentes_revisor', 'agentes_ro', 'supabase_admin'];
const CLASES_FOTO = ['tipo', 'secuencia', 'tabla', 'funcion', 'procedimiento', 'vista', 'secuencia_de', 'restriccion', 'indice', 'identidad_replica', 'clave_foranea', 'disparador'];
const ID = '(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)';
const PUBQ = `(?:public|"public")\\.${ID}`;
const RE_PUBQ = new RegExp(`^${PUBQ}$`);
// Un tipo como lo escribe PostgreSQL en una firma: un nombre (con su esquema o no) o uno de los de varias palabras; nada más.
const TIPO_FIRMA = `(?:double precision|character varying|bit varying|time(?:stamp)? with(?:out)? time zone|(?:${ID}\\.)?${ID})(?:\\[\\])*`;
const RE_FIRMA = new RegExp(`^(?:(${ID})\\.)?(${ID})\\((?:${TIPO_FIRMA}(?:, ?${TIPO_FIRMA})*)?\\)$`);
const RE_REL_PERMISO = new RegExp(`^(?:(?:public|"public")\\.)?${ID}$`);
const CLAVES_FOTO = ['formato', 'version', 'version_texto', 'search_path', 'usuario', 'colacion', 'tiene_stock', 'tiene_marca_pruebas', 'extensiones', 'objetos',
  'excluidos', 'no_soportado', 'permisos', 'permisos_dueno', 'dueno_esquema', 'permisos_esquema', 'permisos_tipos', 'permisos_predeterminados', 'otros_roles',
  'roles_contemplados', 'roles', 'rls', 'publicacion', 'publicacion_opciones'];
const NO_SOPORTADO = ['tablas_particionadas', 'herencia', 'vistas_materializadas', 'tablas_foraneas', 'tipos_compuestos', 'reglas', 'otros_tipos', 'tipos_base',
  'agregados_o_ventana', 'funciones_con_cuerpo_sql_estandar', 'disparadores_con_funcion_de_otro_esquema',
  'otros_lenguajes', 'operadores', 'estadisticas', 'secuencias_unlogged', 'columnas_virtuales', 'vistas_con_valores_por_defecto',
  'identidad_con_otro_tipo', 'indices_invalidos', 'identidad_replica_sin_indice', 'disparadores_internos_cambiados', 'publicacion_filtrada', 'publicacion_de_todas_las_tablas', 'publicacion_por_esquema',
  'disparadores_de_otros_esquemas_con_funcion_propia'];
// Roles predefinidos que dan acceso a TODOS los datos aunque no aparezcan en ningún permiso (Codex v4 H4).
const ROLES_DATOS_GENERALES = ['pg_read_all_data', 'pg_write_all_data', 'pg_maintain'];
const POR_EXCLUSION = ['externa', 'llama', 'cadena', 'condicion'];
const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'USAGE', 'EXECUTE', 'MAINTAIN', 'CREATE'];
const ROLES_FOTO = ['PUBLIC', 'anon', 'authenticated', 'service_role'];
const TIPOS_PERMISO = ['TABLE', 'SEQUENCE', 'FUNCTION', 'PROCEDURE'];
const TIPOS_PERMISO_DUENO = [...TIPOS_PERMISO, 'SCHEMA', 'TYPE'];
const OBJ_PREDETERMINADO = { r: 'TABLES', S: 'SEQUENCES', f: 'FUNCTIONS', T: 'TYPES', n: 'SCHEMAS' };
export const consultaFoto = () => fs.readFileSync(ARCHIVO_CONSULTA, 'utf8');
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Los patrones de la revisión, leídos de la consulta (una sola lista para la consulta y para esta herramienta). */
export function patronesFoto(sql = consultaFoto()) {
  const ini = sql.indexOf('-- PATRONES-INICIO'), fin = sql.indexOf('-- PATRONES-FIN');
  if (ini < 0 || fin < ini) throw new Error('la consulta no tiene la lista de patrones');
  const out = [];
  for (const m of sql.slice(ini, fin).matchAll(/\(\s*'((?:[^']|'')*)'\s*,\s*'((?:[^']|'')*)'\s*,\s*'((?:[^']|'')*)'\s*,\s*(true|false)\s*\)/g)) {
    const des = (s) => s.replace(/''/g, "'");
    out.push({ categoria: des(m[1]), tipo: des(m[2]), re: new RegExp(des(m[3]), m[4] === 'true' ? 'iu' : 'u') }); // u: cuenta caracteres como PostgreSQL (Codex v6 H10)
  }
  if (out.length < 15) throw new Error('la lista de patrones quedó incompleta');
  return out;
}

/** CSV estricto (RFC 4180): comillas solo enteras, "" adentro, saltos de línea dentro de un campo. */
export function leerCsv(texto) {
  const filas = []; let fila = [], campo = '', i = 0, comillas = false, cerrado = false;
  const s = String(texto).replace(/^\uFEFF/, '');
  const fin = () => { fila.push(campo); campo = ''; cerrado = false; };
  while (i < s.length) {
    const c = s[i];
    if (comillas) {
      if (c === '"') { if (s[i + 1] === '"') { campo += '"'; i += 2; continue; } comillas = false; cerrado = true; i++; continue; }
      campo += c; i++; continue;
    }
    if (c === ',') { fin(); i++; continue; }
    if (c === '\r' && s[i + 1] === '\n') { i++; continue; }
    if (c === '\n') { fin(); filas.push(fila); fila = []; i++; continue; }
    if (cerrado) throw new Error('hay texto pegado después de unas comillas de cierre');
    if (c === '"') { if (campo !== '') throw new Error('hay comillas en medio de un campo'); comillas = true; i++; continue; }
    campo += c; i++;
  }
  if (comillas) throw new Error('el archivo termina en medio de un texto entre comillas (¿se cortó?)');
  if (campo !== '' || fila.length || cerrado) { fin(); filas.push(fila); }
  return filas;
}

/** JSON sin claves repetidas en ningún objeto (JSON.parse se queda con la última sin avisar). Tira error si hay. */
export function sinClavesRepetidas(t) {
  let i = 0; const n = t.length;
  const ws = () => { while (i < n && (t[i] === ' ' || t[i] === '\t' || t[i] === '\r' || t[i] === '\n')) i++; };
  const texto = () => {
    const ini = ++i;
    while (i < n) { if (t[i] === '\\') { i += 2; continue; } if (t[i] === '"') { i++; return JSON.parse(t.slice(ini - 1, i)); } i++; }
    throw new Error('el contenido tiene un texto sin cerrar');
  };
  const valor = () => {
    ws(); const c = t[i];
    if (c === '{') {
      i++; const vistas = new Set(); ws(); if (t[i] === '}') { i++; return; }
      for (;;) {
        ws(); if (t[i] !== '"') throw new Error('el contenido no es un JSON válido');
        const k = texto(); if (vistas.has(k)) throw new Error('el contenido tiene una clave repetida'); vistas.add(k);
        ws(); if (t[i++] !== ':') throw new Error('el contenido no es un JSON válido');
        valor(); ws(); const d = t[i++]; if (d === '}') return; if (d !== ',') throw new Error('el contenido no es un JSON válido');
      }
    }
    if (c === '[') { i++; ws(); if (t[i] === ']') { i++; return; } for (;;) { valor(); ws(); const d = t[i++]; if (d === ']') return; if (d !== ',') throw new Error('el contenido no es un JSON válido'); } }
    if (c === '"') { texto(); return; }
    const m = /^(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/.exec(t.slice(i, i + 40));
    if (!m) throw new Error('el contenido no es un JSON válido'); i += m[0].length;
  };
  valor(); ws(); if (i !== n) throw new Error('el contenido no es un JSON válido');
}

const md5 = (t) => crypto.createHash('md5').update(t, 'utf8').digest('hex');
const COLUMNAS_CSV = ['marca', 'parte', 'de', 'md5_total', 'contenido'];

/** Une las partes de la foto (del CSV o de la consulta corrida en la base de pruebas) y comprueba la huella md5. */
export function unirPartes(partes) {
  if (!partes.length) throw new Error('no hay ninguna fila');
  if (partes.some((p) => p && p.marca === MARCA_RECHAZADA)) {
    const r = partes[0];
    if (partes.length !== 1 || String(r.parte) !== '1' || String(r.de) !== '1' || (r.md5_total ?? '') !== '') throw new Error('hay una fila de rechazo mezclada con otras');
    let lista = []; try { lista = JSON.parse(r.contenido); } catch { /* se informa igual */ }
    const e = new Error('la consulta encontró cosas que parecen credenciales o datos personales y NO entregó la foto');
    e.rechazada = Array.isArray(lista) ? lista.map((x) => `${x && x.clase} ${x && x.nombre} (${x && x.que})`) : [];
    throw e;
  }
  if (partes.some((p) => !p || p.marca !== FORMATO_FOTO)) throw new Error('hay filas que no son de esta foto (o no es la foto de la estructura de esta versión)');
  const de = Number(partes[0].de), huella = String(partes[0].md5_total || '');
  if (!Number.isInteger(de) || de < 1 || !/^[0-9a-f]{32}$/.test(huella)) throw new Error('la foto no dice cuántas partes tiene o su huella');
  if (partes.some((p) => Number(p.de) !== de || p.md5_total !== huella)) throw new Error('hay partes de dos fotos distintas');
  const porParte = new Map();
  for (const p of partes) { const n = Number(p.parte); if (!Number.isInteger(n) || n < 1 || n > de || porParte.has(n)) throw new Error(`parte ${p.parte} repetida o fuera de lugar`); porParte.set(n, String(p.contenido ?? '')); }
  if (porParte.size !== de) throw new Error(`faltan partes: llegaron ${porParte.size} de ${de}`);
  const texto = [...Array(de).keys()].map((k) => porParte.get(k + 1)).join('');
  if (md5(texto) !== huella) throw new Error('la huella md5 no coincide: el archivo se cortó o se cambió');
  sinClavesRepetidas(texto);
  let foto; try { foto = JSON.parse(texto); } catch { throw new Error('el contenido no se puede leer'); }
  return { foto, huella, partes: de, bytes: Buffer.byteLength(texto, 'utf8') };
}

/** El CSV que baja el SQL Editor → la foto, verificada. Encabezado exacto, columnas exactas, ninguna fila de más. */
export function fotoDeCsv(texto) {
  const filas = leerCsv(texto);
  while (filas.length && filas[filas.length - 1].length === 1 && filas[filas.length - 1][0] === '') filas.pop(); // líneas vacías al final
  if (filas.length < 2) throw new Error('el archivo está vacío');
  if (filas[0].length !== COLUMNAS_CSV.length || filas[0].some((x, k) => x !== COLUMNAS_CSV[k])) throw new Error('no tiene exactamente las columnas de la consulta (marca, parte, de, md5_total, contenido)');
  if (filas.slice(1).some((f) => f.length !== COLUMNAS_CSV.length)) throw new Error('hay filas con otra cantidad de columnas');
  return unirPartes(filas.slice(1).map((f) => Object.fromEntries(COLUMNAS_CSV.map((k, j) => [k, f[j]]))));
}

/** El único lector de SQL de esta herramienta: devuelve el texto con el mismo largo, pero con el contenido de los textos ('...',
 *  E'...' con sus escapes, $etiqueta$...$etiqueta$ de cualquier largo), de los identificadores entre comillas y de los comentarios
 *  (también anidados) tapado. Lo que queda (comas, ";", paréntesis, palabras) es lo de verdad. ok=false si algo no cierra. */
const RE_DOLAR = /\$([A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/y;
// Opciones: textos=false deja el contenido de los textos tal cual (solo saltea comentarios); dolarTransparente=true no toma
// $etiqueta$ como comienzo de un texto (para leer el cuerpo de una función, que va entre $function$, como código).
// nombres=true deja los nombres entre comillas dobles ("net"."http_post") tal cual aunque tape los textos.
export function esqueleto(s, { textos = true, dolarTransparente = false, nombres = false } = {}) {
  s = String(s); const out = s.split(''); const n = out.length; let i = 0, ok = true;
  const tapar = (a, b, x) => { for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = x; };
  while (i < n) {
    const c = s[i];
    if (c === '-' && s[i + 1] === '-') { let f = s.indexOf('\n', i); if (f < 0) f = n; tapar(i, f, ' '); i = f; continue; }
    if (c === '/' && s[i + 1] === '*') {
      let prof = 0, j = i;
      while (j < n) {
        if (s[j] === '/' && s[j + 1] === '*') { prof++; j += 2; continue; }
        if (s[j] === '*' && s[j + 1] === '/') { prof--; j += 2; if (!prof) break; continue; }
        j++;
      }
      if (prof) { ok = false; tapar(i, n, ' '); break; }
      tapar(i, j, ' '); i = j; continue;
    }
    if (c === "'") {
      const conEscapes = i > 0 && /[Ee]/.test(s[i - 1]) && !/[A-Za-z0-9_$]/.test(s[i - 2] || ' ');
      let j = i + 1, cerro = false;
      while (j < n) { if (conEscapes && s[j] === '\\') { j += 2; continue; } if (s[j] === "'" && s[j + 1] === "'") { j += 2; continue; } if (s[j] === "'") { cerro = true; break; } j++; }
      if (!cerro) { ok = false; if (textos) tapar(i + 1, n, '_'); break; }
      if (textos) tapar(i + 1, j, '_'); i = j + 1; continue;
    }
    if (c === '"') {
      let j = i + 1, cerro = false;
      while (j < n) { if (s[j] === '"' && s[j + 1] === '"') { j += 2; continue; } if (s[j] === '"') { cerro = true; break; } j++; }
      if (!cerro) { ok = false; if (textos && !nombres) tapar(i + 1, n, '_'); break; }
      if (textos && !nombres) tapar(i + 1, j, '_'); i = j + 1; continue;
    }
    if (c === '$' && !/[A-Za-z0-9_$]/.test(s[i - 1] || ' ')) {
      RE_DOLAR.lastIndex = i; const m = RE_DOLAR.exec(s);
      if (m && dolarTransparente) { i += m[0].length; continue; }
      if (m) {
        const f = s.indexOf(m[0], i + m[0].length);
        if (f < 0) { ok = false; if (textos) tapar(i + m[0].length, n, '_'); break; }
        if (textos) tapar(i + m[0].length, f, '_'); i = f + m[0].length; continue;
      }
    }
    i++;
  }
  return { sk: out.join(''), ok };
}
/** Comas y ";" de primer nivel, y si los paréntesis cierran (sobre el esqueleto). */
export function nivelSuperior(s) {
  const { sk, ok } = esqueleto(s);
  let prof = 0, corch = 0, comas = 0, puntoycoma = 0, balanceado = ok, ultimoPyc = -1;
  for (let i = 0; i < sk.length; i++) {
    const c = sk[i];
    if (c === '(') prof++;
    else if (c === ')') { prof--; if (prof < 0) balanceado = false; }
    else if (c === '[') corch++;
    else if (c === ']') { corch--; if (corch < 0) balanceado = false; }
    else if (prof === 0 && corch === 0 && c === ',') comas++;
    else if (prof === 0 && c === ';') { puntoycoma++; ultimoPyc = i; }
  }
  if (prof !== 0 || corch !== 0) balanceado = false;
  const soloAlFinal = puntoycoma === 0 || (puntoycoma === 1 && sk.slice(ultimoPyc + 1).trim() === '');
  return { comas, puntoycoma, balanceado, soloAlFinal };
}
/** Dónde cierra el paréntesis que abre en "abre" (sobre el esqueleto), o -1. */
const cierreDe = (sk, abre) => { let p = 0; for (let j = abre; j < sk.length; j++) { if (sk[j] === '(') p++; else if (sk[j] === ')') { p--; if (!p) return j; } } return -1; };
/** Los pedazos de s entre a y b separados por comas de primer nivel (fuera de paréntesis y de corchetes): [original, esqueleto]. */
const partirComas = (s, sk, a, b) => {
  const out = []; let p = 0, q = 0, ini = a;
  for (let j = a; j < b; j++) {
    const c = sk[j];
    if (c === '(') p++; else if (c === ')') p--; else if (c === '[') q++; else if (c === ']') q--;
    else if (c === ',' && !p && !q) { out.push([s.slice(ini, j), sk.slice(ini, j)]); ini = j + 1; }
  }
  out.push([s.slice(ini, b), sk.slice(ini, b)]);
  return out;
};

const esTexto = (v) => typeof v === 'string';
const esBool = (v) => typeof v === 'boolean';
const exactas = (o, claves) => !!o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).length === claves.length && claves.every((k) => Object.hasOwn(o, k));
// Clave canónica de una fila: las mismas propiedades con los mismos valores dan la misma clave, en cualquier orden.
const canon = (x) => JSON.stringify(x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).sort().map((k) => [k, x[k]]) : x);
const repetidos = (xs, clave = canon) => { const v = new Set(); for (const x of xs) { const k = clave(x); if (v.has(k)) return true; v.add(k); } return false; };
const sinPub = (x) => String(x).replace(/^(?:public|"public")\./, '');
const nombreObjetoPermiso = (tipo, n) => esTexto(n) && n.length < 600 && (tipo === 'TABLE' || tipo === 'SEQUENCE' ? RE_REL_PERMISO.test(n) : RE_FIRMA.test(n));
const filaPermiso = (x, claves) => exactas(x, claves) && PRIVS.includes(x.priv) && esBool(x.da);

/** La sentencia de un objeto: UNA sola, de la forma exacta de su clase, sobre el objeto de public que dice su nombre. */
function definicionValida(o, tablas, secuencias, vistas) {
  const d = o.ddl, n = o.nombre;
  if (sentencias(d).length !== 1) return false;
  const nv = nivelSuperior(d);
  if (!nv.balanceado || !nv.soloAlFinal) return false;
  const partes = (re) => re.exec(n);
  switch (o.clase) {
    case 'tipo': return RE_PUBQ.test(n) && new RegExp(`^CREATE TYPE ${esc(n)} AS ENUM \\((?:E?'(?:[^'\\\\]|''|\\\\.)*'(?:, E?'(?:[^'\\\\]|''|\\\\.)*')*)?\\)$`).test(d);
    case 'secuencia': return RE_PUBQ.test(n) && new RegExp(`^CREATE SEQUENCE ${esc(n)} AS (smallint|integer|bigint) INCREMENT BY -?[0-9]+ MINVALUE -?[0-9]+ MAXVALUE -?[0-9]+ START WITH -?[0-9]+ CACHE [0-9]+ (NO )?CYCLE$`).test(d);
    case 'tabla': {
      if (!RE_PUBQ.test(n)) return false;
      const m = new RegExp(`^CREATE (UNLOGGED )?TABLE ${esc(n)} \\(`).exec(d); if (!m) return false;
      // el paréntesis que abre la lista de columnas cierra antes de " WITH (...)" o del final
      const { sk } = esqueleto(d); const abre = m[0].length - 1, cierre = cierreDe(sk, abre);
      if (cierre < 0 || !/^( WITH \([^()';]*\))?$/.test(d.slice(cierre + 1))) return false;
      if (cierre === abre + 1) return true;
      // y adentro, solo columnas (nombre y tipo): nada de LIKE, restricciones ni EXCLUDE (esos van aparte)
      return partirComas(d, sk, abre + 1, cierre).every(([x]) => {
        const e = x.trim();
        return new RegExp(`^${ID} \\S`).test(e) && !/^(?:(?:LIKE|CONSTRAINT|UNIQUE|CHECK)\b|PRIMARY\s+KEY\b|FOREIGN\s+KEY\b|EXCLUDE\s*(?:USING\b|\())/i.test(e);
      });
    }
    case 'funcion': case 'procedimiento': {
      const m = partes(RE_FIRMA); if (!m || (m[1] && !/^(public|"public")$/.test(m[1]))) return false;
      const cab = `CREATE OR REPLACE ${o.clase === 'funcion' ? 'FUNCTION' : 'PROCEDURE'} public.${m[2]}(`;
      if (!d.startsWith(cab)) return false;
      // La firma del nombre y la de la definición: los mismos tipos de entrada, en el mismo orden.
      const { sk } = esqueleto(d); const abre = cab.length - 1, cierre = cierreDe(sk, abre); if (cierre < 0) return false;
      const pre = (m[1] ? m[1] + '.' : '') + m[2]; const dentro = n.slice(pre.length + 1, -1);
      const tiposNombre = dentro === '' ? [] : partirComas(dentro, esqueleto(dentro).sk, 0, dentro.length).map(([x]) => x.trim());
      const entrada = cierre === abre + 1 ? [] : partirComas(d, sk, abre + 1, cierre).map(([x, k]) => {
        const corte = k.search(/\s(DEFAULT|=)\s/i); let p = (corte >= 0 ? x.slice(0, corte) : x).trim().replace(/\s+/g, ' ');
        const modo = /^(IN|OUT|INOUT|VARIADIC) /i.exec(p); if (modo) p = p.slice(modo[0].length);
        return { salida: !!modo && modo[1].toUpperCase() === 'OUT', tipo: p };
      }).filter((x) => !x.salida);
      return entrada.length === tiposNombre.length && entrada.every((x, k) => x.tipo === tiposNombre[k] || x.tipo.endsWith(' ' + tiposNombre[k]));
    }
    case 'vista': return RE_PUBQ.test(n) && new RegExp(`^CREATE VIEW ${esc(n)}( WITH \\([^()';]*\\))? AS\\s`).test(d);
    case 'secuencia_de': {
      const m = new RegExp(`^ALTER SEQUENCE ${esc(n)} OWNED BY (${PUBQ})\\.${ID}$`).exec(d);
      return !!m && secuencias.has(n) && tablas.has(m[1]) && nv.comas === 0;
    }
    case 'restriccion': case 'clave_foranea': {
      const m = partes(new RegExp(`^(${PUBQ})\\.(${ID})$`)); if (!m || !tablas.has(m[1]) || nv.comas !== 0) return false;
      const forma = o.clase === 'clave_foranea' ? 'FOREIGN KEY' : '(?:PRIMARY KEY|UNIQUE|CHECK|EXCLUDE)';
      return new RegExp(`^ALTER TABLE ${esc(m[1])} ADD CONSTRAINT ${esc(m[2])} ${forma}\\b`).test(d);
    }
    case 'indice': {
      if (!RE_PUBQ.test(n)) return false;
      const solo = n.replace(/^(public|"public")\./, '');
      const m = new RegExp(`^CREATE (UNIQUE )?INDEX ${esc(solo)} ON (ONLY )?(${PUBQ}) USING [a-z_]+ \\(`).exec(d);
      return !!m && tablas.has(m[3]);
    }
    case 'identidad_replica': return tablas.has(n) && nv.comas === 0 && new RegExp(`^ALTER TABLE ${esc(n)} REPLICA IDENTITY (FULL|NOTHING|USING INDEX ${ID})$`).test(d);
    case 'disparador': {
      const m = partes(new RegExp(`^(${PUBQ})\\.(${ID})$`)); if (!m || !(tablas.has(m[1]) || vistas.has(m[1]))) return false;
      const t = new RegExp(`^CREATE (CONSTRAINT )?TRIGGER ${esc(m[2])} (BEFORE|AFTER|INSTEAD OF) (INSERT|UPDATE|DELETE|TRUNCATE)\\b[^;]*? ON ${esc(m[1])} `).exec(d);
      if (!t) return false;
      // INSTEAD OF, solo sobre una vista; sobre una vista, si no es INSTEAD OF, solo por sentencia (como exige PostgreSQL).
      if (t[2] === 'INSTEAD OF') return vistas.has(m[1]);
      return tablas.has(m[1]) || / FOR EACH STATEMENT /.test(d);
    }
    default: return false;
  }
}

/** Lo que tiene que cumplir la foto para cargarla (formato estricto). Devuelve la lista de problemas (vacía = bien). */
export function validarFoto(f) {
  const mal = [];
  if (!f || f.formato !== FORMATO_FOTO) return ['no es una foto de este formato'];
  if (!exactas(f, CLAVES_FOTO)) return ['la foto no tiene exactamente los campos esperados'];
  if (!Number.isInteger(f.version) || f.version < 100000 || !esTexto(f.version_texto)) mal.push('falta la versión de PostgreSQL');
  const sp = esTexto(f.search_path) ? f.search_path.split(',').map((x) => x.trim()) : [];
  if (!sp.length || f.search_path.length > 200 || sp.some((x) => !/^("\$user"|[a-z_][a-z0-9_]*)$/.test(x) || /^pg_(catalog|temp)/.test(x))) mal.push('el search_path no es el esperado');
  if (!esTexto(f.usuario) || !/^[a-z_][a-z0-9_]*$/.test(f.usuario)) mal.push('falta el usuario');
  if (!esTexto(f.dueno_esquema) || !/^[a-z_][a-z0-9_]*$/.test(f.dueno_esquema)) mal.push('falta el dueño del esquema public');
  if (!exactas(f.colacion, ['collate', 'ctype', 'proveedor', 'locale', 'version']) || Object.values(f.colacion).some((v) => !esTexto(v))) mal.push('falta la intercalación de la base');
  if (f.tiene_stock !== true) mal.push('no tiene la tabla stock: no es la base del CRM');
  if (f.tiene_marca_pruebas !== false) mal.push('tiene la marca de "base de pruebas": es la foto de la de pruebas, no de la real');
  if (!Array.isArray(f.extensiones) || f.extensiones.some((e) => !exactas(e, ['nombre', 'esquema', 'version']) || !/^[a-z0-9_-]+$/.test(e.nombre) || !/^[a-z_][a-z0-9_]*$/.test(e.esquema) || !esTexto(e.version))
    || repetidos(f.extensiones, (e) => e.nombre)) mal.push('extensiones con un formato raro o repetidas');
  if (!exactas(f.no_soportado, NO_SOPORTADO) || NO_SOPORTADO.some((k) => !Number.isInteger(f.no_soportado[k]) || f.no_soportado[k] < 0)) mal.push('faltan, sobran o están mal las categorías de "no soportado"');
  else for (const k of NO_SOPORTADO) if (f.no_soportado[k] !== 0) mal.push(`tiene ${f.no_soportado[k]} ${k.replace(/_/g, ' ')} (esta herramienta no lo copia igual)`);
  if (!Array.isArray(f.objetos)) return [...mal, 'faltan los objetos'];
  const formato = f.objetos.every((o) => exactas(o, ['clase', 'nombre', 'ddl', 'dueno', 'estado']) && CLASES_FOTO.includes(o.clase) && esTexto(o.nombre) && esTexto(o.ddl) && o.nombre.length < 600);
  if (!formato) return [...mal, 'un objeto con un formato raro'];
  if (repetidos(f.objetos, (o) => `${o.clase} ${o.nombre}`)) return [...mal, 'hay un objeto repetido'];
  const tablas = new Set(f.objetos.filter((o) => o.clase === 'tabla').map((o) => o.nombre));
  const secuencias = new Set(f.objetos.filter((o) => o.clase === 'secuencia').map((o) => o.nombre));
  const vistas = new Set(f.objetos.filter((o) => o.clase === 'vista').map((o) => o.nombre));
  for (const o of f.objetos) {
    const k = `${o.clase} ${o.nombre}`;
    if (!definicionValida(o, tablas, secuencias, vistas)) { mal.push(`la definición de ${k} no es UNA sentencia del tipo que corresponde sobre ese objeto de public`); break; }
    const conDueno = ['tipo', 'secuencia', 'tabla', 'funcion', 'procedimiento', 'vista'].includes(o.clase);
    if (conDueno ? !esTexto(o.dueno) : o.dueno !== null) { mal.push(`dueño raro en ${k}`); break; }
    if (o.clase === 'disparador' ? !['O', 'D', 'R', 'A'].includes(o.estado) : o.estado !== null) { mal.push(`estado raro en ${k}`); break; }
  }
  if (!Array.isArray(f.excluidos) || f.excluidos.some((x) => !exactas(x, ['clase', 'nombre', 'motivo', 'funcion', 'por']) || !esTexto(x.nombre) || !esTexto(x.motivo) || !esTexto(x.funcion) || !POR_EXCLUSION.includes(x.por))
    || repetidos(f.excluidos || [], (x) => x.nombre)) mal.push('excluidos con un formato raro');
  const P = f.permisos;
  if (!exactas(P, ['objetos', 'filas']) || !Array.isArray(P.objetos) || !Array.isArray(P.filas)
    || P.objetos.some((o) => !exactas(o, ['tipo', 'nombre']) || !TIPOS_PERMISO.includes(o.tipo) || !nombreObjetoPermiso(o.tipo, o.nombre)) || repetidos(P.objetos, (o) => `${o.tipo} ${o.nombre}`)
    || P.filas.some((x) => !filaPermiso(x, ['tipo', 'nombre', 'columna', 'rol', 'priv', 'da']) || !ROLES_FOTO.includes(x.rol) || !TIPOS_PERMISO.includes(x.tipo) || !nombreObjetoPermiso(x.tipo, x.nombre) || !(x.columna === null || esTexto(x.columna)))
    || repetidos(P.filas)) mal.push('permisos con un formato raro');
  const nombreDueno = (x) => (x.tipo === 'SCHEMA' ? x.nombre === 'public' && x.columna === null : x.tipo === 'TYPE' ? esTexto(x.nombre) && RE_PUBQ.test(x.nombre) && x.columna === null : nombreObjetoPermiso(x.tipo, x.nombre));
  if (!Array.isArray(f.permisos_dueno) || f.permisos_dueno.some((x) => !filaPermiso(x, ['tipo', 'nombre', 'columna', 'priv', 'da']) || !TIPOS_PERMISO_DUENO.includes(x.tipo) || !nombreDueno(x) || !(x.columna === null || esTexto(x.columna)))
    || repetidos(f.permisos_dueno)) mal.push('permisos del dueño con un formato raro');
  if (!Array.isArray(f.permisos_esquema) || f.permisos_esquema.some((x) => !filaPermiso(x, ['rol', 'priv', 'da']) || !ROLES_FOTO.includes(x.rol)) || repetidos(f.permisos_esquema)) mal.push('permisos del esquema con un formato raro');
  if (!Array.isArray(f.permisos_tipos) || f.permisos_tipos.some((x) => !filaPermiso(x, ['tipo', 'rol', 'priv', 'da']) || !RE_PUBQ.test(x.tipo) || !ROLES_FOTO.includes(x.rol)) || repetidos(f.permisos_tipos)) mal.push('permisos de tipos con un formato raro');
  if (!Array.isArray(f.permisos_predeterminados) || f.permisos_predeterminados.some((x) => !filaPermiso(x, ['esquema', 'tipo', 'rol', 'priv', 'da']) || !['', 'public'].includes(x.esquema)
    || !Object.hasOwn(OBJ_PREDETERMINADO, x.tipo) || ![...ROLES_FOTO, f.usuario].includes(x.rol)) || repetidos(f.permisos_predeterminados)) mal.push('permisos predeterminados con un formato raro');
  if (!Array.isArray(f.otros_roles) || f.otros_roles.some((x) => !esTexto(x)) || repetidos(f.otros_roles || [])) mal.push('otros roles con un formato raro');
  if (!Array.isArray(f.roles_contemplados) || f.roles_contemplados.some((x) => !esTexto(x)) || JSON.stringify([...f.roles_contemplados].sort()) !== JSON.stringify([...ROLES_CONTEMPLADOS].sort()))
    mal.push('los roles contemplados de la consulta no son los de esta herramienta');
  const miembro = (x) => exactas(x, ['rol', 'hereda', 'set', 'admin']) && esTexto(x.rol) && esBool(x.hereda) && esBool(x.set) && esBool(x.admin);
  const efectivo = (x) => exactas(x, ['rol', 'usa', 'set']) && esTexto(x.rol) && esBool(x.usa) && esBool(x.set);
  if (!Array.isArray(f.roles) || f.roles.some((r) => !exactas(r, ['rol', 'super', 'bypassrls', 'hereda', 'miembro_de', 'efectivos', 'esquema']) || !esTexto(r.rol) || !esBool(r.super) || !esBool(r.bypassrls) || !esBool(r.hereda)
    || !Array.isArray(r.miembro_de) || r.miembro_de.some((x) => !miembro(x)) || repetidos(r.miembro_de, (x) => x.rol)
    || !Array.isArray(r.efectivos) || r.efectivos.some((x) => !efectivo(x)) || repetidos(r.efectivos, (x) => x.rol)
    || !exactas(r.esquema, ['usage', 'create', 'da_usage', 'da_create']) || !Object.values(r.esquema).every(esBool)) || repetidos(f.roles || [], (r) => r.rol)
    || f.roles.length !== 4 || !['anon', 'authenticated', 'service_role', f.usuario].every((x) => f.roles.some((r) => r.rol === x))) mal.push('roles con un formato raro (tienen que estar anon, authenticated, service_role y el usuario)');
  if (!exactas(f.rls, ['tablas', 'politicas']) || !Array.isArray(f.rls.tablas) || !Array.isArray(f.rls.politicas)
    || f.rls.tablas.some((t) => !exactas(t, ['tabla', 'rls', 'forzada']) || !tablas.has(t.tabla) || !esBool(t.rls) || !esBool(t.forzada)) || repetidos(f.rls.tablas, (t) => t.tabla)
    || f.rls.tablas.length !== tablas.size) mal.push('la RLS tiene un formato raro (tiene que haber exactamente una fila por tabla)');
  else {
    if (repetidos(f.rls.politicas, (p) => `${p && p.tabla} ${p && p.nombre}`)) mal.push('hay una política repetida');
    for (const p of f.rls.politicas) {
      const expr = (x) => x === null || (esTexto(x) && (() => { const nv = nivelSuperior(x); return nv.balanceado && nv.puntoycoma === 0; })());
      if (!exactas(p, ['tabla', 'nombre', 'tipo', 'roles', 'orden', 'usando', 'chequeo']) || !tablas.has(p.tabla) || !esTexto(p.nombre)
        || !['PERMISSIVE', 'RESTRICTIVE'].includes(p.tipo) || !['ALL', 'SELECT', 'INSERT', 'UPDATE', 'DELETE'].includes(p.orden)
        || !Array.isArray(p.roles) || !p.roles.length || p.roles.some((r) => !esTexto(r)) || !expr(p.usando) || !expr(p.chequeo)) { mal.push('hay una política con un formato raro'); break; }
    }
  }
  if (!Array.isArray(f.publicacion) || f.publicacion.some((t) => !tablas.has(t)) || repetidos(f.publicacion || [])) mal.push('Realtime con un formato raro');
  if (!exactas(f.publicacion_opciones, ['existe', 'insert', 'update', 'delete', 'truncate', 'raiz']) || Object.values(f.publicacion_opciones).some((v) => !esBool(v))) mal.push('opciones de Realtime con un formato raro');
  if (mal.length) return mal;
  // Los inventarios se corresponden: los permisos son exactamente sobre los objetos de la foto (Codex v3 H6, H9).
  const porClase = (cs) => f.objetos.filter((o) => cs.includes(o.clase)).map((o) => sinPub(o.nombre));
  const identidades = f.objetos.filter((o) => o.clase === 'tabla').flatMap((o) => [...o.ddl.matchAll(new RegExp(`SEQUENCE NAME (${PUBQ}) `, 'g'))].map((x) => sinPub(x[1])));
  const esperados = new Set([...porClase(['tabla', 'vista']).map((x) => `TABLE ${x}`), ...[...porClase(['secuencia']), ...identidades].map((x) => `SEQUENCE ${x}`),
    ...porClase(['funcion']).map((x) => `FUNCTION ${x}`), ...porClase(['procedimiento']).map((x) => `PROCEDURE ${x}`)]);
  const enPermisos = new Set(P.objetos.map((o) => `${o.tipo} ${sinPub(o.nombre)}`));
  if (enPermisos.size !== esperados.size || [...esperados].some((k) => !enPermisos.has(k))) mal.push('los objetos de los permisos no son exactamente los objetos de la foto');
  if (P.filas.some((x) => !enPermisos.has(`${x.tipo} ${sinPub(x.nombre)}`))) mal.push('hay permisos sobre objetos que no están en la foto');
  const tipos = new Set(f.objetos.filter((o) => o.clase === 'tipo').map((o) => o.nombre));
  if (f.permisos_dueno.some((x) => (x.tipo === 'TYPE' ? !tipos.has(x.nombre) : x.tipo !== 'SCHEMA' && !enPermisos.has(`${x.tipo} ${sinPub(x.nombre)}`)))) mal.push('hay permisos del dueño sobre objetos que no están en la foto');
  if (f.permisos_tipos.some((x) => !tipos.has(x.tipo))) mal.push('hay permisos sobre tipos que no están en la foto');
  return mal;
}

/** Los objetos que no son de quien corrió la consulta (en Supabase, postgres): con otro dueño, la seguridad cambiaría. */
export const otrosDuenos = (f) => (f.objetos || []).filter((o) => o.dueno !== null && o.dueno !== f.usuario).map((o) => `${o.clase} ${o.nombre} (de ${o.dueno})`);
/** Roles con permisos en la real que no son los de Supabase ni están contemplados: frenan. */
export const rolesNoContemplados = (f) => (f.otros_roles || []).filter((r) => !ROLES_CONTEMPLADOS.includes(r));

// El cuerpo de una definición de función: lo que va entre el $etiqueta$ de afuera (pg_get_functiondef elige una etiqueta que no
// aparece adentro). Sin cuerpo entre $ (por ejemplo BEGIN ATOMIC), todo el texto.
const RE_CUERPO = /\bAS\s+(\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$)/i;
function partesDe(s) {
  s = String(s); const m = RE_CUERPO.exec(esqueleto(s).sk);
  if (!m) return { cabeza: '', cuerpo: s };
  const a = m.index + m[0].length, b = s.indexOf(m[1], a);
  if (b < 0) return { cabeza: '', cuerpo: s };
  return { cabeza: s.slice(0, m.index) + ' ' + s.slice(b + m[1].length), cuerpo: s.slice(a, b) };
}
export const cuerpoDe = (s) => partesDe(s).cuerpo;
/** El lector de SQL de la consulta (lex_piezas / lex en foto_estructura.sql), igual paso por paso (una prueba compara los dos
 *  sobre muchos textos): corta antes de cada caracter especial y recorre las piezas con el mismo autómata. Devuelve n1 (sin
 *  comentarios; cada texto escrito como '...' con las comillas duplicadas), n2 (solo el código: textos '~', nombres entre comillas
 *  sin comillas y con lo que no es letra, número, _ o $ cambiado por ~), n3 (como n2 pero con los nombres entre comillas tal
 *  cual: para reconocer a quién se llama) y ok (se pudo leer entero). */
const RE_PIEZAS = /(?=[-'"$/*\\\r\n])/;
const RE_ETIQUETA = /^\$(?:[A-Za-z_\u0080-\u{10FFFF}][A-Za-z0-9_\u0080-\u{10FFFF}]*)?$/u;
const RE_FIN_NOMBRE = /[A-Za-z0-9_$\u0080-\u{10FFFF}]$/u;
const RE_PREFIJO_E = /(?:^|[^A-Za-z0-9_$\u0080-\u{10FFFF}])[Ee]$/u;
const NO_NOMBRE = /[^A-Za-z0-9_$\u0080-\u{10FFFF}]/gu;
export function normalizarSql(texto) {
  const ps = String(texto).split(RE_PIEZAS);
  let e = 'c', tag = '', prof = 0, salta = false;
  const o1 = [], o2 = [], o3 = [];
  for (let k = 0; k < ps.length; k++) {
    const t = ps[k], c = t.slice(0, 1), r = t.slice(1), ant = k ? ps[k - 1] : '', sig = k + 1 < ps.length ? ps[k + 1].slice(0, 1) : null, largo = t.length;
    let q;
    if (salta) q = 'resto';
    else if (e === 'c' || e === 'p' || e === 'q') {
      // q: después de cerrar un E'...' ya hubo un salto de línea: una comilla CONTINÚA el mismo texto E (como xqs de PostgreSQL).
      if (c === "'" && e === 'q') q = 'abre_e';
      else if (c === "'" && RE_PREFIJO_E.test(ant)) q = 'abre_e';
      else if (c === "'") q = 'abre_s';
      else if (c === '"') q = 'abre_i';
      else if (c === '$' && sig === '$' && RE_ETIQUETA.test(t) && !RE_FIN_NOMBRE.test(ant)) q = 'abre_d';
      else if (t === '-' && sig === '-') q = 'abre_l';
      else if (t === '/' && sig === '*') q = 'abre_b';
      else q = 'codigo';
    } else if (e === 's' || e === 'e' || e === 'i') {
      if (e === 'e' && c === '\\') q = largo === 1 ? 'esc' : 'contenido';
      else if (c === (e === 'i' ? '"' : "'")) q = largo === 1 && sig === c ? 'doble' : 'cierra';
      else q = 'contenido';
    } else if (e === 'd') q = c === '$' && sig === '$' && t === `$${tag}` ? 'cierra_d' : 'contenido';
    else if (e === 'l' || e === 'm') q = c === '\n' || c === '\r' ? 'fin_l' : 'nada';
    else q = t === '/' && sig === '*' ? 'mas_b' : t === '*' && sig === '/' ? 'menos_b' : 'nada';
    const sinNombre = (x) => x.replace(NO_NOMBRE, '~');
    let a1 = '', a2 = '', a3 = '';
    switch (q) {
      case 'resto': { const cod = e === 'c' || e === 'p' || e === 'q'; a1 = cod || ['s', 'e', 'i', 'd'].includes(e) ? r : ''; a2 = cod ? r : e === 'i' ? sinNombre(r) : ''; a3 = cod || e === 'i' ? r : ''; break; }
      case 'codigo': a1 = a2 = a3 = t; break;
      case 'abre_s': case 'abre_e': a1 = `'${r}`; a2 = a3 = "'~"; break;
      case 'abre_i': a1 = `"${r}`; a2 = sinNombre(r); a3 = `"${r}`; break;
      case 'abre_d': a1 = "'"; a2 = a3 = "'~"; break;
      case 'abre_b': a1 = a2 = a3 = ' '; break;
      case 'esc': a1 = `\\${sig === "'" ? "''" : (sig ?? '')}`; break;
      case 'contenido': a1 = c === "'" ? `''${r}` : t; if (e === 'i') { a2 = sinNombre(t); a3 = t; } break;
      case 'doble': a1 = e === 'i' ? '""' : "''"; if (e === 'i') { a2 = '~'; a3 = '""'; } break;
      case 'cierra': a1 = (e === 'i' ? '"' : "'") + r; a2 = e === 'i' ? r : `'${r}`; a3 = (e === 'i' ? '"' : "'") + r; break;
      case 'cierra_d': a1 = a2 = a3 = "'"; break;
      case 'fin_l': a1 = a2 = a3 = t; break;
      case 'menos_b': a1 = a2 = a3 = prof === 1 ? ' ' : ''; break;
      default: break;
    }
    o1.push(a1); o2.push(a2); o3.push(a3);
    // El estado nuevo (igual que en la consulta).
    // p: recién cerrado un E'...' (sin salto de línea todavía); q: ya hubo uno; m: comentario -- dentro de esa zona. Espacios,
    // saltos y comentarios -- la mantienen; un /* */ o cualquier otro código la termina.
    const horiz = /^[ \t\f\v]*$/.test(r);
    if (['abre_s', 'abre_e', 'abre_i', 'abre_d', 'abre_b'].includes(q)) e = q.slice(5, 6);
    else if (q === 'abre_l') e = e === 'p' || e === 'q' ? 'm' : 'l';
    else if (q === 'cierra') e = e === 'e' && horiz ? 'p' : 'c';
    else if (q === 'fin_l') e = e === 'm' && horiz ? 'q' : 'c';
    else if (q === 'codigo') e = (e === 'p' || e === 'q') && (c === '\n' || c === '\r') && horiz ? 'q' : 'c';
    else if (q === 'cierra_d' || (q === 'menos_b' && prof === 1)) e = 'c';
    if (q === 'abre_d') tag = r; else if (q === 'cierra_d') tag = '';
    if (q === 'abre_b') prof = 1; else if (q === 'mas_b') prof++; else if (q === 'menos_b') prof--;
    salta = ['abre_d', 'abre_l', 'abre_b', 'esc', 'doble', 'cierra_d', 'mas_b', 'menos_b'].includes(q);
  }
  return { n1: o1.join(''), n2: o2.join(''), n3: o3.join(''), ok: ['c', 'l', 'p', 'q', 'm'].includes(e) && !salta };
}
/** Sin comentarios (con el lector de SQL), el cuerpo de una definición: los textos quedan tal cual, como '...'. */
export const sinComentariosSql = (s) => normalizarSql(cuerpoDe(s)).n1;
// Una llamada DE VERDAD en el código (sin comentarios ni textos): con esto, y si además la consulta la vio, la función queda inerte.
// Cada forma tiene que estar también entre las menciones de la consulta (que es más amplia): ver la prueba "superconjunto".
const HTTP_FN = 'http(?:_(?:get|post|put|patch|delete|head|request|set_curlopt|reset_curlopt|list_curlopt))?';
export const FORMAS_LLAMADA = [
  '(?<![A-Za-z0-9_$])"?net"?\\s*\\.\\s*"?[a-z_]+"?\\s*\\(',
  `(?<![A-Za-z0-9_$])"?${HTTP_FN}"?\\s*\\(`,
  `"?extensions"?\\s*\\.\\s*"?${HTTP_FN}"?\\s*\\(`,
  '(?<![A-Za-z0-9_$])dblink[a-z_]*"?\\s*\\(',
  '(?<![A-Za-z0-9_$])"?cron"?\\s*\\.\\s*"?[a-z_]+"?\\s*\\(',
  '"?supabase_functions"?\\s*\\.\\s*"?[a-z_]+"?\\s*\\(',
  '(?<![A-Za-z0-9_$])pg_background[a-z_]*"?\\s*\\(',
];
const RE_LLAMADA_CODIGO = new RegExp(FORMAS_LLAMADA.join('|'), 'i');
const RE_NOMBRE_DE_LLAMADA = new RegExp(`^(?:${HTTP_FN}|dblink[a-z_]*|pg_background[a-z_]*)$`, 'i');
const funcionesDe = (f) => (f.objetos || []).filter((x) => x.clase === 'funcion' || x.clase === 'procedimiento');
/** El nombre (sin esquema ni argumentos) de una firma como la da regprocedure: avisar(text) → avisar; "Raro"(int) → Raro. */
export function nombreBase(firma) {
  const m = /^(?:(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)\.)?("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)\(/.exec(String(firma));
  return m ? (m[1].startsWith('"') ? m[1].slice(1, -1).replace(/""/g, '"') : m[1].toLowerCase()) : null;
}
const llamaPorNombre = (codigo, n) => new RegExp(`(?<![A-Za-z0-9_$])"?${esc(n)}"?\\s*\\(`, 'i').test(codigo);
// Mayúsculas y minúsculas sin la bandera i (para que un nombre entre comillas se compare exacto).
const sinCaso = (x) => esc(x).replace(/[A-Za-z]/g, (l) => `[${l.toLowerCase()}${l.toUpperCase()}]`);
/** ¿El código (n3 del lector: sin comentarios ni textos, nombres entre comillas tal cual) LLAMA a la función de esta firma?
 *  Sin otro esquema delante (solo public), sin una palabra de tabla delante (INTO, UPDATE, FROM…), y un nombre entre comillas
 *  se compara exacto (Codex v6 H6). */
export function llamaAFirma(codigo, firma) {
  const m = /^(?:(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)\.)?("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)\(/.exec(String(firma));
  if (!m) return true; // una firma que no se entiende: se toma como que sí (frena en vez de confirmar a ciegas)
  const nombre = m[1].startsWith('"') ? esc(m[1]) : `(?:${sinCaso(m[1])}|"${esc(m[1].toLowerCase())}")`;
  const tabla = ['INTO', 'UPDATE', 'FROM', 'JOIN', 'TABLE', 'ONLY', 'REFERENCES', 'TRUNCATE'].map(sinCaso).join('|');
  return new RegExp(`(?<![A-Za-z0-9_$."])(?<!(?<![A-Za-z0-9_$])(?:${tabla})\\s+)(?:(?:${sinCaso('public')}|"public")\\s*\\.\\s*)?${nombre}\\s*\\(`).test(String(codigo));
}

// Revisión de lo que se va a cargar: nunca se imprime el valor encontrado, solo el objeto y qué tipo de cosa parece.
export function revisarFoto(f, patrones = patronesFoto()) {
  const textos = [
    ...(f.objetos || []).map((o) => [`${o.clase} ${o.nombre}`, `${o.nombre} ${o.ddl}`, o.clase === 'funcion' || o.clase === 'procedimiento' ? o.ddl : null]),
    ...((f.rls && f.rls.politicas) || []).map((p) => [`política ${p.tabla} · ${p.nombre}`, `${p.nombre} ${(p.roles || []).join(' ')} ${p.usando ?? ''} ${p.chequeo ?? ''}`]),
  ];
  // Y cualquier otro texto de la foto (nombres, motivos, roles…), de a uno, como hace la consulta: ninguno tendría que parecer una credencial.
  const hojas = []; const juntar = (v) => { if (typeof v === 'string') hojas.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(juntar); };
  juntar({ ...f, objetos: (f.objetos || []).map((o) => ({ ...o, ddl: '' })), rls: { ...(f.rls || {}), politicas: ((f.rls && f.rls.politicas) || []).map((p) => ({ ...p, usando: null, chequeo: null })) } });
  for (const h of hojas) textos.push(['otra parte de la foto', h]);
  const out = { credenciales: [], personales: [], llamadas: [], direcciones: [] };
  const visto = new Set(); const sumar = (lista, x) => { const k = `${lista} ${x.objeto} ${x.tipo || ''}`; if (!visto.has(k)) { visto.add(k); out[lista].push(x); } };
  for (const [objeto, t, ddlFuncion] of textos) {
    // Como la consulta: el texto tal cual y, en una función, su cuerpo leído con el lector de SQL (n1). Un cuerpo que no se puede
    // leer entero (comillas o comentarios sin cerrar) no se puede revisar: no se carga.
    const s = String(t || ''), l = ddlFuncion == null ? null : normalizarSql(cuerpoDe(ddlFuncion)), sc = l ? l.n1 : '';
    if (l && !l.ok) sumar('credenciales', { objeto, tipo: 'definición que no se pudo leer entera (comillas o comentarios sin cerrar)' });
    for (const p of patrones) {
      if (!(p.re.test(s) || (p.categoria !== 'llamada' && p.re.test(sc)))) continue;
      if (p.categoria === 'credencial') sumar('credenciales', { objeto, tipo: p.tipo });
      else if (p.categoria === 'personal') sumar('personales', { objeto, tipo: p.tipo });
      else if (p.categoria === 'llamada') sumar('llamadas', { objeto });
    }
    const hosts = [...new Set([...s.matchAll(/https?:\/\/([A-Za-z0-9.-]+)/gi)].map((m) => m[1].toLowerCase()))];
    if (hosts.length) out.direcciones.push({ objeto, hosts });
  }
  return out;
}

/** Las funciones de la foto según sus llamadas a internet, mirando solo su CUERPO: inertes (la consulta vio la mención y hay una
 *  llamada de verdad en el código, fuera de textos y comentarios: en la de pruebas quedan inertes) y dudosas (frena para revisarlas):
 *  solo una de las dos cosas, la llamada está solo dentro de un texto (un SQL dinámico), el cuerpo no se puede leer entero, o hay
 *  una función propia con el nombre de una llamada (http_get, dblink…) y el cuerpo la nombra. */
export function clasificarLlamadas(f, patrones = patronesFoto()) {
  const ll = patrones.filter((p) => p.categoria === 'llamada');
  const funcs = funcionesDe(f);
  const chocan = [...new Set(funcs.map((o) => nombreBase(o.nombre)).filter((n) => n && RE_NOMBRE_DE_LLAMADA.test(n)))];
  const inertes = [], dudosas = [];
  for (const o of funcs) {
    const crudo = cuerpoDe(o.ddl), l = normalizarSql(crudo);
    // Como la consulta: la mención en el cuerpo tal cual, sin comentarios (n1) o solo el código (n2). La llamada de verdad, en el
    // código (n2); si solo está dentro de un texto (n1), es dudosa.
    const menciona = ll.some((p) => p.re.test(crudo) || p.re.test(l.n1) || p.re.test(l.n2));
    const enCodigo = RE_LLAMADA_CODIGO.test(l.n2), enTexto = RE_LLAMADA_CODIGO.test(l.n1);
    const ambiguo = chocan.some((n) => llamaPorNombre(l.n1, n));
    if (!l.ok) dudosas.push(o);
    else if (menciona && enCodigo && !ambiguo) inertes.push(o);
    else if (menciona || enCodigo || enTexto) dudosas.push(o);
  }
  return { inertes, dudosas };
}
/** Disparadores que la consulta excluyó y que no se pueden confirmar. Se confirman: los de una función de la plataforma que el
 *  disparador ejecuta (externa), los de una función inerte, y los de una función que LLAMA (en el código, fuera de textos y
 *  comentarios, sin otro esquema delante, no como tabla) a otra confirmada, siempre que todas las funciones de ese nombre (las
 *  sobrecargas) estén confirmadas y no haya una tabla o vista propia con ese nombre. Los que se excluyen por la condición WHEN
 *  nunca se confirman solos (una dependencia no prueba una llamada: Codex v6 H7). El resto frena. */
export function exclusionesSinConfirmar(f, inertes) {
  const funcs = funcionesDe(f);
  const relaciones = new Set((f.objetos || []).filter((o) => o.clase === 'tabla' || o.clase === 'vista').map((o) => String(o.nombre).replace(/^(?:public|"public")\./, '').replace(/^"(.*)"$/, '$1').toLowerCase()));
  const confirmadas = new Set(inertes.map((o) => o.nombre));
  const porNombre = new Map(); for (const o of funcs) { const n = nombreBase(o.nombre); if (n) porNombre.set(n, [...(porNombre.get(n) || []), o]); }
  const codigo = new Map(funcs.map((o) => [o.nombre, normalizarSql(cuerpoDe(o.ddl)).n3]));
  for (let cambio = true; cambio;) {
    cambio = false;
    for (const [n, grupo] of porNombre) {
      if (relaciones.has(n.toLowerCase()) || !grupo.every((g) => confirmadas.has(g.nombre))) continue;
      for (const o of funcs) if (!confirmadas.has(o.nombre) && llamaAFirma(codigo.get(o.nombre), grupo[0].nombre)) { confirmadas.add(o.nombre); cambio = true; }
    }
  }
  return (f.excluidos || []).filter((x) => !(x.por === 'externa' || ((x.por === 'llama' || x.por === 'cadena') && confirmadas.has(x.funcion))));
}
/** Disparadores que SÍ se copian pero ejecutan una función que quedaría inerte o que es dudosa (no tendría que pasar nunca: la
 *  consulta excluye los de cualquier función que mencione una llamada). */
export function disparadoresConLlamadas(f, funciones) {
  return (f.objetos || []).filter((o) => o.clase === 'disparador' && funciones.some((x) => llamaAFirma(normalizarSql(o.ddl).n3, x.nombre))).map((o) => o.nombre);
}
/** Roles de la API (y de la plataforma) que en la real pertenecen, de cualquier forma (aunque no hereden ni puedan asumirlo
 *  directamente: Codex v6 H5), a un rol cuyos permisos no se copian: en la de pruebas podrían tener otros permisos efectivos. */
export const rolesConPermisosNoCopiados = (f) => {
  const otros = new Set(f.otros_roles || []);
  return (f.roles || []).filter((r) => r.rol !== f.usuario).flatMap((r) => r.efectivos.filter((e) => otros.has(e.rol)).map((e) => `${r.rol} → ${e.rol}`));
};
// Lo que se mira de cada función que queda inerte, antes y después de dejarla inerte.
export const SQL_ESTADO_INERTES = `SELECT p.oid::pg_catalog.int8 AS oid, p.prokind::pg_catalog.text AS k, p.proretset AS retset,
    pg_catalog.pg_get_function_identity_arguments(p.oid) AS ident, pg_catalog.pg_get_function_arguments(p.oid) AS args, pg_catalog.pg_get_function_result(p.oid) AS res,
    p.prosrc, p.prosecdef, p.proconfig IS NULL AS sin_config, p.pronargdefaults::pg_catalog.int4 AS nd, l.lanname::pg_catalog.text AS lang,
    p.proisstrict AS estricta, p.provolatile::pg_catalog.text AS volatil, p.proparallel::pg_catalog.text AS paralelo, p.proleakproof AS sin_fugas
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid OPERATOR(pg_catalog.=) p.prolang WHERE p.oid OPERATOR(pg_catalog.=) ANY ($1::pg_catalog.oid[])`;
/** ¿Las funciones quedaron inertes exactamente como se previó? antes: Map oid → fila de antes (con nom); ahora: filas de después;
 *  esperado: Map oid → cuerpo. Misma clase, argumentos y resultado; el cuerpo previsto; sin SECURITY DEFINER ni configuración. */
export function revisarInertes(antes, ahora, esperado) {
  const mal = [];
  if (ahora.length !== antes.size || ahora.some((h) => !antes.has(String(h.oid)))) mal.push('no son exactamente las funciones que tenían que quedar inertes');
  for (const h of ahora) {
    const a = antes.get(String(h.oid)); if (!a) continue;
    const cambio = ['k', 'retset', 'ident', 'args', 'res'].filter((k) => h[k] !== a[k]);
    if (cambio.length) mal.push(`${a.nom}: cambió ${cambio.join(', ')}`);
    if (h.prosrc !== esperado.get(String(h.oid))) mal.push(`${a.nom}: el cuerpo no es el previsto`);
    // Sin STRICT (devolvería NULL sin ejecutar el cuerpo), VOLATILE, PARALLEL UNSAFE y sin LEAKPROOF: lo que da CREATE OR REPLACE.
    if (h.prosecdef !== false || h.sin_config !== true || h.nd !== 0 || h.lang !== 'plpgsql' || h.estricta !== false || h.volatil !== 'v' || h.paralelo !== 'u' || h.sin_fugas !== false)
      mal.push(`${a.nom}: quedó con atributos no previstos`);
  }
  return mal;
}
/** La comparación final: todo igual a la foto, salvo EXACTAMENTE las inertes (que conservan su dueño y tienen el cuerpo inerte). */
export function revisarFinalInertes(foto, despues, inertes) {
  const mal = [], d = compararFotos(foto, despues), ver = (xs) => xs.slice(0, 5).map((x) => sanear(x)).join(', ');
  const previstas = inertes.map((o) => `${o.clase} ${o.nombre}`);
  if (d.faltan.length) mal.push(`faltan: ${ver(d.faltan)}`);
  if (d.sobran.length) mal.push(`sobran: ${ver(d.sobran)}`);
  const extra = d.distintos.filter((x) => !previstas.includes(x)), sinCambio = previstas.filter((x) => !d.distintos.includes(x));
  if (extra.length) mal.push(`cambiaron objetos que no tenían que cambiar: ${ver(extra)}`);
  if (sinCambio.length) mal.push(`no quedaron inertes: ${ver(sinCambio)}`);
  for (const o of inertes) {
    const x = (despues.objetos || []).find((y) => y.clase === o.clase && y.nombre === o.nombre);
    if (!x) continue;
    if (x.dueno !== o.dueno) mal.push(`${sanear(o.nombre)} cambió de dueño al quedar inerte`);
    if (!String(x.ddl).includes('MM-INERTE')) mal.push(`${sanear(o.nombre)} no tiene el cuerpo inerte`);
  }
  return mal;
}
export const funcionesQueLlaman = (f, patrones = patronesFoto()) => clasificarLlamadas(f, patrones).inertes;
/** ¿Algún argumento de la función tiene valor por defecto? (se evalúa ANTES del cuerpo: una inerte no puede tenerlos). */
export function conValoresPorDefecto(o) {
  const { sk } = esqueleto(o.ddl); const a = sk.indexOf('('); const c = a < 0 ? -1 : cierreDe(sk, a);
  if (c < 0) return true;
  return c > a + 1 && partirComas(o.ddl, sk, a + 1, c).some(([, k]) => /\s(DEFAULT|=)\s/i.test(k));
}

/** Un texto para mostrar (mensaje del servidor o algo que viene de la foto), sin lo que parezca una credencial o un dato personal, corto. */
export function sanear(msg, patrones = patronesFoto(), largo = 200) {
  let s = String(msg ?? '');
  for (const p of patrones.filter((x) => x.categoria !== 'llamada')) s = s.replace(new RegExp(p.re.source, p.re.flags + 'g'), '***');
  // También sin comillas (un encabezado o un "clave=valor" en un mensaje del servidor).
  s = s.replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{4,}/gi, '$1 ***')
    .replace(/\b(password|passwd|pwd|secret|secreto|token|api_?key|apikey|key)(\s*[=:]\s*)[^\s,;'"]{4,}/gi, '$1$2***');
  s = s.replace(/'[^']{40,}'/g, "'…'").replace(/[A-Za-z0-9+/_.=-]{40,}/g, '…');
  return s.length > largo ? s.slice(0, largo) + '…' : s;
}

/** Los nombres que se pueden mostrar en un error del servidor: los de la foto (ya revisados), sus columnas y los roles de Supabase. */
export function nombresSeguros(f) {
  const s = new Set(['public', 'anon', 'authenticated', 'service_role', f.usuario]);
  const id = (x) => x.replace(/^"(.*)"$/s, '$1').replace(/""/g, '"');
  for (const o of f.objetos || []) {
    const base = o.nombre.replace(/\(.*$/s, ''); const partes = base.split('.').map(id);
    partes.forEach((x) => s.add(x)); s.add(partes.join('.'));
    if (o.clase === 'tabla') {
      const { sk } = esqueleto(o.ddl); const a = o.ddl.indexOf('('); const c = a < 0 ? -1 : cierreDe(sk, a);
      if (c > a + 1) for (const [x] of partirComas(o.ddl, sk, a + 1, c)) { const m = new RegExp(`^\\s*(${ID})`).exec(x); if (m) s.add(id(m[1])); }
    }
  }
  return s;
}
/** Un error del servidor para mostrar: código, y el mensaje sin los valores entre comillas que no sean nombres de la foto. */
export function errorCorto(err, seguros = null) {
  let m = String((err && err.message) || err || '');
  if (seguros) m = m.replace(/"([^"]*)"|'([^']*)'/g, (x, a, b) => (seguros.has(a ?? b) ? x : a !== undefined ? '"…"' : "'…'"));
  return `${(err && err.code) || 'error'}: ${sanear(m, undefined, 160)}`;
}

/** Dos fotos: objetos (definición, dueño, estado) que faltan, sobran o quedaron distintos; solo los nombres. */
export function compararFotos(antes, despues) {
  const m = (f) => new Map((f.objetos || []).map((o) => [`${o.clase} ${o.nombre}`, JSON.stringify([o.ddl, o.dueno, o.estado])]));
  const a = m(antes), d = m(despues);
  return {
    faltan: [...a.keys()].filter((k) => !d.has(k)),
    sobran: [...d.keys()].filter((k) => !a.has(k)),
    distintos: [...a.keys()].filter((k) => d.has(k) && d.get(k) !== a.get(k)),
  };
}

const sqlPolitica = (p) => `CREATE POLICY ${pg.escapeIdentifier(p.nombre)} ON ${p.tabla} AS ${p.tipo} FOR ${p.orden} TO `
  + p.roles.map((r) => (r === 'public' ? 'PUBLIC' : pg.escapeIdentifier(r))).join(', ')
  + (p.usando != null ? ` USING (${p.usando})` : '') + (p.chequeo != null ? ` WITH CHECK (${p.chequeo})` : '');
const ESTADO_DISPARADOR = { D: 'DISABLE TRIGGER', R: 'ENABLE REPLICA TRIGGER', A: 'ENABLE ALWAYS TRIGGER' };

/** Una conexión que manda cada sentencia por el protocolo extendido: el servidor rechaza dos sentencias juntas. */
export function deAUna(c) {
  return { query: (text, values) => c.query(typeof text === 'string' ? { text, values, queryMode: 'extended' } : text), connect: () => c.connect(), end: () => c.end() };
}
/** Carga los objetos de la foto en la base de pruebas (dentro de la transacción de quien llama). Todo tiene que entrar. */
export async function cargarFoto(c, f) {
  const seguros = nombresSeguros(f);
  const intentar = async (sql) => {
    await c.query('SAVEPOINT s');
    try { await c.query(sql); await c.query('RELEASE SAVEPOINT s'); return null; }
    catch (err) { await c.query('ROLLBACK TO SAVEPOINT s'); await c.query('RELEASE SAVEPOINT s'); return errorCorto(err, seguros); }
  };
  const de = (clases) => f.objetos.filter((o) => clases.includes(o.clase));
  // 1) Tipos, secuencias, tablas, funciones, restricciones (salvo relaciones), índices y vistas: dependen entre sí en cualquier
  //    orden (una vista que necesita la clave primaria para su GROUP BY, una función que devuelve una tabla, un índice sobre una
  //    función). Se reintenta hasta que no avance.
  let pendientes = de(['tipo', 'secuencia', 'tabla', 'funcion', 'procedimiento', 'restriccion', 'indice', 'vista']);
  while (pendientes.length) {
    const fallan = [];
    for (const o of pendientes) { const e = await intentar(o.ddl); if (e) fallan.push({ o, e }); }
    if (fallan.length === pendientes.length) throw new Error(`no se pudo crear ${fallan[0].o.clase} ${sanear(fallan[0].o.nombre)} (${fallan[0].e})${fallan.length > 1 ? ` y ${fallan.length - 1} más` : ''}`);
    pendientes = fallan.map((x) => x.o);
  }
  // 2) Dueños de secuencias e identidad de réplica; 3) relaciones (claves foráneas); 4) disparadores, con su estado.
  for (const clases of [['secuencia_de', 'identidad_replica'], ['clave_foranea'], ['disparador']]) {
    for (const o of de(clases)) {
      const e = await intentar(o.ddl); if (e) throw new Error(`no se pudo crear ${o.clase} ${sanear(o.nombre)} (${e})`);
      if (o.clase === 'disparador' && ESTADO_DISPARADOR[o.estado]) {
        const [, tabla, nombre] = new RegExp(`^(${PUBQ})\\.(${ID})$`).exec(o.nombre);
        const e2 = await intentar(`ALTER TABLE ${tabla} ${ESTADO_DISPARADOR[o.estado]} ${nombre}`); if (e2) throw new Error(`estado del disparador ${sanear(o.nombre)} (${e2})`);
      }
    }
  }
  // 5) Seguridad por filas y políticas.
  for (const t of f.rls.tablas) {
    if (t.rls) { const e = await intentar(`ALTER TABLE ${t.tabla} ENABLE ROW LEVEL SECURITY`); if (e) throw new Error(`RLS de ${t.tabla} (${e})`); }
    if (t.forzada) { const e = await intentar(`ALTER TABLE ${t.tabla} FORCE ROW LEVEL SECURITY`); if (e) throw new Error(`RLS forzada de ${t.tabla} (${e})`); }
  }
  for (const p of f.rls.politicas) { const e = await intentar(sqlPolitica(p)); if (e) throw new Error(`política ${p.tabla} · ${sanear(p.nombre)} (${e})`); }
  // 6) Realtime: las mismas tablas que la real (sin filtros; los filtros y las publicaciones por esquema frenan antes).
  for (const t of f.publicacion) { const e = await intentar(`ALTER PUBLICATION supabase_realtime ADD TABLE ${t}`); if (e) throw new Error(`Realtime de ${t} (${e})`); }
  // 7) Permisos de los tipos: iguales a los de la real para PUBLIC, anon, authenticated y service_role.
  const roles = (await c.query(`SELECT rolname FROM pg_catalog.pg_roles WHERE rolname = ANY($1::pg_catalog.text[])`, [ROLES_PERMISOS])).rows.map((x) => pg.escapeIdentifier(x.rolname));
  for (const o of de(['tipo'])) await c.query(`REVOKE ALL ON TYPE ${o.nombre} FROM PUBLIC${roles.length ? ', ' + roles.join(', ') : ''}`);
  for (const x of f.permisos_tipos) await c.query(`GRANT ${x.priv} ON TYPE ${x.tipo} TO ${x.rol === 'PUBLIC' ? 'PUBLIC' : pg.escapeIdentifier(x.rol)}${x.da ? ' WITH GRANT OPTION' : ''}`);
}

const juntarPor = (filas, clave) => { const m = new Map(); for (const x of filas) { const k = clave(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
const mismaLista = (a, b) => JSON.stringify((a || []).map(canon).sort()) === JSON.stringify((b || []).map(canon).sort());

/** Permisos del dueño sobre cada objeto y tipo (por ejemplo uno que se sacó a sí mismo TRUNCATE): iguales a los de la real.
 *  Los del dueño del esquema public no se tocan: se comparan (si difieren, frena). */
async function igualarDueno(c, foto, actual) {
  const u = pg.escapeIdentifier(foto.usuario); let cambios = 0;
  const real = juntarPor(foto.permisos_dueno.filter((x) => x.columna === null), (x) => `${x.tipo} ${x.nombre}`);
  const hoy = juntarPor(actual.filter((x) => x.columna === null), (x) => `${x.tipo} ${x.nombre}`);
  for (const o of [...foto.permisos.objetos, ...foto.objetos.filter((x) => x.clase === 'tipo').map((x) => ({ tipo: 'TYPE', nombre: x.nombre }))]) {
    const k = `${o.tipo} ${o.nombre}`;
    if (mismaLista(real.get(k), hoy.get(k))) continue;
    await c.query(`REVOKE ALL ON ${o.tipo} ${o.nombre} FROM ${u}`);
    for (const x of real.get(k) || []) await c.query(`GRANT ${x.priv} ON ${o.tipo} ${o.nombre} TO ${u}${x.da ? ' WITH GRANT OPTION' : ''}`);
    cambios++;
  }
  return cambios;
}

/** Permisos predeterminados de quien carga (los que recibirán los objetos de los scripts): iguales a los de la real. */
async function igualarPredeterminados(c, foto, actual) {
  const u = pg.escapeIdentifier(foto.usuario); let cambios = 0;
  const roles = (await c.query(`SELECT rolname FROM pg_catalog.pg_roles WHERE rolname = ANY($1::pg_catalog.text[])`, [ROLES_PERMISOS])).rows.map((x) => pg.escapeIdentifier(x.rolname));
  const real = juntarPor(foto.permisos_predeterminados, (x) => `${x.esquema}|${x.tipo}`);
  const hoy = juntarPor(actual, (x) => `${x.esquema}|${x.tipo}`);
  for (const k of new Set([...real.keys(), ...hoy.keys()])) {
    if (mismaLista(real.get(k), hoy.get(k))) continue;
    const [esquema, tipo] = k.split('|');
    const donde = `ALTER DEFAULT PRIVILEGES FOR ROLE ${u}${esquema ? ' IN SCHEMA public' : ''}`;
    await c.query(`${donde} REVOKE ALL ON ${OBJ_PREDETERMINADO[tipo]} FROM PUBLIC, ${[...roles, u].join(', ')}`);
    for (const x of real.get(k) || []) await c.query(`${donde} GRANT ${x.priv} ON ${OBJ_PREDETERMINADO[tipo]} TO ${x.rol === 'PUBLIC' ? 'PUBLIC' : pg.escapeIdentifier(x.rol)}${x.da ? ' WITH GRANT OPTION' : ''}`);
    cambios++;
  }
  return cambios;
}

/** Extensiones de la base de pruebas fuera de la lista revisada (las prohibidas, aparte) y servidores externos. */
async function extensionesEn(c) {
  const { rows } = await c.query(`SELECT extname::pg_catalog.text AS n FROM pg_catalog.pg_extension ORDER BY 1`);
  const { rows: [srv] } = await c.query(`SELECT pg_catalog.count(*)::pg_catalog.int4 AS n FROM pg_catalog.pg_foreign_server`);
  const nombres = rows.map((r) => r.n);
  return {
    prohibidas: [...nombres.filter((x) => EXT_PROHIBIDAS.includes(x)), ...(srv.n ? [`${srv.n} servidor(es) externo(s) (foreign server)`] : [])],
    noRevisadas: nombres.filter((x) => x !== 'plpgsql' && !EXT_PROHIBIDAS.includes(x) && !EXT_PERMITIDAS.includes(x)),
  };
}

/** ¿Es el CSV de la consulta? Encabezado exacto y la primera columna de la primera fila es la marca (aunque el resto esté cortado). */
export function esArchivoDeFoto(texto) {
  // Cada campo del encabezado y la marca pueden venir entre comillas (como los acepta el lector CSV); el texto, exacto.
  const m = /^("?)marca\1,("?)parte\2,("?)de\3,("?)md5_total\4,("?)contenido\5\r?\n(?:"([^"\r\n]*)"|([^",\r\n]*)),/.exec(String(texto).replace(/^\uFEFF/, ''));
  return !!m && [FORMATO_FOTO, MARCA_RECHAZADA].includes(m[6] ?? m[7]);
}
/** La foto en Descargas: un .csv de los últimos 7 días cuyo encabezado y primera fila son los de la consulta. */
function buscarFoto() {
  const esFoto = (f) => { try { return esArchivoDeFoto(fs.readFileSync(f, 'utf8')); } catch { return false; } };
  if (process.env.ARMAR_FOTO) return fs.existsSync(process.env.ARMAR_FOTO) ? process.env.ARMAR_FOTO : null;
  const casa = os.homedir(); const hace = Date.now() - 7 * 24 * 3600 * 1000;
  const candidatos = [];
  for (const dir of [path.join(casa, 'Downloads'), path.join(casa, 'Descargas')]) {
    let nombres = []; try { nombres = fs.readdirSync(dir); } catch { continue; }
    for (const n of nombres.filter((x) => /\.csv$/i.test(x))) {
      const f = path.join(dir, n); const st = fs.statSync(f);
      if (st.mtimeMs >= hace && st.size < 64 * 1024 * 1024) candidatos.push({ f, t: st.mtimeMs });
    }
  }
  for (const { f } of candidatos.sort((a, b) => b.t - a.t)) { if (esFoto(f)) return f; }
  return null;
}

// ── Paso 1: estructura ──────────────────────────────────────────────────────────────────────────────────────────────────
function buscarPgDump() {
  if (process.env.PG_DUMP && fs.existsSync(process.env.PG_DUMP)) return process.env.PG_DUMP;
  const base = 'C:\\Program Files\\PostgreSQL';
  try {
    const vs = fs.readdirSync(base).map(Number).filter((v) => v >= 17).sort((a, b) => b - a);
    for (const v of vs) { const f = path.join(base, String(v), 'bin', 'pg_dump.exe'); if (fs.existsSync(f)) return f; }
  } catch { /* no está instalado */ }
  return null;
}

async function estructura() {
  titulo('Paso 1 · Copiar SOLO la estructura de la base real a la de pruebas (ninguna fila)');
  let archivoEstructura = process.env.ARMAR_ESTRUCTURA_DE || null; // pruebas automáticas: una estructura ya hecha
  const pgDump = archivoEstructura ? null : buscarPgDump();
  if (!archivoEstructura && !pgDump) frenar('falta pg_dump. Instalá las herramientas de PostgreSQL 17 o más nuevo (guía §3, paso 3).');

  const real = await pedirDireccion('REAL', '; solo se LEE');
  const pr = proyectoDe(real);
  if (pr.error) frenar(`base real: ${pr.error}`);
  if (!pr.local && pr.ref !== REF_REAL) frenar('esa no es la base real (el proyecto real es otro). Acá va la REAL, que solo se lee.');
  const prueba = await pedirPruebas();
  if (prueba.ref === pr.ref) frenar('pegaste la misma dirección dos veces.');

  // La de pruebas: vacía (sin tablas en public) y sin marca de una corrida anterior.
  const cp = conexion(prueba.uri); await cp.connect();
  const cr = conexion(real, { soloLectura: true }); await cr.connect();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-pruebas-'));
  try {
    const { rows: [vacia] } = await cp.query(`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'`);
    if (vacia.n > 0) frenar(`la base de PRUEBAS ya tiene ${vacia.n} tabla(s). Este paso es solo para un proyecto recién creado.`);
    const { rows: [ro] } = await cr.query(`SELECT current_setting('default_transaction_read_only') AS v, to_regclass('public.stock') IS NOT NULL AS tiene`);
    if (ro.v !== 'on') frenar('la conexión a la base real no quedó en solo lectura.');
    if (!ro.tiene) frenar('la base real no tiene la tabla stock: ¿es la dirección correcta?');
    const { rows: [vr] } = await cr.query('SHOW server_version');
    const { rows: [vp] } = await cp.query('SHOW server_version');
    console.log(`PostgreSQL de la base real: ${vr.server_version} · de la de pruebas: ${vp.server_version}`);
    if (parseInt(vp.server_version, 10) < parseInt(vr.server_version, 10)) frenar('la base de pruebas tiene un PostgreSQL más viejo que la real. Creá el proyecto con la misma versión o más nueva.');

    // Extensiones de la real que falten en la de pruebas (en el mismo esquema).
    const { rows: extReal } = await cr.query(`SELECT e.extname, n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname <> 'plpgsql' ORDER BY 1`);
    const { rows: extPr } = await cp.query(`SELECT extname FROM pg_extension`);
    const hay = new Set(extPr.map((r) => r.extname));
    for (const e of extReal.filter((x) => !hay.has(x.extname))) {
      try { await cp.query(`CREATE EXTENSION IF NOT EXISTS ${pg.escapeIdentifier(e.extname)} WITH SCHEMA ${pg.escapeIdentifier(e.nspname)}`); console.log(`  + extensión ${e.extname}`); }
      catch (err) { console.log(`  ! extensión ${e.extname} no se pudo crear (${err.message}). Se sigue; si algo la necesita, va a fallar abajo.`); }
    }

    if (!archivoEstructura) {
      archivoEstructura = path.join(tmp, 'estructura.sql');
      const u = new URL(real.trim()); const clave = decodeURIComponent(u.password); u.password = '';
      console.log('Leyendo la estructura de la base real (pg_dump --schema-only, solo lectura)…');
      const r = spawnSync(pgDump, ['--schema-only', '--schema=public', '--no-owner', '--file', archivoEstructura, '--dbname', u.toString()], {
        env: { ...process.env, PGPASSWORD: clave, PGSSLMODE: 'verify-full', PGSSLROOTCERT: certificados().archivo, PGOPTIONS: '-c default_transaction_read_only=on', PGAPPNAME: 'mm-entorno-pruebas' },
        encoding: 'utf8', windowsHide: true,
      });
      if (r.status !== 0) frenar(`pg_dump no pudo leer la estructura: ${String(r.stderr || r.error || '').split('\n')[0].replace(clave, '***')}`);
    }
    const lista = sentencias(limpiarDump(fs.readFileSync(archivoEstructura, 'utf8')));
    console.log(`Estructura leída: ${lista.length} sentencias. Cargándola en la base de pruebas (todo o nada)…`);

    const avisos = [];
    await cp.query('BEGIN');
    try {
      for (const [k, s] of lista.entries()) {
        if (/^(BEGIN|COMMIT|END|START TRANSACTION|ROLLBACK)\b[^;]*;?$/i.test(s.replace(/--[^\n]*\n/g, '').trim())) continue; // todo va en UNA transacción
        await cp.query('SAVEPOINT s');
        try { await cp.query(s); await cp.query('RELEASE SAVEPOINT s'); }
        catch (err) {
          await cp.query('ROLLBACK TO SAVEPOINT s');
          if (ACCESORIA.test(s)) { avisos.push(`${s.split('\n')[0].slice(0, 110)} → ${err.message}`); continue; }
          throw new Error(`sentencia ${k + 1}: ${s.split('\n')[0].slice(0, 160)} → ${err.message}`);
        }
      }
      const n = await igualarPermisos(cr, cp);
      console.log(`Permisos de anon, authenticated, service_role y PUBLIC: iguales a los de la real (${n}).`);
      const rls = await compararRls(cr, cp);
      console.log(`Seguridad por filas (RLS) y políticas: iguales a las de la real (${rls.conRls} de ${rls.tablas} tablas con RLS, ${rls.politicas} políticas).`);
      // La marca: esta base es la de PRUEBAS (los pasos siguientes la exigen; la real nunca la tiene).
      await cp.query(`CREATE TABLE public.entorno_pruebas (clave TEXT PRIMARY KEY, valor TEXT NOT NULL, creado_en TIMESTAMPTZ NOT NULL DEFAULT now())`);
      await cp.query(`INSERT INTO public.entorno_pruebas (clave, valor) VALUES ('proyecto', $1), ('copiado_de', $2)`, [prueba.ref, pr.ref]);
      await cp.query(`REVOKE ALL ON public.entorno_pruebas FROM PUBLIC`);
      for (const rol of ['anon', 'authenticated', 'service_role']) {
        const { rows: [x] } = await cp.query(`SELECT 1 AS hay FROM pg_roles WHERE rolname = $1`, [rol]);
        if (x) await cp.query(`REVOKE ALL ON public.entorno_pruebas FROM ${rol}`);
      }
      await cp.query('COMMIT');
    } catch (err) {
      await cp.query('ROLLBACK').catch(() => {});
      frenar(`la estructura no entró (se deshizo todo): ${err.message}`);
    }
    const { rows: [t] } = await cp.query(`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'`);
    console.log(`\n✅ Estructura copiada: ${t.n} tablas en la base de pruebas, sin ninguna fila de la real.`);
    if (avisos.length) { console.log(`   ${avisos.length} permiso(s) o comentario(s) no se pudieron copiar (no impiden seguir):`); avisos.slice(0, 15).forEach((a) => console.log('   · ' + a)); }
    console.log('   Siguiente: guía §3, paso 5 (entrar con Google) y paso 6 (el CRM de pruebas en Vercel).');
  } finally {
    await cp.end().catch(() => {}); await cr.end().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ── Paso 2: cuentas inventadas, scripts y stock inventado ──────────────────────────────────────────────────────────────
const leer = (f) => fs.readFileSync(path.join(RAIZ, 'db', 'para-correr', f), 'utf8');
const SCRIPTS = ['6_catalogo_modelos_publico.sql', '44_mm_base.sql', '45_mm_canje.sql', '46_mm_comercial.sql', '47_mm_autorizaciones.sql',
  '49_mm_presupuestos.sql', '50_crm_usuarios_admin.sql', '51_stock_iphone_a_pedido.sql'];
export const ORDEN = SCRIPTS.map((f) => f.split('_')[0]);

async function exigirMarca(c, ref) {
  const { rows: [m] } = await c.query(`SELECT to_regclass('public.entorno_pruebas') IS NOT NULL AS hay`);
  if (!m.hay) frenar('esta base no tiene la marca de "base de pruebas" (la deja el paso 1). En la base real nunca se corre esto.');
  const { rows: [p] } = await c.query(`SELECT valor FROM public.entorno_pruebas WHERE clave = 'proyecto'`);
  if (!p || p.valor !== ref || ref === REF_REAL) frenar('la marca de la base de pruebas no coincide con esta dirección.');
}

/** Corre un script y muestra su tabla final ✅/❌. Devuelve la cantidad de ❌. */
async function correrScript(c, f) {
  const r = await c.query(leer(f));
  const filas = (Array.isArray(r) ? r.at(-1) : r).rows || [];
  const malas = filas.filter((x) => Object.values(x).some((v) => String(v).includes('❌')));
  console.log(`\n▸ ${f}: ${filas.length} controles, ${malas.length ? malas.length + ' con ❌' : 'todos ✅'}`);
  for (const x of malas) console.log('   ❌ ' + Object.values(x).filter((v) => !String(v).includes('❌')).join(' · ').slice(0, 220));
  return malas.length;
}

const correo = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const idMm = (s) => /^U-[0-9a-f]{16}$/.test(s);

async function scripts() {
  titulo('Paso 2 · Cuentas inventadas, scripts 44 a 51 (sin el 48) y stock inventado — SOLO en la base de pruebas');
  const prueba = await pedirPruebas();
  const c = conexion(prueba.uri); await c.connect();
  try {
    await exigirMarca(c, prueba.ref);
    const admin = (await preguntar('Correo de Google con el que entrás vos (admin) al CRM de pruebas: ')).toLowerCase();
    const empleado = (await preguntar('Correo de Google de la cuenta "empleado" de prueba (otra cuenta tuya): ')).toLowerCase();
    const mmAdmin = await preguntar('Tu ID interno en el servidor de pruebas (Bandeja de prueba → Usuarios; empieza con U-): ');
    const mmVendedor = await preguntar('ID interno del vendedor de prueba (U-…; Enter si todavía no lo creaste): ');
    if (!correo(admin) || !correo(empleado) || admin === empleado) frenar('los dos correos tienen que ser válidos y distintos.');
    if (!idMm(mmAdmin) || (mmVendedor && (!idMm(mmVendedor) || mmVendedor === mmAdmin))) frenar('los ID internos tienen la forma U- y 16 letras o números, y son distintos.');
    for (const e of [admin, empleado]) {
      const { rows } = await c.query(`SELECT 1 FROM auth.users WHERE lower(email) = $1`, [e]);
      if (!rows.length) frenar(`${e} todavía no entró nunca al CRM de pruebas. Entrá una vez con esa cuenta de Google (guía §3, paso 7) y volvé a correr esto.`);
    }
    // El stock inventado va una sola vez: se mira si ya está (no si existe una tabla, que puede venir con la estructura).
    const { rows: [yaCorrido] } = await c.query(`SELECT EXISTS (SELECT 1 FROM public.stock WHERE nombre LIKE '%(PRUEBA%') AS si`);

    // Quiénes entran al CRM web de pruebas (antes del 44/46/50, que los necesitan).
    for (const e of [admin, empleado]) {
      await c.query(`INSERT INTO public.usuarios_autorizados (email, activo) SELECT $1, true WHERE NOT EXISTS (SELECT 1 FROM public.usuarios_autorizados WHERE lower(email) = $1)`, [e]);
      await c.query(`UPDATE public.usuarios_autorizados SET activo = true WHERE lower(email) = $1`, [e]);
    }
    let mal = 0;
    mal += await correrScript(c, SCRIPTS[0]);
    mal += await correrScript(c, SCRIPTS[1]);
    // El secreto entre el CRM de pruebas y su base: uno NUEVO (nunca el real). Se muestra UNA vez, acá.
    let secreto = null;
    const { rows: [s] } = await c.query(`SELECT EXISTS (SELECT 1 FROM public.mm_config WHERE clave = 'rpc_secret_sha256') AS hay`);
    if (!s.hay) secreto = (await c.query('SELECT public.mm_generar_secreto() AS s')).rows[0].s;
    // Las personas de Mood Manager (inventadas, salvo tu ID del servidor de pruebas). Como la carga inicial del SQL Editor:
    // la primera vez no hay ningún admin que pueda darlas de alta desde el CRM web.
    const alta = (id, nombre, email, rol, marcas) => c.query(
      `INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, auth_user_id, auth_email, rol, marcas, creado_por, actualizado_por)
       SELECT $1, $2, (SELECT id FROM auth.users WHERE lower(email) = $3::text), $3::text, $4, $5, 'carga de prueba', 'carga de prueba'
       ON CONFLICT (mm_usuario_id) DO NOTHING`, [id, nombre, email, rol, marcas]);
    await alta(mmAdmin, 'Angel (prueba)', admin, 'admin', ['im', 'parfum']);
    if (mmVendedor) await alta(mmVendedor, 'Vendedor de prueba', null, 'vendedor', ['im']);
    await alta('U-2000000000000004', 'Vendedora Parfum (inventada)', null, 'vendedor', ['parfum']);
    for (const f of SCRIPTS.slice(2)) mal += await correrScript(c, f);
    if (!yaCorrido.si) {
      try { await c.query(fs.readFileSync(path.join(AQUI, 'carga-inventada.sql'), 'utf8')); console.log('\n▸ Stock y dólar inventados cargados.'); }
      catch (err) { console.log(`\n! El stock inventado no entró (${err.message}). Cargalo a mano desde el CRM web de pruebas (guía §3, paso 9).`); }
    }
    console.log(`\n${mal ? `⚠ ${mal} control(es) con ❌: cada uno dice qué falta (los de datos se completan desde el CRM web de pruebas).` : '✅ Todos los controles en ✅.'}`);
    if (secreto) {
      console.log('\n┌──────────────────────────────────────────────────────────────────────────────────────────┐');
      console.log('│ MM_RPC_SECRET del CRM de PRUEBAS (se muestra UNA sola vez; copialo ahora):                │');
      console.log(`│ ${secreto} │`);
      console.log('│ Pegalo en Vercel → proyecto iphonemood-crm-pruebas → Settings → Environment Variables.     │');
      console.log('│ No lo pegues en ningún chat. Si lo perdés: correr este paso de nuevo NO lo cambia; avisá.  │');
      console.log('└──────────────────────────────────────────────────────────────────────────────────────────┘');
      // Que no quede a la vista después de copiarlo. Limpiar la pantalla no borra lo que otro programa haya guardado de la
      // terminal (revisión de Codex): por eso se dice lo que se hizo, nada más.
      await preguntar('Cuando lo hayas pegado en Vercel, apretá Enter: se limpia la pantalla. ');
      if (!RESPUESTAS) {
        process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
        console.log('(Se limpió la pantalla. Si esta terminal guarda un registro aparte, no lo compartas con nadie.)');
      }
    }
    console.log('\n   El 48 NO se corrió: va después de probar los formularios (guía §4, paso 8).');
  } finally { await c.end().catch(() => {}); }
}

// ── Paso 3: el 48, al final ────────────────────────────────────────────────────────────────────────────────────────────
async function paso48() {
  titulo('Paso 3 · Script 48 (estado obligatorio del usado) — recién después de probar los formularios');
  const ok = await preguntar('¿Ya probaste en el CRM de pruebas los 4 formularios del paso 8 de la guía (§4)? Escribí SI: ');
  if (ok !== 'SI') frenar('primero los formularios (guía §4, paso 8). El 48 va al final.');
  const prueba = await pedirPruebas();
  const c = conexion(prueba.uri); await c.connect();
  try {
    await exigirMarca(c, prueba.ref);
    const { rows: [h] } = await c.query(`SELECT to_regclass('public.estado_usado_funcional') IS NOT NULL AS si`);
    if (!h.si) frenar('primero el paso 2 (scripts 44 a 51).');
    const mal = await correrScript(c, '48_stock_estado_usado_estricto.sql');
    console.log(mal ? '\n⚠ El 48 tiene ❌: mirá cuál.' : '\n✅ 48 corrido. Repetí los formularios del paso 8: ahora el alta de un usado sin estado no tiene que dejar.');
  } finally { await c.end().catch(() => {}); }
}

// ── Paso 1 (sin la clave de la real), parte A: copiar la consulta para pegarla en el SQL Editor ─────────────────────────────
async function consulta() {
  titulo('Paso 1 (por el SQL Editor) · Copiar la consulta de SOLO LECTURA');
  const sql = consultaFoto();
  if (process.platform === 'win32' && !RESPUESTAS) {
    const r = spawnSync('clip', { input: sql, windowsHide: true });
    if (r.status !== 0) frenar('no se pudo copiar al portapapeles. Abrí db/entorno-pruebas/foto_estructura.sql y copiala a mano.');
    console.log(`✅ Consulta copiada al portapapeles (${sql.split('\n').length} líneas; empieza con "-- MOOD MANAGER 0.3.0 - FOTO DE LA ESTRUCTURA").`);
  } else console.log(sql);
  console.log('   Pegala en Supabase → proyecto REAL → SQL Editor → New query → Run → Export → Download CSV (guía §3, paso 4).');
}

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

// Ofrece borrar la foto de Descargas, solo si el archivo es exactamente el que se leyó (misma huella de los mismos bytes que se usaron).
export async function ofrecerBorrar(archivo, huellaArchivo) {
  if (!fs.existsSync(archivo)) return;
  const r = await preguntar(`¿Borro la foto (${path.basename(archivo)}) de Descargas? Escribí SI: `);
  if (r !== 'SI') { console.log('   La foto quedó en Descargas: borrala cuando quieras (no la subas ni la compartas).'); return; }
  let ahora = null; try { ahora = sha256(fs.readFileSync(archivo)); } catch { /* ya no está */ }
  if (!ahora) { console.log('   La foto ya no estaba.'); return; }
  if (ahora !== huellaArchivo) { console.log('   El archivo cambió desde que lo leí: no lo borro. Borralo vos.'); return; }
  fs.rmSync(archivo, { force: true }); console.log('   Foto borrada.');
}

// ── Paso 1 (sin la clave de la real), parte B: cargar la foto en la base de pruebas ─────────────────────────────────────────
async function estructuraDesdeFoto() {
  titulo('Paso 1 (por el SQL Editor) · Cargar la FOTO de la estructura en la base de pruebas (ninguna fila)');
  const archivo = buscarFoto();
  if (!archivo) frenar('no encontré la foto en Descargas (un .csv de los últimos 7 días bajado del SQL Editor con la consulta de la guía).');
  // Se lee UNA vez: con esos mismos bytes se calcula la huella para borrarlo y se arma la foto.
  let bytes; try { bytes = fs.readFileSync(archivo); } catch { frenar(`no pude leer ${path.basename(archivo)}.`); }
  const texto = bytes.toString('utf8');
  if (!esArchivoDeFoto(texto)) frenar(`${path.basename(archivo)} no es la foto de la consulta (encabezado y primera columna). No lo toco.`);
  const huellaArchivo = sha256(bytes);
  console.log(`Foto: ${path.basename(archivo)} · ${new Date(fs.statSync(archivo).mtimeMs).toLocaleString('es-AR')} · ${Math.round(bytes.length / 1024)} KB`);
  // Desde acá, cualquier freno (que ya mostró su motivo) ofrece borrar el archivo antes de salir.
  frenarLanza = true;
  try {
    await cargarDesdeArchivo(texto);
  } catch (err) {
    frenarLanza = false;
    if (!(err instanceof Frenado)) { let m = String((err && err.message) || err); try { m = sanear(m, undefined, 400); } catch { /* sin patrones */ } console.log(`\n✋ Error: ${m}`); }
    try { await ofrecerBorrar(archivo, huellaArchivo); } catch (e2) { console.log(`   (no pude ofrecer borrar la foto: ${String(e2 && e2.message).slice(0, 120)})`); }
    process.exit(1);
  }
  frenarLanza = false;
  await ofrecerBorrar(archivo, huellaArchivo);
  console.log('   Siguiente: guía §3, paso 5 (entrar con Google) y paso 6 (el CRM de pruebas en Vercel).');
}

// Después de un COMMIT sin respuesta: PostgreSQL dice qué pasó con ESA transacción (pg_xact_status, por su número); si todavía
// está en curso, se espera un poco y se vuelve a preguntar (Codex v4 H6). true (confirmada y con la marca) / false (descartada) /
// null (no se pudo saber) / 'inconsistente' (confirmada pero sin la marca de esta foto).
export async function verificarMarca(uri, huella, xid, { intentos = 12, espera = 1500 } = {}) {
  let fallos = 0;
  for (let k = 0; k < intentos; k++) {
    if (k) await new Promise((r) => setTimeout(r, espera));
    const c = conexion(uri); c.on('error', () => {});
    try {
      await c.connect();
      const { rows: [e] } = await c.query(`SELECT pg_catalog.pg_xact_status($1::pg_catalog.xid8)::pg_catalog.text AS e`, [xid]);
      if (e.e === 'aborted') return false;
      if (e.e === 'committed') {
        const { rows: [r] } = await c.query(`SELECT pg_catalog.to_regclass('public.entorno_pruebas') IS NOT NULL AS hay`);
        if (!r.hay) return 'inconsistente';
        const { rows: [m] } = await c.query(`SELECT pg_catalog.count(*)::pg_catalog.int4 AS n FROM public.entorno_pruebas WHERE clave = 'copiado_de' AND valor = $1`, [`foto ${huella}`]);
        return m.n === 1 ? true : 'inconsistente';
      }
      if (e.e !== 'in progress') return null;
    } catch { if (++fallos >= 3) return null; } finally { await c.end().catch(() => {}); }
  }
  return null;
}

async function cargarDesdeArchivo(texto) {
  let f;
  try { f = fotoDeCsv(texto); }
  catch (err) {
    if (err.rechazada) {
      console.log(`\nLa consulta NO entregó la foto: encontró cosas que parecen credenciales o datos personales en:\n${err.rechazada.slice(0, 20).map((x) => '   · ' + sanear(x)).join('\n')}`);
      frenar('la foto fue rechazada por la propia consulta. No se cargó nada. Avisale a Claude la lista de arriba (son nombres, no valores).');
    }
    frenar(`la foto no está completa o no es la correcta: ${sanear(err.message)}. Bajala de nuevo (Export → Download CSV).`);
  }
  const foto = f.foto;
  // Otro camino para la huella: la que Angel copia del SQL Editor. Se pide ANTES de mostrarla.
  const vio = (await preguntar('Pegá el valor de "md5_total" que ves en el SQL Editor (los 32 caracteres: clic en la celda y Ctrl+C): ')).toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(vio) || vio !== f.huella) frenar('la huella no coincide con la del SQL Editor (tienen que ser los 32 caracteres): el archivo no es el que bajaste o cambió. Bajalo de nuevo.');
  const mal = validarFoto(foto);
  if (mal.length) frenar(`la foto no se puede usar: ${mal.slice(0, 5).map((x) => sanear(x)).join('; ')}.`);
  console.log(`Integridad de la foto (ANTES de cargar): ${f.partes} parte(s), huella md5 ${f.huella.slice(0, 12)}… verificada (también con el SQL Editor), formato estricto, ${foto.objetos.length} objetos, PostgreSQL ${sanear(foto.version_texto, undefined, 40)}.`);

  const rev = revisarFoto(foto);
  if (rev.credenciales.length || rev.personales.length) {
    const lista = [...rev.credenciales, ...rev.personales].slice(0, 12).map((x) => `${sanear(x.objeto)} (${x.tipo})`);
    console.log(`\nLa foto parece tener credenciales o datos personales escritos en:\n${lista.map((x) => '   · ' + x).join('\n')}`);
    frenar('no se cargó nada y no se muestra el valor. Avisale a Claude los nombres de arriba (sin pegar el contenido).');
  }
  console.log('Revisión: no se detectaron coincidencias con los patrones de credenciales y datos personales (la consulta también la hizo).');
  const duenos = otrosDuenos(foto);
  if (duenos.length) frenar(`hay objetos de otro dueño que ${foto.usuario} (${duenos.slice(0, 6).map((x) => sanear(x)).join('; ')}): con otro dueño, la seguridad efectiva cambiaría. Avisale a Claude.`);
  const rolesRaros = rolesNoContemplados(foto);
  if (rolesRaros.length) frenar(`en la real hay permisos para roles que no están revisados (${rolesRaros.slice(0, 8).map((x) => sanear(x)).join(', ')}). Avisale a Claude.`);
  const noRevisadas = foto.extensiones.filter((e) => !EXT_PROHIBIDAS.includes(e.nombre) && !EXT_PERMITIDAS.includes(e.nombre)).map((e) => e.nombre);
  if (noRevisadas.length) frenar(`la real usa extensiones que todavía no están revisadas para la de pruebas: ${noRevisadas.join(', ')}. Avisale a Claude.`);
  const prohibidasFoto = foto.extensiones.filter((e) => EXT_PROHIBIDAS.includes(e.nombre)).map((e) => e.nombre);
  if (prohibidasFoto.length) console.log(`  · La real tiene ${prohibidasFoto.join(', ')}: NO se copian (piden cosas a internet o programan tareas).`);
  if (foto.excluidos.length) console.log(`  · ${foto.excluidos.length} disparador(es) que llaman a internet NO se copian: ${foto.excluidos.slice(0, 8).map((x) => sanear(x.nombre)).join(', ')}.`);
  if (rev.llamadas.length) console.log(`  · ${rev.llamadas.length} función(es) que en la real llaman a internet o a tareas (${rev.llamadas.slice(0, 20).map((x) => sanear(x.objeto)).join(', ')}): en la de pruebas no pueden, porque no tiene pg_net, http, dblink ni pg_cron.`);
  const hosts = [...new Set(rev.direcciones.flatMap((x) => x.hosts))];
  if (hosts.length) console.log(`  · Direcciones escritas en funciones: ${hosts.slice(0, 20).map((x) => sanear(x)).join(', ')} (sin pg_net ni http, la base de pruebas no las puede llamar).`);
  if (foto.otros_roles.length) console.log(`  · Permisos a roles revisados que no se copian (${foto.otros_roles.slice(0, 8).map((x) => sanear(x)).join(', ')}): no existen en un proyecto nuevo o son de la plataforma.`);
  console.log('  · Tareas programadas (cron): no vienen en la foto.');

  const { inertes, dudosas } = clasificarLlamadas(foto);
  if (dudosas.length) frenar(`hay función(es) que mencionan una llamada a internet pero no se puede asegurar que llamen de verdad (por ejemplo, la mención está solo en un comentario): ${dudosas.slice(0, 6).map((x) => sanear(x.nombre)).join(', ')}. Para no dejarlas inertes ni copiarlas activas sin revisarlas, no se cargó nada. Avisale a Claude.`);
  const sinConfirmar = exclusionesSinConfirmar(foto, inertes);
  if (sinConfirmar.length) frenar(`la consulta dejó afuera disparador(es) porque su función nombra a otra que llama a internet, pero no se pudo confirmar que la llame de verdad: ${sinConfirmar.slice(0, 6).map((x) => `${sanear(x.nombre)} (${sanear(x.funcion)})`).join(', ')}. Para no perder disparadores sin revisarlos, no se cargó nada. Avisale a Claude.`);
  const conLlamadas = disparadoresConLlamadas(foto, [...inertes, ...dudosas]);
  if (conLlamadas.length) frenar(`hay disparador(es) que se copiarían y ejecutan una función que llama a internet: ${conLlamadas.slice(0, 6).map((x) => sanear(x)).join(', ')}. No se cargó nada. Avisale a Claude.`);
  const heredan = rolesConPermisosNoCopiados(foto);
  if (heredan.length) frenar(`en la real, roles de la API usan o pueden asumir roles cuyos permisos no se copian (${heredan.slice(0, 6).map((x) => sanear(x)).join(', ')}): en la de pruebas tendrían otros permisos. Avisale a Claude.`);
  const conDefault = inertes.filter(conValoresPorDefecto);
  if (conDefault.length) frenar(`función(es) que quedarían inertes tienen valores por defecto en sus argumentos (${conDefault.slice(0, 6).map((x) => sanear(x.nombre)).join(', ')}): se evalúan antes del cuerpo y podrían ejecutar algo. No se cargó nada. Avisale a Claude.`);
  if (inertes.length) console.log(`  · ${inertes.length} función(es) que en la real llaman a internet quedan INERTES en la de pruebas (misma firma; si se usan, dan un error): ${inertes.slice(0, 30).map((x) => sanear(x.nombre)).join(', ')}.`);
  const seguros = nombresSeguros(foto);

  const prueba = await pedirPruebas();
  const conexionPrueba = conexion(prueba.uri); conexionPrueba.on('error', () => {}); // un corte se informa por la consulta que falla
  const cp = deAUna(conexionPrueba); await cp.connect();
  try {
    // El mismo search_path que tenía el SQL Editor (validado: sin pg_catalog), para que los nombres sin esquema se lean igual al
    // cargar y al comparar. Las comprobaciones de seguridad van todas con pg_catalog.
    await cp.query(`SELECT pg_catalog.set_config('search_path', $1, false)`, [foto.search_path]);
    const { rows: [vacia] } = await cp.query(`SELECT pg_catalog.count(*)::pg_catalog.int4 AS n FROM pg_catalog.pg_tables WHERE schemaname = 'public'`);
    if (vacia.n > 0) frenar(`la base de PRUEBAS ya tiene ${vacia.n} tabla(s). Este paso es solo para un proyecto recién creado.`);
    const { rows: [vp] } = await cp.query(`SELECT pg_catalog.current_setting('server_version_num')::pg_catalog.int4 AS n, pg_catalog.current_setting('server_version') AS t, current_user::pg_catalog.text AS u,
      d.datcollate::pg_catalog.text AS col, d.datctype::pg_catalog.text AS ct, d.datlocprovider::pg_catalog.text AS prov,
      coalesce(pg_catalog.to_jsonb(d) ->> 'datlocale', pg_catalog.to_jsonb(d) ->> 'daticulocale', '') AS loc, coalesce(d.datcollversion, '') AS ver
      FROM pg_catalog.pg_database d WHERE d.datname = pg_catalog.current_database()`);
    console.log(`PostgreSQL de la real (foto): ${sanear(foto.version_texto, undefined, 40)} · de la de pruebas: ${sanear(vp.t, undefined, 40)}`);
    if (Math.floor(vp.n / 10000) < Math.floor(foto.version / 10000)) frenar('la base de pruebas tiene un PostgreSQL más viejo que la real. Creá el proyecto con la misma versión o más nueva.');
    if (vp.u !== foto.usuario) frenar(`la base de pruebas se carga como ${vp.u} y la real es de ${foto.usuario}: los dueños no coincidirían.`);
    const c = foto.colacion;
    if (vp.col !== c.collate || vp.ct !== c.ctype || vp.prov !== c.proveedor || vp.loc !== c.locale) frenar(`la intercalación de la base de pruebas (${vp.prov} ${vp.col} / ${vp.ct} ${vp.loc}) no es la de la real (${c.proveedor} ${c.collate} / ${c.ctype} ${c.locale}).`);
    if (vp.ver !== c.version) console.log(`  · La versión de la intercalación difiere (real ${c.version || '—'}, pruebas ${vp.ver || '—'}): no impide seguir.`);
    const ext0 = await extensionesEn(cp);
    if (ext0.prohibidas.length) frenar(`la base de PRUEBAS tiene ${ext0.prohibidas.join(', ')}: con eso una función podría llamar a internet. En Supabase (proyecto de PRUEBAS) → Database → Extensions, apagalas y volvé a correr esto.`);
    if (ext0.noRevisadas.length) frenar(`la base de PRUEBAS tiene extensiones que no están en la lista revisada: ${ext0.noRevisadas.join(', ')}. En Supabase (proyecto de PRUEBAS) → Database → Extensions, apagalas o avisale a Claude.`);

    let commitEnviado = false, xid = null;
    await cp.query('BEGIN');
    try {
      await cp.query('SET LOCAL check_function_bodies = off'); // los cuerpos de las funciones se validan al usarlas, como en pg_dump
      const ext1 = await extensionesEn(cp);
      if (ext1.prohibidas.length || ext1.noRevisadas.length) throw new Error('apareció una extensión fuera de la lista al empezar');
      const { rows: extPr } = await cp.query(`SELECT extname::pg_catalog.text AS n FROM pg_catalog.pg_extension`);
      const hay = new Set(extPr.map((r) => r.n));
      for (const e of foto.extensiones.filter((x) => !hay.has(x.nombre) && EXT_PERMITIDAS.includes(x.nombre))) {
        await cp.query('SAVEPOINT x');
        try { await cp.query(`CREATE EXTENSION IF NOT EXISTS ${pg.escapeIdentifier(e.nombre)} WITH SCHEMA ${pg.escapeIdentifier(e.esquema)}`); await cp.query('RELEASE SAVEPOINT x'); console.log(`  + extensión ${e.nombre}`); }
        catch (err) { await cp.query('ROLLBACK TO SAVEPOINT x'); throw new Error(`la extensión ${e.nombre}, que la real usa, no se pudo crear (${errorCorto(err, seguros)})`); }
      }
      const ext2 = await extensionesEn(cp);
      if (ext2.prohibidas.length || ext2.noRevisadas.length) throw new Error(`al preparar las extensiones apareció ${[...ext2.prohibidas, ...ext2.noRevisadas].join(', ')}`);
      console.log('Cargando la estructura en la base de pruebas (todo o nada)…');
      await cargarFoto(cp, foto);
      const n = await igualarPermisos({ objetos: foto.permisos.objetos, permisos: foto.permisos.filas }, cp);
      console.log(`Permisos de anon, authenticated, service_role y PUBLIC: iguales a los de la real (${n}).`);
      const rls = await compararRls({ tablas: foto.rls.tablas, politicas: foto.rls.politicas }, cp);
      console.log(`Seguridad por filas (RLS) y políticas: iguales a las de la real (${rls.conRls} de ${rls.tablas} tablas con RLS, ${rls.politicas} políticas).`);
      // Las funciones que en la real llaman a internet: inertes ANTES de comparar (misma firma, dueño y permisos; el cuerpo solo da
      // un error claro; quedan sin SECURITY DEFINER ni configuración propia). Después se comprueba todo, también eso.
      const cuerpoInerte = (nom) => ` BEGIN RAISE EXCEPTION 'MM-INERTE: % no se ejecuta en el entorno de pruebas (en la real llama a internet)', ${pg.escapeLiteral(nom)}; END `;
      const oids = [], esperado = new Map(), antes = new Map();
      for (const o of inertes) {
        const { rows: [x] } = await cp.query(`SELECT p.oid::pg_catalog.int8 AS oid, pg_catalog.format('%I.%I', n.nspname, p.proname) AS nom
          FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid OPERATOR(pg_catalog.=) p.pronamespace WHERE p.oid OPERATOR(pg_catalog.=) $1::pg_catalog.regprocedure`, [o.nombre]);
        const { rows: [e] } = await cp.query(SQL_ESTADO_INERTES, [[x.oid]]);
        if (e.nd !== 0) throw new Error(`${o.nombre} tiene valores por defecto: no puede quedar inerte`);
        const cuerpo = pg.escapeLiteral(cuerpoInerte(x.nom)); // un texto escapado: ningún nombre puede cerrarlo antes (Codex v6 H11)
        await cp.query(e.k === 'p' ? `CREATE OR REPLACE PROCEDURE ${x.nom}(${e.args}) LANGUAGE plpgsql AS ${cuerpo}`
          : `CREATE OR REPLACE FUNCTION ${x.nom}(${e.args}) RETURNS ${e.res} LANGUAGE plpgsql AS ${cuerpo}`);
        oids.push(x.oid); esperado.set(String(x.oid), cuerpoInerte(x.nom)); antes.set(String(x.oid), { ...e, nom: x.nom });
      }
      const comprobarInertes = async () => {
        if (!oids.length) return;
        const mal = revisarInertes(antes, (await cp.query(SQL_ESTADO_INERTES, [oids])).rows, esperado);
        if (mal.length) throw new Error(`las funciones que en la real llaman a internet no quedaron inertes exactamente como se previó: ${mal.slice(0, 4).map((x) => sanear(x)).join('; ')}`);
      };
      await comprobarInertes();
      // Integridad DESPUÉS: la misma consulta, ahora en la base de pruebas.
      const fotoDePrueba = async () => {
        try { return unirPartes((await cp.query(consultaFoto())).rows).foto; }
        catch (err) { throw new Error(err.rechazada ? `la base de pruebas quedó con algo que la revisión rechaza: ${err.rechazada.slice(0, 5).map((x) => sanear(x)).join('; ')}` : err.message); }
      };
      let despues = await fotoDePrueba();
      const dDueno = await igualarDueno(cp, foto, despues.permisos_dueno);
      const dPred = await igualarPredeterminados(cp, foto, despues.permisos_predeterminados);
      if (dDueno || dPred) { console.log(`Permisos del dueño (${dDueno} objeto/s) y predeterminados (${dPred} grupo/s): igualados a los de la real.`); despues = await fotoDePrueba(); }
      await comprobarInertes(); // otra vez, después de igualar dueños y permisos
      // Todo igual a la foto, salvo EXACTAMENTE el cuerpo de las inertes (que conservan su dueño).
      const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const malFinal = revisarFinalInertes(foto, despues, inertes);
      if (malFinal.length) throw new Error(`la base de pruebas no quedó igual a la foto: ${malFinal.slice(0, 4).join('; ')}`);
      if (!mismaLista(despues.permisos.filas, foto.permisos.filas)) throw new Error('los permisos de la base de pruebas no coinciden con los de la foto');
      if (!mismaLista(despues.permisos_dueno, foto.permisos_dueno)) throw new Error('los permisos del dueño no quedaron como en la real');
      if (!mismaLista(despues.permisos_esquema, foto.permisos_esquema)) throw new Error('los permisos del esquema public de la base de pruebas no son los de la real');
      if (!mismaLista(despues.permisos_tipos, foto.permisos_tipos)) throw new Error('los permisos de los tipos no quedaron como en la real');
      if (!mismaLista(despues.permisos_predeterminados, foto.permisos_predeterminados)) throw new Error('los permisos predeterminados no quedaron como en la real');
      if (!igual(despues.rls, foto.rls)) throw new Error('la RLS o las políticas no quedaron como en la foto');
      if (!igual([...despues.publicacion].sort(), [...foto.publicacion].sort())) throw new Error('Realtime no quedó con las mismas tablas que la real');
      if (!igual(despues.publicacion_opciones, foto.publicacion_opciones)) throw new Error('Realtime de la base de pruebas publica otras operaciones que la real (o no existe en una de las dos)');
      // Roles: atributos iguales; las pertenencias de anon/authenticated/service_role, con sus opciones, iguales. Las del usuario
      // que carga pueden diferir solo en roles que no aparecen en ningún permiso ni política de la foto (de la plataforma).
      const importantes = new Set(['anon', 'authenticated', 'service_role', 'PUBLIC', 'public', foto.dueno_esquema, ...ROLES_DATOS_GENERALES, ...foto.otros_roles, ...foto.rls.politicas.flatMap((p) => p.roles)]);
      const heredanDespues = rolesConPermisosNoCopiados(despues);
      if (heredanDespues.length) throw new Error(`en la de pruebas, roles de la API usan o pueden asumir roles cuyos permisos no se copian (${heredanDespues.slice(0, 6).join(', ')})`);
      const difLista = (xs, ys) => { const a = new Set(xs.map(canon)), b = new Set(ys.map(canon)); return [...xs.filter((x) => !b.has(canon(x))), ...ys.filter((x) => !a.has(canon(x)))]; };
      for (const r of foto.roles) {
        const p = despues.roles.find((x) => x.rol === r.rol);
        if (!p || p.super !== r.super || p.bypassrls !== r.bypassrls || p.hereda !== r.hereda) throw new Error(`el rol ${r.rol} no tiene los mismos atributos (superusuario, saltar RLS o heredar) en las dos bases`);
        if (!igual(p.esquema, r.esquema)) throw new Error(`el rol ${r.rol} no tiene los mismos permisos sobre el esquema public (USAGE y CREATE, también heredados y con opción de darlos) en las dos bases`);
        if (r.rol !== foto.usuario) {
          if (!mismaLista(p.miembro_de, r.miembro_de)) throw new Error(`el rol ${r.rol} no pertenece a los mismos roles (con las mismas opciones) en las dos bases`);
          if (!mismaLista(p.efectivos, r.efectivos)) throw new Error(`el rol ${r.rol} no hereda los mismos roles (también a través de otros) en las dos bases`);
          continue;
        }
        // El usuario que carga: si es superusuario en las dos, ya tiene todo (las pertenencias efectivas no cambian nada).
        const dif = [...difLista(r.miembro_de, p.miembro_de), ...(r.super && p.super ? [] : difLista(r.efectivos, p.efectivos))];
        const importa = [...new Set(dif.filter((x) => importantes.has(x.rol)).map((x) => x.rol))];
        if (importa.length) throw new Error(`${r.rol} pertenece a ${importa.join(', ')} con otras opciones en la de pruebas: cambiaría qué políticas y permisos le tocan`);
        if (dif.length) console.log(`  · ${r.rol} pertenece a otros roles de la plataforma en la de pruebas (${[...new Set(dif.map((x) => sanear(x.rol)))].slice(0, 6).join(', ')}): no aparecen en ningún permiso ni política de la foto.`);
      }
      const rolesRarosDespues = rolesNoContemplados(despues);
      if (rolesRarosDespues.length) throw new Error(`la base de pruebas tiene permisos para roles que no están revisados (${rolesRarosDespues.slice(0, 6).join(', ')})`);
      if (despues.dueno_esquema !== foto.dueno_esquema) throw new Error('el esquema public tiene otro dueño en la base de pruebas');
      if (despues.excluidos.length) throw new Error('la base de pruebas quedó con disparadores que llaman a internet');
      const malDespues = validarFoto(despues);
      if (malDespues.length) throw new Error(`la base de pruebas no pasa las mismas comprobaciones: ${malDespues.slice(0, 3).join('; ')}`);
      const faltanExt = foto.extensiones.filter((e) => EXT_PERMITIDAS.includes(e.nombre) && !despues.extensiones.some((x) => x.nombre === e.nombre && x.esquema === e.esquema)).map((e) => e.nombre);
      if (faltanExt.length) throw new Error(`faltan extensiones que la real usa: ${faltanExt.join(', ')}`);
      const otraVersion = foto.extensiones.filter((e) => EXT_PERMITIDAS.includes(e.nombre)).map((e) => [e, despues.extensiones.find((x) => x.nombre === e.nombre)]).filter(([a, b]) => b && b.version !== a.version);
      const versionFija = otraVersion.filter(([a]) => !EXT_VERSION_LIBRE.includes(a.nombre));
      if (versionFija.length) throw new Error(`extensiones con otra versión en la de pruebas: ${versionFija.map(([a, b]) => `${a.nombre} ${a.version}→${b.version}`).join(', ')}`);
      if (otraVersion.length) console.log(`  · Extensiones de la plataforma con otra versión en la de pruebas (Supabase las actualiza sola): ${otraVersion.map(([a, b]) => `${a.nombre} ${a.version}→${b.version}`).join(', ')}.`);
      const ext3 = await extensionesEn(cp);
      if (ext3.prohibidas.length || ext3.noRevisadas.length) throw new Error(`apareció ${[...ext3.prohibidas, ...ext3.noRevisadas].join(', ')} en la base de pruebas`);
      console.log(`Integridad DESPUÉS de cargar verificada (${despues.objetos.length} objetos). Coinciden los objetos, propietarios, permisos revisados, RLS y Realtime. Las funciones externas quedaron inertes con las diferencias de seguridad previstas. Se verificaron las membresías relevantes de los roles.`);
      if (oids.length) console.log(`Funciones que en la real llaman a internet: ${oids.length}, inertes en la de pruebas.`);
      await cp.query(`CREATE TABLE public.entorno_pruebas (clave TEXT PRIMARY KEY, valor TEXT NOT NULL, creado_en TIMESTAMPTZ NOT NULL DEFAULT now())`);
      await cp.query(`INSERT INTO public.entorno_pruebas (clave, valor) VALUES ('proyecto', $1), ('copiado_de', $2)`, [prueba.ref, `foto ${f.huella}`]);
      if (oids.length) await cp.query(`INSERT INTO public.entorno_pruebas (clave, valor) VALUES ('funciones_inertes', $1)`, [inertes.map((x) => x.nombre).join(', ')]);
      // La marca, solo para su dueño: se saca todo permiso que le hayan dado los predeterminados (a quien sea).
      await cp.query(`REVOKE ALL ON public.entorno_pruebas FROM PUBLIC`);
      const { rows: quienes } = await cp.query(`SELECT DISTINCT a.grantee::pg_catalog.regrole::pg_catalog.text AS rol FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
        WHERE c.oid = 'public.entorno_pruebas'::pg_catalog.regclass AND a.grantee OPERATOR(pg_catalog.<>) c.relowner AND a.grantee OPERATOR(pg_catalog.<>) 0::pg_catalog.oid`);
      for (const q of quienes) await cp.query(`REVOKE ALL ON public.entorno_pruebas FROM ${q.rol}`);
      const { rows: [acl] } = await cp.query(`SELECT pg_catalog.count(*)::pg_catalog.int4 AS n FROM pg_catalog.pg_class c
        CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r'::pg_catalog."char", c.relowner))) a
        WHERE c.oid = 'public.entorno_pruebas'::pg_catalog.regclass AND a.grantee OPERATOR(pg_catalog.<>) c.relowner`);
      if (acl.n) throw new Error('la marca de base de pruebas quedó con permisos para otros roles');
      // El número de esta transacción, para preguntar después qué pasó con ella si la confirmación no responde.
      const { rows: [tx] } = await cp.query(`SELECT pg_catalog.pg_current_xact_id()::pg_catalog.text AS x`);
      xid = tx.x;
      commitEnviado = true;
      await cp.query('COMMIT');
    } catch (err) {
      if (!commitEnviado) {
        let seCorto = false; await cp.query('ROLLBACK').catch(() => { seCorto = true; });
        frenar(`la estructura no entró (se deshizo todo${seCorto ? '; la conexión se cortó antes de confirmar y PostgreSQL descarta lo no confirmado' : ''}): ${sanear(err.message, undefined, 400)}`);
      }
      // Se mandó COMMIT y no llegó la confirmación: el resultado no se sabe hasta volver a mirar la base de pruebas.
      const quedo = await verificarMarca(prueba.uri, f.huella, xid);
      if (quedo === false) frenar(`la confirmación falló (${errorCorto(err, seguros)}). PostgreSQL confirmó que esta transacción fue descartada. Esta carga no quedó confirmada.`);
      if (quedo === 'inconsistente') frenar(`la confirmación falló (${errorCorto(err, seguros)}); PostgreSQL dice que la transacción se confirmó, pero la marca no es la de esta foto.`,
        'No lo repitas: avisale a Claude antes de seguir (la base de pruebas tiene algo que no se esperaba).');
      if (quedo === null) frenar(`la confirmación falló (${errorCorto(err, seguros)}) y no pude saber qué pasó con ella: NO SÉ si quedó cargada.`,
        'No lo repitas todavía. La ausencia de la marca por sí sola no confirma que la transacción haya sido descartada: avisale a Claude.');
      console.log('   La confirmación no respondió, pero al volver a conectar la marca está: la estructura quedó cargada.');
    }
    let total = null;
    try { total = (await cp.query(`SELECT pg_catalog.count(*)::pg_catalog.int4 AS n FROM pg_catalog.pg_tables WHERE schemaname = 'public'`)).rows[0].n; } catch { /* quedó cargada igual */ }
    console.log(`\n✅ Estructura copiada${total === null ? '' : `: ${total} tablas en la base de pruebas`}, sin ninguna fila de la real.`);
  } finally { await cp.end().catch(() => {}); }
}

const pasos = { estructura, consulta, foto: estructuraDesdeFoto, scripts, 48: paso48 };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const p = pasos[process.argv[2]];
  if (!p) { console.log('Uso: node db/entorno-pruebas/armar.mjs consulta | foto | estructura | scripts | 48'); process.exit(2); }
  p().catch((e) => { let m = String(e && e.message || e).replace(/postgres(ql)?:\/\/[^\s]+/g, '<dirección>'); try { m = sanear(m); } catch { /* sin la consulta, sin patrones */ } console.log(`\n✋ Error: ${m}`); process.exit(1); });
}

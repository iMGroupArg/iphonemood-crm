// Arma la BASE DE PRUEBAS de Mood Manager 0.3.0 (entorno aislado). Nunca escribe en la base real.
//
// Uso (desde la carpeta del repo, en una terminal; las direcciones se pegan cuando las pide y NO se ven en pantalla):
//   node db/entorno-pruebas/armar.mjs estructura   → copia SOLO la estructura de la base real (sin ninguna fila) a la de pruebas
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
function frenar(motivo) {
  console.log(`\n✋ FRENADO: ${motivo}\n   No se cambió nada en ninguna base. Revisá y volvé a correrlo.`);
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
async function permisosDe(c) {
  const { rows: objetos } = await c.query(SQL_OBJETOS);
  const { rows } = await c.query(SQL_PERMISOS, [ROLES_PERMISOS]);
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
async function rlsDe(c) {
  const tablas = new Map((await c.query(SQL_RLS)).rows.map((x) => [x.tabla, `rls=${x.rls} forzada=${x.forzada}`]));
  // Solo las políticas de las tablas de arriba (sin las de extensiones; revisión de Codex).
  const politicas = new Map((await c.query(SQL_POLITICAS)).rows.filter((x) => tablas.has(x.tabla)).map((x) => [`${x.tabla} · ${x.nombre}`,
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

const pasos = { estructura, scripts, 48: paso48 };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const p = pasos[process.argv[2]];
  if (!p) { console.log('Uso: node db/entorno-pruebas/armar.mjs estructura | scripts | 48'); process.exit(2); }
  p().catch((e) => { console.log(`\n✋ Error: ${String(e && e.message || e).replace(/postgres(ql)?:\/\/[^\s]+/g, '<dirección>')}`); process.exit(1); });
}

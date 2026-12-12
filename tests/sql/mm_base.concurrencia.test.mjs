// Banco de CONCURRENCIA del registro de operaciones de Mood Manager (script 44, contrato §7.2): Postgres REAL
// (embedded-postgres) con VARIAS CONEXIONES. pglite tiene una sola conexión y no puede probar esperas.
//
//   cd tests/sql && node mm_base.concurrencia.test.mjs
//
// Pruebas obligatorias del contrato: con conexiones independientes, pausar una escritura justo ANTES y justo DESPUÉS de
// reclamar el id, lanzar la consulta de reconciliación en los dos órdenes, y reiniciar el servidor antes de liberar el
// pedido demorado. Si ganó el descarte: cero efectos. Si ganó la escritura: un solo efecto. Se repite con un rechazo
// definitivo. Se comprueba en pg_stat_activity que la reconciliación REALMENTE ESPERA (no solo que "tarda").
//
// LÍMITE HONESTO: el motor es PostgreSQL 18 (beta de embedded-postgres); Supabase corre otra versión. Cubre la semántica de
// INSERT … ON CONFLICT y sus esperas, no es idéntico a producción.
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { SQL, ESQUEMA_MINIMO, SECRETO_MM, hashMm, actor, ESCRITURA_DE_PRUEBA, cargarActores } from './lib/base_mm.mjs';

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + det}`); };
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const uuid = () => crypto.randomUUID();

async function arrancar(dirExistente = null, puerto = null) {
  let ultimo = null;
  for (let intento = 0; intento < 5; intento++) {
    const dir = dirExistente || fs.mkdtempSync(path.join(os.tmpdir(), 'pg-mm-'));
    const port = puerto || 55000 + Math.floor(Math.random() * 3000);
    const srv = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'x', port, persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
    try {
      if (!dirExistente) await srv.initialise();
      await srv.start();
      const conectar = async () => {
        const c = new pg.Client({ host: 'localhost', port, user: 'postgres', password: 'x', database: 'postgres' });
        c.on('error', () => {});                       // un corte del servidor (reinicio) no tumba el banco
        await c.connect();
        c.pid = (await c.query('SELECT pg_backend_pid() AS p')).rows[0].p;
        return c;
      };
      return { srv, dir, port, conectar };
    } catch (e) { ultimo = e; try { await srv.stop(); } catch { /* no había arrancado */ } if (dirExistente) break; }
  }
  throw new Error('No se pudo arrancar Postgres: ' + (ultimo && ultimo.message));
}

let srv = null, dir = null;
const conexiones = [];
const limpiar = async () => {
  for (const c of conexiones) { try { await c.end(); } catch { /* ya cerrada */ } }
  try { if (srv) await srv.stop(); } catch { /* ya parado */ }
  try { if (dir) fs.rmSync(dir, { recursive: true, force: true }); } catch { /* sin acceso */ }
};
const reloj = setTimeout(async () => { console.log(' FALLA │ el banco superó el tiempo máximo'); await limpiar(); process.exit(1); }, 9 * 60 * 1000);

// Como anon (la clave pública con la que entra api/_mm.js) y por POST.
const comoAnon = async (c, sql, p) => {
  await c.query(`SET ROLE anon`);
  await c.query(`SELECT set_config('request.method', 'POST', false)`);
  try { return (await c.query(sql, p)).rows[0].r; } finally { await c.query('RESET ROLE').catch(() => {}); }
};
const escribir = (c, op, o = {}) => comoAnon(c, `SELECT public.prueba_escribir($1, $2::jsonb, $3::uuid, 'im', $4::jsonb, 'canje_registrar', $5, $6, $7, false) AS r`,
  [SECRETO_MM, actor(o.quien ?? 'lautaro'), op, JSON.stringify({ v: o.v ?? 'x' }), o.antes ?? 0, o.despues ?? 0, o.rechazar ?? false]);
const reconciliar = (c, op, quien = 'lautaro') => comoAnon(c, `SELECT public.mm_operacion_reconciliar($1, $2::jsonb, $3::uuid) AS r`, [SECRETO_MM, actor(quien), op]);
const sinError = (p) => p.then((r) => ({ ok: true, r }), (e) => ({ ok: false, e: String(e.message || e) }));

// ¿La conexión `pid` está esperando un bloqueo (y no solo durmiendo)?
async function esperaBloqueo(admin, pid, msMax = 3000) {
  const fin = Date.now() + msMax;
  while (Date.now() < fin) {
    const { rows } = await admin.query(`SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1`, [pid]);
    if (rows[0]?.wait_event_type === 'Lock') return true;
    await dormir(25);
  }
  return false;
}

try {
  const arr = await arrancar(); srv = arr.srv; dir = arr.dir;
  const nueva = async () => { const c = await arr.conectar(); conexiones.push(c); return c; };
  let admin = await nueva();
  await admin.query(ESQUEMA_MINIMO);
  await admin.query('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
  await admin.query(SQL('mm_base.sql'));
  await admin.query(`INSERT INTO public.mm_config (clave, valor) VALUES ('rpc_secret_sha256', $1)`, [hashMm(SECRETO_MM)]);
  await cargarActores((s, p) => admin.query(s, p));
  await admin.query(ESCRITURA_DE_PRUEBA);
  let [a, b] = [await nueva(), await nueva()];
  const efectos = async (op) => (await admin.query(`SELECT count(*)::int n FROM public.prueba_efectos WHERE operacion = $1`, [op])).rows[0].n;

  console.log('\n══ Mood Manager: reconciliación contra escrituras, con conexiones independientes ══\n');

  // ── 1 · Pausa DESPUÉS de reclamar; la consulta llega en el medio ───────────────
  {
    const op = uuid();
    const w = sinError(escribir(a, op, { despues: 1.5 }));
    await dormir(300);                                            // A ya reclamó y duerme con la fila sin confirmar
    const c = sinError(reconciliar(b, op));
    const espera = await esperaBloqueo(admin, b.pid);
    const [rw, rc] = await Promise.all([w, c]);
    check('1 Escritura pausada DESPUÉS de reclamar: la reconciliación ESPERA un bloqueo (pg_stat_activity)', espera);
    check('1 … gana la escritura: un solo efecto, la escritura OK y la consulta dice hecha', rw.ok && rw.r.status === 200 && rc.ok && rc.r.cuerpo.estado === 'hecha' && await efectos(op) === 1, JSON.stringify([rw, rc]));
  }

  // ── 2 · Pausa ANTES de reclamar; la consulta llega en el medio ─────────────────
  {
    const op = uuid();
    const w = sinError(escribir(a, op, { antes: 1.0 }));
    await dormir(300);
    const rc = await sinError(reconciliar(b, op));
    const rw = await w;
    check('2 Escritura pausada ANTES de reclamar: la consulta no espera y dice no_existe', rc.ok && rc.r.cuerpo.estado === 'no_existe', JSON.stringify(rc));
    check('2 … gana el descarte: la escritura que reanuda recibe OPERACION_DESCARTADA y hay CERO efectos', rw.ok && rw.r.cuerpo.codigo === 'OPERACION_DESCARTADA' && await efectos(op) === 0, JSON.stringify(rw));
  }

  // ── 3 · Orden inverso: primero la consulta (con su transacción abierta), después la escritura ───
  {
    const op = uuid();
    await b.query('BEGIN');
    await b.query(`SET LOCAL ROLE anon`); await b.query(`SELECT set_config('request.method', 'POST', true)`);
    const rc = (await b.query(`SELECT public.mm_operacion_reconciliar($1, $2::jsonb, $3::uuid) AS r`, [SECRETO_MM, actor('lautaro'), op])).rows[0].r;
    const w = sinError(escribir(a, op));
    const espera = await esperaBloqueo(admin, a.pid);
    await b.query('COMMIT');
    const rw = await w;
    check('3 Consulta primero (sin confirmar): la escritura ESPERA un bloqueo', espera);
    check('3 … al confirmarse el descarte, la escritura recibe OPERACION_DESCARTADA y hay CERO efectos', rc.cuerpo.estado === 'no_existe' && rw.ok && rw.r.cuerpo.codigo === 'OPERACION_DESCARTADA' && await efectos(op) === 0, JSON.stringify(rw));
  }

  // ── 4 · La consulta (sin confirmar) se cae: la escritura que esperaba sigue y hace UN efecto ──
  {
    const op = uuid();
    await b.query('BEGIN');
    await b.query(`SET LOCAL ROLE anon`); await b.query(`SELECT set_config('request.method', 'POST', true)`);
    await b.query(`SELECT public.mm_operacion_reconciliar($1, $2::jsonb, $3::uuid) AS r`, [SECRETO_MM, actor('lautaro'), op]);
    const w = sinError(escribir(a, op));
    await esperaBloqueo(admin, a.pid);
    await b.query('ROLLBACK');
    const rw = await w;
    check('4 Si la consulta se deshace, la escritura que esperaba reclama el id y hace UN efecto', rw.ok && rw.r.status === 200 && await efectos(op) === 1, JSON.stringify(rw));
  }

  // ── 5 · Rechazo definitivo con la consulta en el medio ─────────────────────────
  {
    const op = uuid();
    const w = sinError(escribir(a, op, { despues: 1.0, rechazar: true }));
    await dormir(300);
    const c = sinError(reconciliar(b, op));
    const espera = await esperaBloqueo(admin, b.pid);
    const [rw, rc] = await Promise.all([w, c]);
    const rep = await sinError(escribir(a, op, { rechazar: false }));
    check('5 Un rechazo definitivo: la consulta espera y dice hecha; repetir devuelve EL MISMO rechazo (no lo vuelve a evaluar)', espera && rw.ok && rw.r.cuerpo.codigo === 'CANJE_CAMBIADO'
      && rc.ok && rc.r.cuerpo.estado === 'hecha' && rep.ok && JSON.stringify(rep.r) === JSON.stringify(rw.r) && await efectos(op) === 0, JSON.stringify([rw, rc, rep]));
  }

  // ── 6 · Reinicio del servidor con la escritura demorada (después de reclamar) ─────
  {
    const op = uuid();
    const w = sinError(escribir(a, op, { despues: 3 }));
    await dormir(400);                                            // A reclamó y duerme
    const c = sinError(reconciliar(b, op));
    await esperaBloqueo(admin, b.pid);
    // Corte: se para el servidor con la escritura y la consulta colgadas (como un reinicio del CRM).
    await srv.stop();
    const [rw, rc] = await Promise.all([w, c]);
    const arr2 = await arrancar(dir, arr.port); srv = arr2.srv;
    admin = await arr2.conectar(); conexiones.push(admin);
    const a2 = await arr2.conectar(); conexiones.push(a2);
    const b2 = await arr2.conectar(); conexiones.push(b2);
    a = a2; b = b2;
    const despues = await reconciliar(b, op);
    const tardia = await escribir(a, op);
    check('6 El reinicio corta la escritura y la consulta demoradas (ninguna da un resultado falso)', !rw.ok && !rc.ok, JSON.stringify([rw.ok, rc.ok]));
    check('6 Después del reinicio, la consulta dice no_existe (la escritura nunca se confirmó) y hay CERO efectos', despues.cuerpo.estado === 'no_existe' && await efectos(op) === 0, JSON.stringify(despues));
    check('6 … y el pedido demorado que se reanuda después del reinicio recibe OPERACION_DESCARTADA, sin efectos', tardia.cuerpo.codigo === 'OPERACION_DESCARTADA' && await efectos(op) === 0, JSON.stringify(tardia));
  }

  // ── 7 · Esfuerzo: 4 escrituras + 2 consultas del mismo id a la vez, 40 rondas ────────
  {
    const cons = [];
    for (let i = 0; i < 6; i++) cons.push(await (async () => { const c = await new pg.Client({ host: 'localhost', port: arr.port, user: 'postgres', password: 'x', database: 'postgres' }); c.on('error', () => {}); await c.connect(); conexiones.push(c); return c; })());
    let mal = 0, errs = 0, ganoEscritura = 0, ganoDescarte = 0;
    for (let i = 0; i < 40; i++) {
      const op = uuid();
      const rs = await Promise.all(cons.map(async (c, j) => { await dormir(Math.floor(Math.random() * 8)); return j < 4 ? sinError(escribir(c, op)) : sinError(reconciliar(c, op)); }));
      if (rs.some((x) => !x.ok)) { errs++; continue; }
      const escrituras = rs.slice(0, 4).map((x) => x.r), consultas = rs.slice(4).map((x) => x.r.cuerpo.estado);
      const n = await efectos(op);
      const exitos = escrituras.filter((r) => r.status === 200);
      if (n === 1) {
        ganoEscritura++;
        // Una sola ejecución; las demás escrituras reciben LO MISMO (el resultado guardado) u OPERACION_EN_CURSO nunca (todo es una transacción).
        const iguales = exitos.every((r) => JSON.stringify(r) === JSON.stringify(exitos[0]));
        const otras = escrituras.filter((r) => r.status !== 200);
        if (!iguales || otras.length || consultas.some((e) => !['hecha', 'no_existe'].includes(e))) mal++;
        // Si una consulta dijo no_existe, tuvo que ser ANTES de que existiera la escritura… pero entonces la escritura no habría ganado.
        if (consultas.includes('no_existe')) mal++;
      } else if (n === 0) {
        ganoDescarte++;
        if (exitos.length || escrituras.some((r) => r.cuerpo.codigo !== 'OPERACION_DESCARTADA') || consultas.some((e) => e !== 'no_existe')) mal++;
      } else mal++;
    }
    check(`7 Esfuerzo (40 rondas, 4 escrituras y 2 consultas del mismo id): nunca dos efectos ni respuestas contradictorias (ganó la escritura ${ganoEscritura}, el descarte ${ganoDescarte})`,
      mal === 0 && errs === 0 && ganoEscritura + ganoDescarte === 40, JSON.stringify({ mal, errs }));
  }

  console.log(`\n${ok} pasan, ${fail} fallan de ${ok + fail}`);
  clearTimeout(reloj);
  await limpiar();
  process.exit(fail ? 1 : 0);
} catch (e) {
  console.log(' FALLA │ el banco se cayó:', e && e.stack || e);
  clearTimeout(reloj);
  await limpiar();
  process.exit(1);
}

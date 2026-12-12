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
import { SQL, ESQUEMA_MINIMO, SECRETO_MM, hashMm, actor, ESCRITURA_DE_PRUEBA, cargarActores, subDe } from './lib/base_mm.mjs';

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
const reconciliar = (c, op, quien = 'lautaro') => comoAnon(c, `SELECT public.mm_operacion_reconciliar($1, $2::jsonb, $3::uuid, 'im') AS r`, [SECRETO_MM, actor(quien), op]);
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
  // La escritura comercial REAL (script 45) para las secciones 8 a 10.
  await admin.query(SQL('catalogo_modelos_publico.sql'));
  await admin.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1500')`);
  await admin.query(SQL('mm_canje.sql'));
  await admin.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('franco@prueba.invalid', true)`);
  const { rows: [mod] } = await admin.query(`SELECT modelo, capacidades[1] AS cap FROM public.catalogo_modelos_publico WHERE array_length(capacidades,1) > 0 ORDER BY orden, modelo LIMIT 1`);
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
    const rc = (await b.query(`SELECT public.mm_operacion_reconciliar($1, $2::jsonb, $3::uuid, 'im') AS r`, [SECRETO_MM, actor('lautaro'), op])).rows[0].r;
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
    await b.query(`SELECT public.mm_operacion_reconciliar($1, $2::jsonb, $3::uuid, 'im') AS r`, [SECRETO_MM, actor('lautaro'), op]);
    const w = sinError(escribir(a, op));
    const espera = await esperaBloqueo(admin, a.pid);
    await b.query('ROLLBACK');
    const rw = await w;
    check('4 Si la consulta se deshace, la escritura que esperaba (bloqueada de verdad) reclama el id y hace UN efecto', espera && rw.ok && rw.r.status === 200 && await efectos(op) === 1, JSON.stringify([espera, rw]));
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
    const espera6 = await esperaBloqueo(admin, b.pid);
    // Corte: se para el servidor con la escritura y la consulta colgadas (como un reinicio del CRM).
    await srv.stop();
    const [rw, rc] = await Promise.all([w, c]);
    const arr2 = await arrancar(dir, arr.port); srv = arr2.srv;
    admin = await arr2.conectar(); conexiones.push(admin);
    const a2 = await arr2.conectar(); conexiones.push(a2);
    const b2 = await arr2.conectar(); conexiones.push(b2);
    a = a2; b = b2;
    const despues = await reconciliar(b, op);
    // El descarte quedó CONFIRMADO: otro reinicio no lo borra, y la escritura tardía llega después.
    await srv.stop();
    const arr3 = await arrancar(dir, arr.port); srv = arr3.srv;
    admin = await arr3.conectar(); conexiones.push(admin);
    a = await arr3.conectar(); conexiones.push(a);
    b = await arr3.conectar(); conexiones.push(b);
    const tardia = await escribir(a, op);
    check('6 La consulta estaba bloqueada de verdad por la escritura demorada', espera6);
    check('6 El reinicio corta la escritura y la consulta demoradas (ninguna da un resultado falso)', !rw.ok && !rc.ok, JSON.stringify([rw.ok, rc.ok]));
    check('6 Después del reinicio, la consulta dice no_existe (la escritura nunca se confirmó) y hay CERO efectos', despues.cuerpo.estado === 'no_existe' && await efectos(op) === 0, JSON.stringify(despues));
    check('6 … y el pedido demorado que se reanuda después de OTRO reinicio (descarte confirmado) recibe OPERACION_DESCARTADA, sin efectos', tardia.cuerpo.codigo === 'OPERACION_DESCARTADA' && await efectos(op) === 0, JSON.stringify(tardia));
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

  // ── 8 · La escritura REAL (alta de canje): mismo id desde 4 conexiones + 2 consultas, 20 rondas ──
  const refChat = (n) => 'c1_' + crypto.createHash('sha256').update('chat-' + n).digest('hex');
  const cuerpoCanje = (n, valor = 300) => JSON.stringify({ conversacion: { ref: refChat(n), canal: 'whatsapp' },
    equipo: { modelo: mod.modelo, capacidad: mod.cap, estadoEstetico: 'Excelente', estadoFuncional: 'Funciona todo', bateria: 90 }, valor, moneda: 'USD' });
  const registrar = (c, op, cuerpo, quien = 'lautaro') => comoAnon(c, `SELECT public.mm_canje_registrar($1, $2::jsonb, $3::uuid, 'im', $4::jsonb) AS r`, [SECRETO_MM, actor(quien), op, cuerpo]);
  const canjesDe = async (n) => (await admin.query(`SELECT count(*)::int n FROM public.canjes WHERE conversacion_ref = $1`, [refChat(n)])).rows[0].n;
  {
    const cons = [];
    for (let i = 0; i < 6; i++) { const c = new pg.Client({ host: 'localhost', port: arr.port, user: 'postgres', password: 'x', database: 'postgres' }); c.on('error', () => {}); await c.connect(); conexiones.push(c); cons.push(c); }
    let mal = 0, errs = 0, ganoEscritura = 0, ganoDescarte = 0;
    for (let i = 0; i < 20; i++) {
      const op = uuid(), cuerpo = cuerpoCanje('r' + i);
      const rs = await Promise.all(cons.map(async (c, j) => { await dormir(Math.floor(Math.random() * 8)); return j < 4 ? sinError(registrar(c, op, cuerpo)) : sinError(reconciliar(c, op)); }));
      if (rs.some((x) => !x.ok)) { errs++; continue; }
      const n = await canjesDe('r' + i), w = rs.slice(0, 4).map((x) => x.r), q = rs.slice(4).map((x) => x.r.cuerpo.estado);
      if (n === 1) { ganoEscritura++; if (!w.every((r) => r.status === 200 && r.cuerpo.canje.id === w[0].cuerpo.canje.id) || q.some((e) => e !== 'hecha')) mal++; }
      else if (n === 0) { ganoDescarte++; if (w.some((r) => r.cuerpo.codigo !== 'OPERACION_DESCARTADA') || q.some((e) => e !== 'no_existe')) mal++; }
      else mal++;
    }
    check(`8 Alta de canje REAL, mismo id desde 4 conexiones + 2 consultas (20 rondas): nunca dos canjes; todas ven el mismo (escritura ${ganoEscritura}, descarte ${ganoDescarte})`,
      mal === 0 && errs === 0 && ganoEscritura + ganoDescarte === 20, JSON.stringify({ mal, errs }));
  }

  // ── 9 · Cambio de configuración (sin confirmar) contra un alta: el alta ESPERA y usa la versión nueva ──
  {
    await b.query('BEGIN');
    await b.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ email: 'franco@prueba.invalid', sub: subDe('franco@prueba.invalid') })]);
    await b.query('SET LOCAL ROLE authenticated');
    await b.query(`SELECT public.canje_configuracion_cambiar('im', 80, 30, 1)`);
    const w = sinError(registrar(a, uuid(), cuerpoCanje('cfg')));
    const espera = await esperaBloqueo(admin, a.pid);
    await b.query('COMMIT');
    const rw = await w;
    check('9 Un alta durante un cambio de configuración sin confirmar ESPERA, y se evalúa con la configuración nueva (80 %, versión 2)',
      espera && rw.ok && rw.r.status === 200 && rw.r.cuerpo.canje.umbral === 80 && rw.r.cuerpo.canje.configVersion === 2, JSON.stringify(rw));
  }

  // ── 10 · Dos cambios del mismo canje sobre la misma versión, a la vez: uno gana, el otro CANJE_CAMBIADO ──
  {
    const alta = await registrar(a, uuid(), cuerpoCanje('rev'));
    const id = alta.cuerpo.canje.id;
    const cambio = (v) => JSON.stringify({ versionBase: 1, equipo: JSON.parse(cuerpoCanje('rev')).equipo, valor: v, moneda: 'USD', motivo: 'cambio ' + v });
    let mal = 0;
    const rs = await Promise.all([310, 320].map((v, i) => sinError(comoAnon([a, b][i], `SELECT public.mm_canje_revalorar($1, $2::jsonb, $3::uuid, 'im', $4::uuid, $5::jsonb) AS r`, [SECRETO_MM, actor('lautaro'), uuid(), id, cambio(v)]))));
    const oks = rs.filter((x) => x.ok && x.r.status === 200), cambiados = rs.filter((x) => x.ok && x.r.cuerpo.codigo === 'CANJE_CAMBIADO');
    const vs = (await admin.query(`SELECT count(*)::int n FROM public.canje_versiones WHERE canje_id = $1`, [id])).rows[0].n;
    if (oks.length !== 1 || cambiados.length !== 1 || vs !== 2) mal++;
    check('10 Dos cambios simultáneos sobre la versión 1: uno crea la versión 2 y el otro recibe CANJE_CAMBIADO (nunca dos versiones 2)', mal === 0, JSON.stringify(rs.map((x) => x.ok ? x.r.cuerpo.codigo || x.r.status : x.e)));
  }

  // ── 11 · Barreras deterministas con las escrituras REALES: la transacción de la escritura queda abierta ──
  // (B escribe sin confirmar; A consulta el mismo id y TIENE que esperar; B confirma → A dice hecha; repetir devuelve lo mismo.)
  const abierta = async (c, sql, p) => { await c.query('BEGIN'); await c.query('SET LOCAL ROLE anon'); await c.query(`SELECT set_config('request.method', 'POST', true)`); return (await c.query(sql, p)).rows[0].r; };
  const sqlAlta = `SELECT public.mm_canje_registrar($1, $2::jsonb, $3::uuid, 'im', $4::jsonb) AS r`;
  const sqlCambio = `SELECT public.mm_canje_revalorar($1, $2::jsonb, $3::uuid, 'im', $4::uuid, $5::jsonb) AS r`;
  {
    const base = (await registrar(a, uuid(), cuerpoCanje('barrera'))).cuerpo.canje;
    const casos = [
      ['alta', (op) => [sqlAlta, [SECRETO_MM, actor('lautaro'), op, cuerpoCanje('barrera-alta')]], (r) => r.status === 200 && !!r.cuerpo.canje],
      ['cambio (revalorar)', (op) => [sqlCambio, [SECRETO_MM, actor('lautaro'), op, base.id, JSON.stringify({ versionBase: 1, equipo: JSON.parse(cuerpoCanje('x')).equipo, valor: 280, moneda: 'USD', motivo: 'barrera' })]], (r) => r.status === 200 && r.cuerpo.canje.version === 2],
      ['rechazo definitivo (DATOS_INVALIDOS)', (op) => [sqlAlta, [SECRETO_MM, actor('lautaro'), op, JSON.stringify({ ...JSON.parse(cuerpoCanje('barrera-mal')), valor: -1 })]], (r) => r.status === 400 && r.cuerpo.codigo === 'DATOS_INVALIDOS'],
    ];
    for (const [nombre, armar, esperado] of casos) {
      const op = uuid(), [sql, p] = armar(op);
      const rB = await abierta(b, sql, p);
      const c = sinError(reconciliar(a, op));
      const espera = await esperaBloqueo(admin, a.pid);
      await b.query('COMMIT');
      const rc = await c;
      const rep = await sinError(comoAnon(a, sql, p));
      check(`11 ${nombre}: con la escritura sin confirmar la consulta ESPERA; al confirmar dice hecha y repetir devuelve EXACTAMENTE lo guardado`,
        espera && esperado(rB) && rB.cuerpo.operacionId === op && rc.ok && rc.r.cuerpo.estado === 'hecha' && rep.ok && JSON.stringify(rep.r) === JSON.stringify(rB), JSON.stringify([espera, rB, rc, rep]));
    }
    // La escritura real se deshace (se cae la conexión antes de confirmar): la consulta que esperaba descarta y la repetición recibe OPERACION_DESCARTADA.
    const op = uuid(), [sql, p] = casos[0][1](op);
    await abierta(b, sql, p);
    const c = sinError(reconciliar(a, op));
    const espera = await esperaBloqueo(admin, a.pid);
    await b.query('ROLLBACK');
    const rc = await c, rep = await sinError(comoAnon(a, sql, p));
    check('11 Alta real deshecha: la consulta que esperaba dice no_existe y el reintento del mismo id recibe OPERACION_DESCARTADA (sin canje)',
      espera && rc.ok && rc.r.cuerpo.estado === 'no_existe' && rep.ok && rep.r.cuerpo.codigo === 'OPERACION_DESCARTADA' && await canjesDe('barrera-alta') === 1, JSON.stringify([rc, rep]));
  }

  // ── 11b · Orden INVERSO determinista con las escrituras reales: la consulta (descarte) sin confirmar primero ──
  {
    const base = (await registrar(a, uuid(), cuerpoCanje('inverso'))).cuerpo.canje;
    const armados = [
      ['alta', (op) => [sqlAlta, [SECRETO_MM, actor('lautaro'), op, cuerpoCanje('inverso-alta')]]],
      ['cambio (revalorar)', (op) => [sqlCambio, [SECRETO_MM, actor('lautaro'), op, base.id, JSON.stringify({ versionBase: 1, equipo: JSON.parse(cuerpoCanje('x')).equipo, valor: 250, moneda: 'USD', motivo: 'inverso' })]]],
    ];
    for (const [nombre, armar] of armados) for (const final of ['COMMIT', 'ROLLBACK']) {
      const op = uuid(), [sql, p] = armar(op);
      const rB = await abierta(b, `SELECT public.mm_operacion_reconciliar($1, $2::jsonb, $3::uuid, 'im') AS r`, [SECRETO_MM, actor('lautaro'), op]);
      const w = sinError(comoAnon(a, sql, p));
      const espera = await esperaBloqueo(admin, a.pid);
      await b.query(final);
      const rw = await w;
      const okFinal = final === 'COMMIT' ? rw.ok && rw.r.status === 409 && rw.r.cuerpo.codigo === 'OPERACION_DESCARTADA' : rw.ok && rw.r.status === 200 && rw.r.cuerpo.operacionId === op;
      check(`11b ${nombre}: la consulta primero (sin confirmar) bloquea la escritura real; con ${final} la escritura ${final === 'COMMIT' ? 'recibe OPERACION_DESCARTADA' : 'sigue y se hace'}`,
        espera && rB.cuerpo.estado === 'no_existe' && okFinal, JSON.stringify([espera, rB, rw]));
    }
    const vs = (await admin.query(`SELECT version_actual FROM public.canjes WHERE id = $1`, [base.id])).rows[0].version_actual;
    check('11b … el canje quedó con UNA sola versión nueva (la del ROLLBACK de la consulta)', vs === 2, String(vs));
  }

  // ── 11c · La cotización se restaura en carrera: el alta que la ve faltar recibe un 503 definitivo y coherente ──
  {
    await admin.query(`DELETE FROM public.configuracion WHERE clave = 'ref_blue'`);
    await b.query('BEGIN');
    await b.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1500')`);
    const op = uuid(), cuerpo = cuerpoCanje('cotiz');
    const r1 = await sinError(registrar(a, op, cuerpo));
    await b.query('COMMIT');
    const r2 = await sinError(registrar(a, op, cuerpo)), r3 = await sinError(registrar(a, uuid(), cuerpo));
    check('11c Con la cotización restaurada SIN confirmar, el alta no espera: 503 NO_DISPONIBLE; confirmada, el mismo id repite el 503 y uno nuevo se hace',
      r1.ok && r1.r.status === 503 && r2.ok && JSON.stringify(r2.r) === JSON.stringify(r1.r) && r3.ok && r3.r.status === 200 && await canjesDe('cotiz') === 1, JSON.stringify([r1, r2, r3.ok && r3.r.status]));
  }

  // ── 12 · Bajas y cambios de permiso EN CARRERA (revisión de Codex, ronda 16) ──
  {
    // a) Franco (admin) cambia la configuración mientras otra transacción lo pasa a vendedor: espera y, al confirmarse la baja, NO_AUTORIZADO.
    await b.query('BEGIN');
    await b.query(`UPDATE public.comercial_usuarios SET rol = 'vendedor', actualizado_por = 'p' WHERE mm_usuario_id = 'U-f000000000000002'`);
    const ver = (await admin.query(`SELECT version FROM public.canje_configuracion WHERE marca = 'im'`)).rows[0].version;
    const cambio = sinError((async () => {
      await a.query('BEGIN');
      await a.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ email: 'franco@prueba.invalid', sub: subDe('franco@prueba.invalid') })]);
      await a.query('SET LOCAL ROLE authenticated');
      try { return (await a.query(`SELECT public.canje_configuracion_cambiar('im', 60, 30, $1) AS r`, [ver])).rows[0].r; } finally { await a.query('ROLLBACK').catch(() => {}); }
    })());
    const espera = await esperaBloqueo(admin, a.pid);
    await b.query('COMMIT');
    const r = await cambio;
    const sigue = (await admin.query(`SELECT umbral_porcentaje, version FROM public.canje_configuracion WHERE marca = 'im'`)).rows[0];
    check('12 Un cambio de configuración durante la baja del admin ESPERA y, confirmada la baja, se rechaza (NO_AUTORIZADO); la configuración no cambia',
      espera && !r.ok && /NO_AUTORIZADO/.test(r.e) && sigue.version === ver, JSON.stringify([espera, r, sigue]));
    await admin.query(`UPDATE public.comercial_usuarios SET rol = 'admin', actualizado_por = 'p' WHERE mm_usuario_id = 'U-f000000000000002'`);
  }
  {
    // b) Lautaro lista canjes mientras otra transacción le saca la marca: espera y, confirmada, MARCA_INCORRECTA (no ve nada).
    await b.query('BEGIN');
    await b.query(`UPDATE public.comercial_usuarios SET marcas = ARRAY['parfum'], actualizado_por = 'p' WHERE mm_usuario_id = 'U-1000000000000003'`);
    const l = sinError(comoAnon(a, `SELECT public.mm_canjes_listar($1, $2::jsonb, 'im', $3) AS r`, [SECRETO_MM, actor('lautaro'), refChat('barrera')]));
    const espera = await esperaBloqueo(admin, a.pid);
    await b.query('COMMIT');
    const r = await l;
    check('12 Una lectura durante la revocación de la marca ESPERA y, confirmada, contesta MARCA_INCORRECTA sin datos', espera && r.ok && r.r.cuerpo.codigo === 'MARCA_INCORRECTA' && !r.r.cuerpo.canjes, JSON.stringify([espera, r]));
    await admin.query(`UPDATE public.comercial_usuarios SET marcas = ARRAY['im'], actualizado_por = 'p' WHERE mm_usuario_id = 'U-1000000000000003'`);
  }
  {
    // c) Una escritura real durante la desactivación del usuario: espera y, confirmada, no escribe nada.
    await b.query('BEGIN');
    await b.query(`UPDATE public.comercial_usuarios SET activo = false, actualizado_por = 'p' WHERE mm_usuario_id = 'U-1000000000000003'`);
    const w = sinError(registrar(a, uuid(), cuerpoCanje('baja')));
    const espera = await esperaBloqueo(admin, a.pid);
    await b.query('COMMIT');
    const r = await w;
    check('12 Un alta durante la desactivación del vendedor ESPERA y, confirmada, se rechaza sin crear el canje', espera && !r.ok && /NO_AUTORIZADO/.test(r.e) && await canjesDe('baja') === 0, JSON.stringify([espera, r]));
    await admin.query(`UPDATE public.comercial_usuarios SET activo = true, actualizado_por = 'p' WHERE mm_usuario_id = 'U-1000000000000003'`);
  }

  {
    // d) La baja GENERAL del CRM web (usuarios_autorizados) en carrera con un cambio de configuración: espera y frena.
    await b.query('BEGIN');
    await b.query(`UPDATE public.usuarios_autorizados SET activo = false WHERE email = 'franco@prueba.invalid'`);
    const ver = (await admin.query(`SELECT version FROM public.canje_configuracion WHERE marca = 'im'`)).rows[0].version;
    const cambio = sinError((async () => {
      await a.query('BEGIN');
      await a.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ email: 'franco@prueba.invalid', sub: subDe('franco@prueba.invalid') })]);
      await a.query('SET LOCAL ROLE authenticated');
      try { return (await a.query(`SELECT public.canje_configuracion_cambiar('im', 61, 30, $1) AS r`, [ver])).rows[0].r; } finally { await a.query('ROLLBACK').catch(() => {}); }
    })());
    const espera = await esperaBloqueo(admin, a.pid);
    await b.query('COMMIT');
    const r = await cambio;
    check('12 La baja general del CRM web en carrera con un cambio de configuración: el cambio ESPERA y, confirmada la baja, NO_AUTORIZADO', espera && !r.ok && /NO_AUTORIZADO/.test(r.e), JSON.stringify([espera, r]));
    await admin.query(`UPDATE public.usuarios_autorizados SET activo = true WHERE email = 'franco@prueba.invalid'`);
  }
  {
    // e) Dos admins que se editan entre sí a la vez (30 rondas): nunca un interbloqueo (orden fijo de bloqueos).
    await admin.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('angel@prueba.invalid', true) ON CONFLICT DO NOTHING`);
    const web = async (c, quien, otroMm, n) => {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ email: `${quien}@prueba.invalid`, sub: subDe(`${quien}@prueba.invalid`) })]);
      await c.query('SET LOCAL ROLE authenticated');
      try {
        await dormir(Math.floor(Math.random() * 6));
        await c.query(`SELECT public.comercial_usuario_guardar($1, $2, 'admin', ARRAY['im','parfum'], true, $3)`, [otroMm, `Admin ${n}`, quien === 'angel' ? 'franco@prueba.invalid' : 'angel@prueba.invalid']);
        await c.query('COMMIT'); return true;
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
    };
    let errores = [];
    for (let i = 0; i < 30; i++) {
      const rs = await Promise.all([sinError(web(a, 'angel', 'U-f000000000000002', i)), sinError(web(b, 'franco', 'U-a000000000000001', i))]);
      errores.push(...rs.filter((x) => !x.ok).map((x) => x.e));
    }
    check('12 Dos admins que se editan entre sí a la vez (30 rondas): ninguna falla ni interbloqueo', errores.length === 0, errores.slice(0, 3).join(' | '));
  }
  {
    // f) Alguien del CRM web que NO es admin comercial no llega a tomar ni a esperar el bloqueo de un perfil (ronda 18):
    //    con el perfil de Angel bloqueado por otra transacción, su pedido contesta NO_AUTORIZADO enseguida, sin esperar.
    await admin.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('empleado@prueba.invalid', true) ON CONFLICT DO NOTHING`);
    await b.query('BEGIN');
    await b.query(`SELECT 1 FROM public.comercial_usuarios WHERE mm_usuario_id = 'U-a000000000000001' FOR UPDATE`);
    const t0 = Date.now();
    const intento = sinError((async () => {
      await a.query('BEGIN');
      await a.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ email: 'empleado@prueba.invalid', sub: subDe('empleado@prueba.invalid') })]);
      await a.query('SET LOCAL ROLE authenticated');
      try { return (await a.query(`SELECT public.comercial_usuario_guardar('U-a000000000000001', 'Tomado', 'admin', ARRAY['im'], true, NULL) AS r`)).rows[0].r; } finally { await a.query('ROLLBACK').catch(() => {}); }
    })());
    const r = await Promise.race([intento, dormir(1500).then(() => 'esperando')]);
    const espero = r === 'esperando';
    await b.query('ROLLBACK');
    const fin = await intento;
    check('12 Un usuario del CRM web que no es admin, con el perfil de destino bloqueado: NO_AUTORIZADO sin esperar el bloqueo',
      !espero && !fin.ok && /NO_AUTORIZADO/.test(fin.e), JSON.stringify([espero, fin]));
  }
  {
    // g) Un admin pasa el control previo y espera su turno; mientras espera, se confirma su baja general. Al tocarle el
    //    turno contesta NO_AUTORIZADO SIN tomar ni esperar el perfil de destino (que otra transacción tiene bloqueado). Ronda 19.
    const x = await nueva(), z = await nueva();
    await x.query('BEGIN'); await x.query(`SELECT pg_advisory_xact_lock(hashtext('mm.comercial_usuario_guardar'))`);
    await z.query('BEGIN'); await z.query(`SELECT 1 FROM public.comercial_usuarios WHERE mm_usuario_id = 'U-1000000000000003' FOR UPDATE`);
    const intento = sinError((async () => {
      await a.query('BEGIN');
      await a.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ email: 'franco@prueba.invalid', sub: subDe('franco@prueba.invalid') })]);
      await a.query('SET LOCAL ROLE authenticated');
      try { return (await a.query(`SELECT public.comercial_usuario_guardar('U-1000000000000003', 'Lautaro', 'vendedor', ARRAY['im'], true, NULL) AS r`)).rows[0].r; } finally { await a.query('ROLLBACK').catch(() => {}); }
    })());
    const esperaTurno = await esperaBloqueo(admin, a.pid);
    await admin.query(`UPDATE public.usuarios_autorizados SET activo = false WHERE email = 'franco@prueba.invalid'`);
    await x.query('ROLLBACK');
    const r = await Promise.race([intento, dormir(1500).then(() => 'esperando')]);
    await z.query('ROLLBACK');
    const fin = await intento;
    await admin.query(`UPDATE public.usuarios_autorizados SET activo = true WHERE email = 'franco@prueba.invalid'`);
    check('12 Baja general confirmada mientras el admin espera su turno: NO_AUTORIZADO sin tomar ni esperar el perfil de destino',
      esperaTurno && r !== 'esperando' && !fin.ok && /NO_AUTORIZADO/.test(fin.e), JSON.stringify([esperaTurno, r === 'esperando', fin]));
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

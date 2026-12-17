// Banco de CONCURRENCIA de los presupuestos de Mood Manager (script 49, contrato §7.4 y §8): Postgres REAL
// (embedded-postgres) con VARIAS CONEXIONES, sobre los scripts 44–47 y 49.
//
//   cd tests/sql && node mm_presupuestos.concurrencia.test.mjs      (correr SOLO: arranca su propio Postgres)
//
// Qué prueba: dos creaciones con el mismo canje (una sola gana); la misma operación repetida mientras corre; dos envíos del
// mismo presupuesto a la vez (un solo intento); dos consumos del mismo permiso (uno solo); aprobar y rechazar a la vez
// (una sola decisión, el presupuesto coherente); revalorar el canje mientras se consume el permiso (o sale con lo que
// había o no sale, nunca a medias); y un reinicio del servidor con un envío consumido sin anotar (después queda incierto,
// nunca se reintenta solo) y con una creación repetida (devuelve la misma).
// LÍMITE HONESTO: el motor es PostgreSQL 18 (beta de embedded-postgres); Supabase corre otra versión. Cubre la semántica de
// bloqueos y transacciones que usa el script, no el rendimiento de producción.
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { SQL, ESQUEMA_MINIMO, SECRETO_MM, hashMm, actor, cargarActores, subDe } from './lib/base_mm.mjs';

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + String(det).slice(0, 700)}`); };
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const uuid = () => crypto.randomUUID();
const ref = (n) => 'c1_' + crypto.createHash('sha256').update(String(n)).digest('hex');
const DOLAR = 1500;

async function arrancar(dirExistente = null, puerto = null) {
  let ultimo = null;
  for (let intento = 0; intento < 5; intento++) {
    const dir = dirExistente || fs.mkdtempSync(path.join(os.tmpdir(), 'pg-mm49-'));
    const port = puerto || 58000 + Math.floor(Math.random() * 3000);
    const srv = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'x', port, persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
    try {
      if (!dirExistente) await srv.initialise();
      await srv.start();
      const conectar = async () => {
        const c = new pg.Client({ host: 'localhost', port, user: 'postgres', password: 'x', database: 'postgres' });
        c.on('error', () => {});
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

const comoAnon = async (c, sql, p) => {
  await c.query(`SET ROLE anon`);
  await c.query(`SELECT set_config('request.method', 'POST', false)`);
  try { return (await c.query(sql, p)).rows[0].r; } finally { await c.query('RESET ROLE').catch(() => {}); }
};
const comoWeb = async (c, email, sql, p) => {
  await c.query(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ email, sub: subDe(email) })]);
  await c.query(`SET ROLE authenticated`);
  try { return (await c.query(sql, p)).rows; } finally { await c.query('RESET ROLE').catch(() => {}); await c.query(`SELECT set_config('request.jwt.claims', '{}', false)`).catch(() => {}); }
};
const sinError = (p) => p.then((r) => ({ ok: true, r }), (e) => ({ ok: false, e: String(e.message || e) }));
const codigo = (x) => x?.r?.cuerpo?.codigo ?? x?.cuerpo?.codigo;
async function esperaBloqueo(admin, pid, msMax = 4000) {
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
  await admin.query(SQL('catalogo_modelos_publico.sql'));
  await admin.query(SQL('mm_base.sql'));
  await admin.query(`INSERT INTO public.mm_config (clave, valor) VALUES ('rpc_secret_sha256', $1)`, [hashMm(SECRETO_MM)]);
  await cargarActores((s, p) => admin.query(s, p));
  await admin.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', $1), ('pagos_config', $2)`,
    [String(DOLAR), JSON.stringify({ contado_factor: 1, lista_factor: 1.45, otros: { cuotas: [{ n: 3, coef: 0.9, mostrar: true }] }, promo: { cuotas: [] } })]);
  await admin.query(SQL('mm_canje.sql'));
  await admin.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('angel@prueba.invalid', true), ('franco@prueba.invalid', true)`);
  await admin.query(SQL('mm_comercial.sql'));
  await comoWeb(admin, 'franco@prueba.invalid', `UPDATE public.configuracion SET valor = $1 WHERE clave = 'ref_blue'`, [String(DOLAR)]);
  await admin.query(SQL('mm_autorizaciones.sql'));
  await admin.query(SQL('mm_presupuestos.sql'));
  const { rows: [mod] } = await admin.query(`SELECT modelo, capacidades[1] AS cap FROM public.catalogo_modelos_publico WHERE array_length(capacidades,1) > 0 ORDER BY orden, modelo LIMIT 1`);
  // Una venta de referencia (usado igual a 600 USD) para que un canje de 500 pida autorización.
  {
    const { rows: [s] } = await admin.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, estado_producto, estado_funcional, bateria_pct, costo_usd, cantidad, estado_inventario)
        VALUES ('x','iphone',$1,$2,'Excelente','Funciona todo',90,400,0,'vendido') RETURNING id`, [mod.modelo, mod.cap]);
    const { rows: [v] } = await admin.query(`INSERT INTO public.ventas (cliente, estado, fecha_venta) VALUES ('x','cerrada', current_date) RETURNING id`);
    await admin.query(`INSERT INTO public.venta_items (venta_id, stock_id, nombre, costo_usd, precio_usd, es_regalo) VALUES ($1,$2,'x',400,600,false)`, [v.id, s.id]);
    // La venta es de hace 2 días (cargada ese día): se corren las fechas hacia atrás.
    await admin.query(`UPDATE public.ventas SET fecha_venta = current_date - 2, creado_en = now() - interval '2 days' WHERE id = $1`, [v.id]);
    await admin.query(`ALTER TABLE public.venta_items DISABLE TRIGGER venta_items_foto_tg`);
    await admin.query(`UPDATE public.venta_items SET vendido_foto_en = vendido_foto_en - interval '2 days', vendido_venta_fecha = vendido_venta_fecha - 2 WHERE venta_id = $1`, [v.id]);
    await admin.query(`ALTER TABLE public.venta_items ENABLE TRIGGER venta_items_foto_tg`);
  }
  const { rows: [eq] } = await admin.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, color, estado_producto, precio_ars, cotizacion, costo_usd, cantidad, estado_inventario)
      VALUES ('iPhone 15 128GB','iphone','iPhone 15','128GB','Negro','Nuevo / Sellado',1200000,1200,700,1,'disponible') RETURNING id`);
  let [a, b] = [await nueva(), await nueva()];

  const conv = (n) => ({ ref: ref(n), canal: 'whatsapp' });
  const simular = (c, cuerpo, quien = 'lautaro') => comoAnon(c, `SELECT public.mm_presupuesto_simular($1, $2::jsonb, 'im', $3::jsonb) AS r`, [SECRETO_MM, actor(quien), JSON.stringify(cuerpo)]);
  const crear = (c, cuerpo, op, quien = 'lautaro') => comoAnon(c, `SELECT public.mm_presupuesto_crear($1, $2::jsonb, $3::uuid, 'im', $4::jsonb) AS r`, [SECRETO_MM, actor(quien), op, JSON.stringify(cuerpo)]);
  const preparar = (c, id, op = uuid(), cuerpo = { reenviar: false }) => comoAnon(c, `SELECT public.mm_presupuesto_preparar_envio($1, $2::jsonb, $3::uuid, 'im', $4::uuid, $5::jsonb) AS r`, [SECRETO_MM, actor('lautaro'), op, id, JSON.stringify(cuerpo)]);
  const consumir = (c, d) => comoAnon(c, `SELECT public.mm_presupuesto_consumir_despacho($1, $2::jsonb, $3::uuid, $4) AS r`, [SECRETO_MM, actor('lautaro'), d.id, d.token]);
  const leer = (c, id) => comoAnon(c, `SELECT public.mm_presupuesto_leer($1, $2::jsonb, 'im', $3::uuid) AS r`, [SECRETO_MM, actor('lautaro'), id]);
  const recuperar = (c) => comoAnon(c, `SELECT public.mm_envios_recuperar($1) AS r`, [SECRETO_MM]);
  const reconciliar = (c, op) => comoAnon(c, `SELECT public.mm_operacion_reconciliar($1, $2::jsonb, $3::uuid, 'im') AS r`, [SECRETO_MM, actor('lautaro'), op]);
  const canje = async (chat, valor) => (await comoAnon(a, `SELECT public.mm_canje_registrar($1, $2::jsonb, $3::uuid, 'im', $4::jsonb) AS r`, [SECRETO_MM, actor('lautaro'), uuid(),
    JSON.stringify({ conversacion: conv(chat), valor, moneda: 'USD', equipo: { modelo: mod.modelo, capacidad: mod.cap, estadoEstetico: 'Excelente', estadoFuncional: 'Funciona todo', bateria: 90 } })])).cuerpo.canje;
  const resolver = async (c, canjeId, decision, quien) => {
    const au = (await admin.query(`SELECT * FROM public.autorizaciones WHERE objeto_id = $1 ORDER BY pedida_en DESC LIMIT 1`, [canjeId])).rows[0];
    return comoAnon(c, `SELECT public.mm_autorizacion_resolver($1, $2::jsonb, $3::uuid, 'im', $4::uuid, $5::jsonb) AS r`,
      [SECRETO_MM, actor(quien), uuid(), au.id, JSON.stringify({ objetoVersion: au.objeto_version, huellaCondiciones: au.huella, decision })]);
  };
  async function nuevoPresupuesto(chat, canjes = []) {
    const cuerpo = { conversacion: conv(chat), unidades: [eq.id], canjes, pago: null };
    const s = await simular(a, cuerpo);
    return (await crear(a, { ...cuerpo, huella: s.cuerpo.resumen.huella }, uuid())).cuerpo.presupuesto;
  }

  console.log('\n══ Mood Manager: presupuestos y envíos con conexiones independientes (script 49) ══\n');

  // ── 1 · Dos creaciones con la misma versión de canje: una sola gana ─────────────
  {
    const cj = await canje(1, 300);
    const cuerpo = { conversacion: conv(1), unidades: [eq.id], canjes: [{ canjeId: cj.id, version: 1 }], pago: null };
    const h = (await simular(a, cuerpo)).cuerpo.resumen.huella;
    await admin.query('BEGIN');
    await admin.query(`SELECT 1 FROM public.canjes WHERE id = $1 FOR UPDATE`, [cj.id]);     // las dos quedan esperando el canje
    const pa = sinError(crear(a, { ...cuerpo, huella: h }, uuid()));
    const pb = sinError(crear(b, { ...cuerpo, huella: h }, uuid()));
    const esperan = (await esperaBloqueo(admin, a.pid)) && (await esperaBloqueo(admin, b.pid));
    await admin.query('COMMIT');
    const [ra, rb] = await Promise.all([pa, pb]);
    const estados = [ra, rb].map((x) => x.ok ? (x.r.status === 200 ? 'ok' : codigo(x)) : x.e).sort();
    const n = (await admin.query(`SELECT count(*)::int n FROM public.mm_presupuestos WHERE resumen -> 'canjes' @> $1::jsonb`, [JSON.stringify([{ canjeId: cj.id }])])).rows[0].n;
    check('1 Dos creaciones con el mismo canje esperan el bloqueo del canje', esperan);
    check('1 … una sola crea; la otra recibe CANJE_EN_OTRO_PRESUPUESTO; un solo presupuesto con ese canje', estados.join() === 'CANJE_EN_OTRO_PRESUPUESTO,ok' && n === 1, JSON.stringify([ra, rb]));
  }

  // ── 2 · La MISMA operación de creación dos veces a la vez ──────────────────────
  {
    const cuerpo = { conversacion: conv(2), unidades: [eq.id], canjes: [], pago: null };
    const h = (await simular(a, cuerpo)).cuerpo.resumen.huella;
    const op = uuid();
    await admin.query('BEGIN');
    await admin.query(`LOCK TABLE public.canje_configuracion IN EXCLUSIVE MODE`);            // detiene la primera después de reclamar
    const pa = sinError(crear(a, { ...cuerpo, huella: h }, op));
    await esperaBloqueo(admin, a.pid);
    const pb = sinError(crear(b, { ...cuerpo, huella: h }, op));
    await dormir(400);
    await admin.query('COMMIT');
    const [ra, rb] = await Promise.all([pa, pb]);
    const ids = [ra, rb].filter((x) => x.ok && x.r.status === 200).map((x) => x.r.cuerpo.presupuesto.id);
    const enCurso = [ra, rb].some((x) => codigo(x) === 'OPERACION_EN_CURSO');
    const n = (await admin.query(`SELECT count(*)::int n FROM public.mm_presupuestos WHERE operacion_id = $1`, [op])).rows[0].n;
    check('2 La misma operación repetida mientras corre: un solo presupuesto (la otra espera y devuelve el mismo, o dice OPERACION_EN_CURSO)',
      n === 1 && (ids.length === 2 ? ids[0] === ids[1] : ids.length === 1 && enCurso), JSON.stringify([ra, rb]));
  }

  // ── 3 · Dos envíos del mismo presupuesto a la vez; dos consumos del mismo permiso ─
  {
    const p = await nuevoPresupuesto(3);
    await admin.query('BEGIN');
    await admin.query(`SELECT 1 FROM public.mm_presupuestos WHERE id = $1 FOR UPDATE`, [p.id]);
    const pa = sinError(preparar(a, p.id)), pb = sinError(preparar(b, p.id));
    await esperaBloqueo(admin, a.pid); await esperaBloqueo(admin, b.pid);
    await admin.query('COMMIT');
    const [ra, rb] = await Promise.all([pa, pb]);
    const gana = [ra, rb].find((x) => x.ok && x.r.status === 200);
    const estados = [ra, rb].map((x) => x.ok ? (x.r.status === 200 ? 'ok' : codigo(x)) : x.e).sort();
    const intentos = (await admin.query(`SELECT count(*)::int n FROM public.mm_envio_intentos WHERE presupuesto_id = $1`, [p.id])).rows[0].n;
    check('3 Dos envíos a la vez: uno prepara y el otro recibe ENVIO_EN_CURSO; un solo intento', estados.join() === 'ENVIO_EN_CURSO,ok' && intentos === 1, JSON.stringify([ra, rb]));
    const d = gana.r.cuerpo.despacho;
    await admin.query('BEGIN');
    await admin.query(`SELECT 1 FROM public.mm_despachos WHERE id = $1 FOR UPDATE`, [d.id]);
    const ca = sinError(consumir(a, d)), cb = sinError(consumir(b, d));
    await esperaBloqueo(admin, a.pid); await esperaBloqueo(admin, b.pid);
    await admin.query('COMMIT');
    const [xa, xb] = await Promise.all([ca, cb]);
    const ce = [xa, xb].map((x) => x.ok ? (x.r.status === 200 ? 'ok' : codigo(x)) : x.e).sort();
    check('3 Dos consumos del mismo permiso a la vez: uno solo pasa (el otro DESPACHO_INVALIDO)', ce.join() === 'DESPACHO_INVALIDO,ok', JSON.stringify([xa, xb]));
  }

  // ── 4 · Aprobar y rechazar a la vez (dos admins): una sola decisión ─────────────
  {
    const cj = await canje(4, 500);
    const p = await nuevoPresupuesto(4, [{ canjeId: cj.id, version: 1 }]);
    await admin.query('BEGIN');
    await admin.query(`SELECT 1 FROM public.canjes WHERE id = $1 FOR UPDATE`, [cj.id]);
    const pa = sinError(resolver(a, cj.id, 'aprobar', 'angel')), pb = sinError(resolver(b, cj.id, 'rechazar', 'franco'));
    await esperaBloqueo(admin, a.pid); await esperaBloqueo(admin, b.pid);
    await admin.query('COMMIT');
    const [ra, rb] = await Promise.all([pa, pb]);
    const okk = [ra, rb].filter((x) => x.ok && x.r.status === 200);
    const est = (await leer(a, p.id)).cuerpo.presupuesto.estado;
    const au = (await admin.query(`SELECT estado FROM public.autorizaciones WHERE objeto_id = $1`, [cj.id])).rows[0].estado;
    const coherente = (au === 'aprobada' && est === 'vigente') || (au === 'rechazada' && est === 'canje_rechazado');
    check('4 Aprobar y rechazar a la vez: una sola decisión gana y el presupuesto queda coherente con ella', okk.length === 1 && coherente, JSON.stringify([ra, rb, au, est]));
  }

  // ── 5 · Revalorar el canje mientras se consume el permiso ───────────────────────
  {
    const cj = await canje(5, 100);
    const p = await nuevoPresupuesto(5, [{ canjeId: cj.id, version: 1 }]);
    const d = (await preparar(a, p.id)).cuerpo.despacho;
    await admin.query('BEGIN');
    await admin.query(`SELECT 1 FROM public.canjes WHERE id = $1 FOR UPDATE`, [cj.id]);
    const pc = sinError(consumir(a, d));
    await esperaBloqueo(admin, a.pid);
    const pr = sinError(comoAnon(b, `SELECT public.mm_canje_revalorar($1, $2::jsonb, $3::uuid, 'im', $4::uuid, $5::jsonb) AS r`, [SECRETO_MM, actor('lautaro'), uuid(), cj.id,
      JSON.stringify({ versionBase: 1, valor: 90, moneda: 'USD', motivo: 'ajuste', equipo: { modelo: mod.modelo, capacidad: mod.cap, estadoEstetico: 'Excelente', estadoFuncional: 'Funciona todo', bateria: 90 } })]));
    await esperaBloqueo(admin, b.pid);
    await admin.query('COMMIT');
    const [rc, rr] = await Promise.all([pc, pr]);
    const est = (await leer(a, p.id)).cuerpo.presupuesto;
    const salio = rc.ok && rc.r.status === 200;
    const coherente = salio ? est.estado === 'desactualizado' && rr.ok && rr.r.status === 200 : codigo(rc) === 'NO_SALIO';
    check('5 Revalorar mientras se consume: o sale con lo que había (y después queda desactualizado) o no sale; nunca a medias', coherente, JSON.stringify([rc, rr, est.estado]));
  }

  // ── 5 bis · Dos canjes del mismo presupuesto a la vez: rechazar uno mientras se revalora el otro (sin ciclo) ──
  {
    const cA = await canje(7, 460), cB = await canje(7, 470);           // los dos piden autorización (más del 75 % de 600) y suman menos que el equipo
    const p = await nuevoPresupuesto(7, [{ canjeId: cA.id, version: 1 }, { canjeId: cB.id, version: 1 }]);
    await admin.query('BEGIN');
    await admin.query(`SELECT 1 FROM public.mm_presupuestos WHERE id = $1 FOR UPDATE`, [p.id]);
    const pr = sinError(resolver(a, cA.id, 'rechazar', 'franco'));
    await esperaBloqueo(admin, a.pid);
    const pv = sinError(comoAnon(b, `SELECT public.mm_canje_revalorar($1, $2::jsonb, $3::uuid, 'im', $4::uuid, $5::jsonb) AS r`, [SECRETO_MM, actor('lautaro'), uuid(), cB.id,
      JSON.stringify({ versionBase: 1, valor: 480, moneda: 'USD', motivo: 'ajuste', equipo: { modelo: mod.modelo, capacidad: mod.cap, estadoEstetico: 'Excelente', estadoFuncional: 'Funciona todo', bateria: 90 } })]));
    await esperaBloqueo(admin, b.pid);
    await admin.query('COMMIT');
    // Si quedaran trabadas (ciclo de bloqueos), a los 20 s cuenta como falla y se cancelan las dos consultas.
    const trabado = await Promise.race([Promise.all([pr, pv]).then(() => false), dormir(20000).then(() => true)]);
    if (trabado) {
      await admin.query(`SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE pid = ANY($1::int[])`, [[a.pid, b.pid]]);
      check('5 bis Rechazar un canje mientras se revalora otro del mismo presupuesto: los dos terminan (sin ciclo de bloqueos)', false, 'quedaron trabadas más de 20 s');
    }
    const [rr, rv] = await Promise.all([pr, pv]);
    const est = (await leer(a, p.id)).cuerpo.presupuesto.estado;
    const sinCiclo = !trabado && ![rr, rv].some((x) => !x.ok && /deadlock/i.test(String(x.error || x.e || JSON.stringify(x))));
    check('5 bis Rechazar un canje mientras se revalora otro del mismo presupuesto: los dos terminan (sin ciclo de bloqueos) y el presupuesto queda invalidado',
      sinCiclo && rr.ok && rr.r.status === 200 && rv.ok && rv.r.status === 200 && ['canje_rechazado', 'desactualizado'].includes(est), JSON.stringify([rr, rv, est]));
  }

  // ── 6 · Reinicio del servidor con un envío consumido sin anotar y una creación repetida ─
  {
    const cuerpo = { conversacion: conv(6), unidades: [eq.id], canjes: [], pago: null };
    const h = (await simular(a, cuerpo)).cuerpo.resumen.huella;
    const opC = uuid();
    const creado = (await crear(a, { ...cuerpo, huella: h }, opC)).cuerpo.presupuesto;
    const opE = uuid();
    const d = (await preparar(a, creado.id, opE)).cuerpo.despacho;
    await consumir(a, d);                                              // el servidor de MM "manda" y se corta antes de anotar
    await srv.stop();
    const arr2 = await arrancar(dir, arr.port); srv = arr2.srv;
    admin = await arr2.conectar(); conexiones.push(admin);
    a = await arr2.conectar(); conexiones.push(a);
    b = await arr2.conectar(); conexiones.push(b);
    const rep = await crear(a, { ...cuerpo, huella: h }, opC);
    check('6 Después del reinicio, repetir la creación devuelve el MISMO presupuesto', rep.status === 200 && rep.cuerpo.presupuesto.id === creado.id, JSON.stringify(rep));
    const enCurso = await reconciliar(a, opE);
    const r0 = await recuperar(a);
    check('6 El envío consumido sin anotar sigue en curso al volver (dentro de los 10 minutos no se decide nada)', enCurso.cuerpo.estado === 'en_curso' && r0.cuerpo.envios === 0, JSON.stringify([enCurso, r0]));
    await admin.query(`UPDATE public.mm_despachos SET consumido_en = now() - interval '11 minutes' WHERE id = $1`, [d.id]);
    const r1 = await recuperar(a);
    const l = (await leer(a, creado.id)).cuerpo.presupuesto;
    const intentos = (await admin.query(`SELECT count(*)::int n FROM public.mm_envio_intentos WHERE presupuesto_id = $1`, [creado.id])).rows[0].n;
    check('6 Pasados los 10 minutos queda incierto (pudo llegar), la operación hecha y NO hay un segundo intento automático',
      r1.cuerpo.envios === 1 && l.envio === 'incierto' && l.pudoLlegar === true && (await reconciliar(a, opE)).cuerpo.estado === 'hecha' && intentos === 1, JSON.stringify([r1, l]));
  }

  // ── 7 · iPhone a pedido (script 51, revisión de Codex C2): venta y conversión simultáneas ──────────────
  {
    await admin.query(SQL('stock_a_pedido.sql'));
    await admin.query(SQL('stock_iphone_a_pedido.sql'));
    const ficha = async () => (await admin.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, color, estado_producto, precio_ars, cotizacion, costo_usd, cantidad, estado_inventario)
        VALUES ('iPhone 16 128GB','iphone','iPhone 16','128GB','Negro','Nuevo / Sellado',1200000,1200,700,0,'disponible') RETURNING id`)).rows[0].id;
    const venta = async () => (await admin.query(`INSERT INTO public.ventas (cliente, estado, fecha_venta) VALUES ('x','cerrada', current_date) RETURNING id`)).rows[0].id;
    const renglon = (c, v, s) => c.query(`INSERT INTO public.venta_items (venta_id, stock_id, nombre, costo_usd, precio_usd, es_regalo) VALUES ($1,$2,'x',700,1000,false)`, [v, s]);

    // La venta llega primero (sin confirmar): la conversión espera y, al confirmarse la venta, se rechaza.
    const x = await ficha(); const v1 = await venta();
    await a.query('BEGIN'); await renglon(a, v1, x);
    const conv1 = sinError(b.query(`UPDATE public.stock SET a_pedido = true WHERE id = $1`, [x]));
    const espero1 = await esperaBloqueo(admin, b.pid);
    await a.query('COMMIT');
    const r1 = await conv1;
    check('7 Venta primero: la conversión a pedido ESPERA y después se rechaza (IPHONE_VENDIDO_NO_PASA_A_PEDIDO)',
      espero1 && !r1.ok && /IPHONE_VENDIDO_NO_PASA_A_PEDIDO/.test(r1.e), JSON.stringify([espero1, r1]));

    // La conversión llega primero (sin confirmar): la venta espera y, al confirmarse la conversión, se rechaza.
    const y = await ficha(); const v2 = await venta();
    await b.query('BEGIN'); await b.query(`UPDATE public.stock SET a_pedido = true WHERE id = $1`, [y]);
    const vend2 = sinError(renglon(a, v2, y));
    const espero2 = await esperaBloqueo(admin, a.pid);
    await b.query('COMMIT');
    const r2 = await vend2;
    const n2 = (await admin.query(`SELECT count(*)::int n FROM public.venta_items WHERE stock_id = $1`, [y])).rows[0].n;
    check('7 Conversión primero: la venta ESPERA y después se rechaza (IPHONE_A_PEDIDO_NO_SE_VENDE); ningún renglón',
      espero2 && !r2.ok && /IPHONE_A_PEDIDO_NO_SE_VENDE/.test(r2.e) && n2 === 0, JSON.stringify([espero2, r2, n2]));

    // Dos ventas simultáneas del mismo producto no se esperan entre sí (la traba es compartida).
    const z = await ficha(); const v3 = await venta();
    await a.query('BEGIN'); await b.query('BEGIN');
    await renglon(a, v3, z);
    const t0 = Date.now(); const r3 = await sinError(renglon(b, v3, z)); const ms = Date.now() - t0;
    await a.query('COMMIT'); await b.query('COMMIT');
    check('7 Dos renglones del mismo producto a la vez: ninguno espera al otro', r3.ok && ms < 2000, JSON.stringify([r3, ms]));
  }
} catch (e) {
  fail++;
  console.log(' FALLA │ el banco se cortó: ' + String(e.stack || e).slice(0, 900));
} finally {
  clearTimeout(reloj);
  await limpiar();
}
console.log(`\n${ok} pasan, ${fail} fallan de ${ok + fail}\n`);
process.exit(fail ? 1 : 0);

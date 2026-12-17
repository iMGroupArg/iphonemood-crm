// Banco de pruebas de db/pendientes/mm_presupuestos.sql (script 49: presupuestos C8, proyección pública C12, historial C13,
// envío C9 e historial de precios del stock) contra un Postgres REAL (pglite), sobre los scripts 44–47, con los privilegios
// de Supabase.
//
//   cd tests/sql && node mm_presupuestos.sql.test.mjs
//
// Aceptación (contrato §5, §6, §7.4, §8; decisiones de Angel 2.1 y 2.2 del 13/12): los importes los calcula la base con los
// pasos de la web; crear exige la huella de lo que se vio (precio, dólar, financiación o canje cambiados → PRECIO_CAMBIO);
// canje igual al precio sí, mayor no; un presupuesto no toca el stock; cada versión de canje en un solo presupuesto; aprobar,
// rechazar, revalorar y cambiar la configuración mueven el estado; el envío consume un permiso de un solo uso, nunca se
// reintenta solo y un incierto queda incierto; lo público no lleva nada interno; el historial pagina sin repetir ni saltear.
// Las esperas entre conexiones (dos creaciones o dos envíos a la vez) van en mm_presupuestos.concurrencia.test.mjs.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import crypto from 'node:crypto';
import { SQL, ESQUEMA_MINIMO, SECRETO_MM, hashMm, actor, cargarActores, comoWeb } from './lib/base_mm.mjs';

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + String(det).slice(0, 700)}`); };
const falla = async (fn) => { try { await fn(); return null; } catch (e) { return String(e.message || e).slice(0, 300); } };
const uuid = () => crypto.randomUUID();
const ref = (n) => 'c1_' + crypto.createHash('sha256').update(String(n)).digest('hex');
const comoAnon = async (db, fn) => { await db.query('SET ROLE anon'); try { return await fn(); } finally { await db.query('RESET ROLE'); } };
const val = (x) => x.rows[0].r;
const PAGOS = {
  contado_factor: 1, lista_factor: 1.45,
  otros: { cuotas: [{ n: 3, coef: 0.9, mostrar: true }, { n: 6, coef: 1, mostrar: true }, { n: 9, coef: 1.05, mostrar: false }, { n: 12, coef: 1.1, mostrar: true }] },
  promo: { titulo: 'Promo Macro', cuotas: [{ n: 6, coef: 0.85, mostrar: true }] },
};
const DOLAR = 1500;

async function base({ sin49 = false } = {}) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(ESQUEMA_MINIMO);
  await db.exec('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
  await db.exec(SQL('catalogo_modelos_publico.sql'));
  await db.exec(SQL('mm_base.sql'));
  await db.query(`INSERT INTO public.mm_config (clave, valor) VALUES ('rpc_secret_sha256', $1)`, [hashMm(SECRETO_MM)]);
  await cargarActores((s, p) => db.query(s, p));
  await db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', $1), ('pagos_config', $2)`, [String(DOLAR), JSON.stringify(PAGOS)]);
  await db.exec(SQL('mm_canje.sql'));
  await db.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('angel@prueba.invalid', true), ('franco@prueba.invalid', true), ('empleado@prueba.invalid', true)`);
  await db.exec(SQL('mm_comercial.sql'));
  await comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`UPDATE public.configuracion SET valor = $1 WHERE clave = 'ref_blue'`, [String(DOLAR)]));
  await db.exec(SQL('mm_autorizaciones.sql'));
  const { rows: [m] } = await db.query(`SELECT modelo, capacidades[1] AS cap FROM public.catalogo_modelos_publico WHERE array_length(capacidades,1) > 0 ORDER BY orden, modelo LIMIT 1`);
  const ctx = { db, modelo: m.modelo, cap: m.cap };
  if (!sin49) ctx.verificacion = (await db.exec(SQL('mm_presupuestos.sql'))).at(-1).rows;
  // Costos cargados para contado (para que la rentabilidad sea completa).
  for (const k of ['comision_vendedor', 'comision_bancaria', 'gastos_directos']) {
    await comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`SELECT public.mm_costo_concepto_guardar('im', $1, 'contado', NULL, $2, $3, '{}'::text[], '')`,
      [k, k === 'gastos_directos' ? 'fijo_usd' : 'porcentaje', k === 'gastos_directos' ? 10 : 2]));
  }
  return ctx;
}

// Un equipo del stock (por defecto un iPhone nuevo de 1000 USD con costo 700, 1 unidad).
async function equipo(ctx, o = {}) {
  const { rows: [s] } = await ctx.db.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, color, estado_producto, estado_funcional, bateria_pct, precio_ars, cotizacion, costo_usd, cantidad, estado_inventario, a_pedido)
      VALUES ($1,'iphone',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'disponible',$12) RETURNING id`,
    [o.nombre ?? 'iPhone 15 128GB Negro', o.modelo ?? 'iPhone 15', o.storage ?? '128GB', o.color ?? 'Negro', o.estado ?? 'Nuevo / Sellado', o.funcional ?? null, o.bateria ?? null,
     (o.usd ?? 1000) * 1200, 1200, o.costo ?? 700, o.cantidad ?? 1, o.aPedido ?? false]);
  return s.id;
}
const rpcAnon = (db, sql, params) => comoAnon(db, async () => val(await db.query(sql, params)));
const conv = (n = 1, canal = 'whatsapp') => ({ ref: ref(n), canal });
const simular = (ctx, cuerpo, quien = 'lautaro', negocio = 'im') =>
  rpcAnon(ctx.db, `SELECT public.mm_presupuesto_simular($1, $2::jsonb, $3, $4::jsonb) AS r`, [SECRETO_MM, actor(quien), negocio, JSON.stringify(cuerpo)]);
const crearCon = (ctx, cuerpo, op = uuid(), quien = 'lautaro', negocio = 'im') =>
  rpcAnon(ctx.db, `SELECT public.mm_presupuesto_crear($1, $2::jsonb, $3::uuid, $4, $5::jsonb) AS r`, [SECRETO_MM, actor(quien), op, negocio, JSON.stringify(cuerpo)]);
// Simular y crear con la huella que devolvió la simulación (lo que hace la app al confirmar).
async function presupuesto(ctx, cuerpo, quien = 'lautaro') {
  const s = await simular(ctx, cuerpo, quien);
  if (s.status !== 200) return { s };
  const op = uuid();
  const c = await crearCon(ctx, { ...cuerpo, huella: s.cuerpo.resumen.huella }, op, quien);
  return { s, c, op, p: c.cuerpo?.presupuesto };
}
const leer = (ctx, id, quien = 'lautaro', negocio = 'im') =>
  rpcAnon(ctx.db, `SELECT public.mm_presupuesto_leer($1, $2::jsonb, $3, $4::uuid) AS r`, [SECRETO_MM, actor(quien), negocio, id]);
const listar = (ctx, o = {}, quien = 'lautaro', negocio = 'im') =>
  rpcAnon(ctx.db, `SELECT public.mm_presupuestos_listar($1, $2::jsonb, $3, $4, $5, NULL, NULL, $6::timestamptz, $7::uuid) AS r`,
    [SECRETO_MM, actor(quien), negocio, o.ref ?? null, o.estado ?? null, o.antesEn ?? null, o.antesId ?? null]);
const preparar = (ctx, id, cuerpo = { reenviar: false }, op = uuid(), quien = 'lautaro', negocio = 'im') =>
  rpcAnon(ctx.db, `SELECT public.mm_presupuesto_preparar_envio($1, $2::jsonb, $3::uuid, $4, $5::uuid, $6::jsonb) AS r`, [SECRETO_MM, actor(quien), op, negocio, id, JSON.stringify(cuerpo)]);
const consumir = (ctx, d, quien = 'lautaro', token = d.token) =>
  rpcAnon(ctx.db, `SELECT public.mm_presupuesto_consumir_despacho($1, $2::jsonb, $3::uuid, $4) AS r`, [SECRETO_MM, actor(quien), d.id, token]);
const marcar = (ctx, d, resultado, mref = null, quien = 'lautaro') =>
  rpcAnon(ctx.db, `SELECT public.mm_presupuesto_marcar_envio($1, $2::jsonb, $3::uuid, $4, $5, $6, NULL) AS r`, [SECRETO_MM, actor(quien), d.id, d.token, resultado, mref]);
const recuperar = (ctx) => rpcAnon(ctx.db, `SELECT public.mm_envios_recuperar($1) AS r`, [SECRETO_MM]);
const reconciliar = (ctx, op, quien = 'lautaro', negocio = 'im') =>
  rpcAnon(ctx.db, `SELECT public.mm_operacion_reconciliar($1, $2::jsonb, $3::uuid, $4) AS r`, [SECRETO_MM, actor(quien), op, negocio]);
const canje = async (ctx, o = {}, quien = 'lautaro') => (await rpcAnon(ctx.db, `SELECT public.mm_canje_registrar($1, $2::jsonb, $3::uuid, 'im', $4::jsonb) AS r`,
  [SECRETO_MM, actor(quien), uuid(), JSON.stringify({ conversacion: conv(o.chat ?? 1), valor: o.valor ?? 300, moneda: o.moneda ?? 'USD',
    equipo: { modelo: ctx.modelo, capacidad: ctx.cap, estadoEstetico: 'Excelente', estadoFuncional: 'Funciona todo', bateria: 90, ...(o.equipo || {}) } })])).cuerpo.canje;
const resolver = async (ctx, canjeId, decision, quien = 'angel') => {
  const a = (await ctx.db.query(`SELECT * FROM public.autorizaciones WHERE objeto_id = $1 ORDER BY pedida_en DESC LIMIT 1`, [canjeId])).rows[0];
  return rpcAnon(ctx.db, `SELECT public.mm_autorizacion_resolver($1, $2::jsonb, $3::uuid, 'im', $4::uuid, $5::jsonb) AS r`,
    [SECRETO_MM, actor(quien), uuid(), a.id, JSON.stringify({ objetoVersion: a.objeto_version, huellaCondiciones: a.huella, decision })]);
};
// Una venta de hace N días cargada ESE día: se carga hoy (la foto vale) y después se corren hacia atrás la venta y su foto.
async function envejecer(db, ventaId, dias) {
  if (!dias) return;
  await db.query(`UPDATE public.ventas SET fecha_venta = current_date - $2::int, creado_en = now() - make_interval(days => $2::int) WHERE id = $1`, [ventaId, dias]);
  await db.query(`ALTER TABLE public.venta_items DISABLE TRIGGER venta_items_foto_tg`);
  try { await db.query(`UPDATE public.venta_items SET vendido_foto_en = vendido_foto_en - make_interval(days => $2::int), vendido_venta_fecha = vendido_venta_fecha - $2::int WHERE venta_id = $1`, [ventaId, dias]); }
  finally { await db.query(`ALTER TABLE public.venta_items ENABLE TRIGGER venta_items_foto_tg`); }
}
// Una venta de referencia (usado igual, 600 USD) para que un canje tenga referencia.
async function ventaReferencia(ctx, precio = 600) {
  const { rows: [s] } = await ctx.db.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, estado_producto, estado_funcional, bateria_pct, costo_usd, cantidad, estado_inventario)
      VALUES ('x','iphone',$1,$2,'Excelente','Funciona todo',90,400,0,'vendido') RETURNING id`, [ctx.modelo, ctx.cap]);
  const { rows: [v] } = await ctx.db.query(`INSERT INTO public.ventas (cliente, estado, fecha_venta) VALUES ('Cliente Secreto','cerrada', current_date) RETURNING id`);
  await ctx.db.query(`INSERT INTO public.venta_items (venta_id, stock_id, nombre, costo_usd, precio_usd, es_regalo) VALUES ($1,$2,'x',400,$3,false)`, [v.id, s.id, precio]);
  await envejecer(ctx.db, v.id, 2);
}
const sinTrigger = async (db, tabla, fn) => { await db.query(`ALTER TABLE public.${tabla} DISABLE TRIGGER USER`); try { await fn(); } finally { await db.query(`ALTER TABLE public.${tabla} ENABLE TRIGGER USER`); } };
const codigo = (r) => r?.cuerpo?.codigo;
// Math.round de JavaScript (para comprobar a mano los pasos de la web).
const R = (x) => Math.round(x);

console.log('\n══ Mood Manager: presupuestos, proyección pública, historial y envío (script 49) ══\n');

// ── 1 · Corre limpio, dos veces; sin los enganches del 45/47, frena ───────────────
{
  const ctx = await base();
  check('1 La verificación 49.1–49.6 da todo ✅ (49.6: permisos cerrados también para service_role)', ctx.verificacion.length === 6 && ctx.verificacion.every((r) => r.resultado === '✅'), JSON.stringify(ctx.verificacion));
  const e2 = await falla(() => ctx.db.exec(SQL('mm_presupuestos.sql')));
  check('1 Corre otra vez sin romper (idempotente)', e2 === null, e2);
  const e45 = await falla(async () => { await ctx.db.exec(SQL('mm_canje.sql')); await ctx.db.exec(SQL('mm_autorizaciones.sql')); });
  const v49 = Object.fromEntries((await ctx.db.exec(SQL('mm_presupuestos.sql').split('COMMIT;')[1])).at(-1).rows.map((r) => [r.id, r.resultado]));
  check('1 Volver a correr el 45 y el 47 después del 49 no rompe los enganches (49.4 sigue ✅)', e45 === null && v49['49.4'] === '✅', JSON.stringify([e45, v49]));
}
{
  const ctx = await base({ sin49: true });
  const viejo = SQL('mm_canje.sql').replace(/  IF to_regprocedure\('public\.mm__presupuestos_al_cambiar_canje[\s\S]*?END IF;\n/, '');
  await ctx.db.exec(viejo);
  const e = await falla(() => ctx.db.exec(SQL('mm_presupuestos.sql')));
  if (e) await ctx.db.exec('ROLLBACK').catch(() => {});
  check('1 Con un 45 sin los enganches de presupuestos, el 49 se frena ("volver a correr los scripts 45 y 47 actualizados")', viejo !== SQL('mm_canje.sql') && /45 y 47 actualizados/.test(e || ''), e);
}

// ── 2 · C8: un iPhone nuevo, un usado, varios; importes con los pasos de la web; no toca el stock ──
{
  const ctx = await base();
  const { db } = ctx;
  const n1 = await equipo(ctx);
  const u1 = await equipo(ctx, { nombre: 'iPhone 13 128GB Azul', modelo: 'iPhone 13', estado: 'Excelente', funcional: 'Funciona todo', bateria: 88, usd: 450, costo: 300 });
  const s1 = await simular(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: null });
  const r1 = s1.cuerpo?.resumen;
  const contado = R(1000 * DOLAR);
  check('2 Simular un iPhone nuevo: precio de contado = Math.round(1000 × 1500), total = subtotal, huella y quedará vigente',
    s1.status === 200 && r1.items[0].precioContado === contado && r1.subtotalContado === contado && r1.totalAPagar === contado && r1.pago.metodo === 'contado'
    && r1.pago.total === contado && /^[0-9a-f]{64}$/.test(r1.huella) && r1.quedara === 'vigente' && r1.cotizacion.fuente === 'ref_blue' && r1.items[0].tipo === 'nuevo'
    && r1.items[0].disponibilidad === 'inmediata', JSON.stringify(s1));
  const opc3 = r1.opcionesPago.find((o) => o.metodo === 'bancarizada' && o.cuotas === 3);
  const lista = R(R(1000 * DOLAR) * 1.45), tot3 = R(lista * 0.9), cuota3 = R(tot3 / 3);
  check('2 Cuotas sobre el saldo con los pasos de la web: lista, total del plan, cuota; total = 3 × cuota; las ocultas no aparecen',
    opc3 && opc3.monto === cuota3 && opc3.total === cuota3 * 3 && !r1.opcionesPago.some((o) => o.cuotas === 9 && o.metodo === 'bancarizada')
    && r1.opcionesPago.some((o) => o.metodo === 'macro' && o.cuotas === 6), JSON.stringify(r1.opcionesPago));
  check('2 La simulación trae la rentabilidad estimada (interna) y no escribe nada', s1.cuerpo.rentabilidad?.tipo === 'estimada'
    && (await db.query(`SELECT count(*)::int n FROM public.mm_presupuestos`)).rows[0].n === 0 && (await db.query(`SELECT count(*)::int n FROM public.mm_conversaciones`)).rows[0].n === 0,
    JSON.stringify(s1.cuerpo.rentabilidad));
  const stockAntes = (await db.query(`SELECT id, cantidad, estado_inventario FROM public.stock ORDER BY id`)).rows;
  const a = await presupuesto(ctx, { conversacion: conv(), unidades: [n1, u1], canjes: [], pago: { metodo: 'bancarizada', cuotas: 3 } });
  const stockDesp = (await db.query(`SELECT id, cantidad, estado_inventario FROM public.stock ORDER BY id`)).rows;
  check('2 Crear con varios equipos (uno nuevo y uno usado): vigente, con número, items, unidades, disponibilidad y la cotización usada',
    a.c?.status === 200 && a.p.estado === 'vigente' && /^[0-9]+$/.test(a.p.numero) && a.p.items.length === 2 && a.p.unidades[1] === u1 && a.p.disponibilidad.join() === 'inmediata,inmediata'
    && a.p.cotizacion.valor === DOLAR && a.p.pago.metodo === 'bancarizada' && a.p.pago.cuotas === 3 && a.p.pago.total === a.p.pago.monto * 3 && a.c.cuerpo.operacionId === a.op,
    JSON.stringify(a.c));
  check('2 Crear un presupuesto NO toca el stock (ni cantidad ni estado: no reserva ni vende)', JSON.stringify(stockAntes) === JSON.stringify(stockDesp));
  const fila = (await db.query(`SELECT * FROM public.mm_presupuestos WHERE id = $1`, [a.p.id])).rows[0];
  check('2 Se guarda en el CRM con el chat por referencia opaca, la marca, el vendedor y la vigencia de 2 días; sin datos del cliente',
    fila.conversacion_ref === ref(1) && fila.marca === 'im' && fila.canal === 'whatsapp' && Math.abs((new Date(fila.vence_en) - new Date(fila.creado_en)) / 86400000 - 2) < 0.01
    && !JSON.stringify(fila).includes('Cliente'), JSON.stringify(fila).slice(0, 300));
  const usado = fila.resumen.items[1];
  check('2 El usado guarda su batería y tipo; el nuevo no lleva batería', usado.tipo === 'usado' && usado.bateria === 88 && fila.resumen.items[0].bateria === null, JSON.stringify(fila.resumen.items));
  const rep = await crearCon(ctx, { conversacion: conv(), unidades: [n1, u1], canjes: [], pago: { metodo: 'bancarizada', cuotas: 3 }, huella: a.s.cuerpo.resumen.huella }, a.op);
  check('2 Repetir la MISMA operación devuelve el mismo presupuesto (no crea otro)', rep.status === 200 && rep.cuerpo.presupuesto.id === a.p.id
    && (await db.query(`SELECT count(*)::int n FROM public.mm_presupuestos`)).rows[0].n === 1, JSON.stringify(rep));
  const otro = await crearCon(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: null, huella: a.s.cuerpo.resumen.huella }, a.op);
  check('2 La misma operación con otro pedido: 409 OPERACION_CAMBIADA', otro.status === 409 && codigo(otro) === 'OPERACION_CAMBIADA', JSON.stringify(otro));
  const rc = await reconciliar(ctx, a.op);
  check('2 Reconciliar la operación de creación: hecha', rc.cuerpo?.estado === 'hecha', JSON.stringify(rc));
  const precioMandado = await simular(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: null, precio: 1 });
  check('2 Mandar un precio: 400 CAMPO_NO_PERMITIDO (los precios los pone el CRM)', precioMandado.status === 400 && codigo(precioMandado) === 'CAMPO_NO_PERMITIDO', JSON.stringify(precioMandado));
  const conHuella = await simular(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: null, huella: 'a'.repeat(64) });
  check('2 Simular con una huella inventada: 400 CAMPO_NO_PERMITIDO', conHuella.status === 400, JSON.stringify(conHuella));
  const malaH = await crearCon(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: null, huella: 'b'.repeat(64) });
  check('2 Crear con una huella que no es la de lo calculado: 409 PRECIO_CAMBIO con el resumen nuevo, sin guardar nada',
    malaH.status === 409 && codigo(malaH) === 'PRECIO_CAMBIO' && malaH.cuerpo.resumen?.totalAPagar === contado
    && (await db.query(`SELECT count(*)::int n FROM public.mm_presupuestos`)).rows[0].n === 1, JSON.stringify(malaH));
}

// ── 3 · Disponibilidad: a pedido sí, agotado no (decisión 2.2) ────────────────────
{
  const ctx = await base();
  const { db } = ctx;
  // La regla de "a pedido" del CRM tal cual (sin iPhone) y después el 51 (opción A de Angel).
  await db.exec(SQL('stock_a_pedido.sql'));
  const antes51 = await falla(() => equipo(ctx, { nombre: 'iPhone 17 Pro 256GB', modelo: 'iPhone 17 Pro', aPedido: true, cantidad: 0, usd: 1500 }));
  check('3 Sin el 51, el CRM no deja marcar un iPhone a pedido (la regla anterior)', /stock_a_pedido_sin_imei/.test(antes51 || ''), antes51);
  const v51 = (await db.exec(SQL('stock_iphone_a_pedido.sql'))).at(-1).rows;
  check('3 El 51 se instala con todos los controles ✅ (y se puede correr dos veces)', v51.every((r) => r.resultado === '✅')
    && (await db.exec(SQL('stock_iphone_a_pedido.sql'))).at(-1).rows.every((r) => r.resultado === '✅'), JSON.stringify(v51));
  const conUnidad = await falla(() => equipo(ctx, { nombre: 'iPhone 17 256GB', modelo: 'iPhone 17', aPedido: true, cantidad: 1 }));
  const usado = await falla(() => equipo(ctx, { nombre: 'iPhone 13 128GB', modelo: 'iPhone 13', aPedido: true, cantidad: 0, estado: 'Excelente', funcional: 'Funciona todo', bateria: 88 }));
  const conImei = await falla(() => db.query(`INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad, imeis, a_pedido) VALUES ('iPhone 16', 'iphone', 'Nuevo / Sellado', 0, ARRAY['356000000000001'], true)`));
  const android = await falla(() => db.query(`INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad, a_pedido) VALUES ('Galaxy', 'android', 'Nuevo / Sellado', 0, true)`));
  check('3 Un iPhone a pedido solo sin IMEI, con 0 unidades y nuevo/sellado; Android sigue sin poder estar a pedido',
    [conUnidad, usado, conImei, android].every((e) => /stock_a_pedido_sin_imei/.test(e || '')), JSON.stringify([conUnidad, usado, conImei, android]));
  const ap = await equipo(ctx, { nombre: 'iPhone 17 Pro 256GB', modelo: 'iPhone 17 Pro', aPedido: true, cantidad: 0, usd: 1500 });
  // Nunca se vende una unidad que no existe: ni al cargar la venta ni cambiando el equipo de un renglón.
  const vta = (await db.query(`INSERT INTO public.ventas (cliente, estado, fecha_venta) VALUES ('x', 'cerrada', current_date) RETURNING id`)).rows[0].id;
  const venderAp = await falla(() => db.query(`INSERT INTO public.venta_items (venta_id, stock_id, nombre, precio_usd) VALUES ($1, $2, 'x', 1500)`, [vta, ap]));
  const real = await equipo(ctx, { nombre: 'iPhone 15 128GB', modelo: 'iPhone 15' });
  const renglon = (await db.query(`INSERT INTO public.venta_items (venta_id, stock_id, nombre, precio_usd) VALUES ($1, $2, 'x', 1000) RETURNING id`, [vta, real])).rows[0].id;
  const cambiarAAp = await falla(() => db.query(`UPDATE public.venta_items SET stock_id = $1 WHERE id = $2`, [ap, renglon]));
  check('3 Un iPhone a pedido no se puede vender (alta del renglón ni cambio de equipo); un iPhone con unidad sí',
    /IPHONE_A_PEDIDO_NO_SE_VENDE/.test(venderAp || '') && /IPHONE_A_PEDIDO_NO_SE_VENDE/.test(cambiarAAp || '') && !!renglon, `${venderAp} | ${cambiarAAp}`);
  const unidadesAp = (await db.query(`SELECT cantidad, imeis FROM public.stock WHERE id = $1`, [ap])).rows[0];
  check('3 El equipo a pedido sigue con 0 unidades y sin IMEI (ninguna unidad ficticia)', unidadesAp.cantidad === 0 && (unidadesAp.imeis || []).length === 0, JSON.stringify(unidadesAp));
  // Revisión de Codex (C1): estado exacto, rubro sin espacios, cantidad explícita.
  const ambiguos = [];
  for (const est of ['Usado como nuevo', 'No sellado', 'Reacondicionado como nuevo', 'nuevo']) {
    ambiguos.push(await falla(() => db.query(`INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad, a_pedido) VALUES ('iPhone 16', 'iphone', $1, 0, true)`, [est])));
  }
  const conEspacios = await falla(() => db.query(`INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad, a_pedido) VALUES ('iPhone 16', ' iPhone ', 'Usado', 1, true)`));
  const androidEsp = await falla(() => db.query(`INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad, a_pedido) VALUES ('Galaxy', 'Android ', 'Nuevo / Sellado', 0, true)`));
  const sinCantidad = await falla(() => db.query(`INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad, a_pedido) VALUES ('iPhone 16', 'iphone', 'Nuevo / Sellado', NULL, true)`));
  const espaciosOk = (await db.query(`INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad, a_pedido) VALUES ('iPhone 16e', 'iPhone ', ' Nuevo / Sellado ', 0, true) RETURNING id`)).rows[0]?.id;
  check('3 (C1) Estados que solo "contienen" nuevo/sellado, rubros con espacios y cantidad vacía: rechazados; "iPhone " nuevo / sellado con 0: admitido',
    [...ambiguos, conEspacios, androidEsp, sinCantidad].every((e) => /stock_a_pedido_sin_imei/.test(e || '')) && !!espaciosOk, JSON.stringify([...ambiguos, conEspacios, androidEsp, sinCantidad]));
  // Revisión de Codex (C2): lo vendido no pasa a pedido (marcándolo ni cambiando el rubro); lo no vendido sí.
  await db.query(`UPDATE public.stock SET cantidad = 0, imeis = '{}' WHERE id = $1`, [real]);
  const vendidoAp = await falla(() => db.query(`UPDATE public.stock SET a_pedido = true WHERE id = $1`, [real]));
  const otroRubro = (await db.query(`INSERT INTO public.stock (nombre, categoria, estado_producto, cantidad, a_pedido) VALUES ('Funda', 'accesorio', 'Nuevo / Sellado', 0, true) RETURNING id`)).rows[0].id;
  await db.query(`INSERT INTO public.venta_items (venta_id, stock_id, nombre, precio_usd) VALUES ($1, $2, 'x', 10)`, [vta, otroRubro]);
  const rubroAIphone = await falla(() => db.query(`UPDATE public.stock SET categoria = 'iphone' WHERE id = $1`, [otroRubro]));
  const libre = await equipo(ctx, { nombre: 'iPhone 17 128GB', modelo: 'iPhone 17', cantidad: 0 });
  const libreAp = await falla(() => db.query(`UPDATE public.stock SET a_pedido = true WHERE id = $1`, [libre]));
  const apSigue = await falla(() => db.query(`UPDATE public.stock SET precio_ars = precio_ars + 1, a_pedido = true WHERE id = $1`, [ap]));
  check('3 (C2) Una ficha ya vendida no pasa a iPhone a pedido (marca o rubro); una sin ventas sí; editar un a pedido sigue andando',
    /IPHONE_VENDIDO_NO_PASA_A_PEDIDO/.test(vendidoAp || '') && /IPHONE_VENDIDO_NO_PASA_A_PEDIDO/.test(rubroAIphone || '') && libreAp === null && apSigue === null,
    JSON.stringify([vendidoAp, rubroAIphone, libreAp, apSigue]));
  const ag = await equipo(ctx, { nombre: 'iPhone 14 128GB', modelo: 'iPhone 14', cantidad: 0 });
  const cat = await rpcAnon(db, `SELECT public.mm_catalogo($1, $2::jsonb, 'im') AS r`, [SECRETO_MM, actor('lautaro')]);
  const enCat = cat.cuerpo.unidades.find((u) => u.id === ap);
  check('3 El catálogo muestra el equipo a pedido (stock 0) marcado "a_pedido" y no muestra el agotado', enCat?.disponibilidad === 'a_pedido' && enCat.unidades === 0
    && !cat.cuerpo.unidades.some((u) => u.id === ag), JSON.stringify(cat.cuerpo.unidades));
  const a = await presupuesto(ctx, { conversacion: conv(), unidades: [ap], canjes: [], pago: null });
  check('3 Un presupuesto de un equipo a pedido se crea con el precio vigente del CRM y queda marcado a pedido', a.c?.status === 200 && a.p.disponibilidad[0] === 'a_pedido'
    && a.s.cuerpo.resumen.items[0].precioContado === R(1500 * DOLAR), JSON.stringify(a.c));
  const pub = (await db.query(`SELECT public.mm__presupuesto_publico(p) AS r FROM public.mm_presupuestos p WHERE id = $1`, [a.p.id])).rows[0].r;
  check('3 Lo público dice que está sujeto a confirmación de disponibilidad y plazo (nunca entrega inmediata)', pub.aPedido === true && /confirmación de disponibilidad y plazo/.test(pub.avisoAPedido)
    && pub.equipos[0].disponibilidad === 'a_pedido', JSON.stringify(pub));
  const ago = await simular(ctx, { conversacion: conv(), unidades: [ag], canjes: [], pago: null });
  check('3 Un agotado que no está a pedido no se presupuesta: 409 UNIDAD_INVALIDA', ago.status === 409 && codigo(ago) === 'UNIDAD_INVALIDA', JSON.stringify(ago));
  const vend = await equipo(ctx, { nombre: 'iPhone 12', modelo: 'iPhone 12' });
  await db.query(`UPDATE public.stock SET estado_inventario = 'vendido' WHERE id = $1`, [vend]);
  const sv = await simular(ctx, { conversacion: conv(), unidades: [vend], canjes: [], pago: null });
  check('3 Un equipo vendido tampoco: 409 UNIDAD_INVALIDA', codigo(sv) === 'UNIDAD_INVALIDA', JSON.stringify(sv));
}

// ── 4 · Historial de precios (decisión 2.1) y cambios durante la creación ─────────
{
  const ctx = await base();
  const { db } = ctx;
  const n1 = await equipo(ctx);
  const viejo = await presupuesto(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: null });
  const s = await simular(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: null });
  // Un empleado del stock (usuario autorizado del CRM web, no admin comercial) cambia el precio.
  const e = await falla(() => comoWeb(db, 'authenticated', 'empleado@prueba.invalid', () => db.query(`UPDATE public.stock SET precio_ars = $1 WHERE id = $2`, [1100 * 1200, n1])));
  const h = (await db.query(`SELECT * FROM public.stock_precios_historial WHERE stock_id = $1 ORDER BY id`, [n1])).rows;
  check('4 Un empleado del stock cambia el precio y queda registrado: producto, anterior, nuevo, usuario y fecha',
    e === null && h.length === 2 && h[1].usuario === 'empleado@prueba.invalid' && Number(h[1].precio_usd_anterior) === 1000 && Number(h[1].precio_usd_nuevo) === 1100
    && h[1].producto === 'iPhone 15 128GB Negro' && h[1].cambiado_en && h[0].precio_ars_anterior === null, JSON.stringify([e, h]));
  const sinCambio = (await falla(() => db.query(`UPDATE public.stock SET cantidad = 2 WHERE id = $1`, [n1]))) === null
    && (await db.query(`SELECT count(*)::int n FROM public.stock_precios_historial WHERE stock_id = $1`, [n1])).rows[0].n === 2;
  check('4 Cambiar otra cosa (cantidad) no deja historial de precio', sinCambio);
  const borrar = await falla(() => db.query(`DELETE FROM public.stock_precios_historial`));
  const verAnon = await falla(() => comoAnon(db, () => db.query(`SELECT * FROM public.stock_precios_historial`)));
  check('4 El historial de precios no se borra, y anon no lo lee', /no se edita ni se borra/.test(borrar || '') && verAnon !== null, JSON.stringify([borrar, verAnon]));
  const lista = await comoWeb(db, 'authenticated', 'empleado@prueba.invalid', async () => (await db.query(`SELECT public.stock_precios_historial_listar($1) AS r`, [n1])).rows[0].r);
  check('4 El CRM web lo lista (del más nuevo al más viejo)', lista.length === 2 && lista[0].nuevo.usd === 1100 && lista[0].usuario === 'empleado@prueba.invalid', JSON.stringify(lista));
  const c = await crearCon(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: null, huella: s.cuerpo.resumen.huella });
  check('4 Cambio de precio entre simular y crear: 409 PRECIO_CAMBIO con el precio nuevo; no se guarda', codigo(c) === 'PRECIO_CAMBIO' && c.cuerpo.resumen.items[0].precioUsd === 1100
    && (await db.query(`SELECT count(*)::int n FROM public.mm_presupuestos`)).rows[0].n === 1, JSON.stringify(c));
  const guardado = await leer(ctx, viejo.p.id);
  check('4 El presupuesto ya guardado conserva su importe original (el cambio de precio no lo toca)', guardado.cuerpo.presupuesto.totalAPagar === R(1000 * DOLAR), JSON.stringify(guardado));
  const s2 = await simular(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: null });
  await comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`UPDATE public.configuracion SET valor = '1600' WHERE clave = 'ref_blue'`));
  const c2 = await crearCon(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: null, huella: s2.cuerpo.resumen.huella });
  check('4 Cambio de cotización entre simular y crear: PRECIO_CAMBIO con el dólar nuevo', codigo(c2) === 'PRECIO_CAMBIO' && c2.cuerpo.resumen.cotizacion.valor === 1600, JSON.stringify(c2));
  const s3 = await simular(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: { metodo: 'bancarizada', cuotas: 6 } });
  await db.query(`UPDATE public.configuracion SET valor = $1 WHERE clave = 'pagos_config'`, [JSON.stringify({ ...PAGOS, otros: { cuotas: [{ n: 6, coef: 1.2, mostrar: true }] } })]);
  const c3 = await crearCon(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: { metodo: 'bancarizada', cuotas: 6 }, huella: s3.cuerpo.resumen.huella });
  check('4 Financiación cambiada entre simular y crear: PRECIO_CAMBIO', codigo(c3) === 'PRECIO_CAMBIO', JSON.stringify(c3));
  const p9 = await simular(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: { metodo: 'bancarizada', cuotas: 3 } });
  check('4 Un plan que ya no está visible: 400 PAGO_INVALIDO', p9.status === 400 && codigo(p9) === 'PAGO_INVALIDO', JSON.stringify(p9));
  const pm = await simular(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: { metodo: 'cripto', cuotas: 1 } });
  check('4 Un método inexistente: 400 PAGO_INVALIDO', codigo(pm) === 'PAGO_INVALIDO', JSON.stringify(pm));
  await db.query(`UPDATE public.configuracion SET valor = 'roto' WHERE clave = 'pagos_config'`);
  const pr = await simular(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: null });
  check('4 Financiación ilegible en el CRM: 503 NO_DISPONIBLE (nunca se cotiza con un error de carga)', pr.status === 503, JSON.stringify(pr));
}

// ── 5 · Canjes: sin referencia, dentro, en el límite, sobre el umbral, igual y mayor al precio ──
{
  const ctx = await base();
  const { db } = ctx;
  await ventaReferencia(ctx, 600);
  const n1 = await equipo(ctx);
  const sinRef = await canje(ctx, { valor: 200, equipo: { estadoEstetico: 'Bueno', bateria: 70 } });
  const dentro = await canje(ctx, { valor: 300 });
  const limite = await canje(ctx, { valor: 450 });       // 75 % de 600: justo en el límite
  const sobre = await canje(ctx, { valor: 451 });
  check('5 Los canjes quedan: sin referencia aceptado, dentro y en el límite aceptados, sobre el umbral pendiente',
    sinRef.estado === 'aceptada' && sinRef.referencia === null && dentro.estado === 'aceptada' && limite.estado === 'aceptada' && sobre.estado === 'pendiente',
    JSON.stringify([sinRef.estado, dentro.estado, limite.estado, sobre.estado]));
  const a = await presupuesto(ctx, { conversacion: conv(), unidades: [n1], canjes: [{ canjeId: sinRef.id, version: 1 }, { canjeId: dentro.id, version: 1 }], pago: null });
  const r = a.s.cuerpo.resumen;
  check('5 Con dos canjes aceptados: total = subtotal − canjes (en centavos), vigente, cada canje con su valor en pesos y dólares',
    a.c.status === 200 && a.p.estado === 'vigente' && r.totalAPagar === R(1000 * DOLAR) - 500 * DOLAR && r.canjes[0].valorPesos === 200 * DOLAR && r.canjes[1].valorUsd === 300,
    JSON.stringify(r));
  const rent = a.c.cuerpo.rentabilidad;
  check('5 Rentabilidad: el canje entra como parte de lo cobrado (precio = dinero + canjes), no como gasto',
    rent.canjes === 500 && Math.abs(rent.precio - (rent.dinero + 500)) < 0.01 && Math.abs(rent.dinero - 500) < 0.01 && rent.componentes.find((c) => c.concepto === 'costo_producto').monto === 700,
    JSON.stringify(rent));
  const reuso = await simular(ctx, { conversacion: conv(), unidades: [n1], canjes: [{ canjeId: dentro.id, version: 1 }], pago: null });
  check('5 Una versión de canje ya usada en otro presupuesto: 409 CANJE_EN_OTRO_PRESUPUESTO, SIN el número (puede ser de otro vendedor)', codigo(reuso) === 'CANJE_EN_OTRO_PRESUPUESTO' && !reuso.cuerpo.error.includes(String(a.p.numero)) && /otro presupuesto/.test(reuso.cuerpo.error), JSON.stringify(reuso));
  const b = await presupuesto(ctx, { conversacion: conv(), unidades: [n1], canjes: [{ canjeId: limite.id, version: 1 }], pago: null });
  check('5 Canje justo en el límite: vigente', b.p?.estado === 'vigente', JSON.stringify(b.c));
  const c = await presupuesto(ctx, { conversacion: conv(), unidades: [n1], canjes: [{ canjeId: sobre.id, version: 1 }], pago: null });
  check('5 Canje sobre el umbral: queda borrador_pendiente y no se puede mandar (CANJE_PENDIENTE)', c.p?.estado === 'borrador_pendiente' && c.s.cuerpo.resumen.quedara === 'borrador_pendiente'
    && codigo(await preparar(ctx, c.p.id)) === 'CANJE_PENDIENTE', JSON.stringify(c.c));
  const otraConv = await canje(ctx, { valor: 100, chat: 2 });
  const oc = await simular(ctx, { conversacion: conv(), unidades: [n1], canjes: [{ canjeId: otraConv.id, version: 1 }], pago: null });
  check('5 Un canje de otra conversación: 400 CANJE_INVALIDO', codigo(oc) === 'CANJE_INVALIDO', JSON.stringify(oc));
  const vieja = await simular(ctx, { conversacion: conv(), unidades: [n1], canjes: [{ canjeId: otraConv.id, version: 2 }], pago: null });
  check('5 Pedir una versión que no es la vigente: CANJE_INVALIDO o CANJE_CAMBIADO (nunca se usa)', ['CANJE_INVALIDO', 'CANJE_CAMBIADO'].includes(codigo(vieja)), JSON.stringify(vieja));
  // Igual al precio: sin diferencia, solo contado. Mayor: rechazado con los dos importes.
  const barato = await equipo(ctx, { nombre: 'iPhone 11', modelo: 'iPhone 11', usd: 300 });
  const igual = await canje(ctx, { valor: 300 * 1500 / 100 * 100, moneda: 'ARS', chat: 3, equipo: { estadoEstetico: 'Bueno', bateria: 60 } });
  const ig = await simular(ctx, { conversacion: conv(3), unidades: [barato], canjes: [{ canjeId: igual.id, version: 1 }], pago: null });
  check('5 Canje IGUAL al precio: total 0, solo contado (un intercambio sin diferencia)', ig.status === 200 && ig.cuerpo.resumen.totalAPagar === 0 && ig.cuerpo.resumen.opcionesPago.length === 1, JSON.stringify(ig));
  const ig3 = await simular(ctx, { conversacion: conv(3), unidades: [barato], canjes: [{ canjeId: igual.id, version: 1 }], pago: { metodo: 'bancarizada', cuotas: 3 } });
  check('5 … y con cuotas: 400 PAGO_INVALIDO (no hay saldo que financiar)', codigo(ig3) === 'PAGO_INVALIDO', JSON.stringify(ig3));
  const mayor = await canje(ctx, { valor: 301, chat: 4, equipo: { estadoEstetico: 'Bueno', bateria: 60 } });
  const my = await simular(ctx, { conversacion: conv(4), unidades: [barato], canjes: [{ canjeId: mayor.id, version: 1 }], pago: null });
  check('5 Canje MAYOR al precio: 409 CANJE_MAYOR_AL_PRECIO con los dos importes', codigo(my) === 'CANJE_MAYOR_AL_PRECIO' && /\$ 451\.500,00/.test(my.cuerpo.error) && /\$ 450\.000,00/.test(my.cuerpo.error), JSON.stringify(my));
}

// ── 6 · Autorizaciones: aprobar (MM y web), rechazar, revalorar, configuración, vencido ──
{
  const ctx = await base();
  const { db } = ctx;
  await ventaReferencia(ctx, 600);
  const n1 = await equipo(ctx), n2 = await equipo(ctx), n3 = await equipo(ctx), n4 = await equipo(ctx), n5 = await equipo(ctx);
  const nuevoPend = async (chat) => { const c = await canje(ctx, { valor: 500, chat }); return { c, p: (await presupuesto(ctx, { conversacion: conv(chat), unidades: [n1], canjes: [{ canjeId: c.id, version: 1 }], pago: null })).p }; };
  const A = await nuevoPend(1);
  const yo = await resolver(ctx, A.c.id, 'aprobar', 'lautaro');
  check('6 Un vendedor no aprueba (tampoco el suyo): 403 y el presupuesto sigue en borrador', yo.status === 403 && (await leer(ctx, A.p.id)).cuerpo.presupuesto.estado === 'borrador_pendiente', JSON.stringify(yo));
  const ap = await resolver(ctx, A.c.id, 'aprobar', 'angel');
  check('6 Angel aprueba desde Mood Manager: el presupuesto pasa a vigente', ap.status === 200 && (await leer(ctx, A.p.id)).cuerpo.presupuesto.estado === 'vigente', JSON.stringify(ap));
  const B = await nuevoPend(2);
  const aw = (await db.query(`SELECT * FROM public.autorizaciones WHERE objeto_id = $1`, [B.c.id])).rows[0];
  const web = await falla(() => comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`SELECT public.autorizacion_resolver_web($1, $2, $3, 'aprobar', NULL)`, [aw.id, aw.objeto_version, aw.huella])));
  check('6 Franco aprueba desde el CRM web: también pasa a vigente', web === null && (await leer(ctx, B.p.id)).cuerpo.presupuesto.estado === 'vigente', web);
  const C = await nuevoPend(3);
  await resolver(ctx, C.c.id, 'rechazar', 'franco');
  check('6 Rechazo: el presupuesto queda canje_rechazado y no se manda', (await leer(ctx, C.p.id)).cuerpo.presupuesto.estado === 'canje_rechazado' && codigo(await preparar(ctx, C.p.id)) === 'NO_VIGENTE');
  // Revalorar un canje usado: el presupuesto queda desactualizado (y la autorización vieja no se hereda).
  const rv = await rpcAnon(db, `SELECT public.mm_canje_revalorar($1, $2::jsonb, $3::uuid, 'im', $4::uuid, $5::jsonb) AS r`, [SECRETO_MM, actor('lautaro'), uuid(), A.c.id,
    JSON.stringify({ versionBase: 1, valor: 520, moneda: 'USD', motivo: 'otro valor', equipo: { modelo: ctx.modelo, capacidad: ctx.cap, estadoEstetico: 'Excelente', estadoFuncional: 'Funciona todo', bateria: 90 } })]);
  check('6 Revalorar un canje de un presupuesto vigente: el presupuesto queda desactualizado', rv.status === 200 && (await leer(ctx, A.p.id)).cuerpo.presupuesto.estado === 'desactualizado'
    && codigo(await preparar(ctx, A.p.id)) === 'NO_VIGENTE', JSON.stringify(rv));
  // Cambio de configuración con un borrador esperando: desactualizado y su pedido anulado; uno vigente conserva lo suyo.
  const D = await nuevoPend(4);
  const cfg = (await db.query(`SELECT version FROM public.canje_configuracion WHERE marca = 'im'`)).rows[0].version;
  const ec = await falla(() => comoWeb(db, 'authenticated', 'angel@prueba.invalid', () => db.query(`SELECT public.canje_configuracion_cambiar('im', 80, 30, $1)`, [cfg])));
  const audD = (await db.query(`SELECT estado, anulada_motivo FROM public.autorizaciones WHERE objeto_id = $1`, [D.c.id])).rows[0];
  check('6 Cambio de configuración: el borrador que esperaba queda desactualizado y su pedido anulado; el vigente (B) sigue vigente',
    ec === null && (await leer(ctx, D.p.id)).cuerpo.presupuesto.estado === 'desactualizado' && audD.estado === 'anulada' && (await leer(ctx, B.p.id)).cuerpo.presupuesto.estado === 'vigente',
    JSON.stringify([ec, audD]));
  const viejoCfg = await canje(ctx, { valor: 100, chat: 5, equipo: { estadoEstetico: 'Bueno', bateria: 50 } });
  const cfg2 = (await db.query(`SELECT version FROM public.canje_configuracion WHERE marca = 'im'`)).rows[0].version;
  await comoWeb(db, 'authenticated', 'angel@prueba.invalid', () => db.query(`SELECT public.canje_configuracion_cambiar('im', 70, 30, $1)`, [cfg2]));
  const dsc = await simular(ctx, { conversacion: conv(5), unidades: [n2], canjes: [{ canjeId: viejoCfg.id, version: 1 }], pago: null });
  check('6 Un canje evaluado con la configuración anterior: 409 CANJE_DESACTUALIZADO', codigo(dsc) === 'CANJE_DESACTUALIZADO', JSON.stringify(dsc));
  // Un borrador vencido: su autorización ya no se resuelve (se anula) y la recuperación lo marca vencido.
  const E = await nuevoPend(6);
  await sinTrigger(db, 'mm_presupuestos', () => db.query(`UPDATE public.mm_presupuestos SET vence_en = now() - interval '1 minute', creado_en = now() - interval '3 days' WHERE id = $1`, [E.p.id]));
  const rvenc = await resolver(ctx, E.c.id, 'aprobar', 'angel');
  const autE = (await db.query(`SELECT estado FROM public.autorizaciones WHERE objeto_id = $1`, [E.c.id])).rows[0];
  check('6 Aprobar el canje de un borrador vencido: AUTORIZACION_DESACTUALIZADA y el pedido queda anulado', codigo(rvenc) === 'AUTORIZACION_DESACTUALIZADA' && autE.estado === 'anulada', JSON.stringify([rvenc, autE]));
  const F = await nuevoPend(7);
  await sinTrigger(db, 'mm_presupuestos', () => db.query(`UPDATE public.mm_presupuestos SET vence_en = now() - interval '1 minute', creado_en = now() - interval '3 days' WHERE id = $1`, [F.p.id]));
  const rec = await recuperar(ctx);
  check('6 La recuperación marca vencido el borrador y anula su pedido de autorización', rec.cuerpo.borradores >= 1 && (await leer(ctx, F.p.id)).cuerpo.presupuesto.estado === 'vencido'
    && (await db.query(`SELECT estado FROM public.autorizaciones WHERE objeto_id = $1`, [F.c.id])).rows[0].estado === 'anulada', JSON.stringify(rec));
  // Un vigente vencido: se informa vencido y no se manda; su link deja de andar.
  const G = (await presupuesto(ctx, { conversacion: conv(8), unidades: [n3], canjes: [], pago: null })).p;
  const tokG = (await db.query(`SELECT token FROM public.mm_presupuestos WHERE id = $1`, [G.id])).rows[0].token;
  await sinTrigger(db, 'mm_presupuestos', () => db.query(`UPDATE public.mm_presupuestos SET vence_en = now() - interval '1 minute', creado_en = now() - interval '3 days' WHERE id = $1`, [G.id]));
  const lg = await leer(ctx, G.id);
  const tg = (await comoAnon(db, () => db.query(`SELECT public.mm_presupuesto_por_token($1) AS r`, [tokG]))).rows[0].r;
  check('6 Presupuesto vencido: se informa vencido, NO_VIGENTE al mandar, sin token y su link público no devuelve nada',
    lg.cuerpo.presupuesto.estado === 'vencido' && lg.cuerpo.presupuesto.token === null && codigo(await preparar(ctx, G.id)) === 'NO_VIGENTE' && tg === null, JSON.stringify([lg, tg]));
}

// ── 7 · Permisos, marca y protección de datos internos ────────────────────────────
{
  const ctx = await base();
  const { db } = ctx;
  const n1 = await equipo(ctx, { costo: 777.77 });
  await ventaReferencia(ctx, 600);
  const cj = await canje(ctx, { valor: 300 });
  const a = await presupuesto(ctx, { conversacion: conv(), unidades: [n1], canjes: [{ canjeId: cj.id, version: 1 }], pago: null });
  const deAngel = await presupuesto(ctx, { conversacion: conv(9), unidades: [n1], canjes: [], pago: null }, 'angel');
  check('7 Un vendedor no lee el presupuesto de otro (404 NO_EXISTE); el admin lee todos los de su marca',
    codigo(await leer(ctx, deAngel.p.id)) === 'NO_EXISTE' && (await leer(ctx, a.p.id, 'franco')).status === 200);
  const pf = await leer(ctx, a.p.id, 'parfum', 'parfum');
  const pfm = await leer(ctx, a.p.id, 'parfum', 'im');
  check('7 Otra marca: no lo ve (NO_EXISTE con su marca; MARCA_INCORRECTA si pide la ajena)', codigo(pf) === 'NO_EXISTE' && codigo(pfm) === 'MARCA_INCORRECTA', JSON.stringify([pf, pfm]));
  const otraMarca = await simular(ctx, { conversacion: conv(), unidades: [n1], canjes: [], pago: null }, 'parfum', 'parfum');
  check('7 Una vendedora de Parfum no presupuesta un iPhone de iPhone Mood (la conversación es de otra marca o el equipo no es de su marca)',
    ['MARCA_INCORRECTA', 'UNIDAD_INVALIDA'].includes(codigo(otraMarca)), JSON.stringify(otraMarca));
  const pub = (await db.query(`SELECT public.mm__presupuesto_publico(p) AS r FROM public.mm_presupuestos p WHERE id = $1`, [a.p.id])).rows[0].r;
  const tok = (await db.query(`SELECT token FROM public.mm_presupuestos WHERE id = $1`, [a.p.id])).rows[0].token;
  const porToken = (await comoAnon(db, () => db.query(`SELECT public.mm_presupuesto_por_token($1) AS r`, [tok]))).rows[0].r;
  // Sin las fechas: sus milisegundos (".206000Z") pueden contener cualquier número.
  const crudo = JSON.stringify([pub, porToken]).replace(/"\d{4}-\d\d-\d\dT[^"]*"/g, '""');
  check('7 Lo público (y la página por token) no lleva costo (777.77), rentabilidad, referencia (600), umbral, vendedor, ids internos ni chat',
    !/777|rentab|referencia|umbral|Lautaro|vendedor|conversacion|c1_|canjeId|"id"|token|huella|Cliente Secreto|600/.test(crudo) && porToken?.numero === a.p.numero, crudo);
  const interno = JSON.stringify(await leer(ctx, a.p.id)).replace(/"\d{4}-\d\d-\d\dT[^"]*"/g, '""');   // sin las fechas (sus milisegundos)
  check('7 Lo que lee Mood Manager de un presupuesto tampoco trae costos ni rentabilidad (solo la simulación y la creación)', !/777|rentab|costo/.test(interno), interno);
  const malTok = (await comoAnon(db, () => db.query(`SELECT public.mm_presupuesto_por_token($1) AS r`, ['zz' + tok.slice(2)]))).rows[0].r;
  check('7 Un token que no existe: nada (sin decir por qué)', malTok === null);
  const tabla = await falla(() => comoAnon(db, () => db.query(`SELECT * FROM public.mm_presupuestos`)));
  const tablaW = await falla(() => comoWeb(db, 'authenticated', 'angel@prueba.invalid', () => db.query(`SELECT * FROM public.mm_presupuestos`)));
  check('7 Las tablas de presupuestos no se leen directo ni con anon ni con authenticated', tabla !== null && tablaW !== null, JSON.stringify([tabla, tablaW]));
  const edit = await falla(() => db.query(`UPDATE public.mm_presupuestos SET pago = '{}'::jsonb WHERE id = $1`, [a.p.id]));
  const del = await falla(() => db.query(`DELETE FROM public.mm_presupuestos WHERE id = $1`, [a.p.id]));
  check('7 Lo guardado de un presupuesto no se edita ni se borra', /no se edita/.test(edit || '') && /no se borran/.test(del || ''), JSON.stringify([edit, del]));
  await db.query(`UPDATE public.comercial_usuarios SET activo = false WHERE mm_usuario_id = $1`, ['U-1000000000000003']);
  const rev = await falla(() => leer(ctx, a.p.id));
  check('7 Un vendedor dado de baja ya no lee ni presupuesta (NO_AUTORIZADO)', /NO_AUTORIZADO/.test(rev || ''), rev);
}

// ── 8 · C13: historial por chat y general, con cursor; sin otra marca ni repetidos ──
{
  const ctx = await base();
  const { db } = ctx;
  const n1 = await equipo(ctx);
  for (let i = 0; i < 55; i++) await presupuesto(ctx, { conversacion: conv(i % 2 ? 1 : 2), unidades: [n1], canjes: [], pago: null });
  await presupuesto(ctx, { conversacion: conv(1), unidades: [n1], canjes: [], pago: null }, 'angel');
  const vistos = []; let sig = null; let paginas = 0;
  do {
    const r = await listar(ctx, sig ? { antesEn: sig.antesEn, antesId: sig.antesId } : {});
    vistos.push(...r.cuerpo.presupuestos.map((p) => p.id)); sig = r.cuerpo.siguiente; paginas++;
    if (paginas === 1) { for (let i = 0; i < 3; i++) await presupuesto(ctx, { conversacion: conv(1), unidades: [n1], canjes: [], pago: null }); }
  } while (sig && paginas < 10);
  check('8 Historial general del vendedor: 2 páginas de 50, sin repetidos ni salteados aunque se creen presupuestos en el medio; sin los del admin',
    paginas === 2 && vistos.length === 55 && new Set(vistos).size === 55, JSON.stringify([paginas, vistos.length]));
  const porChat = await listar(ctx, { ref: ref(1) });
  check('8 Por chat: solo los de ese chat (27 + 3 = 30), del más nuevo al más viejo', porChat.cuerpo.presupuestos.every((p) => p.conversacionRef === ref(1))
    && porChat.cuerpo.presupuestos.length === 30 && porChat.cuerpo.presupuestos[0].creadoEn >= porChat.cuerpo.presupuestos.at(-1).creadoEn, JSON.stringify(porChat.cuerpo.presupuestos.length));
  const admin = await listar(ctx, { ref: ref(1) }, 'angel');
  check('8 El admin ve también los de los vendedores', admin.cuerpo.presupuestos.length === 31, JSON.stringify(admin.cuerpo.presupuestos.length));
  const pf = await listar(ctx, {}, 'parfum', 'parfum');
  check('8 Otra marca no ve ninguno', pf.status === 200 && pf.cuerpo.presupuestos.length === 0, JSON.stringify(pf));
  const medio = await listar(ctx, { antesEn: '2026-01-01T00:00:00Z' });
  check('8 Cursor a medias: 400 DATOS_INVALIDOS', codigo(medio) === 'DATOS_INVALIDOS', JSON.stringify(medio));
  const est = await listar(ctx, { estado: 'vencido' });
  check('8 Filtro por estado (el informado)', est.status === 200 && est.cuerpo.presupuestos.length === 0, JSON.stringify(est));
}

// ── 9 · C9: envío confirmado, fallido, incierto, repeticiones, reenvío y recuperación ──
{
  const ctx = await base();
  const { db } = ctx;
  await ventaReferencia(ctx, 600);
  const n1 = await equipo(ctx);
  const cj = await canje(ctx, { valor: 500 });
  const a = await presupuesto(ctx, { conversacion: conv(), unidades: [n1], canjes: [{ canjeId: cj.id, version: 1 }], pago: null });
  await resolver(ctx, cj.id, 'aprobar', 'angel');
  const op1 = uuid();
  const pr = await preparar(ctx, a.p.id, { reenviar: false }, op1);
  const d = pr.cuerpo?.despacho;
  check('9 Preparar: intento 1, permiso de despacho (solo para el servidor), presupuesto reclamado y lo público para el mensaje',
    pr.status === 200 && d?.intento === 1 && /^[0-9a-f]{64}$/.test(d.token) && pr.cuerpo.presupuesto.envio === 'reclamado' && pr.cuerpo.publico?.numero === a.p.numero && !('rentabilidad' in pr.cuerpo.publico),
    JSON.stringify(pr));
  const guardado = (await db.query(`SELECT token_sha256 FROM public.mm_despachos WHERE id = $1`, [d.id])).rows[0].token_sha256;
  check('9 El token del permiso no se guarda (solo su huella)', guardado !== d.token && guardado === crypto.createHash('sha256').update(d.token).digest('hex'));
  const rcEnCurso = await reconciliar(ctx, op1);
  check('9 Mientras tanto, la operación de la app está en curso', rcEnCurso.cuerpo?.estado === 'en_curso', JSON.stringify(rcEnCurso));
  const repP = await preparar(ctx, a.p.id, { reenviar: false }, op1);
  check('9 Repetir el preparar con el mismo id: OPERACION_EN_CURSO (no crea otro intento)', codigo(repP) === 'OPERACION_EN_CURSO'
    && (await db.query(`SELECT count(*)::int n FROM public.mm_envio_intentos`)).rows[0].n === 1, JSON.stringify(repP));
  const otroP = await preparar(ctx, a.p.id, { reenviar: false });
  check('9 Otro envío mientras tanto: ENVIO_EN_CURSO', codigo(otroP) === 'ENVIO_EN_CURSO', JSON.stringify(otroP));
  const malTok = await consumir(ctx, d, 'lautaro', 'f'.repeat(64));
  const ajeno = await consumir(ctx, d, 'angel');
  check('9 Consumir con otro token o desde otro usuario: DESPACHO_INVALIDO, sin cambiar nada', codigo(malTok) === 'DESPACHO_INVALIDO' && codigo(ajeno) === 'DESPACHO_INVALIDO'
    && (await db.query(`SELECT consumido_en, anulado_en FROM public.mm_despachos WHERE id = $1`, [d.id])).rows[0].consumido_en === null, JSON.stringify([malTok, ajeno]));
  const cs = await consumir(ctx, d);
  const autC = (await db.query(`SELECT estado FROM public.autorizaciones WHERE objeto_id = $1`, [cj.id])).rows[0].estado;
  check('9 Consumir el permiso: ok, con 30 s para iniciar; la autorización del canje queda consumida', cs.status === 200 && cs.cuerpo.iniciarDentroDeSegundos === 30 && autC === 'consumida', JSON.stringify([cs, autC]));
  const cs2 = await consumir(ctx, d);
  check('9 Consumirlo otra vez: DESPACHO_INVALIDO (un solo uso), sin anular nada', codigo(cs2) === 'DESPACHO_INVALIDO'
    && (await db.query(`SELECT anulado_en FROM public.mm_despachos WHERE id = $1`, [d.id])).rows[0].anulado_en === null, JSON.stringify(cs2));
  const sinRef = await marcar(ctx, d, 'enviado', null);
  check('9 Anotar "enviado" sin la referencia del mensaje: 400', sinRef.status === 400, JSON.stringify(sinRef));
  const mk = await marcar(ctx, d, 'enviado', 'wamid.prueba-1');
  check('9 Anotar enviado: el presupuesto queda enviado, pudo llegar, intento 1; la operación de la app queda hecha con ese resultado',
    mk.status === 200 && mk.cuerpo.envio.estado === 'enviado' && mk.cuerpo.presupuesto.envio === 'enviado' && mk.cuerpo.presupuesto.pudoLlegar === true && mk.cuerpo.operacionId === op1
    && (await reconciliar(ctx, op1)).cuerpo.estado === 'hecha', JSON.stringify(mk));
  const repOp = await preparar(ctx, a.p.id, { reenviar: false }, op1);
  check('9 Repetir el envío con el mismo id después: devuelve lo guardado (enviado), nunca vuelve a mandar', repOp.status === 200 && repOp.cuerpo.envio?.estado === 'enviado'
    && (await db.query(`SELECT count(*)::int n FROM public.mm_envio_intentos`)).rows[0].n === 1, JSON.stringify(repOp));
  const tarde = await marcar(ctx, d, 'fallido');
  check('9 Una anotación tardía no pisa nada: YA_ANOTADO', codigo(tarde) === 'YA_ANOTADO' && tarde.cuerpo.envio.estado === 'enviado', JSON.stringify(tarde));
  const ya = await preparar(ctx, a.p.id, { reenviar: false });
  check('9 Mandarlo otra vez sin "Reenviar": YA_ENVIADO', codigo(ya) === 'YA_ENVIADO', JSON.stringify(ya));
  const viejoBase = await preparar(ctx, a.p.id, { reenviar: true, intentoBase: 0 });
  check('9 Reenviar sobre un intento que no es el último: ENVIO_CAMBIADO', codigo(viejoBase) === 'ENVIO_CAMBIADO', JSON.stringify(viejoBase));
  const pronto = await preparar(ctx, a.p.id, { reenviar: true, intentoBase: 1 });
  check('9 Reenviar antes de que cierre la ventana del permiso anterior: ENVIO_EN_CURSO', codigo(pronto) === 'ENVIO_EN_CURSO', JSON.stringify(pronto));
  await db.query(`UPDATE public.mm_despachos SET consumido_en = now() - interval '2 minutes' WHERE id = $1`, [d.id]);
  const re = await preparar(ctx, a.p.id, { reenviar: true, intentoBase: 1 });
  check('9 Reenvío a propósito (después de la ventana): intento 2', re.status === 200 && re.cuerpo.despacho.intento === 2, JSON.stringify(re));
  await consumir(ctx, re.cuerpo.despacho);
  const fa = await marcar(ctx, re.cuerpo.despacho, 'fallido');
  check('9 Envío fallido: el presupuesto queda fallido pero pudo llegar sigue (el intento 1 llegó)', fa.cuerpo.presupuesto.envio === 'fallido' && fa.cuerpo.presupuesto.pudoLlegar === true, JSON.stringify(fa));
  const sinRe = await preparar(ctx, a.p.id, { reenviar: false });
  check('9 Después de un fallido con un intento anterior que llegó: sin "Reenviar" da ENVIO_INCIERTO', codigo(sinRe) === 'ENVIO_INCIERTO', JSON.stringify(sinRe));

  // Incierto: consumido y sin anotar → a los 10 minutos queda incierto (nunca se reintenta solo).
  const b = (await presupuesto(ctx, { conversacion: conv(2), unidades: [n1], canjes: [], pago: null })).p;
  const opB = uuid();
  const pb = await preparar(ctx, b.id, { reenviar: false }, opB);
  await consumir(ctx, pb.cuerpo.despacho);
  await db.query(`UPDATE public.mm_despachos SET consumido_en = now() - interval '11 minutes' WHERE id = $1`, [pb.cuerpo.despacho.id]);
  const rec = await recuperar(ctx);
  const lb = await leer(ctx, b.id);
  check('9 Consumido sin anotar pasados 10 minutos: la recuperación lo deja incierto (pudo llegar) y la operación hecha con incierto',
    rec.cuerpo.envios === 1 && lb.cuerpo.presupuesto.envio === 'incierto' && lb.cuerpo.presupuesto.pudoLlegar === true && (await reconciliar(ctx, opB)).cuerpo.estado === 'hecha'
    && (await db.query(`SELECT count(*)::int n FROM public.mm_envio_intentos WHERE presupuesto_id = $1`, [b.id])).rows[0].n === 1, JSON.stringify([rec, lb]));
  const tardeB = await marcar(ctx, pb.cuerpo.despacho, 'enviado', 'wamid.tarde');
  check('9 La anotación que llega después de la recuperación no pisa el incierto', codigo(tardeB) === 'YA_ANOTADO' && (await leer(ctx, b.id)).cuerpo.presupuesto.envio === 'incierto', JSON.stringify(tardeB));
  check('9 Un incierto no se manda sin "Reenviar" (ENVIO_INCIERTO)', codigo(await preparar(ctx, b.id, { reenviar: false })) === 'ENVIO_INCIERTO');
  // Permiso sin consumir que vence: no salió nada (fallido) y la operación queda hecha.
  const c = (await presupuesto(ctx, { conversacion: conv(3), unidades: [n1], canjes: [], pago: null })).p;
  const opC = uuid();
  const pc = await preparar(ctx, c.id, { reenviar: false }, opC);
  await db.query(`UPDATE public.mm_despachos SET vence_en = now() - interval '1 second' WHERE id = $1`, [pc.cuerpo.despacho.id]);
  const csTarde = await consumir(ctx, pc.cuerpo.despacho);
  const lc = await leer(ctx, c.id);
  check('9 Consumir un permiso vencido: NO_SALIO; el intento queda no_salio, el presupuesto fallido y la operación hecha con fallido',
    codigo(csTarde) === 'NO_SALIO' && lc.cuerpo.presupuesto.envio === 'fallido' && lc.cuerpo.presupuesto.pudoLlegar === false && (await reconciliar(ctx, opC)).cuerpo.estado === 'hecha'
    && (await db.query(`SELECT estado FROM public.mm_envio_intentos WHERE presupuesto_id = $1`, [c.id])).rows[0].estado === 'no_salio', JSON.stringify([csTarde, lc]));
  const rcC = await preparar(ctx, c.id, { reenviar: false }, opC);
  check('9 Repetir esa operación devuelve el fallido guardado (la app puede mandar con un id nuevo)', rcC.cuerpo?.envio?.estado === 'fallido', JSON.stringify(rcC));
  const nuevoC = await preparar(ctx, c.id, { reenviar: false });
  check('9 … y con un id nuevo se puede mandar (no salió nada antes)', nuevoC.status === 200 && nuevoC.cuerpo.despacho.intento === 2, JSON.stringify(nuevoC));
  // Sin consumir y vencido: la recuperación lo anula sin que nadie lo consuma.
  const e = (await presupuesto(ctx, { conversacion: conv(4), unidades: [n1], canjes: [], pago: null })).p;
  const pe = await preparar(ctx, e.id);
  await db.query(`UPDATE public.mm_despachos SET vence_en = now() - interval '1 second' WHERE id = $1`, [pe.cuerpo.despacho.id]);
  await recuperar(ctx);
  check('9 Permiso vencido sin consumir: la recuperación lo anula (fallido) y ya no se puede consumir', (await leer(ctx, e.id)).cuerpo.presupuesto.envio === 'fallido'
    && codigo(await consumir(ctx, pe.cuerpo.despacho)) === 'DESPACHO_INVALIDO');
  // Cambió algo entre preparar y consumir (el canje se revalora): no sale.
  const cj2 = await canje(ctx, { valor: 100, chat: 5, equipo: { estadoEstetico: 'Bueno', bateria: 55 } });
  const f = (await presupuesto(ctx, { conversacion: conv(5), unidades: [n1], canjes: [{ canjeId: cj2.id, version: 1 }], pago: null })).p;
  const pf = await preparar(ctx, f.id);
  await rpcAnon(db, `SELECT public.mm_canje_revalorar($1, $2::jsonb, $3::uuid, 'im', $4::uuid, $5::jsonb) AS r`, [SECRETO_MM, actor('lautaro'), uuid(), cj2.id,
    JSON.stringify({ versionBase: 1, valor: 90, moneda: 'USD', motivo: 'ajuste', equipo: { modelo: ctx.modelo, capacidad: ctx.cap, estadoEstetico: 'Bueno', estadoFuncional: 'Funciona todo', bateria: 55 } })]);
  const cf = await consumir(ctx, pf.cuerpo.despacho);
  check('9 Revalorar el canje entre preparar y consumir: NO_SALIO (el último control lo frena)', codigo(cf) === 'NO_SALIO' && cf.cuerpo.motivo === 'NO_VIGENTE', JSON.stringify(cf));
  // Revocar los permisos entre preparar y consumir: no sale.
  const g = (await presupuesto(ctx, { conversacion: conv(6), unidades: [n1], canjes: [], pago: null })).p;
  const pg = await preparar(ctx, g.id);
  await db.query(`UPDATE public.comercial_usuarios SET marcas = '{parfum}' WHERE mm_usuario_id = 'U-1000000000000003'`);
  const cg = await consumir(ctx, pg.cuerpo.despacho);
  check('9 Sacarle la marca al vendedor entre preparar y consumir: NO_SALIO', codigo(cg) === 'NO_SALIO' && cg.cuerpo.motivo === 'NO_AUTORIZADO', JSON.stringify(cg));
}

// ── 10 · Revisión de Codex del bloque D ─────────────────────────────────────────
{
  const ctx = await base();
  const { db } = ctx;
  await ventaReferencia(ctx, 600);
  const n1 = await equipo(ctx), n2 = await equipo(ctx), n3 = await equipo(ctx), n4 = await equipo(ctx);
  const estado = async (id) => (await leer(ctx, id)).cuerpo.presupuesto.estado;
  const cfgVersion = async () => (await db.query(`SELECT version FROM public.canje_configuracion WHERE marca = 'im'`)).rows[0].version;
  // H1 (a): bajar el umbral deja desactualizado un VIGENTE con un canje aceptado que ahora pediría autorización.
  const c400 = await canje(ctx, { valor: 400, chat: 21 });            // 66,7 % de 600: aceptado con el umbral de 75
  const c250 = await canje(ctx, { valor: 250, chat: 22 });            // 41,7 %: sigue aceptado con 60
  const V1 = (await presupuesto(ctx, { conversacion: conv(21), unidades: [n1], canjes: [{ canjeId: c400.id, version: 1 }], pago: null })).p;
  const V2 = (await presupuesto(ctx, { conversacion: conv(22), unidades: [n2], canjes: [{ canjeId: c250.id, version: 1 }], pago: null })).p;
  const e0 = [await estado(V1.id), await estado(V2.id)];
  const cv = await cfgVersion();
  await comoWeb(db, 'authenticated', 'angel@prueba.invalid', () => db.query(`SELECT public.canje_configuracion_cambiar('im', 60, 30, $1)`, [cv]));
  const tokV1 = (await db.query(`SELECT token FROM public.mm_presupuestos WHERE id = $1`, [V1.id])).rows[0].token;
  const pubV1 = (await comoAnon(db, () => db.query(`SELECT public.mm_presupuesto_por_token($1) AS r`, [tokV1]))).rows[0].r;
  check('10 H1 Bajar el umbral: el vigente con un canje aceptado que ahora lo supera queda desactualizado (sin link); el que sigue dentro, vigente',
    e0.join() === 'vigente,vigente' && await estado(V1.id) === 'desactualizado' && pubV1 === null && await estado(V2.id) === 'vigente' && codigo(await preparar(ctx, V1.id)) === 'NO_VIGENTE',
    JSON.stringify([e0, await estado(V1.id), await estado(V2.id)]));
  // H1 (b): un presupuesto con dos canjes (uno esperando autorización): si el otro se revalora, el pedido pendiente se anula.
  const cp = await canje(ctx, { valor: 500, chat: 23 });               // 83 %: pide autorización
  const co = await canje(ctx, { valor: 200, chat: 23 });
  const B2 = (await presupuesto(ctx, { conversacion: conv(23), unidades: [n3], canjes: [{ canjeId: cp.id, version: 1 }, { canjeId: co.id, version: 1 }], pago: null })).p;
  const eB = await estado(B2.id);
  await rpcAnon(db, `SELECT public.mm_canje_revalorar($1, $2::jsonb, $3::uuid, 'im', $4::uuid, $5::jsonb) AS r`, [SECRETO_MM, actor('lautaro'), uuid(), co.id,
    JSON.stringify({ versionBase: 1, valor: 210, moneda: 'USD', motivo: 'otro valor', equipo: { modelo: ctx.modelo, capacidad: ctx.cap, estadoEstetico: 'Excelente', estadoFuncional: 'Funciona todo', bateria: 90 } })]);
  const autCp = (await db.query(`SELECT estado FROM public.autorizaciones WHERE objeto_id = $1`, [cp.id])).rows[0];
  check('10 H1 Dos canjes, uno esperando: revalorar el otro deja el presupuesto desactualizado y anula el pedido de autorización pendiente',
    eB === 'borrador_pendiente' && await estado(B2.id) === 'desactualizado' && autCp?.estado === 'anulada', JSON.stringify([eB, autCp]));
  // H1 (c): un pedido que quedó pendiente con el presupuesto ya no mandable no se resuelve (se anula).
  const cq = await canje(ctx, { valor: 500, chat: 24 });
  const Q = (await presupuesto(ctx, { conversacion: conv(24), unidades: [n4], canjes: [{ canjeId: cq.id, version: 1 }], pago: null })).p;
  await sinTrigger(db, 'mm_presupuestos', () => db.query(`UPDATE public.mm_presupuestos SET estado = 'anulado' WHERE id = $1`, [Q.id]));
  const rq = await resolver(ctx, cq.id, 'aprobar', 'angel');
  const autQ = (await db.query(`SELECT estado FROM public.autorizaciones WHERE objeto_id = $1`, [cq.id])).rows[0];
  check('10 H1 Aprobar el canje de un presupuesto anulado: AUTORIZACION_DESACTUALIZADA y el pedido queda anulado', codigo(rq) === 'AUTORIZACION_DESACTUALIZADA' && autQ.estado === 'anulada', JSON.stringify([rq, autQ]));
  // M6: lo público del canje dice solo modelo, capacidad e importe (sin estado ni batería).
  const n5 = await equipo(ctx);
  const c300 = await canje(ctx, { valor: 300, chat: 25 });
  const P5 = (await presupuesto(ctx, { conversacion: conv(25), unidades: [n5], canjes: [{ canjeId: c300.id, version: 1 }], pago: null })).p;
  const pub5 = (await db.query(`SELECT public.mm__presupuesto_publico(p) AS r FROM public.mm_presupuestos p WHERE id = $1`, [P5.id])).rows[0].r;
  check('10 M6 Lo público del canje: solo el importe (sin modelo, capacidad, estado ni batería del equipo del cliente)',
    pub5.canjes.length === 1 && JSON.stringify(Object.keys(pub5.canjes[0])) === '["valorPesos"]' && pub5.canjes[0].valorPesos > 0, JSON.stringify(pub5.canjes));
  // M1: cambiar los días de validez entre la simulación y la creación obliga a revisar el resumen.
  const n6 = await equipo(ctx);
  const s6 = await simular(ctx, { conversacion: conv(26), unidades: [n6], canjes: [], pago: null });
  await db.query(`UPDATE public.mm_presupuesto_config SET dias_validez = 5 WHERE marca = 'im'`);
  const c6 = await crearCon(ctx, { conversacion: conv(26), unidades: [n6], canjes: [], pago: null, huella: s6.cuerpo.resumen.huella });
  await db.query(`UPDATE public.mm_presupuesto_config SET dias_validez = 2 WHERE marca = 'im'`);
  check('10 M1 Cambiar los días de validez después de simular: PRECIO_CAMBIO al crear (no se guarda con otra vigencia)', codigo(c6) === 'PRECIO_CAMBIO', JSON.stringify(c6).slice(0, 300));
  // M9: un "canjes" que no es una lista se rechaza con un 400 (no rompe la función).
  const c9 = await crearCon(ctx, { conversacion: conv(26), unidades: [n6], canjes: 'x', pago: null, huella: 'a'.repeat(64) });
  check('10 M9 Crear con "canjes" que no es una lista: 400 (sin error de la base)', c9?.status === 400, JSON.stringify(c9));
  // L2: la marca "a pedido" con unidades en stock es entrega inmediata.
  const n7 = await equipo(ctx, { aPedido: true, cantidad: 2 });
  const s7 = await simular(ctx, { conversacion: conv(27), unidades: [n7], canjes: [], pago: null });
  const cat7 = (await db.query(`SELECT public.mm__unidad(s, 1500, NULL) AS r FROM public.stock s WHERE id = $1`, [n7])).rows[0].r;
  check('10 L2 Un equipo marcado "a pedido" pero con unidades: entrega inmediata (en el presupuesto y en el catálogo)',
    s7.cuerpo.resumen.items[0].disponibilidad === 'inmediata' && cat7.disponibilidad === 'inmediata', JSON.stringify([s7.cuerpo.resumen.items[0], cat7.disponibilidad]));
  // M8: el historial registra un precio cambiado por otro disparador y fecha la escritura efectiva; un cambio sin precio no registra nada.
  const h0 = (await db.query(`SELECT count(*)::int n FROM public.stock_precios_historial WHERE stock_id = $1`, [n7])).rows[0].n;
  await db.query(`UPDATE public.stock SET color = 'Azul' WHERE id = $1`, [n7]);
  const h1 = (await db.query(`SELECT count(*)::int n FROM public.stock_precios_historial WHERE stock_id = $1`, [n7])).rows[0].n;
  await db.exec(`CREATE FUNCTION public.t_sube() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.color = 'Rojo' THEN NEW.precio_ars := NEW.precio_ars + 1200; END IF; RETURN NEW; END $$;
                 CREATE TRIGGER a_sube BEFORE UPDATE ON public.stock FOR EACH ROW EXECUTE FUNCTION public.t_sube();`);
  await db.query(`UPDATE public.stock SET color = 'Rojo' WHERE id = $1`, [n7]);
  await db.exec(`DROP TRIGGER a_sube ON public.stock; DROP FUNCTION public.t_sube();`);
  const h2 = (await db.query(`SELECT precio_ars_anterior a, precio_ars_nuevo n, cambiado_en IS NOT NULL f FROM public.stock_precios_historial WHERE stock_id = $1 ORDER BY id DESC LIMIT 1`, [n7])).rows[0];
  check('10 M8 Cambiar solo el color no registra precio; un precio cambiado por otro disparador SÍ queda en el historial (con su fecha)',
    h1 === h0 && Number(h2.n) - Number(h2.a) === 1200 && h2.f === true, JSON.stringify([h0, h1, h2]));
  // M5: anotar el resultado cuando el usuario perdió la marca a mitad del envío: queda anotado, pero no se le devuelve el presupuesto.
  const n8 = await equipo(ctx);
  const P8 = (await presupuesto(ctx, { conversacion: conv(28), unidades: [n8], canjes: [], pago: null })).p;
  const pr8 = await preparar(ctx, P8.id);
  const d8 = pr8.cuerpo.despacho;
  const cs8 = await consumir(ctx, d8);
  await db.query(`UPDATE public.comercial_usuarios SET marcas = '{parfum}' WHERE nombre = 'Lautaro'`);
  const m8 = await marcar(ctx, d8, 'enviado', 'wamid.prueba8');
  const m8b = await marcar(ctx, d8, 'enviado', 'wamid.prueba8');
  await db.query(`UPDATE public.comercial_usuarios SET marcas = '{im}' WHERE nombre = 'Lautaro'`);
  const reg8 = (await db.query(`SELECT d.anotado_en IS NOT NULL a, p.envio FROM public.mm_despachos d JOIN public.mm_presupuestos p ON p.id = d.presupuesto_id WHERE d.id = $1`, [d8.id])).rows[0];
  check('10 M5 Usuario sin la marca al anotar: el envío queda anotado como enviado, pero recibe 403 sin el presupuesto (también al repetir)',
    cs8.status === 200 && m8.status === 403 && m8.cuerpo.anotado === true && !('presupuesto' in m8.cuerpo) && m8b.status === 403 && !('presupuesto' in m8b.cuerpo)
    && reg8.a === true && reg8.envio === 'enviado', JSON.stringify([m8, m8b, reg8]));
  // M5 (vuelta 2): sin acceso y con el permiso SIN consumir, no dice "anotado" (no hay desenlace registrado).
  const n10 = await equipo(ctx);
  const P10 = (await presupuesto(ctx, { conversacion: conv(30), unidades: [n10], canjes: [], pago: null })).p;
  const d10 = (await preparar(ctx, P10.id)).cuerpo.despacho;
  await db.query(`UPDATE public.comercial_usuarios SET marcas = '{parfum}' WHERE nombre = 'Lautaro'`);
  const m10 = await marcar(ctx, d10, 'enviado', 'wamid.prueba10');
  await db.query(`UPDATE public.comercial_usuarios SET marcas = '{im}' WHERE nombre = 'Lautaro'`);
  check('10 M5 Sin acceso y con el permiso sin consumir: 403 con anotado false (no se registró nada)', m10.status === 403 && m10.cuerpo.anotado === false, JSON.stringify(m10));
  // H3: el plazo del permiso y del presupuesto se miran con la hora efectiva (clock_timestamp), después de los bloqueos.
  const src = (await db.query(`SELECT prosrc FROM pg_proc WHERE proname = 'mm_presupuesto_consumir_despacho'`)).rows[0].prosrc;
  check('10 H3 Consumir mira el vencimiento con clock_timestamp() (no con la hora de inicio de la transacción)', /d\.vence_en <= clock_timestamp\(\)/.test(src) && /p\.vence_en <= clock_timestamp\(\)/.test(src));
  const n9 = await equipo(ctx);
  const P9 = (await presupuesto(ctx, { conversacion: conv(29), unidades: [n9], canjes: [], pago: null })).p;
  const d9 = (await preparar(ctx, P9.id)).cuerpo.despacho;
  await db.query(`UPDATE public.mm_despachos SET vence_en = clock_timestamp() - interval '1 second' WHERE id = $1`, [d9.id]);
  const cs9 = await consumir(ctx, d9);
  check('10 H3 Un permiso vencido no se consume: NO_SALIO y nada sale', codigo(cs9) === 'NO_SALIO', JSON.stringify(cs9));
  // M4: la recuperación toma los bloqueos del lote en el orden común antes de empezar.
  const srcR = (await db.query(`SELECT prosrc FROM pg_proc WHERE proname = 'mm_envios_recuperar'`)).rows[0].prosrc;
  check('10 M4 La recuperación bloquea todos los canjes del lote por id y después la configuración (solo de las marcas del lote), antes de recorrerlo',
    srcR.indexOf('ORDER BY id FOR UPDATE') > 0 && srcR.indexOf('ORDER BY id FOR UPDATE') < srcR.indexOf('FOREACH v_id IN ARRAY v_envios')
    && /canje_configuracion WHERE marca IN \(SELECT marca FROM public\.mm_presupuestos WHERE id = ANY/.test(srcR));
  // Orden común: revalorar (45) y resolver (47) bloquean el presupuesto antes de las autorizaciones.
  const srcRes = (await db.query(`SELECT prosrc FROM pg_proc WHERE proname = 'mm__autorizacion_resolver_nucleo'`)).rows[0].prosrc;
  const srcRev = (await db.query(`SELECT prosrc FROM pg_proc WHERE proname = 'mm_canje_revalorar'`)).rows[0].prosrc;
  check('10 Bloqueos: resolver y revalorar toman el presupuesto ANTES que las autorizaciones',
    srcRes.indexOf('mm__presupuesto_de_version_bloquear') > 0 && srcRes.indexOf('mm__presupuesto_de_version_bloquear') < srcRes.indexOf('FROM public.autorizaciones WHERE id = p_autorizacion_id FOR UPDATE')
    && srcRev.indexOf('mm__presupuesto_de_version_bloquear') > 0 && srcRev.indexOf('mm__presupuesto_de_version_bloquear') < srcRev.indexOf('UPDATE public.autorizaciones'));
}


// ── 11 · Auditoría integral de Codex (los 4 bloques juntos) ─────────────────────
{
  const ctx = await base();
  const { db } = ctx;
  await ventaReferencia(ctx, 600);
  const estado = async (id) => (await leer(ctx, id)).cuerpo.presupuesto.estado;
  const dolar = (v) => comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`UPDATE public.configuracion SET valor = $1 WHERE clave = 'ref_blue'`, [String(v)]));
  const cfgVersion = async () => (await db.query(`SELECT version FROM public.canje_configuracion WHERE marca = 'im'`)).rows[0].version;
  // (3) Un canje en pesos aceptado con un dólar (630.000 = 70 % de 600 USD a 1.500) pasaría el umbral con el de hoy (87,5 % a 1.200).
  const cA = await canje(ctx, { valor: 630000, moneda: 'ARS', chat: 31 });
  const nA = await equipo(ctx);
  await dolar(1200);
  const sA = await simular(ctx, { conversacion: conv(31), unidades: [nA], canjes: [{ canjeId: cA.id, version: 1 }], pago: null });
  await dolar(DOLAR);
  const sA2 = await simular(ctx, { conversacion: conv(31), unidades: [nA], canjes: [{ canjeId: cA.id, version: 1 }], pago: null });
  check('11 Umbral con la cotización del presupuesto: un canje aceptado con otro dólar que hoy pasaría el porcentaje → CANJE_DESACTUALIZADO; con el mismo dólar, sí',
    cA.estado === 'aceptada' && codigo(sA) === 'CANJE_DESACTUALIZADO' && sA2.status === 200, JSON.stringify([cA.estado, sA, sA2.status]));
  // (3) Bajar el umbral compara en centavos, no el porcentaje redondeado: 75,04 % (mostrado 75,0) con umbral 80 → aceptado; bajar a 75 lo invalida.
  { const cvv = await cfgVersion(); await comoWeb(db, 'authenticated', 'angel@prueba.invalid', () => db.query(`SELECT public.canje_configuracion_cambiar('im', 80, 30, $1)`, [cvv])); }
  const c7504 = await canje(ctx, { valor: 450.24, chat: 32 });
  const nB = await equipo(ctx);
  const PB = (await presupuesto(ctx, { conversacion: conv(32), unidades: [nB], canjes: [{ canjeId: c7504.id, version: 1 }], pago: null })).p;
  const eB0 = await estado(PB.id);
  { const cvv = await cfgVersion(); await comoWeb(db, 'authenticated', 'angel@prueba.invalid', () => db.query(`SELECT public.canje_configuracion_cambiar('im', 75, 30, $1)`, [cvv])); }
  check('11 Bajar el umbral de 80 a 75 con un canje de 75,04 % (se muestra 75,0): el presupuesto queda desactualizado (comparación exacta)',
    c7504.estado === 'aceptada' && Number(c7504.porcentaje) === 75 && eB0 === 'vigente' && await estado(PB.id) === 'desactualizado', JSON.stringify([c7504.estado, c7504.porcentaje, eB0, await estado(PB.id)]));
  // usadoEn: un canje ya usado lo dice (el número del presupuesto de ese mismo chat).
  const pubC = (await db.query(`SELECT public.mm__canje_publico(c, v) AS r FROM public.canjes c JOIN public.canje_versiones v ON v.canje_id = c.id AND v.version = c.version_actual WHERE c.id = $1`, [c7504.id])).rows[0].r;
  const pubLibre = (await db.query(`SELECT public.mm__canje_publico(c, v) AS r FROM public.canjes c JOIN public.canje_versiones v ON v.canje_id = c.id AND v.version = c.version_actual WHERE c.id = $1`, [cA.id])).rows[0].r;
  check('11 usadoEn: el canje ya usado dice el número de su presupuesto; uno libre, vacío', pubC.usadoEn === String(PB.numero) && pubLibre.usadoEn === null, JSON.stringify([pubC.usadoEn, PB.numero, pubLibre.usadoEn]));
  // Autorización de un borrador vencido resuelta desde el Panel: devuelve el error como dato y la anulación QUEDA.
  const cV = await canje(ctx, { valor: 500, chat: 33 });            // 83 %: pide autorización
  const nV = await equipo(ctx);
  const PV = (await presupuesto(ctx, { conversacion: conv(33), unidades: [nV], canjes: [{ canjeId: cV.id, version: 1 }], pago: null })).p;
  await sinTrigger(db, 'mm_presupuestos', () => db.query(`UPDATE public.mm_presupuestos SET vence_en = now() - interval '1 minute', creado_en = now() - interval '3 days' WHERE id = $1`, [PV.id]));
  const aV = (await db.query(`SELECT id, huella FROM public.autorizaciones WHERE objeto_id = $1`, [cV.id])).rows[0];
  const rV = (await comoWeb(db, 'authenticated', 'angel@prueba.invalid', () => db.query(`SELECT public.autorizacion_resolver_web($1, 1, $2, 'aprobar') AS r`, [aV.id, aV.huella]))).rows[0].r;
  const eV = (await db.query(`SELECT estado, anulada_motivo FROM public.autorizaciones WHERE id = $1`, [aV.id])).rows[0];
  check('11 Panel: aprobar el canje de un borrador vencido → {ok:false, AUTORIZACION_DESACTUALIZADA} y el pedido queda anulado (no se deshace)',
    rV?.ok === false && rV.codigo === 'AUTORIZACION_DESACTUALIZADA' && eV.estado === 'anulada' && eV.anulada_motivo === 'presupuesto vencido', JSON.stringify([rV, eV]));
  // Orden de bloqueos en los tres recorridos que señaló la auditoría.
  const src = async (f) => (await db.query(`SELECT prosrc FROM pg_proc WHERE oid = $1::regprocedure`, [f])).rows[0].prosrc;
  const cons = await src('public.mm_presupuesto_consumir_despacho(text, jsonb, uuid, text)');
  const recu = await src('public.mm_envios_recuperar(text)');
  const conf = await src('public.canje_configuracion_cambiar(text, integer, integer, integer)');
  check('11 Orden de bloqueos: consumir toma las autorizaciones antes del despacho; recuperar toma presupuestos, autorizaciones y despachos de TODO el lote antes de procesar; cambiar la configuración bloquea presupuestos antes de autorizaciones',
    cons.indexOf('FROM public.autorizaciones a') > 0 && cons.indexOf('FROM public.autorizaciones a') < cons.indexOf('mm_despachos WHERE id = p_despacho_id FOR UPDATE')
    && recu.indexOf('FROM public.mm_presupuestos WHERE id = ANY (v_envios || v_borradores) ORDER BY id FOR UPDATE') > 0
    && recu.indexOf('FROM public.mm_presupuestos WHERE id = ANY (v_envios || v_borradores) ORDER BY id FOR UPDATE') < recu.indexOf('FROM public.autorizaciones a')
    && recu.indexOf('FROM public.autorizaciones a') < recu.indexOf('mm_despachos WHERE presupuesto_id = ANY (v_envios) ORDER BY id FOR UPDATE')
    && recu.indexOf('mm_despachos WHERE presupuesto_id = ANY (v_envios) ORDER BY id FOR UPDATE') < recu.indexOf('FOREACH')
    && conf.indexOf('mm__presupuestos_al_cambiar_config') > 0 && conf.indexOf('mm__presupuestos_al_cambiar_config') < conf.indexOf('UPDATE public.autorizaciones'));
  // Permisos: con los privilegios por defecto de Supabase, service_role no ejecuta ayudantes ni entradas ni lee las tablas.
  const sr = (await db.query(`SELECT has_function_privilege('service_role', 'public.mm__presupuesto_calcular(public.comercial_usuarios, text, jsonb)', 'EXECUTE') a,
      has_function_privilege('service_role', 'public.mm_presupuesto_crear(text, jsonb, uuid, text, jsonb)', 'EXECUTE') b,
      has_table_privilege('service_role', 'public.mm_presupuestos', 'SELECT') c, has_table_privilege('service_role', 'public.canje_versiones', 'UPDATE') d,
      has_sequence_privilege('service_role', 'public.mm_presupuestos_numero_seq', 'USAGE') e, has_sequence_privilege('anon', 'public.mm_presupuestos_numero_seq', 'USAGE') f,
      has_function_privilege('anon', 'public.mm_presupuesto_crear(text, jsonb, uuid, text, jsonb)', 'EXECUTE') g`)).rows[0];
  check('11 Permisos: service_role no ejecuta ayudantes ni entradas, no lee ni escribe las tablas y no usa las secuencias; anon conserva solo sus entradas',
    !sr.a && !sr.b && !sr.c && !sr.d && !sr.e && !sr.f && sr.g, JSON.stringify(sr));
}


// ── 12 · Auditoría integral, vuelta 2 ───────────────────────────────────────────
{
  const ctx = await base();
  const { db } = ctx;
  await ventaReferencia(ctx, 600);
  // El gancho de configuración junta todos los afectados, bloquea presupuestos y después autorizaciones, y recién procesa.
  const g = (await db.query(`SELECT prosrc FROM pg_proc WHERE oid = 'public.mm__presupuestos_al_cambiar_config(text)'::regprocedure`)).rows[0].prosrc;
  const iP = g.indexOf('FROM public.mm_presupuestos WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE'), iA = g.indexOf('ORDER BY a.id FOR UPDATE OF a'), iL = g.indexOf('FOREACH v_id IN ARRAY v_ids');
  check('12 Cambio de configuración: bloquea TODOS los presupuestos afectados, después sus autorizaciones y recién entonces procesa (sin FOR … FOR UPDATE por tramos)',
    iP > 0 && iP < iA && iA < iL && !/LOOP[\s\S]*FOR UPDATE LOOP/.test(g) && !/ORDER BY pr\.id FOR UPDATE LOOP/.test(g));
  // Y sigue funcionando con varios presupuestos: bajar el umbral desactualiza los que corresponde.
  const cfgVersion = async () => (await db.query(`SELECT version FROM public.canje_configuracion WHERE marca = 'im'`)).rows[0].version;
  const ps = [];
  for (const n of [41, 42, 43]) {
    const c = await canje(ctx, { valor: 420, chat: n });                  // 70 %: aceptado con 75
    ps.push((await presupuesto(ctx, { conversacion: conv(n), unidades: [await equipo(ctx)], canjes: [{ canjeId: c.id, version: 1 }], pago: null })).p);
  }
  { const cvv = await cfgVersion(); await comoWeb(db, 'authenticated', 'angel@prueba.invalid', () => db.query(`SELECT public.canje_configuracion_cambiar('im', 60, 30, $1)`, [cvv])); }
  const est = [];
  for (const p of ps) est.push((await leer(ctx, p.id)).cuerpo.presupuesto.estado);
  check('12 Bajar el umbral con varios presupuestos afectados: los tres quedan desactualizados', est.every((e) => e === 'desactualizado'), JSON.stringify(est));
  // usadoEn: si un admin usó el canje de un vendedor en un presupuesto propio, el vendedor ve "otro" (sin el número).
  const cV = await canje(ctx, { valor: 300, chat: 44 }, 'lautaro');
  const PA = (await presupuesto(ctx, { conversacion: conv(44), unidades: [await equipo(ctx)], canjes: [{ canjeId: cV.id, version: 1 }], pago: null }, 'angel')).p;
  const lista = await rpcAnon(db, `SELECT public.mm_canjes_listar($1, $2::jsonb, 'im', $3, NULL) AS r`, [SECRETO_MM, actor('lautaro'), ref(44)]);
  const mio = (lista?.cuerpo?.canjes || []).find((x) => x.id === cV.id);
  check('12 usadoEn: un admin usó el canje del vendedor en un presupuesto propio → el vendedor ve "otro", nunca el número', PA && mio && mio.usadoEn === 'otro' && !JSON.stringify(lista).includes(String(PA.numero)),
    JSON.stringify([PA?.numero, mio?.usadoEn]));
}


// ── 13 · Envío real (entorno aislado §7): el motivo de cada resultado y la aceptación tardía, sin mandar otra vez ──
{
  const ctx = await base();
  const { db } = ctx;
  const n1 = await equipo(ctx);
  const marcarCon = (d, resultado, mref, error, quien = 'lautaro') =>
    rpcAnon(db, `SELECT public.mm_presupuesto_marcar_envio($1, $2::jsonb, $3::uuid, $4, $5, $6, $7) AS r`, [SECRETO_MM, actor(quien), d.id, d.token, resultado, mref, error]);
  const reconc = (d, mref, evidencia = 'respuesta_tardia', quien = 'lautaro', token = d.token) =>
    rpcAnon(db, `SELECT public.mm_presupuesto_reconciliar_envio($1, $2::jsonb, $3::uuid, $4, $5, $6) AS r`, [SECRETO_MM, actor(quien), d.id, token, mref, evidencia]);
  const nuevo = async (chat) => {
    const p = (await presupuesto(ctx, { conversacion: conv(chat), unidades: [n1], canjes: [], pago: null })).p;
    const pr = await preparar(ctx, p.id); await consumir(ctx, pr.cuerpo.despacho);
    return { p, d: pr.cuerpo.despacho };
  };
  // El motivo: un código, nunca texto libre; la app lo lee en envioMotivo.
  const A = await nuevo(31);
  const libre = await marcarCon(A.d, 'fallido', null, 'El cliente Juan no escribió');
  const telefono = await marcarCon(A.d, 'fallido', null, 'cliente5491123456789');
  const cruzado = await marcarCon(A.d, 'enviado', 'wamid.x', 'ventana_cerrada');
  check('13 Un código con forma válida pero fuera de la lista (p. ej. con un teléfono) o de otro resultado: 400', telefono.status === 400 && cruzado.status === 400, JSON.stringify([telefono, cruzado]));
  check('13 Un motivo en texto libre se rechaza (400): solo códigos, nunca datos', libre.status === 400 && (await leer(ctx, A.p.id)).cuerpo.presupuesto.envio === 'reclamado', JSON.stringify(libre));
  const fv = await marcarCon(A.d, 'fallido', null, 'ventana_cerrada');
  check('13 Fallido por la ventana de 24 h: envioMotivo = ventana_cerrada (en la respuesta y al leerlo)', fv.cuerpo.presupuesto.envioMotivo === 'ventana_cerrada'
    && (await leer(ctx, A.p.id)).cuerpo.presupuesto.envioMotivo === 'ventana_cerrada', JSON.stringify(fv));
  const B = await nuevo(32);
  const inc = await marcarCon(B.d, 'incierto', null, 'sin_respuesta');
  check('13 Incierto por tiempo agotado: envioMotivo = sin_respuesta', inc.cuerpo.presupuesto.envio === 'incierto' && inc.cuerpo.presupuesto.envioMotivo === 'sin_respuesta', JSON.stringify(inc));
  const C = await nuevo(33);
  const ok1 = await marcarCon(C.d, 'enviado', 'wamid.c', null);
  check('13 Enviado sin motivo: envioMotivo null', ok1.cuerpo.presupuesto.envio === 'enviado' && ok1.cuerpo.presupuesto.envioMotivo === null, JSON.stringify(ok1.cuerpo.presupuesto));
  // La recuperación también deja un código.
  const D = await nuevo(34);
  await db.query(`UPDATE public.mm_despachos SET consumido_en = now() - interval '11 minutes' WHERE id = $1`, [D.d.id]);
  await recuperar(ctx);
  check('13 Recuperado sin anotar: incierto con envioMotivo = sin_anotacion', (await leer(ctx, D.p.id)).cuerpo.presupuesto.envioMotivo === 'sin_anotacion');
  const pE = (await presupuesto(ctx, { conversacion: conv(35), unidades: [n1], canjes: [], pago: null })).p;
  const prE = await preparar(ctx, pE.id);
  await db.query(`UPDATE public.mm_despachos SET vence_en = now() - interval '1 second' WHERE id = $1`, [prE.cuerpo.despacho.id]);
  await recuperar(ctx);
  check('13 Permiso vencido sin usar: fallido con envioMotivo = permiso_vencido', (await leer(ctx, pE.id)).cuerpo.presupuesto.envioMotivo === 'permiso_vencido');

  // Aceptación tardía: incierto → enviado, sin otro intento ni otro mensaje.
  const intentos = async (id) => (await db.query(`SELECT count(*)::int n FROM public.mm_envio_intentos WHERE presupuesto_id = $1`, [id])).rows[0].n;
  const malTok = await reconc(B.d, 'wamid.tarde', 'respuesta_tardia', 'lautaro', 'f'.repeat(64));
  const ajeno = await reconc(B.d, 'wamid.tarde', 'respuesta_tardia', 'angel');
  const malEv = await reconc(B.d, 'wamid.tarde', 'me_parece');
  const sinRef = await reconc(B.d, '  ');
  check('13 Reconciliar con otro token, desde otro usuario, con otra evidencia o sin referencia: no cambia nada',
    codigo(malTok) === 'DESPACHO_INVALIDO' && codigo(ajeno) === 'DESPACHO_INVALIDO' && malEv.status === 400 && sinRef.status === 400
    && (await leer(ctx, B.p.id)).cuerpo.presupuesto.envio === 'incierto', JSON.stringify([malTok, ajeno, malEv, sinRef]));
  const rc = await reconc(B.d, 'wamid.tarde');
  const lB = (await leer(ctx, B.p.id)).cuerpo.presupuesto;
  check('13 Incierto que Meta aceptó tarde: queda ENVIADO (respuesta_tardia), con su referencia, sin otro intento', rc.status === 200 && rc.cuerpo.envio.estado === 'enviado'
    && lB.envio === 'enviado' && lB.envioMotivo === 'respuesta_tardia' && lB.pudoLlegar === true && await intentos(B.p.id) === 1
    && (await db.query(`SELECT mensaje_ref FROM public.mm_envio_intentos WHERE presupuesto_id = $1`, [B.p.id])).rows[0].mensaje_ref === 'wamid.tarde', JSON.stringify([rc, lB]));
  const rc2 = await reconc(B.d, 'wamid.tarde');
  const rcOtra = await reconc(B.d, 'wamid.otra');
  check('13 Repetirlo da lo mismo; con otra referencia, NO_RECONCILIABLE con el estado y la referencia que quedaron (para que la Bandeja copie el CRM)', rc2.status === 200 && rc2.cuerpo.envio.estado === 'enviado' && codigo(rcOtra) === 'NO_RECONCILIABLE'
    && rcOtra.cuerpo.envio?.estado === 'enviado' && rcOtra.cuerpo.envio?.mensajeRef === 'wamid.tarde', JSON.stringify([rc2, rcOtra]));
  const rcF = await reconc(A.d, 'wamid.x');
  check('13 Un FALLIDO (seguro que no salió) nunca pasa a enviado: NO_RECONCILIABLE', codigo(rcF) === 'NO_RECONCILIABLE' && (await leer(ctx, A.p.id)).cuerpo.presupuesto.envio === 'fallido', JSON.stringify(rcF));
  const rcIg = await reconc(D.d, 'mid.eco', 'eco_instagram');
  check('13 El eco de Instagram con el link también reconcilia (eco_instagram)', rcIg.status === 200 && (await leer(ctx, D.p.id)).cuerpo.presupuesto.envioMotivo === 'eco_instagram', JSON.stringify(rcIg));
  // Incierto, reenvío a propósito, y DESPUÉS se confirma el viejo: el intento viejo queda enviado, el estado es el del último.
  const F = await nuevo(36);
  await marcarCon(F.d, 'incierto', null, 'sin_respuesta');
  await db.query(`UPDATE public.mm_despachos SET consumido_en = now() - interval '2 minutes' WHERE id = $1`, [F.d.id]);
  const reF = await preparar(ctx, F.p.id, { reenviar: true, intentoBase: 1 });
  await consumir(ctx, reF.cuerpo.despacho);
  await marcarCon(reF.cuerpo.despacho, 'fallido', null, 'rechazado_por_meta');
  const rcViejo = await reconc(F.d, 'wamid.viejo');
  const lF = (await leer(ctx, F.p.id)).cuerpo.presupuesto;
  check('13 Se confirma un intento viejo después de un reenvío: ese intento queda enviado, el presupuesto sigue con el último (fallido) y pudo llegar',
    rcViejo.status === 200 && lF.envio === 'fallido' && lF.intento === 2 && lF.envioMotivo === 'rechazado_por_meta' && lF.pudoLlegar === true
    && (await db.query(`SELECT estado FROM public.mm_envio_intentos WHERE presupuesto_id = $1 AND intento = 1`, [F.p.id])).rows[0].estado === 'enviado', JSON.stringify(lF));
  const priv = await db.query(`SELECT has_function_privilege('anon', 'public.mm_presupuesto_reconciliar_envio(text, jsonb, uuid, text, text, text)', 'EXECUTE') a,
                                      has_function_privilege('authenticated', 'public.mm_presupuesto_reconciliar_envio(text, jsonb, uuid, text, text, text)', 'EXECUTE') b`);
  check('13 Reconciliar: solo anon (con el secreto), nunca authenticated', priv.rows[0].a === true && priv.rows[0].b === false);
}

console.log(`\n${ok} pasan, ${fail} fallan de ${ok + fail}\n`);
process.exit(fail ? 1 : 0);

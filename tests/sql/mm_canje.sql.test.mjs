// Banco de pruebas de db/pendientes/mm_canje.sql (script 45: Plan Canje manual de Mood Manager, C6 + C14 y C16 mínimos)
// contra un Postgres REAL (pglite). Carga el catálogo de modelos (6), el script 44 y el 45, con los privilegios de Supabase.
//
//   cd tests/sql && node mm_canje.sql.test.mjs
//
// Pruebas de aceptación del contrato 1.2 (C6, §6.1, §6.2): ≤ umbral aceptada; = umbral aceptada; > umbral pendiente (y se pide
// autorización); sin referencia y fuera de plazo libres; mismo modelo con otro estado o batería → sin referencia; histórico sin
// estado → estado_sin_registrar; campo de referencia rechazado; estado fuera de la lista → ESTADO_INVALIDO; configuración con
// versiones e historial; un cambio anula autorizaciones sin usar; vendedor no la cambia.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import crypto from 'node:crypto';
import { SQL, ESQUEMA_MINIMO, SECRETO_MM, hashMm, ACTORES, actor, cargarActores, subDe } from './lib/base_mm.mjs';
import fs from 'node:fs';
import { comoWeb as comoRol } from './lib/base_mm.mjs';

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + det}`); };
const falla = async (fn) => { try { await fn(); return null; } catch (e) { return String(e.message || e).slice(0, 300); } };
const uuid = () => crypto.randomUUID();
const ref = (n) => 'c1_' + crypto.createHash('sha256').update(String(n)).digest('hex');
const codigo = (e) => (String(e || '').match(/[A-Z_]{6,}/) || [''])[0];

// Sin el 47, el 45 NUNCA da estado de una venta (decisión 2.3): no hay referencia. Para probar la lógica del umbral, estas
// pruebas simulan la foto del 47 de una venta contemporánea (el estado del equipo vendido tal como se cargó) salvo foto:false.
const FOTO_SIMULADA = `CREATE OR REPLACE FUNCTION public.mm__ventas_usadas(p_modelo TEXT, p_capacidad TEXT)
RETURNS TABLE (precio_cent BIGINT, fecha DATE, cargada TIMESTAMPTZ, venta_id BIGINT, item_id BIGINT, estetico TEXT, funcional TEXT, bateria INTEGER)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $q$
  SELECT round(vi.precio_usd * 100)::BIGINT, v.fecha_venta, v.creado_en, v.id, vi.id, s.estado_producto, s.estado_funcional, s.bateria_pct
    FROM public.venta_items vi JOIN public.ventas v ON v.id = vi.venta_id JOIN public.stock s ON s.id = vi.stock_id
   WHERE lower(COALESCE(s.categoria, '')) = 'iphone' AND s.estado_producto IS DISTINCT FROM 'Nuevo / Sellado'
     AND s.modelo = p_modelo AND s.storage = p_capacidad AND v.estado IS DISTINCT FROM 'anulada' AND COALESCE(vi.es_regalo, FALSE) = FALSE
     AND vi.precio_usd > 0 AND v.fecha_venta IS NOT NULL AND v.fecha_venta <= CURRENT_DATE + 1
$q$;
REVOKE ALL ON FUNCTION public.mm__ventas_usadas(TEXT, TEXT) FROM PUBLIC, anon, authenticated;`;
async function base({ dolar = '1500', foto = true } = {}) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(ESQUEMA_MINIMO);
  await db.exec('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
  await db.exec(SQL('catalogo_modelos_publico.sql'));
  await db.exec(SQL('mm_base.sql'));
  await db.query(`INSERT INTO public.mm_config (clave, valor) VALUES ('rpc_secret_sha256', $1)`, [hashMm(SECRETO_MM)]);
  await cargarActores((s, p) => db.query(s, p));
  if (dolar !== null) await db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', $1)`, [dolar]);
  await db.exec(SQL('mm_canje.sql'));
  if (foto) await db.exec(FOTO_SIMULADA);
  await db.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('angel@prueba.invalid', true), ('franco@prueba.invalid', true), ('empleado@prueba.invalid', true)`);
  const { rows: [m] } = await db.query(`SELECT modelo, capacidades[1] AS cap FROM public.catalogo_modelos_publico WHERE array_length(capacidades,1) > 0 ORDER BY orden, modelo LIMIT 1`);
  return { db, modelo: m.modelo, cap: m.cap };
}
const comoAnon = async (db, fn) => { await db.query('SET ROLE anon'); try { return await fn(); } finally { await db.query('RESET ROLE'); } };
const val = (x) => x.rows[0].r;

// Una venta de un usado con su estado completo (o sin estado: histórico).
async function vender(ctx, o = {}) {
  const { db } = ctx;
  const { rows: [s] } = await db.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, estado_producto, estado_funcional, bateria_pct, costo_usd)
      VALUES ('x', $1, $2, $3, $4, $5, $6, 100) RETURNING id`,
    [o.categoria ?? 'iphone', o.modelo ?? ctx.modelo, o.cap ?? ctx.cap, o.estetico === undefined ? 'Excelente' : o.estetico,
     o.funcional === undefined ? 'Funciona todo' : o.funcional, o.bateria === undefined ? 90 : o.bateria]);
  const { rows: [v] } = await db.query(`INSERT INTO public.ventas (cliente, estado, fecha_venta, creado_en) VALUES ('Cliente Secreto', $1, CASE WHEN $3 THEN NULL ELSE current_date - $2::int END, COALESCE($4::timestamptz, now())) RETURNING id`,
    [o.anulada ? 'anulada' : 'cerrada', o.dias ?? 10, !!o.sinFecha, o.cargada ?? null]);
  await db.query(`INSERT INTO public.venta_items (venta_id, stock_id, nombre, costo_usd, precio_usd, es_regalo) VALUES ($1,$2,'x',100,$3,$4)`, [v.id, s.id, o.precio ?? 600, o.regalo ?? false]);
}
const equipo = (ctx, o = {}) => ({ modelo: ctx.modelo, capacidad: ctx.cap, estadoEstetico: 'Excelente', estadoFuncional: 'Funciona todo', bateria: 90, ...o });
const cuerpoAlta = (ctx, o = {}) => ({ conversacion: { ref: o.ref ?? ref(1), canal: o.canal ?? 'whatsapp' }, equipo: equipo(ctx, o.equipo), valor: o.valor ?? 400, moneda: o.moneda ?? 'USD', ...(o.extra || {}) });
const registrar = (ctx, quien, op, cuerpo, negocio = 'im') => comoAnon(ctx.db, async () =>
  val(await ctx.db.query(`SELECT public.mm_canje_registrar($1, $2::jsonb, $3::uuid, $4, $5::jsonb) AS r`, [SECRETO_MM, actor(quien), op, negocio, JSON.stringify(cuerpo)])));
const revalorar = (ctx, quien, op, id, cuerpo, negocio = 'im') => comoAnon(ctx.db, async () =>
  val(await ctx.db.query(`SELECT public.mm_canje_revalorar($1, $2::jsonb, $3::uuid, $4, $5::uuid, $6::jsonb) AS r`, [SECRETO_MM, actor(quien), op, negocio, id, JSON.stringify(cuerpo)])));
const listar = (ctx, quien, r, negocio = 'im', anterior = null) => comoAnon(ctx.db, async () =>
  val(await ctx.db.query(`SELECT public.mm_canjes_listar($1, $2::jsonb, $3, $4, $5) AS r`, [SECRETO_MM, actor(quien), negocio, r, anterior])));
const config = (ctx, quien, negocio = 'im') => comoAnon(ctx.db, async () => val(await ctx.db.query(`SELECT public.mm_configuracion_canje($1, $2::jsonb, $3) AS r`, [SECRETO_MM, actor(quien), negocio])));
const reconciliar = (ctx, quien, op) => comoAnon(ctx.db, async () => val(await ctx.db.query(`SELECT public.mm_operacion_reconciliar($1, $2::jsonb, $3::uuid, 'im') AS r`, [SECRETO_MM, actor(quien), op])));
const cambiarConfig = (ctx, email, umbral, dias, base) => comoRol(ctx.db, 'authenticated', email, async () =>
  (await ctx.db.query(`SELECT public.canje_configuracion_cambiar('im', $1, $2, $3) AS r`, [umbral, dias, base])).rows[0].r);
const alta = async (ctx, o = {}, quien = 'lautaro') => (await registrar(ctx, quien, uuid(), cuerpoAlta(ctx, o))).cuerpo.canje;
const autorizacionesDe = async (ctx, id) => (await ctx.db.query(`SELECT objeto_version, estado FROM public.autorizaciones WHERE objeto_id = $1 ORDER BY objeto_version`, [id])).rows;

console.log('\n══ Mood Manager: Plan Canje manual (Postgres en WebAssembly) ══\n');

// ── 1 · Corre limpio, dos veces; verificación ─────────────────────────────────
{
  const ctx = await base();
  const e1 = await falla(() => ctx.db.exec(SQL('mm_canje.sql'))), e2 = await falla(() => ctx.db.exec(SQL('mm_canje.sql')));
  check('1 El script 45 corre dos veces más sin romper (idempotente) y no duplica la configuración ni su historial', !e1 && !e2
    && (await ctx.db.query(`SELECT count(*)::int n FROM public.canje_configuracion_historial`)).rows[0].n === 1, `${e1} | ${e2}`);
  const ver = (await ctx.db.exec(SQL('mm_canje.sql'))).at(-1).rows;
  check('1 La verificación da todo ✅', ver.length === 5 && ver.every((r) => r.resultado === '✅'), JSON.stringify(ver));
  const sin44 = new PGlite({ extensions: { pgcrypto } });
  await sin44.exec(ESQUEMA_MINIMO); await sin44.exec(SQL('catalogo_modelos_publico.sql'));
  check('1 Sin el script 44 frena con un mensaje claro', /script 44/.test(await falla(() => sin44.exec(SQL('mm_canje.sql'))) || ''));
  const cols = (await ctx.db.query(`SELECT count(*)::int n FROM public.stock WHERE estado_funcional IS NOT NULL`)).rows[0].n;
  check('1 La columna nueva stock.estado_funcional arranca vacía en todo (los históricos no se completan)', cols === 0);
  check('1 stock.estado_funcional solo acepta valores de la lista', !!(await falla(() => ctx.db.query(`INSERT INTO public.stock (nombre, estado_funcional) VALUES ('x', 'Anda bien')`))));
}

// ── 2 · Referencia y control con el umbral (75 %, en enteros) ────────────────────
{
  const ctx = await base();
  await vender(ctx, { precio: 600, dias: 10 });
  const igual = await alta(ctx, { valor: 450 });
  check('2 Justo en el umbral (450 de 600 = 75 %): aceptada, con referencia, porcentaje 75 y el umbral, los días y la versión que usó',
    igual.estado === 'aceptada' && igual.referencia?.valor === 600 && /^\d{4}-\d{2}-\d{2}$/.test(igual.referencia.fecha) && Number(igual.porcentaje) === 75
    && igual.umbral === 75 && igual.diasReferencia === 30 && igual.configVersion === 1 && igual.sinReferencia === null && igual.autorizacion === null, JSON.stringify(igual));
  const menos = await alta(ctx, { valor: 449.99 });
  check('2 Un centavo menos: aceptada', menos.estado === 'aceptada' && menos.autorizacion === null);
  const mas = await alta(ctx, { valor: 450.01 });
  check('2 Un centavo más: pendiente, con un pedido de autorización', mas.estado === 'pendiente' && mas.autorizacion?.estado === 'pedida', JSON.stringify(mas));
  const quinientos = await alta(ctx, { valor: 500 });
  check('2 El porcentaje que se muestra tiene un decimal (500 de 600 = 83,3; nunca una división entera)', Number(quinientos.porcentaje) === 83.3, JSON.stringify(quinientos.porcentaje));
  const ars = await alta(ctx, { valor: 675000, moneda: 'ARS' }), arsMas = await alta(ctx, { valor: 675000.01, moneda: 'ARS' });
  check('2 En pesos con la ref_blue (675.000 = 450 USD × 1.500): aceptada; un centavo más: pendiente', ars.estado === 'aceptada' && arsMas.estado === 'pendiente', `${ars.estado} ${arsMas.estado}`);
  const pedido = equipo(ctx);
  check('2 La respuesta trae el equipo, el valor y la moneda IGUALES a lo pedido', Object.keys(pedido).length === Object.keys(ars.equipo).length
    && Object.entries(pedido).every(([k, x]) => ars.equipo[k] === x) && ars.valor === 675000 && ars.moneda === 'ARS', JSON.stringify(ars));
  const v = (await ctx.db.query(`SELECT cotizacion, valor_pesos_centavos FROM public.canje_versiones WHERE canje_id = $1`, [igual.id])).rows[0];
  check('2 El canje guarda la cotización con que se pasó a pesos y el equivalente (450 USD → $ 675.000)', Number(v.cotizacion) === 1500 && Number(v.valor_pesos_centavos) === 67500000, JSON.stringify(v));
  const enJson = JSON.stringify(igual);
  check('2 Lo que ve Mood Manager no trae datos de la venta de referencia (cliente, costo, ids)', !/Cliente Secreto|costo|stock_id|venta_id/.test(enJson));
}

// ── 3 · Sin referencia: nunca vendido, otro estado o batería, vencida, histórico ──
{
  const ctx = await base();
  await vender(ctx, { precio: 600, estetico: 'Muy bueno' });
  await vender(ctx, { precio: 600, bateria: 89 });
  await vender(ctx, { precio: 600, funcional: 'Con fallas' });
  const c = await alta(ctx, { valor: 9999 });
  check('3 Mismo modelo y capacidad pero OTRO estado estético, funcional o batería: sin referencia (nunca_vendido), libre y aceptada',
    c.estado === 'aceptada' && c.referencia === null && c.sinReferencia?.motivo === 'nunca_vendido' && c.porcentaje === null && c.autorizacion === null, JSON.stringify(c));
  check('3 … sin referencia igual se informan el umbral, los días y la versión de configuración', c.umbral === 75 && c.diasReferencia === 30 && c.configVersion === 1);
  const ctx2 = await base();
  await vender(ctx2, { precio: 600, dias: 31 });
  const venc = await alta(ctx2, { valor: 9999 });
  check('3 La última venta igual tiene 31 días (más que los 30 configurados): referencia_vencida con la fecha, libre y aceptada',
    venc.estado === 'aceptada' && venc.referencia === null && venc.sinReferencia?.motivo === 'referencia_vencida' && /^\d{4}-\d{2}-\d{2}$/.test(venc.sinReferencia.ultimaVenta || ''), JSON.stringify(venc));
  await vender(ctx2, { precio: 700, dias: 30 });
  const justo = await alta(ctx2, { valor: 525 });
  check('3 Con una venta de hace exactamente 30 días, vale (y es la más nueva: 700)', justo.referencia?.valor === 700 && justo.estado === 'aceptada');
  const ctx3 = await base();
  await vender(ctx3, { precio: 600, funcional: null });
  await vender(ctx3, { precio: 600, bateria: null, estetico: 'Excelente' });
  const hist = await alta(ctx3, { valor: 9999 });
  check('3 Solo hay ventas de ese modelo SIN el estado registrado (históricas): estado_sin_registrar, libre (nunca se inventa el estado)',
    hist.sinReferencia?.motivo === 'estado_sin_registrar' && hist.referencia === null && hist.estado === 'aceptada', JSON.stringify(hist));
  await vender(ctx3, { precio: 600, bateria: 50 });
  const mixto = await alta(ctx3, { valor: 9999 });
  // Revisión integral: mientras haya ventas de ese modelo sin estado verificable, una igual pudo venderse: falta evidencia.
  check('3 Si además hay una venta CON estado distinto, sigue "estado_sin_registrar" (la histórica sin estado pudo ser igual: falta evidencia)', mixto.sinReferencia?.motivo === 'estado_sin_registrar', JSON.stringify(mixto));
}

// ── 4 · Qué ventas cuentan como referencia ─────────────────────────────────────
{
  const ctx = await base();
  await vender(ctx, { precio: 500, dias: 20 });
  await vender(ctx, { precio: 650, dias: 5 });
  await vender(ctx, { precio: 999, dias: 2, anulada: true });
  await vender(ctx, { precio: 999, dias: 1, regalo: true });
  await vender(ctx, { precio: 999, dias: -5 });                       // fecha futura mal tipeada
  await vender(ctx, { precio: 999, dias: 0, estetico: 'Nuevo / Sellado' });
  await vender(ctx, { precio: 999, dias: 0, categoria: 'android' });
  const c = await alta(ctx, { valor: 100 });
  check('4 Gana la venta VÁLIDA más nueva: no cuentan la anulada, la regalada, la de fecha futura, la de un equipo nuevo ni la de otro rubro', c.referencia?.valor === 650, JSON.stringify(c.referencia));
}

// ── 5 · Validación del pedido ─────────────────────────────────────────────────
{
  const ctx = await base();
  const mal = async (cuerpo) => { const r = await registrar(ctx, 'lautaro', uuid(), cuerpo); return `${r.status} ${r.cuerpo.codigo}`; };
  const base5 = cuerpoAlta(ctx);
  const casos = [
    ['trae la referencia', { ...base5, referencia: { valor: 1, fecha: '2026-01-01' } }, '400 CAMPO_NO_PERMITIDO'],
    ['trae sinReferencia', { ...base5, sinReferencia: { motivo: 'nunca_vendido' } }, '400 CAMPO_NO_PERMITIDO'],
    ['trae el porcentaje', { ...base5, porcentaje: 10 }, '400 CAMPO_NO_PERMITIDO'],
    ['estado estético fuera de la lista', cuerpoAlta(ctx, { equipo: { estadoEstetico: 'Impecable' } }), '400 ESTADO_INVALIDO'],
    ['estado funcional fuera de la lista', cuerpoAlta(ctx, { equipo: { estadoFuncional: 'Anda' } }), '400 ESTADO_INVALIDO'],
    ['batería 0', cuerpoAlta(ctx, { equipo: { bateria: 0 } }), '400 ESTADO_INVALIDO'],
    ['batería 101', cuerpoAlta(ctx, { equipo: { bateria: 101 } }), '400 ESTADO_INVALIDO'],
    ['batería con decimales', cuerpoAlta(ctx, { equipo: { bateria: 90.5 } }), '400 ESTADO_INVALIDO'],
    ['batería como texto', cuerpoAlta(ctx, { equipo: { bateria: '90' } }), '400 ESTADO_INVALIDO'],
    ['modelo que no existe', cuerpoAlta(ctx, { equipo: { modelo: 'iPhone 99' } }), '400 DATOS_INVALIDOS'],
    ['capacidad que no es de ese modelo', cuerpoAlta(ctx, { equipo: { capacidad: '3TB' } }), '400 DATOS_INVALIDOS'],
    ['valor con 3 decimales', cuerpoAlta(ctx, { valor: 1.005 }), '400 DATOS_INVALIDOS'],
    ['valor cero', cuerpoAlta(ctx, { valor: 0 }), '400 DATOS_INVALIDOS'],
    ['valor negativo', cuerpoAlta(ctx, { valor: -5 }), '400 DATOS_INVALIDOS'],
    ['valor como texto', cuerpoAlta(ctx, { valor: '400' }), '400 DATOS_INVALIDOS'],
    ['moneda EUR', cuerpoAlta(ctx, { moneda: 'EUR' }), '400 DATOS_INVALIDOS'],
    ['un campo de más (un precio)', { ...base5, precio: 1 }, '400 DATOS_INVALIDOS'],
    ['un campo de más en el equipo', cuerpoAlta(ctx, { equipo: { imei: '123' } }), '400 DATOS_INVALIDOS'],
    ['observaciones de más de 500', { ...base5, observaciones: 'x'.repeat(501) }, '400 DATOS_INVALIDOS'],
    ['chat sin el formato opaco (un teléfono)', cuerpoAlta(ctx, { ref: '5493415550000' }), '400 DATOS_INVALIDOS'],
    ['canal desconocido', cuerpoAlta(ctx, { canal: 'telegram' }), '400 DATOS_INVALIDOS'],
  ];
  const fallos = [];
  for (const [que, cuerpo, esperado] of casos) { const r = await mal(cuerpo); if (r !== esperado) fallos.push(`${que}: ${r} (esperaba ${esperado})`); }
  check(`5 ${casos.length} pedidos mal armados → el código exacto del contrato (CAMPO_NO_PERMITIDO, ESTADO_INVALIDO, DATOS_INVALIDOS)`, fallos.length === 0, fallos.join(' | '));
  check('5 … y ninguno creó un canje', (await ctx.db.query(`SELECT count(*)::int n FROM public.canjes`)).rows[0].n === 0);
  const op = uuid();
  const r1 = await registrar(ctx, 'lautaro', op, { ...base5, referencia: { valor: 1 } });
  const r2 = await registrar(ctx, 'lautaro', op, { ...base5, referencia: { valor: 1 } });
  check('5 El rechazo queda registrado con su operación: repetirlo devuelve el mismo, con el operacionId', r1.cuerpo.operacionId === op && JSON.stringify(r1) === JSON.stringify(r2));
}

// ── 6 · Idempotencia de la escritura real ──────────────────────────────────────
{
  const ctx = await base();
  const op = uuid(), cuerpo = cuerpoAlta(ctx, { valor: 300 });
  const a = await registrar(ctx, 'lautaro', op, cuerpo), b = await registrar(ctx, 'lautaro', op, cuerpo);
  check('6 La misma alta repetida (respuesta perdida): el MISMO canje, una sola fila', a.status === 200 && JSON.stringify(a) === JSON.stringify(b)
    && (await ctx.db.query(`SELECT count(*)::int n FROM public.canjes`)).rows[0].n === 1 && a.cuerpo.operacionId === op);
  const c = await registrar(ctx, 'lautaro', op, cuerpoAlta(ctx, { valor: 301 }));
  check('6 Otro valor con el mismo id: OPERACION_CAMBIADA y sigue habiendo un solo canje', c.cuerpo.codigo === 'OPERACION_CAMBIADA' && (await ctx.db.query(`SELECT count(*)::int n FROM public.canjes`)).rows[0].n === 1);
  check('6 Reconciliar el alta: hecha', (await reconciliar(ctx, 'lautaro', op)).cuerpo.estado === 'hecha');
  const op2 = uuid();
  await reconciliar(ctx, 'lautaro', op2);
  const tarde = await registrar(ctx, 'lautaro', op2, cuerpo);
  check('6 Un alta que llega después de que se reconcilió su id: OPERACION_DESCARTADA, sin canje nuevo', tarde.cuerpo.codigo === 'OPERACION_DESCARTADA' && (await ctx.db.query(`SELECT count(*)::int n FROM public.canjes`)).rows[0].n === 1);
}

// ── 7 · Marcas y conversaciones ───────────────────────────────────────────────
{
  const ctx = await base();
  const p = await registrar(ctx, 'parfum', uuid(), cuerpoAlta(ctx, { ref: ref('m1') }));
  check('7 Una vendedora solo de iM Parfum no registra canjes de iPhone Mood (403 MARCA_INCORRECTA)', p.status === 403 && p.cuerpo.codigo === 'MARCA_INCORRECTA');
  const pf = await registrar(ctx, 'angel', uuid(), cuerpoAlta(ctx, { ref: ref('m2') }), 'parfum');
  check('7 En iM Parfum no hay Plan Canje en 0.3.0: RUBRO_NO_HABILITADO', pf.status === 400 && pf.cuerpo.codigo === 'RUBRO_NO_HABILITADO', JSON.stringify(pf));
  await ctx.db.query(`SELECT public.mm__conversacion($1, 'whatsapp', 'parfum')`, [ref('m3')]);
  const cruz = await registrar(ctx, 'angel', uuid(), cuerpoAlta(ctx, { ref: ref('m3') }));
  check('7 Un chat que es de iM Parfum no se usa para un canje de iPhone Mood (MARCA_INCORRECTA)', cruz.cuerpo.codigo === 'MARCA_INCORRECTA');
  check('7 La configuración se lee solo con una marca propia', (await config(ctx, 'parfum')).cuerpo.codigo === 'MARCA_INCORRECTA');
}

// ── 8 · Cambios de un canje (versiones) ───────────────────────────────────────
{
  const ctx = await base();
  await vender(ctx, { precio: 600 });
  const c = await alta(ctx, { valor: 500 });                          // 83 %: pendiente
  check('8 Alta sobre el umbral: pendiente con autorización pedida', c.estado === 'pendiente' && c.autorizacion?.estado === 'pedida');
  const cambio = { versionBase: 1, equipo: equipo(ctx), valor: 450, moneda: 'USD', motivo: 'El cliente aceptó menos' };
  const viejo = await revalorar(ctx, 'lautaro', uuid(), c.id, { ...cambio, versionBase: 0 });
  check('8 Con una versión base vieja: 409 CANJE_CAMBIADO', viejo.status === 409 && viejo.cuerpo.codigo === 'CANJE_CAMBIADO');
  const sinMotivo = await revalorar(ctx, 'lautaro', uuid(), c.id, { ...cambio, motivo: '  ' });
  check('8 Sin motivo: DATOS_INVALIDOS', sinMotivo.cuerpo.codigo === 'DATOS_INVALIDOS');
  const r = await revalorar(ctx, 'lautaro', uuid(), c.id, cambio);
  check('8 Bajarlo a 450 (75 %): versión 2, evaluada de cero y aceptada', r.status === 200 && r.cuerpo.canje.version === 2 && r.cuerpo.canje.estado === 'aceptada', JSON.stringify(r));
  check('8 La autorización de la versión 1 quedó ANULADA (bajar el valor no hereda nada)', JSON.stringify(await autorizacionesDe(ctx, c.id)) === JSON.stringify([{ objeto_version: 1, estado: 'anulada' }]));
  const sube = await revalorar(ctx, 'lautaro', uuid(), c.id, { ...cambio, versionBase: 2, valor: 460, motivo: 'subió' });
  check('8 Subirlo otra vez: versión 3 pendiente con un pedido NUEVO (nunca reusa uno anterior)', sube.cuerpo.canje.version === 3 && sube.cuerpo.canje.estado === 'pendiente'
    && (await autorizacionesDe(ctx, c.id)).filter((a) => a.estado === 'pedida').length === 1);
  check('8 Las tres versiones siguen guardadas, con su motivo', (await ctx.db.query(`SELECT string_agg(motivo, '|' ORDER BY version) m FROM public.canje_versiones WHERE canje_id = $1`, [c.id])).rows[0].m === '|El cliente aceptó menos|subió');
  const otro = await revalorar(ctx, 'parfum', uuid(), c.id, { ...cambio, versionBase: 3 });
  const otroVend = await (async () => { await ctx.db.query(`INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, rol, marcas, creado_por, actualizado_por) VALUES ('U-5000000000000005','Otro','vendedor',ARRAY['im'],'p','p')`);
    return comoAnon(ctx.db, async () => val(await ctx.db.query(`SELECT public.mm_canje_revalorar($1, '{"mm_usuario_id":"U-5000000000000005"}'::jsonb, $2::uuid, 'im', $3::uuid, $4::jsonb) AS r`, [SECRETO_MM, uuid(), c.id, JSON.stringify({ ...cambio, versionBase: 3 })]))); })();
  check('8 Otro vendedor u otra marca: 404 NO_EXISTE (no se revela que existe)', otro.status === 404 && otro.cuerpo.codigo === 'NO_EXISTE' && otroVend.status === 404);
  const adm = await revalorar(ctx, 'franco', uuid(), c.id, { ...cambio, versionBase: 3, motivo: 'ajuste del admin' });
  check('8 Un admin sí puede cambiar el canje de un vendedor', adm.status === 200 && adm.cuerpo.canje.version === 4);
  check('8 Las versiones no se editan ni se borran; los canjes y autorizaciones tampoco se borran',
    /no se edita/.test(await falla(() => ctx.db.query(`UPDATE public.canje_versiones SET valor_centavos = 1 WHERE canje_id = $1 AND version = 1`, [c.id])) || '')
    && /no se borran/.test(await falla(() => ctx.db.query(`DELETE FROM public.canje_versiones WHERE canje_id = $1`, [c.id])) || '')
    && /no se borran/.test(await falla(() => ctx.db.query(`DELETE FROM public.autorizaciones`)) || '')
    && /no se borran/.test(await falla(() => ctx.db.query(`DELETE FROM public.canjes`)) || ''));
}

// ── 9 · Lista por conversación ────────────────────────────────────────────────
{
  const ctx = await base();
  const a = await alta(ctx, { ref: ref('L'), valor: 100 }, 'lautaro');
  const b = await alta(ctx, { ref: ref('L'), valor: 200 }, 'angel');
  await alta(ctx, { ref: ref('otro chat'), valor: 300 }, 'lautaro');
  await revalorar(ctx, 'lautaro', uuid(), a.id, { versionBase: 1, equipo: equipo(ctx), valor: 150, moneda: 'USD', motivo: 'x' });
  const lv = (await listar(ctx, 'lautaro', ref('L'))).cuerpo.canjes, la = (await listar(ctx, 'franco', ref('L'))).cuerpo.canjes;
  check('9 El vendedor ve SUS canjes de ese chat, en su versión vigente', lv.length === 1 && lv[0].id === a.id && lv[0].version === 2 && lv[0].valor === 150, JSON.stringify(lv));
  check('9 El admin ve todos los de ese chat, del más nuevo al más viejo', la.length === 2 && la[0].id === b.id && la[1].id === a.id);
  const vacia = await listar(ctx, 'lautaro', ref('sin canjes'));
  check('9 Un chat sin canjes: la lista vacía (siempre presente)', vacia.status === 200 && Array.isArray(vacia.cuerpo.canjes) && vacia.cuerpo.canjes.length === 0);
  check('9 Con otra marca: MARCA_INCORRECTA', (await listar(ctx, 'parfum', ref('L'))).cuerpo.codigo === 'MARCA_INCORRECTA');
  // Sal cambiada en Mood Manager (ronda 18): las dos referencias del mismo chat en UNA consulta, con el mismo alcance.
  const n = await alta(ctx, { ref: ref('L nueva'), valor: 120 }, 'lautaro');
  const dos = (await listar(ctx, 'lautaro', ref('L nueva'), 'im', ref('L'))).cuerpo.canjes, dosA = (await listar(ctx, 'franco', ref('L nueva'), 'im', ref('L'))).cuerpo.canjes;
  check('9 Con la referencia anterior: el vendedor ve sus canjes de las dos referencias (y no los del admin), en una sola respuesta',
    dos.length === 2 && dos[0].id === n.id && dos[1].id === a.id, JSON.stringify(dos.map((c) => c.id)));
  check('9 Con la referencia anterior: el admin ve los tres, del más nuevo al más viejo', dosA.length === 3 && dosA[0].id === n.id && dosA[1].id === b.id && dosA[2].id === a.id);
  check('9 Una referencia anterior mal formada o igual a la vigente: DATOS_INVALIDOS (nada a medias)',
    (await listar(ctx, 'lautaro', ref('L nueva'), 'im', 'c1_xx')).cuerpo.codigo === 'DATOS_INVALIDOS'
    && (await listar(ctx, 'lautaro', ref('L'), 'im', ref('L'))).cuerpo.codigo === 'DATOS_INVALIDOS');
}

// ── 9b · "Solo repetir" (ronda 19): nunca crea nada ni reclama la clave ───────────
{
  const ctx = await base();
  const op = uuid();
  const r = await comoAnon(ctx.db, async () => val(await ctx.db.query(`SELECT public.mm_canje_registrar($1, $2::jsonb, $3::uuid, 'im', $4::jsonb, true) AS r`, [SECRETO_MM, actor('lautaro'), op, JSON.stringify(cuerpoAlta(ctx))])));
  const filas = (await ctx.db.query(`SELECT count(*)::int n FROM public.mm_operaciones WHERE operacion_id = $1`, [op])).rows[0].n;
  const canjes = (await ctx.db.query(`SELECT count(*)::int n FROM public.canjes`)).rows[0].n;
  check('9b Solo repetir con un id que nunca se usó: 409 OPERACION_CAMBIADA, sin reclamar la clave ni crear un canje', r.status === 409 && r.cuerpo.codigo === 'OPERACION_CAMBIADA' && r.cuerpo.operacionId === op && filas === 0 && canjes === 0, JSON.stringify(r));
  const op2 = uuid(), cuerpo = cuerpoAlta(ctx);
  const hecho = await registrar(ctx, 'lautaro', op2, cuerpo);
  const rep = await comoAnon(ctx.db, async () => val(await ctx.db.query(`SELECT public.mm_canje_registrar($1, $2::jsonb, $3::uuid, 'im', $4::jsonb, true) AS r`, [SECRETO_MM, actor('lautaro'), op2, JSON.stringify(cuerpo)])));
  const otro = await comoAnon(ctx.db, async () => val(await ctx.db.query(`SELECT public.mm_canje_registrar($1, $2::jsonb, $3::uuid, 'im', $4::jsonb, true) AS r`, [SECRETO_MM, actor('angel'), op2, JSON.stringify(cuerpo)])));
  check('9b Solo repetir un alta hecha devuelve lo guardado; otro actor con ese id no la ve (no tiene fila propia)',
    rep.status === 200 && rep.cuerpo.canje.id === hecho.cuerpo.canje.id && otro.status === 409 && (await ctx.db.query(`SELECT count(*)::int n FROM public.canjes`)).rows[0].n === 1, JSON.stringify([rep.status, otro]));
}

// ── 10 · Configuración: lectura, cambio solo de admins, historial, revalidación ──
{
  const ctx = await base();
  const cf = await config(ctx, 'lautaro');
  check('10 Mood Manager lee la configuración vigente (75 %, 30 días, versión 1, fecha ISO)', cf.status === 200 && cf.cuerpo.configuracion.umbralPorcentaje === 75
    && cf.cuerpo.configuracion.diasReferencia === 30 && cf.cuerpo.configuracion.version === 1 && /Z$/.test(cf.cuerpo.configuracion.actualizadaEn), JSON.stringify(cf));
  await ctx.db.query(`UPDATE public.comercial_usuarios SET auth_email = 'empleado@prueba.invalid', auth_user_id = '${subDe('empleado@prueba.invalid')}', actualizado_por = 'p' WHERE mm_usuario_id = $1`, [ACTORES.lautaro.mm]);
  check('10 Un vendedor (con usuario del CRM web) NO puede cambiarla', codigo(await falla(() => cambiarConfig(ctx, 'empleado@prueba.invalid', 80, 30, 1))) === 'NO_AUTORIZADO');
  check('10 La clave pública tampoco', !!(await falla(() => comoAnon(ctx.db, () => ctx.db.query(`SELECT public.canje_configuracion_cambiar('im', 80, 30, 1)`)))));
  await vender(ctx, { precio: 600 });
  const pend = await alta(ctx, { valor: 500 });                        // pedida, sin usar
  const n = await cambiarConfig(ctx, 'franco@prueba.invalid', 80, 30, 1);
  check('10 Franco la cambia de 75 a 80: versión 2', n === 2);
  const h = (await ctx.db.query(`SELECT umbral_anterior, umbral_nuevo, dias_anterior, dias_nuevo, por, en, version FROM public.canje_configuracion_historial WHERE version = 2`)).rows[0];
  check('10 El historial guarda valor anterior, nuevo, quién, cuándo y la versión', h && h.umbral_anterior === 75 && h.umbral_nuevo === 80 && h.dias_anterior === 30 && h.por === 'franco@prueba.invalid' && h.en && h.version === 2, JSON.stringify(h));
  check('10 La autorización pedida ANTES del cambio (sin usar) quedó anulada', (await autorizacionesDe(ctx, pend.id))[0].estado === 'anulada');
  const nuevo = await alta(ctx, { valor: 480 });
  check('10 Un canje nuevo se evalúa con 80 % (480 de 600 = 80 %: aceptada) y guarda la versión 2', nuevo.estado === 'aceptada' && nuevo.umbral === 80 && nuevo.configVersion === 2);
  check('10 Cambiar con una versión base vieja: CONFIGURACION_CAMBIADA (otro la cambió mientras tanto)', codigo(await falla(() => cambiarConfig(ctx, 'angel@prueba.invalid', 70, 30, 1))) === 'CONFIGURACION_CAMBIADA');
  const n3 = await cambiarConfig(ctx, 'angel@prueba.invalid', 70, 45, 2);
  const cf3 = await config(ctx, 'lautaro');
  check('10 Angel la baja a 70 % y 45 días: versión 3, y Mood Manager lee los números nuevos', n3 === 3 && cf3.cuerpo.configuracion.umbralPorcentaje === 70 && cf3.cuerpo.configuracion.diasReferencia === 45 && cf3.cuerpo.configuracion.version === 3);
  check('10 Fuera de rango (0 %, 101 %, 0 días): DATOS_INVALIDOS', codigo(await falla(() => cambiarConfig(ctx, 'angel@prueba.invalid', 0, 30, 3))) === 'DATOS_INVALIDOS'
    && codigo(await falla(() => cambiarConfig(ctx, 'angel@prueba.invalid', 101, 30, 3))) === 'DATOS_INVALIDOS' && codigo(await falla(() => cambiarConfig(ctx, 'angel@prueba.invalid', 70, 0, 3))) === 'DATOS_INVALIDOS');
}

// ── 11 · Sin cotización: rechazo DEFINITIVO y guardado (ronda 16: un pedido demorado no puede ejecutarse después) ──
{
  const ctx = await base({ dolar: null });
  const op = uuid();
  const r = await registrar(ctx, 'lautaro', op, cuerpoAlta(ctx));
  check('11 Sin ref_blue en el CRM: 503 NO_DISPONIBLE con el operacionId, sin canje y SIN registrar la conversación', r.status === 503 && r.cuerpo.codigo === 'NO_DISPONIBLE' && r.cuerpo.operacionId === op
    && (await ctx.db.query(`SELECT count(*)::int n FROM public.canjes`)).rows[0].n === 0 && (await ctx.db.query(`SELECT count(*)::int n FROM public.mm_conversaciones`)).rows[0].n === 0, JSON.stringify(r));
  check('11 … la operación quedó registrada como hecha (con su rechazo): reconciliar dice hecha', (await reconciliar(ctx, 'lautaro', op)).cuerpo.estado === 'hecha');
  await ctx.db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1500')`);
  const rep = await registrar(ctx, 'lautaro', op, cuerpoAlta(ctx));
  check('11 Cargada la cotización, el MISMO pedido demorado devuelve el mismo rechazo y NO crea el canje', JSON.stringify(rep) === JSON.stringify(r)
    && (await ctx.db.query(`SELECT count(*)::int n FROM public.canjes`)).rows[0].n === 0, JSON.stringify(rep));
  const c = await alta(ctx);
  await ctx.db.query(`UPDATE public.configuracion SET valor = 'abc' WHERE clave = 'ref_blue'`);
  const rv = await revalorar(ctx, 'lautaro', uuid(), c.id, { versionBase: 1, equipo: equipo(ctx), valor: 300, moneda: 'USD', motivo: 'm' });
  check('11 Un cambio sin cotización válida: 503 NO_DISPONIBLE y el canje sigue en la versión 1', rv.status === 503 && rv.cuerpo.codigo === 'NO_DISPONIBLE'
    && (await ctx.db.query(`SELECT version_actual FROM public.canjes WHERE id = $1`, [c.id])).rows[0].version_actual === 1, JSON.stringify(rv));
  const ver = (await ctx.db.exec(SQL('mm_canje.sql'))).at(-1).rows.find((x) => x.id === '45.5');
  check('11 La verificación 45.5 avisa ❌ si la cotización no es válida', ver && ver.resultado === '❌', JSON.stringify(ver));
}

// ── 13 · Redondeo y números grandes (ronda 16) ────────────────────────────────
{
  // Cotización con decimales: la referencia en pesos se redondea al centavo ANTES de comparar.
  // 600 USD × 999,99996 = $ 599.999,976 → 59.999.998 centavos. 75 % → hasta 44.999.998,5 → 44.999.998 entra; 44.999.999 no.
  const ctx = await base({ dolar: '999.99996' });
  await vender(ctx, { precio: 600 });
  const dentro = await alta(ctx, { valor: 449999.98, moneda: 'ARS' }), fuera = await alta(ctx, { valor: 449999.99, moneda: 'ARS' });
  check('13 Cotización 999,99996: $ 449.999,98 aceptada; un centavo más, pendiente', dentro.estado === 'aceptada' && fuera.estado === 'pendiente', `${dentro.estado} ${fuera.estado}`);
  const usd = await alta(ctx, { valor: 450 }), usdMas = await alta(ctx, { valor: 450.01 });
  check('13 En dólares con esa cotización: 450 USD (→ $ 449.999,98) aceptada; 450,01 pendiente', usd.estado === 'aceptada' && usdMas.estado === 'pendiente', `${usd.estado} ${usdMas.estado}`);
  const g = (await ctx.db.query(`SELECT valor_pesos_centavos FROM public.canje_versiones WHERE canje_id = $1`, [usd.id])).rows[0];
  check('13 El equivalente en pesos se guarda en centavos enteros (450 USD → 44.999.998)', Number(g.valor_pesos_centavos) === 44999998, JSON.stringify(g));
  const ctx2 = await base();
  await vender(ctx2, { precio: 0.01 });
  const enorme = await alta(ctx2, { valor: 99999999, moneda: 'ARS' });
  check('13 Una referencia mínima (0,01 USD) contra un valor enorme: sin desborde; pendiente con el porcentaje completo', enorme.estado === 'pendiente' && Number(enorme.porcentaje) > 1e6, JSON.stringify(enorme));
}

// ── 14 · Qué ventas cuentan: fechas, desempate, sellado (un solo criterio, ronda 16) ──
{
  const ctx = await base();
  await vender(ctx, { precio: 700, dias: -1 });
  const manana = await alta(ctx, { valor: 100 });
  check('14 Una venta con fecha de MAÑANA (zona horaria) cuenta como referencia', manana.referencia?.valor === 700, JSON.stringify(manana));
  const ctx2 = await base();
  await vender(ctx2, { precio: 700, dias: -2 });
  await vender(ctx2, { precio: 700, sinFecha: true });
  const raras = await alta(ctx2, { valor: 100 });
  check('14 Ventas con fecha de pasado mañana o SIN fecha no cuentan: nunca_vendido', raras.referencia === null && raras.sinReferencia?.motivo === 'nunca_vendido', JSON.stringify(raras));
  const ctx3 = await base();
  await vender(ctx3, { precio: 700, sinFecha: true, estetico: null, funcional: null, bateria: null });
  const hist = await alta(ctx3, { valor: 100 });
  check('14 Un histórico sin estado pero también SIN fecha queda fuera del mismo criterio: nunca_vendido (no estado_sin_registrar)', hist.sinReferencia?.motivo === 'nunca_vendido', JSON.stringify(hist));
  const ctx4 = await base();
  await vender(ctx4, { precio: 700, dias: 3, cargada: '2026-01-01T12:00:00Z' });
  await vender(ctx4, { precio: 650, dias: 3, cargada: '2025-12-01T12:00:00Z' });
  const emp = await alta(ctx4, { valor: 100 });
  check('14 Dos ventas el mismo día: gana la cargada más tarde (aunque tenga un id menor)', emp.referencia?.valor === 700, JSON.stringify(emp));
  const ctx5 = await base();
  await vender(ctx5, { precio: 900, estetico: 'Nuevo / Sellado' });
  const sell = await alta(ctx5, { valor: 9999, equipo: { estadoEstetico: 'Nuevo / Sellado' } });
  check('14 Un pedido "Nuevo / Sellado" nunca tiene referencia (aunque se hayan vendido sellados): nunca_vendido, libre', sell.referencia === null && sell.sinReferencia?.motivo === 'nunca_vendido' && sell.estado === 'aceptada', JSON.stringify(sell));
}

// ── 16 · Dominio monetario completo (ronda 17) ─────────────────────────────────
{
  // El caso que distingue redondear ANTES de comparar: referencia USD 100 a 999,99996 = $ 99.999,996 → $ 100.000,00.
  // Oferta $ 75.000: con el redondeo es exactamente el 75 % (aceptada); sin redondear, superaba el umbral.
  const ctx = await base({ dolar: '999.99996' });
  await vender(ctx, { precio: 100 });
  const justo = await alta(ctx, { valor: 75000, moneda: 'ARS' });
  check('16 Referencia USD 100 a 999,99996 y oferta $ 75.000: aceptada (la referencia se redondea a $ 100.000 antes de comparar)', justo.estado === 'aceptada' && Number(justo.porcentaje) === 75, JSON.stringify(justo));
  const ctx2 = await base({ dolar: '999999999' });
  await vender(ctx2, { precio: 600 });
  const r = await registrar(ctx2, 'lautaro', uuid(), cuerpoAlta(ctx2, { valor: 999999999999 }));
  check('16 El valor y la cotización más grandes admitidos (USD 999.999.999.999 a 999.999.999) no desbordan: pendiente, sin error', r.status === 200 && r.cuerpo.canje.estado === 'pendiente', JSON.stringify(r).slice(0, 300));
  const g = (await ctx2.db.query(`SELECT valor_pesos_centavos::text v FROM public.canje_versiones`)).rows[0];
  check('16 … y el equivalente en pesos se guarda exacto (centavos enteros)', g.v === (99999999999900n * 999999999n).toString(), JSON.stringify(g));
  for (const dolar of ['0.5', '0.001', '0']) {
    const c3 = await base({ dolar });
    await vender(c3, { precio: 0.01 });
    const r3 = await registrar(c3, 'lautaro', uuid(), cuerpoAlta(c3));
    check(`16 Una cotización menor a 1 (${dolar}) no es válida: 503 NO_DISPONIBLE (nunca una división por cero)`, r3.status === 503 && r3.cuerpo.codigo === 'NO_DISPONIBLE', JSON.stringify(r3));
  }
}

// ── 17 · Actualización de una base donde ya corrieron los scripts 44 y 45 de la ronda 16 ──
{
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(ESQUEMA_MINIMO);
  await db.exec('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
  await db.exec(SQL('catalogo_modelos_publico.sql'));
  const viejo = (n) => fs.readFileSync(new URL(`./datos/${n}`, import.meta.url), 'utf8');
  await db.exec(viejo('mm_base_ronda16.sql'));
  await db.query(`INSERT INTO public.mm_config (clave, valor) VALUES ('rpc_secret_sha256', $1)`, [hashMm(SECRETO_MM)]);
  // La carga vieja: vínculo por correo (sin auth_user_id).
  for (const a of Object.values(ACTORES)) {
    await db.query(`INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, auth_email, rol, marcas, creado_por, actualizado_por) VALUES ($1,$2,$3,$4,$5,'carga','carga')`, [a.mm, a.nombre, a.email, a.rol, a.marcas]);
  }
  await db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1500')`);
  await db.exec(viejo('mm_canje_ronda16.sql'));
  const { rows: [m] } = await db.query(`SELECT modelo, capacidades[1] AS cap FROM public.catalogo_modelos_publico WHERE array_length(capacidades,1) > 0 ORDER BY orden, modelo LIMIT 1`);
  const ctx = { db, modelo: m.modelo, cap: m.cap };
  const antes = await registrar(ctx, 'lautaro', uuid(), cuerpoAlta(ctx));
  const e44 = await falla(() => db.exec(SQL('mm_base.sql'))), e45 = await falla(() => db.exec(SQL('mm_canje.sql')));
  check('17 Los scripts nuevos corren sobre una base con los de la ronda 16 sin romper', !e44 && !e45 && antes.status === 200, `${e44} | ${e45}`);
  const v44 = (await db.exec(SQL('mm_base.sql'))).at(-1).rows, v45 = (await db.exec(SQL('mm_canje.sql'))).at(-1).rows;
  check('17 … y las dos verificaciones dan todo ✅', v44.every((x) => x.resultado === '✅') && v45.every((x) => x.resultado === '✅'), JSON.stringify([v44, v45]));
  const f = (await db.query(`SELECT auth_user_id::text u FROM public.comercial_usuarios WHERE mm_usuario_id = $1`, [ACTORES.franco.mm])).rows[0];
  check('17 El vínculo por correo se completó con el id de la cuenta', f.u === subDe('franco@prueba.invalid'), JSON.stringify(f));
  const tipos = (await db.query(`SELECT column_name, data_type, numeric_precision FROM information_schema.columns WHERE table_name = 'canje_versiones' AND column_name IN ('porcentaje', 'valor_pesos_centavos') ORDER BY 1`)).rows;
  check('17 porcentaje y valor_pesos_centavos quedaron NUMERIC sin límite', tipos.every((t) => t.data_type === 'numeric' && t.numeric_precision === null), JSON.stringify(tipos));
  const despues = await registrar(ctx, 'lautaro', uuid(), cuerpoAlta(ctx, { valor: 300 }));
  const listaV = await listar(ctx, 'lautaro', ref(1));
  check('17 Después de actualizar: el alta funciona y la lista trae el canje anterior y el nuevo', despues.status === 200 && listaV.cuerpo.canjes.length === 2, JSON.stringify(listaV).slice(0, 200));
  await db.query(`UPDATE auth.users SET email = 'otra@prueba.invalid' WHERE email = 'franco@prueba.invalid'`);
  const db2 = new PGlite({ extensions: { pgcrypto } });
  await db2.exec(ESQUEMA_MINIMO); await db2.exec('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
  await db2.exec(viejo('mm_base_ronda16.sql'));
  await db2.query(`INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, auth_email, rol, marcas, creado_por, actualizado_por) VALUES ('U-9000000000000009', 'Sin cuenta', 'nadie@prueba.invalid', 'admin', ARRAY['im'], 'c', 'c')`);
  check('17 Si un correo viejo no tiene cuenta del CRM web, el script frena con un mensaje claro (no inventa el vínculo)', /no tiene cuenta del CRM web/.test(await falla(() => db2.exec(SQL('mm_base.sql'))) || ''));
}

// ── 15 · El resultado guardado se devuelve solo con el alcance VIGENTE sobre el canje (ronda 16) ──
{
  const ctx = await base();
  const delVendedor = await alta(ctx);                                      // de Lautaro
  const op = uuid();
  const cambio = { versionBase: 1, equipo: equipo(ctx), valor: 300, moneda: 'USD', motivo: 'admin corrige' };
  const r1 = await revalorar(ctx, 'franco', op, delVendedor.id, cambio);
  check('15 Franco (admin) cambia un canje de Lautaro', r1.status === 200 && r1.cuerpo.canje.version === 2, JSON.stringify(r1));
  await ctx.db.query(`UPDATE public.comercial_usuarios SET rol = 'vendedor', actualizado_por = 'p' WHERE mm_usuario_id = $1`, [ACTORES.franco.mm]);
  const rep = await revalorar(ctx, 'franco', op, delVendedor.id, cambio), rc = await reconciliar(ctx, 'franco', op);
  check('15 Pasado a vendedor, repetir esa operación NO devuelve el canje ajeno (404 OPERACION_AJENA), y reconciliar tampoco dice nada',
    rep.status === 404 && rep.cuerpo.codigo === 'OPERACION_AJENA' && !rep.cuerpo.canje && rc.status === 404 && rc.cuerpo.codigo === 'OPERACION_AJENA' && !('estado' in rc.cuerpo), JSON.stringify([rep, rc]));
  const propio = uuid(), cuerpo = cuerpoAlta(ctx, { ref: ref(77) });
  await ctx.db.query(`UPDATE public.comercial_usuarios SET rol = 'admin', actualizado_por = 'p' WHERE mm_usuario_id = $1`, [ACTORES.franco.mm]);
  const a1 = await registrar(ctx, 'franco', propio, cuerpo);
  await ctx.db.query(`UPDATE public.comercial_usuarios SET rol = 'vendedor', actualizado_por = 'p' WHERE mm_usuario_id = $1`, [ACTORES.franco.mm]);
  check('15 … pero sus PROPIOS canjes los sigue recuperando (es el vendedor del canje)', JSON.stringify(await registrar(ctx, 'franco', propio, cuerpo)) === JSON.stringify(a1)
    && (await reconciliar(ctx, 'franco', propio)).cuerpo.estado === 'hecha');
  // Un RECHAZO sobre el canje ajeno (versión vieja) también queda atado al canje: degradado, no lo recupera; ni depurado.
  await ctx.db.query(`UPDATE public.comercial_usuarios SET rol = 'admin', actualizado_por = 'p' WHERE mm_usuario_id = $1`, [ACTORES.franco.mm]);
  const opR = uuid(), viejo = { ...cambio, versionBase: 1, motivo: 'versión vieja' };
  const rr = await revalorar(ctx, 'franco', opR, delVendedor.id, viejo);
  await ctx.db.query(`UPDATE public.comercial_usuarios SET rol = 'vendedor', actualizado_por = 'p' WHERE mm_usuario_id = $1`, [ACTORES.franco.mm]);
  const rr2 = await revalorar(ctx, 'franco', opR, delVendedor.id, viejo), rrc = await reconciliar(ctx, 'franco', opR);
  check('15 Un rechazo (CANJE_CAMBIADO) del admin sobre el canje ajeno: pasado a vendedor, repetirlo o reconciliarlo da OPERACION_AJENA',
    rr.cuerpo.codigo === 'CANJE_CAMBIADO' && rr2.cuerpo.codigo === 'OPERACION_AJENA' && rrc.cuerpo.codigo === 'OPERACION_AJENA', JSON.stringify([rr, rr2, rrc]));
  await ctx.db.query(`UPDATE public.mm_operaciones SET actualizada_en = now() - interval '91 days' WHERE operacion_id = ANY($1::uuid[])`, [[op, opR]]);
  await ctx.db.query(`SELECT public.mm_operaciones_depurar()`);
  const lp = await revalorar(ctx, 'franco', op, delVendedor.id, cambio), lpc = await reconciliar(ctx, 'franco', opR);
  check('15 … y tampoco después de depurar (la lápida conserva el canje): OPERACION_AJENA, nunca OPERACION_VENCIDA', lp.cuerpo.codigo === 'OPERACION_AJENA' && lpc.cuerpo.codigo === 'OPERACION_AJENA', JSON.stringify([lp, lpc]));
  const rubro = await registrar(ctx, 'angel', uuid(), cuerpoAlta(ctx, { ref: ref(88) }), 'parfum');
  const conv = (await ctx.db.query(`SELECT count(*)::int n FROM public.mm_conversaciones WHERE ref = $1`, [ref(88)])).rows[0].n;
  check('15 Un alta en iM Parfum (sin Plan Canje) no registra la conversación', rubro.cuerpo.codigo === 'RUBRO_NO_HABILITADO' && conv === 0, JSON.stringify(rubro));
}

// ── 12 · Nada de esto lo toca el navegador ─────────────────────────────────────
{
  const ctx = await base();
  await alta(ctx);
  const abiertas = [];
  for (const rol of ['anon', 'authenticated']) for (const t of ['canjes', 'canje_versiones', 'autorizaciones', 'canje_configuracion', 'canje_configuracion_historial']) {
    if (!(await falla(() => comoRol(ctx.db, rol, 'franco@prueba.invalid', () => ctx.db.query(`SELECT * FROM public.${t}`))))) abiertas.push(`${rol}:${t}`);
  }
  check('12 Ni la clave pública ni un usuario logueado leen canjes, versiones, autorizaciones ni la configuración', abiertas.length === 0, abiertas.join(','));
  const lista = await comoRol(ctx.db, 'authenticated', 'franco@prueba.invalid', async () => (await ctx.db.query(`SELECT valor FROM public.estado_usado_funcional ORDER BY orden`)).rows.map((r) => r.valor));
  check('12 El CRM web (usuario autorizado) lee la lista de estados para armar el alta', JSON.stringify(lista) === '["Funciona todo","Con fallas"]');
}


// ── Auditoría integral: el 45 solo (sin el 47) nunca saca el estado del stock de hoy ────────
{
  const ctx = await base({ foto: false });
  await vender(ctx, { precio: 600, dias: 2 });
  const c = await alta(ctx, { valor: 500 });
  const src = (await ctx.db.query(`SELECT prosrc FROM pg_proc WHERE oid = 'public.mm__ventas_usadas(text, text)'::regprocedure`)).rows[0].prosrc;
  check('Sin el 47: una venta igual con el estado completo en el stock NO es referencia ("estado_sin_registrar", valoración libre)',
    c.referencia === null && c.sinReferencia?.motivo === 'estado_sin_registrar' && c.estado === 'aceptada' && /NULL::TEXT, NULL::TEXT, NULL::INTEGER/.test(src) && !/s\.estado_producto, s\.estado_funcional/.test(src),
    JSON.stringify(c));
}

console.log(`\n${ok} pasan, ${fail} fallan de ${ok + fail}`);
process.exit(fail ? 1 : 0);

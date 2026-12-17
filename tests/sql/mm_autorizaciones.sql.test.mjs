// Banco de pruebas de db/pendientes/mm_autorizaciones.sql (script 47: foto histórica de lo vendido, C16, y resolución de
// autorizaciones, C7) contra un Postgres REAL (pglite), sobre los scripts 44 y 45, con los privilegios de Supabase.
//
//   cd tests/sql && node mm_autorizaciones.sql.test.mjs
//
// Aceptación (contrato 1.2 §3, §6, §6.2): la referencia sale de la foto tomada al vender, y un cambio posterior del stock
// (o su borrado) no la toca; nadie escribe la foto a mano; las ventas viejas NO se reconstruyen con el stock de hoy: quedan
// sin foto y con el motivo (decisión de Angel, 13/12); una foto tomada después de la venta se guarda pero no es referencia. Resolver: solo admin de la marca; versión, huella o configuración viejas → AUTORIZACION_DESACTUALIZADA;
// dos admins → uno resuelve y el otro YA_RESUELTA; repetir la misma operación devuelve lo mismo; vendedor → 403.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import crypto from 'node:crypto';
import { SQL, ESQUEMA_MINIMO, SECRETO_MM, hashMm, ACTORES, actor, cargarActores, comoWeb } from './lib/base_mm.mjs';

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + det}`); };
const falla = async (fn) => { try { await fn(); return null; } catch (e) { return String(e.message || e).slice(0, 300); } };
const uuid = () => crypto.randomUUID();
const ref = (n) => 'c1_' + crypto.createHash('sha256').update(String(n)).digest('hex');
const comoAnon = async (db, fn) => { await db.query('SET ROLE anon'); try { return await fn(); } finally { await db.query('RESET ROLE'); } };
const val = (x) => x.rows[0].r;

async function base({ ventasAntes = [], base44 = SQL('mm_base.sql') } = {}) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(ESQUEMA_MINIMO);
  await db.exec('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
  await db.exec(SQL('catalogo_modelos_publico.sql'));
  await db.exec(base44);
  await db.query(`INSERT INTO public.mm_config (clave, valor) VALUES ('rpc_secret_sha256', $1)`, [hashMm(SECRETO_MM)]);
  await cargarActores((s, p) => db.query(s, p));
  await db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1500')`);
  await db.exec(SQL('mm_canje.sql'));
  await db.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('angel@prueba.invalid', true), ('franco@prueba.invalid', true), ('empleado@prueba.invalid', true)`);
  const { rows: [m] } = await db.query(`SELECT modelo, capacidades[1] AS cap FROM public.catalogo_modelos_publico WHERE array_length(capacidades,1) > 0 ORDER BY orden, modelo LIMIT 1`);
  const ctx = { db, modelo: m.modelo, cap: m.cap };
  for (const o of ventasAntes) await vender(ctx, o);   // ventas que ya existían antes del 47
  try { ctx.verificacion = (await db.exec(SQL('mm_autorizaciones.sql'))).at(-1).rows; } catch (e) { ctx.error47 = String(e.message || e); await db.exec('ROLLBACK'); }
  return ctx;
}

// Una venta de un usado (estado completo por defecto). Devuelve los ids de stock y del renglón.
// Una venta de hace N días cargada ESE día: se carga hoy (la foto vale) y después se corren hacia atrás la venta y su foto.
async function envejecer(db, ventaId, dias) {
  if (!dias) return;
  await db.query(`UPDATE public.ventas SET fecha_venta = current_date - $2::int, creado_en = now() - make_interval(days => $2::int) WHERE id = $1`, [ventaId, dias]);
  if (!(await db.query(`SELECT 1 FROM pg_trigger WHERE tgname = 'venta_items_foto_tg'`)).rows.length) return;   // antes del 47: no hay foto
  await db.query(`ALTER TABLE public.venta_items DISABLE TRIGGER venta_items_foto_tg`);
  try { await db.query(`UPDATE public.venta_items SET vendido_foto_en = vendido_foto_en - make_interval(days => $2::int), vendido_venta_fecha = vendido_venta_fecha - $2::int WHERE venta_id = $1`, [ventaId, dias]); }
  finally { await db.query(`ALTER TABLE public.venta_items ENABLE TRIGGER venta_items_foto_tg`); }
}
async function vender(ctx, o = {}) {
  const { db } = ctx;
  const { rows: [s] } = await db.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, estado_producto, estado_funcional, bateria_pct, costo_usd)
      VALUES ('x', $1, $2, $3, $4, $5, $6, 100) RETURNING id`,
    [o.categoria ?? 'iphone', o.modelo ?? ctx.modelo, o.cap ?? ctx.cap, o.estetico === undefined ? 'Excelente' : o.estetico,
     o.funcional === undefined ? 'Funciona todo' : o.funcional, o.bateria === undefined ? 90 : o.bateria]);
  const { rows: [v] } = await db.query(`INSERT INTO public.ventas (cliente, estado, fecha_venta) VALUES ('Cliente Secreto', 'cerrada', current_date) RETURNING id`);
  const { rows: [i] } = await db.query(`INSERT INTO public.venta_items (venta_id, stock_id, nombre, costo_usd, precio_usd, es_regalo) VALUES ($1,$2,'x',100,$3,false) RETURNING id`,
    [v.id, o.sinStock ? null : s.id, o.precio ?? 600]);
  await envejecer(db, v.id, o.dias ?? 10);
  return { stock: s.id, item: i.id, venta: v.id };
}
const equipo = (ctx, o = {}) => ({ modelo: ctx.modelo, capacidad: ctx.cap, estadoEstetico: 'Excelente', estadoFuncional: 'Funciona todo', bateria: 90, ...o });
const registrar = (ctx, quien, cuerpo) => comoAnon(ctx.db, async () =>
  val(await ctx.db.query(`SELECT public.mm_canje_registrar($1, $2::jsonb, $3::uuid, 'im', $4::jsonb) AS r`, [SECRETO_MM, actor(quien), uuid(), JSON.stringify(cuerpo)])));
const alta = async (ctx, o = {}, quien = 'lautaro') => (await registrar(ctx, quien, { conversacion: { ref: ref(o.chat ?? 1), canal: 'whatsapp' },
  equipo: equipo(ctx, o.equipo), valor: o.valor ?? 400, moneda: 'USD' })).cuerpo.canje;
const revalorar = (ctx, quien, id, cuerpo) => comoAnon(ctx.db, async () =>
  val(await ctx.db.query(`SELECT public.mm_canje_revalorar($1, $2::jsonb, $3::uuid, 'im', $4::uuid, $5::jsonb) AS r`, [SECRETO_MM, actor(quien), uuid(), id, JSON.stringify(cuerpo)])));
const resolver = (ctx, quien, op, id, cuerpo, negocio = 'im') => comoAnon(ctx.db, async () =>
  val(await ctx.db.query(`SELECT public.mm_autorizacion_resolver($1, $2::jsonb, $3::uuid, $4, $5::uuid, $6::jsonb) AS r`, [SECRETO_MM, actor(quien), op, negocio, id, JSON.stringify(cuerpo)])));
const listar = (ctx, quien, estado = null, negocio = 'im') => comoAnon(ctx.db, async () =>
  val(await ctx.db.query(`SELECT public.mm_autorizaciones_listar($1, $2::jsonb, $3, $4) AS r`, [SECRETO_MM, actor(quien), negocio, estado])));
const autDe = async (ctx, canje) => (await ctx.db.query(`SELECT * FROM public.autorizaciones WHERE objeto_id = $1 ORDER BY pedida_en DESC LIMIT 1`, [canje])).rows[0];
const pedido = (a, o = {}) => ({ objetoVersion: a.objeto_version, huellaCondiciones: a.huella, decision: 'aprobar', ...o });
const versionDe = async (ctx, canje, version) => (await ctx.db.query(`SELECT estado FROM public.canje_versiones WHERE canje_id = $1 AND version = $2`, [canje, version])).rows[0].estado;
const codigo = (r) => r?.cuerpo?.codigo;

console.log('\n══ Mood Manager: foto de lo vendido (C16) y autorizaciones (C7) — Postgres en WebAssembly ══\n');

// ── 1 · Corre limpio, dos veces; verificación; el 45 vuelto a correr se detecta ───────
{
  const ctx = await base();
  check('1 La verificación da todo ✅', ctx.verificacion.length === 5 && ctx.verificacion.every((r) => r.resultado === '✅'), JSON.stringify(ctx.verificacion));
  const e2 = await falla(() => ctx.db.exec(SQL('mm_autorizaciones.sql')));
  check('1 Corre otra vez sin romper (idempotente)', e2 === null, e2);
  const e45 = await falla(() => ctx.db.exec(SQL('mm_canje.sql')));
  const tras45 = Object.fromEntries((await ctx.db.exec(SQL('mm_autorizaciones.sql').split('COMMIT;')[1])).at(-1).rows.map((r) => [r.id, r.resultado]));
  check('1 Volver a correr el 45 después del 47 no reemplaza la referencia (47.3 sigue ✅)', e45 === null && tras45['47.3'] === '✅', JSON.stringify([e45, tras45]));
  // Una foto sin equipo fotografiado (como la dejaría una versión de prueba anterior del 47): el 47 se frena.
  const { rows: [vv] } = await ctx.db.query(`INSERT INTO public.ventas (cliente, estado, fecha_venta) VALUES ('x','cerrada',current_date) RETURNING id`);
  await ctx.db.query(`ALTER TABLE public.venta_items DISABLE TRIGGER venta_items_foto_tg`);
  await ctx.db.query(`INSERT INTO public.venta_items (venta_id, nombre, precio_usd, vendido_modelo, vendido_foto_en, vendido_foto_origen) VALUES ($1, 'x', 500, 'iPhone 12', now(), 'alta')`, [vv.id]);
  await ctx.db.query(`ALTER TABLE public.venta_items ENABLE TRIGGER venta_items_foto_tg`);
  const ev = await falla(() => ctx.db.exec(SQL('mm_autorizaciones.sql')));
  if (ev) await ctx.db.exec('ROLLBACK');
  check('1 Si hay fotos de una versión anterior del 47 (sin equipo ni precio), el 47 se frena para revisarlas a mano', /versión anterior del script 47/.test(ev || ''), ev);
}
{
  // Un 44 viejo (sin el control del rol antes de registrar): el 47 se frena sin cambiar nada.
  const viejo = SQL('mm_base.sql').replace(/  IF p_tipo IS NOT NULL AND NOT public\.mm__permite\(u\.rol, p_tipo\)[\s\S]*?END IF;\n/, '');
  const ctx = await base({ base44: viejo });
  const cols = (await ctx.db.query(`SELECT count(*)::int n FROM information_schema.columns WHERE table_name = 'venta_items' AND column_name LIKE 'vendido%'`)).rows[0].n;
  check('1 Sobre un 44 viejo el 47 se frena ("falta correr el script 44 actualizado") y no cambia nada', viejo !== SQL('mm_base.sql') && /script 44 actualizado/.test(ctx.error47 || '') && cols === 0, JSON.stringify([ctx.error47, cols]));
}

// ── 2 · C16: la foto de lo vendido ─────────────────────────────────────────────
{
  const ctx = await base({ ventasAntes: [{ precio: 610, dias: 5 }, { precio: 700, dias: 3, funcional: null, modelo: 'iPhone 13', cap: '128GB' }] });
  const { db } = ctx;
  const migradas = (await db.query(`SELECT vendido_foto_origen o, vendido_foto_en f, vendido_estetico e, vendido_bateria b, vendido_modelo m, vendido_precio_usd p, vendido_referencia_motivo mot FROM public.venta_items ORDER BY id`)).rows;
  check('2 Ventas que ya existían: SIN foto (el stock de hoy no prueba cómo estaban) y con el motivo "venta_anterior_a_la_foto"',
    migradas.length === 2 && migradas.every((x) => x.o === null && x.f === null && x.e === null && x.b === null && x.m === null && x.p === null && x.mot === 'venta_anterior_a_la_foto'), JSON.stringify(migradas));
  const c0 = await alta(ctx, { valor: 400 });
  // Revisión integral: hubo ventas de ese modelo sin estado verificable, así que lo cierto es "estado_sin_registrar" (no "nunca_vendido").
  check('2 … y no son referencia (la venta vieja de 610 con el mismo equipo no cuenta: "estado_sin_registrar", falta evidencia)', c0.referencia === null && c0.sinReferencia?.motivo === 'estado_sin_registrar', JSON.stringify(c0));
  // Editar una venta vieja (sin cambiar el equipo) conserva su motivo; volver a correr el 47 no le inventa una foto.
  await db.query(`UPDATE public.venta_items SET imei = '999' WHERE id = (SELECT min(id) FROM public.venta_items)`);
  await db.exec(SQL('mm_autorizaciones.sql'));
  const tras = (await db.query(`SELECT vendido_foto_en f, vendido_referencia_motivo mot FROM public.venta_items ORDER BY id LIMIT 1`)).rows[0];
  check('2 Editar la venta vieja y volver a correr el 47 no le toma foto ni le cambia el motivo', tras.f === null && tras.mot === 'venta_anterior_a_la_foto', JSON.stringify(tras));

  const v = await vender(ctx, { precio: 600, dias: 2 });
  const foto = (await db.query(`SELECT * FROM public.venta_items WHERE id = $1`, [v.item])).rows[0];
  check('2 Una venta nueva toma la foto del stock al darse de alta ("alta", válida: sin motivo)', foto.vendido_foto_origen === 'alta' && foto.vendido_referencia_motivo === null && foto.vendido_modelo === ctx.modelo
    && foto.vendido_capacidad === ctx.cap && foto.vendido_estetico === 'Excelente' && foto.vendido_funcional === 'Funciona todo' && foto.vendido_bateria === 90, JSON.stringify(foto));

  // El stock cambia DESPUÉS de vender: la referencia no.
  await db.query(`UPDATE public.stock SET estado_producto = 'Bueno', bateria_pct = 70, modelo = 'Otro modelo' WHERE id = $1`, [v.stock]);
  const c1 = await alta(ctx, { valor: 400 });
  check('2 Editar el stock después de vender no cambia la referencia (sigue 600, con el estado del día de la venta)', c1.referencia?.valor === 600, JSON.stringify(c1));
  const c2 = await alta(ctx, { valor: 400, equipo: { estadoEstetico: 'Bueno', bateria: 70 } });
  check('2 … y el estado editado no "aparece" como vendido (sin referencia para Bueno/70; hay ventas viejas sin estado → "estado_sin_registrar")', c2.referencia === null && c2.sinReferencia?.motivo === 'estado_sin_registrar', JSON.stringify(c2));
  await db.query(`DELETE FROM public.stock WHERE id = $1`, [v.stock]);
  const c3 = await alta(ctx, { valor: 400 });
  check('2 Borrar la fila de stock tampoco: la venta sigue siendo referencia', c3.referencia?.valor === 600, JSON.stringify(c3));

  // El precio también queda en la foto: corregir precio_usd después no mueve la referencia.
  await db.query(`UPDATE public.venta_items SET precio_usd = 800 WHERE id = $1`, [v.item]);
  const cp = await alta(ctx, { valor: 400 });
  check('2 Editar el precio del renglón después de vender no cambia la referencia (sigue 600)', cp.referencia?.valor === 600, JSON.stringify(cp));
  // Desvincular el renglón del stock (a mano, o el borrado del equipo si la base pone NULL) conserva la foto.
  await db.query(`UPDATE public.venta_items SET stock_id = NULL WHERE id = $1`, [v.item]);
  const des = (await db.query(`SELECT vendido_foto_origen o, vendido_precio_usd::float p, vendido_estetico e FROM public.venta_items WHERE id = $1`, [v.item])).rows[0];
  const cd = await alta(ctx, { valor: 400 });
  check('2 Desvincular el renglón del stock conserva la foto (y sigue siendo referencia de 600)', des.o === 'alta' && des.p === 600 && des.e === 'Excelente' && cd.referencia?.valor === 600, JSON.stringify([des, cd]));
  // Desvincular, cambiar el precio y volver a vincular EL MISMO equipo: la foto sigue siendo la de la venta.
  await db.query(`UPDATE public.venta_items SET precio_usd = 650 WHERE id = $1`, [v.item]);
  await db.query(`UPDATE public.venta_items SET stock_id = $1 WHERE id = $2`, [v.stock, v.item]);
  const rev = (await db.query(`SELECT vendido_foto_origen o, vendido_precio_usd::float p, vendido_stock_id::text s FROM public.venta_items WHERE id = $1`, [v.item])).rows[0];
  check('2 Volver a vincular el mismo equipo (después de cambiar el precio) conserva la foto de la venta (600)', rev.o === 'alta' && rev.p === 600 && rev.s === String(v.stock), JSON.stringify(rev));

  // Nadie escribe la foto a mano: ni al dar de alta ni al editar el renglón.
  await db.query(`UPDATE public.venta_items SET vendido_estetico = 'Bueno', vendido_bateria = 70, vendido_precio_usd = 1, imei = '123' WHERE id = $1`, [v.item]);
  const s2 = (await db.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, estado_producto, estado_funcional, bateria_pct) VALUES ('x','iphone',$1,$2,'Muy bueno','Funciona todo',85) RETURNING id`, [ctx.modelo, ctx.cap])).rows[0].id;
  const vt = (await db.query(`INSERT INTO public.ventas (cliente, estado, fecha_venta) VALUES ('x','cerrada',current_date) RETURNING id`)).rows[0].id;
  const falso = (await db.query(`INSERT INTO public.venta_items (venta_id, stock_id, nombre, precio_usd, vendido_estetico, vendido_bateria, vendido_foto_origen) VALUES ($1,$2,'x',500,'Excelente',99,'migracion') RETURNING *`, [vt, s2])).rows[0];
  const editado = (await db.query(`SELECT vendido_estetico, vendido_bateria, vendido_precio_usd::float AS vendido_precio, imei FROM public.venta_items WHERE id = $1`, [v.item])).rows[0];
  check('2 Lo que se mande en las columnas de la foto se descarta: en el alta manda el stock, en una edición queda la foto',
    falso.vendido_estetico === 'Muy bueno' && falso.vendido_bateria === 85 && falso.vendido_foto_origen === 'alta' && editado.vendido_estetico === 'Excelente' && editado.vendido_bateria === 90 && editado.vendido_precio === 600 && editado.imei === '123',
    JSON.stringify([falso, editado]));

  // Un renglón cargado a mano (sin stock) no tiene foto. Vinculado DESPUÉS de las 24 h de la venta, sigue sin foto: el
  // stock de hoy no reconstruye la evidencia (revisión integral). Dentro de las 24 h, la toma ("vinculo") y vale.
  const manual = await vender(ctx, { sinStock: true, precio: 555 });
  const antes = (await db.query(`SELECT vendido_foto_en FROM public.venta_items WHERE id = $1`, [manual.item])).rows[0].vendido_foto_en;
  const motAntes = (await db.query(`SELECT vendido_referencia_motivo m FROM public.venta_items WHERE id = $1`, [manual.item])).rows[0].m;
  await db.query(`UPDATE public.venta_items SET stock_id = $1 WHERE id = $2`, [manual.stock, manual.item]);
  const vinc = (await db.query(`SELECT vendido_foto_origen o, vendido_estetico e, vendido_referencia_motivo m FROM public.venta_items WHERE id = $1`, [manual.item])).rows[0];
  check('2 Sin equipo de stock no hay foto ("sin_equipo_de_stock"); vinculado a una venta de hace días sigue SIN foto y con su motivo',
    antes === null && motAntes === 'sin_equipo_de_stock' && vinc.o === null && vinc.e === null && vinc.m === 'sin_equipo_de_stock', JSON.stringify([antes, motAntes, vinc]));
  const reciente = await vender(ctx, { sinStock: true, precio: 556, dias: 0 });
  await db.query(`UPDATE public.venta_items SET stock_id = $1 WHERE id = $2`, [reciente.stock, reciente.item]);
  const vr = (await db.query(`SELECT vendido_foto_origen o, vendido_estetico e, vendido_referencia_motivo m, vendido_venta_fecha::text f FROM public.venta_items WHERE id = $1`, [reciente.item])).rows[0];
  check('2 Vinculado dentro de las 24 h de la venta: toma la foto ("vinculo") y vale, con la fecha de la venta', vr.o === 'vinculo' && vr.e === 'Excelente' && vr.m === null && vr.f !== null, JSON.stringify(vr));
  // Cambiarlo a OTRO equipo no pisa la foto (es inalterable): queda la original y deja de valer.
  const otroEq = await vender(ctx, { estetico: 'Muy bueno', bateria: 80 });
  await db.query(`UPDATE public.venta_items SET stock_id = $1 WHERE id = $2`, [otroEq.stock, reciente.item]);
  const corr = (await db.query(`SELECT vendido_foto_origen o, vendido_estetico e, vendido_bateria b, vendido_stock_id s, vendido_referencia_motivo m FROM public.venta_items WHERE id = $1`, [reciente.item])).rows[0];
  check('2 Cambiar el renglón a otro equipo de stock conserva la foto original (no la pisa) y la marca equipo_cambiado', corr.o === 'vinculo' && corr.e === 'Excelente' && corr.s === reciente.stock && corr.m === 'equipo_cambiado', JSON.stringify(corr));
  // Una foto válida cuya venta cambia de fecha después, o se marca regalo, deja de valer (nunca pasa a ganar).
  const fv = await vender(ctx, { modelo: 'iPhone 15', cap: '256GB', precio: 700, dias: 0 });
  const ref15 = async () => alta(ctx, { valor: 400, equipo: { modelo: 'iPhone 15', capacidad: '256GB' } });
  const r15a = await ref15();
  await db.query(`UPDATE public.ventas SET fecha_venta = current_date + 1 WHERE id = $1`, [fv.venta]);
  const r15b = await ref15();
  await db.query(`UPDATE public.ventas SET fecha_venta = current_date WHERE id = $1`, [fv.venta]);
  await db.query(`UPDATE public.venta_items SET es_regalo = true WHERE id = $1`, [fv.item]);
  await db.query(`UPDATE public.venta_items SET es_regalo = false WHERE id = $1`, [fv.item]);
  const r15c = await ref15();
  const fr = (await db.query(`SELECT vendido_es_regalo r FROM public.venta_items WHERE id = $1`, [fv.item])).rows[0];
  check('2 La foto guarda la fecha de la venta y si era regalo: cambiar la fecha la invalida; volverla a la original la recupera',
    r15a.referencia?.valor === 700 && r15b.referencia === null && r15c.referencia?.valor === 700 && fr.r === false, JSON.stringify([r15a.referencia, r15b.sinReferencia, r15c.referencia, fr]));
  const valida = await vender(ctx, { modelo: 'iPhone 14', cap: '128GB', dias: 0 });
  await db.query(`UPDATE public.venta_items SET stock_id = $1 WHERE id = $2`, [otroEq.stock, valida.item]);
  const cv = (await db.query(`SELECT vendido_modelo mo, vendido_stock_id s, vendido_referencia_motivo m FROM public.venta_items WHERE id = $1`, [valida.item])).rows[0];
  check('2 Una foto válida a la que se le cambia el equipo: queda la original con motivo equipo_cambiado (deja de ser referencia)',
    cv.mo === 'iPhone 14' && cv.s === valida.stock && cv.m === 'equipo_cambiado', JSON.stringify(cv));
  // Una foto posterior a la venta nunca es referencia: un iPhone 13 128GB vendido sin stock y vinculado después.
  const tarde = await vender(ctx, { sinStock: true, modelo: 'iPhone 13', cap: '128GB', precio: 450 });
  await db.query(`UPDATE public.venta_items SET stock_id = $1 WHERE id = $2`, [tarde.stock, tarde.item]);
  const st = await alta(ctx, { valor: 400, equipo: { modelo: 'iPhone 13', capacidad: '128GB' } });
  check('2 Foto tomada al vincular después: no es referencia (sus únicas ventas no tienen estado verificable → "estado_sin_registrar")',
    st.referencia === null && st.sinReferencia?.motivo === 'estado_sin_registrar', JSON.stringify(st));
  // El alta de un renglón más de 24 h después de registrada la venta tampoco vale.
  const vieja = (await db.query(`INSERT INTO public.ventas (cliente, estado, fecha_venta, creado_en) VALUES ('x','cerrada',current_date - 3, now() - interval '3 days') RETURNING id`)).rows[0].id;
  const sv = (await db.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, estado_producto, estado_funcional, bateria_pct) VALUES ('x','iphone','iPhone 12','128GB','Excelente','Funciona todo',90) RETURNING id`)).rows[0].id;
  const it = (await db.query(`INSERT INTO public.venta_items (venta_id, stock_id, nombre, precio_usd) VALUES ($1,$2,'x',300) RETURNING vendido_foto_origen o, vendido_referencia_motivo m`, [vieja, sv])).rows[0];
  const c12 = await alta(ctx, { valor: 100, equipo: { modelo: 'iPhone 12', capacidad: '128GB' } });
  check('2 Renglón agregado más de 24 h después de registrar la venta: SIN foto (no se reconstruye) y con "foto_posterior_a_la_venta"; no es referencia',
    it.o === null && it.m === 'foto_posterior_a_la_venta' && c12.referencia === null, JSON.stringify([it, c12]));
  // Desempate con la hora de carga FOTOGRAFIADA: dos ventas del mismo día a precios distintos; cambiar después la hora de
  // carga de la venta viva no cambia cuál gana (revisión integral, vuelta 2).
  const d1 = await vender(ctx, { modelo: 'iPhone 11', cap: '128GB', precio: 500, dias: 0 });
  const d2 = await vender(ctx, { modelo: 'iPhone 11', cap: '128GB', precio: 520, dias: 0 });
  const ref11 = async () => (await alta(ctx, { valor: 100, equipo: { modelo: 'iPhone 11', capacidad: '128GB' } })).referencia?.valor;
  const gana0 = await ref11();
  await db.query(`UPDATE public.ventas SET creado_en = now() + interval '1 hour' WHERE id = $1`, [d1.venta]);
  const gana1 = await ref11();
  check('2 El desempate entre ventas del mismo día usa la hora de carga fotografiada: cambiarla en la venta no cambia la referencia', gana0 === 520 && gana1 === 520, JSON.stringify([gana0, gana1]));
  // Con un vínculo contemporáneo válido en la base, la verificación del 47 sigue toda ✅.
  const vOk = await vender(ctx, { sinStock: true, modelo: 'iPhone 11', cap: '256GB', precio: 400, dias: 0 });
  await db.query(`UPDATE public.venta_items SET stock_id = $1 WHERE id = $2`, [vOk.stock, vOk.item]);
  const fOk = (await db.query(`SELECT vendido_foto_origen o, vendido_referencia_motivo m FROM public.venta_items WHERE id = $1`, [vOk.item])).rows[0];
  check('2 (previo) hay un vínculo válido: foto "vinculo" sin motivo', fOk.o === 'vinculo' && fOk.m === null, JSON.stringify(fOk));
  const ver = (await db.exec(SQL('mm_autorizaciones.sql'))).at(-1).rows;
  check('2 Con un vínculo dentro de las 24 h (foto válida), volver a correr el 47 da todo ✅ (47.2 lo admite)', ver.every((r) => r.resultado === '✅'), JSON.stringify(ver));

  // Batería rara: vacía, no "corregida".
  const rara = await vender(ctx, { bateria: 0, modelo: 'iPhone 12', cap: '64GB' });
  check('2 Una batería de 0 en el stock queda vacía en la foto', (await db.query(`SELECT vendido_bateria b FROM public.venta_items WHERE id = $1`, [rara.item])).rows[0].b === null);
  // Una venta nueva de un equipo sin estado funcional cargado: "estado_sin_registrar" (no se completa).
  await vender(ctx, { funcional: null, modelo: 'iPhone 11', cap: '64GB' });
  const sr = await alta(ctx, { valor: 400, equipo: { modelo: 'iPhone 11', capacidad: '64GB' } });
  check('2 Venta sin estado funcional: sin referencia, motivo estado_sin_registrar', sr.referencia === null && sr.sinReferencia?.motivo === 'estado_sin_registrar', JSON.stringify(sr));
}
{
  // Una foto "migracion" de una versión anterior del 47 (tomada con el stock del día): se conserva pero no vale.
  const ctx = await base();
  const { db } = ctx;
  const v = await vender(ctx, { precio: 610 });
  await db.query(`ALTER TABLE public.venta_items DISABLE TRIGGER venta_items_foto_tg`);
  await db.query(`UPDATE public.venta_items SET vendido_foto_origen = 'migracion', vendido_referencia_motivo = NULL WHERE id = $1`, [v.item]);
  await db.query(`ALTER TABLE public.venta_items ENABLE TRIGGER venta_items_foto_tg`);
  const ver = (await db.exec(SQL('mm_autorizaciones.sql'))).at(-1).rows;
  const fila = (await db.query(`SELECT vendido_foto_origen o, vendido_estetico e, vendido_referencia_motivo m FROM public.venta_items WHERE id = $1`, [v.item])).rows[0];
  const c = await alta(ctx, { valor: 400 });
  check('2 Una foto "migracion" anterior queda con "foto_del_stock_actual", se conserva y no es referencia; la verificación sigue ✅',
    fila.o === 'migracion' && fila.e === 'Excelente' && fila.m === 'foto_del_stock_actual' && c.referencia === null && ver.every((r) => r.resultado === '✅'), JSON.stringify([fila, c, ver]));
}

// ── 3 · C7: resolver desde Mood Manager ────────────────────────────────────────
{
  const ctx = await base();
  const { db } = ctx;
  await vender(ctx, { precio: 600, dias: 5 });
  const c = await alta(ctx, { valor: 500 });                   // 83 % > 75 %: pendiente
  const a = await autDe(ctx, c.id);
  check('3 Un canje sobre el umbral queda pendiente con su autorización pedida', c.estado === 'pendiente' && a.estado === 'pedida', JSON.stringify(c));

  const vend = await resolver(ctx, 'lautaro', uuid(), a.id, pedido(a));
  check('3 Un vendedor no resuelve (403 NO_AUTORIZADO) y nada cambia', vend.status === 403 && codigo(vend) === 'NO_AUTORIZADO' && (await autDe(ctx, c.id)).estado === 'pedida', JSON.stringify(vend));
  const otraMarca = await resolver(ctx, 'angel', uuid(), a.id, pedido(a), 'parfum');
  check('3 Con otra marca declarada: NO_EXISTE (no revela nada)', otraMarca.status === 404 && codigo(otraMarca) === 'NO_EXISTE', JSON.stringify(otraMarca));
  const huellaVieja = await resolver(ctx, 'angel', uuid(), a.id, pedido(a, { huellaCondiciones: 'a'.repeat(64) }));
  const versionVieja = await resolver(ctx, 'angel', uuid(), a.id, pedido(a, { objetoVersion: 2 }));
  check('3 Con otra huella o con otra versión: AUTORIZACION_DESACTUALIZADA', [huellaVieja, versionVieja].every((x) => x.status === 409 && codigo(x) === 'AUTORIZACION_DESACTUALIZADA'), JSON.stringify([huellaVieja, versionVieja]));
  const malos = await Promise.all([pedido(a, { decision: 'quizas' }), { ...pedido(a), extra: 1 }, pedido(a, { nota: 'x'.repeat(501) }), pedido(a, { objetoVersion: '1' })]
    .map((b) => resolver(ctx, 'angel', uuid(), a.id, b)));
  check('3 Decisión rara, un campo de más, una nota de más de 500 o la versión como texto: DATOS_INVALIDOS', malos.every((x) => x.status === 400 && codigo(x) === 'DATOS_INVALIDOS'), JSON.stringify(malos.map(codigo)));

  const op = uuid();
  const r1 = await resolver(ctx, 'angel', op, a.id, pedido(a, { nota: 'Equipo impecable' }));
  check('3 Un admin aprueba: autorización aprobada (canal Mood Manager, con quién y nota) y la versión del canje queda autorizada',
    r1.status === 200 && r1.cuerpo.autorizacion.estado === 'aprobada' && r1.cuerpo.autorizacion.canal === 'mm' && r1.cuerpo.autorizacion.resueltaPor === 'Angel'
    && r1.cuerpo.autorizacion.nota === 'Equipo impecable' && r1.cuerpo.autorizacion.huella === a.huella && r1.cuerpo.autorizacion.objeto.version === 1
    && await versionDe(ctx, c.id, 1) === 'autorizada', JSON.stringify(r1));
  check('3 La respuesta trae las condiciones autorizadas (equipo, valor, referencia, porcentaje, umbral) y nada de la venta de referencia',
    r1.cuerpo.autorizacion.condiciones.valor === 500 && r1.cuerpo.autorizacion.condiciones.referencia?.valor === 600 && r1.cuerpo.autorizacion.condiciones.umbral === 75
    && r1.cuerpo.autorizacion.condiciones.equipo?.modelo === ctx.modelo && !/Cliente Secreto/.test(JSON.stringify(r1)), JSON.stringify(r1.cuerpo.autorizacion.condiciones));
  const r1b = await resolver(ctx, 'angel', op, a.id, pedido(a, { nota: 'Equipo impecable' }));
  check('3 Repetir la MISMA operación devuelve lo mismo (no resuelve dos veces)', JSON.stringify(r1b.cuerpo.autorizacion) === JSON.stringify(r1.cuerpo.autorizacion), JSON.stringify(r1b));
  const otro = await resolver(ctx, 'franco', uuid(), a.id, pedido(a, { decision: 'rechazar' }));
  check('3 Otro admin después: YA_RESUELTA, y queda la primera decisión', otro.status === 409 && codigo(otro) === 'YA_RESUELTA' && (await autDe(ctx, c.id)).estado === 'aprobada', JSON.stringify(otro));
  const mismoOpOtroCuerpo = await resolver(ctx, 'angel', op, a.id, pedido(a, { decision: 'rechazar' }));
  check('3 La misma operación con otro pedido: OPERACION_CAMBIADA', codigo(mismoOpOtroCuerpo) === 'OPERACION_CAMBIADA', JSON.stringify(mismoOpOtroCuerpo));

  // Rechazo.
  const cr = await alta(ctx, { valor: 520, chat: 2 });
  const ar = await autDe(ctx, cr.id);
  const rr = await resolver(ctx, 'franco', uuid(), ar.id, pedido(ar, { decision: 'rechazar' }));
  check('3 Un admin rechaza: autorización y versión del canje "rechazada"', rr.status === 200 && rr.cuerpo.autorizacion.estado === 'rechazada' && await versionDe(ctx, cr.id, 1) === 'rechazada', JSON.stringify(rr));

  // Una versión nueva anula el pedido anterior: resolver el viejo → desactualizada.
  const cv = await alta(ctx, { valor: 510, chat: 3 });
  const av = await autDe(ctx, cv.id);
  await revalorar(ctx, 'lautaro', cv.id, { versionBase: 1, equipo: equipo(ctx), valor: 505, moneda: 'USD', motivo: 'ajuste' });
  const rv = await resolver(ctx, 'angel', uuid(), av.id, pedido(av));
  check('3 Revalorado el canje (versión 2), el pedido de la versión 1 está anulado: AUTORIZACION_DESACTUALIZADA', rv.status === 409 && codigo(rv) === 'AUTORIZACION_DESACTUALIZADA', JSON.stringify(rv));
  // Cambio de configuración: anula el pedido pendiente → desactualizada.
  const cc = await alta(ctx, { valor: 530, chat: 4 });
  const ac = await autDe(ctx, cc.id);
  await comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`SELECT public.canje_configuracion_cambiar('im', 80, 30, 1)`));
  const rc = await resolver(ctx, 'angel', uuid(), ac.id, pedido(ac));
  check('3 Cambió la configuración del canje (75 → 80 %): el pedido viejo da AUTORIZACION_DESACTUALIZADA', rc.status === 409 && codigo(rc) === 'AUTORIZACION_DESACTUALIZADA', JSON.stringify(rc));
  const inexistente = await resolver(ctx, 'angel', uuid(), uuid(), pedido(ac));
  check('3 Una autorización que no existe: NO_EXISTE', inexistente.status === 404 && codigo(inexistente) === 'NO_EXISTE', JSON.stringify(inexistente));

  // Listados.
  // 5: aprobada, rechazada, la v1 anulada y la v2 (anulada por el cambio de configuración) del revalorado, y la anulada por la configuración.
  const la = await listar(ctx, 'angel'), ll = await listar(ctx, 'lautaro'), lp = await listar(ctx, 'angel', 'pedida'), lmal = await listar(ctx, 'angel', 'cualquiera');
  const lparf = await listar(ctx, 'parfum', null, 'im');
  check('3 Listado: el admin ve todas las de la marca; el vendedor, las que pidió; filtro por estado; estado raro 400; otra marca 403',
    la.cuerpo.autorizaciones.length === 5 && ll.cuerpo.autorizaciones.length === 5 && lp.cuerpo.autorizaciones.length === 0 && lmal.status === 400 && lparf.status === 403,
    JSON.stringify([la.cuerpo?.autorizaciones?.length, ll.cuerpo?.autorizaciones?.length, lp.cuerpo?.autorizaciones?.length, lmal.status, lparf.status]));
  // Paginación: 205 autorizaciones viejas (copias anuladas) → páginas de 200 con un cursor, sin perder ni repetir ninguna.
  const base1 = (await db.query(`SELECT id FROM public.autorizaciones ORDER BY pedida_en LIMIT 1`)).rows[0].id;
  await db.query(`INSERT INTO public.autorizaciones SELECT (jsonb_populate_record(a, jsonb_build_object('id', gen_random_uuid(), 'estado', 'anulada',
      'pedida_en', a.pedida_en - make_interval(secs => g)))).* FROM public.autorizaciones a, generate_series(1, 205) g WHERE a.id = $1`, [base1]);
  const anuladas = (await db.query(`SELECT count(*)::int n FROM public.autorizaciones WHERE estado = 'anulada'`)).rows[0].n;
  const pag = comoAnon(db, async () => val(await db.query(`SELECT public.mm_autorizaciones_listar($1, $2::jsonb, 'im', 'anulada', $3::timestamptz, $4::uuid) AS r`, [SECRETO_MM, actor('angel'), null, null])));
  const p1 = await pag;
  const s = p1.cuerpo.siguiente;
  const p2 = await comoAnon(db, async () => val(await db.query(`SELECT public.mm_autorizaciones_listar($1, $2::jsonb, 'im', 'anulada', $3::timestamptz, $4::uuid) AS r`, [SECRETO_MM, actor('angel'), s?.antesEn, s?.antesId])));
  const ids = new Set([...p1.cuerpo.autorizaciones, ...p2.cuerpo.autorizaciones].map((x) => x.id));
  const medio = await comoAnon(db, async () => val(await db.query(`SELECT public.mm_autorizaciones_listar($1, $2::jsonb, 'im', 'anulada', $3::timestamptz, NULL) AS r`, [SECRETO_MM, actor('angel'), s?.antesEn])));
  check('3 Listado paginado: 200 por página con cursor; la segunda trae el resto, sin repetir ni perder; un cursor a medias da 400',
    p1.cuerpo.autorizaciones.length === 200 && s && p2.cuerpo.autorizaciones.length === anuladas - 200 && p2.cuerpo.siguiente === null && ids.size === anuladas && medio.status === 400,
    JSON.stringify([p1.cuerpo.autorizaciones.length, s, p2.cuerpo?.autorizaciones?.length, anuladas, ids.size, medio.status]));
  const ca = await alta(ctx, { valor: 560, chat: 5 }, 'angel');
  const ll2 = await listar(ctx, 'lautaro', 'pedida'), la2 = await listar(ctx, 'angel', 'pedida');
  check('3 Un pedido hecho por el admin no lo ve el vendedor; el admin sí', !ll2.cuerpo.autorizaciones.some((x) => x.objeto.id === ca.id) && la2.cuerpo.autorizaciones.some((x) => x.objeto.id === ca.id),
    JSON.stringify([ll2.cuerpo.autorizaciones.length, la2.cuerpo.autorizaciones.length]));
}

// ── 4 · C7: Panel del CRM web y permisos ───────────────────────────────────────
{
  const ctx = await base();
  const { db } = ctx;
  await vender(ctx, { precio: 600, dias: 5 });
  const c = await alta(ctx, { valor: 500 });
  const a = await autDe(ctx, c.id);
  const web = (email, sql, p = []) => comoWeb(db, 'authenticated', email, () => db.query(sql, p));
  const lista = (await web('franco@prueba.invalid', `SELECT public.autorizaciones_listar_web('im') AS r`)).rows[0].r;
  const emp = await falla(() => web('empleado@prueba.invalid', `SELECT public.autorizaciones_listar_web('im')`));
  check('4 Panel: un admin comercial ve las pedidas de su marca; un empleado del CRM web, no', lista.autorizaciones.length === 1 && lista.autorizaciones[0].id === a.id && lista.siguiente === null && /NO_AUTORIZADO/.test(emp || ''), JSON.stringify([lista, emp]));
  // Un admin que no tiene esa marca: el id real dice lo mismo que uno inexistente.
  await db.query(`UPDATE public.comercial_usuarios SET marcas = ARRAY['parfum'], actualizado_por = 'prueba' WHERE mm_usuario_id = $1`, [ACTORES.franco.mm]);
  const ajeno = await falla(() => web('franco@prueba.invalid', `SELECT public.autorizacion_resolver_web($1, 1, $2, 'aprobar')`, [a.id, a.huella]));
  const inexist = await falla(() => web('franco@prueba.invalid', `SELECT public.autorizacion_resolver_web($1, 1, $2, 'aprobar')`, [uuid(), a.huella]));
  await db.query(`UPDATE public.comercial_usuarios SET marcas = ARRAY['im', 'parfum'], actualizado_por = 'prueba' WHERE mm_usuario_id = $1`, [ACTORES.franco.mm]);
  check('4 Panel: para un admin de otra marca, un pedido real y uno inexistente dan lo mismo (NO_EXISTE)', /NO_EXISTE/.test(ajeno || '') && /NO_EXISTE/.test(inexist || ''), JSON.stringify([ajeno, inexist]));
  const empRes = await falla(() => web('empleado@prueba.invalid', `SELECT public.autorizacion_resolver_web($1, 1, $2, 'aprobar')`, [a.id, a.huella]));
  const vieja = await falla(() => web('franco@prueba.invalid', `SELECT public.autorizacion_resolver_web($1, 1, $2, 'aprobar')`, [a.id, 'b'.repeat(64)]));
  const res = (await web('franco@prueba.invalid', `SELECT public.autorizacion_resolver_web($1, 1, $2, 'aprobar', 'ok') AS r`, [a.id, a.huella])).rows[0].r;
  const doble = await falla(() => web('angel@prueba.invalid', `SELECT public.autorizacion_resolver_web($1, 1, $2, 'rechazar')`, [a.id, a.huella]));
  check('4 Panel: el empleado no resuelve; con la huella vieja, AUTORIZACION_DESACTUALIZADA; el admin aprueba (canal web); el segundo, YA_RESUELTA',
    /NO_AUTORIZADO/.test(empRes || '') && /AUTORIZACION_DESACTUALIZADA/.test(vieja || '') && res.estado === 'aprobada' && res.canal === 'web' && res.resueltaPor === 'Franco'
    && /YA_RESUELTA/.test(doble || '') && await versionDe(ctx, c.id, 1) === 'autorizada', JSON.stringify([empRes, vieja, res, doble]));
  const cfg = (await web('franco@prueba.invalid', `SELECT public.canje_configuracion_leer_web('im') AS r`)).rows[0].r;
  check('4 Panel: la configuración del Plan Canje con su versión y su historial', cfg.umbralPorcentaje === 75 && cfg.diasReferencia === 30 && cfg.version === 1 && cfg.historial.length === 1, JSON.stringify(cfg));
  const anonWeb = await falla(() => comoAnon(db, () => db.query(`SELECT public.autorizaciones_listar_web('im')`)));
  const authMm = await falla(() => web('franco@prueba.invalid', `SELECT public.mm_autorizaciones_listar($1, $2::jsonb, 'im', NULL)`, [SECRETO_MM, actor('franco')]));
  check('4 anon no ejecuta las del Panel; authenticated no ejecuta las de Mood Manager', /permission denied/i.test(anonWeb || '') && /permission denied/i.test(authMm || ''), JSON.stringify([anonWeb, authMm]));
  const sinSecreto = await falla(() => comoAnon(db, () => db.query(`SELECT public.mm_autorizaciones_listar('otro', $1::jsonb, 'im', NULL)`, [actor('franco')])));
  check('4 Sin el secreto de Mood Manager no entra nadie', !!sinSecreto, sinSecreto);
}

// ── 9 · Revisión de Codex del bloque D: ventas cargadas tarde, renglones movidos, fechas cambiadas ──
{
  const ctx = await base();
  const { db } = ctx;
  const equipoDe = async (mod, cap) => (await db.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, estado_producto, estado_funcional, bateria_pct) VALUES ('x','iphone',$1,$2,'Excelente','Funciona todo',90) RETURNING id`, [mod, cap])).rows[0].id;
  // Una venta de hace 5 días que se carga HOY: la foto es del stock de hoy, no vale.
  const tarde = (await db.query(`INSERT INTO public.ventas (cliente, estado, fecha_venta) VALUES ('x','cerrada', current_date - 5) RETURNING id`)).rows[0].id;
  const it = (await db.query(`INSERT INTO public.venta_items (venta_id, stock_id, nombre, precio_usd) VALUES ($1,$2,'x',300) RETURNING vendido_foto_origen o, vendido_referencia_motivo m`, [tarde, await equipoDe('iPhone 12', '256GB')])).rows[0];
  const ct = await alta(ctx, { valor: 100, equipo: { modelo: 'iPhone 12', capacidad: '256GB' } });
  check('9 Venta de hace 5 días cargada hoy: foto "alta" con motivo venta_cargada_tarde, no es referencia',
    it.o === 'alta' && it.m === 'venta_cargada_tarde' && ct.referencia === null && ct.sinReferencia?.motivo === 'estado_sin_registrar', JSON.stringify([it, ct]));
  // La venta de ayer cargada hoy sí vale (el margen es de un día).
  const ayer = (await db.query(`INSERT INTO public.ventas (cliente, estado, fecha_venta) VALUES ('x','cerrada', current_date - 1) RETURNING id`)).rows[0].id;
  const ia = (await db.query(`INSERT INTO public.venta_items (venta_id, stock_id, nombre, precio_usd) VALUES ($1,$2,'x',300) RETURNING vendido_referencia_motivo m`, [ayer, await equipoDe('iPhone 12', '512GB')])).rows[0];
  check('9 Venta de ayer cargada hoy: vale (sin motivo)', ia.m === null, JSON.stringify(ia));
  // Pasar un renglón válido a otra venta: la foto queda, pero ya no prueba esa venta.
  const v1 = await vender(ctx, { modelo: 'iPhone 13', cap: '128GB', dias: 0 });
  const otra = (await db.query(`INSERT INTO public.ventas (cliente, estado, fecha_venta) VALUES ('x','cerrada', current_date) RETURNING id`)).rows[0].id;
  await db.query(`UPDATE public.venta_items SET venta_id = $2 WHERE id = $1`, [v1.item, otra]);
  const mv = (await db.query(`SELECT vendido_referencia_motivo m, vendido_foto_en IS NOT NULL f FROM public.venta_items WHERE id = $1`, [v1.item])).rows[0];
  check('9 Renglón pasado a otra venta: conserva la foto con motivo renglon_movido', mv.f === true && mv.m === 'renglon_movido', JSON.stringify(mv));
  // Cambiarle la fecha a una venta (a una anterior a la foto) la deja sin estado en la referencia.
  const v2 = await vender(ctx, { modelo: 'iPhone 13', cap: '256GB', dias: 0 });
  const antes = (await db.query(`SELECT estetico FROM public.mm__ventas_usadas('iPhone 13', '256GB')`)).rows;
  await db.query(`UPDATE public.ventas SET fecha_venta = current_date - 20 WHERE id = $1`, [v2.venta]);
  const despues = (await db.query(`SELECT estetico FROM public.mm__ventas_usadas('iPhone 13', '256GB')`)).rows;
  check('9 Fecha de venta cambiada después a una anterior a la foto: la venta sale sin estado (no es referencia)',
    antes.length === 1 && antes[0].estetico === 'Excelente' && despues.length === 1 && despues[0].estetico === null, JSON.stringify([antes, despues]));
  const ck = (await db.query(`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conname = 'venta_items_referencia_motivo_ck'`)).rows[0].d;
  check('9 La lista de motivos tiene los nuevos (venta_cargada_tarde, renglon_movido)', /venta_cargada_tarde/.test(ck) && /renglon_movido/.test(ck), ck);
}


// ── Auditoría integral: el alcance del vendedor en las autorizaciones es el dueño del canje ────────
{
  const ctx = await base();
  const { db } = ctx;
  await vender(ctx, { precio: 600, dias: 2 });
  const c = await alta(ctx, { valor: 400 });                                           // de Lautaro, aceptado
  const rv = await revalorar(ctx, 'franco', c.id, { versionBase: 1, valor: 500, moneda: 'USD', motivo: 'ajuste del admin', equipo: equipo(ctx) });
  await db.query(`UPDATE public.comercial_usuarios SET rol = 'vendedor', actualizado_por = 'prueba' WHERE mm_usuario_id = $1`, [ACTORES.franco.mm]);
  const deFranco = await listar(ctx, 'franco', 'pedida');
  const deLautaro = await listar(ctx, 'lautaro', 'pedida');
  await db.query(`UPDATE public.comercial_usuarios SET rol = 'admin', actualizado_por = 'prueba' WHERE mm_usuario_id = $1`, [ACTORES.franco.mm]);
  const ids = (r) => (r?.cuerpo?.autorizaciones || []).map((a) => a.objeto?.id || a.objetoId || a.canjeId || JSON.stringify(a));
  check('Un admin que revaloró el canje de otro y pasa a vendedor NO ve esa autorización; el dueño del canje sí',
    rv?.cuerpo?.canje?.estado === 'pendiente' && (deFranco?.cuerpo?.autorizaciones || []).length === 0 && (deLautaro?.cuerpo?.autorizaciones || []).length === 1,
    JSON.stringify([rv?.cuerpo?.canje?.estado, ids(deFranco), ids(deLautaro)]));
}

console.log(`\n${ok} pasan, ${fail} fallan de ${ok + fail}`);
process.exit(fail ? 1 : 0);

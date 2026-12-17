// Banco de pruebas de db/pendientes/mm_comercial.sql (script 46: bloque B de Mood Manager 0.3.0, C2 + C15 + C5 + C10 + C11)
// contra un Postgres REAL (pglite), con los scripts 44 y 45 antes y los privilegios de Supabase.
//
//   cd tests/sql && node mm_comercial.sql.test.mjs
//
// Pruebas de aceptación del contrato 1.3 (§3, §5, §10): rubro sin marca, otra marca y herramienta nunca en el catálogo; solo
// iphone; la cotización ref_blue con historial (quién, cuándo), solo admins, sin fecha no se usa; cuotas = las del CRM web y
// total = cuotas × monto; una configuración de financiación mal cargada no se usa; rentabilidad con cada componente
// cargado / falta / no_corresponde, un mismo cargo nunca dos veces, siempre "estimada"; nada interno en el catálogo.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import crypto from 'node:crypto';
import { SQL, ESQUEMA_MINIMO, SECRETO_MM, hashMm, actor, cargarActores, comoWeb, ACTORES } from './lib/base_mm.mjs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { levantarPostgrest } from './lib/postgrest_mini.mjs';
import { AQUI } from './lib/base_meli.mjs';

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + det}`); };
const falla = async (fn) => { try { await fn(); return null; } catch (e) { return String(e.message || e).slice(0, 300); } };
const uuid = () => crypto.randomUUID();

const PAGOS = {
  contado_factor: 1, lista_factor: 1.45,
  otros: { cuotas: [{ n: 3, coef: 0.9, mostrar: true }, { n: 6, coef: 1, mostrar: true }, { n: 9, coef: 1.05, mostrar: false }, { n: 12, coef: 1.1, mostrar: true }] },
  promo: { titulo: 'Promo Macro', vigencia: 'Hasta el 31/12', cuotas: [{ n: 3, coef: 0.2, mostrar: false }, { n: 6, coef: 0.85, mostrar: true }, { n: 9, coef: null, mostrar: true }, { n: 12, coef: 1, mostrar: false }] },
};

async function base({ dolar = '1580', pagos = PAGOS, conFecha = true } = {}) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(ESQUEMA_MINIMO);
  await db.exec('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
  await db.exec(SQL('catalogo_modelos_publico.sql'));
  await db.exec(SQL('mm_base.sql'));
  await db.query(`INSERT INTO public.mm_config (clave, valor) VALUES ('rpc_secret_sha256', $1)`, [hashMm(SECRETO_MM)]);
  await cargarActores((s, p) => db.query(s, p));
  if (dolar !== null) await db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', $1)`, [dolar]);
  if (pagos !== null) await db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('pagos_config', $1)`, [typeof pagos === 'string' ? pagos : JSON.stringify(pagos)]);
  await db.exec(SQL('mm_canje.sql'));
  await db.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('angel@prueba.invalid', true), ('franco@prueba.invalid', true), ('empleado@prueba.invalid', true)`);
  const salida = await db.exec(SQL('mm_comercial.sql'));
  // Lo que hace un admin después de correr el script: actualizar la cotización una vez (queda con fecha).
  if (conFecha && dolar !== null) await comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`UPDATE public.configuracion SET valor = $1 WHERE clave = 'ref_blue'`, [String(Number(dolar))]));
  return { db, verificacion: salida.at(-1).rows };
}
const comoAnon = async (db, fn) => { await db.query('SET ROLE anon'); try { return await fn(); } finally { await db.query('RESET ROLE'); } };
const val = (x) => x.rows[0].r;
const rpc = (db, fn, quien, ...args) => comoAnon(db, async () => val(await db.query(
  `SELECT public.${fn}($1, $2::jsonb, ${args.map((_, i) => `$${i + 3}`).join(', ')}) AS r`, [SECRETO_MM, actor(quien), ...args])));
const catalogo = (db, quien = 'lautaro', negocio = 'im') => rpc(db, 'mm_catalogo', quien, negocio);
const condiciones = (db, quien = 'lautaro', negocio = 'im') => rpc(db, 'mm_condiciones_vigentes', quien, negocio);
const rentabilidad = (db, ids, pago = null, quien = 'lautaro', negocio = 'im') => comoAnon(db, async () => val(await db.query(
  `SELECT public.mm_rentabilidad_estimada($1, $2::jsonb, $3, $4::text[], $5::jsonb) AS r`, [SECRETO_MM, actor(quien), negocio, ids, pago === null ? null : JSON.stringify(pago)])));
async function unidad(db, o = {}) {
  const { rows: [s] } = await db.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, color, estado_producto, bateria_pct, precio_ars, cotizacion, costo_usd, cantidad, estado_inventario)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,1,$11) RETURNING id`,
    [o.nombre ?? 'iPhone 15 128GB', o.categoria ?? 'iphone', o.modelo ?? 'iPhone 15', o.storage ?? '128GB', o.color ?? 'Negro', o.estado ?? 'Nuevo / Sellado', o.bateria ?? null,
     (o.usd ?? 1000) * (o.cot ?? 1200), o.cot ?? 1200, o.costo ?? 700, o.inventario ?? 'disponible']);
  return s.id;
}
const guardarConcepto = (db, email, ...a) => comoWeb(db, 'authenticated', email, () => db.query(
  `SELECT public.mm_costo_concepto_guardar($1, $2, $3, $4, $5, $6, $7::text[], $8)`, a));
const montoDe = (u, k) => u.componentes.find((c) => c.concepto === k);

console.log('\n══ Mood Manager: bloque B (rubros, cotización, financiación, costos y rentabilidad) ══\n');

// ── 1 · Corre limpio, dos veces; verificación ─────────────────────────────────
{
  const sinFecha = await base({ conFecha: false });
  const v = Object.fromEntries(sinFecha.verificacion.map((f) => [f.id, f.resultado]));
  check('1 Verificación 46.1–46.5 ✅ y 46.6 ❌ recién corrido (la cotización todavía no tiene fecha: es lo esperado)',
    ['46.1', '46.2', '46.3', '46.4', '46.5'].every((k) => v[k] === '✅') && v['46.6'] === '❌', JSON.stringify(v));
  const e2 = await falla(() => sinFecha.db.exec(SQL('mm_comercial.sql')));
  check('1 El script 46 corre otra vez sin romper (idempotente) y no duplica rubros', !e2 && (await sinFecha.db.query(`SELECT count(*)::int n FROM public.rubros_marca`)).rows[0].n === 14, e2);
  const c0 = await catalogo(sinFecha.db);
  check('1 Sin cotización con fecha: el catálogo contesta 503 NO_DISPONIBLE (nunca precios con un dólar sin fecha)', c0.status === 503 && c0.cuerpo.codigo === 'NO_DISPONIBLE', JSON.stringify(c0));
  const sinEl = await falla(async () => { const db = new PGlite({ extensions: { pgcrypto } }); await db.exec(ESQUEMA_MINIMO); await db.exec(SQL('mm_comercial.sql')); });
  check('1 Sin los scripts 44 y 45 antes, frena con un mensaje claro', /44.*45/.test(sinEl || ''), sinEl);
}

// ── 2 · C2: rubros por marca ──────────────────────────────────────────────────
{
  const { db } = await base();
  const ip = await unidad(db), herr = await unidad(db, { categoria: 'herramienta', nombre: 'Estación de soldado', modelo: null }),
    andr = await unidad(db, { categoria: 'android', modelo: 'Galaxy S24' }), nuevo = await unidad(db, { categoria: 'drones', modelo: 'Dron X' }),
    perf = await unidad(db, { categoria: 'perfumeria', modelo: 'Perfume', storage: 'EDP' }), vendido = await unidad(db, { inventario: 'vendido' }),
    sinPrecio = await unidad(db, { usd: 0 });
  const c = await catalogo(db);
  const ids = c.cuerpo.unidades.map((u) => u.id);
  check('2 El catálogo de iPhone Mood trae SOLO iPhones disponibles con precio', c.status === 200 && ids.length === 1 && ids[0] === ip, JSON.stringify(ids));
  check('2 Nunca herramientas, Android (no habilitado en 0.3.0), un rubro nuevo sin marca, perfumería, vendidos ni sin precio',
    ![herr, andr, nuevo, perf, vendido, sinPrecio].some((x) => ids.includes(x)));
  const rech = await db.query(`SELECT public.mm__rubro_rechazo('drones','im') a, public.mm__rubro_rechazo('perfumeria','im') b, public.mm__rubro_rechazo('android','im') c, public.mm__rubro_rechazo('herramienta','im') d, public.mm__rubro_rechazo('iPhone','im') e`);
  const r = rech.rows[0];
  check('2 Códigos: rubro nuevo → RUBRO_SIN_MARCA; otra marca → MARCA_INCORRECTA; no habilitado y herramienta → RUBRO_NO_HABILITADO; iphone → nada',
    r.a === 'RUBRO_SIN_MARCA' && r.b === 'MARCA_INCORRECTA' && r.c === 'RUBRO_NO_HABILITADO' && r.d === 'RUBRO_NO_HABILITADO' && r.e === null, JSON.stringify(r));
  const cp = await catalogo(db, 'parfum', 'parfum');
  check('2 El catálogo de iM Parfum sale vacío (ningún rubro de perfumería habilitado en 0.3.0)', cp.status === 200 && cp.cuerpo.unidades.length === 0 && cp.cuerpo.canjeModelos.length === 0, JSON.stringify(cp.cuerpo).slice(0, 200));
  const cx = await catalogo(db, 'parfum', 'im');
  check('2 Una vendedora de Parfum pidiendo iPhone Mood: 403 MARCA_INCORRECTA', cx.status === 403 && cx.cuerpo.codigo === 'MARCA_INCORRECTA');
  const habilitarAndroid = await falla(() => comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`SELECT public.rubro_marca_guardar('android', 'im', true)`)));
  const herrVend = await falla(() => comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`SELECT public.rubro_marca_guardar('herramienta', 'im', false, true)`)));
  check('2 Ni un admin puede habilitar otro rubro en 0.3.0 ni hacer vendible una herramienta (lo impide la tabla)', /rubros_marca_0_3_0_ck/.test(habilitarAndroid || '') && /rubros_marca_herramienta_ck/.test(herrVend || ''), `${habilitarAndroid} | ${herrVend}`);
  const iphoneParfum = await falla(() => comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`SELECT public.rubro_marca_guardar('iphone', 'parfum', true)`)));
  check('2 Ni un admin pasa el rubro iphone a IM Parfum en 0.3.0 (la misma regla que el servidor; lo impide la tabla)', /rubros_marca_iphone_im_ck/.test(iphoneParfum || ''), iphoneParfum);
  const empleado = await falla(() => comoWeb(db, 'authenticated', 'empleado@prueba.invalid', () => db.query(`SELECT public.rubro_marca_guardar('drones', 'im', false)`)));
  check('2 Quien no es admin comercial no toca los rubros (NO_AUTORIZADO)', /NO_AUTORIZADO/.test(empleado || ''), empleado);
  await comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`SELECT public.rubro_marca_guardar('drones', 'im', false)`));
  const dr = (await db.query(`SELECT marca, presupuestable_mm, actualizado_por FROM public.rubros_marca WHERE rubro = 'drones'`)).rows[0];
  check('2 Un admin asigna marca a un rubro nuevo (sin habilitarlo): queda quién lo hizo, y sigue fuera del catálogo',
    dr.marca === 'im' && !dr.presupuestable_mm && dr.actualizado_por === 'franco@prueba.invalid' && (await catalogo(db)).cuerpo.unidades.length === 1, JSON.stringify(dr));
  const cuerpoCrudo = JSON.stringify(c.cuerpo);
  check('2 El catálogo no lleva ningún costo (ni el campo ni el monto)', !/costo/i.test(cuerpoCrudo) && !cuerpoCrudo.includes('"700"') && !/:700[,}]/.test(cuerpoCrudo), cuerpoCrudo.slice(0, 300));
}

// ── 3 · C15: cotización ref_blue con historial ────────────────────────────────
{
  const { db } = await base();
  const h1 = (await db.query(`SELECT valor, anterior, actualizado_por FROM public.cotizacion_historial ORDER BY id`)).rows;
  check('3 La actualización del admin quedó en el historial (valor, quién)', h1.length === 1 && Number(h1[0].valor) === 1580 && h1[0].actualizado_por === 'franco@prueba.invalid', JSON.stringify(h1));
  const c = await condiciones(db);
  check('3 Las condiciones traen la cotización { fuente ref_blue, valor, actualizadaEn ISO }', c.status === 200 && c.cuerpo.cotizacion.fuente === 'ref_blue' && c.cuerpo.cotizacion.valor === 1580
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(c.cuerpo.cotizacion.actualizadaEn), JSON.stringify(c.cuerpo.cotizacion));
  const emp = await falla(() => comoWeb(db, 'authenticated', 'empleado@prueba.invalid', () => db.query(`UPDATE public.configuracion SET valor = '1600' WHERE clave = 'ref_blue'`)));
  const vend = await falla(() => comoWeb(db, 'anon', null, () => db.query(`UPDATE public.configuracion SET valor = '1600' WHERE clave = 'ref_blue'`)));
  check('3 Desde el CRM web, alguien que no es admin comercial no cambia la cotización (NO_AUTORIZADO)', /NO_AUTORIZADO/.test(emp || ''), emp);
  check('3 … y el rol público tampoco', vend !== null, vend);
  const malas = [];
  for (const v of ['0.5', 'abc', '1.580,00', '', '0']) malas.push(await falla(() => db.query(`UPDATE public.configuracion SET valor = $1 WHERE clave = 'ref_blue'`, [v])));
  check('3 Una cotización inválida (menor que 1, con coma, vacía, texto) no se guarda: COTIZACION_INVALIDA', malas.every((e) => /COTIZACION_INVALIDA/.test(e || '')), malas.join(' | '));
  await comoWeb(db, 'authenticated', 'angel@prueba.invalid', () => db.query(`UPDATE public.configuracion SET valor = '1580' WHERE clave = 'ref_blue'`));
  await db.query(`UPDATE public.configuracion SET valor = '1612.5' WHERE clave = 'ref_blue'`);
  const h2 = (await db.query(`SELECT valor, anterior, actualizado_por FROM public.cotizacion_historial ORDER BY id`)).rows;
  check('3 Guardar el MISMO valor también queda (confirmación del día, quién); un cambio desde el SQL Editor queda como "sql" con el valor anterior',
    h2.length === 3 && Number(h2[1].valor) === 1580 && h2[1].actualizado_por === 'angel@prueba.invalid' && Number(h2[2].valor) === 1612.5 && Number(h2[2].anterior) === 1580 && /^sql: /.test(h2[2].actualizado_por), JSON.stringify(h2));
  const c2 = await condiciones(db);
  check('3 La cotización vigente es la nueva, con su fecha', c2.cuerpo.cotizacion.valor === 1612.5, JSON.stringify(c2.cuerpo.cotizacion));
  // Un valor cargado por fuera del disparador (no debería pasar) no se usa: su fecha no se conoce.
  await db.exec(`ALTER TABLE public.configuracion DISABLE TRIGGER USER; UPDATE public.configuracion SET valor = '1700' WHERE clave = 'ref_blue'; ALTER TABLE public.configuracion ENABLE TRIGGER USER;`);
  const c3 = await condiciones(db);
  check('3 Un valor sin su registro en el historial (fecha desconocida): NO_DISPONIBLE, nunca una fecha inventada', c3.status === 503 && c3.cuerpo.codigo === 'NO_DISPONIBLE', JSON.stringify(c3));
}

// ── 3b · El Panel del CRM web guarda con upsert; sin admins vinculados el script frena ──
{
  const { db } = await base();
  const antes = (await db.query(`SELECT count(*)::int n FROM public.cotizacion_historial`)).rows[0].n;
  await comoWeb(db, 'authenticated', 'angel@prueba.invalid', () => db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1600') ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`));
  const h = (await db.query(`SELECT valor, actualizado_por FROM public.cotizacion_historial ORDER BY id`)).rows;
  check('3b El "upsert" del Panel deja UNA sola fila de historial por guardado, con quién', h.length === antes + 1 && Number(h.at(-1).valor) === 1600 && h.at(-1).actualizado_por === 'angel@prueba.invalid', JSON.stringify(h));
  const emp = await falla(() => comoWeb(db, 'authenticated', 'empleado@prueba.invalid', () => db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1700') ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`)));
  check('3b … y el upsert de alguien que no es admin comercial se rechaza (NO_AUTORIZADO), sin historial', /NO_AUTORIZADO/.test(emp || '') && (await db.query(`SELECT count(*)::int n FROM public.cotizacion_historial`)).rows[0].n === antes + 1, emp);
  const sinAdmins = await falla(async () => {
    const d = new PGlite({ extensions: { pgcrypto } });
    await d.exec(ESQUEMA_MINIMO); await d.exec('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
    await d.exec(SQL('catalogo_modelos_publico.sql')); await d.exec(SQL('mm_base.sql')); await d.exec(SQL('mm_canje.sql'));
    await d.exec(SQL('mm_comercial.sql'));
  });
  check('3b Sin ningún admin comercial con cuenta web vinculada, el script 46 frena (si no, nadie podría actualizar el dólar)', /admin comercial activo/.test(sinAdmins || ''), sinAdmins);
}

// ── 4 · C5: financiación calculada por el CRM ─────────────────────────────────
{
  const { db } = await base();
  // Caso de control del bot (financiacion.js): USD 1000 × $1580 → contado $1.580.000, lista $2.291.000.
  await unidad(db, { usd: 1000 });
  const u = (await catalogo(db)).cuerpo.unidades[0];
  check('4 Caso de control: USD 1000 × 1580 → contado 1.580.000 y lista 2.291.000', u.precioUsd === 1000 && u.precioContado === 1580000 && u.precioLista === 2291000, JSON.stringify(u).slice(0, 300));
  const b = Object.fromEntries(u.cuotas.bancarizadas.map((x) => [x.cuotas, x])), m = Object.fromEntries(u.cuotas.macro.map((x) => [x.cuotas, x]));
  check('4 Bancarizadas visibles 3, 6 y 12 (la de 9 está apagada) y Macro solo 6 (3 y 12 apagadas, 9 sin coeficiente)',
    Object.keys(b).join() === '3,6,12' && Object.keys(m).join() === '6', JSON.stringify(u.cuotas));
  check('4 Cada cuota = (lista × coeficiente) / cuotas, redondeado al peso, como la web: 3 × 687.300; 6 × 381.833; 12 × 210.008; Macro 6 × 324.558',
    b[3].monto === 687300 && b[6].monto === 381833 && b[12].monto === 210008 && m[6].monto === 324558, JSON.stringify([b[3].monto, b[6].monto, b[12].monto, m[6].monto]));
  check('4 Total = cuotas × monto, exacto', [...u.cuotas.bancarizadas, ...u.cuotas.macro].every((x) => x.total === x.cuotas * x.monto));
  // La misma cuenta que la web (cuotasDe de precios.js), para muchos precios y cotizaciones con decimales.
  const cots = ['1234.56', '1580', '999.99', '1499.5'];
  let distintos = [];
  for (const cot of cots) {
    await db.query(`UPDATE public.configuracion SET valor = $1 WHERE clave = 'ref_blue'`, [cot]);
    await db.query(`DELETE FROM public.stock`);
    const precios = Array.from({ length: 25 }, (_, i) => 137 + i * 211);
    for (const p of precios) await unidad(db, { usd: p });
    for (const x of (await catalogo(db)).cuerpo.unidades) {
      const baseARS = Math.round(x.precioUsd * Number(cot)), lista = Math.round(baseARS * 1.45);
      if (x.precioContado !== Math.round(baseARS * 1) || x.precioLista !== lista) distintos.push(['base', cot, x.precioUsd]);
      for (const [blq, cfg] of [['bancarizadas', PAGOS.otros], ['macro', PAGOS.promo]]) for (const q of x.cuotas[blq]) {
        const coef = cfg.cuotas.find((c) => c.n === q.cuotas).coef;
        if (q.monto !== Math.round(Math.round(lista * coef) / q.cuotas)) distintos.push([blq, cot, x.precioUsd, q.cuotas]);
      }
    }
  }
  check('4 Para 100 precios con 4 cotizaciones (con decimales), contado, lista y cada cuota son EXACTAMENTE los de la web', distintos.length === 0, JSON.stringify(distintos.slice(0, 5)));
  const c = await condiciones(db);
  check('4 Las condiciones traen los niveles visibles, la promo Macro con título y vigencia, y ninguna promoción de producto',
    c.cuerpo.financiacion.bancarizadas.length === 3 && c.cuerpo.financiacion.macro.length === 1 && c.cuerpo.financiacion.tituloMacro === 'Promo Macro'
    && c.cuerpo.financiacion.vigenciaMacro === 'Hasta el 31/12' && Array.isArray(c.cuerpo.promociones) && c.cuerpo.promociones.length === 0, JSON.stringify(c.cuerpo.financiacion));
  // Configuraciones mal cargadas: nunca se cotiza con un error de carga.
  const malas = [
    ['lista_factor 0,5', { ...PAGOS, lista_factor: 0.5 }],
    ['sin lista_factor', { ...PAGOS, lista_factor: undefined }],
    ['Macro 3 con 0,2 PRENDIDA', { ...PAGOS, promo: { cuotas: [{ n: 3, coef: 0.2, mostrar: true }] } }],
    ['5 cuotas', { ...PAGOS, otros: { cuotas: [{ n: 5, coef: 1, mostrar: true }] } }],
    ['cuotas repetidas', { ...PAGOS, otros: { cuotas: [{ n: 6, coef: 1, mostrar: true }, { n: 6, coef: 1.1, mostrar: true }] } }],
    ['coeficiente como texto', { ...PAGOS, otros: { cuotas: [{ n: 6, coef: '1', mostrar: true }] } }],
    ['un "10" en vez de 1,10', { ...PAGOS, otros: { cuotas: [{ n: 12, coef: 10, mostrar: true }] } }],
  ];
  const fallos = [];
  for (const [nombre, cfg] of malas) {
    await db.query(`UPDATE public.configuracion SET valor = $1 WHERE clave = 'pagos_config'`, [JSON.stringify(cfg)]);
    const r = await catalogo(db), r2 = await condiciones(db);
    if (!(r.status === 503 && r.cuerpo.codigo === 'NO_DISPONIBLE' && r2.status === 503)) fallos.push(nombre);
  }
  await db.query(`UPDATE public.configuracion SET valor = 'no es json' WHERE clave = 'pagos_config'`);
  if ((await catalogo(db)).status !== 503) fallos.push('JSON roto');
  check('4 Financiación mal cargada (lista fuera de rango o ausente, nivel prendido fuera de rango, 5 cuotas, repetidas, texto, JSON roto): 503 NO_DISPONIBLE', fallos.length === 0, fallos.join(', '));
}

// ── 5 · C10 y C11: costos y rentabilidad estimada ─────────────────────────────
{
  const { db } = await base();
  const id = await unidad(db, { usd: 1000, costo: 700 }), sinCosto = await unidad(db, { usd: 1000, costo: 0 }),
    ajena = await unidad(db, { categoria: 'perfumeria', modelo: 'Perfume' }), herr = await unidad(db, { categoria: 'herramienta' });
  const r0 = await rentabilidad(db, [id, sinCosto, ajena, herr]);
  const u0 = r0.cuerpo.unidades.find((u) => u.id === id), s0 = r0.cuerpo.unidades.find((u) => u.id === sinCosto);
  check('5 Solo las unidades que el actor puede presupuestar (ni perfumería ni herramientas se mencionan)', r0.status === 200 && r0.cuerpo.unidades.length === 2, JSON.stringify(r0.cuerpo.unidades.map((u) => u.id)));
  check('5 Sin costos cargados, de contado: costo del producto cargado; tarjeta y financiación no corresponden; el resto FALTA (nada inventado)',
    u0.tipo === 'estimada' && u0.moneda === 'USD' && u0.precio === 1000 && montoDe(u0, 'costo_producto').monto === 700
    && montoDe(u0, 'comision_tarjeta').estado === 'no_corresponde' && montoDe(u0, 'costo_financiacion').estado === 'no_corresponde'
    && ['comision_vendedor', 'comision_bancaria', 'gastos_directos'].every((k) => montoDe(u0, k).estado === 'falta' && montoDe(u0, k).monto === null)
    && u0.completa === false && JSON.stringify(u0.faltan) === JSON.stringify(['comision_vendedor', 'comision_bancaria', 'gastos_directos']), JSON.stringify(u0));
  check('5 Parcial: la rentabilidad se calcula con lo cargado (1000 − 700 = 300; 30 %)', u0.rentabilidad === 300 && u0.rentabilidad_pct === 30, JSON.stringify([u0.rentabilidad, u0.rentabilidad_pct]));
  check('5 Un costo del producto sin cargar (0) es "falta", nunca cero', montoDe(s0, 'costo_producto').estado === 'falta' && s0.faltan.includes('costo_producto') && !s0.completa);
  // Carga de conceptos (admin, desde el CRM web).
  const F = 'franco@prueba.invalid';
  await guardarConcepto(db, F, 'im', 'comision_vendedor', 'contado', null, 'fijo_usd', 20, '{}', 'Comisión por equipo');
  await guardarConcepto(db, F, 'im', 'comision_bancaria', 'contado', null, 'porcentaje', 1, '{}', 'Transferencia');
  await guardarConcepto(db, F, 'im', 'gastos_directos', 'contado', null, 'fijo_usd', 5, '{}', 'Embalaje');
  const u1 = (await rentabilidad(db, [id])).cuerpo.unidades[0];
  check('5 Con todo cargado, de contado: completa; 1000 − 700 − 20 − 1 % (10) − 5 = 265', u1.completa === true && u1.faltan.length === 0 && u1.rentabilidad === 265
    && montoDe(u1, 'comision_bancaria').monto === 10, JSON.stringify(u1));
  // Bancarizada en 6: la financiación de ese plan YA trae la comisión de la tarjeta → la comisión no se suma aparte.
  for (const k of ['comision_vendedor', 'comision_bancaria', 'gastos_directos']) await guardarConcepto(db, F, 'im', k, 'bancarizada', null, 'fijo_usd', k === 'comision_bancaria' ? 0 : 10, '{}', '');
  await guardarConcepto(db, F, 'im', 'costo_financiacion', 'bancarizada', 6, 'porcentaje', 10, '{comision_tarjeta}', 'Incluye la comisión de la tarjeta');
  await guardarConcepto(db, F, 'im', 'comision_tarjeta', 'bancarizada', null, 'porcentaje', 3, '{}', 'Comisión tarjeta');
  const u6 = (await rentabilidad(db, [id], { metodo: 'bancarizada', cuotas: 6 })).cuerpo.unidades[0];
  // Precio del plan: 6 × 381.833 = 2.290.998 / 1580 = 1450.00
  check('5 Bancarizada en 6: el precio es lo que paga el cliente en ese plan (6 × 381.833 / 1580 = 1450)', u6.precio === 1450 && u6.pago.metodo === 'bancarizada' && u6.pago.cuotas === 6, JSON.stringify(u6.pago) + u6.precio);
  check('5 Un mismo cargo nunca dos veces: la comisión de la tarjeta queda "no corresponde" (incluida en la financiación) aunque tenga valor cargado',
    montoDe(u6, 'comision_tarjeta').estado === 'no_corresponde' && montoDe(u6, 'comision_tarjeta').incluidoEn === 'costo_financiacion' && montoDe(u6, 'costo_financiacion').monto === 145
    && u6.rentabilidad === 1450 - 700 - 10 - 0 - 145 - 10 && u6.completa === true, JSON.stringify(u6.componentes));
  const u3 = (await rentabilidad(db, [id], { metodo: 'bancarizada', cuotas: 3 })).cuerpo.unidades[0];
  check('5 Bancarizada en 3 (sin financiación cargada para 3): la comisión de la tarjeta SÍ se cuenta y la financiación FALTA',
    montoDe(u3, 'comision_tarjeta').estado === 'cargado' && montoDe(u3, 'costo_financiacion').estado === 'falta' && !u3.completa, JSON.stringify(u3.componentes));
  const pagoMalo = await rentabilidad(db, [id], { metodo: 'bancarizada', cuotas: 9 }), pagoMacro = await rentabilidad(db, [id], { metodo: 'macro', cuotas: 6 }),
    pagoRaro = await rentabilidad(db, [id], { metodo: 'contado', cuotas: 3 }), pagoExtra = await rentabilidad(db, [id], { metodo: 'contado', descuento: 10 });
  check('5 Un plan que no está visible (bancarizada 9), contado con cuotas o con un campo de más: PAGO_INVALIDO; Macro 6 sí',
    [pagoMalo, pagoRaro, pagoExtra].every((x) => x.status === 400 && x.cuerpo.codigo === 'PAGO_INVALIDO') && pagoMacro.status === 200, JSON.stringify([pagoMalo.cuerpo, pagoMacro.status]));
  const muchos = await rentabilidad(db, Array.from({ length: 51 }, () => uuid())), roto = await rentabilidad(db, ['no-es-uuid']);
  check('5 Más de 50 unidades o un id que no es UUID: 400', muchos.status === 400 && roto.status === 400);
  const vend = await falla(() => guardarConcepto(db, 'empleado@prueba.invalid', 'im', 'gastos_directos', 'contado', null, 'fijo_usd', 1, '{}', ''));
  check('5 Quien no es admin comercial no carga costos (NO_AUTORIZADO)', /NO_AUTORIZADO/.test(vend || ''), vend);
  const malos = [
    await falla(() => guardarConcepto(db, F, 'im', 'otro_concepto', 'contado', null, 'fijo_usd', 1, '{}', '')),
    await falla(() => guardarConcepto(db, F, 'im', 'gastos_directos', 'contado', 6, 'fijo_usd', 1, '{}', '')),
    await falla(() => guardarConcepto(db, F, 'im', 'gastos_directos', 'contado', null, 'porcentaje', 150, '{}', '')),
    await falla(() => guardarConcepto(db, F, 'im', 'gastos_directos', 'contado', null, 'fijo_usd', 1, '{gastos_directos}', '')),
  ];
  check('5 Un concepto desconocido, contado con cuotas, un porcentaje > 100 o un concepto que se incluye a sí mismo: rechazados', malos.every(Boolean), malos.join(' | '));
  await guardarConcepto(db, F, 'im', 'gastos_directos', 'contado', null, null, null, '{}', '');
  const hist = (await db.query(`SELECT count(*)::int n FROM public.mm_costos_conceptos_historial WHERE concepto = 'gastos_directos' AND metodo = 'contado'`)).rows[0].n;
  const u2 = (await rentabilidad(db, [id])).cuerpo.unidades[0];
  check('5 Dar de baja un concepto deja historial y vuelve a "falta"', hist === 2 && montoDe(u2, 'gastos_directos').estado === 'falta' && !u2.completa, `${hist}`);
  const cat = JSON.stringify((await catalogo(db)).cuerpo);
  check('5 El catálogo sigue sin costos ni rentabilidad', !/costo|rentab|comision/i.test(cat));
  const otraMarca = await rentabilidad(db, [id], null, 'parfum', 'im');
  check('5 Otra marca: MARCA_INCORRECTA', otraMarca.status === 403 && otraMarca.cuerpo.codigo === 'MARCA_INCORRECTA');
}

// ── 6 · Entrada y permisos ────────────────────────────────────────────────────
{
  const { db } = await base();
  const mal = await falla(() => comoAnon(db, () => db.query(`SELECT public.mm_catalogo('otro-secreto', $1::jsonb, 'im')`, [actor('lautaro')])));
  const desconocido = await falla(() => comoAnon(db, () => db.query(`SELECT public.mm_catalogo($1, '{"mm_usuario_id":"U-9999999999999999"}'::jsonb, 'im')`, [SECRETO_MM])));
  check('6 Secreto equivocado o actor desconocido: rechazado', mal !== null && /ACTOR_DESCONOCIDO/.test(desconocido || ''), `${mal} | ${desconocido}`);
  const web = await falla(() => comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`SELECT public.mm_catalogo($1, $2::jsonb, 'im')`, [SECRETO_MM, actor('franco')])));
  const tabla = await falla(() => comoAnon(db, () => db.query(`SELECT * FROM public.mm_costos_conceptos`)));
  check('6 El CRM web no ejecuta las lecturas de Mood Manager y nadie lee las tablas de costos directamente', /permission denied/.test(web || '') && /permission denied/.test(tabla || ''), `${web} | ${tabla}`);
  await db.query(`UPDATE public.comercial_usuarios SET activo = false, actualizado_por = 'p' WHERE mm_usuario_id = 'U-1000000000000003'`);
  const baja = await falla(() => catalogo(db));
  check('6 Un vendedor dado de baja no lee nada (NO_AUTORIZADO)', /NO_AUTORIZADO/.test(baja || ''), baja);
}

// ── 7 · Por la entrada real (api/_mm.js) con una imitación de PostgREST ───────
{
  const { db } = await base();
  const id = await unidad(db, { usd: 1000, costo: 700 }), id2 = await unidad(db, { usd: 850, costo: 600, modelo: 'iPhone 14', nombre: 'iPhone 14 128GB' });
  const pgrst = await levantarPostgrest(db);
  process.env.MM_ENTORNO = 'pruebas';
  process.env.MM_KEY_PRUEBAS = 'clave-de-mood-manager-PRUEBAS-comercial-0001';
  process.env.MM_RPC_SECRET = SECRETO_MM;
  process.env.SUPABASE_URL = pgrst.url;
  process.env.SUPABASE_ANON_KEY = 'anon-de-prueba';
  const require = createRequire(import.meta.url);
  const mm = require(path.join(AQUI, '../../api/_mm.js'));
  const log = console.log; console.log = (...a) => { if (!String(a[0]).startsWith('mm:')) log(...a); };
  let ip = 0;
  const pedir = async (ruta, query = {}, quien = ACTORES.lautaro.mm) => {
    const res = { code: 0, headers: {}, body: null, status(c) { this.code = c; return this; }, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, json(b) { this.body = b; } };
    await mm({ method: 'GET', headers: { 'x-mm-key': process.env.MM_KEY_PRUEBAS, 'x-mm-actor': quien, 'x-forwarded-for': `10.8.0.${++ip % 250}` }, query: { ...query, ruta } }, res);
    return res;
  };
  try {
    const c = await pedir('condiciones', { negocio: 'im' });
    check('7 GET condiciones por la entrada real: cotización con fecha y financiación', c.code === 200 && c.body.cotizacion.valor === 1580 && c.body.financiacion.bancarizadas.length === 3, JSON.stringify(c.body));
    const k = await pedir('catalogo', { negocio: 'im' });
    check('7 GET catalogo por la entrada real: las 2 unidades con precios de la base y sin costos', k.code === 200 && k.body.unidades.length === 2 && !/costo/i.test(JSON.stringify(k.body)), JSON.stringify(k.body).slice(0, 300));
    const r = await pedir('rentabilidad', { negocio: 'im', unidades: `${id},${id2.toUpperCase()}`, metodo: 'bancarizada', cuotas: '6' });
    check('7 GET rentabilidad por la entrada real (unidades separadas por coma, plan bancarizada 6): una fila por unidad, estimada',
      r.code === 200 && r.body.unidades.length === 2 && r.body.unidades.every((u) => u.tipo === 'estimada' && u.pago.cuotas === 6), JSON.stringify(r.body).slice(0, 300));
    const sinUnidades = await pedir('rentabilidad', { negocio: 'im' }), roto = await pedir('rentabilidad', { negocio: 'im', unidades: 'x' }),
      pagoMalo = await pedir('rentabilidad', { negocio: 'im', unidades: id, metodo: 'cripto' }), cuotasMal = await pedir('rentabilidad', { negocio: 'im', unidades: id, metodo: 'bancarizada', cuotas: '6.5' }),
      planOculto = await pedir('rentabilidad', { negocio: 'im', unidades: id, metodo: 'bancarizada', cuotas: '9' });

    check('7 Sin unidades o con un id roto: 400 DATOS_INVALIDOS; un método o unas cuotas imposibles: 400 PAGO_INVALIDO; un plan oculto lo rechaza la base (400 PAGO_INVALIDO)',
      sinUnidades.code === 400 && sinUnidades.body.codigo === 'DATOS_INVALIDOS' && roto.code === 400 && pagoMalo.code === 400 && pagoMalo.body.codigo === 'PAGO_INVALIDO'
      && cuotasMal.body.codigo === 'PAGO_INVALIDO' && planOculto.code === 400 && planOculto.body.codigo === 'PAGO_INVALIDO', JSON.stringify([sinUnidades.body, pagoMalo.body, planOculto.body]));
    const otra = await pedir('catalogo', { negocio: 'im' }, ACTORES.parfum.mm);
    check('7 Una vendedora de otra marca: 403 MARCA_INCORRECTA (lo decide la base)', otra.code === 403 && otra.body.codigo === 'MARCA_INCORRECTA', JSON.stringify(otra.body));

  } finally { console.log = log; await pgrst.cerrar(); }
}

// ── 8 · Revisión de Codex, bloque B (ronda 1) ─────────────────────────────────
{
  const { db } = await base();
  // 8.1 Redondeo: la MISMA aritmética que la web (JavaScript: doble precisión y Math.round), también en los casos límite.
  const pag = (l, c, coefs) => ({ listaFactor: l, contadoFactor: c, bancarizadas: coefs.map(([n, coef]) => ({ cuotas: n, coef })), macro: [] });
  const r1 = (await db.query(`SELECT public.mm__precios(100005, 1, $1::jsonb) AS r`, [JSON.stringify(pag(1, 1, [[3, 2.3]]))])).rows[0].r;
  check('8.1 Lista 100.005 × 2,3 en 3 cuotas: 3 × 76.670 = 230.010, como la web (NUMERIC exacto daba 76.671)',
    r1.cuotas.bancarizadas[0].monto === 76670 && r1.cuotas.bancarizadas[0].total === 230010, JSON.stringify(r1.cuotas));
  const web = (usd, cot, l, c, coefs) => {
    const base = Math.round(usd * cot), lista = Math.round(base * l);
    return { contado: Math.round(base * c), lista, cuotas: Object.fromEntries(coefs.map(([n, coef]) => { const mes = Math.round(Math.round(lista * coef) / n); return [`${n}|${coef}`, [mes, mes * n]]; })) };
  };
  const casos = [];
  let semilla = 7;
  const azar = () => { semilla = (semilla * 1103515245 + 12345) % 2147483648; return semilla / 2147483648; };
  const COTS = [1580, 1234.56, 999.99, 1475.25, 1100.1, 1.5, 1325.333];
  const LISTAS = [1.45, 1.3, 1.7777, 2.15, 1];
  const CONT = [1, 0.95, 1.07, 0.9];
  const COEFS = [[3, 0.9], [6, 0.86], [9, 1.05], [12, 1.1], [3, 2.3], [6, 1.15], [12, 2.95]];
  for (let i = 0; i < 1500; i++) {
    casos.push({ usd: 1 + Math.floor(azar() * 6000), cot: COTS[Math.floor(azar() * COTS.length)], l: LISTAS[Math.floor(azar() * LISTAS.length)], c: CONT[Math.floor(azar() * CONT.length)] });
  }
  const { rows } = await db.query(`SELECT (x ->> 'i')::int i, public.mm__precios((x ->> 'usd')::int, (x ->> 'cot')::numeric,
      jsonb_build_object('listaFactor', (x -> 'l'), 'contadoFactor', (x -> 'c'), 'bancarizadas', $2::jsonb, 'macro', '[]'::jsonb)) r
      FROM jsonb_array_elements($1::jsonb) x`, [JSON.stringify(casos.map((k, i) => ({ i, ...k }))), JSON.stringify(COEFS.map(([n, coef]) => ({ cuotas: n, coef })))]);
  const distintos = rows.filter(({ i, r }) => {
    const k = casos[i], w = web(k.usd, k.cot, k.l, k.c, COEFS);
    return r.precioContado !== w.contado || r.precioLista !== w.lista || r.cuotas.bancarizadas.length !== COEFS.length
      || r.cuotas.bancarizadas.some((q) => { const e = w.cuotas[`${q.cuotas}|${q.coef}`]; return !e || q.monto !== e[0] || q.total !== e[1]; });
  });
  check('8.1 1.500 combinaciones al azar (cotizaciones y factores con decimales, coeficientes hasta 2,95): contado, lista y cada cuota iguales a la web',
    rows.length === 1500 && distintos.length === 0, JSON.stringify(distintos.slice(0, 3)));
  // 8.2 Financiación mal cargada: nivel visible sin cantidad o sin coeficiente numérico; contado_factor no positivo.
  const pagosCon = async (cfg) => { await db.query(`UPDATE public.configuracion SET valor = $1 WHERE clave = 'pagos_config'`, [JSON.stringify(cfg)]); return (await db.query('SELECT public.mm__pagos() AS r')).rows[0].r; };
  const sinN = await pagosCon({ ...PAGOS, otros: { cuotas: [{ coef: 1, mostrar: true }] } });
  const coefTexto = await pagosCon({ ...PAGOS, otros: { cuotas: [{ n: 3, coef: '1', mostrar: true }] } });
  const contadoCero = await pagosCon({ ...PAGOS, contado_factor: 0 });
  const contadoAlto = await pagosCon({ ...PAGOS, contado_factor: 3.5 });
  await pagosCon(PAGOS);
  check('8.2 Un nivel visible sin cantidad o con el coeficiente como texto, o un contado_factor 0: la financiación no se usa; 3,5 sí (la web no le pone rango)',
    sinN === null && coefTexto === null && contadoCero === null && contadoAlto !== null, JSON.stringify([sinN, coefTexto, contadoCero, !!contadoAlto]));
  // 8.3 Plan sin método.
  const id = await unidad(db, { usd: 1000, cot: 1200, costo: 700 });
  const sinMetodo = await rentabilidad(db, [id], { cuotas: 6 });
  const metodoNum = await rentabilidad(db, [id], { metodo: 1, cuotas: 6 });
  check('8.3 Un plan sin método (o con un método que no es texto): PAGO_INVALIDO', [sinMetodo, metodoNum].every((x) => x.status === 400 && x.cuerpo.codigo === 'PAGO_INVALIDO'), JSON.stringify([sinMetodo, metodoNum]));
  // 8.4 ref_blue: otros roles, borrado, cambio de clave; historial solo de lo aplicado.
  await db.exec(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF; END $$;
                 GRANT SELECT, INSERT, UPDATE, DELETE ON public.configuracion TO service_role;`);
  const h0 = (await db.query('SELECT count(*)::int n FROM public.cotizacion_historial')).rows[0].n;
  const comoRol = async (rol, sql) => { await db.query(`SET ROLE ${rol}`); try { return await falla(() => db.query(sql)); } finally { await db.query('RESET ROLE'); } };
  const sr = await comoRol('service_role', `UPDATE public.configuracion SET valor = '1600' WHERE clave = 'ref_blue'`);
  const srIns = await comoRol('service_role', `INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1601') ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`);
  const srDel = await comoRol('service_role', `DELETE FROM public.configuracion WHERE clave = 'ref_blue'`);
  const adminDel = await falla(() => comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`DELETE FROM public.configuracion WHERE clave = 'ref_blue'`)));
  const adminRen = await falla(() => comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`UPDATE public.configuracion SET clave = 'ref_blue_vieja' WHERE clave = 'ref_blue'`)));
  const h1 = (await db.query('SELECT count(*)::int n FROM public.cotizacion_historial')).rows[0].n;
  const sigue = (await db.query(`SELECT valor FROM public.configuracion WHERE clave = 'ref_blue'`)).rows[0]?.valor;
  check('8.4 service_role no cambia, no crea ni borra ref_blue; un admin del CRM web no la borra ni le cambia la clave; nada queda en el historial',
    [sr, srIns, srDel, adminDel, adminRen].every((e) => /NO_AUTORIZADO/.test(e || '')) && h1 === h0 && sigue === '1580', JSON.stringify([sr, srIns, srDel, adminDel, adminRen, h0, h1, sigue]));
  await comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1590') ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`));
  const h2 = (await db.query('SELECT valor, anterior, actualizado_por FROM public.cotizacion_historial ORDER BY id DESC LIMIT 2')).rows;
  check('8.4 El upsert del Panel deja UNA fila (la escritura aplicada) con valor, anterior y quién',
    (await db.query('SELECT count(*)::int n FROM public.cotizacion_historial')).rows[0].n === h1 + 1 && Number(h2[0].valor) === 1590 && Number(h2[0].anterior) === 1580 && h2[0].actualizado_por === 'franco@prueba.invalid', JSON.stringify(h2));
  await db.query(`UPDATE public.configuracion SET clave = 'ref_blue_vieja' WHERE clave = 'ref_blue'`);
  const sinRef = (await db.query('SELECT public.mm__cotizacion() AS r')).rows[0].r;
  await db.query(`UPDATE public.configuracion SET clave = 'ref_blue' WHERE clave = 'ref_blue_vieja'`);
  const vuelta = (await db.query('SELECT actualizado_por, anterior FROM public.cotizacion_historial ORDER BY id DESC LIMIT 1')).rows[0];
  check('8.4 Desde el SQL Editor se puede renombrar: sin ref_blue no hay cotización; al volver queda en el historial como "sql: postgres"',
    sinRef === null && vuelta.actualizado_por === 'sql: postgres' && vuelta.anterior === null, JSON.stringify([sinRef, vuelta]));
  const pcEmp = await falla(() => comoWeb(db, 'authenticated', 'empleado@prueba.invalid', () => db.query(`UPDATE public.configuracion SET valor = valor WHERE clave = 'pagos_config'`)));
  const pcSr = await comoRol('service_role', `UPDATE public.configuracion SET valor = '{}' WHERE clave = 'pagos_config'`);
  const pcAdm = await falla(() => comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('pagos_config', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify(PAGOS)])));
  check('8.4 La financiación (pagos_config) la cambia un admin comercial; un empleado del CRM web o service_role, no',
    /NO_AUTORIZADO/.test(pcEmp || '') && /NO_AUTORIZADO/.test(pcSr || '') && pcAdm === null, JSON.stringify([pcEmp, pcSr, pcAdm]));
  // 8.5 Costos: un valor vacío no pasa; ciclos y dos dueños de un mismo concepto dejan la estimada incompleta.
  const F = 'franco@prueba.invalid';
  const vacio = await falla(() => guardarConcepto(db, F, 'im', 'gastos_directos', 'contado', null, 'porcentaje', null, '{}', ''));
  const vacioFijo = await falla(() => db.query(`INSERT INTO public.mm_costos_conceptos (marca, concepto, metodo, tipo, valor, actualizado_por) VALUES ('im', 'gastos_directos', 'contado', 'fijo_usd', NULL, 'x')`));
  check('8.5 Un porcentaje o un fijo sin valor: rechazado por la base', /mm_costos_valor_ck|check/i.test(vacio || '') && /mm_costos_valor_ck|check/i.test(vacioFijo || ''), JSON.stringify([vacio, vacioFijo]));
  await guardarConcepto(db, F, 'im', 'comision_vendedor', 'contado', null, 'fijo_usd', 20, '{}', '');
  await guardarConcepto(db, F, 'im', 'gastos_directos', 'contado', null, 'fijo_usd', 5, '{}', '');
  await guardarConcepto(db, F, 'im', 'comision_bancaria', 'contado', null, 'porcentaje', 1, '{gastos_directos}', 'ciclo A');
  await guardarConcepto(db, F, 'im', 'gastos_directos', 'contado', null, 'fijo_usd', 5, '{comision_bancaria}', 'ciclo B');
  const ciclo = (await rentabilidad(db, [id])).cuerpo.unidades[0];
  check('8.5 Ciclo (bancaria incluye gastos y gastos incluye bancaria): los dos "falta" y la estimada incompleta (nunca completa sin descontar ninguno)',
    montoDe(ciclo, 'comision_bancaria').estado === 'falta' && montoDe(ciclo, 'gastos_directos').estado === 'falta' && ciclo.completa === false
    && ciclo.faltan.includes('comision_bancaria') && ciclo.faltan.includes('gastos_directos'), JSON.stringify(ciclo.componentes));
  await guardarConcepto(db, F, 'im', 'gastos_directos', 'contado', null, 'fijo_usd', 5, '{}', '');
  await guardarConcepto(db, F, 'im', 'comision_bancaria', 'contado', null, 'porcentaje', 1, '{}', '');
  await guardarConcepto(db, F, 'im', 'comision_vendedor', 'contado', null, 'fijo_usd', 20, '{comision_bancaria}', 'dueño 1');
  await guardarConcepto(db, F, 'im', 'gastos_directos', 'contado', null, 'fijo_usd', 5, '{comision_bancaria}', 'dueño 2');
  const dos = (await rentabilidad(db, [id])).cuerpo.unidades[0];
  check('8.5 Dos cargos que se cobran incluyen la misma comisión: los tres "falta" (no se cuenta dos veces ni se da por completa)',
    ['comision_bancaria', 'comision_vendedor', 'gastos_directos'].every((k) => montoDe(dos, k).estado === 'falta') && dos.completa === false, JSON.stringify(dos.componentes));
  await guardarConcepto(db, F, 'im', 'gastos_directos', 'contado', null, 'fijo_usd', 5, '{}', '');
  await guardarConcepto(db, F, 'im', 'comision_vendedor', 'contado', null, 'no_corresponde', null, '{comision_bancaria}', 'no se cobra');
  const dueñoNoCobra = (await rentabilidad(db, [id])).cuerpo.unidades[0];
  check('8.5 Un concepto "no corresponde" no puede contener a otro: la comisión bancaria se descuenta igual',
    montoDe(dueñoNoCobra, 'comision_bancaria').estado === 'cargado' && dueñoNoCobra.completa === true && dueñoNoCobra.rubro === 'iphone', JSON.stringify(dueñoNoCobra));
  // 8.6 Rubros: un admin de una sola marca no toca un rubro de la otra.
  await db.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('soloim@prueba.invalid', true)`);
  await db.query(`INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, auth_user_id, auth_email, rol, marcas, creado_por, actualizado_por)
                  VALUES ('U-5000000000000005', 'Admin solo IM', $1, 'soloim@prueba.invalid', 'admin', '{im}', 'prueba', 'prueba')`, [crypto.createHash('md5').update('soloim@prueba.invalid').digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')]);
  const rg = (...a) => falla(() => comoWeb(db, 'authenticated', 'soloim@prueba.invalid', () => db.query('SELECT public.rubro_marca_guardar($1, $2, $3, $4)', a)));
  const llevar = await rg('perfumeria', 'im', false, false), soltar = await rg('perfumeria', null, false, false), propio = await rg('android', 'im', false, false);
  const perf = (await db.query(`SELECT marca FROM public.rubros_marca WHERE rubro = 'perfumeria'`)).rows[0].marca;
  check('8.6 Un admin solo de iPhone Mood no se lleva ni deja sin marca un rubro de IM Parfum; el suyo sí lo cambia',
    /NO_AUTORIZADO/.test(llevar || '') && /NO_AUTORIZADO/.test(soltar || '') && propio === null && perf === 'parfum', JSON.stringify([llevar, soltar, propio, perf]));
  // 8.8 Las dos lecturas de la pestaña Mood Manager del Panel: solo admins comerciales (y de esa marca, los costos).
  const lr = await comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query('SELECT public.rubros_marca_listar() AS r')).then((x) => x.rows[0].r);
  const lc = await comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`SELECT public.mm_costos_conceptos_listar('im') AS r`)).then((x) => x.rows[0].r);
  const le = await falla(() => comoWeb(db, 'authenticated', 'empleado@prueba.invalid', () => db.query('SELECT public.rubros_marca_listar()')));
  const lp = await falla(() => comoWeb(db, 'authenticated', 'soloim@prueba.invalid', () => db.query(`SELECT public.mm_costos_conceptos_listar('parfum')`)));
  const la = await falla(() => comoAnon(db, () => db.query(`SELECT public.mm_costos_conceptos_listar('im')`)));
  check('8.8 Panel: un admin lista rubros y costos; un empleado o un admin de otra marca, no; anon no tiene permiso',
    lr.length === 14 && lc.some((c) => c.concepto === 'comision_vendedor' && c.metodo === 'contado') && /NO_AUTORIZADO/.test(le || '') && /NO_AUTORIZADO/.test(lp || '') && /permission denied/i.test(la || ''),
    JSON.stringify([lr.length, lc.length, le, lp, la]));
  // 8.7 Sin existencias o con un precio que redondea a 0 USD: fuera del catálogo y de la rentabilidad.
  const sinStock = (await db.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, color, estado_producto, precio_ars, cotizacion, costo_usd, cantidad, estado_inventario)
      VALUES ('iPhone 14', 'iphone', 'iPhone 14', '128GB', 'Azul', 'Nuevo / Sellado', 1200000, 1200, 500, 0, 'disponible') RETURNING id`)).rows[0].id;
  const cero = (await db.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, color, estado_producto, precio_ars, cotizacion, costo_usd, cantidad, estado_inventario)
      VALUES ('iPhone 14', 'iphone', 'iPhone 14', '128GB', 'Rojo', 'Nuevo / Sellado', 400, 1200, 500, 1, 'disponible') RETURNING id`)).rows[0].id;
  const ids = (await catalogo(db)).cuerpo.unidades.map((u) => u.id);
  const rr = (await rentabilidad(db, [sinStock, cero])).cuerpo.unidades;
  check('8.7 Una unidad disponible sin existencias o con precio de 0 USD no aparece en el catálogo ni en la rentabilidad',
    !ids.includes(sinStock) && !ids.includes(cero) && rr.length === 0, JSON.stringify([ids.length, rr.length]));

  // ===== 9. Revisión de Codex, bloque B, vuelta 2 =====
  // 9.1 Montos grandes: sin el corte a 15 cifras de float8 → numeric; más de 1.000.000 USD por unidad, afuera.
  const COEF9 = [[3, 2.95], [12, 1]];
  const g = (await db.query(`SELECT public.mm__precios(999999, 999999999.999999, $1::jsonb) AS r`, [JSON.stringify(pag(1, 1, COEF9))])).rows[0].r;
  const wg = web(999999, 999999999.999999, 1, 1, COEF9);
  check('9.1 999.999 USD con una cotización de 999.999.999,999999: contado, lista y cuotas iguales a la web, al último dígito',
    g.precioContado === wg.contado && g.precioLista === wg.lista && g.cuotas.bancarizadas.length === COEF9.length && g.cuotas.bancarizadas.every((q) => { const e = wg.cuotas[`${q.cuotas}|${q.coef}`]; return e && q.monto === e[0] && q.total === e[1]; }),
    JSON.stringify([g, wg]));
  const enorme = (await db.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, color, estado_producto, precio_ars, cotizacion, costo_usd, cantidad, estado_inventario)
      VALUES ('iPhone 14', 'iphone', 'iPhone 14', '128GB', 'Verde', 'Nuevo / Sellado', 1000001 * 1200, 1200, 500, 1, 'disponible') RETURNING id`)).rows[0].id;
  check('9.1 Una unidad de más de 1.000.000 USD (límite técnico) no se ofrece', !(await catalogo(db)).cuerpo.unidades.some((u) => u.id === enorme));
  // 9.2 Renombres hacia o desde las claves comerciales, solo por SQL.
  await db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('otra_clave', '1700'), ('otra_clave_2', '{}') ON CONFLICT (clave) DO NOTHING`);
  const web9 = (sql) => falla(() => comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(sql)));
  const haciaRef = await web9(`UPDATE public.configuracion SET clave = 'ref_blue' WHERE clave = 'otra_clave'`);
  const desdePc = await web9(`UPDATE public.configuracion SET clave = 'pagos_vieja' WHERE clave = 'pagos_config'`);
  const haciaPc = await web9(`UPDATE public.configuracion SET clave = 'pagos_config' WHERE clave = 'otra_clave_2'`);
  const borraPc = await web9(`DELETE FROM public.configuracion WHERE clave = 'pagos_config'`);
  check('9.2 Un admin del CRM web no renombra otra clave a ref_blue ni a pagos_config, ni le saca la clave a pagos_config, ni la borra',
    [haciaRef, desdePc, haciaPc, borraPc].every((e) => /NO_AUTORIZADO/.test(e || '')) && (await db.query('SELECT public.mm__pagos() AS r')).rows[0].r !== null,
    JSON.stringify([haciaRef, desdePc, haciaPc, borraPc]));
  // 9.3 Alta de un rubro: toma el candado del rubro antes de leer (dos altas a la vez se hacen de a una).
  await db.query('BEGIN');
  await comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`SELECT public.rubro_marca_guardar('rubro_nuevo_9', 'im', false)`));
  // El candado de ESE rubro (la clave de 64 bits se guarda partida en classid y objid).
  const candados = (await db.query(`SELECT count(*)::int n FROM pg_locks WHERE locktype = 'advisory' AND granted
      AND ((classid::bigint << 32) | objid::bigint) = hashtextextended('rubros_marca:rubro_nuevo_9', 0)`)).rows[0].n;
  await db.query('ROLLBACK');
  check('9.3 rubro_marca_guardar toma el candado de ESE rubro durante la transacción', candados === 1, String(candados));
  // 9.4 Un concepto incluido en un cargo que quedó "falta" también es "falta" (su monto no se descontó).
  await guardarConcepto(db, F, 'im', 'comision_vendedor', 'contado', null, 'fijo_usd', 20, '{}', '');
  await guardarConcepto(db, F, 'im', 'comision_bancaria', 'contado', null, 'porcentaje', 1, '{}', '');
  await guardarConcepto(db, F, 'im', 'gastos_directos', 'contado', null, 'fijo_usd', 5, '{comision_bancaria}', 'dueño contenido');
  await guardarConcepto(db, F, 'im', 'comision_vendedor', 'contado', null, 'fijo_usd', 20, '{gastos_directos}', 'contiene al dueño');
  await guardarConcepto(db, F, 'im', 'comision_bancaria', 'contado', null, 'porcentaje', 1, '{}', '');
  const cadena = (await rentabilidad(db, [id])).cuerpo.unidades[0];
  check('9.4 Vendedor incluye gastos y gastos incluye bancaria (cadena): gastos "falta" y la bancaria también, nunca "incluida en" un cargo sin descontar',
    montoDe(cadena, 'gastos_directos').estado === 'falta' && montoDe(cadena, 'comision_bancaria').estado === 'falta' && !montoDe(cadena, 'comision_bancaria').incluidoEn && cadena.completa === false,
    JSON.stringify(cadena.componentes));
  // 9.5 Volver a correr el script con una fila vieja inválida: no aborta, y la verificación lo señala; disparadores en modo réplica = ❌.
  await db.query('ALTER TABLE public.mm_costos_conceptos DROP CONSTRAINT mm_costos_valor_ck');
  await db.query(`INSERT INTO public.mm_costos_conceptos (marca, concepto, metodo, cuotas, tipo, valor, actualizado_por) VALUES ('parfum', 'gastos_directos', 'macro', 3, 'porcentaje', NULL, 'viejo')`);
  let rerun = null, v9 = {};
  try { const s = await db.exec(SQL('mm_comercial.sql')); v9 = Object.fromEntries(s.at(-1).rows.map((f) => [f.id, f.resultado])); } catch (e) { rerun = e.message; }
  await db.query(`DELETE FROM public.mm_costos_conceptos WHERE actualizado_por = 'viejo'`);
  await db.query('ALTER TABLE public.configuracion ENABLE REPLICA TRIGGER configuracion_ref_blue_cambio_tg');
  await db.query('ALTER TABLE public.configuracion ENABLE REPLICA TRIGGER configuracion_pagos_config_cambio_tg');
  const textoVerif = SQL('mm_comercial.sql'), desde = textoVerif.indexOf("SELECT id, control, CASE WHEN ok THEN");
  const vr = Object.fromEntries((await db.query(textoVerif.slice(desde).split(') c ORDER BY id;')[0] + ') c ORDER BY id').catch((e) => ({ rows: [{ id: 'error', resultado: e.message }] }))).rows.map((f) => [f.id, f.resultado]));
  await db.query('ALTER TABLE public.configuracion ENABLE TRIGGER configuracion_ref_blue_cambio_tg');
  await db.query('ALTER TABLE public.configuracion ENABLE TRIGGER configuracion_pagos_config_cambio_tg');
  check('9.5 Con una fila vieja sin valor, el script corre igual y 46.8 da ❌; 46.7 da ✅ con los 3 disparadores de pagos_config',
    rerun === null && v9['46.8'] === '❌' && v9['46.7'] === '✅' && v9['46.4'] === '✅', JSON.stringify([rerun, v9]));
  check('9.5 Disparadores en modo réplica (no corren en las escrituras del CRM): 46.4 y 46.7 dan ❌', vr['46.4'] === '❌' && vr['46.7'] === '❌', JSON.stringify(vr));
}

console.log(`\n${ok} pasan, ${fail} fallan de ${ok + fail}`);
process.exit(fail ? 1 : 0);

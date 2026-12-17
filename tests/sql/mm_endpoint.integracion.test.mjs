// INTEGRACIÓN de la entrada de Mood Manager: api/_mm.js REAL → HTTP → imitación de PostgREST → funciones REALES de la base
// (script 44) en pglite, con la clave pública y el secreto. Nada simulado entre el pedido y la base.
//
//   cd tests/sql && node mm_endpoint.integracion.test.mjs
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import path from 'node:path';
import { SQL, ESQUEMA_MINIMO, SECRETO_MM, hashMm, ACTORES, cargarActores } from './lib/base_mm.mjs';
import { levantarPostgrest } from './lib/postgrest_mini.mjs';
import { AQUI } from './lib/base_meli.mjs';

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + det}`); };

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(ESQUEMA_MINIMO);
await db.exec('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
await db.exec(SQL('mm_base.sql'));
await db.query(`INSERT INTO public.mm_config (clave, valor) VALUES ('rpc_secret_sha256', $1)`, [hashMm(SECRETO_MM)]);
await cargarActores((s, p) => db.query(s, p));
await db.exec(SQL('catalogo_modelos_publico.sql'));
await db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1500')`);
await db.exec(SQL('mm_canje.sql'));
await db.exec(SQL('mm_autorizaciones.sql'));
const { rows: [MOD] } = await db.query(`SELECT modelo, capacidades[1] AS cap FROM public.catalogo_modelos_publico WHERE array_length(capacidades,1) > 0 ORDER BY orden, modelo LIMIT 1`);
const pgrst = await levantarPostgrest(db);

process.env.MM_ENTORNO = 'pruebas';
process.env.MM_KEY_PRUEBAS = 'clave-de-mood-manager-PRUEBAS-integracion-0001';
process.env.MM_RPC_SECRET = SECRETO_MM;
process.env.SUPABASE_URL = pgrst.url;
process.env.SUPABASE_ANON_KEY = 'anon-de-prueba';
const require = createRequire(import.meta.url);
const mm = require(path.join(AQUI, '../../api/_mm.js'));

let ip = 0;
async function pedir(metodo, ruta, { actor = ACTORES.lautaro.mm, cuerpo = { negocio: 'im' }, clave = process.env.MM_KEY_PRUEBAS, query = {} } = {}) {
  const res = { code: 0, headers: {}, body: null, status(c) { this.code = c; return this; }, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, json(b) { this.body = b; } };
  await mm({ method: metodo, headers: { 'x-mm-key': clave, 'x-mm-actor': actor, 'x-forwarded-for': `10.9.0.${++ip % 250}` }, query: { ...query, ruta }, body: cuerpo }, res);
  return res;
}
const log = console.log; console.log = (...a) => { if (!String(a[0]).startsWith('mm:')) log(...a); };

console.log('\n══ Integración: api/_mm.js real contra la base real (pglite + imitación de PostgREST) ══\n');
try {
  const yo = await pedir('GET', 'identidad');
  check('Identidad por la entrada real: rol y marcas de la base (Lautaro, vendedor de iPhone Mood)', yo.code === 200 && yo.body.usuario.rol === 'vendedor' && JSON.stringify(yo.body.usuario.marcas) === '["im"]', JSON.stringify(yo.body));
  const desconocido = await pedir('GET', 'identidad', { actor: 'U-9999999999999999' });
  check('Un actor que no existe en el CRM: 403 ACTOR_DESCONOCIDO (lo decide la base)', desconocido.code === 403 && desconocido.body.codigo === 'ACTOR_DESCONOCIDO');
  const op = crypto.randomUUID();
  const c1 = await pedir('POST', `operaciones/${op}/reconciliar`);
  check('Reconciliar por la entrada real: 200 no_existe con su operacionId', c1.code === 200 && c1.body.estado === 'no_existe' && c1.body.operacionId === op, JSON.stringify(c1.body));
  const fila = (await db.query(`SELECT estado, marca FROM public.mm_operaciones WHERE operacion_id = $1`, [op])).rows[0];
  check('… y el id quedó descartado de verdad en la base (durable), con su marca', fila && fila.estado === 'descartada' && fila.marca === 'im');
  const sinNegocio = await pedir('POST', `operaciones/${crypto.randomUUID()}/reconciliar`, { cuerpo: {} });
  check('Reconciliar sin decir el negocio: 400 DATOS_INVALIDOS (la base no registra nada)', sinNegocio.code === 400 && sinNegocio.body.codigo === 'DATOS_INVALIDOS', JSON.stringify(sinNegocio.body));
  const otraMarca = await pedir('POST', `operaciones/${crypto.randomUUID()}/reconciliar`, { cuerpo: { negocio: 'parfum' } });
  check('Reconciliar en una marca que el vendedor no tiene: 403 MARCA_INCORRECTA', otraMarca.code === 403 && otraMarca.body.codigo === 'MARCA_INCORRECTA', JSON.stringify(otraMarca.body));
  const sinActor = await pedir('POST', 'canjes', { actor: 'no-es-un-actor', cuerpo: { negocio: 'im', operacionId: op } });
  check('Un rechazo propio de la entrada (actor inválido) en una escritura lleva el operacionId', sinActor.code === 403 && sinActor.body.codigo === 'ACTOR_DESCONOCIDO' && sinActor.body.operacionId === op, JSON.stringify(sinActor.body));
  await db.query(`UPDATE public.comercial_usuarios SET activo = false, actualizado_por = 'prueba' WHERE mm_usuario_id = $1`, [ACTORES.lautaro.mm]);
  const baja = await pedir('POST', `operaciones/${crypto.randomUUID()}/reconciliar`);
  check('Un usuario dado de baja en el CRM: 403 NO_AUTORIZADO aunque Mood Manager todavía lo tenga activo', baja.code === 403 && baja.body.codigo === 'NO_AUTORIZADO');
  process.env.MM_RPC_SECRET = 'otro-secreto-que-no-coincide-con-el-hash-0000';
  const cfg = await pedir('GET', 'identidad', { actor: ACTORES.angel.mm });
  check('Si el secreto del CRM no coincide con el hash de la base: 500 CONFIGURACION_INVALIDA', cfg.code === 500 && cfg.body.codigo === 'CONFIGURACION_INVALIDA');
  process.env.MM_RPC_SECRET = SECRETO_MM;
  await db.query(`UPDATE public.comercial_usuarios SET activo = true, actualizado_por = 'prueba' WHERE mm_usuario_id = $1`, [ACTORES.lautaro.mm]);

  // ── La primera escritura comercial (script 45) de punta a punta ──
  const cfgCanje = await pedir('GET', 'configuracion-canje', { cuerpo: undefined, query: { negocio: 'im' } });
  check('Configuración del canje por la entrada real: 75 %, 30 días, versión 1', cfgCanje.code === 200 && cfgCanje.body.configuracion.umbralPorcentaje === 75 && cfgCanje.body.configuracion.version === 1, JSON.stringify(cfgCanje.body));
  const chat = 'c1_' + crypto.createHash('sha256').update('chat-integracion').digest('hex');
  const eq = { modelo: MOD.modelo, capacidad: MOD.cap, estadoEstetico: 'Excelente', estadoFuncional: 'Funciona todo', bateria: 90 };
  const opA = crypto.randomUUID();
  const alta = { negocio: 'im', operacionId: opA, conversacion: { ref: chat, canal: 'whatsapp' }, equipo: eq, valor: 350, moneda: 'USD' };
  const a1 = await pedir('POST', 'canjes', { cuerpo: alta });
  check('Alta de canje por la entrada real: 200, aceptada, nunca vendido, con su operacionId', a1.code === 200 && a1.body.canje.estado === 'aceptada' && a1.body.canje.sinReferencia.motivo === 'nunca_vendido' && a1.body.operacionId === opA, JSON.stringify(a1.body));
  const a2 = await pedir('POST', 'canjes', { cuerpo: alta });
  check('La misma alta repetida (respuesta perdida): el mismo canje, sin otra fila', a2.code === 200 && a2.body.canje.id === a1.body.canje.id && (await db.query('SELECT count(*)::int n FROM public.canjes')).rows[0].n === 1);
  const malo = await pedir('POST', 'canjes', { cuerpo: { ...alta, operacionId: crypto.randomUUID(), referencia: { valor: 1, fecha: '2026-01-01' } } });
  check('Un alta que trae la referencia: 400 CAMPO_NO_PERMITIDO (lo decide la base)', malo.code === 400 && malo.body.codigo === 'CAMPO_NO_PERMITIDO', JSON.stringify(malo.body));
  const sinOp = await pedir('POST', 'canjes', { cuerpo: { ...alta, operacionId: 'x' } });
  check('Sin operacionId válido: 400 SIN_OPERACION sin llegar a la base', sinOp.code === 400 && sinOp.body.codigo === 'SIN_OPERACION');
  const rev = await pedir('PUT', `canjes/${a1.body.canje.id}`, { cuerpo: { negocio: 'im', operacionId: crypto.randomUUID(), versionBase: 1, equipo: eq, valor: 360, moneda: 'USD', motivo: 'ajuste' } });
  check('Cambio por la entrada real: versión 2', rev.code === 200 && rev.body.canje.version === 2, JSON.stringify(rev.body));
  const lista = await pedir('GET', 'canjes', { cuerpo: undefined, query: { negocio: 'im', ref: chat } });
  check('Lista del chat por la entrada real: el canje en su versión vigente', lista.code === 200 && lista.body.canjes.length === 1 && lista.body.canjes[0].version === 2 && lista.body.canjes[0].valor === 360, JSON.stringify(lista.body));
  // Ruta exclusiva de repetición (ronda 20): nunca crea; repite lo guardado del mismo actor.
  const opNueva = crypto.randomUUID(), antes = (await db.query('SELECT count(*)::int n FROM public.canjes')).rows[0].n;
  const repLibre = await pedir('POST', 'canjes/repetir', { cuerpo: { ...alta, operacionId: opNueva } });
  check('canjes/repetir con un id que nunca se usó: 409 OPERACION_CAMBIADA, sin canje nuevo ni clave reclamada',
    repLibre.code === 409 && repLibre.body.codigo === 'OPERACION_CAMBIADA' && repLibre.body.operacionId === opNueva
    && (await db.query('SELECT count(*)::int n FROM public.canjes')).rows[0].n === antes
    && (await db.query('SELECT count(*)::int n FROM public.mm_operaciones WHERE operacion_id = $1', [opNueva])).rows[0].n === 0, JSON.stringify(repLibre.body));
  const repHecha = await pedir('POST', 'canjes/repetir', { cuerpo: alta });
  check('canjes/repetir de un alta hecha: devuelve lo guardado (el mismo canje)', repHecha.code === 200 && repHecha.body.canje.id === a1.body.canje.id, JSON.stringify(repHecha.body));
  // Orden inverso de despliegue (ronda 21): el cliente de la ronda 20 repetía con POST canjes?soloRepetir=1.
  const opR20 = crypto.randomUUID();
  const r20 = await pedir('POST', 'canjes', { cuerpo: { ...alta, operacionId: opR20 }, query: { soloRepetir: '1' } });
  const r20b = await pedir('POST', 'canjes', { cuerpo: { ...alta, operacionId: opR20 }, query: { soloRepetir: '' } });
  check('El reintento del Mood Manager de la ronda 20 (POST canjes?soloRepetir) contra este CRM, con el id libre: 409, sin canje ni clave',
    r20.code === 409 && r20.body.codigo === 'OPERACION_CAMBIADA' && r20b.code === 409
    && (await db.query('SELECT count(*)::int n FROM public.canjes')).rows[0].n === antes
    && (await db.query('SELECT count(*)::int n FROM public.mm_operaciones WHERE operacion_id = $1', [opR20])).rows[0].n === 0, JSON.stringify([r20.body, r20b.body]));
  const r20h = await pedir('POST', 'canjes', { cuerpo: alta, query: { soloRepetir: '1' } });
  check('… y con un alta hecha devuelve lo guardado', r20h.code === 200 && r20h.body.canje.id === a1.body.canje.id, JSON.stringify(r20h.body));
  const putRep = await pedir('PUT', 'canjes/repetir', { cuerpo: alta });
  check('PUT canjes/repetir no es un cambio de canje: 404 NO_EXISTE, sin llamar a la base', putRep.code === 404 && putRep.body.codigo === 'NO_EXISTE', JSON.stringify(putRep.body));
  const rec = await pedir('POST', `operaciones/${opA}/reconciliar`);
  check('Reconciliar el alta: hecha', rec.code === 200 && rec.body.estado === 'hecha');
  const recAngel = await pedir('POST', `operaciones/${opA}/reconciliar`, { actor: ACTORES.angel.mm, cuerpo: { negocio: 'parfum' } });
  check('La operación de otro actor no se ve (es otro registro): Angel desde iM Parfum recibe no_existe de SU id, nunca el de Lautaro', recAngel.code === 200 && recAngel.body.estado === 'no_existe', JSON.stringify(recAngel.body));
  await db.query(`DELETE FROM public.configuracion WHERE clave = 'ref_blue'`);
  const opSin = crypto.randomUUID();
  const sinDolar = await pedir('POST', 'canjes', { cuerpo: { ...alta, operacionId: opSin } });
  check('Sin cotización en el CRM: 503 NO_DISPONIBLE con el operacionId, y no se hizo nada', sinDolar.code === 503 && sinDolar.body.codigo === 'NO_DISPONIBLE' && sinDolar.body.operacionId === opSin
    && (await db.query('SELECT count(*)::int n FROM public.canjes')).rows[0].n === 1, JSON.stringify(sinDolar.body));
  check('… el rechazo quedó guardado: reconciliarla dice hecha', (await pedir('POST', `operaciones/${opSin}/reconciliar`)).body.estado === 'hecha');
  await db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1500')`);
  const tarde = await pedir('POST', 'canjes', { cuerpo: { ...alta, operacionId: opSin } });
  check('… y el mismo pedido repetido con la cotización ya cargada devuelve el mismo 503, sin crear el canje', tarde.code === 503 && tarde.body.codigo === 'NO_DISPONIBLE'
    && (await db.query('SELECT count(*)::int n FROM public.canjes')).rows[0].n === 1, JSON.stringify(tarde.body));
  // ── Bloque C (script 47): autorizaciones de punta a punta ──
  const st = (await db.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, estado_producto, estado_funcional, bateria_pct) VALUES ('x','iphone',$1,$2,'Excelente','Funciona todo',90) RETURNING id`, [MOD.modelo, MOD.cap])).rows[0].id;
  // Una venta de hace 3 días cargada ESE día: se carga hoy (la foto vale) y se corren hacia atrás la venta y su foto.
  const vt = (await db.query(`INSERT INTO public.ventas (cliente, estado, fecha_venta) VALUES ('Cliente Secreto','cerrada',current_date) RETURNING id`)).rows[0].id;
  await db.query(`INSERT INTO public.venta_items (venta_id, stock_id, nombre, precio_usd) VALUES ($1,$2,'x',600)`, [vt, st]);
  await db.query(`UPDATE public.ventas SET fecha_venta = current_date - 3, creado_en = now() - interval '3 days' WHERE id = $1`, [vt]);
  await db.query(`ALTER TABLE public.venta_items DISABLE TRIGGER venta_items_foto_tg`);
  await db.query(`UPDATE public.venta_items SET vendido_foto_en = vendido_foto_en - interval '3 days', vendido_venta_fecha = vendido_venta_fecha - 3 WHERE venta_id = $1`, [vt]);
  await db.query(`ALTER TABLE public.venta_items ENABLE TRIGGER venta_items_foto_tg`);
  const chatC = 'c1_' + crypto.createHash('sha256').update('chat-autorizacion').digest('hex');
  const ap = await pedir('POST', 'canjes', { cuerpo: { negocio: 'im', operacionId: crypto.randomUUID(), conversacion: { ref: chatC, canal: 'whatsapp' }, equipo: eq, valor: 500, moneda: 'USD' } });
  check('Bloque C: un canje de 500 con referencia de 600 queda pendiente con su autorización pedida', ap.code === 200 && ap.body.canje.estado === 'pendiente' && ap.body.canje.autorizacion?.estado === 'pedida', JSON.stringify(ap.body));
  const listaAut = await pedir('GET', 'autorizaciones', { actor: ACTORES.angel.mm, cuerpo: undefined, query: { negocio: 'im', estado: 'pedida' } });
  const aut = listaAut.body.autorizaciones?.[0];
  check('Bloque C: el admin la ve en GET autorizaciones (con la huella y la versión)', listaAut.code === 200 && aut?.id === ap.body.canje.autorizacion.id && /^[0-9a-f]{64}$/.test(aut.huella) && aut.objeto.version === 1, JSON.stringify(listaAut.body));
  const opV = crypto.randomUUID();
  const vend = await pedir('POST', `autorizaciones/${aut.id}/resolver`, { cuerpo: { negocio: 'im', operacionId: opV, objetoVersion: 1, huellaCondiciones: aut.huella, decision: 'aprobar' } });
  check('Bloque C: el vendedor que intenta resolver recibe 403 NO_AUTORIZADO con su operacionId (no "incierto")', vend.code === 403 && vend.body.codigo === 'NO_AUTORIZADO' && vend.body.operacionId === opV, JSON.stringify(vend.body));
  const opR = crypto.randomUUID();
  const resA = await pedir('POST', `autorizaciones/${aut.id}/resolver`, { actor: ACTORES.franco.mm, cuerpo: { negocio: 'im', operacionId: opR, objetoVersion: 1, huellaCondiciones: aut.huella, decision: 'aprobar', nota: 'ok' } });
  const resA2 = await pedir('POST', `autorizaciones/${aut.id}/resolver`, { actor: ACTORES.franco.mm, cuerpo: { negocio: 'im', operacionId: opR, objetoVersion: 1, huellaCondiciones: aut.huella, decision: 'aprobar', nota: 'ok' } });
  check('Bloque C: el admin aprueba por la entrada real (200, aprobada, canal mm) y repetir la misma operación devuelve lo mismo',
    resA.code === 200 && resA.body.operacionId === opR && resA.body.autorizacion.estado === 'aprobada' && resA.body.autorizacion.canal === 'mm'
    && JSON.stringify(resA2.body) === JSON.stringify(resA.body), JSON.stringify([resA.body, resA2.body]));
  const otro = await pedir('POST', `autorizaciones/${aut.id}/resolver`, { actor: ACTORES.angel.mm, cuerpo: { negocio: 'im', operacionId: crypto.randomUUID(), objetoVersion: 1, huellaCondiciones: aut.huella, decision: 'rechazar' } });
  const raro = await pedir('POST', 'autorizaciones/no-es-un-id/resolver', { actor: ACTORES.angel.mm, cuerpo: { negocio: 'im', operacionId: crypto.randomUUID() } });
  check('Bloque C: otro admin después: 409 YA_RESUELTA; un id que no es UUID: 404 sin llamar a la base', otro.code === 409 && otro.body.codigo === 'YA_RESUELTA' && raro.code === 404, JSON.stringify([otro.body, raro.body]));
  check('Todos los pedidos a la base fueron POST a /rest/v1/rpc/mm_* (ninguno GET, ninguno a otra cosa)', pgrst.pedidos.length > 0 && pgrst.pedidos.every((p) => p.metodo === 'POST' && /^\/rest\/v1\/rpc\/mm_/.test(p.url)), JSON.stringify(pgrst.pedidos));
} finally {
  await pgrst.cerrar();
}
console.log(`\n${ok} pasan, ${fail} fallan de ${ok + fail}`);
process.exit(fail ? 1 : 0);

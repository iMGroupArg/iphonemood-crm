// INTEGRACIÓN de los presupuestos de Mood Manager (bloque D): api/_mm.js REAL → HTTP → imitación de PostgREST → funciones
// REALES de la base (scripts 44–47 y 49) en pglite, con la clave pública y el secreto. Nada simulado entre el pedido y la base.
//
//   cd tests/sql && node mm_presupuestos.integracion.test.mjs
//
// Recorre lo que hace el servidor de Mood Manager: simular → crear con la huella → leer → historial → preparar el envío →
// consumir el permiso → anotar el resultado → recuperación; y que una caída de la base en una escritura se informa INCIERTO.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import path from 'node:path';
import { SQL, ESQUEMA_MINIMO, SECRETO_MM, hashMm, ACTORES, cargarActores, comoWeb } from './lib/base_mm.mjs';
import { levantarPostgrest } from './lib/postgrest_mini.mjs';
import { AQUI } from './lib/base_meli.mjs';

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + String(det).slice(0, 600)}`); };
const uuid = () => crypto.randomUUID();

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(ESQUEMA_MINIMO);
await db.exec('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
await db.exec(SQL('catalogo_modelos_publico.sql'));
await db.exec(SQL('mm_base.sql'));
await db.query(`INSERT INTO public.mm_config (clave, valor) VALUES ('rpc_secret_sha256', $1)`, [hashMm(SECRETO_MM)]);
await cargarActores((s, p) => db.query(s, p));
await db.query(`INSERT INTO public.configuracion (clave, valor) VALUES ('ref_blue', '1500'), ('pagos_config', $1)`,
  [JSON.stringify({ contado_factor: 1, lista_factor: 1.45, otros: { cuotas: [{ n: 3, coef: 0.9, mostrar: true }] }, promo: { cuotas: [] } })]);
await db.exec(SQL('mm_canje.sql'));
await db.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('franco@prueba.invalid', true)`);
await db.exec(SQL('mm_comercial.sql'));
await comoWeb(db, 'authenticated', 'franco@prueba.invalid', () => db.query(`UPDATE public.configuracion SET valor = '1500' WHERE clave = 'ref_blue'`));
await db.exec(SQL('mm_autorizaciones.sql'));
await db.exec(SQL('mm_presupuestos.sql'));
const { rows: [EQ] } = await db.query(`INSERT INTO public.stock (nombre, categoria, modelo, storage, color, estado_producto, precio_ars, cotizacion, costo_usd, cantidad, estado_inventario)
    VALUES ('iPhone 15 128GB','iphone','iPhone 15','128GB','Negro','Nuevo / Sellado',1200000,1200,700,1,'disponible') RETURNING id`);
const pgrst = await levantarPostgrest(db);

process.env.MM_ENTORNO = 'pruebas';
process.env.MM_KEY_PRUEBAS = 'clave-de-mood-manager-PRUEBAS-integracion-0049';
process.env.MM_RPC_SECRET = SECRETO_MM;
process.env.SUPABASE_URL = pgrst.url;
process.env.SUPABASE_ANON_KEY = 'anon-de-prueba';
const require = createRequire(import.meta.url);
const mm = require(path.join(AQUI, '../../api/_mm.js'));

let ip = 0;
async function pedir(metodo, ruta, { actor = ACTORES.lautaro.mm, cuerpo = { negocio: 'im' }, query = {} } = {}) {
  const res = { code: 0, headers: {}, body: null, status(c) { this.code = c; return this; }, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, json(b) { this.body = b; } };
  const headers = { 'x-mm-key': process.env.MM_KEY_PRUEBAS, 'x-forwarded-for': `10.9.1.${++ip % 250}` };
  if (actor) headers['x-mm-actor'] = actor;
  await mm({ method: metodo, headers, query: { ...query, ruta }, body: cuerpo }, res);
  return res;
}
const log = console.log; console.log = (...a) => { if (!String(a[0]).startsWith('mm:')) log(...a); };
const chat = 'c1_' + crypto.createHash('sha256').update('chat-integracion-49').digest('hex');

console.log('\n══ Integración: presupuestos por api/_mm.js real contra la base real (pglite + imitación de PostgREST) ══\n');
try {
  const pedido = { conversacion: { ref: chat, canal: 'whatsapp' }, unidades: [EQ.id], canjes: [], pago: { metodo: 'bancarizada', cuotas: 3 } };
  const s = await pedir('POST', 'presupuestos/simular', { cuerpo: { negocio: 'im', ...pedido } });
  check('Simular por la entrada real: 200 con importes de la base, la huella y la rentabilidad interna', s.code === 200 && s.body.resumen.totalAPagar === 1500000
    && /^[0-9a-f]{64}$/.test(s.body.resumen.huella) && s.body.rentabilidad.tipo === 'estimada', JSON.stringify(s.body));
  const op = uuid();
  const c = await pedir('POST', 'presupuestos', { cuerpo: { negocio: 'im', operacionId: op, ...pedido, huella: s.body.resumen.huella } });
  const c2 = await pedir('POST', 'presupuestos', { cuerpo: { negocio: 'im', operacionId: op, ...pedido, huella: s.body.resumen.huella } });
  check('Crear por la entrada real: 200 vigente con su operacionId; repetir la misma operación devuelve el mismo', c.code === 200 && c.body.operacionId === op
    && c.body.presupuesto.estado === 'vigente' && c2.body.presupuesto.id === c.body.presupuesto.id, JSON.stringify([c.body, c2.body]));
  const id = c.body.presupuesto.id;
  const malH = await pedir('POST', 'presupuestos', { cuerpo: { negocio: 'im', operacionId: uuid(), ...pedido, huella: 'a'.repeat(64) } });
  check('Crear con una huella vieja: 409 PRECIO_CAMBIO con el resumen nuevo', malH.code === 409 && malH.body.codigo === 'PRECIO_CAMBIO' && malH.body.resumen, JSON.stringify(malH.body));
  const sinOp = await pedir('POST', 'presupuestos', { cuerpo: { negocio: 'im', ...pedido } });
  check('Crear sin operacionId: 400 SIN_OPERACION sin llegar a la base', sinOp.code === 400 && sinOp.body.codigo === 'SIN_OPERACION');
  const l = await pedir('GET', `presupuestos/${id}`, { cuerpo: undefined, query: { negocio: 'im' } });
  check('Leer por la entrada real: el presupuesto sin costos ni rentabilidad', l.code === 200 && l.body.presupuesto.id === id && !/rentab|costo/.test(JSON.stringify(l.body)), JSON.stringify(l.body));
  const raro = await pedir('GET', 'presupuestos/no-es-un-id', { cuerpo: undefined, query: { negocio: 'im' } });
  check('Un id que no es UUID: 404 sin llamar a la base', raro.code === 404);
  const h = await pedir('GET', 'presupuestos', { cuerpo: undefined, query: { negocio: 'im', ref: chat } });
  const hMal = await pedir('GET', 'presupuestos', { cuerpo: undefined, query: { negocio: 'im', antesEn: '2026-01-01T00:00:00Z' } });
  check('Historial por chat: el presupuesto; un cursor a medias: 400 sin llegar a la base', h.code === 200 && h.body.presupuestos.length === 1 && h.body.siguiente === null && hMal.code === 400, JSON.stringify([h.body, hMal.body]));
  const opE = uuid();
  const pr = await pedir('POST', `presupuestos/${id}/enviar`, { cuerpo: { negocio: 'im', operacionId: opE, reenviar: false } });
  const d = pr.body.despacho;
  check('Preparar el envío: 200 con el permiso de despacho, lo público y el token del link', pr.code === 200 && pr.body.operacionId === opE && /^[0-9a-f]{64}$/.test(d.token)
    && pr.body.publico.numero === c.body.presupuesto.numero && /^[0-9a-f]{32}$/.test(pr.body.token), JSON.stringify(pr.body));
  const malTok = await pedir('POST', `despachos/${d.id}/consumir`, { cuerpo: { token: 'x' } });
  check('Consumir con un token mal formado: 400 sin llegar a la base', malTok.code === 400 && malTok.body.codigo === 'DATOS_INVALIDOS');
  const cs = await pedir('POST', `despachos/${d.id}/consumir`, { cuerpo: { token: d.token } });
  check('Consumir el permiso por la entrada real: 200 (sin operación propia: no se informa incierto por eso)', cs.code === 200 && cs.body.iniciarDentroDeSegundos === 30, JSON.stringify(cs.body));
  const mk = await pedir('POST', `despachos/${d.id}/resultado`, { cuerpo: { token: d.token, resultado: 'enviado', mensajeRef: 'simulado-1' } });
  check('Anotar el resultado: 200 enviado, con la operación de la app', mk.code === 200 && mk.body.presupuesto.envio === 'enviado' && mk.body.operacionId === opE, JSON.stringify(mk.body));
  const rc = await pedir('POST', 'envios/recuperar', { actor: null, cuerpo: {} });
  check('La recuperación periódica por la entrada real, sin actor: 200', rc.code === 200 && rc.body.ok === true, JSON.stringify(rc.body));
  const tok = (await db.query(`SELECT token FROM public.mm_presupuestos WHERE id = $1`, [id])).rows[0].token;
  check('El token del link es el que guardó la base', tok === pr.body.token);
  check('Todos los pedidos a la base fueron POST a /rest/v1/rpc/mm_*', pgrst.pedidos.length > 0 && pgrst.pedidos.every((p) => p.metodo === 'POST' && /^\/rest\/v1\/rpc\/mm_/.test(p.url)), JSON.stringify(pgrst.pedidos.slice(-3)));
  // La base no contesta en una escritura: INCIERTO con el operacionId (nunca "falló" ni un reintento).
  await pgrst.cerrar();
  const opI = uuid();
  const inc = await pedir('POST', 'presupuestos', { cuerpo: { negocio: 'im', operacionId: opI, ...pedido, huella: s.body.resumen.huella } });
  const incC = await pedir('POST', `despachos/${d.id}/consumir`, { cuerpo: { token: d.token } });
  const incL = await pedir('GET', `presupuestos/${id}`, { cuerpo: undefined, query: { negocio: 'im' } });
  check('Base caída: crear → 502 INCIERTO con su operacionId; consumir → 502 INCIERTO; leer → 503', inc.code === 502 && inc.body.codigo === 'INCIERTO' && inc.body.operacionId === opI
    && incC.code === 502 && incL.code === 503, JSON.stringify([inc.body, incC.body, incL.body]));
} finally {
  await pgrst.cerrar().catch(() => {});
}
console.log(`\n${ok} pasan, ${fail} fallan de ${ok + fail}`);
process.exit(fail ? 1 : 0);

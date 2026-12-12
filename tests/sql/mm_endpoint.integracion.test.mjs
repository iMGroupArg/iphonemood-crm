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
const pgrst = await levantarPostgrest(db);

process.env.MM_ENTORNO = 'pruebas';
process.env.MM_KEY_PRUEBAS = 'clave-de-mood-manager-PRUEBAS-integracion-0001';
process.env.MM_RPC_SECRET = SECRETO_MM;
process.env.SUPABASE_URL = pgrst.url;
process.env.SUPABASE_ANON_KEY = 'anon-de-prueba';
const require = createRequire(import.meta.url);
const mm = require(path.join(AQUI, '../../api/_mm.js'));

let ip = 0;
async function pedir(metodo, ruta, { actor = ACTORES.lautaro.mm, cuerpo = {}, clave = process.env.MM_KEY_PRUEBAS } = {}) {
  const res = { code: 0, headers: {}, body: null, status(c) { this.code = c; return this; }, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, json(b) { this.body = b; } };
  await mm({ method: metodo, headers: { 'x-mm-key': clave, 'x-mm-actor': actor, 'x-forwarded-for': `10.9.0.${++ip % 250}` }, query: { ruta }, body: cuerpo }, res);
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
  const fila = (await db.query(`SELECT estado FROM public.mm_operaciones WHERE operacion_id = $1`, [op])).rows[0];
  check('… y el id quedó descartado de verdad en la base (durable)', fila && fila.estado === 'descartada');
  await db.query(`UPDATE public.comercial_usuarios SET activo = false, actualizado_por = 'prueba' WHERE mm_usuario_id = $1`, [ACTORES.lautaro.mm]);
  const baja = await pedir('POST', `operaciones/${crypto.randomUUID()}/reconciliar`);
  check('Un usuario dado de baja en el CRM: 403 NO_AUTORIZADO aunque Mood Manager todavía lo tenga activo', baja.code === 403 && baja.body.codigo === 'NO_AUTORIZADO');
  process.env.MM_RPC_SECRET = 'otro-secreto-que-no-coincide-con-el-hash-0000';
  const cfg = await pedir('GET', 'identidad', { actor: ACTORES.angel.mm });
  check('Si el secreto del CRM no coincide con el hash de la base: 500 CONFIGURACION_INVALIDA', cfg.code === 500 && cfg.body.codigo === 'CONFIGURACION_INVALIDA');
  process.env.MM_RPC_SECRET = SECRETO_MM;
  check('Todos los pedidos a la base fueron POST a /rest/v1/rpc/mm_* (ninguno GET, ninguno a otra cosa)', pgrst.pedidos.length > 0 && pgrst.pedidos.every((p) => p.metodo === 'POST' && /^\/rest\/v1\/rpc\/mm_/.test(p.url)), JSON.stringify(pgrst.pedidos));
} finally {
  await pgrst.cerrar();
}
console.log(`\n${ok} pasan, ${fail} fallan de ${ok + fail}`);
process.exit(fail ? 1 : 0);

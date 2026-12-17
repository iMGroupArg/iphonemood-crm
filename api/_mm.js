// /api/mm/* — la entrada del servidor de Mood Manager al CRM (contrato de integración 0.3.0, versión 1.2, §2, §4.2 y §7).
//
// No es una función de Vercel por sí sola (el plan Hobby permite 12 y ya están usadas): la atiende api/catalogo.js cuando entra por
// /api/mm/<ruta> (reescritura en vercel.json, `_f=mm&ruta=<ruta>`).
//
// Quién llama: SOLO el servidor de Mood Manager (Railway). La app del iPhone nunca habla con el CRM ni tiene estas claves.
//
// Dos secretos, a propósito (mismo esquema que /api/presupuesto-bot):
//   · MM_KEY_<ENTORNO> (+ MM_KEY_<ENTORNO>_SIGUIENTE durante una rotación): la que tiene el servidor de Mood Manager, en la cabecera
//     x-mm-key. Una por entorno (MM_ENTORNO = "pruebas" en el CRM aislado, "produccion" en el real): la de pruebas no abre el real.
//     Se compara en tiempo constante y nunca se loguea.
//   · MM_RPC_SECRET: la que este servidor le manda a la base (las funciones mm_* lo verifican por hash, script 44). Está solo acá: si la
//     de Mood Manager se filtra, no sirve para llamar a la base directamente.
//
// Lo que hace este archivo y nada más: límite de pedidos → clave → forma del pedido → llamar a UNA función fija de la base →
// devolver lo que la base decidió. Ningún cálculo comercial, permiso, precio ni regla vive acá: todo eso lo decide la base.
//
// Incertidumbre (§7.2): si la base no contesta o contesta algo que no se entiende en una ESCRITURA, se responde 502 con
// codigo INCIERTO y el operacionId: Mood Manager lo trata como "no se sabe si quedó" y reconcilia; nunca reintenta solo.
//
// Privacidad: ni el cuerpo, ni las claves, ni el actor se escriben en los logs. Solo método, ruta (patrón) y estado.

const crypto = require('crypto');
const { limitar } = require('./_ratelimit.js');
const { SUPABASE_URL, SUPABASE_ANON } = require('./_catalogo.js');

const MAX_CUERPO = 64 * 1024;            // 50 equipos y 50 canjes entran con holgura (límite técnico del contrato §1)
const TIMEOUT_MS = 8000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTOR = /^U-[0-9a-f]{16}$/;
const RUTA_VALIDA = /^[a-z0-9-]+(\/[a-z0-9-]+)*$/i;

// Tabla de rutas: método + patrón → función FIJA de la base y cómo armar sus parámetros. Las escrituras van marcadas: su
// incertidumbre se informa como tal. (Los bloques siguientes agregan filas acá; nunca otra forma de llegar a la base.)
const RUTAS = [
  { metodo: 'GET', patron: /^identidad$/, fn: 'mm_identidad', escritura: false, nombre: 'identidad', args: () => ({}) },
  {
    metodo: 'POST', patron: /^operaciones\/([^/]+)\/reconciliar$/, fn: 'mm_operacion_reconciliar', escritura: true, nombre: 'operaciones/:id/reconciliar',
    // La marca declarada viaja: la base la controla antes de registrar un descarte y contra la fila existente.
    args: (m, b) => { if (!UUID.test(m[1])) throw new ErrorPedido('SIN_OPERACION'); return { p_operacion_id: m[1].toLowerCase(), p_negocio: texto(b && b.negocio) }; },
    operacion: (m) => (UUID.test(m[1]) ? m[1].toLowerCase() : null),
  },
  // Plan Canje (script 45): configuración vigente, alta, cambio (versión nueva) y lista por conversación.
  { metodo: 'GET', patron: /^configuracion-canje$/, fn: 'mm_configuracion_canje', escritura: false, nombre: 'configuracion-canje', args: (m, b, q) => ({ p_negocio: texto(q.negocio) }) },
  {
    metodo: 'POST', patron: /^canjes$/, fn: 'mm_canje_registrar', escritura: true, nombre: 'canjes',
    // La marca ?soloRepetir (cualquier valor) la mandaba el Mood Manager de la ronda 20 al repetir: se sigue respetando como
    // repetición (nunca un alta), así ningún orden de despliegue convierte un reintento en un canje (revisión de Codex, ronda 21).
    args: (m, b, q) => ({ ...escritura(b), p_solo_repetir: q.soloRepetir !== undefined }), operacion: (m, b) => operacionDe(b),
  },
  {
    // Volver a preguntar por un alta ya hecha (sal anterior del chat): si ese actor nunca usó el id, no crea nada.
    // Es una RUTA aparte y no una marca: un CRM que no la conoce la rechaza sin llamar a la base (revisión de Codex, ronda 20).
    metodo: 'POST', patron: /^canjes\/repetir$/, fn: 'mm_canje_registrar', escritura: true, nombre: 'canjes/repetir',
    args: (m, b) => ({ ...escritura(b), p_solo_repetir: true }), operacion: (m, b) => operacionDe(b),
  },
  {
    metodo: 'PUT', patron: /^canjes\/([^/]+)$/, fn: 'mm_canje_revalorar', escritura: true, nombre: 'canjes/:id',
    args: (m, b) => { if (!UUID.test(m[1])) throw new ErrorPedido('NO_EXISTE'); return { ...escritura(b), p_canje_id: m[1].toLowerCase() }; },
    operacion: (m, b) => operacionDe(b),
  },
  // Bloque B (script 46), solo lectura: condiciones vigentes (cotización ref_blue con fecha y financiación), catálogo
  // presupuestable (precios y cuotas CALCULADOS por la base) y rentabilidad estimada de unas unidades con un plan de pago.
  { metodo: 'GET', patron: /^condiciones$/, fn: 'mm_condiciones_vigentes', escritura: false, nombre: 'condiciones', args: (m, b, q) => ({ p_negocio: texto(q.negocio) }) },
  { metodo: 'GET', patron: /^catalogo$/, fn: 'mm_catalogo', escritura: false, nombre: 'catalogo', args: (m, b, q) => ({ p_negocio: texto(q.negocio) }) },
  {
    metodo: 'GET', patron: /^rentabilidad$/, fn: 'mm_rentabilidad_estimada', escritura: false, nombre: 'rentabilidad',
    args: (m, b, q) => ({ p_negocio: texto(q.negocio), p_unidades: unidadesDe(q.unidades), p_pago: pagoDe(q) }),
  },
  { metodo: 'GET', patron: /^canjes$/, fn: 'mm_canjes_listar', escritura: false, nombre: 'canjes (lista)', args: (m, b, q) => ({ p_negocio: texto(q.negocio), p_conversacion_ref: texto(q.ref), p_ref_anterior: texto(q.refAnterior) }) },
  // Bloque C (script 47): autorizaciones. Listar (admin: todas las de la marca; vendedor: las suyas) y resolver (solo admin,
  // con la versión y la huella que vio; la base decide YA_RESUELTA / AUTORIZACION_DESACTUALIZADA).
  {
    metodo: 'GET', patron: /^autorizaciones$/, fn: 'mm_autorizaciones_listar', escritura: false, nombre: 'autorizaciones',
    // De a 200; ?antesEn&antesId = el cursor "siguiente" de la página anterior (los dos o ninguno; la base lo vuelve a controlar).
    args: (m, b, q) => {
      const en = q.antesEn === undefined ? null : (typeof q.antesEn === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(q.antesEn) ? q.antesEn : undefined);
      const id = q.antesId === undefined ? null : (typeof q.antesId === 'string' && UUID.test(q.antesId) ? q.antesId.toLowerCase() : undefined);
      if (en === undefined || id === undefined || (en === null) !== (id === null)) throw new ErrorPedido('DATOS_INVALIDOS');
      return { p_negocio: texto(q.negocio), p_estado: texto(q.estado), p_antes_en: en, p_antes_id: id };
    },
  },
  {
    metodo: 'POST', patron: /^autorizaciones\/([^/]+)\/resolver$/, fn: 'mm_autorizacion_resolver', escritura: true, nombre: 'autorizaciones/:id/resolver',
    args: (m, b) => { if (!UUID.test(m[1])) throw new ErrorPedido('NO_EXISTE'); return { ...escritura(b), p_autorizacion_id: m[1].toLowerCase() }; },
    operacion: (m, b) => operacionDe(b),
  },
  // Bloque D (script 49): presupuestos. Simular (no escribe; devuelve importes, rentabilidad interna y la huella de lo que se
  // vio), crear (con esa huella: si algo cambió, la base contesta PRECIO_CAMBIO), leer, historial y envío.
  {
    metodo: 'POST', patron: /^presupuestos\/simular$/, fn: 'mm_presupuesto_simular', escritura: false, nombre: 'presupuestos/simular',
    args: (m, b) => { const { negocio, ...resto } = b || {}; return { p_negocio: texto(negocio), p_cuerpo: resto }; },
  },
  { metodo: 'POST', patron: /^presupuestos$/, fn: 'mm_presupuesto_crear', escritura: true, nombre: 'presupuestos', args: (m, b) => escritura(b), operacion: (m, b) => operacionDe(b) },
  {
    metodo: 'GET', patron: /^presupuestos\/([^/]+)$/, fn: 'mm_presupuesto_leer', escritura: false, nombre: 'presupuestos/:id',
    args: (m, b, q) => { if (!UUID.test(m[1])) throw new ErrorPedido('NO_EXISTE'); return { p_negocio: texto(q.negocio), p_presupuesto_id: m[1].toLowerCase() }; },
  },
  {
    // Historial (C13): ?ref (un chat) o general con ?estado, ?desde, ?hasta; de a 50 con el cursor ?antesEn&antesId.
    metodo: 'GET', patron: /^presupuestos$/, fn: 'mm_presupuestos_listar', escritura: false, nombre: 'presupuestos (historial)',
    args: (m, b, q) => {
      const c = cursorDe(q);
      return { p_negocio: texto(q.negocio), p_conversacion_ref: texto(q.ref), p_estado: texto(q.estado), p_desde: fechaDe(q.desde), p_hasta: fechaDe(q.hasta), p_antes_en: c.en, p_antes_id: c.id };
    },
  },
  {
    // Preparar un envío: la base reclama el intento y entrega un permiso de despacho de UN solo uso (id + token). La operación
    // de la app queda en curso hasta que se anota el resultado (o la recuperación decide).
    metodo: 'POST', patron: /^presupuestos\/([^/]+)\/enviar$/, fn: 'mm_presupuesto_preparar_envio', escritura: true, nombre: 'presupuestos/:id/enviar',
    args: (m, b) => { if (!UUID.test(m[1])) throw new ErrorPedido('NO_EXISTE'); return { ...escritura(b), p_presupuesto_id: m[1].toLowerCase() }; },
    operacion: (m, b) => operacionDe(b),
  },
  {
    // Consumir el permiso justo antes de llamar al transporte. Sin operación propia (es parte del envío): una respuesta que no
    // se entiende se informa INCIERTO y el servidor de Mood Manager NO manda (la recuperación lo deja incierto, nunca duplicado).
    metodo: 'POST', patron: /^despachos\/([^/]+)\/consumir$/, fn: 'mm_presupuesto_consumir_despacho', escritura: true, deOperacion: false, nombre: 'despachos/:id/consumir',
    args: (m, b) => ({ p_despacho_id: despachoDe(m[1]), p_token: tokenDe(b) }),
  },
  {
    metodo: 'POST', patron: /^despachos\/([^/]+)\/resultado$/, fn: 'mm_presupuesto_marcar_envio', escritura: true, deOperacion: false, nombre: 'despachos/:id/resultado',
    args: (m, b) => ({ p_despacho_id: despachoDe(m[1]), p_token: tokenDe(b), p_resultado: texto(b && b.resultado), p_mensaje_ref: texto(b && b.mensajeRef), p_error: texto(b && b.error) }),
  },
  {
    // Aceptación tardía (D3): un envío INCIERTO que Meta sí aceptó (respuesta tardía o eco de Instagram) pasa a enviado, sin
    // mandar nada. Con el token del permiso, en nombre de quien lo mandó. El motivo del resultado va en `error` (un código).
    metodo: 'POST', patron: /^despachos\/([^/]+)\/reconciliar$/, fn: 'mm_presupuesto_reconciliar_envio', escritura: true, deOperacion: false, nombre: 'despachos/:id/reconciliar',
    args: (m, b) => ({ p_despacho_id: despachoDe(m[1]), p_token: tokenDe(b), p_mensaje_ref: texto(b && b.mensajeRef), p_evidencia: texto(b && b.evidencia) }),
  },
  // La recuperación periódica (envíos colgados y borradores vencidos). La pide el servidor de Mood Manager, sin actor.
  { metodo: 'POST', patron: /^envios\/recuperar$/, fn: 'mm_envios_recuperar', escritura: true, deOperacion: false, sinActor: true, nombre: 'envios/recuperar', args: () => ({}) },
];

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
function fechaDe(v) { if (v === undefined) return null; if (typeof v === 'string' && ISO.test(v)) return v; throw new ErrorPedido('DATOS_INVALIDOS'); }
function cursorDe(q) {
  const en = q.antesEn === undefined ? null : (typeof q.antesEn === 'string' && ISO.test(q.antesEn) ? q.antesEn : undefined);
  const id = q.antesId === undefined ? null : (typeof q.antesId === 'string' && UUID.test(q.antesId) ? q.antesId.toLowerCase() : undefined);
  if (en === undefined || id === undefined || (en === null) !== (id === null)) throw new ErrorPedido('DATOS_INVALIDOS');
  return { en, id };
}
function despachoDe(v) { if (!UUID.test(v)) throw new ErrorPedido('DATOS_INVALIDOS'); return v.toLowerCase(); }
function tokenDe(b) { if (!b || typeof b.token !== 'string' || !/^[0-9a-f]{64}$/.test(b.token)) throw new ErrorPedido('DATOS_INVALIDOS'); return b.token; }

function texto(v) { return typeof v === 'string' && v.length <= 200 ? v : null; }
// ?unidades=id1,id2 (1 a 50 UUID). La base vuelve a controlar todo; acá solo se corta lo que no puede ser.
function unidadesDe(v) {
  if (typeof v !== 'string' || v.length > 50 * 37) throw new ErrorPedido('DATOS_INVALIDOS');
  const ids = v.split(',');
  if (ids.length < 1 || ids.length > 50 || !ids.every((x) => UUID.test(x))) throw new ErrorPedido('DATOS_INVALIDOS');
  return ids.map((x) => x.toLowerCase());
}
// ?metodo=contado|bancarizada|macro&cuotas=N → { metodo, cuotas }; sin metodo, null (la base usa contado).
function pagoDe(q) {
  if (q.metodo === undefined && q.cuotas === undefined) return null;
  if (typeof q.metodo !== 'string' || !/^(contado|bancarizada|macro)$/.test(q.metodo)) throw new ErrorPedido('PAGO_INVALIDO');
  if (q.cuotas === undefined) return { metodo: q.metodo };
  if (typeof q.cuotas !== 'string' || !/^[0-9]{1,2}$/.test(q.cuotas)) throw new ErrorPedido('PAGO_INVALIDO');
  return { metodo: q.metodo, cuotas: Number(q.cuotas) };
}
function operacionDe(b) { return b && typeof b.operacionId === 'string' && UUID.test(b.operacionId) ? b.operacionId.toLowerCase() : null; }
// Una escritura: { negocio, operacionId, …resto }. El resto va entero a la base, que valida cada campo (nada se calcula acá).
function escritura(b) {
  const op = operacionDe(b);
  if (!op) throw new ErrorPedido('SIN_OPERACION');
  const { operacionId: _o, negocio, ...resto } = b;
  return { p_operacion_id: op, p_negocio: texto(negocio), p_cuerpo: resto };
}

// Códigos que la base tira ANTES de registrar una operación (no hay nada que guardar) → estado HTTP. Todo lo demás lo devuelve la
// base con su propio estado ({ status, cuerpo }), ya guardado (también la falta de cotización: 503 NO_DISPONIBLE definitivo).
const EXCEPCIONES = {
  ACTOR_DESCONOCIDO: 403, NO_AUTORIZADO: 403, CAMPO_NO_PERMITIDO: 400, DATOS_INVALIDOS: 400, SIN_OPERACION: 400, METODO_NO_PERMITIDO: 405,
  NO_EXISTE: 404, PAGO_INVALIDO: 400,
};
const TEXTOS = {
  ACTOR_DESCONOCIDO: 'Ese usuario no está dado de alta en el CRM.', NO_AUTORIZADO: 'No tenés permiso para esto.',
  CAMPO_NO_PERMITIDO: 'El pedido trae un campo que no se puede mandar.', DATOS_INVALIDOS: 'Faltan datos o están mal.',
  SIN_OPERACION: 'Falta el identificador de la operación.', METODO_NO_PERMITIDO: 'Método no permitido.',
  NO_DISPONIBLE: 'El CRM no puede hacer esto ahora (falta un dato de configuración). No se hizo nada.', NO_EXISTE: 'Eso no existe.', PAGO_INVALIDO: 'Esa forma de pago no está disponible.',
};

class ErrorPedido extends Error { constructor(codigo) { super(codigo); this.codigo = codigo; } }

// Comparación en tiempo constante (se comparan los hashes: siempre 32 bytes, así no se delata el largo de la clave real).
function coincide(recibida, esperada) {
  if (!esperada || !recibida || typeof recibida !== 'string') return false;
  const a = crypto.createHash('sha256').update(recibida).digest();
  const b = crypto.createHash('sha256').update(esperada).digest();
  return crypto.timingSafeEqual(a, b);
}

function entorno() {
  const e = String(process.env.MM_ENTORNO || '').trim().toLowerCase();
  return /^[a-z]{3,20}$/.test(e) ? e : null;
}

// Se comparan las dos (no se corta en la primera) para que el tiempo no diga cuál coincidió.
function claveValida(recibida) {
  const e = entorno();
  if (!e) return false;
  const vigente = coincide(recibida, process.env[`MM_KEY_${e.toUpperCase()}`]);
  const siguiente = coincide(recibida, process.env[`MM_KEY_${e.toUpperCase()}_SIGUIENTE`]);
  return vigente || siguiente;
}

// El proyecto de Supabase de PRODUCCIÓN. Un entorno que no sea "produccion" nunca habla con esa base (si a un CRM de pruebas le
// faltara SUPABASE_URL, _catalogo.js caería a la de producción: acá se corta).
const REF_PRODUCCION = 'oqvmiozafgogfcclwseu';
const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]']);

// ¿A dónde se le manda el secreto? Se valida protocolo y destino ANTES de mandar nada (revisión de Codex, ronda 16):
//   · produccion: exactamente https://<ref de producción>.supabase.co;
//   · cualquier otro entorno: https://<otro ref>.supabase.co (nunca un alias o dominio propio, que podría apuntar a producción),
//     o http/https a esta misma computadora (las pruebas locales).
function destinoValido(e) {
  let u;
  try { u = new URL(String(SUPABASE_URL)); } catch { return false; }
  if (u.username || u.password || (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) return false;
  const supabase = u.protocol === 'https:' && !u.port && /^[a-z0-9]{20}\.supabase\.co$/.test(u.hostname);
  if (e === 'produccion') return supabase && u.hostname === `${REF_PRODUCCION}.supabase.co`;
  if (LOCAL.has(u.hostname)) return u.protocol === 'http:' || u.protocol === 'https:';
  return supabase && !u.hostname.startsWith(`${REF_PRODUCCION}.`);
}

function configurado() {
  const e = entorno();
  if (!e || !process.env[`MM_KEY_${e.toUpperCase()}`] || !process.env.MM_RPC_SECRET || !SUPABASE_URL || !SUPABASE_ANON) return false;
  return destinoValido(e);
}

// La ruta llega por la reescritura (?ruta=…); si no, se toma del camino original /api/mm/…
function rutaDe(req) {
  let r = req.query && typeof req.query.ruta === 'string' ? req.query.ruta : null;
  if (r === null) {
    try { const p = new URL(req.url || '/', 'http://x').pathname; if (p.startsWith('/api/mm/')) r = p.slice('/api/mm/'.length); } catch { r = null; }
  }
  if (typeof r !== 'string') return null;
  r = r.replace(/^\/+|\/+$/g, '');
  return r.length <= 200 && RUTA_VALIDA.test(r) ? r : null;
}

function cuerpoDe(req) {
  if (req.method === 'GET') return null;
  const b = req.body;
  if (b === undefined || b === null || b === '') return {};
  let largo = 0;
  try { largo = Buffer.byteLength(typeof b === 'string' ? b : JSON.stringify(b), 'utf8'); } catch { largo = MAX_CUERPO + 1; }
  const declarado = Number((req.headers || {})['content-length']);
  if (largo > MAX_CUERPO || (Number.isFinite(declarado) && declarado > MAX_CUERPO * 2)) throw new ErrorPedido('DATOS_INVALIDOS');
  let o = b;
  if (typeof b === 'string') { try { o = JSON.parse(b); } catch { throw new ErrorPedido('DATOS_INVALIDOS'); } }
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new ErrorPedido('DATOS_INVALIDOS');
  return o;
}

async function llamarBase(fn, parametros) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',                                   // nunca GET: el secreto iría en la URL (la base además lo rechaza)
      headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ p_secreto: process.env.MM_RPC_SECRET, ...parametros }),
      signal: ctl.signal,
      redirect: 'error',                                // nunca seguir una redirección con el secreto
    });
    let json = null;
    try { json = await r.json(); } catch { /* sin cuerpo */ }
    return { ok: r.ok, status: r.status, json };
  } finally {
    clearTimeout(t);
  }
}

const responder = (res, estado, cuerpo) => { res.status(estado).json(cuerpo); };
const error = (res, estado, codigo, texto, operacionId) => responder(res, estado, { ok: false, codigo, error: texto, ...(operacionId ? { operacionId } : {}) });

// ¿La respuesta de la base tiene la forma acordada? { status: 200..599, cuerpo: { ok: boolean, … } }
function respuestaValida(j) {
  return j && typeof j === 'object' && Number.isInteger(j.status) && j.status >= 200 && j.status <= 599
    && j.cuerpo && typeof j.cuerpo === 'object' && !Array.isArray(j.cuerpo) && typeof j.cuerpo.ok === 'boolean'
    && (j.cuerpo.ok === (j.status < 300));
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  // El límite va PRIMERO, antes de mirar la clave: si fuera al revés, se podrían probar claves sin límite.
  if (!limitar(req, res, { max: 600, ventanaMs: 60_000, ambito: 'mm' })) return;

  // Sin entorno, clave o secreto de la base, el endpoint queda CERRADO (y se avisa: es un error de configuración).
  if (!configurado()) {
    console.error('mm: falta configurar MM_ENTORNO, MM_KEY_<ENTORNO>, MM_RPC_SECRET o Supabase.');
    error(res, 500, 'NO_CONFIGURADO', 'El CRM no tiene configurada la entrada de Mood Manager.');
    return;
  }
  if (!claveValida((req.headers || {})['x-mm-key'])) { error(res, 401, 'NO_AUTORIZADO', 'Clave inválida.'); return; }

  const ruta = rutaDe(req);
  const metodo = String(req.method || '').toUpperCase();
  let def = null, m = null;
  if (ruta) for (const r of RUTAS) { const x = ruta.match(r.patron); if (x) { if (r.metodo === metodo) { def = r; m = x; break; } def = def || 'otro-metodo'; } }
  if (!def) { error(res, 404, 'NO_DISPONIBLE', 'Esa función no está disponible.'); return; }
  if (def === 'otro-metodo') { res.setHeader('Allow', RUTAS.filter((r) => ruta.match(r.patron)).map((r) => r.metodo).join(', ')); error(res, 405, 'METODO_NO_PERMITIDO', TEXTOS.METODO_NO_PERMITIDO); return; }

  // Primero el cuerpo y el id de la operación: todo rechazo de una escritura lo lleva cuando ya se conoce.
  const actorTxt = (req.headers || {})['x-mm-actor'];
  let parametros, operacionId = null;
  try {
    const cuerpo = cuerpoDe(req);
    operacionId = def.operacion ? def.operacion(m, cuerpo) : null;
    if (def.sinActor) parametros = def.args(m, cuerpo, req.query || {});
    else {
      if (typeof actorTxt !== 'string' || !ACTOR.test(actorTxt)) throw new ErrorPedido('ACTOR_DESCONOCIDO');
      parametros = { p_actor: { mm_usuario_id: actorTxt }, ...def.args(m, cuerpo, req.query || {}) };
    }
  } catch (e) {
    if (e instanceof ErrorPedido) { error(res, EXCEPCIONES[e.codigo] || 400, e.codigo, TEXTOS[e.codigo] || TEXTOS.DATOS_INVALIDOS, operacionId); return; }
    throw e;
  }

  let r;
  try {
    r = await llamarBase(def.fn, parametros);
  } catch (e) {
    console.error(`mm: ${metodo} ${def.nombre}: no se pudo llamar a la base (${e && e.name === 'AbortError' ? 'tiempo agotado' : 'red'})`);
    if (def.escritura) error(res, 502, 'INCIERTO', 'No se sabe si quedó: comprobalo antes de repetir.', operacionId);
    else error(res, 503, 'CRM_NO_DISPONIBLE', 'No se pudo leer el CRM. Probá de nuevo en un rato.');
    return;
  }

  // Una escritura: la respuesta tiene que ser de ESTA operación (la base siempre la incluye). Si no, no se sabe qué pasó.
  if (r.ok && respuestaValida(r.json) && def.escritura && def.deOperacion !== false && r.json.cuerpo.operacionId !== operacionId) {
    console.error(`mm: ${metodo} ${def.nombre}: la base contestó sin la operación pedida`);
    error(res, 502, 'INCIERTO', 'No se sabe si quedó: comprobalo antes de repetir.', operacionId);
    return;
  }
  if (r.ok && respuestaValida(r.json)) {
    console.log(`mm: ${metodo} ${def.nombre}: ${r.json.status}`);
    responder(res, r.json.status, r.json.cuerpo);
    return;
  }

  // La base frenó ANTES de registrar nada: { code, message: 'CODIGO' }. Solo se reenvían códigos conocidos.
  const codigo = !r.ok && r.json && typeof r.json.message === 'string' ? r.json.message.trim() : '';
  if (codigo === 'no autorizado') {
    console.error('mm: la base rechazó MM_RPC_SECRET (¿no coincide con el hash del script 44?).');
    error(res, 500, 'CONFIGURACION_INVALIDA', 'La entrada de Mood Manager está mal configurada en el CRM.', operacionId);
    return;
  }
  if (Object.prototype.hasOwnProperty.call(EXCEPCIONES, codigo)) {
    console.log(`mm: ${metodo} ${def.nombre}: ${EXCEPCIONES[codigo]} ${codigo}`);
    error(res, EXCEPCIONES[codigo], codigo, TEXTOS[codigo], operacionId);
    return;
  }
  // Cualquier otra cosa: no se sabe qué pasó. Solo el estado y un código técnico YA VALIDADO (puede traer datos de la persona).
  console.error(`mm: ${metodo} ${def.nombre}: respuesta inesperada de la base, estado ${r.status}, código ${/^[A-Z_]{3,40}$/.test(codigo) ? codigo : 'DESCONOCIDO'}`);
  if (def.escritura) error(res, 502, 'INCIERTO', 'No se sabe si quedó: comprobalo antes de repetir.', operacionId);
  else error(res, 502, 'ERROR_INTERNO', 'El CRM contestó algo inesperado.');
};

module.exports.RUTAS = RUTAS;
module.exports.rutaDe = rutaDe;
module.exports.respuestaValida = respuestaValida;
module.exports.ErrorPedido = ErrorPedido;
module.exports.UUID = UUID;

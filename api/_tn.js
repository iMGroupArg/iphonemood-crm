// Tiendanube (imparfum.com), FASE 1: conexión por «aplicación a medida» y lectura de productos y variantes. SOLO LECTURA.
//
//   POST /api/tiendanube/sonda        { }           → forma de lo que ve el token (sin valores ni datos de compradores)
//   POST /api/tiendanube/sincronizar  { pagina? }   → lee productos y variantes y los guarda en tn_publicaciones (script 42)
//
// Siempre con sesión del CRM (`x-crm-token`, usuario activo). NO es una función de Vercel por sí sola (el plan Hobby permite 12): la atiende
// `api/meli/conectar.js` (`?_f=tn`) por la reescritura de vercel.json, igual que las publicaciones de Mercado Libre.
//
// El token de la aplicación a medida NO está en la base: se lee de la variable TN_ACCESS_TOKEN (y TN_STORE_ID). No se escribe en Tiendanube,
// no se toca stock, ventas ni cajas. Tiendanube permite 2 pedidos por segundo con ráfaga de 40: acá se deja una pausa entre pedidos y, ante un
// 429, se corta sin insistir (se continúa con `pagina`).
const { limitar } = require('./_ratelimit.js');
const M = require('./_meli.js');

const BASE = 'https://api.tiendanube.com/v1';
const PAUSA_MS = 600;               // entre pedidos (2 por segundo es el límite)
const POR_PAGINA = 50;
const MAX_PAGINAS_POR_LLAMADA = 8;
const MAX_PAGINA = 2000;
const PRESUPUESTO_MS = 24_000;      // lo que se gasta en TOTAL (la función tiene 30 s)
const RESERVA_MS = 4_000;           // tramo final reservado para guardar en la base
const TIMEOUT_PEDIDO_MS = 8_000;

class ErrorTn extends Error { constructor(codigo, status) { super(codigo); this.codigo = codigo; this.status = status || null; } }

// ── Configuración (variables de entorno; nada de esto sale nunca en una respuesta) ───────────────
function configuracion(env = process.env) {
  const token = typeof env.TN_ACCESS_TOKEN === 'string' ? env.TN_ACCESS_TOKEN.trim() : '';
  const storeId = typeof env.TN_STORE_ID === 'string' ? env.TN_STORE_ID.trim() : '';
  const falta = [];
  if (!/^[A-Za-z0-9._~+\/=-]{16,300}$/.test(token)) falta.push('TN_ACCESS_TOKEN');
  if (!/^[1-9][0-9]{0,17}$/.test(storeId)) falta.push('TN_STORE_ID');
  // Tiendanube pide un contacto en el User-Agent: por defecto un nombre genérico, sin mail; si se quiere uno, va en TN_CONTACTO.
  const contacto = typeof env.TN_CONTACTO === 'string' ? env.TN_CONTACTO.trim().replace(/[^\x20-\x7E]/g, '').slice(0, 100) : '';
  return falta.length ? { ok: false, falta } : { ok: true, token, storeId, userAgent: contacto ? `iPhoneMood CRM (${contacto})` : 'iPhoneMood CRM' };
}

function rutaSegura(ruta) {
  if (typeof ruta !== 'string' || ruta[0] !== '/' || ruta.includes('//') || ruta.includes('..') || /[\s\\#]/.test(ruta)) throw new ErrorTn('RUTA_INVALIDA');
  return ruta;
}

// Cliente SOLO de lectura (solo GET), con pausa entre pedidos. `esperar`, `ahora` y `fetchImpl` se inyectan para probar sin red ni demoras.
function crearCliente({ env = process.env, fetchImpl = (typeof fetch === 'function' ? fetch : null), esperar = (ms) => new Promise((r) => setTimeout(r, ms)), ahora = () => Date.now(), pausaMs = PAUSA_MS } = {}) {
  const cfg = configuracion(env);
  if (!cfg.ok) throw new ErrorTn('SIN_CONFIG');
  let ultimo = 0;
  return {
    storeId: cfg.storeId,
    async get(ruta, pres) {
      rutaSegura(ruta);
      const espera = ultimo ? pausaMs - (ahora() - ultimo) : 0;
      if (espera > 0) await esperar(espera);
      const ms = pres ? Math.min(TIMEOUT_PEDIDO_MS, pres.restante()) : TIMEOUT_PEDIDO_MS;
      if (ms <= 0) throw new ErrorTn('SIN_TIEMPO');
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
      ultimo = ahora();
      try {
        const r = await fetchImpl(`${BASE}/${cfg.storeId}${ruta}`, {
          method: 'GET', redirect: 'error', signal: ctl.signal,
          headers: { Authentication: `bearer ${cfg.token}`, 'User-Agent': cfg.userAgent, Accept: 'application/json' },
        });
        let json = null; try { json = await r.json(); } catch { /* sin cuerpo */ }
        const total = Number(r.headers && r.headers.get && r.headers.get('x-total-count'));
        return { status: r.status, ok: r.ok, json, total: Number.isFinite(total) ? total : null };
      } catch (e) { throw new ErrorTn(e && e.name === 'AbortError' ? 'TIMEOUT' : 'RED'); }
      finally { clearTimeout(t); }
    },
  };
}

// ── La «forma» de una respuesta: nombres de campos y tipos, NUNCA valores ────────────────────────
function forma(v, profundidad = 0) {
  if (v === null || v === undefined) return 'nulo';
  if (Array.isArray(v)) return { arreglo: v.length, ...(v.length && profundidad < 3 ? { elemento: forma(v[0], profundidad + 1) } : {}) };
  if (typeof v === 'object') {
    if (profundidad >= 3) return 'objeto';
    const o = {}; for (const k of Object.keys(v).slice(0, 60)) o[k] = forma(v[k], profundidad + 1); return o;
  }
  return typeof v;
}

async function sonda({ cliente, pres }) {
  const pasos = [];
  const pedir = async (nombre, ruta, extra) => {
    try {
      const r = await cliente.get(ruta, pres);
      const paso = { paso: nombre, status: r.status, ok: r.ok, ...(r.total !== null ? { total: r.total } : {}), ...(r.ok ? { forma: forma(r.json) } : {}) };
      if (extra && r.ok) Object.assign(paso, extra(r.json));
      pasos.push(paso); return r;
    } catch (e) { pasos.push({ paso: nombre, ok: false, error: e.codigo || 'ERROR' }); return null; }
  };
  // Solo un booleano: ¿el token es de ESTA tienda? (no se devuelve el nombre ni ningún otro dato de la tienda).
  await pedir('tienda', '/store', (j) => ({ tienda_coincide: String(j && j.id) === String(cliente.storeId) }));
  await pedir('productos', `/products?per_page=1&fields=id,name,published,variants`);
  await pedir('ordenes', `/orders?per_page=1`);
  await pedir('webhooks', `/webhooks?per_page=1`);
  const por = (n) => pasos.find((p) => p.paso === n) || {};
  return {
    ok: true, pasos,
    permisos: {
      productos_lectura: por('productos').ok === true, ordenes_lectura: por('ordenes').ok === true, webhooks_lectura: por('webhooks').ok === true,
      token_valido: pasos.some((p) => p.ok === true) && !pasos.some((p) => p.status === 401),
    },
  };
}

// ── Productos y variantes → filas para tn_publicaciones ──────────────────────────────────────────
const texto = (v) => {   // Tiendanube devuelve textos por idioma: {es:'…', pt:'…'} (o un texto simple)
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') { if (typeof v.es === 'string') return v.es; const p = Object.values(v).find((x) => typeof x === 'string'); return p || null; }
  return null;
};
const idNum = (x) => (x !== null && x !== undefined && /^[1-9][0-9]{0,17}$/.test(String(x))) ? String(x) : null;

function normalizarProductos(lista) {
  const filas = [];
  for (const p of Array.isArray(lista) ? lista : []) {
    const producto = idNum(p && p.id); if (!producto) continue;
    const titulo = texto(p.name);
    const variantes = Array.isArray(p.variants) ? p.variants : [];
    for (const v of variantes) {
      const variante = idNum(v && v.id); if (!variante) continue;
      // Sin control de stock en Tiendanube (stock_management falso o stock nulo) = cantidad desconocida/ilimitada → null.
      const sinControl = v.stock_management === false || v.stock === null || v.stock === undefined;
      const cantidad = !sinControl && Number.isInteger(Number(v.stock)) && Number(v.stock) >= 0 ? Number(v.stock) : null;
      const valores = Array.isArray(v.values) ? v.values.map(texto).filter(Boolean).join(' / ') : '';
      filas.push({ producto_id: producto, variante_id: variante, sku: typeof v.sku === 'string' ? v.sku : null, titulo, titulo_variante: valores || null,
        cantidad, precio: v.price === null || v.price === undefined ? null : String(v.price), publicado: typeof p.published === 'boolean' ? p.published : null });
    }
  }
  return filas;
}

async function sincronizar({ cliente, rpc, pagina = 1, pres, maxPaginas = MAX_PAGINAS_POR_LLAMADA, restanteMs }) {
  let pag = Number.isInteger(pagina) && pagina >= 1 && pagina <= MAX_PAGINA ? pagina : 1;
  let leidas = 0, guardadas = 0, paginas = 0, completo = false, corte = null;
  const queda = () => (restanteMs ? restanteMs() : pres.restante()) - RESERVA_MS;
  while (paginas < maxPaginas) {
    if (queda() < 3000) { corte = 'tiempo'; break; }
    const r = await cliente.get(`/products?page=${pag}&per_page=${POR_PAGINA}&fields=id,name,published,variants`, pres);
    if (r.status === 429) { corte = 'limite'; break; }                          // Tiendanube pidió frenar: no se insiste
    if (r.status === 404 && pag > 1) { completo = true; break; }               // más allá de la última página
    if (r.status === 401 || r.status === 403) throw new ErrorTn('SIN_PERMISO', r.status);
    if (!r.ok || !Array.isArray(r.json)) throw new ErrorTn('RESPUESTA_INESPERADA', r.status);
    const filas = normalizarProductos(r.json);
    for (let i = 0; i < filas.length; i += 200) {
      const lote = filas.slice(i, i + 200);
      const g = await rpc('tn_publicaciones_sincronizar', { p_store_id: Number(cliente.storeId), p_items: lote }, pres);
      guardadas += (g && g.guardadas) || 0;
    }
    leidas += filas.length; paginas++;
    if (r.json.length < POR_PAGINA) { completo = true; break; }
    pag++;
  }
  if (completo) { try { await rpc('tn_tienda_resultado', { p_store_id: Number(cliente.storeId), p_ok: true, p_error: null }, pres); } catch { /* informativo */ } }
  return { ok: true, paginas, variantes_leidas: leidas, guardadas, completo, ...(completo ? {} : { siguiente_pagina: pag }),   // la próxima página a leer (si se cortó por tiempo o límite)
    ...(corte ? { corte } : {}) };
}

// ── Atención del pedido del navegador ────────────────────────────────────────────────────────────
async function handler(req, res, deps = {}) {
  res.setHeader('Cache-Control', 'no-store');
  const lim = deps.limitar || limitar;
  if (!lim(req, res, { max: 30, ventanaMs: 60_000, ambito: 'tn' })) return;
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); res.status(405).json({ error: 'Método no permitido' }); return; }
  const accion = (req.query && req.query.accion) || new URL(req.url || '/', 'http://x').searchParams.get('accion');
  if (accion !== 'sonda' && accion !== 'sincronizar') { res.status(404).json({ error: 'No encontrado' }); return; }

  const env = deps.env || process.env;
  if (!configuracion(env).ok) { res.status(500).json({ error: 'Tiendanube no está configurado en el servidor.', falta: configuracion(env).falta }); return; }
  const inicio = Date.now();
  const pres = (deps.presupuesto || M.presupuesto)(PRESUPUESTO_MS);
  const email = await (deps.emailAutorizado || M.emailAutorizado)(req.headers['x-crm-token'], pres);
  if (!email) { res.status(401).json({ error: 'No autorizado' }); return; }

  try {
    const cliente = crearCliente({ env, fetchImpl: deps.fetchImpl, esperar: deps.esperar, ahora: deps.ahora, pausaMs: deps.pausaMs });
    const rpc = deps.rpc || M.rpc;
    if (accion === 'sonda') { res.status(200).json(await sonda({ cliente, pres })); return; }
    const cuerpo = req.body && typeof req.body === 'object' ? req.body : {};
    res.status(200).json(await sincronizar({ cliente, rpc, pagina: cuerpo.pagina === undefined ? 1 : Number(cuerpo.pagina), pres, restanteMs: () => PRESUPUESTO_MS - (Date.now() - inicio) }));
  } catch (e) {
    console.error('tiendanube:', accion, (e && e.codigo) || '', e && e.status || '');   // sin mensaje: nunca el token ni datos de la tienda
    res.status(502).json({ error: 'No se pudo consultar Tiendanube', codigo: (e && e.codigo) || 'ERROR' });
  }
}

module.exports = { configuracion, crearCliente, rutaSegura, forma, sonda, normalizarProductos, sincronizar, handler, ErrorTn, BASE, PAUSA_MS, POR_PAGINA };

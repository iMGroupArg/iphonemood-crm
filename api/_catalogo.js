// Lógica compartida por las funciones que sirven catálogo (`compartir` y
// `sitemap`).
//
// Vive en un archivo aparte porque antes estaba copiada en los dos, y ya se
// desincronizó una vez: el slug tiene que dar EXACTAMENTE lo mismo que
// `precios.js` o el sitemap manda a Google a páginas que no existen.

// En el CRM de pruebas (MM_ENTORNO=pruebas) no hay respaldo a la base real: sin su propia base, vacías (api/_entorno.js).
// La clave anónima no es un secreto: es la misma que el sitio le entrega a cualquier visitante en /config.js. Lo que
// protege los datos es RLS.
const { url: SUPABASE_URL, anon: SUPABASE_ANON } = require('./_entorno.js').base(
  'https://oqvmiozafgogfcclwseu.supabase.co',
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9xdm1pb3phZmdvZ2ZjY2x3c2V1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE4MTg4MDQsImV4cCI6MjA5NzM5NDgwNH0.egzH4uyVJ0W1mj0dTJuJGIWTXXnur9B4z_f12Z8V1lQ');

async function supa(path, opts = {}) {
  const r = await fetch(`${SUPABASE_URL}${path}`, {
    ...opts,
    headers: {
      apikey: SUPABASE_ANON,
      Authorization: `Bearer ${SUPABASE_ANON}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });
  if (!r.ok) throw new Error(`${path} → ${r.status}`);
  return r.json();
}

// Rubros que la landing publica hoy. Se elige desde el CRM (Panel → Landing
// pública) y se guarda en configuracion.landing_categorias.
//
// Es CLAVE respetarlo acá: si el sitemap ofrece un accesorio que la web no
// muestra, Google lo indexa, el visitante hace clic y aterriza en el catálogo
// general. Para Google eso son cien páginas con el mismo contenido, que es
// justo lo que hunde el posicionamiento en vez de mejorarlo.
const GRUPOS = { perfumeria: ['perfumeria', 'decant', 'combo'] };
const FALLBACK = ['iphone'];

function catsDe(id) { return GRUPOS[id] || [id]; }

async function catsPublicadas() {
  try {
    const d = await supa('/rest/v1/configuracion?select=valor&clave=eq.landing_categorias');
    const lista = d && d[0] ? JSON.parse(d[0].valor) : null;
    const base = Array.isArray(lista) && lista.length ? lista : FALLBACK;
    return new Set(base.flatMap(catsDe));
  } catch {
    return new Set(FALLBACK.flatMap(catsDe));
  }
}

// ── Slug: copia exacta del criterio de precios.js ──
const CATS_IDENT_NOMBRE = new Set(['perfumeria','decant','combo','accesorio','repuesto','herramienta','gaming','otro']);

function slugify(s) {
  return (s || '').toString().toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/['’´`ʼ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
function usaNombre(p) { return CATS_IDENT_NOMBRE.has(p.categoria) || !p.modelo; }
function identidadProd(p) { return (usaNombre(p) ? (p.nombre || p.modelo) : (p.modelo || p.nombre)) || ''; }
function cond(p) {
  const e = (p.estado_producto || '').toLowerCase();
  return (e.includes('sellado') || e.includes('sealed')) ? 'sellado' : (e.includes('nuevo') ? 'nuevo' : 'usado');
}
function slugProd(p) {
  const partes = usaNombre(p)
    ? [p.categoria, identidadProd(p), cond(p)]
    : [identidadProd(p), p.storage, p.color, cond(p)];
  return slugify(partes.filter(Boolean).join(' '));
}

// ── Capacidad ──
// El sufijo se saca convirtiendo a GB, NO recortando texto: hay equipos de 1TB
// y "1TB" sin el sufijo daría "1", que el consumidor imprime como "1GB".
// Formato no reconocido se devuelve crudo: mejor que se vea raro a inventar.
function capacidadEnGB(storage) {
  if (storage == null) return null;
  const s = String(storage).trim();
  if (!s) return null;
  const m = s.match(/^(\d+(?:[.,]\d+)?)\s*(TB|GB|MB)?$/i);
  if (!m) return s;
  const n = parseFloat(m[1].replace(',', '.'));
  if (!isFinite(n)) return s;
  const u = (m[2] || 'GB').toUpperCase();
  return String(Math.round(u === 'TB' ? n * 1024 : u === 'MB' ? n / 1024 : n));
}

// `storage` NO es almacenamiento en todos los rubros: en perfumería/decant es la
// concentración (EDP/EDT) y en repuestos el modelo compatible. Convertir eso a
// GB destruiría el dato, así que sólo se normaliza donde significa capacidad.
function capacidadDe(p) {
  return usaNombre(p) ? (p.storage ?? null) : capacidadEnGB(p.storage);
}

// Productos que la web realmente muestra.
async function productosPublicados() {
  const [filas, cats] = await Promise.all([
    supa('/rest/v1/stock_publico?select=*'),
    catsPublicadas(),
  ]);
  return (filas || []).filter(p => cats.has(p.categoria));
}

module.exports = { SUPABASE_URL, SUPABASE_ANON, supa, catsDe, catsPublicadas,
                   slugify, usaNombre, identidadProd, cond, slugProd, productosPublicados,
                   capacidadEnGB, capacidadDe };

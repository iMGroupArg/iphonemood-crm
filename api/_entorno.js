// ¿En qué entorno corre este proyecto de Vercel? (Mood Manager 0.3.0, entorno aislado de pruebas)
//
// El CRM real se reconoce por su dominio (iphonemood.com) o por MM_ENTORNO=produccion: para él nada de esto cambia.
// El CRM de PRUEBAS (proyecto de Vercel `iphonemood-crm-pruebas`) tiene MM_ENTORNO=pruebas y tiene que hablar SOLO con la base de
// pruebas. Varios archivos caían a la base real si les faltaba SUPABASE_URL (_catalogo.js, compartir.js), y la Bandeja apunta fija
// al servidor real (bandeja.js). Acá se corta: en un entorno que no es producción, sin su propia base NO hay base (dirección y
// clave vacías: todo pedido falla y _mm.js responde NO_CONFIGURADO). Falla cerrado; nunca cae a la real.
//
// También sirve /api/catalogo?_f=config: lo que config.js necesita en el navegador del CRM de pruebas (la dirección de la base y su
// clave anónima, que no son secretas: son las que el navegador usa siempre). En producción no existe: el CRM real usa config.js.

const REF_PRODUCCION = 'oqvmiozafgogfcclwseu';
const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]']);

function entorno() {
  return String(process.env.MM_ENTORNO || '').trim().toLowerCase();
}

// Aunque falte MM_ENTORNO: Vercel le da a cada función la dirección de su proyecto (VERCEL_PROJECT_PRODUCTION_URL, VERCEL_URL).
// La del proyecto de pruebas empieza con iphonemood-crm-pruebas: eso solo ya lo hace pruebas (olvidarse la variable no abre la real).
const DIRECCION_PRUEBAS = /^(https?:\/\/)?iphonemood-crm-pruebas(-[a-z0-9-]+)?\.vercel\.app\/?$/i;
// El proyecto REAL se reconoce por su dominio de producción (Vercel elige el dominio propio más corto: iphonemood.com) o por
// MM_ENTORNO=produccion. Nunca "por descarte" (revisión de Codex): lo que no se reconoce no es producción.
const DOMINIOS_PRODUCCION = new Set(['iphonemood.com', 'www.iphonemood.com']);

/**
 * 'produccion' | 'pruebas' | 'local' (fuera de Vercel: esta computadora) | null (un proyecto que no se reconoce, o señales de
 * los dos lados a la vez). Solo 'produccion' (y 'local') usan la base real de respaldo; null no usa ninguna base.
 */
function hayVercel() {
  return Object.keys(process.env).some((k) => (k === 'VERCEL' || k.startsWith('VERCEL_')) && String(process.env[k] || '').trim() !== '');
}

function identidad() {
  const e = entorno();
  const urls = [process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL].map((d) => String(d || '').trim());
  const dePruebas = (e !== '' && e !== 'produccion') || urls.some((d) => DIRECCION_PRUEBAS.test(d));
  const deProduccion = e === 'produccion' || DOMINIOS_PRODUCCION.has(urls[0].toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, ''));
  if (dePruebas && deProduccion) return null;
  if (dePruebas) return 'pruebas';
  if (deProduccion) return 'produccion';
  // 'local' solo sin NINGUNA variable de Vercel (VERCEL, VERCEL_ENV, VERCEL_PROJECT_ID...): una sola ya es "en Vercel" (Codex, vuelta 3).
  if (!hayVercel()) return 'local';
  return null;
}

/** true si este proyecto NO es (seguro) el de producción: el de pruebas o uno que no se reconoce. */
function esPruebas() {
  const i = identidad();
  return i !== 'produccion' && i !== 'local';
}

/** Una base de Supabase que no es la real: https://<ref de 20 letras>.supabase.co, sin nada más. */
function baseDePruebasValida(url) {
  let u;
  try { u = new URL(String(url || '')); } catch { return false; }
  if (u.protocol !== 'https:' || u.port || u.username || u.password || u.search || u.hash) return false;
  if (u.pathname !== '/' && u.pathname !== '') return false;
  return /^[a-z0-9]{20}\.supabase\.co$/.test(u.hostname) && u.hostname !== `${REF_PRODUCCION}.supabase.co`;
}

/** Las pruebas automáticas en esta computadora (una imitación local de Supabase). */
function esLocal(url) {
  try { const u = new URL(String(url || '')); return (u.protocol === 'http:' || u.protocol === 'https:') && LOCAL.has(u.hostname); } catch { return false; }
}

/**
 * La base con la que hablan los módulos del servidor del CRM. En producción (o en esta computadora): la variable o, si falta,
 * el respaldo de siempre (la real). En pruebas: SOLO otra base de Supabase (o esta computadora) con su clave; si no, VACÍAS.
 * En un proyecto que no se reconoce: VACÍAS (no habla con ninguna base).
 */
function base(urlRespaldo, anonRespaldo) {
  const url = process.env.SUPABASE_URL, anon = process.env.SUPABASE_ANON_KEY;
  const i = identidad();
  if (i === 'produccion' || i === 'local') return { url: url || urlRespaldo, anon: anon || anonRespaldo };
  if (i === null) { console.error('CRM sin identificar (ni el proyecto real ni el de pruebas): no habla con ninguna base.'); return { url: '', anon: '' }; }
  const bien = (baseDePruebasValida(url) || esLocal(url)) && String(anon || '').trim() !== '';
  if (!bien) console.error('CRM de pruebas sin su propia base: falta SUPABASE_URL (otra base, nunca la real) o SUPABASE_ANON_KEY.');
  return bien ? { url, anon } : { url: '', anon: '' };
}

/** GET /api/catalogo?_f=config — solo en el CRM de pruebas. */
function config(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); res.status(405).json({ error: 'Método no permitido' }); return; }
  // Solo el proyecto real RECONOCIDO dice "produccion" (sin claves: el navegador usa las de config.js). Uno que no se
  // reconoce (o esta computadora) no da ninguna base: config.js deja el CRM sin base, nunca elige la real por descarte.
  const i = identidad();
  if (i === 'produccion') { res.status(200).json({ ENTORNO: 'produccion' }); return; }
  if (i !== 'pruebas') { res.status(503).json({ error: 'No se pudo confirmar qué CRM es este: no se da ninguna base.' }); return; }
  const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/$/, '');
  const anon = String(process.env.SUPABASE_ANON_KEY || '').trim();
  if (!baseDePruebasValida(url) || !anon) { res.status(503).json({ error: 'El CRM de pruebas no tiene su base configurada.' }); return; }
  res.status(200).json({ SUPABASE_URL: url, SUPABASE_ANON_KEY: anon, ENTORNO: 'pruebas' });
}

module.exports = { REF_PRODUCCION, identidad, esPruebas, baseDePruebasValida, base, config };

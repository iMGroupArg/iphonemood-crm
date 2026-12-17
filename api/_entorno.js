// ¿En qué entorno corre este proyecto de Vercel? (Mood Manager 0.3.0, entorno aislado de pruebas)
//
// El CRM real no tiene MM_ENTORNO, o lo tiene en "produccion": para él nada de esto cambia.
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

/** true si este proyecto NO es el de producción: MM_ENTORNO distinto de "produccion", o el proyecto de Vercel de pruebas. */
function esPruebas() {
  const e = entorno();
  if (e !== '' && e !== 'produccion') return true;
  return [process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]
    .some((d) => DIRECCION_PRUEBAS.test(String(d || '').trim()));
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
 * La base con la que hablan los módulos del servidor del CRM. En producción (o sin MM_ENTORNO): la variable o, si falta, el
 * respaldo de siempre (la real). En pruebas: SOLO otra base de Supabase (o esta computadora) con su clave; si no, VACÍAS.
 */
function base(urlRespaldo, anonRespaldo) {
  const url = process.env.SUPABASE_URL, anon = process.env.SUPABASE_ANON_KEY;
  if (!esPruebas()) return { url: url || urlRespaldo, anon: anon || anonRespaldo };
  const bien = (baseDePruebasValida(url) || esLocal(url)) && String(anon || '').trim() !== '';
  if (!bien) console.error('CRM de pruebas sin su propia base: falta SUPABASE_URL (otra base, nunca la real) o SUPABASE_ANON_KEY.');
  return bien ? { url, anon } : { url: '', anon: '' };
}

/** GET /api/catalogo?_f=config — solo en el CRM de pruebas. */
function config(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); res.status(405).json({ error: 'Método no permitido' }); return; }
  // El proyecto real lo dice (sin claves: el navegador usa las de config.js). Así config.js nunca elige la base real por
  // descarte en una dirección que no conoce.
  if (!esPruebas()) { res.status(200).json({ ENTORNO: 'produccion' }); return; }
  const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/$/, '');
  const anon = String(process.env.SUPABASE_ANON_KEY || '').trim();
  if (!baseDePruebasValida(url) || !anon) { res.status(503).json({ error: 'El CRM de pruebas no tiene su base configurada.' }); return; }
  res.status(200).json({ SUPABASE_URL: url, SUPABASE_ANON_KEY: anon, ENTORNO: 'pruebas' });
}

module.exports = { REF_PRODUCCION, esPruebas, baseDePruebasValida, base, config };

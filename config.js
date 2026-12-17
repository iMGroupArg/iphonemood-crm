// Configuración de entorno: a qué proyecto de Supabase habla el navegador.
// La clave anónima es pública por diseño en Supabase (lo que protege los datos es RLS).
//
// · Las direcciones del CRM real (iphonemood.com y www.iphonemood.com): la base real, igual que siempre, sin preguntar nada.
// · CUALQUIER otra dirección (el CRM de pruebas, un dominio propio que se le agregue, una vista previa): le pregunta a su
//   propio servidor (/api/catalogo?_f=config, api/_entorno.js) qué proyecto es. Las variables de ESE proyecto de Vercel deciden:
//     - pruebas → la base de pruebas, con un cartel fijo "ENTORNO DE PRUEBAS";
//     - produccion → la base real (otra dirección del proyecto real);
//     - cualquier otra cosa (sin respuesta, error, una base que no corresponde) → NADA: el CRM no arranca. Nunca se
//       elige la base real por descarte (revisión de Codex: un dominio propio del proyecto de pruebas no puede caer a la real).
(function () {
  var PRODUCCION = {
    SUPABASE_URL: 'https://oqvmiozafgogfcclwseu.supabase.co',
    SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9xdm1pb3phZmdvZ2ZjY2x3c2V1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE4MTg4MDQsImV4cCI6MjA5NzM5NDgwNH0.egzH4uyVJ0W1mj0dTJuJGIWTXXnur9B4z_f12Z8V1lQ',
  };
  var host = String((window.location && window.location.hostname) || '').toLowerCase();
  if (host === 'iphonemood.com' || host === 'www.iphonemood.com') {
    window.__APP_CONFIG__ = PRODUCCION;
    return;
  }

  var cfg = null, esReal = false;
  try {
    // Sincrónico a propósito: los módulos leen window.__APP_CONFIG__ apenas cargan.
    var x = new XMLHttpRequest();
    x.open('GET', '/api/catalogo?_f=config', false);
    x.send(null);
    if (x.status === 200) {
      var d = JSON.parse(x.responseText);
      var url = d && String(d.SUPABASE_URL || '');
      if (d && d.ENTORNO === 'produccion' && !d.SUPABASE_URL && !d.SUPABASE_ANON_KEY) esReal = true;
      else if (d && d.ENTORNO === 'pruebas' && /^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url) && url.indexOf('oqvmiozafgogfcclwseu') === -1 && d.SUPABASE_ANON_KEY) {
        cfg = { SUPABASE_URL: url, SUPABASE_ANON_KEY: String(d.SUPABASE_ANON_KEY), ENTORNO: 'pruebas' };
      }
    }
  } catch (e) { cfg = null; esReal = false; }
  if (esReal) { window.__APP_CONFIG__ = PRODUCCION; return; }
  // Sin base de pruebas: configuración vacía (supabase.createClient falla y el CRM no carga). Nunca la real.
  window.__APP_CONFIG__ = cfg || { SUPABASE_URL: '', SUPABASE_ANON_KEY: '', ENTORNO: 'pruebas-sin-configurar' };

  function cartel() {
    if (document.getElementById('cartel-entorno-pruebas')) return;
    var b = document.createElement('div');
    b.id = 'cartel-entorno-pruebas';
    b.setAttribute('role', 'status');
    b.textContent = cfg
      ? 'ENTORNO DE PRUEBAS · base de pruebas, datos inventados · nada de esto es real'
      : 'CRM SIN CONFIGURAR · no se pudo confirmar a qué base habla esta dirección (en pruebas: SUPABASE_URL y SUPABASE_ANON_KEY en Vercel)';
    b.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;padding:6px 10px;text-align:center;'
      + 'font:600 13px/1.3 system-ui,sans-serif;color:#fff;background:' + (cfg ? '#c2410c' : '#991b1b') + ';pointer-events:none';
    document.body.appendChild(b);
    if (document.title.indexOf('[PRUEBAS]') !== 0) document.title = '[PRUEBAS] ' + document.title;
  }
  if (document.body) cartel(); else document.addEventListener('DOMContentLoaded', cartel);
})();

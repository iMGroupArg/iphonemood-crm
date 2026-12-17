// Configuración de entorno: a qué proyecto de Supabase habla el navegador.
// La clave anónima es pública por diseño en Supabase (lo que protege los datos es RLS).
//
// · CRM real (cualquier dirección que no sea la del CRM de pruebas): la base real, igual que siempre.
// · CRM de PRUEBAS (proyecto de Vercel `iphonemood-crm-pruebas`, Mood Manager 0.3.0): la base de pruebas, que sale de las
//   variables de ESE proyecto (/api/catalogo?_f=config, api/_entorno.js). Nunca la real: si no se puede leer, el CRM no arranca.
//   Muestra un cartel fijo "ENTORNO DE PRUEBAS" para que nunca se confunda con el real.
(function () {
  var PRODUCCION = {
    SUPABASE_URL: 'https://oqvmiozafgogfcclwseu.supabase.co',
    SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9xdm1pb3phZmdvZ2ZjY2x3c2V1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE4MTg4MDQsImV4cCI6MjA5NzM5NDgwNH0.egzH4uyVJ0W1mj0dTJuJGIWTXXnur9B4z_f12Z8V1lQ',
  };
  var host = String((window.location && window.location.hostname) || '').toLowerCase();
  // El proyecto de pruebas y sus vistas previas: iphonemood-crm-pruebas.vercel.app, iphonemood-crm-pruebas-<algo>.vercel.app.
  if (!/^iphonemood-crm-pruebas(-[a-z0-9-]+)?\.vercel\.app$/.test(host)) {
    window.__APP_CONFIG__ = PRODUCCION;
    return;
  }

  var cfg = null;
  try {
    // Sincrónico a propósito: los módulos leen window.__APP_CONFIG__ apenas cargan.
    var x = new XMLHttpRequest();
    x.open('GET', '/api/catalogo?_f=config', false);
    x.send(null);
    if (x.status === 200) {
      var d = JSON.parse(x.responseText);
      var url = d && String(d.SUPABASE_URL || '');
      if (/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url) && url.indexOf('oqvmiozafgogfcclwseu') === -1 && d.SUPABASE_ANON_KEY) {
        cfg = { SUPABASE_URL: url, SUPABASE_ANON_KEY: String(d.SUPABASE_ANON_KEY), ENTORNO: 'pruebas' };
      }
    }
  } catch (e) { cfg = null; }
  // Sin base de pruebas: configuración vacía (supabase.createClient falla y el CRM no carga). Nunca la real.
  window.__APP_CONFIG__ = cfg || { SUPABASE_URL: '', SUPABASE_ANON_KEY: '', ENTORNO: 'pruebas-sin-configurar' };

  function cartel() {
    if (document.getElementById('cartel-entorno-pruebas')) return;
    var b = document.createElement('div');
    b.id = 'cartel-entorno-pruebas';
    b.setAttribute('role', 'status');
    b.textContent = cfg
      ? 'ENTORNO DE PRUEBAS · base de pruebas, datos inventados · nada de esto es real'
      : 'ENTORNO DE PRUEBAS SIN CONFIGURAR · falta la base de pruebas en Vercel (SUPABASE_URL y SUPABASE_ANON_KEY)';
    b.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;padding:6px 10px;text-align:center;'
      + 'font:600 13px/1.3 system-ui,sans-serif;color:#fff;background:' + (cfg ? '#c2410c' : '#991b1b') + ';pointer-events:none';
    document.body.appendChild(b);
    if (document.title.indexOf('[PRUEBAS]') !== 0) document.title = '[PRUEBAS] ' + document.title;
  }
  if (document.body) cartel(); else document.addEventListener('DOMContentLoaded', cartel);
})();

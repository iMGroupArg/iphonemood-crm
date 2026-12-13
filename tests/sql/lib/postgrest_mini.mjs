// Imitación MÍNIMA de PostgREST (lo que hay delante de la base en Supabase) para las pruebas de integración de Mood Manager:
// solo POST /rest/v1/rpc/<función> con parámetros con nombre, como el rol anon y en una transacción por pedido, igual que
// PostgREST. Los errores de la base salen como { code, message, details, hint } con estado 400, como en PostgREST.
//
// No es PostgREST: no cubre su caché de esquema, sus límites ni GET. Sirve para probar el camino real
// api/_mm.js → HTTP → función de la base, con los scripts reales y sin ninguna base de Supabase.
import http from 'node:http';

export async function levantarPostgrest(db, { anon = 'anon-de-prueba', esquema = 'public' } = {}) {
  let cola = Promise.resolve();
  const enSerie = (fn) => { const p = cola.then(fn, fn); cola = p.catch(() => {}); return p; };   // pglite: una conexión
  const pedidos = [];
  const srv = http.createServer((req, res) => {
    let datos = '';
    req.on('data', (c) => { datos += c; });
    req.on('end', async () => {
      const responder = (estado, cuerpo) => { res.writeHead(estado, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(cuerpo)); };
      const m = (req.url || '').match(/^\/rest\/v1\/rpc\/([a-z_][a-z0-9_]*)$/);
      pedidos.push({ metodo: req.method, url: req.url, crudo: datos });   // el cuerpo tal cual llegó (para revisar qué viaja)
      if (!m) return responder(404, { code: 'PGRST202', message: 'no existe' });
      if (req.method !== 'POST') return responder(405, { code: 'PGRST000', message: 'solo POST en esta imitación' });
      if (req.headers.apikey !== anon) return responder(401, { code: 'PGRST301', message: 'JWT inválido' });
      let args;
      try { args = datos ? JSON.parse(datos) : {}; } catch { return responder(400, { code: 'PGRST102', message: 'JSON inválido' }); }
      const nombres = Object.keys(args);
      if (nombres.some((n) => !/^p_[a-z0-9_]+$/.test(n))) return responder(400, { code: 'PGRST202', message: 'parámetro desconocido' });
      // Booleanos tal cual (PostgREST los recibe como JSON); el resto como texto, igual que antes.
      const valores = nombres.map((n) => (args[n] === null || args[n] === undefined ? null : typeof args[n] === 'boolean' ? args[n] : Array.isArray(args[n]) ? '{' + args[n].map((x) => '"' + String(x).replace(/[\\"]/g, (c) => '\\' + c) + '"').join(',') + '}' : typeof args[n] === 'object' ? JSON.stringify(args[n]) : String(args[n])));
      const sql = `SELECT ${esquema}.${m[1]}(${nombres.map((n, i) => `${n} => $${i + 1}`).join(', ')}) AS r`;
      try {
        const r = await enSerie(async () => {
          await db.query('BEGIN');
          try {
            await db.query('SET LOCAL ROLE anon');
            await db.query(`SELECT set_config('request.method', 'POST', true)`);
            const x = await db.query(sql, valores);
            await db.query('COMMIT');
            return x.rows[0].r;
          } catch (e) { await db.query('ROLLBACK').catch(() => {}); throw e; }
        });
        return responder(200, r);
      } catch (e) {
        return responder(400, { code: e.code || 'P0001', message: e.message, details: e.detail || null, hint: e.hint || null });
      }
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const { port } = srv.address();
  return { url: `http://127.0.0.1:${port}`, pedidos, cerrar: () => new Promise((ok) => srv.close(ok)) };
}

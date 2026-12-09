// Banco de pruebas de db/pendientes/tiendanube_publicaciones.sql (script 42) contra Postgres REAL (pglite).
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = fs.readFileSync(path.join(AQUI, '../../db/pendientes/tiendanube_publicaciones.sql'), 'utf8');
const COPIA = fs.readFileSync(path.join(AQUI, '../../db/para-correr/42_tiendanube_publicaciones.sql'), 'utf8');
let ok = 0, fail = 0;
const check = (n, c, d = '') => { c ? ok++ : fail++; console.log(`${c ? '  ok  ' : ' FALLA'} │ ${n}${c ? '' : '  → ' + d}`); };
const falla = async (fn) => { try { await fn(); return null; } catch (e) { return String(e.message || e).slice(0, 220); } };
const q = (db, s, a = []) => db.query(s, a).then(x => x.rows);
const db = new PGlite();
await db.exec(`
  CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  CREATE FUNCTION public.meli_secreto_ok(p TEXT) RETURNS BOOLEAN LANGUAGE sql AS $$ SELECT p = 'secreto' $$;
  CREATE TABLE public.usuarios_autorizados (email TEXT PRIMARY KEY);
  CREATE FUNCTION public.is_authorized_user() RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM public.usuarios_autorizados WHERE email = (auth.jwt() ->> 'email')) $$;
  CREATE TABLE public.stock (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), nombre TEXT, categoria TEXT, imeis TEXT[] DEFAULT '{}', estado_inventario TEXT DEFAULT 'disponible', a_pedido BOOLEAN DEFAULT FALSE);
  INSERT INTO public.usuarios_autorizados VALUES ('franco@x.test');
`);
const S = {};
for (const [k, cat, imeis, est, ped] of [['perfume', 'perfumeria', '{}', 'disponible', false], ['pedido', 'perfumeria', '{}', 'disponible', true], ['iphone', 'iPhone', '{}', 'disponible', false], ['conimei', 'accesorio', '{123456}', 'disponible', false], ['borrado', 'perfumeria', '{}', 'eliminado', false]])
  S[k] = (await q(db, `INSERT INTO public.stock (nombre, categoria, imeis, estado_inventario, a_pedido) VALUES ($1,$2,$3::text[],$4,$5) RETURNING id`, [k, cat, imeis, est, ped]))[0].id;
await db.exec(SCRIPT);
const ver = await q(db, `SELECT control, resultado FROM (${SCRIPT.slice(SCRIPT.lastIndexOf("SELECT 'tablas creadas'"))}) t`.replace(/;\s*\)\s*t$/, ') t'));
check('las dos copias del script son idénticas', SCRIPT === COPIA);
check('verificación final: 5 filas y todas ✅', ver.length === 5 && ver.every(r => r.resultado === '✅'), JSON.stringify(ver));
check('idempotente', (await falla(() => db.exec(SCRIPT))) === null);
const sync = (items, store = 7535111, sec = 'secreto') => q(db, `SELECT public.tn_publicaciones_sincronizar($1,$2,$3::jsonb) r`, [sec, store, JSON.stringify(items)]).then(r => r[0].r);
const item = (o = {}) => ({ producto_id: 1001, variante_id: 2001, sku: 'AF-100', titulo: 'Asad 100 ml', titulo_variante: '100 ml', cantidad: 5, precio: 59900, publicado: true, ...o });
let r = await sync([item(), item({ variante_id: 2002, titulo_variante: '30 ml', cantidad: null, precio: '19900.50' })]);
check('guarda las variantes leídas y crea la tienda', r.ok && r.guardadas === 2 && (await q(db, `SELECT count(*)::int n FROM public.tn_tiendas WHERE store_id=7535111`))[0].n === 1);
const fila = async (v) => (await q(db, `SELECT * FROM public.tn_publicaciones WHERE variante_id=$1`, [v]))[0];
check('cantidad ausente (sin control de stock) queda NULL y el precio con centavos se guarda', (await fila(2002)).cantidad_tn === null && Number((await fila(2002)).precio_tn) === 19900.5);
// vincular
const comoFranco = async (sql, args) => { await db.exec(`SET ROLE authenticated; SELECT set_config('request.jwt.claims', '{"email":"franco@x.test"}', false)`); try { return await q(db, sql, args); } finally { await db.exec(`RESET ROLE`); } };
const comoOtro = async (sql, args) => { await db.exec(`SET ROLE authenticated; SELECT set_config('request.jwt.claims', '{"email":"intruso@x.test"}', false)`); try { return await q(db, sql, args); } finally { await db.exec(`RESET ROLE`); } };
const vinc = (v, stock, ver) => comoFranco(`SELECT public.tn_publicacion_vincular(7535111,$1,$2::uuid,$3) AS v`, [v, stock, ver]).then(x => x[0].v);
check('vincula una variante a un stock y sube la versión', (await vinc(2001, S.perfume, 1)) === 2 && (await fila(2001)).stock_id === S.perfume && (await fila(2001)).vinculado_por === 'franco@x.test');
check('la versión esperada tiene que coincidir (nadie pisa el cambio de otro)', /VINCULO_CAMBIO_CONCURRENTE/.test(await falla(() => vinc(2001, S.perfume, 1)) || ''));
check('un producto «a pedido» SÍ se puede vincular (en Tiendanube se publica sin límite)', (await vinc(2002, S.pedido, 1)) === 2);
check('un stock con IMEI / de categoría con IMEI no se vincula', /STOCK_CON_IMEI/.test(await falla(() => vinc(2001, S.iphone, 2)) || '') && /STOCK_CON_IMEI/.test(await falla(() => vinc(2001, S.conimei, 2)) || ''));
check('un stock eliminado o inexistente no se vincula', /STOCK_INEXISTENTE/.test(await falla(() => vinc(2001, S.borrado, 2)) || '') && /STOCK_INEXISTENTE/.test(await falla(() => vinc(2001, '00000000-0000-0000-0000-000000000000', 2)) || ''));
check('una variante inexistente se rechaza', /VARIANTE_INEXISTENTE/.test(await falla(() => vinc(999, S.perfume, 1)) || ''));
check('un usuario NO autorizado no puede vincular ni desvincular', /no autorizado/.test(await falla(() => comoOtro(`SELECT public.tn_publicacion_vincular(7535111,2001,$1::uuid,2)`, [S.perfume])) || '') && /no autorizado/.test(await falla(() => comoOtro(`SELECT public.tn_publicacion_desvincular(7535111,2001,2)`)) || ''));
// la sincronización NO pisa el vínculo
r = await sync([item({ cantidad: 3, precio: 61000, titulo: 'Asad 100 ml (nuevo nombre)' })]);
const f1 = await fila(2001);
check('volver a leer actualiza lo leído pero NUNCA toca el vínculo ni la versión', f1.cantidad_tn === 3 && Number(f1.precio_tn) === 61000 && f1.titulo.includes('nuevo nombre') && f1.stock_id === S.perfume && f1.version === 2 && f1.vinculado_por === 'franco@x.test');
const des = (v, ver) => comoFranco(`SELECT public.tn_publicacion_desvincular(7535111,$1,$2) AS v`, [v, ver]).then(x => x[0].v);
check('desvincula (versión + 1, la fila se conserva) y es idempotente', (await des(2001, 2)) === 3 && (await fila(2001)).stock_id === null && (await des(2001, 3)) === 3);
check('queda el historial de cada cambio de vínculo', (await q(db, `SELECT count(*)::int n FROM public.tn_vinculos_historial WHERE variante_id=2001`))[0].n === 2);
// validaciones de la sincronización
for (const [malo, cod] of [[[item({ variante_id: 'abc' })], 'ITEM_INVALIDO'], [[item({ producto_id: 0 })], 'ITEM_INVALIDO'], [['x'], 'ITEM_INVALIDO'], [Array.from({ length: 201 }, (_, i) => item({ variante_id: 5000 + i })), 'ITEMS_INVALIDOS']])
  check(`entrada inválida en la sincronización (${cod})`, new RegExp(cod).test(await falla(() => sync(malo)) || ''));
check('secreto incorrecto o tienda inválida: falla', /no autorizado/.test(await falla(() => sync([item()], 7535111, 'malo')) || '') && /TIENDA_INVALIDA/.test(await falla(() => sync([item()], 0)) || ''));
check('un valor basura en cantidad/precio se RECHAZA (antes quedaba NULL y pisaba el dato bueno)', /ITEM_INVALIDO/.test(await falla(() => sync([item({ variante_id: 2010, cantidad: 'muchas', precio: '-5' })])) || ''));
check('la sincronización es todo-o-nada: un ítem inválido deshace los anteriores del lote', await (async () => { const antes = (await q(db, `SELECT count(*)::int n FROM public.tn_publicaciones`))[0].n; await falla(() => sync([item({ variante_id: 3001 }), item({ variante_id: 'x' })])); return (await q(db, `SELECT count(*)::int n FROM public.tn_publicaciones`))[0].n === antes; })());
// resultado de la tienda
await q(db, `SELECT public.tn_tienda_resultado('secreto',7535111,false,'se cortó')`);
check('registra el error de una lectura', (await q(db, `SELECT ultimo_error FROM public.tn_tiendas`))[0].ultimo_error === 'se cortó');
await q(db, `SELECT public.tn_tienda_resultado('secreto',7535111,true,NULL)`);
check('registra la lectura buena y limpia el error', await (async () => { const t = (await q(db, `SELECT ultimo_ok, ultimo_error FROM public.tn_tiendas`))[0]; return t.ultimo_ok !== null && t.ultimo_error === null; })());
check('la variante es única por tienda (restricción de la tabla)', /tn_publicaciones_variante_uq|duplicate/.test(await falla(() => db.exec(`INSERT INTO public.tn_publicaciones (store_id, producto_id, variante_id) VALUES (7535111, 1, 2001)`)) || ''));
// permisos
check('permisos: authenticated lee pero no escribe las tablas; anon no lee', (await q(db, `SELECT has_table_privilege('authenticated','public.tn_publicaciones','SELECT') s, has_table_privilege('authenticated','public.tn_publicaciones','INSERT') i, has_table_privilege('authenticated','public.tn_publicaciones','UPDATE') u, has_table_privilege('anon','public.tn_publicaciones','SELECT') a, has_table_privilege('anon','public.tn_tiendas','SELECT') a2`)).every(x => x.s && !x.i && !x.u && !x.a && !x.a2));
check('permisos: vincular/desvincular solo authenticated; sincronizar también anon (con secreto); PUBLIC nada', (await q(db, `SELECT has_function_privilege('anon','public.tn_publicacion_vincular(bigint,bigint,uuid,integer)','EXECUTE') v1, has_function_privilege('authenticated','public.tn_publicacion_vincular(bigint,bigint,uuid,integer)','EXECUTE') v2, has_function_privilege('anon','public.tn_publicaciones_sincronizar(text,bigint,jsonb)','EXECUTE') s1, has_function_privilege('public','public.tn_publicaciones_sincronizar(text,bigint,jsonb)','EXECUTE') s2`)).every(x => !x.v1 && x.v2 && x.s1 && !x.s2));
check('una persona autorizada ve las publicaciones por la política; un intruso no ve nada', await (async () => { const a = await comoFranco(`SELECT count(*)::int n FROM public.tn_publicaciones`); const b = await comoOtro(`SELECT count(*)::int n FROM public.tn_publicaciones`); return a[0].n > 0 && b[0].n === 0; })());
// ── Arreglos de la revisión de Codex (ronda 1) ──
check('secreto NULL (el helper devuelve NULL) → no autorizado: nadie escribe con un secreto que da NULL', /no autorizado/.test(await falla(() => q(db, `SELECT public.tn_publicaciones_sincronizar(NULL, 7535111, '[]'::jsonb)`)) || '') && /no autorizado/.test(await falla(() => q(db, `SELECT public.tn_tienda_resultado(NULL, 7535111, true, NULL)`)) || ''));
check('cantidad/precio PRESENTES pero inválidos se rechazan (no se pisa un dato bueno con NULL); ausentes o null sí valen', await (async () => {
  const antes = await fila(2001);
  for (const malo of [{ cantidad: 'muchas' }, { cantidad: 5000000 }, { cantidad: -1 }, { precio: '-5' }, { precio: 'gratis' }]) if (!/ITEM_INVALIDO/.test(await falla(() => sync([item(malo)])) || '')) return false;
  const despues = await fila(2001); await sync([{ producto_id: 1001, variante_id: 2001, titulo: 'Solo nombre' }]);   // sin cantidad ni precio: son «sin dato»
  return antes.cantidad_tn === despues.cantidad_tn && (await fila(2001)).cantidad_tn === null;
})());
check('si se BORRA el stock vinculado, el vínculo se desvincula con versión + 1 y deja historial (nadie lo pisa con una versión vieja)', await (async () => {
  await sync([item({ variante_id: 2020, producto_id: 1020 })]); const st = (await q(db, `INSERT INTO public.stock (nombre, categoria) VALUES ('a borrar','perfumeria') RETURNING id`))[0].id;
  const v1 = (await fila(2020)).version; await vinc(2020, st, v1); const v2 = (await fila(2020)).version;
  await db.exec(`DELETE FROM public.stock WHERE id='${st}'`); const f = await fila(2020);
  const h = await q(db, `SELECT usuario, stock_anterior, stock_nuevo FROM public.tn_vinculos_historial WHERE variante_id=2020 ORDER BY id DESC LIMIT 1`);
  const viejo = await falla(() => vinc(2020, S.perfume, v2));
  return f.stock_id === null && f.version === v2 + 1 && h[0].usuario === 'sistema (stock eliminado)' && h[0].stock_anterior === st && h[0].stock_nuevo === null && /VINCULO_CAMBIO_CONCURRENTE/.test(viejo || '');
})());
check('la verificación del script mira el ACL de PUBLIC (no un rol llamado «public»): 5 ✅ también tras estos cambios', ver.length === 5 && ver.every((r) => r.resultado === '✅'));
check('cantidad «abc» da ITEM_INVALIDO (no un error de conversión), y 7 dígitos fuera de rango también', /ITEM_INVALIDO/.test(await falla(() => sync([item({ cantidad: 'abc' })])) || '') && /ITEM_INVALIDO/.test(await falla(() => sync([item({ cantidad: 9999999 })])) || '') && /ITEM_INVALIDO/.test(await falla(() => sync([item({ cantidad: '12x' })])) || ''));
check('borrar el stock vinculado funciona aunque quien lo borra NO tenga permisos sobre el historial (el trigger escribe con los suyos)', await (async () => {
  await db.exec(`CREATE ROLE borrador NOLOGIN; GRANT ALL ON public.stock TO borrador; GRANT USAGE ON SCHEMA public TO borrador`);
  await sync([item({ variante_id: 2030, producto_id: 1030 })]); const st = (await q(db, `INSERT INTO public.stock (nombre, categoria) VALUES ('para borrar con rol','perfumeria') RETURNING id`))[0].id;
  await vinc(2030, st, (await fila(2030)).version);
  await db.exec(`SET ROLE borrador`); const err = await falla(() => db.exec(`DELETE FROM public.stock WHERE id='${st}'`)); await db.exec(`RESET ROLE`);
  return err === null && (await fila(2030)).stock_id === null && (await q(db, `SELECT count(*)::int n FROM public.tn_vinculos_historial WHERE variante_id=2030 AND usuario='sistema (stock eliminado)'`))[0].n === 1;
})());
console.log(`\n${ok} pasan, ${fail} fallan de ${ok + fail}`); await db.close(); process.exit(fail ? 1 : 0);

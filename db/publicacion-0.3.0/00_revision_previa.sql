-- ============================================================================
--  00 · Revisión previa a publicar Mood Manager 0.3.0 en la base real (SOLO LECTURA)
--
--  Dónde: SQL Editor de Supabase, proyecto iphonemood, ANTES del script 44. Se puede correr las veces que haga falta.
--  Qué es: UN solo SELECT sobre el catálogo de la base. No escribe, no borra, no cambia permisos y no llama a nada.
--
--  QUÉ LEE: el catálogo de la base y, de los datos, solo cantidades y comprobaciones (filas por tabla, claves de la
--  configuración, correos repetidos contados, productos "a pedido" contados). No muestra ningún dato.
--  QUÉ MUESTRA (y qué no): solo nombres que están en el repositorio, tipos, cantidades y resultados de comparación
--  ("igual" / "distinta"). Lo que NO está en el repositorio (una política, un disparador, un rol o una publicación de
--  más) se informa solo con su cantidad, sin su nombre. NUNCA muestra definiciones (de políticas, restricciones,
--  disparadores ni funciones), porque pueden llevar textos o claves escritos adentro. Por eso la tabla se puede copiar
--  entera y pegar en el chat. Si un punto da ⚠️, lo miramos juntos en el SQL Editor con una consulta que te paso, y eso
--  NO se pega.
--
--  Qué responde (una tabla: orden, punto, estado, detalle):
--    A · ¿Ya hay algo de 0.3.0 en esta base (o algo con el mismo nombre)? → todo ✅ ("ninguna").
--    B · ¿Están los requisitos de los scripts 44 a 51 (tablas, columnas, tipos, claves, funciones, roles, datos)?
--    C · ¿Las reglas de hoy son las del repositorio (políticas, permisos, regla a pedido, disparadores, reglas de
--        reescritura, publicaciones)? Lo que difiere sale ⚠️.
--    D · Cantidades de filas, para comparar antes y después.
--  Cómo se lee: ✅ bien · ℹ️ informativo · ⚠️ distinto del repositorio: SE FRENA hasta revisarlo · ❌ falta algo: SE FRENA.
--  Si la consulta entera da un ERROR (en vez de la tabla), también SE FRENA: quiere decir que falta algo tan básico
--  (una tabla o una columna) que ni siquiera se puede revisar.
-- ============================================================================
WITH
tablas_nuevas(t) AS (VALUES
  ('mm_config'), ('comercial_usuarios'), ('comercial_usuarios_historial'), ('mm_conversaciones'), ('mm_operaciones'),
  ('estado_usado_estetico'), ('estado_usado_funcional'), ('canje_configuracion'), ('canje_configuracion_historial'),
  ('canjes'), ('canje_versiones'), ('autorizaciones'), ('rubros_marca'), ('cotizacion_historial'), ('mm_costos_conceptos'),
  ('mm_costos_conceptos_historial'), ('stock_precios_historial'), ('mm_presupuesto_config'), ('mm_presupuestos'),
  ('mm_envio_intentos'), ('mm_despachos'), ('usuarios_autorizados_historial'), ('venta_items_foto_modelo_idx')),
columnas_nuevas(t, c) AS (VALUES
  ('stock', 'estado_funcional'), ('usuarios_autorizados', 'es_admin'),
  ('venta_items', 'vendido_categoria'), ('venta_items', 'vendido_modelo'), ('venta_items', 'vendido_capacidad'),
  ('venta_items', 'vendido_estetico'), ('venta_items', 'vendido_funcional'), ('venta_items', 'vendido_bateria'),
  ('venta_items', 'vendido_foto_en'), ('venta_items', 'vendido_foto_origen'), ('venta_items', 'vendido_referencia_motivo'),
  ('venta_items', 'vendido_precio_usd'), ('venta_items', 'vendido_stock_id'), ('venta_items', 'vendido_venta_fecha'),
  ('venta_items', 'vendido_venta_creada'), ('venta_items', 'vendido_es_regalo')),
funciones_nuevas(f) AS (VALUES
  ('autorizacion_resolver_web'), ('autorizaciones_listar_web'), ('canje_configuracion_cambiar'), ('canje_configuracion_leer_web'),
  ('comercial_usuario_guardar'), ('comercial_usuarios__historial'), ('configuracion__pagos_config'), ('configuracion__ref_blue'),
  ('configuracion__ref_blue_historial'), ('is_crm_admin'), ('rubro_marca_guardar'), ('rubros_marca_listar'),
  ('stock__estado_usado_estricto'), ('stock__precio_historial'), ('stock__vendido_no_pasa_a_pedido'),
  ('stock_precios_historial__fijo'), ('stock_precios_historial_listar'), ('usuarios_autorizados__historial'),
  ('usuarios_autorizados__resguardo'), ('venta_items__foto'), ('venta_items__sin_iphone_a_pedido')),
disparadores_nuevos(g) AS (VALUES
  ('configuracion_ref_blue_alta_tg'), ('configuracion_ref_blue_cambio_tg'), ('configuracion_ref_blue_baja_tg'),
  ('configuracion_ref_blue_historial_tg'), ('configuracion_pagos_config_alta_tg'), ('configuracion_pagos_config_cambio_tg'),
  ('configuracion_pagos_config_baja_tg'), ('venta_items_foto_tg'), ('stock_estado_usado_estricto'), ('stock_precio_historial_tg'),
  ('usuarios_autorizados__resguardo'), ('usuarios_autorizados__historial'), ('venta_items__sin_iphone_a_pedido'),
  ('stock__vendido_no_pasa_a_pedido')),
-- Los disparadores que el repositorio deja en estas tablas antes de 0.3.0 (cualquier otro sale ⚠️).
-- Con su función, forma (tipo: 1 por fila, 2 antes, 4 alta, 8 baja, 16 cambio), columnas y si tienen condición.
disparadores_repo(tabla, g, funcion, tipo, columnas, con_condicion) AS (VALUES
  ('stock', 'trg_stock_imei_unico', 'public.stock_imei_unico', 23, '{imeis}'::text[], false),
  ('stock', 'meli_stock_a_pedido_sin_vinculo', 'public.meli__stock_a_pedido_sin_vinculo', 19, '{a_pedido}'::text[], true)),
-- Las columnas que ya existen y que los scripts usan, con el tipo del repositorio (udt_name de PostgreSQL).
columnas_req(t, c, tipo) AS (VALUES
  ('stock', 'id', 'uuid'), ('stock', 'nombre', 'text'), ('stock', 'categoria', 'text'), ('stock', 'modelo', 'text'),
  ('stock', 'storage', 'text'), ('stock', 'color', 'text'), ('stock', 'estado_producto', 'text'), ('stock', 'bateria_pct', 'int4'),
  ('stock', 'imagen_url', 'text'), ('stock', 'combo_items', 'jsonb'), ('stock', 'precio_ars', 'numeric'),
  ('stock', 'cotizacion', 'numeric'), ('stock', 'costo_usd', 'numeric'), ('stock', 'cantidad', 'int4'), ('stock', 'imeis', '_text'),
  ('stock', 'estado_inventario', 'text'), ('stock', 'a_pedido', 'bool'),
  ('ventas', 'id', 'int8'), ('ventas', 'cliente', 'text'), ('ventas', 'vendedor_id', 'uuid'), ('ventas', 'estado', 'text'),
  ('ventas', 'tipo_venta', 'text'), ('ventas', 'fecha_venta', 'date'), ('ventas', 'creado_en', 'timestamptz'),
  ('venta_items', 'id', 'int8'), ('venta_items', 'venta_id', 'int8'), ('venta_items', 'stock_id', 'uuid'), ('venta_items', 'imei', 'text'),
  ('venta_items', 'nombre', 'text'), ('venta_items', 'costo_usd', 'numeric'), ('venta_items', 'precio_usd', 'numeric'),
  ('venta_items', 'es_regalo', 'bool'),
  ('configuracion', 'clave', 'text'), ('configuracion', 'valor', 'text'),
  ('usuarios_autorizados', 'email', 'text'), ('usuarios_autorizados', 'activo', 'bool')),
tablas_viejas(t) AS (VALUES ('stock'), ('ventas'), ('venta_items'), ('configuracion'), ('usuarios_autorizados')),
-- Disparadores de hoy en las tablas viejas: solo nombre, momento, eventos, si está prendido y la función (sin definición).
disparadores_hoy AS (
  SELECT c.relname AS tabla, g.tgname AS disparador, pn.nspname || '.' || p.proname AS funcion, g.tgtype::int AS tipo, g.tgnargs::int AS argumentos,
         g.tgqual IS NOT NULL AS con_condicion, g.tgenabled::text AS habilitado,
         COALESCE((SELECT pg_catalog.array_agg(a.attname::text ORDER BY a.attname::text) FROM pg_catalog.unnest(g.tgattr::int2[]) k(n)
                    JOIN pg_catalog.pg_attribute a ON a.attrelid = g.tgrelid AND a.attnum = k.n), '{}'::text[]) AS columnas,
         g.tgenabled IN ('O', 'A') AS prendido,
         (g.tgtype::int & 16) <> 0 AS en_update,
         COALESCE(pg_catalog.array_length(g.tgattr::int2[], 1), 0) = 0 AS todas_las_columnas,
         CASE WHEN (g.tgtype::int & 2) <> 0 THEN 'BEFORE' WHEN (g.tgtype::int & 64) <> 0 THEN 'INSTEAD OF' ELSE 'AFTER' END
         || ' ' || pg_catalog.concat_ws('/', CASE WHEN (g.tgtype::int & 4) <> 0 THEN 'INSERT' END, CASE WHEN (g.tgtype::int & 16) <> 0 THEN 'UPDATE' END,
                                        CASE WHEN (g.tgtype::int & 8) <> 0 THEN 'DELETE' END, CASE WHEN (g.tgtype::int & 32) <> 0 THEN 'TRUNCATE' END)
         || CASE WHEN COALESCE(pg_catalog.array_length(g.tgattr::int2[], 1), 0) > 0 THEN ' (algunas columnas)' ELSE '' END
         || CASE WHEN g.tgenabled = 'D' THEN ' apagado' WHEN g.tgenabled = 'R' THEN ' solo réplica' ELSE '' END AS forma
    FROM pg_catalog.pg_trigger g
    JOIN pg_catalog.pg_class c ON c.oid = g.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_proc p ON p.oid = g.tgfoid JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
   WHERE n.nspname = 'public' AND NOT g.tgisinternal AND c.relname IN (SELECT t FROM tablas_viejas)),
disparadores_cmp AS (
  SELECT d.*, r.g IS NOT NULL AS del_repo,
         r.g IS NOT NULL AND d.funcion = r.funcion AND d.tipo = r.tipo AND d.columnas = r.columnas AND d.con_condicion = r.con_condicion
           AND d.habilitado = 'O' AND d.argumentos = 0 AS como_el_repo
    FROM disparadores_hoy d LEFT JOIN disparadores_repo r ON r.tabla = d.tabla AND r.g = d.disparador),
-- Las políticas de usuarios_autorizados con el texto EXACTO que devuelve PostgreSQL (mayúsculas, comillas y paréntesis
-- incluidos), comparadas con el repositorio (db/migrations/20260701_rls_politicas.sql). La única variante admitida es
-- "public." delante de is_authorized_user (depende de la ruta de búsqueda). Las expresiones NO se muestran.
politicas AS (
  SELECT p.polname::text AS policyname,
         CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' ELSE 'ALL' END AS cmd,
         p.polpermissive AS permisiva, p.polroles = '{0}'::oid[] AS para_todos,
         pg_catalog.regexp_replace(COALESCE(pg_catalog.pg_get_expr(p.polqual, p.polrelid), ''), 'public\.(is_authorized_user)\(', '\1(', 'g') AS usa,
         pg_catalog.regexp_replace(COALESCE(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid), ''), 'public\.(is_authorized_user)\(', '\1(', 'g') AS revisa
    FROM pg_catalog.pg_policy p
   WHERE p.polrelid = pg_catalog.to_regclass('public.usuarios_autorizados')),
politicas_repo(policyname, cmd, usa, revisa) AS (VALUES
  ('usuarios_autorizados_delete', 'DELETE', 'is_authorized_user()', ''),
  ('usuarios_autorizados_insert', 'INSERT', '', 'is_authorized_user()'),
  ('usuarios_autorizados_select_all', 'SELECT', 'is_authorized_user()', ''),
  ('usuarios_autorizados_select_own', 'SELECT', '((auth.role() = ''authenticated''::text) AND (email = (auth.jwt() ->> ''email''::text)))', ''),
  ('usuarios_autorizados_update', 'UPDATE', 'is_authorized_user()', '')),
politicas_cmp AS (
  SELECT COALESCE(p.policyname, r.policyname) AS politica, COALESCE(p.cmd, r.cmd) AS cmd, p.para_todos, p.permisiva,
         CASE WHEN p.policyname IS NULL THEN 'falta'
              WHEN r.policyname IS NULL THEN 'de más'
              WHEN p.cmd = r.cmd AND p.usa = r.usa AND p.revisa = r.revisa AND p.permisiva AND p.para_todos THEN 'igual'
              ELSE 'distinta' END AS resultado
    FROM politicas p FULL JOIN politicas_repo r ON r.policyname = p.policyname),
roles(r) AS (VALUES ('anon'), ('authenticated'), ('service_role')),
privs(p) AS (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')),
r(orden, punto, estado, detalle) AS (
  -- ── A · Nada de 0.3.0 todavía ─────────────────────────────────────────────────────────────────────────────
  SELECT 'A1', 'Tablas o índices de 0.3.0 que ya existen (tiene que decir: ninguna)',
         CASE WHEN count(*) FILTER (WHERE pg_catalog.to_regclass('public.' || t) IS NOT NULL) = 0 THEN '✅' ELSE '❌' END,
         COALESCE(pg_catalog.string_agg(t, ', ' ORDER BY t) FILTER (WHERE pg_catalog.to_regclass('public.' || t) IS NOT NULL), 'ninguna')
    FROM tablas_nuevas
  UNION ALL
  SELECT 'A2', 'Columnas de 0.3.0 que ya existen (tiene que decir: ninguna)',
         CASE WHEN count(i.column_name) = 0 THEN '✅' ELSE '❌' END,
         COALESCE(pg_catalog.string_agg(cn.t || '.' || cn.c, ', ' ORDER BY cn.t, cn.c) FILTER (WHERE i.column_name IS NOT NULL), 'ninguna')
    FROM columnas_nuevas cn
    LEFT JOIN information_schema.columns i ON i.table_schema = 'public' AND i.table_name = cn.t AND i.column_name = cn.c
  UNION ALL
  SELECT 'A3', 'Funciones de 0.3.0 que ya existen (tiene que decir: ninguna)',
         CASE WHEN count(*) = 0 THEN '✅' ELSE '❌' END,
         CASE WHEN count(*) = 0 THEN 'ninguna'
              ELSE COALESCE(pg_catalog.string_agg(DISTINCT p.proname, ', ') FILTER (WHERE p.proname IN (SELECT f FROM funciones_nuevas)), '')
                   || CASE WHEN count(*) FILTER (WHERE p.proname NOT IN (SELECT f FROM funciones_nuevas)) > 0
                           THEN ' (y ' || count(*) FILTER (WHERE p.proname NOT IN (SELECT f FROM funciones_nuevas)) || ' más que empiezan con mm_)' ELSE '' END END
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND (p.proname LIKE 'mm\_%' OR p.proname IN (SELECT f FROM funciones_nuevas))
  UNION ALL
  SELECT 'A4', 'Disparadores de 0.3.0 que ya existen (tiene que decir: ninguna)',
         CASE WHEN count(*) = 0 THEN '✅' ELSE '❌' END,
         COALESCE(pg_catalog.string_agg(d.tabla || '.' || d.disparador, ', ' ORDER BY d.tabla, d.disparador), 'ninguna')
    FROM disparadores_hoy d WHERE d.disparador IN (SELECT g FROM disparadores_nuevos)
  UNION ALL
  SELECT 'A5', 'Restricciones con el nombre de una de 0.3.0 (tiene que decir: ninguna)',
         CASE WHEN count(*) = 0 THEN '✅' ELSE '❌' END,
         COALESCE(pg_catalog.string_agg(conname, ', '), 'ninguna')
    FROM pg_catalog.pg_constraint WHERE conname IN ('venta_items_referencia_motivo_ck')
  -- ── B · Requisitos de los scripts ────────────────────────────────────────────────────────────────────────
  UNION ALL
  SELECT 'B1', 'Usuario postgres y PostgreSQL 15 o más nuevo',
         CASE WHEN current_user = 'postgres' AND pg_catalog.current_setting('server_version_num')::int >= 150000 THEN '✅' ELSE '❌' END,
         pg_catalog.current_setting('server_version') || ' · ' || current_user
  UNION ALL
  SELECT 'B2', 'Tablas que los scripts necesitan (tablas de verdad; catalogo_modelos_publico es una vista)',
         CASE WHEN count(*) FILTER (WHERE c.oid IS NULL OR c.relkind::text <> v.tipo) = 0 THEN '✅' ELSE '❌' END,
         COALESCE('revisar: ' || pg_catalog.string_agg(v.x || CASE WHEN c.oid IS NULL THEN ' (falta)' ELSE ' (tipo ' || c.relkind::text || ', el repo dice ' || v.tipo || ')' END, ', ')
                    FILTER (WHERE c.oid IS NULL OR c.relkind::text <> v.tipo), 'están todas')
    FROM (VALUES ('auth.users', 'r'), ('public.stock', 'r'), ('public.ventas', 'r'), ('public.venta_items', 'r'), ('public.configuracion', 'r'),
                 ('public.usuarios_autorizados', 'r'), ('public.catalogo_modelos_publico', 'v')) v(x, tipo)
    LEFT JOIN pg_catalog.pg_class c ON c.oid = pg_catalog.to_regclass(v.x)
  UNION ALL
  SELECT 'B3', 'Columnas que los scripts usan (falta → ❌; otro tipo → ⚠️)',
         CASE WHEN count(*) FILTER (WHERE i.column_name IS NULL) > 0 THEN '❌'
              WHEN count(*) FILTER (WHERE i.udt_name <> q.tipo) > 0 THEN '⚠️' ELSE '✅' END,
         COALESCE(pg_catalog.string_agg(q.t || '.' || q.c || CASE WHEN i.column_name IS NULL THEN ' (falta)' ELSE ' (' || i.udt_name || ', el repo dice ' || q.tipo || ')' END, ', ' ORDER BY q.t, q.c)
                    FILTER (WHERE i.column_name IS NULL OR i.udt_name <> q.tipo), 'están todas, con el tipo del repositorio')
    FROM columnas_req q
    LEFT JOIN information_schema.columns i ON i.table_schema = 'public' AND i.table_name = q.t AND i.column_name = q.c
  UNION ALL
  SELECT 'B4', 'Clave primaria en la columna id de stock, ventas y venta_items, y clave única válida e inmediata en configuracion.clave',
         CASE WHEN count(*) FILTER (WHERE NOT x.ok) = 0 THEN '✅' ELSE '⚠️' END,
         COALESCE('revisar: ' || pg_catalog.string_agg(x.t, ', ') FILTER (WHERE NOT x.ok), 'bien')
    FROM (SELECT v.t,
                 CASE WHEN v.t = 'configuracion'
                      THEN EXISTS (SELECT 1 FROM pg_catalog.pg_index ix JOIN pg_catalog.pg_attribute a ON a.attrelid = ix.indrelid AND a.attnum = ix.indkey[0]
                                    WHERE ix.indrelid = pg_catalog.to_regclass('public.configuracion') AND ix.indisunique AND ix.indnatts = 1
                                      AND ix.indpred IS NULL AND ix.indexprs IS NULL AND ix.indisvalid AND ix.indisready AND ix.indislive
                                      AND ix.indimmediate AND a.attname = 'clave')
                      ELSE EXISTS (SELECT 1 FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
                                    WHERE k.conrelid = pg_catalog.to_regclass('public.' || v.t) AND k.contype = 'p'
                                      AND pg_catalog.array_length(k.conkey, 1) = 1 AND a.attname = 'id' AND NOT k.condeferrable) END AS ok
            FROM (VALUES ('stock'), ('ventas'), ('venta_items'), ('configuracion')) v(t)) x
  UNION ALL
  SELECT 'B5', 'Funciones que los scripts necesitan',
         CASE WHEN count(*) FILTER (WHERE pg_catalog.to_regprocedure(x) IS NULL) = 0 THEN '✅' ELSE '❌' END,
         COALESCE('faltan: ' || pg_catalog.string_agg(x, ', ') FILTER (WHERE pg_catalog.to_regprocedure(x) IS NULL), 'están todas')
    FROM (VALUES ('public.is_authorized_user()'), ('auth.jwt()'), ('auth.role()'), ('extensions.digest(text, text)'), ('extensions.gen_random_bytes(integer)')) v(x)
  UNION ALL
  -- Texto de la función con los espacios unificados (mayúsculas, comillas y paréntesis se respetan), y sus propiedades.
  SELECT 'B6', 'is_authorized_user() igual a la del repositorio (usuario autorizado y activo por el correo del JWT; SQL, SECURITY DEFINER, STABLE, devuelve boolean)',
         CASE WHEN (SELECT pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.btrim(p.prosrc, E' \n\r\t'), '\s+', ' ', 'g'), ' ?([()]) ?', '\1', 'g')
                            = 'SELECT EXISTS(SELECT 1 FROM public.usuarios_autorizados WHERE email =(auth.jwt()->> ''email'')AND activo = true)'
                           AND p.prosecdef AND p.provolatile = 's' AND p.prorettype = 'boolean'::regtype AND p.proretset = false
                           AND l.lanname = 'sql'
                      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
                     WHERE p.oid = pg_catalog.to_regprocedure('public.is_authorized_user()')) THEN '✅' ELSE '⚠️' END,
         'igual / distinta (no se muestra)'
  UNION ALL
  SELECT 'B7', 'Columna stock.a_pedido: boolean, no vacía y por defecto false (script stock_a_pedido)',
         CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'stock' AND column_name = 'a_pedido'
                            AND udt_name = 'bool' AND is_nullable = 'NO' AND pg_catalog.lower(COALESCE(column_default, '')) = 'false') THEN '✅' ELSE '❌' END, ''
  UNION ALL
  SELECT 'B8', 'Configuración con el dólar (ref_blue) y los pagos (pagos_config)',
         CASE WHEN (SELECT count(DISTINCT clave) FROM public.configuracion WHERE clave IN ('ref_blue', 'pagos_config')) = 2 THEN '✅' ELSE '❌' END,
         COALESCE((SELECT pg_catalog.string_agg(DISTINCT clave, ', ') FROM public.configuracion WHERE clave IN ('ref_blue', 'pagos_config')), 'ninguna')
  UNION ALL
  SELECT 'B9', 'Roles de Supabase (anon, authenticated, service_role)',
         CASE WHEN (SELECT count(*) FROM pg_catalog.pg_roles WHERE rolname IN (SELECT r FROM roles)) = 3 THEN '✅' ELSE '❌' END, ''
  UNION ALL
  SELECT 'B10', 'Correos repetidos en los usuarios del CRM (el 50 necesita 0)',
         CASE WHEN count(*) = 0 THEN '✅' ELSE '❌' END, count(*)::text
    FROM (SELECT 1 FROM public.usuarios_autorizados GROUP BY pg_catalog.lower(pg_catalog.btrim(email)) HAVING count(*) > 1) x
  UNION ALL
  -- La MISMA condición que acepta el 51 (con IS NOT TRUE: una fila con cantidad o estado vacíos también cuenta como inválida).
  SELECT 'B11', 'Productos "a pedido" que la regla del 51 no admitiría (tiene que ser 0)',
         CASE WHEN count(*) = 0 THEN '✅' ELSE '❌' END, count(*)::text
    FROM public.stock s
   WHERE s.a_pedido AND (COALESCE(pg_catalog.array_length(s.imeis, 1), 0) = 0
          AND (pg_catalog.lower(pg_catalog.btrim(COALESCE(s.categoria, ''))) NOT IN ('iphone', 'android', 'mac', 'ipad')
               OR (pg_catalog.lower(pg_catalog.btrim(COALESCE(s.categoria, ''))) = 'iphone'
                   AND s.cantidad IS NOT DISTINCT FROM 0
                   AND pg_catalog.btrim(COALESCE(s.estado_producto, '')) = 'Nuevo / Sellado'))) IS NOT TRUE
  UNION ALL
  SELECT 'B12', 'iPhone "a pedido" que ya figuran en una venta (tiene que ser 0)',
         CASE WHEN count(*) = 0 THEN '✅' ELSE '❌' END, count(*)::text
    FROM public.stock s
   WHERE s.a_pedido AND pg_catalog.lower(pg_catalog.btrim(COALESCE(s.categoria, ''))) = 'iphone'
     AND EXISTS (SELECT 1 FROM public.venta_items vi WHERE vi.stock_id = s.id)
  -- ── C · Las reglas de hoy (comparadas con el repositorio; las definiciones no se muestran) ─────────────────
  UNION ALL
  SELECT 'C1', 'Políticas de usuarios del CRM: exactamente las 5 del repositorio (permisivas, para todos los roles)',
         CASE WHEN count(*) = 5 AND count(*) FILTER (WHERE resultado = 'igual') = 5 THEN '✅' ELSE '⚠️' END,
         COALESCE(pg_catalog.string_agg(politica || ' ' || cmd
                    || CASE WHEN para_todos IS NULL THEN '' WHEN para_todos THEN ' (todos los roles' ELSE ' (otros roles' END
                    || CASE WHEN permisiva IS NULL THEN '' WHEN permisiva THEN ', permisiva)' ELSE ', restrictiva)' END
                    || ': ' || resultado, ' | ' ORDER BY politica) FILTER (WHERE resultado <> 'de más'), '')
         || CASE WHEN count(*) FILTER (WHERE resultado = 'de más') > 0
                 THEN ' | ' || count(*) FILTER (WHERE resultado = 'de más') || ' política(s) de más (no se muestran: verlas en el editor)' ELSE '' END
    FROM politicas_cmp
  UNION ALL
  SELECT 'C2', 'Seguridad por filas (RLS) activa en usuarios del CRM',
         CASE WHEN (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = pg_catalog.to_regclass('public.usuarios_autorizados')) THEN '✅' ELSE '⚠️' END,
         CASE WHEN (SELECT relforcerowsecurity FROM pg_catalog.pg_class WHERE oid = pg_catalog.to_regclass('public.usuarios_autorizados')) THEN 'forzada' ELSE 'no forzada' END
  UNION ALL
  SELECT 'C3', 'Permisos efectivos de hoy sobre usuarios del CRM, por rol', 'ℹ️',
         (SELECT pg_catalog.string_agg(r || ': ' || COALESCE((SELECT pg_catalog.string_agg(p, ',' ORDER BY p) FROM privs
                   WHERE pg_catalog.has_table_privilege(r, 'public.usuarios_autorizados', p)), 'ninguno'), ' | ' ORDER BY r)
            FROM roles WHERE EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r))
  UNION ALL
  -- El 50 saca permisos a anon, authenticated y service_role. Si los tuvieran por PUBLIC (en la tabla o en alguna columna)
  -- o por pertenecer a otro rol, los seguirían teniendo después del 50. TRUNCATE no pasa por la seguridad por filas.
  SELECT 'C4', 'Permisos de escritura sobre usuarios del CRM que el 50 no puede sacar (PUBLIC, columnas u otros roles heredados)',
         CASE WHEN x.publico = 0 AND x.padres = 0 THEN '✅' ELSE '⚠️' END,
         'PUBLIC: ' || CASE WHEN x.publico = 0 THEN 'sin permisos de escritura' ELSE x.publico || ' permiso(s) de escritura' END
         || ' · roles de los que heredan anon/authenticated/service_role: ' || x.heredan || ', con permisos de escritura: ' || x.padres
    FROM (SELECT
            (SELECT count(*) FROM pg_catalog.pg_class c, pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) a
              WHERE c.oid = pg_catalog.to_regclass('public.usuarios_autorizados') AND a.grantee = 0
                AND a.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES'))
            + (SELECT count(*) FROM pg_catalog.pg_attribute t, pg_catalog.aclexplode(t.attacl) a
                WHERE t.attrelid = pg_catalog.to_regclass('public.usuarios_autorizados') AND t.attacl IS NOT NULL AND a.grantee = 0
                  AND a.privilege_type IN ('INSERT', 'UPDATE', 'REFERENCES')) AS publico,
            (SELECT count(DISTINCT m.roleid) FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles hijo ON hijo.oid = m.member
              WHERE hijo.rolname IN (SELECT r FROM roles)) AS heredan,
            (SELECT count(DISTINCT m.roleid) FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles hijo ON hijo.oid = m.member
              WHERE hijo.rolname IN (SELECT r FROM roles)
                AND (pg_catalog.has_table_privilege(m.roleid, 'public.usuarios_autorizados', 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES')
                     OR pg_catalog.has_any_column_privilege(m.roleid, 'public.usuarios_autorizados', 'INSERT, UPDATE, REFERENCES'))) AS padres) x
  UNION ALL
  -- La regla con el texto EXACTO que devuelve PostgreSQL (la de db/pendientes/stock_a_pedido.sql).
  SELECT 'C5', 'Regla "a pedido" del stock igual a la del repositorio (la reemplaza el 51)',
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = pg_catalog.to_regclass('public.stock') AND conname = 'stock_a_pedido_sin_imei'
                             AND contype = 'c' AND convalidated
                             AND pg_catalog.pg_get_constraintdef(oid)
                                 = 'CHECK (((NOT a_pedido) OR ((COALESCE(array_length(imeis, 1), 0) = 0) AND (lower(COALESCE(categoria, ''''::text)) <> ALL (ARRAY[''iphone''::text, ''android''::text, ''mac''::text, ''ipad''::text])))))')
              THEN '✅' ELSE '⚠️' END,
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = pg_catalog.to_regclass('public.stock') AND conname = 'stock_a_pedido_sin_imei')
              THEN 'existe; igual / distinta (no se muestra)' ELSE 'no existe' END
  UNION ALL
  -- Disparadores de hoy. Los del repositorio se comparan (función, forma, columnas, condición, prendido). Los que no están
  -- en el repositorio salen ⚠️ y se cuentan sin nombre. En venta_items y usuarios_autorizados se cuentan aparte los
  -- prendidos de UPDATE sobre todas las columnas: reaccionarían a la actualización del 47 (ventas viejas) y del 50 (admins).
  SELECT 'C6 ' || tv.t, 'Disparadores de hoy en ' || tv.t,
         CASE WHEN EXISTS (SELECT 1 FROM disparadores_cmp d WHERE d.tabla = tv.t AND NOT d.como_el_repo) THEN '⚠️' ELSE '✅' END,
         COALESCE((SELECT pg_catalog.string_agg(d.disparador || ': ' || CASE WHEN d.como_el_repo THEN 'como el repositorio' ELSE 'distinto del repositorio' END, ' | ' ORDER BY d.disparador)
                     FROM disparadores_cmp d WHERE d.tabla = tv.t AND d.del_repo), 'ninguno del repositorio')
         || ' · no previstos: ' || (SELECT count(*) FROM disparadores_cmp d WHERE d.tabla = tv.t AND NOT d.del_repo)
         || CASE WHEN tv.t IN ('venta_items', 'usuarios_autorizados')
                 THEN ' (de UPDATE sobre todas las columnas, prendidos: '
                      || (SELECT count(*) FROM disparadores_cmp d WHERE d.tabla = tv.t AND NOT d.del_repo AND d.prendido AND d.en_update AND d.todas_las_columnas) || ')'
                 ELSE '' END
    FROM tablas_viejas tv
  UNION ALL
  SELECT 'C7', 'Reglas de reescritura (RULE) en las tablas que tocan los scripts (tiene que decir: 0)',
         CASE WHEN count(*) = 0 THEN '✅' ELSE '⚠️' END, count(*)::text
    FROM pg_catalog.pg_rewrite w JOIN pg_catalog.pg_class c ON c.oid = w.ev_class
   WHERE c.oid IN (SELECT pg_catalog.to_regclass('public.' || t) FROM tablas_viejas) AND w.ev_type <> '1'
  UNION ALL
  -- Una tabla publicada para replicar cambios necesita una identidad de réplica válida; si no, un UPDATE se rechaza.
  -- (Con identidad por índice, ese índice tiene que existir y ser válido; si no, es como no tener identidad.)
  SELECT 'C8', 'Publicaciones (Realtime/réplica) de las tablas que se actualizan, con identidad de réplica válida',
         CASE WHEN count(*) FILTER (WHERE NOT x.identidad_ok) = 0 THEN '✅' ELSE '❌' END,
         CASE WHEN count(*) = 0 THEN 'ninguna tabla publicada'
              ELSE 'publicadas: ' || pg_catalog.string_agg(DISTINCT x.tabla, ', ')
                   || COALESCE(' · sin identidad válida: ' || pg_catalog.string_agg(DISTINCT x.tabla, ', ') FILTER (WHERE NOT x.identidad_ok), '') END
    FROM (SELECT pt.tablename::text AS tabla,
                 CASE c.relreplident
                      WHEN 'f' THEN true
                      WHEN 'd' THEN EXISTS (SELECT 1 FROM pg_catalog.pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'p')
                      WHEN 'i' THEN EXISTS (SELECT 1 FROM pg_catalog.pg_index ix WHERE ix.indrelid = c.oid AND ix.indisreplident AND ix.indisvalid)
                      ELSE false END AS identidad_ok
            FROM pg_catalog.pg_publication_tables pt JOIN pg_catalog.pg_publication pb ON pb.pubname = pt.pubname
            JOIN pg_catalog.pg_class c ON c.oid = pg_catalog.to_regclass(pt.schemaname || '.' || pt.tablename)
           WHERE pt.schemaname = 'public' AND pt.tablename IN (SELECT t FROM tablas_viejas) AND (pb.pubupdate OR pb.pubdelete)) x
  -- ── D · Cantidades (antes y después tienen que dar igual) ────────────────────────────────────────────────────
  UNION ALL
  SELECT 'D1', 'Filas de hoy', 'ℹ️',
         'stock ' || (SELECT count(*) FROM public.stock) || ' · ventas ' || (SELECT count(*) FROM public.ventas)
         || ' · venta_items ' || (SELECT count(*) FROM public.venta_items) || ' · usuarios ' || (SELECT count(*) FROM public.usuarios_autorizados)
         || ' · configuracion ' || (SELECT count(*) FROM public.configuracion)
  UNION ALL
  SELECT 'D2', 'Tamaño de venta_items (el 47 la actualiza entera dentro de su transacción)', 'ℹ️',
         pg_catalog.pg_size_pretty(pg_catalog.pg_total_relation_size('public.venta_items'))
)
SELECT orden, punto, estado, detalle FROM r
 ORDER BY pg_catalog.substr(orden, 1, 1), NULLIF(pg_catalog.regexp_replace(orden, '\D', '', 'g'), '')::int, orden;

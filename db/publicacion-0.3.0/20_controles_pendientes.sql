-- ============================================================================
--  20 · Controles al terminar la base y antes de seguir (SOLO LECTURA)
--
--  Dónde: SQL Editor, proyecto iphonemood. PRIMERO el 21: el 20 solo se corre cuando el 21 dice ✅ en 44, 45, 46, 47, 49,
--  50 y 51 (si falta alguno, esta consulta da un ERROR de "no existe": no es grave, pero no sirve).
--  Cuándo: al final de la etapa 3 (después de que un admin actualizó el dólar una vez desde el CRM web), antes de la
--  etapa 4, después de la etapa 5 (con el momento cambiado, ver abajo) y después de volver a publicar.
--  ANTES DE CORRERLO, completar las dos opciones de la primera línea de abajo (te digo cuáles en cada momento):
--    instalacion: 'primera'           → la primera publicación: las personas tienen que ser exactamente las de la carga
--                                       inicial (el 10);
--                 'nueva publicación' → al volver a publicar después de una vuelta atrás: el equipo pudo cambiar desde la
--                                       carga inicial; 20.2 da ⚠️ y se confirma que es el esperado.
--    con_48:      false → el 48 todavía NO tiene que estar (hasta publicar el CRM web nuevo); true → tiene que estar.
--  Todo tiene que dar ✅ (o el ⚠️ de 20.2 en una nueva publicación, confirmado). Un ❌ frena.
--  No muestra correos, IDs, nombres ni datos de clientes: la tabla se puede pegar en el chat.
-- ============================================================================
WITH momento(instalacion, con_48) AS (VALUES ('primera', false)),
-- [estado-instalacion:inicio] Bloque común de 20, 21 y 99 (la prueba exige que sea idéntico en los tres). Solo lee el
-- catálogo de la base: funciona aunque no esté instalado nada de 0.3.0. Para cada script (44 a 51) arma la lista de sus
-- piezas (tablas, columnas, funciones, disparadores, restricciones, políticas y permisos) y dice si cada una está y si está
-- como la deja el script. Muestra solo nombres del repositorio, nunca definiciones.
ei_disp AS (
  SELECT c.relname::text AS tabla, g.tgname::text AS disparador, pn.nspname || '.' || p.proname AS funcion, g.tgtype::int AS tipo,
         g.tgenabled::text AS habilitado, g.tgnargs::int AS argumentos, g.tgqual IS NOT NULL AS con_condicion,
         COALESCE((SELECT pg_catalog.array_agg(a.attname::text ORDER BY a.attname::text) FROM pg_catalog.unnest(g.tgattr::int2[]) k(n)
                    JOIN pg_catalog.pg_attribute a ON a.attrelid = g.tgrelid AND a.attnum = k.n), '{}'::text[]) AS columnas
    FROM pg_catalog.pg_trigger g
    JOIN pg_catalog.pg_class c ON c.oid = g.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_proc p ON p.oid = g.tgfoid JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
   WHERE n.nspname = 'public' AND NOT g.tgisinternal),
-- tipo: la suma de PostgreSQL (1 por fila, 2 antes, 4 alta, 8 baja, 16 cambio, 32 vaciado).
ei_disp_esperados(script, tabla, disparador, funcion, tipo, columnas, con_condicion) AS (VALUES
  ('44', 'comercial_usuarios', 'comercial_usuarios_historial_tg', 'comercial_usuarios__historial', 21, '{}'::text[], false),
  ('44', 'comercial_usuarios', 'comercial_usuarios_no_borrar_tg', 'comercial_usuarios__historial', 11, '{}', false),
  ('44', 'mm_operaciones', 'mm_operaciones_no_borrar_tg', 'mm_operaciones__no_borrar', 11, '{}', false),
  ('44', 'mm_operaciones', 'mm_operaciones_no_vaciar_tg', 'mm_operaciones__no_borrar', 34, '{}', false),
  ('45', 'autorizaciones', 'autorizaciones_no_borrar_tg', 'mm_canje__no_borrar', 11, '{}', false),
  ('45', 'canje_versiones', 'canje_versiones_fija_tg', 'mm_canje__version_fija', 19, '{}', false),
  ('45', 'canje_versiones', 'canje_versiones_no_borrar_tg', 'mm_canje__no_borrar', 11, '{}', false),
  ('45', 'canjes', 'canjes_no_borrar_tg', 'mm_canje__no_borrar', 11, '{}', false),
  ('46', 'configuracion', 'configuracion_ref_blue_alta_tg', 'configuracion__ref_blue', 7, '{}', true),
  ('46', 'configuracion', 'configuracion_ref_blue_cambio_tg', 'configuracion__ref_blue', 19, '{}', true),
  ('46', 'configuracion', 'configuracion_ref_blue_baja_tg', 'configuracion__ref_blue', 11, '{}', true),
  ('46', 'configuracion', 'configuracion_ref_blue_historial_tg', 'configuracion__ref_blue_historial', 21, '{}', true),
  ('46', 'configuracion', 'configuracion_pagos_config_alta_tg', 'configuracion__pagos_config', 7, '{}', true),
  ('46', 'configuracion', 'configuracion_pagos_config_cambio_tg', 'configuracion__pagos_config', 19, '{}', true),
  ('46', 'configuracion', 'configuracion_pagos_config_baja_tg', 'configuracion__pagos_config', 11, '{}', true),
  ('47', 'venta_items', 'venta_items_foto_tg', 'venta_items__foto', 23, '{}', false),
  ('48', 'stock', 'stock_estado_usado_estricto', 'stock__estado_usado_estricto', 23, '{}', false),
  ('49', 'stock', 'stock_precio_historial_tg', 'stock__precio_historial', 21, '{}', false),
  ('49', 'stock_precios_historial', 'stock_precios_historial_fijo_tg', 'stock_precios_historial__fijo', 27, '{}', false),
  ('49', 'mm_presupuestos', 'mm_presupuestos_fijo_tg', 'mm_presupuestos__fijo', 27, '{}', false),
  ('49', 'mm_envio_intentos', 'mm_envio_intentos_fijo_tg', 'mm_presupuestos__fijo', 11, '{}', false),
  ('49', 'mm_despachos', 'mm_despachos_fijo_tg', 'mm_presupuestos__fijo', 11, '{}', false),
  ('50', 'usuarios_autorizados', 'usuarios_autorizados__resguardo', 'usuarios_autorizados__resguardo', 31, '{}', false),
  ('50', 'usuarios_autorizados', 'usuarios_autorizados__historial', 'usuarios_autorizados__historial', 29, '{}', false),
  ('51', 'venta_items', 'venta_items__sin_iphone_a_pedido', 'venta_items__sin_iphone_a_pedido', 23, '{stock_id}', false),
  ('51', 'stock', 'stock__vendido_no_pasa_a_pedido', 'stock__vendido_no_pasa_a_pedido', 19, '{a_pedido,categoria}', false)),
-- Tablas e índices nuevos (todas las tablas nuevas tienen la seguridad por filas activa).
ei_tablas(script, nombre) AS (VALUES
  ('44', 'mm_config'), ('44', 'comercial_usuarios'), ('44', 'comercial_usuarios_historial'), ('44', 'mm_conversaciones'), ('44', 'mm_operaciones'),
  ('45', 'estado_usado_estetico'), ('45', 'estado_usado_funcional'), ('45', 'canje_configuracion'), ('45', 'canje_configuracion_historial'),
  ('45', 'canjes'), ('45', 'canje_versiones'), ('45', 'autorizaciones'),
  ('46', 'rubros_marca'), ('46', 'cotizacion_historial'), ('46', 'mm_costos_conceptos'), ('46', 'mm_costos_conceptos_historial'),
  ('47', 'venta_items_foto_modelo_idx'),
  ('49', 'stock_precios_historial'), ('49', 'mm_presupuesto_config'), ('49', 'mm_presupuestos'), ('49', 'mm_envio_intentos'), ('49', 'mm_despachos'),
  ('50', 'usuarios_autorizados_historial')),
ei_columnas(script, tabla, columna) AS (VALUES
  ('45', 'stock', 'estado_funcional'), ('50', 'usuarios_autorizados', 'es_admin'),
  ('47', 'venta_items', 'vendido_categoria'), ('47', 'venta_items', 'vendido_modelo'), ('47', 'venta_items', 'vendido_capacidad'),
  ('47', 'venta_items', 'vendido_estetico'), ('47', 'venta_items', 'vendido_funcional'), ('47', 'venta_items', 'vendido_bateria'),
  ('47', 'venta_items', 'vendido_foto_en'), ('47', 'venta_items', 'vendido_foto_origen'), ('47', 'venta_items', 'vendido_referencia_motivo'),
  ('47', 'venta_items', 'vendido_precio_usd'), ('47', 'venta_items', 'vendido_stock_id'), ('47', 'venta_items', 'vendido_venta_fecha'),
  ('47', 'venta_items', 'vendido_venta_creada'), ('47', 'venta_items', 'vendido_es_regalo')),
ei_funciones(script, nombre) AS (VALUES
  ('44', 'mm_generar_secreto'), ('44', 'mm_identidad'), ('44', 'mm__entrada'), ('45', 'mm_canje_registrar'), ('46', 'mm__cotizacion'),
  ('46', 'mm_catalogo'), ('47', 'venta_items__foto'), ('47', 'mm_autorizacion_resolver'), ('48', 'stock__estado_usado_estricto'),
  ('49', 'mm_presupuesto_crear'), ('49', 'stock__precio_historial'), ('50', 'is_crm_admin'), ('50', 'usuarios_autorizados__resguardo'),
  ('50', 'usuarios_autorizados__historial'), ('51', 'venta_items__sin_iphone_a_pedido'), ('51', 'stock__vendido_no_pasa_a_pedido')),
ei_restricciones(script, tabla, nombre) AS (VALUES
  ('45', 'stock', 'stock_estado_funcional_fk'), ('47', 'venta_items', 'venta_items_referencia_motivo_ck'),
  ('47', 'venta_items', 'venta_items_foto_origen_ck')),
-- Las políticas de usuarios del CRM tal como las deja el 50 (texto que devuelve PostgreSQL; "public." delante de las dos
-- funciones es la única variante admitida: depende de la ruta de búsqueda).
ei_pol AS (
  SELECT p.polname::text AS politica,
         CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' ELSE 'ALL' END AS cmd,
         p.polpermissive AS permisiva, p.polroles = '{0}'::oid[] AS para_todos,
         pg_catalog.regexp_replace(COALESCE(pg_catalog.pg_get_expr(p.polqual, p.polrelid), ''), 'public\.(is_crm_admin|is_authorized_user)\(', '\1(', 'g') AS usa,
         pg_catalog.regexp_replace(COALESCE(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid), ''), 'public\.(is_crm_admin|is_authorized_user)\(', '\1(', 'g') AS revisa
    FROM pg_catalog.pg_policy p WHERE p.polrelid = pg_catalog.to_regclass('public.usuarios_autorizados')),
ei_pol_50(politica, cmd, usa, revisa) AS (VALUES
  ('usuarios_autorizados_delete', 'DELETE', 'is_crm_admin()', ''),
  ('usuarios_autorizados_insert', 'INSERT', '', 'is_crm_admin()'),
  ('usuarios_autorizados_select_all', 'SELECT', 'is_authorized_user()', ''),
  ('usuarios_autorizados_select_own', 'SELECT', '((auth.role() = ''authenticated''::text) AND (email = (auth.jwt() ->> ''email''::text)))', ''),
  ('usuarios_autorizados_update', 'UPDATE', 'is_crm_admin()', 'is_crm_admin()')),
-- La regla "a pedido" tal como la deja el 51 (texto que devuelve PostgreSQL).
ei_regla_51(def) AS (VALUES (
  'CHECK (((NOT a_pedido) OR ((COALESCE(array_length(imeis, 1), 0) = 0) AND ((lower(btrim(COALESCE(categoria, ''''::text))) <> ALL (ARRAY[''iphone''::text, ''android''::text, ''mac''::text, ''ipad''::text])) OR ((lower(btrim(COALESCE(categoria, ''''::text))) = ''iphone''::text) AND (NOT (cantidad IS DISTINCT FROM 0)) AND (btrim(COALESCE(estado_producto, ''''::text)) = ''Nuevo / Sellado''::text))))))')),
-- Cada pieza: presente (cuenta para decir "el script se corrió"), correcta (está como la deja el script) y si es uno de
-- los disparadores que saca el 99 (en configuracion, venta_items y stock).
ei_componentes(script, componente, presente, correcto, lo_saca_el_99) AS (
  SELECT e.script, 'disparador ' || e.tabla || '.' || e.disparador, d.disparador IS NOT NULL,
         COALESCE(d.funcion = 'public.' || e.funcion AND d.tipo = e.tipo AND d.columnas = e.columnas AND d.con_condicion = e.con_condicion
                  AND d.habilitado = 'O' AND d.argumentos = 0, false),
         e.script IN ('46', '47', '48', '49') AND e.tabla IN ('configuracion', 'venta_items', 'stock')
    FROM ei_disp_esperados e LEFT JOIN ei_disp d ON d.tabla = e.tabla AND d.disparador = e.disparador
  UNION ALL
  SELECT t.script, CASE WHEN c.relkind = 'i' OR t.nombre LIKE '%\_idx' THEN 'índice ' ELSE 'tabla ' END || t.nombre, c.oid IS NOT NULL,
         COALESCE((c.relkind = 'i' AND x.indisvalid) OR (c.relkind = 'r' AND c.relrowsecurity), false), false
    FROM ei_tablas t
    LEFT JOIN pg_catalog.pg_class c ON c.oid = pg_catalog.to_regclass('public.' || t.nombre)
    LEFT JOIN pg_catalog.pg_index x ON x.indexrelid = c.oid
  UNION ALL
  SELECT k.script, 'columna ' || k.tabla || '.' || k.columna, a.attnum IS NOT NULL,
         COALESCE(k.columna <> 'es_admin' OR (a.atttypid = 'boolean'::regtype AND a.attnotnull
                  AND pg_catalog.pg_get_expr(df.adbin, df.adrelid) = 'false'), false) AND a.attnum IS NOT NULL, false
    FROM ei_columnas k
    LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = pg_catalog.to_regclass('public.' || k.tabla) AND a.attname = k.columna AND NOT a.attisdropped AND a.attnum > 0
    LEFT JOIN pg_catalog.pg_attrdef df ON df.adrelid = a.attrelid AND df.adnum = a.attnum
  UNION ALL
  SELECT f.script, 'función ' || f.nombre, p.oid IS NOT NULL,
         COALESCE(f.nombre <> 'is_crm_admin' OR (p.prosecdef AND p.provolatile = 's' AND p.prorettype = 'boolean'::regtype AND p.pronargs = 0), false)
           AND p.oid IS NOT NULL, false
    FROM ei_funciones f
    LEFT JOIN LATERAL (SELECT p.* FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                        WHERE n.nspname = 'public' AND p.proname = f.nombre ORDER BY p.pronargs LIMIT 1) p ON true
  UNION ALL
  SELECT r.script, 'restricción ' || r.tabla || '.' || r.nombre, k.oid IS NOT NULL, COALESCE(k.convalidated, false), false
    FROM ei_restricciones r
    LEFT JOIN pg_catalog.pg_constraint k ON k.conrelid = pg_catalog.to_regclass('public.' || r.tabla) AND k.conname = r.nombre
  UNION ALL
  -- 51: la regla "a pedido" ya existía antes; cuenta como del 51 solo si es la nueva (habla de "Nuevo / Sellado").
  SELECT '51', 'restricción stock.stock_a_pedido_sin_imei (la del 51)',
         COALESCE(pg_catalog.strpos(pg_catalog.pg_get_constraintdef(k.oid), 'Nuevo / Sellado') > 0, false),
         COALESCE(k.contype = 'c' AND k.convalidated AND pg_catalog.pg_get_constraintdef(k.oid) = (SELECT def FROM ei_regla_51), false), false
    FROM (SELECT 1) uno
    LEFT JOIN pg_catalog.pg_constraint k ON k.conrelid = pg_catalog.to_regclass('public.stock') AND k.conname = 'stock_a_pedido_sin_imei'
  UNION ALL
  SELECT '50', 'políticas de usuarios del CRM (las 5 del 50, con la seguridad por filas activa)',
         EXISTS (SELECT 1 FROM ei_pol WHERE usa LIKE '%is_crm_admin()%' OR revisa LIKE '%is_crm_admin()%'),
         (SELECT count(*) FROM ei_pol) = 5
         AND (SELECT count(*) FROM ei_pol p JOIN ei_pol_50 e USING (politica, cmd, usa, revisa) WHERE p.permisiva AND p.para_todos) = 5
         AND COALESCE((SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = pg_catalog.to_regclass('public.usuarios_autorizados')), false),
         false
  UNION ALL
  -- Permisos que el 50 saca (no cuentan para decir "se corrió": antes del 50 ya existían).
  SELECT '50', 'permisos sobre usuarios del CRM (sin vaciado ni disparadores para la web; service_role solo lee)', false,
         COALESCE(NOT pg_catalog.has_table_privilege('anon', pg_catalog.to_regclass('public.usuarios_autorizados'), 'TRUNCATE, TRIGGER, REFERENCES')
                  AND NOT pg_catalog.has_table_privilege('authenticated', pg_catalog.to_regclass('public.usuarios_autorizados'), 'TRUNCATE, TRIGGER, REFERENCES')
                  AND (NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role')
                       OR NOT pg_catalog.has_table_privilege(CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN 'service_role' ELSE 'postgres' END,
                                                             pg_catalog.to_regclass('public.usuarios_autorizados'), 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES')), false),
         false),
ei_estado AS (
  SELECT script,
         CASE WHEN NOT bool_or(presente) THEN 'no instalado'
              WHEN bool_and(correcto) THEN 'completo'
              WHEN script IN ('46', '47', '48', '49') AND COALESCE(bool_and(correcto) FILTER (WHERE NOT lo_saca_el_99), true)
                   AND NOT bool_or(presente) FILTER (WHERE lo_saca_el_99) THEN 'sin sus disparadores (como después del 99)'
              ELSE 'inconsistente' END AS estado,
         COALESCE(pg_catalog.string_agg(componente, ', ' ORDER BY componente) FILTER (WHERE NOT correcto), '') AS revisar
    FROM ei_componentes GROUP BY script) /* [estado-instalacion:fin] */,
-- Las personas de Mood Manager con su cuenta del CRM web (sin mostrarlas).
cu AS (
  SELECT u.rol, u.activo, u.marcas, u.auth_user_id, u.auth_email,
         EXISTS (SELECT 1 FROM auth.users a WHERE a.id = u.auth_user_id AND pg_catalog.lower(a.email) = u.auth_email) AS cuenta_valida
    FROM public.comercial_usuarios u),
adm_crm AS (SELECT email, activo FROM public.usuarios_autorizados WHERE es_admin)
SELECT * FROM (
  SELECT '20.1' AS id, 'Secreto cargado, con la forma de una huella (44.5; se genera con el 11) y sin una rotación a medias' AS control,
         CASE WHEN EXISTS (SELECT 1 FROM public.mm_config WHERE clave = 'rpc_secret_sha256' AND valor ~ '^[0-9a-f]{64}$')
               AND NOT EXISTS (SELECT 1 FROM public.mm_config WHERE clave = 'rpc_secret_sha256_siguiente') THEN '✅' ELSE '❌' END AS resultado
  UNION ALL
  SELECT '20.2', 'Personas de Mood Manager (44.6; se cargan con el 10): exactamente las 3 de la carga inicial (2 admins vinculados a su cuenta del CRM web, 1 vendedor sin cuenta web, todos activos, las dos marcas)',
         CASE WHEN (SELECT count(*) FROM cu) = 3
               AND (SELECT count(*) FROM cu WHERE rol = 'admin' AND activo AND cuenta_valida AND marcas = ARRAY['im', 'parfum']) = 2
               AND (SELECT count(*) FROM cu WHERE rol = 'vendedor' AND activo AND auth_user_id IS NULL AND marcas = ARRAY['im', 'parfum']) = 1
              THEN '✅'
              -- Al volver a publicar, el equipo pudo cambiar desde la carga inicial: se acepta si cada admin activo está
              -- vinculado a una cuenta válida, hay al menos uno y toda vinculación es válida. Angel confirma que es el esperado.
              WHEN (SELECT instalacion FROM momento) = 'nueva publicación'
               AND (SELECT count(*) FROM cu WHERE rol = 'admin' AND activo AND cuenta_valida) >= 1
               AND NOT EXISTS (SELECT 1 FROM cu WHERE rol = 'admin' AND activo AND NOT cuenta_valida)
               AND NOT EXISTS (SELECT 1 FROM cu WHERE auth_user_id IS NOT NULL AND NOT cuenta_valida)
              THEN '⚠️ distinto de la carga inicial: ' || (SELECT count(*) FROM cu WHERE activo) || ' activas, '
                   || (SELECT count(*) FROM cu WHERE activo AND rol = 'admin') || ' admins (confirmar que es el equipo esperado)'
              ELSE '❌' END
  UNION ALL
  SELECT '20.3', 'El dólar tiene fecha (46.6; un admin lo actualizó una vez desde el CRM web después del 46)',
         CASE WHEN public.mm__cotizacion() IS NOT NULL THEN '✅' ELSE '❌' END
  UNION ALL
  SELECT '20.4', 'Administradores del CRM web (50) = exactamente los admins comerciales activos, activos y con el mismo correo que su cuenta',
         CASE WHEN (SELECT count(*) FROM adm_crm) >= 1
               AND NOT EXISTS (SELECT 1 FROM adm_crm WHERE NOT activo)
               AND (SELECT pg_catalog.array_agg(email ORDER BY email) FROM adm_crm)
                   = (SELECT pg_catalog.array_agg(c.auth_email ORDER BY c.auth_email) FROM cu c WHERE c.rol = 'admin' AND c.activo AND c.cuenta_valida)
               AND NOT EXISTS (SELECT 1 FROM adm_crm m WHERE NOT EXISTS (SELECT 1 FROM auth.users a WHERE a.email = m.email))
              THEN '✅' ELSE '❌' END
  UNION ALL
  SELECT '20.5', 'Instalación (como el 21): 44, 45, 46, 47, 49, 50 y 51 completos',
         CASE WHEN (SELECT count(*) FROM ei_estado WHERE script IN ('44', '45', '46', '47', '49', '50', '51') AND estado = 'completo') = 7 THEN '✅'
              ELSE '❌ ' || (SELECT pg_catalog.string_agg(script || ' ' || estado, ' · ' ORDER BY script) FROM ei_estado
                              WHERE script IN ('44', '45', '46', '47', '49', '50', '51') AND estado <> 'completo') END
  UNION ALL
  SELECT '20.6', 'El 48 (estado obligatorio del usado) según la primera línea: ' || CASE WHEN (SELECT con_48 FROM momento) THEN 'tiene que estar' ELSE 'todavía no tiene que estar' END,
         CASE WHEN (SELECT instalacion FROM momento) NOT IN ('primera', 'nueva publicación') THEN '❌ la primera línea no dice primera ni nueva publicación'
              WHEN (SELECT con_48 FROM momento) AND (SELECT estado FROM ei_estado WHERE script = '48') = 'completo' THEN '✅ instalado'
              WHEN NOT (SELECT con_48 FROM momento) AND (SELECT estado FROM ei_estado WHERE script = '48') = 'no instalado' THEN '✅ todavía no está'
              ELSE '❌ el 48 está: ' || (SELECT estado FROM ei_estado WHERE script = '48') END
  UNION ALL
  SELECT '20.7', 'Filas: stock ' || (SELECT count(*) FROM public.stock) || ' · ventas ' || (SELECT count(*) FROM public.ventas)
         || ' · venta_items ' || (SELECT count(*) FROM public.venta_items) || ' · usuarios ' || (SELECT count(*) FROM public.usuarios_autorizados)
         || ' · configuracion ' || (SELECT count(*) FROM public.configuracion)
         || ' (comparar con D1 de la revisión previa: iguales, salvo lo cargado en el día o con el dólar)', 'ℹ️'
) v ORDER BY id;

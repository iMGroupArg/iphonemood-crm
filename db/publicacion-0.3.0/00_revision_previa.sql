-- ============================================================================
--  00 · Revisión previa a publicar Mood Manager 0.3.0 en la base real (SOLO LECTURA)
--
--  Dónde: SQL Editor de Supabase, proyecto iphonemood, ANTES del script 44. Se puede correr las veces que haga falta.
--  Qué es: UN solo SELECT sobre el catálogo de la base. No escribe, no borra, no cambia permisos, no llama a nada
--  y no muestra datos de clientes: solo nombres de objetos, las definiciones de las reglas que la publicación cambia
--  y cantidades de filas.
--
--  Qué responde (una tabla: orden, punto, estado, detalle):
--    A · ¿Ya hay algo de 0.3.0 en esta base?            → tiene que decir "ninguna" en todo. Si no, se frena.
--    B · ¿Están los requisitos de los scripts 44 a 51?  → todo ✅. Un ❌ dice qué falta.
--    C · Las reglas de hoy que tocan los scripts 46 a 51 (permisos, políticas, disparadores): con esto se
--        comprueba que la vuelta atrás (99_vuelta_atras.sql) deja la base EXACTAMENTE como está hoy.
--        ⚠️ = distinto de lo que dice el repositorio: no es un error, pero se frena hasta revisarlo.
--    D · Cantidades de filas, para comparar antes y después (los scripts no borran ni cambian datos existentes).
--
--  Copiar la tabla entera y pegarla en el chat: no tiene correos, nombres, montos ni datos de clientes.
-- ============================================================================
WITH
tablas_nuevas(t) AS (VALUES
  ('mm_config'), ('comercial_usuarios'), ('comercial_usuarios_historial'), ('mm_conversaciones'), ('mm_operaciones'),
  ('estado_usado_estetico'), ('estado_usado_funcional'), ('canje_configuracion'), ('canje_configuracion_historial'),
  ('canjes'), ('canje_versiones'), ('autorizaciones'), ('rubros_marca'), ('cotizacion_historial'), ('mm_costos_conceptos'),
  ('mm_costos_conceptos_historial'), ('stock_precios_historial'), ('mm_presupuesto_config'), ('mm_presupuestos'),
  ('mm_envio_intentos'), ('mm_despachos'), ('usuarios_autorizados_historial')),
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
-- Disparadores que ya existen hoy (no internos) en las tablas que tocan los scripts.
disparadores_hoy AS (
  SELECT c.relname AS tabla, g.tgname AS disparador,
         pg_catalog.pg_get_triggerdef(g.oid) AS definicion
    FROM pg_catalog.pg_trigger g
    JOIN pg_catalog.pg_class c ON c.oid = g.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND NOT g.tgisinternal
     AND c.relname IN ('stock', 'venta_items', 'ventas', 'configuracion', 'usuarios_autorizados')),
-- Las políticas de usuarios_autorizados, sin espacios ni "public." para comparar con las del repositorio (2026-07-01).
politicas AS (
  SELECT p.policyname, p.cmd,
         pg_catalog.regexp_replace(pg_catalog.lower(COALESCE(p.qual, '')), '\s|public\.|[()]', '', 'g') AS usa,
         pg_catalog.regexp_replace(pg_catalog.lower(COALESCE(p.with_check, '')), '\s|public\.|[()]', '', 'g') AS revisa,
         p.qual, p.with_check
    FROM pg_catalog.pg_policies p
   WHERE p.schemaname = 'public' AND p.tablename = 'usuarios_autorizados'),
roles(r) AS (VALUES ('anon'), ('authenticated'), ('service_role')),
privs(p) AS (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')),
r(orden, punto, estado, detalle) AS (
  -- ── A · Nada de 0.3.0 todavía ─────────────────────────────────────────────────────────────────────────────
  SELECT 'A1', 'Tablas de 0.3.0 que ya existen (tiene que decir: ninguna)',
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
         COALESCE(pg_catalog.string_agg(DISTINCT p.proname, ', '), 'ninguna')
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND (p.proname LIKE 'mm\_%' OR p.proname IN (SELECT f FROM funciones_nuevas))
  UNION ALL
  SELECT 'A4', 'Disparadores de 0.3.0 que ya existen (tiene que decir: ninguna)',
         CASE WHEN count(*) = 0 THEN '✅' ELSE '❌' END,
         COALESCE(pg_catalog.string_agg(d.tabla || '.' || d.disparador, ', ' ORDER BY d.tabla, d.disparador), 'ninguna')
    FROM disparadores_hoy d WHERE d.disparador IN (SELECT g FROM disparadores_nuevos)
  -- ── B · Requisitos de los scripts ────────────────────────────────────────────────────────────────────────
  UNION ALL
  SELECT 'B1', 'Versión de PostgreSQL y usuario de esta sesión', 'ℹ️',
         pg_catalog.current_setting('server_version') || ' · ' || current_user
  UNION ALL
  SELECT 'B2', 'Tablas que los scripts necesitan',
         CASE WHEN count(*) FILTER (WHERE pg_catalog.to_regclass(x) IS NULL) = 0 THEN '✅' ELSE '❌' END,
         COALESCE('faltan: ' || pg_catalog.string_agg(x, ', ') FILTER (WHERE pg_catalog.to_regclass(x) IS NULL), 'están todas')
    FROM (VALUES ('auth.users'), ('public.stock'), ('public.ventas'), ('public.venta_items'), ('public.configuracion'),
                 ('public.usuarios_autorizados'), ('public.catalogo_modelos_publico')) v(x)
  UNION ALL
  SELECT 'B3', 'Funciones que los scripts necesitan',
         CASE WHEN count(*) FILTER (WHERE pg_catalog.to_regprocedure(x) IS NULL) = 0 THEN '✅' ELSE '❌' END,
         COALESCE('faltan: ' || pg_catalog.string_agg(x, ', ') FILTER (WHERE pg_catalog.to_regprocedure(x) IS NULL), 'están todas')
    FROM (VALUES ('public.is_authorized_user()'), ('extensions.digest(text, text)'), ('extensions.gen_random_bytes(integer)')) v(x)
  UNION ALL
  SELECT 'B4', 'Columna stock.a_pedido (script stock_a_pedido)',
         CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'stock' AND column_name = 'a_pedido')
              THEN '✅' ELSE '❌' END, ''
  UNION ALL
  SELECT 'B5', 'Configuración con el dólar (ref_blue) y los pagos (pagos_config)',
         CASE WHEN (SELECT count(DISTINCT clave) FROM public.configuracion WHERE clave IN ('ref_blue', 'pagos_config')) = 2 THEN '✅' ELSE '❌' END,
         (SELECT pg_catalog.string_agg(clave, ', ' ORDER BY clave) FROM public.configuracion WHERE clave IN ('ref_blue', 'pagos_config'))
  UNION ALL
  SELECT 'B6', 'Roles de Supabase (anon, authenticated, service_role)',
         CASE WHEN (SELECT count(*) FROM pg_catalog.pg_roles WHERE rolname IN (SELECT r FROM roles)) = 3 THEN '✅' ELSE '❌' END, ''
  UNION ALL
  SELECT 'B7', 'Correos repetidos en los usuarios del CRM (el 50 necesita 0)',
         CASE WHEN count(*) = 0 THEN '✅' ELSE '❌' END, count(*)::text
    FROM (SELECT 1 FROM public.usuarios_autorizados GROUP BY pg_catalog.lower(pg_catalog.btrim(email)) HAVING count(*) > 1) x
  UNION ALL
  SELECT 'B8', 'Productos "a pedido" que la regla del 51 no admitiría (tiene que ser 0)',
         CASE WHEN count(*) = 0 THEN '✅' ELSE '❌' END, count(*)::text
    FROM public.stock s
   WHERE s.a_pedido AND NOT (COALESCE(pg_catalog.array_length(s.imeis, 1), 0) = 0
     AND (pg_catalog.lower(pg_catalog.btrim(COALESCE(s.categoria, ''))) NOT IN ('iphone', 'android', 'mac', 'ipad')
          OR (pg_catalog.lower(pg_catalog.btrim(COALESCE(s.categoria, ''))) = 'iphone' AND s.cantidad = 0 AND s.estado_producto = 'Nuevo / Sellado')))
  -- ── C · Las reglas de hoy que la publicación cambia ─────────────────────────────────────────────────────────
  UNION ALL
  SELECT 'C1', 'Políticas de alta, cambio y baja de usuarios del CRM (iguales a las del repositorio, 2026-07-01)',
         CASE WHEN EXISTS (SELECT 1 FROM politicas WHERE policyname = 'usuarios_autorizados_insert' AND cmd = 'INSERT' AND usa = '' AND revisa = 'is_authorized_user')
               AND EXISTS (SELECT 1 FROM politicas WHERE policyname = 'usuarios_autorizados_update' AND cmd = 'UPDATE' AND usa = 'is_authorized_user' AND revisa = '')
               AND EXISTS (SELECT 1 FROM politicas WHERE policyname = 'usuarios_autorizados_delete' AND cmd = 'DELETE' AND usa = 'is_authorized_user' AND revisa = '')
              THEN '✅' ELSE '⚠️' END,
         (SELECT pg_catalog.string_agg(policyname || ' ' || cmd || ' usa(' || COALESCE(qual, '') || ') revisa(' || COALESCE(with_check, '') || ')', ' | ' ORDER BY policyname)
            FROM politicas WHERE policyname IN ('usuarios_autorizados_insert', 'usuarios_autorizados_update', 'usuarios_autorizados_delete'))
  UNION ALL
  SELECT 'C2', 'Todas las políticas de usuarios del CRM (las de lectura no se tocan)', 'ℹ️',
         (SELECT pg_catalog.string_agg(policyname || ' ' || cmd, ', ' ORDER BY policyname) FROM politicas)
  UNION ALL
  SELECT 'C3', 'Seguridad por filas (RLS) activa en usuarios del CRM',
         CASE WHEN (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = pg_catalog.to_regclass('public.usuarios_autorizados')) THEN '✅' ELSE '⚠️' END, ''
  UNION ALL
  SELECT 'C4', 'Permisos de hoy sobre usuarios del CRM, por rol', 'ℹ️',
         (SELECT pg_catalog.string_agg(r || ': ' || COALESCE((SELECT pg_catalog.string_agg(p, ',' ORDER BY p) FROM privs
                   WHERE pg_catalog.has_table_privilege(r, 'public.usuarios_autorizados', p)), 'ninguno'), ' | ' ORDER BY r)
            FROM roles WHERE EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r))
  UNION ALL
  SELECT 'C5', 'Regla "a pedido" del stock (la reemplaza el 51)', 'ℹ️',
         COALESCE((SELECT pg_catalog.pg_get_constraintdef(oid) FROM pg_catalog.pg_constraint
                    WHERE conrelid = pg_catalog.to_regclass('public.stock') AND conname = 'stock_a_pedido_sin_imei'), 'no existe')
  UNION ALL
  SELECT 'C6 ' || t, 'Disparadores de hoy en ' || t || ' (el 47 actualiza los renglones de venta viejos: ninguno tiene que reaccionar)',
         CASE WHEN t = 'venta_items' AND EXISTS (SELECT 1 FROM disparadores_hoy WHERE tabla = 'venta_items'
                                                  AND definicion ~* 'BEFORE|AFTER' AND definicion ~* 'UPDATE')
              THEN '⚠️' ELSE 'ℹ️' END,
         COALESCE((SELECT pg_catalog.string_agg(disparador || ' = ' || definicion, ' | ' ORDER BY disparador) FROM disparadores_hoy WHERE tabla = t), 'ninguno')
    FROM (VALUES ('stock'), ('venta_items'), ('ventas'), ('configuracion'), ('usuarios_autorizados')) v(t)
  -- ── D · Cantidades (antes y después tienen que dar igual) ────────────────────────────────────────────────────
  UNION ALL
  SELECT 'D1', 'Filas de hoy', 'ℹ️',
         'stock ' || (SELECT count(*) FROM public.stock) || ' · ventas ' || (SELECT count(*) FROM public.ventas)
         || ' · venta_items ' || (SELECT count(*) FROM public.venta_items) || ' · usuarios ' || (SELECT count(*) FROM public.usuarios_autorizados)
         || ' · configuracion ' || (SELECT count(*) FROM public.configuracion)
)
SELECT orden, punto, estado, detalle FROM r ORDER BY orden;

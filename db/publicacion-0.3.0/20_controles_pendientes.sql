-- ============================================================================
--  20 · Controles al terminar la base (etapa 3) y antes de seguir (SOLO LECTURA)
--
--  Dónde: SQL Editor, después del 51 y de que un admin actualizó el dólar una vez desde el CRM web. Repetirlo antes de la
--  etapa 4 y después de cualquier corte. Todo tiene que dar ✅: un ❌ frena. No muestra correos ni datos de clientes:
--  la tabla se puede pegar en el chat.
--  Son los controles que los scripts dejan "pendientes" a propósito (44.5, 44.6 y 46.6) más la comprobación de que los
--  administradores del CRM son exactamente los dos admins comerciales y de que los 13 disparadores de 0.3.0 (sin el 48) están.
-- ============================================================================
WITH esperados(g) AS (VALUES
  ('configuracion_ref_blue_alta_tg'), ('configuracion_ref_blue_cambio_tg'), ('configuracion_ref_blue_baja_tg'),
  ('configuracion_ref_blue_historial_tg'), ('configuracion_pagos_config_alta_tg'), ('configuracion_pagos_config_cambio_tg'),
  ('configuracion_pagos_config_baja_tg'), ('venta_items_foto_tg'), ('stock_precio_historial_tg'),
  ('usuarios_autorizados__resguardo'), ('usuarios_autorizados__historial'), ('venta_items__sin_iphone_a_pedido'),
  ('stock__vendido_no_pasa_a_pedido')),
disp AS (SELECT g.tgname FROM pg_catalog.pg_trigger g JOIN pg_catalog.pg_class c ON c.oid = g.tgrelid
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND NOT g.tgisinternal AND g.tgenabled IN ('O', 'A'))
SELECT * FROM (
  SELECT '20.1' AS id, 'Hay un secreto cargado (44.5; se genera con el 11)' AS control,
         CASE WHEN EXISTS (SELECT 1 FROM public.mm_config WHERE clave = 'rpc_secret_sha256') THEN '✅' ELSE '❌' END AS resultado
  UNION ALL
  SELECT '20.2', 'Personas de Mood Manager: exactamente 3, activas, y 2 admins vinculados al CRM web (44.6; se cargan con el 10)',
         CASE WHEN (SELECT count(*) FROM public.comercial_usuarios WHERE activo) = 3
               AND (SELECT count(*) FROM public.comercial_usuarios WHERE activo AND rol = 'admin' AND auth_user_id IS NOT NULL) = 2
              THEN '✅' ELSE '❌' END
  UNION ALL
  SELECT '20.3', 'El dólar tiene fecha (46.6; un admin lo actualizó una vez desde el CRM web después del 46)',
         CASE WHEN public.mm__cotizacion() IS NOT NULL THEN '✅' ELSE '❌' END
  UNION ALL
  SELECT '20.4', 'Administradores del CRM web = exactamente los 2 admins comerciales (50)',
         CASE WHEN (SELECT count(*) FROM public.usuarios_autorizados WHERE es_admin) = 2
               AND (SELECT array_agg(lower(btrim(email)) ORDER BY lower(btrim(email))) FROM public.usuarios_autorizados WHERE es_admin)
                   = (SELECT array_agg(auth_email ORDER BY auth_email) FROM public.comercial_usuarios WHERE activo AND rol = 'admin' AND auth_user_id IS NOT NULL)
              THEN '✅' ELSE '❌' END
  UNION ALL
  SELECT '20.5', 'Los disparadores de 0.3.0 (46, 47, 49, 50, 51) están y prendidos',
         CASE WHEN (SELECT count(*) FROM esperados e WHERE e.g IN (SELECT tgname FROM disp)) = (SELECT count(*) FROM esperados) THEN '✅'
              ELSE '❌ faltan: ' || (SELECT pg_catalog.string_agg(e.g, ', ') FROM esperados e WHERE e.g NOT IN (SELECT tgname FROM disp)) END
  UNION ALL
  SELECT '20.6', 'El 48 (estado obligatorio del usado): ' || CASE WHEN EXISTS (SELECT 1 FROM disp WHERE tgname = 'stock_estado_usado_estricto')
                  THEN 'instalado (correcto solo DESPUÉS de publicar el CRM web nuevo, etapa 5)' ELSE 'todavía no (correcto hasta la etapa 5)' END, 'ℹ️'
  UNION ALL
  SELECT '20.7', 'Filas: stock ' || (SELECT count(*) FROM public.stock) || ' · ventas ' || (SELECT count(*) FROM public.ventas)
         || ' · venta_items ' || (SELECT count(*) FROM public.venta_items) || ' · usuarios ' || (SELECT count(*) FROM public.usuarios_autorizados)
         || ' (tienen que ser las de la revisión previa, D1, más lo que se haya cargado en el día)', 'ℹ️'
) v ORDER BY id;

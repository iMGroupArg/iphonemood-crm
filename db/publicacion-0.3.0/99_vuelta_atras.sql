-- ============================================================================
--  99 · Vuelta atrás de Mood Manager 0.3.0 en la base real: stock, ventas y configuración vuelven a comportarse como antes
--
--  CUÁNDO: es el ÚLTIMO paso de la recuperación (plan, §3), solo si el CRM web de siempre sigue haciendo algo distinto
--  de lo esperado con el stock, las ventas o la configuración DESPUÉS de:
--    1) apagar el envío real y revisar los envíos pendientes;
--    2) apagar lo comercial en Railway (COMERCIAL_*) y volver a desplegar, comprobando que quedó apagado;
--    3) sacar el 48 (las dos líneas de su encabezado) si se vuelve al CRM web viejo;
--    4) volver a la publicación anterior del CRM web en Vercel.
--  Antes de correrlo, mirar hasta qué script llegó la instalación: el 99 se puede correr aunque falten algunos (usa
--  IF EXISTS), pero no se corre "por las dudas".
--
--  QUÉ HACE (todo en una transacción: o entra entero o no entra nada):
--    · Saca los disparadores que 0.3.0 agregó a tablas que ya existían:
--        configuracion (46: el dólar y la financiación solo los cambia un admin, con historial),
--        venta_items   (47: la foto de lo vendido),
--        stock         (48: estado obligatorio del usado; 49: historial de precios).
--  QUÉ NO HACE (a propósito):
--    · No toca los usuarios del CRM (script 50): las políticas, el resguardo y el historial QUEDAN. Así ningún empleado
--      puede nombrarse administrador ni sacar a un administrador, ni siquiera por la API (revisión de Codex). Los
--      administradores (Angel y Franco) siguen dando acceso como siempre. Los permisos que el 50 sacó tampoco vuelven.
--    · No toca la regla "a pedido" del 51 ni sus dos disparadores: la regla es más amplia que la anterior (el CRM viejo no
--      la nota) y protege los iPhone a pedido que se hayan cargado. Su propia vuelta atrás está en el encabezado del 51.
--    · No borra ninguna tabla, columna ni fila: lo cargado con 0.3.0 (presupuestos, canjes, autorizaciones, historiales)
--      queda guardado, sin uso.
--  Después del 99, la revisión previa (00) da ❌ en A1–A4: es lo esperado (las tablas y funciones de 0.3.0 quedan).
--  Volver a publicar después: revisar el estado (qué quedó), NO generar otro secreto si ya hay uno (44.5 en ✅), y correr
--  de nuevo los scripts (son idempotentes): vuelven los disparadores. Un admin actualiza el dólar una vez desde el CRM web
--  (mientras el 46 estuvo sacado, el dólar pudo cambiar sin historial) y después el control 20 tiene que dar todo ✅.
--
--  Correrlo con el rol postgres (SQL Editor de Supabase). Termina con la verificación ✅ / ❌.
-- ============================================================================
BEGIN;
-- 46 · configuracion
DROP TRIGGER IF EXISTS configuracion_ref_blue_alta_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_ref_blue_cambio_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_ref_blue_baja_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_ref_blue_historial_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_pagos_config_alta_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_pagos_config_cambio_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_pagos_config_baja_tg ON public.configuracion;
-- 47 · venta_items
DROP TRIGGER IF EXISTS venta_items_foto_tg ON public.venta_items;
-- 48 y 49 · stock
DROP TRIGGER IF EXISTS stock_estado_usado_estricto ON public.stock;
DROP TRIGGER IF EXISTS stock_precio_historial_tg ON public.stock;
COMMIT;

-- ── Verificación ─────────────────────────────────────────────────────────────────────────────────────────────────
WITH disp AS (
  SELECT c.relname || '.' || g.tgname AS d, g.tgname
    FROM pg_catalog.pg_trigger g JOIN pg_catalog.pg_class c ON c.oid = g.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND NOT g.tgisinternal),
quedan AS (
  SELECT d FROM disp
   WHERE tgname IN ('configuracion_ref_blue_alta_tg', 'configuracion_ref_blue_cambio_tg', 'configuracion_ref_blue_baja_tg',
                    'configuracion_ref_blue_historial_tg', 'configuracion_pagos_config_alta_tg', 'configuracion_pagos_config_cambio_tg',
                    'configuracion_pagos_config_baja_tg', 'venta_items_foto_tg', 'stock_estado_usado_estricto', 'stock_precio_historial_tg'))
SELECT * FROM (
  SELECT '99.1' AS id, 'No queda ningún disparador de 0.3.0 de los scripts 46 a 49 en configuracion, venta_items ni stock' AS control,
         CASE WHEN NOT EXISTS (SELECT 1 FROM quedan) THEN '✅' ELSE '❌ ' || (SELECT pg_catalog.string_agg(d, ', ') FROM quedan) END AS resultado
  UNION ALL
  SELECT '99.2', 'Los usuarios del CRM siguen protegidos (resguardo del 50 y alta/cambio/baja solo para admins), si el 50 se había corrido',
         CASE WHEN pg_catalog.to_regprocedure('public.is_crm_admin()') IS NULL THEN '✅ (el 50 no se había corrido)'
              WHEN EXISTS (SELECT 1 FROM disp WHERE d = 'usuarios_autorizados.usuarios_autorizados__resguardo')
               AND (SELECT count(*) FROM pg_catalog.pg_policies WHERE schemaname = 'public' AND tablename = 'usuarios_autorizados'
                      AND policyname IN ('usuarios_autorizados_insert', 'usuarios_autorizados_update', 'usuarios_autorizados_delete')
                      AND COALESCE(with_check, qual) LIKE '%is_crm_admin%') = 3
              THEN '✅' ELSE '❌' END
  UNION ALL
  SELECT '99.3', 'La regla "a pedido" del 51 y sus dos disparadores siguen (a propósito), si el 51 se había corrido',
         CASE WHEN pg_catalog.to_regprocedure('public.venta_items__sin_iphone_a_pedido()') IS NULL THEN '✅ (el 51 no se había corrido)'
              WHEN EXISTS (SELECT 1 FROM disp WHERE d = 'venta_items.venta_items__sin_iphone_a_pedido')
               AND EXISTS (SELECT 1 FROM disp WHERE d = 'stock.stock__vendido_no_pasa_a_pedido') THEN '✅' ELSE '❌' END
) v ORDER BY id;

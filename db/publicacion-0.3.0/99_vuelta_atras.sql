-- ============================================================================
--  99 · Vuelta atrás de Mood Manager 0.3.0 en la base real: el CRM vuelve a comportarse como antes
--
--  CUÁNDO: solo si, después de correr los scripts 44 a 51 (y el 48), el CRM web de siempre hace algo distinto de lo
--  esperado (por ejemplo, no deja guardar el dólar, una venta o un usuario). Antes de esto se prueba lo más simple:
--  apagar Mood Manager 0.3.0 desde Railway y Vercel (borrar las variables COMERCIAL_* y MM_*), que no toca la base.
--
--  QUÉ HACE (todo en una transacción: o entra entero o no entra nada):
--    · Saca TODOS los disparadores que 0.3.0 agregó a tablas que ya existían:
--        configuracion (46: el dólar y los pagos solo los cambia un admin, con historial),
--        venta_items   (47: la foto de lo vendido),
--        stock         (48: estado obligatorio del usado; 49: historial de precios),
--        usuarios_autorizados (50: resguardo e historial).
--    · Devuelve las tres políticas de alta, cambio y baja de usuarios del CRM a las del 2026-07-01
--      (cualquier usuario autorizado las puede usar, como antes del 50).
--  QUÉ NO HACE:
--    · No borra ninguna tabla, columna ni fila: lo que se cargó con 0.3.0 (presupuestos, canjes, autorizaciones,
--      historiales) queda guardado, sin uso. Las columnas nuevas quedan vacías o como estaban; el CRM viejo no las mira.
--    · No devuelve permisos que el 50 sacó (TRUNCATE / TRIGGER / REFERENCES de la web y la escritura de service_role
--      sobre usuarios_autorizados): ningún código del CRM los usa y devolverlos solo abriría la tabla. Si alguna vez
--      hiciera falta, la revisión previa (00, punto C4) dice exactamente cuáles había.
--    · No toca la regla "a pedido" del 51: es más amplia que la anterior (el CRM viejo no la nota) y protege los iPhone
--      a pedido que se hayan cargado. Su propia vuelta atrás está en el encabezado del 51.
--  Volver a publicar después: correr de nuevo los scripts (son idempotentes) y vuelven los disparadores y las políticas.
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
-- 50 · usuarios_autorizados
DROP TRIGGER IF EXISTS usuarios_autorizados__resguardo ON public.usuarios_autorizados;
DROP TRIGGER IF EXISTS usuarios_autorizados__historial ON public.usuarios_autorizados;
DROP POLICY IF EXISTS "usuarios_autorizados_insert" ON public.usuarios_autorizados;
DROP POLICY IF EXISTS "usuarios_autorizados_update" ON public.usuarios_autorizados;
DROP POLICY IF EXISTS "usuarios_autorizados_delete" ON public.usuarios_autorizados;
CREATE POLICY "usuarios_autorizados_insert" ON public.usuarios_autorizados FOR INSERT WITH CHECK (public.is_authorized_user());
CREATE POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados FOR UPDATE USING (public.is_authorized_user());
CREATE POLICY "usuarios_autorizados_delete" ON public.usuarios_autorizados FOR DELETE USING (public.is_authorized_user());
COMMIT;

-- ── Verificación ─────────────────────────────────────────────────────────────────────────────────────────────────
WITH quedan AS (
  SELECT c.relname || '.' || g.tgname AS d
    FROM pg_catalog.pg_trigger g JOIN pg_catalog.pg_class c ON c.oid = g.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND NOT g.tgisinternal
     AND g.tgname IN ('configuracion_ref_blue_alta_tg', 'configuracion_ref_blue_cambio_tg', 'configuracion_ref_blue_baja_tg',
                      'configuracion_ref_blue_historial_tg', 'configuracion_pagos_config_alta_tg', 'configuracion_pagos_config_cambio_tg',
                      'configuracion_pagos_config_baja_tg', 'venta_items_foto_tg', 'stock_estado_usado_estricto', 'stock_precio_historial_tg',
                      'usuarios_autorizados__resguardo', 'usuarios_autorizados__historial')),
pol AS (
  SELECT policyname, cmd,
         pg_catalog.regexp_replace(pg_catalog.lower(COALESCE(qual, '')), '\s|public\.|[()]', '', 'g') AS usa,
         pg_catalog.regexp_replace(pg_catalog.lower(COALESCE(with_check, '')), '\s|public\.|[()]', '', 'g') AS revisa
    FROM pg_catalog.pg_policies WHERE schemaname = 'public' AND tablename = 'usuarios_autorizados')
SELECT * FROM (
  SELECT '99.1' AS id, 'No queda ningún disparador de 0.3.0 en configuracion, venta_items, stock ni usuarios_autorizados' AS control,
         CASE WHEN NOT EXISTS (SELECT 1 FROM quedan) THEN '✅' ELSE '❌ ' || (SELECT pg_catalog.string_agg(d, ', ') FROM quedan) END AS resultado
  UNION ALL
  SELECT '99.2', 'Alta, cambio y baja de usuarios del CRM: como el 2026-07-01 (cualquier usuario autorizado)',
         CASE WHEN EXISTS (SELECT 1 FROM pol WHERE policyname = 'usuarios_autorizados_insert' AND cmd = 'INSERT' AND usa = '' AND revisa = 'is_authorized_user')
               AND EXISTS (SELECT 1 FROM pol WHERE policyname = 'usuarios_autorizados_update' AND cmd = 'UPDATE' AND usa = 'is_authorized_user' AND revisa = '')
               AND EXISTS (SELECT 1 FROM pol WHERE policyname = 'usuarios_autorizados_delete' AND cmd = 'DELETE' AND usa = 'is_authorized_user' AND revisa = '')
              THEN '✅' ELSE '❌' END
  UNION ALL
  SELECT '99.3', 'La seguridad por filas sigue activa en usuarios del CRM',
         CASE WHEN (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = 'public.usuarios_autorizados'::regclass) THEN '✅' ELSE '❌' END
) v ORDER BY id;

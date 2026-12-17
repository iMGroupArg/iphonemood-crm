-- 51 · iPhone "a pedido" (Mood Manager 0.3.0, decisión 2.2, opción A)
--
-- QUÉ CAMBIA
--   Hasta ahora el CHECK stock_a_pedido_sin_imei prohibía "a pedido" en todo rubro con IMEI (iPhone incluido).
--   Decisión de Angel (opción A): el catálogo existente ofrece iPhones a pedido, sin IMEI y sin existencias, marcados como
--   tales y "sujetos a confirmación de disponibilidad y plazo de entrega" (eso lo muestran el 46/49 y Mood Manager).
--
--   · Un iPhone puede estar a pedido SOLO si: no tiene IMEI, tiene 0 unidades y es nuevo / sellado
--     (un usado es un equipo concreto: no se "pide").
--   · Android, Mac e iPad siguen sin poder estar a pedido (como antes). Los rubros sin IMEI, igual que antes.
--   · No se generan unidades ficticias: la fila a pedido es una ficha de catálogo, con 0 unidades.
--   · Un iPhone a pedido NO se puede vender (venta_items): cuando llega el equipo se carga como unidad con su IMEI y
--     se vende esa. Así un presupuesto a pedido nunca termina en la venta de una unidad que no existe.
--   · Descontar o reponer stock de un iPhone a pedido tampoco cambia nada (ya era así para toda fila a pedido).
--
-- ORDEN: después de stock_a_pedido (columna a_pedido) y del 46. Idempotente. No cambia ninguna fila existente.
--
-- VUELTA ATRÁS (editor SQL; vuelve a la regla anterior, no borra datos; antes, sacar la marca a los iPhone a pedido):
--   UPDATE public.stock SET a_pedido = false WHERE a_pedido AND lower(btrim(COALESCE(categoria, ''))) = 'iphone';
--   DROP TRIGGER IF EXISTS venta_items__sin_iphone_a_pedido ON public.venta_items;
--   DROP FUNCTION IF EXISTS public.venta_items__sin_iphone_a_pedido();
--   ALTER TABLE public.stock DROP CONSTRAINT IF EXISTS stock_a_pedido_sin_imei;
--   ALTER TABLE public.stock ADD CONSTRAINT stock_a_pedido_sin_imei CHECK (NOT a_pedido OR (COALESCE(array_length(imeis, 1), 0) = 0
--     AND lower(COALESCE(categoria, '')) NOT IN ('iphone', 'android', 'mac', 'ipad')));

BEGIN;

DO $$ BEGIN
  IF to_regclass('public.stock') IS NULL OR to_regclass('public.venta_items') IS NULL THEN
    RAISE EXCEPTION 'Falta stock / venta_items.';
  END IF;
END $$;

ALTER TABLE public.stock ADD COLUMN IF NOT EXISTS a_pedido BOOLEAN NOT NULL DEFAULT FALSE;

-- La regla nueva. Se agrega NOT VALID y se valida enseguida: si alguna fila vieja no la cumpliera, el script se frena
-- y no cambia nada (la regla anterior sigue).
ALTER TABLE public.stock DROP CONSTRAINT IF EXISTS stock_a_pedido_sin_imei;
ALTER TABLE public.stock ADD CONSTRAINT stock_a_pedido_sin_imei CHECK (
  NOT a_pedido
  OR (COALESCE(array_length(imeis, 1), 0) = 0
      AND (lower(COALESCE(categoria, '')) NOT IN ('iphone', 'android', 'mac', 'ipad')
           OR (lower(COALESCE(categoria, '')) = 'iphone'
               AND COALESCE(cantidad, 0) = 0
               AND (lower(COALESCE(estado_producto, '')) LIKE '%nuevo%' OR lower(COALESCE(estado_producto, '')) LIKE '%sellado%'))))
) NOT VALID;
ALTER TABLE public.stock VALIDATE CONSTRAINT stock_a_pedido_sin_imei;

-- Un iPhone a pedido no se vende. Se mira la fila de stock del renglón (alta o cambio de stock_id).
CREATE OR REPLACE FUNCTION public.venta_items__sin_iphone_a_pedido() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.stock_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.stock_id IS DISTINCT FROM OLD.stock_id) THEN
    IF EXISTS (SELECT 1 FROM public.stock s WHERE s.id = NEW.stock_id AND s.a_pedido
                AND lower(btrim(COALESCE(s.categoria, ''))) = 'iphone') THEN
      RAISE EXCEPTION 'IPHONE_A_PEDIDO_NO_SE_VENDE: un iPhone a pedido no se vende. Cuando llegue, cargalo como unidad con su IMEI y vendé esa.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.venta_items__sin_iphone_a_pedido() FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON FUNCTION public.venta_items__sin_iphone_a_pedido() FROM service_role;
  END IF;
END $$;
DROP TRIGGER IF EXISTS venta_items__sin_iphone_a_pedido ON public.venta_items;
CREATE TRIGGER venta_items__sin_iphone_a_pedido BEFORE INSERT OR UPDATE OF stock_id ON public.venta_items
  FOR EACH ROW EXECUTE FUNCTION public.venta_items__sin_iphone_a_pedido();

COMMIT; -- ── Verificación ───────────────────────────────────────────────────────────────────────────────────────

SELECT * FROM (VALUES
  ('51.1', 'La regla de "a pedido" admite iPhone solo sin IMEI, con 0 unidades y nuevo/sellado (y está validada)',
   CASE WHEN EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_a_pedido_sin_imei' AND convalidated
                      AND pg_get_constraintdef(oid) LIKE '%iphone%' AND pg_get_constraintdef(oid) LIKE '%sellado%') THEN '✅' ELSE '❌' END),
  ('51.2', 'Un iPhone a pedido no se puede vender (trigger activo)',
   CASE WHEN EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'venta_items__sin_iphone_a_pedido' AND tgenabled = 'O') THEN '✅' ELSE '❌' END),
  ('51.3', 'Ninguna venta existente usa un iPhone a pedido',
   CASE WHEN NOT EXISTS (SELECT 1 FROM public.venta_items vi JOIN public.stock s ON s.id = vi.stock_id
                          WHERE s.a_pedido AND lower(btrim(COALESCE(s.categoria, ''))) = 'iphone') THEN '✅' ELSE '❌' END)
) AS v(id, control, resultado);

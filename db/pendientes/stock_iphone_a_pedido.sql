-- 51 · iPhone "a pedido" (Mood Manager 0.3.0, decisión 2.2, opción A)
--
-- QUÉ CAMBIA
--   Hasta ahora el CHECK stock_a_pedido_sin_imei prohibía "a pedido" en todo rubro con IMEI (iPhone incluido).
--   Decisión de Angel (opción A): el catálogo existente ofrece iPhones a pedido, sin IMEI y sin existencias, marcados como
--   tales y "sujetos a confirmación de disponibilidad y plazo de entrega" (eso lo muestran el 46/49 y Mood Manager).
--
--   · Un iPhone puede estar a pedido SOLO si: no tiene IMEI, tiene 0 unidades (explícito, no vacío) y su estado es
--     exactamente "Nuevo / Sellado" (la opción del formulario; un usado es un equipo concreto: no se "pide").
--     El rubro se compara sin mayúsculas ni espacios ("iPhone " cuenta como iphone).
--   · Android, Mac e iPad siguen sin poder estar a pedido (como antes). Los rubros sin IMEI, igual que antes.
--   · No se generan unidades ficticias: la fila a pedido es una ficha de catálogo, con 0 unidades.
--   · Un iPhone a pedido NO se puede vender (venta_items): cuando llega el equipo se carga como unidad con su IMEI y
--     se vende esa. Así un presupuesto a pedido nunca termina en la venta de una unidad que no existe.
--   · Al revés tampoco: una ficha que ya figura en una venta no puede pasar a ser un iPhone a pedido.
--   · Las dos comprobaciones traban la fila de stock (la venta, FOR SHARE; el cambio de stock, la traba propia del
--     UPDATE), así que una venta y una conversión simultáneas no pueden pasar las dos. Eso vale con el aislamiento
--     READ COMMITTED, el de PostgREST y el de Supabase por defecto (cada consulta del trigger ve lo ya confirmado). Una
--     transacción REPEATABLE READ o SERIALIZABLE que convierta una ficha podría no ver una venta confirmada mientras
--     esperaba: no cambiar stock con ese aislamiento.
--   · Descontar o reponer stock de un iPhone a pedido tampoco cambia nada (ya era así para toda fila a pedido).
--
-- ORDEN: después de stock_a_pedido (columna a_pedido) y del 46. Idempotente. No cambia ninguna fila existente.
--
-- VUELTA ATRÁS (editor SQL; vuelve a la regla anterior, no borra datos; antes, sacar la marca a los iPhone a pedido):
--   UPDATE public.stock SET a_pedido = false WHERE a_pedido AND lower(btrim(COALESCE(categoria, ''))) = 'iphone';
--   DROP TRIGGER IF EXISTS venta_items__sin_iphone_a_pedido ON public.venta_items;
--   DROP TRIGGER IF EXISTS stock__vendido_no_pasa_a_pedido ON public.stock;
--   DROP FUNCTION IF EXISTS public.stock__vendido_no_pasa_a_pedido();
--   DROP FUNCTION IF EXISTS public.venta_items__sin_iphone_a_pedido();
--   ALTER TABLE public.stock DROP CONSTRAINT IF EXISTS stock_a_pedido_sin_imei;
--   ALTER TABLE public.stock ADD CONSTRAINT stock_a_pedido_sin_imei CHECK (NOT a_pedido OR (COALESCE(array_length(imeis, 1), 0) = 0
--     AND lower(COALESCE(categoria, '')) NOT IN ('iphone', 'android', 'mac', 'ipad')));

BEGIN;
SET LOCAL lock_timeout = '10s';  -- si una tabla está ocupada más de 10 s, se cancela sin cambiar nada (plan, §3)

DO $$ BEGIN
  IF to_regclass('public.stock') IS NULL OR to_regclass('public.venta_items') IS NULL THEN
    RAISE EXCEPTION 'Falta stock / venta_items.';
  END IF;
END $$;

ALTER TABLE public.stock ADD COLUMN IF NOT EXISTS a_pedido BOOLEAN NOT NULL DEFAULT FALSE;

-- Antes de cambiar nada: si hay filas a pedido que la regla nueva no admite (p. ej. un rubro con IMEI escrito con
-- espacios), el script se frena y dice cuántas y cómo verlas. No cambia ninguna fila por su cuenta.
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM public.stock
   WHERE a_pedido
     AND NOT (COALESCE(array_length(imeis, 1), 0) = 0
              AND (lower(btrim(COALESCE(categoria, ''))) NOT IN ('iphone', 'android', 'mac', 'ipad')
                   OR (lower(btrim(COALESCE(categoria, ''))) = 'iphone'
                       AND cantidad IS NOT DISTINCT FROM 0
                       AND btrim(COALESCE(estado_producto, '')) = 'Nuevo / Sellado')));
  IF n > 0 THEN
    RAISE EXCEPTION 'Hay % producto(s) "a pedido" que la regla nueva no admite. Verlos con: SELECT id, nombre, categoria, cantidad, estado_producto FROM public.stock WHERE a_pedido; corregirlos (o sacarles la marca) y volver a correr el script.', n;
  END IF;
END $$;

-- La regla nueva. Se agrega NOT VALID y se valida enseguida: si alguna fila no la cumpliera, el script se frena
-- y no cambia nada (la regla anterior sigue).
ALTER TABLE public.stock DROP CONSTRAINT IF EXISTS stock_a_pedido_sin_imei;
ALTER TABLE public.stock ADD CONSTRAINT stock_a_pedido_sin_imei CHECK (
  NOT a_pedido
  OR (COALESCE(array_length(imeis, 1), 0) = 0
      AND (lower(btrim(COALESCE(categoria, ''))) NOT IN ('iphone', 'android', 'mac', 'ipad')
           OR (lower(btrim(COALESCE(categoria, ''))) = 'iphone'
               AND cantidad IS NOT DISTINCT FROM 0
               AND btrim(COALESCE(estado_producto, '')) = 'Nuevo / Sellado')))
) NOT VALID;
ALTER TABLE public.stock VALIDATE CONSTRAINT stock_a_pedido_sin_imei;

-- Un iPhone a pedido no se vende. Se mira la fila de stock del renglón (alta o cambio de stock_id), TRABÁNDOLA
-- (FOR SHARE) hasta el final de la transacción: un cambio simultáneo de esa ficha espera, y cuando sigue ve la venta.
-- (Las ventas de Mercado Libre ya traban stock antes de la venta, así que no cambia el orden de trabas; la web
-- graba los renglones en una sentencia propia.)
CREATE OR REPLACE FUNCTION public.venta_items__sin_iphone_a_pedido() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_a_pedido BOOLEAN; v_cat TEXT;
BEGIN
  IF NEW.stock_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.stock_id IS DISTINCT FROM OLD.stock_id) THEN
    SELECT s.a_pedido, lower(btrim(COALESCE(s.categoria, ''))) INTO v_a_pedido, v_cat
      FROM public.stock s WHERE s.id = NEW.stock_id FOR SHARE;
    IF v_a_pedido IS TRUE AND v_cat = 'iphone' THEN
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

-- Al revés: una ficha que ya figura en una venta no pasa a ser un iPhone a pedido (ni marcándola ni cambiándole el
-- rubro). El UPDATE ya traba la fila antes de este trigger; una venta simultánea espera (FOR SHARE) o, si llegó
-- antes, esta comprobación la ve al seguir (cada consulta de la función toma una foto nueva).
CREATE OR REPLACE FUNCTION public.stock__vendido_no_pasa_a_pedido() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.a_pedido AND lower(btrim(COALESCE(NEW.categoria, ''))) = 'iphone'
     AND NOT (OLD.a_pedido AND lower(btrim(COALESCE(OLD.categoria, ''))) = 'iphone')
     AND EXISTS (SELECT 1 FROM public.venta_items vi WHERE vi.stock_id = NEW.id) THEN
    RAISE EXCEPTION 'IPHONE_VENDIDO_NO_PASA_A_PEDIDO: este producto ya figura en una venta; no puede pasar a pedido. Creá una ficha nueva a pedido.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.stock__vendido_no_pasa_a_pedido() FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON FUNCTION public.stock__vendido_no_pasa_a_pedido() FROM service_role;
  END IF;
END $$;
DROP TRIGGER IF EXISTS stock__vendido_no_pasa_a_pedido ON public.stock;
CREATE TRIGGER stock__vendido_no_pasa_a_pedido BEFORE UPDATE OF a_pedido, categoria ON public.stock
  FOR EACH ROW EXECUTE FUNCTION public.stock__vendido_no_pasa_a_pedido();

COMMIT; -- ── Verificación ───────────────────────────────────────────────────────────────────────────────────────

SELECT * FROM (VALUES
  ('51.1', 'La regla de "a pedido" admite iPhone solo sin IMEI, con 0 unidades y "Nuevo / Sellado" (y está validada)',
   CASE WHEN EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_a_pedido_sin_imei' AND convalidated
                      AND pg_get_constraintdef(oid) LIKE '%iphone%' AND pg_get_constraintdef(oid) LIKE '%Nuevo / Sellado%'
                      AND pg_get_constraintdef(oid) LIKE '%btrim%') THEN '✅' ELSE '❌' END),
  ('51.2', 'Un iPhone a pedido no se puede vender, y lo vendido no pasa a pedido (los dos triggers activos)',
   CASE WHEN EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'venta_items__sin_iphone_a_pedido' AND tgenabled = 'O')
         AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'stock__vendido_no_pasa_a_pedido' AND tgenabled = 'O') THEN '✅' ELSE '❌' END),
  ('51.3', 'Ninguna venta existente usa un iPhone a pedido',
   CASE WHEN NOT EXISTS (SELECT 1 FROM public.venta_items vi JOIN public.stock s ON s.id = vi.stock_id
                          WHERE s.a_pedido AND lower(btrim(COALESCE(s.categoria, ''))) = 'iphone') THEN '✅' ELSE '❌' END)
) AS v(id, control, resultado);

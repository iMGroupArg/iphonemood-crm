-- 48 · Estado del usado, estricto en la base (Mood Manager 0.3.0, decisión 2.4)
--
-- Qué hace: desde ahora, un iPhone entra al stock con su estado estético (de la lista del
-- script 45) y, si es usado, además con su estado funcional y su batería (de 1 a 100 %).
-- La regla la aplica la base en TODAS las rutas: los formularios del CRM web (alta manual,
-- edición, separar un lote, recepción de compras a proveedores, trade-in de una venta e
-- ingreso tardío de un trade-in), las funciones de la base y cualquier pedido directo a la API.
--
-- Qué NO hace:
--   · No toca los usados ya cargados: los incompletos quedan como están (no se inventan valores).
--     Se pueden seguir vendiendo, reservando y cambiando de precio o de cantidad. Recién cuando
--     alguien cambia su estado, su estado funcional o su batería, la base pide los tres completos.
--   · No cambia nada en los otros rubros (Android, iPad, Mac, accesorios, perfumería...).
--   · No cambia el stock ni los precios.
--
-- Orden: después del 45 (catálogos del estado y la columna stock.estado_funcional) y DESPUÉS de
-- publicar los formularios del CRM web que cargan el estado funcional (rama claude/mm-bloque-a).
-- Si se corre antes de publicarlos, el CRM web viejo no puede dar de alta un iPhone usado.
--
-- Vuelta atrás (si hiciera falta): quita la regla y deja todo como antes, sin perder datos.
--   DROP TRIGGER IF EXISTS stock_estado_usado_estricto ON public.stock;
--   DROP FUNCTION IF EXISTS public.stock__estado_usado_estricto();
--
-- Idempotente: se puede correr más de una vez. Termina con la verificación ✅ / ❌.

BEGIN;
SET LOCAL lock_timeout = '10s';  -- si una tabla está ocupada más de 10 s, se cancela sin cambiar nada (plan, §3)

DO $$
BEGIN
  IF to_regclass('public.stock') IS NULL OR to_regclass('public.estado_usado_estetico') IS NULL OR to_regclass('public.estado_usado_funcional') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'stock' AND column_name = 'estado_funcional') THEN
    RAISE EXCEPTION 'Antes de este script tiene que estar corrido el 45 (catálogos del estado del usado y la columna stock.estado_funcional).';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.stock__estado_usado_estricto()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  e TEXT;
  b NUMERIC;
BEGIN
  -- El rubro se compara como lo hace el catálogo (46): sin mayúsculas ni espacios ("iPhone ", "IPHONE" también son iPhone).
  IF lower(btrim(COALESCE(NEW.categoria, ''))) IS DISTINCT FROM 'iphone' THEN
    RETURN NEW;
  END IF;
  -- Un usado cargado antes de esta regla puede venderse, reservarse o cambiar de precio sin
  -- completar nada: solo se exige cuando se tocan los datos del estado (o el rubro).
  IF TG_OP = 'UPDATE' AND OLD.categoria IS NOT DISTINCT FROM NEW.categoria
     AND OLD.estado_producto IS NOT DISTINCT FROM NEW.estado_producto
     AND OLD.estado_funcional IS NOT DISTINCT FROM NEW.estado_funcional
     AND OLD.bateria_pct IS NOT DISTINCT FROM NEW.bateria_pct THEN
    RETURN NEW;
  END IF;
  e := NULLIF(btrim(NEW.estado_producto), '');
  IF e IS NULL OR NOT EXISTS (SELECT 1 FROM public.estado_usado_estetico WHERE valor = e) THEN
    RAISE EXCEPTION 'ESTADO_USADO_INCOMPLETO: un iPhone necesita su estado del producto (Nuevo / Sellado, Excelente, Muy bueno, Bueno o Con detalles).'
      USING ERRCODE = '23514';
  END IF;
  IF e = 'Nuevo / Sellado' THEN
    RETURN NEW;
  END IF;
  IF NEW.estado_funcional IS NULL THEN
    RAISE EXCEPTION 'ESTADO_USADO_INCOMPLETO: un iPhone usado necesita su estado funcional (Funciona todo o Con fallas).'
      USING ERRCODE = '23514';
  END IF;
  b := NEW.bateria_pct::NUMERIC;
  IF b IS NULL OR b <> trunc(b) OR b < 1 OR b > 100 THEN
    RAISE EXCEPTION 'ESTADO_USADO_INCOMPLETO: un iPhone usado necesita su batería, un número entero de 1 a 100.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.stock__estado_usado_estricto() FROM PUBLIC, anon, authenticated;
-- Como en los scripts 44 a 49: tampoco service_role (Supabase se la da por defecto a toda función nueva).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON FUNCTION public.stock__estado_usado_estricto() FROM service_role;
  END IF;
END $$;

DROP TRIGGER IF EXISTS stock_estado_usado_estricto ON public.stock;
CREATE TRIGGER stock_estado_usado_estricto
  BEFORE INSERT OR UPDATE ON public.stock
  FOR EACH ROW EXECUTE FUNCTION public.stock__estado_usado_estricto();

COMMENT ON FUNCTION public.stock__estado_usado_estricto() IS
  '0.3.0 (decisión 2.4): un iPhone entra con estado estético; si es usado, con estado funcional y batería de 1 a 100. Los usados anteriores incompletos solo se exigen al tocar su estado.';

COMMIT;

-- ── Verificación (✅ / ❌) ────────────────────────────────────────────────────
SELECT id, control, CASE WHEN ok THEN '✅' ELSE '❌' END AS resultado FROM (
  SELECT '48.1' AS id, 'La regla está activa en el stock para altas y cambios' AS control,
         EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.stock'::regclass AND t.tgname = 'stock_estado_usado_estricto'
                   AND t.tgenabled <> 'D' AND NOT t.tgisinternal) AS ok
  UNION ALL
  SELECT '48.2', 'Pide estado estético de la lista, estado funcional y batería entera de 1 a 100, solo en iPhone',
         pg_get_functiondef('public.stock__estado_usado_estricto()'::regprocedure) ~ 'estado_usado_estetico'
         AND pg_get_functiondef('public.stock__estado_usado_estricto()'::regprocedure) ~ 'estado_funcional IS NULL'
         AND pg_get_functiondef('public.stock__estado_usado_estricto()'::regprocedure) ~ 'b < 1 OR b > 100'
         AND pg_get_functiondef('public.stock__estado_usado_estricto()'::regprocedure) ~ 'lower\(btrim\(COALESCE\(NEW.categoria'
  UNION ALL
  SELECT '48.3', 'Los usados anteriores incompletos no se tocan y siguen pudiendo venderse o cambiar de precio',
         pg_get_functiondef('public.stock__estado_usado_estricto()'::regprocedure) ~ 'OLD.bateria_pct IS NOT DISTINCT FROM NEW.bateria_pct'
  UNION ALL
  SELECT '48.4', 'Nadie puede llamar a la función de la regla desde la API',
         NOT has_function_privilege('anon', 'public.stock__estado_usado_estricto()', 'EXECUTE')
         AND NOT has_function_privilege('authenticated', 'public.stock__estado_usado_estricto()', 'EXECUTE')
) v ORDER BY id;

-- Para información (no es un control): cuántos iPhone usados quedaron incompletos de antes.
SELECT count(*) AS iphone_usados_incompletos_anteriores
FROM public.stock s
WHERE lower(btrim(COALESCE(s.categoria, ''))) = 'iphone' AND COALESCE(btrim(s.estado_producto), '') <> 'Nuevo / Sellado'
  AND (NULLIF(btrim(s.estado_producto), '') IS NULL OR s.estado_funcional IS NULL OR s.bateria_pct IS NULL);

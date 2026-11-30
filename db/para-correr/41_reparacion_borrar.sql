-- ════════════════════════════════════════════════════════════════════════════════════════
--  41_reparacion_borrar.sql — «Borrar orden» de una reparación, de una sola vez y sin carreras
--
--  La pantalla primero revierte los cobros y los repuestos de stock (con el reverso de siempre) y después llama a esta función
--  para borrar la orden. La función hace TODO en una transacción:
--    1. Bloquea la fila de la orden (FOR UPDATE): mientras tanto nadie puede sumarle un pago ni un repuesto desde otra pestaña
--       (esas altas necesitan la misma fila) — o ya estaban y se ven en el paso 2.
--    2. Cuenta los pagos y los repuestos DE STOCK que todavía tiene. Si hay alguno, NO borra nada (TIENE_MOVIMIENTOS).
--    3. Mira el libro de cajas: si hay plata de esta orden que entró a una caja y NO volvió (suma de sus movimientos > 0), NO borra nada
--       (CAJA_CON_COBRO). Cubre el cobro «a medio hacer» de otra pestaña: la plata ya entró a la caja pero el pago todavía no figura en la orden.
--    4. Borra lo que cuelga (repuestos anotados sin stock y mensajes del cliente) y la orden. Todo o nada: si algo falla, no se borra nada.
--  No toca cajas, ni stock, ni el historial de caja. Devuelve {ok:true} sólo si la fila de la orden se borró.
--  Idempotente (CREATE OR REPLACE). REQUISITOS: tablas reparaciones, reparacion_pagos, reparacion_repuestos y is_authorized_user().
-- ════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.reparaciones') IS NULL OR to_regclass('public.reparacion_pagos') IS NULL OR to_regclass('public.reparacion_repuestos') IS NULL
     OR to_regprocedure('public.is_authorized_user()') IS NULL THEN
    RAISE EXCEPTION 'Faltan las tablas de reparaciones o is_authorized_user(): este script va sobre la base del CRM.';
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.reparacion_borrar(TEXT);
CREATE FUNCTION public.reparacion_borrar(p_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id    public.reparaciones.id%TYPE;
  v_pagos INTEGER;
  v_stock INTEGER;
  v_n     INTEGER;
  v_caja  NUMERIC;
BEGIN
  IF NOT public.is_authorized_user() THEN RAISE EXCEPTION 'no autorizado'; END IF;
  IF p_id IS NULL OR btrim(p_id) = '' THEN RAISE EXCEPTION 'ORDEN_INEXISTENTE'; END IF;

  SELECT r.id INTO v_id FROM public.reparaciones r WHERE r.id::TEXT = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDEN_INEXISTENTE'; END IF;

  SELECT count(*) INTO v_pagos FROM public.reparacion_pagos WHERE reparacion_id = v_id;
  SELECT count(*) INTO v_stock FROM public.reparacion_repuestos WHERE reparacion_id = v_id AND de_stock IS TRUE;
  IF v_pagos > 0 OR v_stock > 0 THEN
    RAISE EXCEPTION 'TIENE_MOVIMIENTOS' USING DETAIL = format('pagos=%s repuestos_stock=%s', v_pagos, v_stock);
  END IF;

  -- Plata de esta orden que entró a una caja y no volvió (cobros 'reparacion' menos reversos 'reparacion' / 'reparacion_cancelada'). Solo cuenta lo POSITIVO:
  -- una orden vieja con un único reverso (sin el cobro original, de antes del libro) da negativo y no bloquea.
  IF to_regclass('public.caja_ledger') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(sum(delta), 0) FROM public.caja_ledger WHERE referencia = $1 AND tipo IN (''reparacion'', ''reparacion_cancelada'')' INTO v_caja USING v_id::TEXT;
    IF v_caja > 0 THEN RAISE EXCEPTION 'CAJA_CON_COBRO' USING DETAIL = format('en caja quedan %s de esta orden', v_caja); END IF;
  END IF;

  -- Solo los repuestos SIN stock (los de stock ya se comprobaron en cero); después se vuelve a mirar por si uno cambió de estado en el medio.
  DELETE FROM public.reparacion_repuestos WHERE reparacion_id = v_id AND de_stock IS NOT TRUE;
  SELECT count(*) INTO v_stock FROM public.reparacion_repuestos WHERE reparacion_id = v_id;
  IF v_stock > 0 THEN RAISE EXCEPTION 'TIENE_MOVIMIENTOS' USING DETAIL = format('repuestos_stock=%s', v_stock); END IF;
  IF to_regclass('public.seguimiento_comentarios') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.seguimiento_comentarios WHERE reparacion_id = $1' USING v_id;
  END IF;
  DELETE FROM public.reparaciones WHERE id = v_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION 'NO_SE_BORRO'; END IF;
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $$;

REVOKE ALL ON FUNCTION public.reparacion_borrar(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reparacion_borrar(TEXT) TO authenticated;

-- ── Verificación ────────────────────────────────────────────────────────────────────────
DO $$
DECLARE v_fn BOOLEAN; v_anon BOOLEAN; v_auth BOOLEAN;
BEGIN
  SELECT EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('public.reparacion_borrar(text)')) INTO v_fn;
  v_anon := has_function_privilege('anon', 'public.reparacion_borrar(text)', 'EXECUTE');
  v_auth := has_function_privilege('authenticated', 'public.reparacion_borrar(text)', 'EXECUTE');
  RAISE NOTICE '%  función reparacion_borrar creada', CASE WHEN v_fn THEN '✅' ELSE '❌' END;
  RAISE NOTICE '%  sin permiso para visitantes sin sesión (anon)', CASE WHEN NOT v_anon THEN '✅' ELSE '❌' END;
  RAISE NOTICE '%  con permiso para usuarios con sesión (authenticated)', CASE WHEN v_auth THEN '✅' ELSE '❌' END;
  -- Aviso (no frena): el bloqueo de la orden sólo frena altas simultáneas de pagos/repuestos si las tablas tienen su clave foránea hacia reparaciones.
  RAISE NOTICE '%  reparacion_pagos y reparacion_repuestos con clave foránea a reparaciones (si dice ⚠️, avisar: el bloqueo no cubre altas simultáneas)',
    CASE WHEN (SELECT count(DISTINCT conrelid) FROM pg_constraint WHERE contype = 'f' AND confrelid = 'public.reparaciones'::regclass
               AND conrelid IN ('public.reparacion_pagos'::regclass, 'public.reparacion_repuestos'::regclass)) = 2 THEN '✅' ELSE '⚠️' END;
  IF NOT v_fn OR v_anon OR NOT v_auth THEN RAISE EXCEPTION '❌ El script no quedó bien: no se guardó nada.'; END IF;
END $$;

COMMIT;

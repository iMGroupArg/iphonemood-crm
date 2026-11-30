-- ════════════════════════════════════════════════════════════════════════════════════════
--  40_venta_pagos_colegio.sql — cobros por «Transferencia vía Colegio de Ingenieros»
--
--  Cuando un cliente paga por el Colegio, el Colegio se queda una comisión (3,5 % en pesos, 4 % en dólares; se cambian desde
--  CRM → Panel → Cotizaciones). Para el CRM el cliente pagó el BRUTO (la deuda baja por eso) pero a la caja entra el NETO, y la
--  diferencia la absorbe Franco: se resta de la ganancia de la venta. No hay fila en Gastos.
--
--  QUÉ HACE (sólo agrega; nada existente cambia ni se reescribe):
--    · venta_pagos.es_colegio   BOOLEAN  (false por defecto: todos los pagos de hoy quedan como están)
--    · venta_pagos.comision_pct NUMERIC  porcentaje con el que se hizo ESE cobro (un cambio de porcentaje no toca los viejos)
--    · venta_pagos.comision_usd NUMERIC  comisión en dólares (se resta de la ganancia de la venta)
--    · venta_pagos.neto_caja    NUMERIC  lo que entró a la caja, en la moneda de la caja: es lo que se devuelve si se borra el pago
--    · un control: un pago del Colegio TIENE que traer porcentaje (0 a <100), comisión (≥ 0) y neto (≥ 0).
--    · la configuración `colegio_comision` (3,5 / 4) si todavía no existe. No pisa lo que ya hubiera.
--  Idempotente: se puede correr de nuevo. No toca cajas ni ventas existentes.
-- ════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.venta_pagos') IS NULL OR to_regclass('public.configuracion') IS NULL THEN
    RAISE EXCEPTION 'Faltan las tablas venta_pagos o configuracion: este script va sobre la base del CRM.';
  END IF;
END $$;

ALTER TABLE public.venta_pagos ADD COLUMN IF NOT EXISTS es_colegio   BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.venta_pagos ADD COLUMN IF NOT EXISTS comision_pct NUMERIC;
ALTER TABLE public.venta_pagos ADD COLUMN IF NOT EXISTS comision_usd NUMERIC;
ALTER TABLE public.venta_pagos ADD COLUMN IF NOT EXISTS neto_caja    NUMERIC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venta_pagos_colegio_ck' AND conrelid = 'public.venta_pagos'::regclass) THEN
    ALTER TABLE public.venta_pagos ADD CONSTRAINT venta_pagos_colegio_ck CHECK (
      (es_colegio = false AND comision_pct IS NULL AND comision_usd IS NULL AND neto_caja IS NULL)
      OR
      (es_colegio = true AND comision_pct IS NOT NULL AND comision_pct >= 0 AND comision_pct < 100
         AND comision_usd IS NOT NULL AND comision_usd >= 0 AND neto_caja IS NOT NULL AND neto_caja >= 0)
    );
  END IF;
END $$;

-- Porcentajes por defecto (sólo si nunca se cargaron). `valor` es texto: el CRM guarda el JSON como los demás ajustes.
INSERT INTO public.configuracion (clave, valor)
SELECT 'colegio_comision', '{"ars":3.5,"usd":4}'
WHERE NOT EXISTS (SELECT 1 FROM public.configuracion WHERE clave = 'colegio_comision');

-- ── Verificación ────────────────────────────────────────────────────────────────────────
DO $$
DECLARE v_cols INT; v_ck BOOLEAN; v_cfg BOOLEAN; v_viejos INT;
BEGIN
  SELECT count(*) INTO v_cols FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'venta_pagos' AND column_name IN ('es_colegio','comision_pct','comision_usd','neto_caja');
  SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venta_pagos_colegio_ck') INTO v_ck;
  SELECT EXISTS (SELECT 1 FROM public.configuracion WHERE clave = 'colegio_comision') INTO v_cfg;
  SELECT count(*) INTO v_viejos FROM public.venta_pagos WHERE es_colegio;
  RAISE NOTICE '%  columnas nuevas en venta_pagos: % de 4', CASE WHEN v_cols = 4 THEN '✅' ELSE '❌' END, v_cols;
  RAISE NOTICE '%  control de datos del Colegio', CASE WHEN v_ck THEN '✅' ELSE '❌' END;
  RAISE NOTICE '%  porcentajes guardados en configuracion', CASE WHEN v_cfg THEN '✅' ELSE '❌' END;
  RAISE NOTICE '%  ningún pago existente quedó marcado como Colegio (hay %)', CASE WHEN v_viejos = 0 THEN '✅' ELSE 'ℹ️' END, v_viejos;
  IF v_cols <> 4 OR NOT v_ck OR NOT v_cfg THEN RAISE EXCEPTION '❌ El script no quedó completo: no se guardó nada.'; END IF;
END $$;

COMMIT;

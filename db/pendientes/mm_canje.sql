-- ============================================================================
--  mm_canje — Mood Manager ↔ CRM: primera escritura comercial. Plan Canje manual (C6) con lo mínimo de la
--             configuración del canje (C14) y de la clasificación del estado del usado (C16)
--
--  PENDIENTE DE CORRER (script 45). DESPUÉS del 44 (mm_base.sql) y del 6 (catalogo_modelos_publico). Idempotente.
--  Contrato 1.2 §5, §6, §6.1, §6.2, §7, §8.3. Correrlo con el rol postgres (SQL Editor de Supabase).
--
--  QUÉ CREA
--    · C16 (mínimo): los catálogos estado_usado_estetico / estado_usado_funcional (la misma lista que Mood Manager) y la
--      columna stock.estado_funcional (nullable: los usados históricos quedan como están, sin valores inventados).
--      La obligación de cargarla al ingresar un usado (validación del alta en el CRM web) va en el script de C16 completo.
--    · C14 (mínimo): canje_configuracion (una fila por marca, con versión; al inicio 75 % y 30 días, decisión de Angel) +
--      canje_configuracion_historial, y canje_configuracion_cambiar() para un admin comercial desde el CRM web, que en la
--      MISMA transacción anula las autorizaciones pedidas o aprobadas de versiones de canje todavía no usadas (§6.1).
--      (Los presupuestos en borrador que pasan a desactualizado se suman con C8, cuando exista la tabla.)
--    · C6: canjes + canje_versiones (cada cambio es una versión nueva con motivo; nada se borra) + autorizaciones
--      (registro central; aquí solo se PIDEN; resolver es C7). Funciones de entrada: mm_configuracion_canje,
--      mm_canje_registrar, mm_canje_revalorar, mm_canjes_listar.
--
--  REGLAS (cada una la verifica tests/sql/mm_canje.sql.test.mjs)
--    · Valor manual del vendedor (USD o ARS, hasta 2 decimales). Sin mínimo ni máximo comercial (decisión 26).
--    · Referencia: la calcula SOLO la base. Último precio de venta (USD) de un iPhone USADO (estado_producto distinto de
--      'Nuevo / Sellado', como en el script 8) que coincide EXACTAMENTE en modelo, capacidad, estado estético, estado
--      funcional y batería, en una venta no anulada, línea no regalada, con precio > 0, dentro de los días configurados.
--      Sin rangos ni tolerancias. Un usado vendido sin estado registrado nunca es referencia.
--    · Sin referencia: 'nunca_vendido' | 'referencia_vencida' (con la fecha de la última) | 'estado_sin_registrar' (hay
--      ventas de ese modelo y capacidad sin un estado verificable y ninguna igual). Valoración libre, aceptada.
--    · Control en enteros: valor × 100 > umbral × referencia, los dos en CENTAVOS DE PESO ENTEROS: USD × ref_blue
--      redondeado al centavo (mitad hacia arriba) ANTES de comparar → pendiente (se pide autorización); exactamente el
--      umbral → aceptada. El porcentaje es solo para mostrar (1 decimal).
--    · Qué ventas cuentan (un solo criterio para la referencia y para "estado sin registrar", mm__ventas_usadas):
--      iPhone, no 'Nuevo / Sellado', venta no anulada, línea no regalada, precio > 0, con fecha y no posterior a mañana
--      (la misma tolerancia de zona horaria que el script 8). La más reciente por fecha de venta, después por hora de
--      carga de la venta (ventas.creado_en) y por último por id. Un pedido 'Nuevo / Sellado' nunca tiene referencia.
--      El estado sale SOLO de la foto de lo vendido (script 47); sin el 47 no hay referencia (nunca el stock de hoy).
--    · Sin cotización ref_blue: rechazo DEFINITIVO y guardado (503 NO_DISPONIBLE): repetir devuelve lo mismo, aunque
--      la cotización ya esté cargada (la persona confirma de nuevo con otra operación).
--    · El pedido nunca trae referencia, sinReferencia ni porcentaje (CAMPO_NO_PERMITIDO). Estado fuera de la lista →
--      ESTADO_INVALIDO. Un canje es de su conversación y de su marca. Una versión nueva anula la autorización anterior.
--    · Cada canje guarda el umbral, los días y la versión de configuración que usó, y la cotización con que se pasó a pesos.
--    · Todas las escrituras usan el registro de operaciones del script 44 (primer paso, mismo resultado al repetir).
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'Correr este archivo con el rol postgres (SQL Editor de Supabase): % no saltea RLS', current_user;
  END IF;
  IF to_regprocedure('public.mm__operacion_admitir(public.comercial_usuarios, uuid, text, text, text)') IS NULL THEN
    RAISE EXCEPTION 'Falta el script 44 (mm_base.sql): correrlo ANTES de este archivo';
  END IF;
  IF to_regclass('public.catalogo_modelos_publico') IS NULL THEN
    RAISE EXCEPTION 'Falta catalogo_modelos_publico.sql (script 6): correrlo ANTES de este archivo';
  END IF;
  IF to_regclass('public.stock') IS NULL OR to_regclass('public.ventas') IS NULL OR to_regclass('public.venta_items') IS NULL OR to_regclass('public.configuracion') IS NULL THEN
    RAISE EXCEPTION 'Faltan las tablas stock, ventas, venta_items o configuracion';
  END IF;
END $$;

-- ── 1 · C16 (mínimo): clasificación del estado del usado ─────────────────────
CREATE TABLE IF NOT EXISTS public.estado_usado_estetico (valor TEXT PRIMARY KEY, orden INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS public.estado_usado_funcional (valor TEXT PRIMARY KEY, orden INTEGER NOT NULL);
INSERT INTO public.estado_usado_estetico (valor, orden) VALUES
  ('Nuevo / Sellado', 1), ('Excelente', 2), ('Muy bueno', 3), ('Bueno', 4), ('Con detalles', 5)
ON CONFLICT (valor) DO UPDATE SET orden = EXCLUDED.orden;
INSERT INTO public.estado_usado_funcional (valor, orden) VALUES ('Funciona todo', 1), ('Con fallas', 2)
ON CONFLICT (valor) DO UPDATE SET orden = EXCLUDED.orden;
ALTER TABLE public.estado_usado_estetico ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.estado_usado_funcional ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.estado_usado_estetico, public.estado_usado_funcional FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.estado_usado_estetico, public.estado_usado_funcional TO authenticated;     -- el CRM web arma las listas
DROP POLICY IF EXISTS estado_usado_estetico_leer ON public.estado_usado_estetico;
CREATE POLICY estado_usado_estetico_leer ON public.estado_usado_estetico FOR SELECT TO authenticated USING (public.is_authorized_user());
DROP POLICY IF EXISTS estado_usado_funcional_leer ON public.estado_usado_funcional;
CREATE POLICY estado_usado_funcional_leer ON public.estado_usado_funcional FOR SELECT TO authenticated USING (public.is_authorized_user());

-- Columna nueva, vacía en todo lo existente (los históricos no se completan con valores supuestos).
ALTER TABLE public.stock ADD COLUMN IF NOT EXISTS estado_funcional TEXT NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_estado_funcional_fk') THEN
    ALTER TABLE public.stock ADD CONSTRAINT stock_estado_funcional_fk FOREIGN KEY (estado_funcional) REFERENCES public.estado_usado_funcional(valor);
  END IF;
END $$;

-- ── 2 · C14 (mínimo): configuración del Plan Canje, con versiones e historial ──
CREATE TABLE IF NOT EXISTS public.canje_configuracion (
  marca             TEXT PRIMARY KEY,
  umbral_porcentaje INTEGER NOT NULL,
  dias_referencia   INTEGER NOT NULL,
  version           INTEGER NOT NULL,
  actualizada_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizada_por   TEXT NOT NULL,
  CONSTRAINT canje_configuracion_marca_ck  CHECK (marca IN ('im', 'parfum')),
  CONSTRAINT canje_configuracion_umbral_ck CHECK (umbral_porcentaje BETWEEN 1 AND 100),
  CONSTRAINT canje_configuracion_dias_ck   CHECK (dias_referencia BETWEEN 1 AND 3650),
  CONSTRAINT canje_configuracion_version_ck CHECK (version >= 1)
);
CREATE TABLE IF NOT EXISTS public.canje_configuracion_historial (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  marca            TEXT NOT NULL,
  version          INTEGER NOT NULL,
  umbral_anterior  INTEGER NULL,
  umbral_nuevo     INTEGER NOT NULL,
  dias_anterior    INTEGER NULL,
  dias_nuevo       INTEGER NOT NULL,
  por              TEXT NOT NULL,
  en               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (marca, version)
);
ALTER TABLE public.canje_configuracion ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.canje_configuracion_historial ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.canje_configuracion, public.canje_configuracion_historial FROM PUBLIC, anon, authenticated;
-- Valores iniciales (decisión de Angel, 12/12): 75 % y 30 días, solo iPhone Mood (0.3.0 no tiene canje en iM Parfum).
INSERT INTO public.canje_configuracion (marca, umbral_porcentaje, dias_referencia, version, actualizada_por)
VALUES ('im', 75, 30, 1, 'carga inicial') ON CONFLICT (marca) DO NOTHING;
INSERT INTO public.canje_configuracion_historial (marca, version, umbral_anterior, umbral_nuevo, dias_anterior, dias_nuevo, por)
SELECT marca, version, NULL, umbral_porcentaje, NULL, dias_referencia, actualizada_por FROM public.canje_configuracion WHERE marca = 'im'
ON CONFLICT (marca, version) DO NOTHING;

-- ── 3 · C6: canjes, versiones y autorizaciones ───────────────────────────────
CREATE TABLE IF NOT EXISTS public.canjes (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  marca            TEXT NOT NULL CHECK (marca IN ('im', 'parfum')),
  conversacion_ref TEXT NOT NULL REFERENCES public.mm_conversaciones(ref),
  vendedor_id      BIGINT NOT NULL REFERENCES public.comercial_usuarios(id),
  version_actual   INTEGER NOT NULL CHECK (version_actual >= 1),
  creado_en        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS canjes_conversacion_idx ON public.canjes (conversacion_ref, creado_en DESC);

CREATE TABLE IF NOT EXISTS public.canje_versiones (
  canje_id              UUID NOT NULL REFERENCES public.canjes(id),
  version               INTEGER NOT NULL CHECK (version >= 1),
  modelo                TEXT NOT NULL,
  capacidad             TEXT NOT NULL,
  estado_estetico       TEXT NOT NULL REFERENCES public.estado_usado_estetico(valor),
  estado_funcional      TEXT NOT NULL REFERENCES public.estado_usado_funcional(valor),
  bateria               INTEGER NOT NULL CHECK (bateria BETWEEN 1 AND 100),
  valor_centavos        BIGINT NOT NULL CHECK (valor_centavos > 0),
  moneda                TEXT NOT NULL CHECK (moneda IN ('USD', 'ARS')),
  observaciones         TEXT NOT NULL DEFAULT '' CHECK (length(observaciones) <= 500),
  motivo                TEXT NOT NULL DEFAULT '' CHECK (length(motivo) <= 200),
  estado                TEXT NOT NULL CHECK (estado IN ('aceptada', 'pendiente', 'autorizada', 'rechazada')),
  referencia_usd_cent   BIGINT NULL CHECK (referencia_usd_cent > 0),
  referencia_fecha      DATE NULL,
  sin_referencia_motivo TEXT NULL CHECK (sin_referencia_motivo IN ('nunca_vendido', 'referencia_vencida', 'estado_sin_registrar')),
  ultima_venta          DATE NULL,
  porcentaje            NUMERIC NULL,
  umbral                INTEGER NOT NULL,
  dias_referencia       INTEGER NOT NULL,
  config_version        INTEGER NOT NULL,
  cotizacion            NUMERIC NOT NULL CHECK (cotizacion > 0),         -- la ref_blue con que se pasó a pesos
  valor_pesos_centavos  NUMERIC NOT NULL CHECK (valor_pesos_centavos > 0 AND valor_pesos_centavos = trunc(valor_pesos_centavos)),
  presupuesto_id        UUID NULL,                                        -- C8: el ÚNICO presupuesto que la usa
  por                   BIGINT NOT NULL REFERENCES public.comercial_usuarios(id),
  en                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (canje_id, version),
  CONSTRAINT canje_versiones_ref_ck CHECK ((referencia_usd_cent IS NULL) = (referencia_fecha IS NULL)
                                           AND ((referencia_usd_cent IS NULL) <> (sin_referencia_motivo IS NULL))
                                           AND (referencia_usd_cent IS NOT NULL OR porcentaje IS NULL))
);
-- Actualización de una base donde ya corrió una versión anterior (porcentaje NUMERIC(8,1), pesos sin control de enteros).
ALTER TABLE public.canje_versiones ALTER COLUMN porcentaje TYPE NUMERIC, ALTER COLUMN valor_pesos_centavos TYPE NUMERIC;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'canje_versiones_pesos_ck') THEN
    ALTER TABLE public.canje_versiones ADD CONSTRAINT canje_versiones_pesos_ck CHECK (valor_pesos_centavos = trunc(valor_pesos_centavos));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.autorizaciones (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo             TEXT NOT NULL CHECK (tipo IN ('canje_sobre_umbral')),
  estado           TEXT NOT NULL CHECK (estado IN ('pedida', 'aprobada', 'rechazada', 'anulada', 'consumida')),
  objeto_tipo      TEXT NOT NULL CHECK (objeto_tipo IN ('canje')),
  objeto_id        UUID NOT NULL,
  objeto_version   INTEGER NOT NULL,
  huella           TEXT NOT NULL CHECK (huella ~ '^[0-9a-f]{64}$'),      -- huella de TODAS las condiciones autorizadas
  condiciones      JSONB NOT NULL,
  marca            TEXT NOT NULL CHECK (marca IN ('im', 'parfum')),
  conversacion_ref TEXT NOT NULL,
  pedida_por       BIGINT NOT NULL REFERENCES public.comercial_usuarios(id),
  pedida_en        TIMESTAMPTZ NOT NULL DEFAULT now(),
  resuelta_por     BIGINT NULL REFERENCES public.comercial_usuarios(id),
  resuelta_en      TIMESTAMPTZ NULL,
  canal            TEXT NULL CHECK (canal IN ('mood_manager', 'crm_web')),
  nota             TEXT NOT NULL DEFAULT '' CHECK (length(nota) <= 500),
  anulada_motivo   TEXT NULL,
  FOREIGN KEY (objeto_id, objeto_version) REFERENCES public.canje_versiones(canje_id, version)
);
-- Una sola autorización viva por versión de canje (sin herencia ni reuso).
CREATE UNIQUE INDEX IF NOT EXISTS autorizaciones_viva_uq ON public.autorizaciones (objeto_tipo, objeto_id, objeto_version)
  WHERE estado IN ('pedida', 'aprobada', 'consumida');

ALTER TABLE public.canjes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.canje_versiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autorizaciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.canjes, public.canje_versiones, public.autorizaciones FROM PUBLIC, anon, authenticated;

-- Nada se borra: ni canjes, ni versiones, ni autorizaciones (trazabilidad habitual, §6). Las versiones no se editan
-- salvo su estado (por una autorización) y su presupuesto (C8).
CREATE OR REPLACE FUNCTION public.mm_canje__no_borrar() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN RAISE EXCEPTION 'Los canjes, sus versiones y las autorizaciones no se borran (contrato §6)'; END $$;
DROP TRIGGER IF EXISTS canjes_no_borrar_tg ON public.canjes;
CREATE TRIGGER canjes_no_borrar_tg BEFORE DELETE ON public.canjes FOR EACH ROW EXECUTE FUNCTION public.mm_canje__no_borrar();
DROP TRIGGER IF EXISTS canje_versiones_no_borrar_tg ON public.canje_versiones;
CREATE TRIGGER canje_versiones_no_borrar_tg BEFORE DELETE ON public.canje_versiones FOR EACH ROW EXECUTE FUNCTION public.mm_canje__no_borrar();
DROP TRIGGER IF EXISTS autorizaciones_no_borrar_tg ON public.autorizaciones;
CREATE TRIGGER autorizaciones_no_borrar_tg BEFORE DELETE ON public.autorizaciones FOR EACH ROW EXECUTE FUNCTION public.mm_canje__no_borrar();

CREATE OR REPLACE FUNCTION public.mm_canje__version_fija() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - 'estado' - 'presupuesto_id') IS DISTINCT FROM (to_jsonb(OLD) - 'estado' - 'presupuesto_id') THEN
    RAISE EXCEPTION 'Una versión de canje no se edita: se crea una versión nueva con motivo';
  END IF;
  IF OLD.presupuesto_id IS NOT NULL AND NEW.presupuesto_id IS DISTINCT FROM OLD.presupuesto_id THEN
    RAISE EXCEPTION 'CANJE_EN_OTRO_PRESUPUESTO';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS canje_versiones_fija_tg ON public.canje_versiones;
CREATE TRIGGER canje_versiones_fija_tg BEFORE UPDATE ON public.canje_versiones FOR EACH ROW EXECUTE FUNCTION public.mm_canje__version_fija();

-- ── 4 · Ayudantes ────────────────────────────────────────────────────────────
-- La ref_blue vigente (configuracion.ref_blue), o NULL si no hay una cotización positiva válida. Sin cotización, la
-- escritura termina con un rechazo DEFINITIVO y guardado (503 NO_DISPONIBLE): un pedido idéntico demorado no puede
-- ejecutarse después con otra cotización (revisión de Codex, ronda 16).
CREATE OR REPLACE FUNCTION public.mm__ref_blue() RETURNS NUMERIC
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_txt TEXT; v NUMERIC;
BEGIN
  SELECT valor INTO v_txt FROM public.configuracion WHERE clave = 'ref_blue';
  IF v_txt IS NULL OR btrim(v_txt) !~ '^[0-9]{1,9}(\.[0-9]{1,8})?$' THEN RETURN NULL; END IF;
  v := btrim(v_txt)::NUMERIC;
  IF v < 1 THEN RETURN NULL; END IF;     -- menos de $ 1 por dólar no es una cotización (y volvería cero una referencia chica)
  RETURN v;
END $$;

-- Las ventas de iPhones USADOS de un modelo y capacidad. ANTES del 47 no hay foto de lo vendido: el estado del stock de
-- hoy no prueba cómo estaba el equipo al venderse (decisión 2.3), así que esta versión NUNCA da estado: sin el 47 no hay
-- referencia ("estado_sin_registrar") y todo canje se valora libre. UN SOLO criterio para la referencia y para "estado sin registrar".
-- Si el script 47 ya está (venta_items tiene la foto de lo vendido), la referencia es la suya, que lee la foto: volver a
-- correr este script NO la reemplaza por la lectura en vivo del stock (revisión de Codex, bloque C).
DO $do$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'venta_items' AND column_name = 'vendido_foto_en') THEN
    RETURN;
  END IF;
  EXECUTE $f$
CREATE OR REPLACE FUNCTION public.mm__ventas_usadas(p_modelo TEXT, p_capacidad TEXT)
RETURNS TABLE (precio_cent BIGINT, fecha DATE, cargada TIMESTAMPTZ, venta_id BIGINT, item_id BIGINT, estetico TEXT, funcional TEXT, bateria INTEGER)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $q$
  SELECT round(vi.precio_usd * 100)::BIGINT, v.fecha_venta, v.creado_en, v.id, vi.id, NULL::TEXT, NULL::TEXT, NULL::INTEGER
    FROM public.venta_items vi
    JOIN public.ventas v ON v.id = vi.venta_id
    JOIN public.stock  s ON s.id = vi.stock_id
   WHERE lower(COALESCE(s.categoria, '')) = 'iphone'
     AND s.estado_producto IS DISTINCT FROM 'Nuevo / Sellado'
     AND s.modelo = p_modelo AND s.storage = p_capacidad
     AND v.estado IS DISTINCT FROM 'anulada'
     AND COALESCE(vi.es_regalo, FALSE) = FALSE
     AND vi.precio_usd > 0
     AND v.fecha_venta IS NOT NULL AND v.fecha_venta <= CURRENT_DATE + 1
$q$$f$;
END $do$;

-- Valida el equipo y el valor de un pedido de canje. Devuelve NULL si está bien o el error (status + cuerpo, sin operacionId).
CREATE OR REPLACE FUNCTION public.mm__canje_validar(p_cuerpo JSONB, p_claves TEXT[]) RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e JSONB := p_cuerpo -> 'equipo';
  v_valor TEXT := p_cuerpo ->> 'valor';
BEGIN
  IF p_cuerpo ? 'referencia' OR p_cuerpo ? 'sinReferencia' OR p_cuerpo ? 'porcentaje' THEN
    RETURN public.mm__error(400, 'CAMPO_NO_PERMITIDO', 'La referencia la calcula el CRM.');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_cuerpo) k WHERE k <> ALL (p_claves)) THEN
    RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'El pedido trae datos que no corresponden.');
  END IF;
  IF jsonb_typeof(e) IS DISTINCT FROM 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(e) k WHERE k NOT IN ('modelo', 'capacidad', 'estadoEstetico', 'estadoFuncional', 'bateria')) THEN
    RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Faltan los datos del equipo.');
  END IF;
  IF jsonb_typeof(e -> 'modelo') IS DISTINCT FROM 'string' OR jsonb_typeof(e -> 'capacidad') IS DISTINCT FROM 'string'
     OR NOT EXISTS (SELECT 1 FROM public.catalogo_modelos_publico c WHERE c.modelo = e ->> 'modelo' AND (e ->> 'capacidad') = ANY (c.capacidades)) THEN
    RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Elegí un modelo y una capacidad de la lista.');
  END IF;
  IF jsonb_typeof(e -> 'estadoEstetico') IS DISTINCT FROM 'string' OR jsonb_typeof(e -> 'estadoFuncional') IS DISTINCT FROM 'string'
     OR NOT EXISTS (SELECT 1 FROM public.estado_usado_estetico WHERE valor = e ->> 'estadoEstetico')
     OR NOT EXISTS (SELECT 1 FROM public.estado_usado_funcional WHERE valor = e ->> 'estadoFuncional') THEN
    RETURN public.mm__error(400, 'ESTADO_INVALIDO', 'Elegí el estado del equipo de la lista.');
  END IF;
  IF jsonb_typeof(e -> 'bateria') IS DISTINCT FROM 'number' OR (e ->> 'bateria') !~ '^[0-9]{1,3}$' OR (e ->> 'bateria')::INTEGER NOT BETWEEN 1 AND 100 THEN
    RETURN public.mm__error(400, 'ESTADO_INVALIDO', 'La batería va de 1 a 100 (entero).');
  END IF;
  -- Valor: número positivo con hasta 2 decimales (límite técnico de tamaño, no comercial).
  IF jsonb_typeof(p_cuerpo -> 'valor') IS DISTINCT FROM 'number' OR v_valor !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' OR v_valor::NUMERIC <= 0 THEN
    RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Poné el valor del canje (hasta 2 decimales).');
  END IF;
  IF (p_cuerpo ->> 'moneda') IS NULL OR (p_cuerpo ->> 'moneda') NOT IN ('USD', 'ARS') OR jsonb_typeof(p_cuerpo -> 'moneda') <> 'string' THEN
    RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Elegí la moneda.');
  END IF;
  IF p_cuerpo ? 'observaciones' AND jsonb_typeof(p_cuerpo -> 'observaciones') <> 'null'
     AND (jsonb_typeof(p_cuerpo -> 'observaciones') <> 'string' OR length(p_cuerpo ->> 'observaciones') > 500) THEN
    RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Las observaciones van hasta 500 caracteres.');
  END IF;
  RETURN NULL;
END $$;

-- Evalúa una versión: referencia (solo la base), control con el umbral vigente, todo en centavos y en enteros.
-- Devuelve las columnas de la evaluación como JSONB.
CREATE OR REPLACE FUNCTION public.mm__canje_evaluar(p_cuerpo JSONB, cfg public.canje_configuracion, p_dolar NUMERIC) RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e JSONB := p_cuerpo -> 'equipo';
  v_valor_cent BIGINT := round((p_cuerpo ->> 'valor')::NUMERIC * 100);
  -- Centavos de peso ENTEROS pero en NUMERIC: con 12 dígitos de valor y 9 de cotización, un BIGINT se desbordaría (ronda 17).
  v_pesos_cent NUMERIC;
  v_ref_cent BIGINT; v_ref_fecha DATE; v_ultima DATE;
  v_ref_pesos_cent NUMERIC;
  v_motivo TEXT; v_estado TEXT; v_pct NUMERIC;
BEGIN
  -- Centavos de peso ENTEROS: USD × cotización redondeado al centavo (round de NUMERIC: mitad hacia arriba).
  v_pesos_cent := CASE WHEN p_cuerpo ->> 'moneda' = 'USD' THEN round(v_valor_cent * p_dolar) ELSE v_valor_cent END;
  -- La última venta válida de un usado IGUAL (cualquier fecha), para distinguir "vencida" de "nunca vendido".
  -- Un pedido 'Nuevo / Sellado' nunca tiene referencia (la referencia es de usados).
  IF e ->> 'estadoEstetico' <> 'Nuevo / Sellado' THEN
    SELECT x.precio_cent, x.fecha INTO v_ref_cent, v_ref_fecha
      FROM public.mm__ventas_usadas(e ->> 'modelo', e ->> 'capacidad') x
     WHERE x.estetico = e ->> 'estadoEstetico' AND x.funcional = e ->> 'estadoFuncional' AND x.bateria = (e ->> 'bateria')::INTEGER
     ORDER BY x.fecha DESC, x.cargada DESC NULLS LAST, x.venta_id DESC, x.item_id DESC
     LIMIT 1;
  END IF;

  IF v_ref_cent IS NULL THEN
    -- ¿Hay ventas de ese modelo y capacidad (MISMO universo) sin el estado verificable? Entonces lo cierto es que falta
    -- evidencia (pudo venderse uno igual), no que nunca se vendió (revisión integral de Codex).
    IF e ->> 'estadoEstetico' <> 'Nuevo / Sellado'
       AND EXISTS (SELECT 1 FROM public.mm__ventas_usadas(e ->> 'modelo', e ->> 'capacidad') x
                    WHERE x.estetico IS NULL OR x.funcional IS NULL OR x.bateria IS NULL) THEN
      v_motivo := 'estado_sin_registrar';
    ELSE
      v_motivo := 'nunca_vendido';
    END IF;
    v_estado := 'aceptada';
  ELSIF v_ref_fecha < CURRENT_DATE - cfg.dias_referencia THEN
    v_motivo := 'referencia_vencida'; v_ultima := v_ref_fecha; v_ref_cent := NULL; v_ref_fecha := NULL;
    v_estado := 'aceptada';
  ELSE
    v_ref_pesos_cent := round(v_ref_cent * p_dolar);           -- ≥ 1: referencia > 0 y cotización ≥ 1
    -- Control en ENTEROS: justo en el umbral es aceptada.
    v_estado := CASE WHEN v_pesos_cent * 100 > cfg.umbral_porcentaje * v_ref_pesos_cent THEN 'pendiente' ELSE 'aceptada' END;
    v_pct := round(v_pesos_cent * 100 / NULLIF(v_ref_pesos_cent, 0), 1);     -- solo para mostrar (división NO entera)
  END IF;

  RETURN jsonb_build_object('estado', v_estado, 'valor_centavos', v_valor_cent, 'valor_pesos_centavos', v_pesos_cent,
    'referencia_usd_cent', v_ref_cent, 'referencia_fecha', v_ref_fecha, 'sin_referencia_motivo', v_motivo, 'ultima_venta', v_ultima,
    'porcentaje', v_pct, 'umbral', cfg.umbral_porcentaje, 'dias_referencia', cfg.dias_referencia, 'config_version', cfg.version, 'cotizacion', p_dolar);
END $$;

-- Crea la versión evaluada (y su pedido de autorización si queda pendiente). Devuelve la versión creada.
CREATE OR REPLACE FUNCTION public.mm__canje_nueva_version(c public.canjes, p_version INTEGER, p_cuerpo JSONB, p_ev JSONB, p_motivo TEXT, u public.comercial_usuarios)
RETURNS public.canje_versiones
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e JSONB := p_cuerpo -> 'equipo';
  v public.canje_versiones;
  v_cond JSONB;
BEGIN
  INSERT INTO public.canje_versiones (canje_id, version, modelo, capacidad, estado_estetico, estado_funcional, bateria, valor_centavos, moneda,
      observaciones, motivo, estado, referencia_usd_cent, referencia_fecha, sin_referencia_motivo, ultima_venta, porcentaje, umbral, dias_referencia,
      config_version, cotizacion, valor_pesos_centavos, por)
  VALUES (c.id, p_version, e ->> 'modelo', e ->> 'capacidad', e ->> 'estadoEstetico', e ->> 'estadoFuncional', (e ->> 'bateria')::INTEGER,
      (p_ev ->> 'valor_centavos')::BIGINT, p_cuerpo ->> 'moneda', COALESCE(p_cuerpo ->> 'observaciones', ''), COALESCE(p_motivo, ''), p_ev ->> 'estado',
      (p_ev ->> 'referencia_usd_cent')::BIGINT, (p_ev ->> 'referencia_fecha')::DATE, p_ev ->> 'sin_referencia_motivo', (p_ev ->> 'ultima_venta')::DATE,
      (p_ev ->> 'porcentaje')::NUMERIC, (p_ev ->> 'umbral')::INTEGER, (p_ev ->> 'dias_referencia')::INTEGER, (p_ev ->> 'config_version')::INTEGER,
      (p_ev ->> 'cotizacion')::NUMERIC, (p_ev ->> 'valor_pesos_centavos')::NUMERIC, u.id)
  RETURNING * INTO v;
  IF v.estado = 'pendiente' THEN
    -- Las condiciones que se autorizan, completas: una huella sobre TODAS (equipo, valor, moneda, referencia, umbral, configuración).
    v_cond := jsonb_build_object('canje', c.id, 'version', v.version, 'equipo', jsonb_build_object('modelo', v.modelo, 'capacidad', v.capacidad,
                'estadoEstetico', v.estado_estetico, 'estadoFuncional', v.estado_funcional, 'bateria', v.bateria),
                'valor_centavos', v.valor_centavos, 'moneda', v.moneda, 'referencia_usd_cent', v.referencia_usd_cent, 'referencia_fecha', v.referencia_fecha,
                'porcentaje', v.porcentaje, 'umbral', v.umbral, 'dias_referencia', v.dias_referencia, 'config_version', v.config_version, 'cotizacion', v.cotizacion);
    INSERT INTO public.autorizaciones (tipo, estado, objeto_tipo, objeto_id, objeto_version, huella, condiciones, marca, conversacion_ref, pedida_por)
    VALUES ('canje_sobre_umbral', 'pedida', 'canje', c.id, v.version, encode(extensions.digest(v_cond::text, 'sha256'), 'hex'), v_cond, c.marca, c.conversacion_ref, u.id);
  END IF;
  RETURN v;
END $$;

-- Lo que ve Mood Manager de un canje (§8.3). Nunca quién autorizó ni datos de la venta de referencia (solo precio y fecha).
-- usadoEn: el número del presupuesto que ya usa esta versión, SOLO si es del mismo vendedor que el canje (quien ve el
-- canje es su dueño o un admin; los dos ven ese presupuesto). Si es de otro (un admin usó el canje de un vendedor), dice
-- "otro" sin el número. Se lee recién cuando existe la tabla (script 49); antes, siempre vacío.
CREATE OR REPLACE FUNCTION public.mm__canje_publico(c public.canjes, v public.canje_versiones) RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a public.autorizaciones; v_usado TEXT;
BEGIN
  SELECT * INTO a FROM public.autorizaciones WHERE objeto_tipo = 'canje' AND objeto_id = c.id AND objeto_version = v.version ORDER BY pedida_en DESC, id DESC LIMIT 1;
  IF v.presupuesto_id IS NOT NULL AND to_regclass('public.mm_presupuestos') IS NOT NULL THEN
    EXECUTE 'SELECT numero::TEXT FROM public.mm_presupuestos WHERE id = $1 AND conversacion_ref = $2 AND vendedor_id = $3' INTO v_usado USING v.presupuesto_id, c.conversacion_ref, c.vendedor_id;
    v_usado := COALESCE(v_usado, 'otro');
  END IF;
  RETURN jsonb_build_object(
    'id', c.id, 'version', v.version, 'estado', v.estado,
    'equipo', jsonb_build_object('modelo', v.modelo, 'capacidad', v.capacidad, 'estadoEstetico', v.estado_estetico, 'estadoFuncional', v.estado_funcional, 'bateria', v.bateria),
    'valor', v.valor_centavos / 100.0, 'moneda', v.moneda, 'observaciones', v.observaciones,
    'referencia', CASE WHEN v.referencia_usd_cent IS NULL THEN NULL ELSE jsonb_build_object('valor', v.referencia_usd_cent / 100.0, 'fecha', to_char(v.referencia_fecha, 'YYYY-MM-DD')) END,
    'sinReferencia', CASE WHEN v.sin_referencia_motivo IS NULL THEN NULL ELSE jsonb_build_object('motivo', v.sin_referencia_motivo, 'ultimaVenta', to_char(v.ultima_venta, 'YYYY-MM-DD')) END,
    'porcentaje', v.porcentaje, 'umbral', v.umbral, 'diasReferencia', v.dias_referencia, 'configVersion', v.config_version,
    'usadoEn', v_usado,
    'autorizacion', CASE WHEN a.id IS NULL THEN NULL ELSE jsonb_build_object('id', a.id, 'estado', a.estado) END);
END $$;

-- Termina una operación sobre un canje YA autorizado para el actor (también un rechazo: CANJE_CAMBIADO, datos inválidos…),
-- atándola al canje: repetirla o reconciliarla exige el alcance vigente sobre ESE canje (ronda 17).
CREATE OR REPLACE FUNCTION public.mm__canje_terminar(u public.comercial_usuarios, p_operacion_id UUID, c public.canjes, p_respuesta JSONB) RETURNS JSONB
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.mm__operacion_terminar(u, p_operacion_id, p_respuesta, 'canje', c.id::text, c.conversacion_ref)
$$;

-- Alcance VIGENTE sobre un canje (gancho del script 44, §7.3): de una marca del actor y, para un vendedor, suyo.
-- Lo usan la repetición de una operación y la reconciliación, también sobre una lápida.
-- Un presupuesto (bloque D, script 49) lo decide mm__presupuesto_visible, SOLO si ya existe: el orden de los scripts no importa.
CREATE OR REPLACE FUNCTION public.mm__objeto_visible(u public.comercial_usuarios, p_objeto_tipo TEXT, p_objeto_id TEXT, p_conversacion_ref TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_objeto_tipo IS NULL THEN RETURN true; END IF;
  IF p_objeto_tipo = 'canje' THEN
    RETURN EXISTS (SELECT 1 FROM public.canjes c
                    WHERE c.id::text = p_objeto_id AND c.marca = ANY (u.marcas) AND (u.rol = 'admin' OR c.vendedor_id = u.id)
                      AND (p_conversacion_ref IS NULL OR c.conversacion_ref = p_conversacion_ref));
  END IF;
  IF p_objeto_tipo = 'presupuesto' AND to_regprocedure('public.mm__presupuesto_visible(public.comercial_usuarios, text, text)') IS NOT NULL THEN
    RETURN public.mm__presupuesto_visible(u, p_objeto_id, p_conversacion_ref);
  END IF;
  RETURN false;
END $$;

-- Gancho de C8: cuando una versión deja de ser la vigente, el presupuesto que la usaba queda desactualizado. Lo hace el
-- script 49 (mm__presupuestos_al_cambiar_canje), SOLO si ya existe: el orden de los scripts no importa.
CREATE OR REPLACE FUNCTION public.mm__canje_al_reemplazar(p_canje UUID, p_version INTEGER) RETURNS VOID
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF to_regprocedure('public.mm__presupuestos_al_cambiar_canje(uuid, integer, text)') IS NOT NULL THEN
    PERFORM public.mm__presupuestos_al_cambiar_canje(p_canje, p_version, 'reemplazada');
  END IF;
END $$;

-- ── 5 · Configuración: lectura (Mood Manager) y cambio (admin, CRM web) ───────
CREATE OR REPLACE FUNCTION public.mm_configuracion_canje(p_secreto TEXT, p_actor JSONB, p_negocio TEXT) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  u public.comercial_usuarios;
  cfg public.canje_configuracion;
  v_marca TEXT := public.mm__marca(p_negocio);
BEGIN
  PERFORM public.mm__entrada(p_secreto, false);
  u := public.mm__actor(p_actor, true);
  IF v_marca IS NULL THEN RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Ese negocio no existe.'); END IF;
  IF NOT v_marca = ANY (u.marcas) THEN RETURN public.mm__error(403, 'MARCA_INCORRECTA', 'No trabajás con esa marca.'); END IF;
  SELECT * INTO cfg FROM public.canje_configuracion WHERE marca = v_marca;
  IF NOT FOUND THEN RETURN public.mm__error(400, 'RUBRO_NO_HABILITADO', 'Por ahora, el Plan Canje es solo de iPhone Mood.'); END IF;
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'configuracion', jsonb_build_object(
    'umbralPorcentaje', cfg.umbral_porcentaje, 'diasReferencia', cfg.dias_referencia, 'version', cfg.version,
    'actualizadaEn', to_char(cfg.actualizada_en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))));
END $$;

-- Cambio desde el CRM web: solo un admin comercial activo con esa marca. p_version_base = la versión que vio (si otro la
-- cambió mientras tanto: CONFIGURACION_CAMBIADA). En la MISMA transacción: historial y revalidación (§6.1).
CREATE OR REPLACE FUNCTION public.canje_configuracion_cambiar(p_marca TEXT, p_umbral INTEGER, p_dias INTEGER, p_version_base INTEGER) RETURNS INTEGER
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  yo public.comercial_usuarios;
  v_email TEXT;
  cfg public.canje_configuracion;
  v_nueva INTEGER;
BEGIN
  -- El admin, por el id de su cuenta y bloqueado hasta el final (una baja simultánea espera; una confirmada antes, frena).
  yo := public.mm__admin_web(p_marca);
  v_email := COALESCE(yo.auth_email, yo.mm_usuario_id);
  IF p_umbral IS NULL OR p_umbral NOT BETWEEN 1 AND 100 OR p_dias IS NULL OR p_dias NOT BETWEEN 1 AND 3650 THEN RAISE EXCEPTION 'DATOS_INVALIDOS'; END IF;
  SELECT * INTO cfg FROM public.canje_configuracion WHERE marca = p_marca FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RUBRO_NO_HABILITADO'; END IF;
  IF cfg.version IS DISTINCT FROM p_version_base THEN RAISE EXCEPTION 'CONFIGURACION_CAMBIADA'; END IF;
  IF cfg.umbral_porcentaje = p_umbral AND cfg.dias_referencia = p_dias THEN RETURN cfg.version; END IF;
  v_nueva := cfg.version + 1;
  UPDATE public.canje_configuracion SET umbral_porcentaje = p_umbral, dias_referencia = p_dias, version = v_nueva,
         actualizada_en = now(), actualizada_por = v_email WHERE marca = p_marca;
  INSERT INTO public.canje_configuracion_historial (marca, version, umbral_anterior, umbral_nuevo, dias_anterior, dias_nuevo, por)
  VALUES (p_marca, v_nueva, cfg.umbral_porcentaje, p_umbral, cfg.dias_referencia, p_dias, v_email);
  -- Primero los presupuestos (script 49, si existe) y DESPUÉS las autorizaciones: el orden común es configuración →
  -- presupuesto → autorizaciones (revisión integral). Un presupuesto que esperaba una autorización evaluada con la
  -- configuración anterior, o uno aceptado que con la nueva la pediría, queda desactualizado.
  IF to_regprocedure('public.mm__presupuestos_al_cambiar_config(text)') IS NOT NULL THEN
    PERFORM public.mm__presupuestos_al_cambiar_config(p_marca);
  END IF;
  -- Revalidación: las autorizaciones pedidas o aprobadas de versiones TODAVÍA NO USADAS en un presupuesto quedan anuladas
  -- (una versión ya usada mantiene la suya: sin retroactividad).
  UPDATE public.autorizaciones a SET estado = 'anulada', anulada_motivo = 'cambio de configuración ' || cfg.version || ' → ' || v_nueva
    FROM public.canje_versiones v
   WHERE a.objeto_tipo = 'canje' AND a.objeto_id = v.canje_id AND a.objeto_version = v.version AND a.marca = p_marca
     AND a.estado IN ('pedida', 'aprobada') AND v.presupuesto_id IS NULL;
  RETURN v_nueva;
END $$;

-- ── 6 · Escrituras de Mood Manager ───────────────────────────────────────────
-- Alta de un canje. p_cuerpo = { conversacion: { ref, canal }, equipo: {…}, valor, moneda, observaciones? } (sin operacionId ni negocio).
-- p_solo_repetir (ronda 19): Mood Manager lo usa SOLO para volver a preguntar por un alta ya confirmada con la referencia
-- anterior del chat (sal cambiada). Si ese id nunca se usó, no se crea NADA: 409 OPERACION_CAMBIADA, sin reclamar la clave.
DROP FUNCTION IF EXISTS public.mm_canje_registrar(TEXT, JSONB, UUID, TEXT, JSONB);
CREATE OR REPLACE FUNCTION public.mm_canje_registrar(p_secreto TEXT, p_actor JSONB, p_operacion_id UUID, p_negocio TEXT, p_cuerpo JSONB, p_solo_repetir BOOLEAN DEFAULT false) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  u public.comercial_usuarios;
  r JSONB; v_err TEXT;
  v_marca TEXT := public.mm__marca(p_negocio);
  cfg public.canje_configuracion;
  c public.canjes; v public.canje_versiones;
  v_ref TEXT := p_cuerpo #>> '{conversacion,ref}';
  v_dolar NUMERIC;
BEGIN
  PERFORM public.mm__entrada(p_secreto, true);
  u := public.mm__actor(p_actor, true);
  -- Solo repetir: sin una fila previa de ese actor con ese id, nada (la clave nunca se borra, así que no hay carrera).
  IF COALESCE(p_solo_repetir, false) AND NOT EXISTS (SELECT 1 FROM public.mm_operaciones WHERE actor_id = u.id AND operacion_id = p_operacion_id) THEN
    RETURN public.mm__error(409, 'OPERACION_CAMBIADA', 'Ese identificador no corresponde a este pedido.', p_operacion_id);
  END IF;
  -- PRIMER PASO: reclamar la operación (§7.2).
  r := public.mm__operacion_admitir(u, p_operacion_id, public.mm__huella(p_negocio, 'POST', 'canjes', p_cuerpo), 'canje_registrar', v_marca);
  IF r IS NOT NULL THEN RETURN r; END IF;

  IF v_marca IS NULL THEN RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(400, 'DATOS_INVALIDOS', 'Ese negocio no existe.')); END IF;
  IF NOT v_marca = ANY (u.marcas) THEN RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(403, 'MARCA_INCORRECTA', 'No trabajás con esa marca.')); END IF;
  -- La configuración vigente, bloqueada para compartir: un cambio simultáneo espera (y la revalidación ve este canje).
  -- Va ANTES de tocar la conversación: una marca sin Plan Canje no registra nada.
  SELECT * INTO cfg FROM public.canje_configuracion WHERE marca = v_marca FOR SHARE;
  IF NOT FOUND THEN RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(400, 'RUBRO_NO_HABILITADO', 'Por ahora, el Plan Canje es solo de iPhone Mood.')); END IF;
  IF jsonb_typeof(p_cuerpo) IS DISTINCT FROM 'object' THEN RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(400, 'DATOS_INVALIDOS', 'Faltan datos.')); END IF;
  r := public.mm__canje_validar(p_cuerpo, ARRAY['conversacion', 'equipo', 'valor', 'moneda', 'observaciones']);
  IF r IS NOT NULL THEN RETURN public.mm__operacion_terminar(u, p_operacion_id, r); END IF;
  IF jsonb_typeof(p_cuerpo -> 'conversacion') IS DISTINCT FROM 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_cuerpo -> 'conversacion') k WHERE k NOT IN ('ref', 'canal')) THEN
    RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(400, 'DATOS_INVALIDOS', 'Ese chat no existe.'));
  END IF;
  -- La cotización ANTES de registrar la conversación: un 503 no deja ninguna conversación nueva (ronda 17).
  v_dolar := public.mm__ref_blue();
  IF v_dolar IS NULL THEN
    RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(503, 'NO_DISPONIBLE', 'Falta la cotización del dólar en el CRM: no se guardó nada. Volvé a confirmar cuando esté cargada.'));
  END IF;
  v_err := public.mm__conversacion(v_ref, p_cuerpo #>> '{conversacion,canal}', v_marca);
  IF v_err IS NOT NULL THEN
    RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(CASE WHEN v_err = 'MARCA_INCORRECTA' THEN 403 ELSE 400 END, v_err,
      CASE WHEN v_err = 'MARCA_INCORRECTA' THEN 'Ese chat es de otra marca.' ELSE 'Ese chat no existe.' END));
  END IF;

  INSERT INTO public.canjes (marca, conversacion_ref, vendedor_id, version_actual) VALUES (v_marca, v_ref, u.id, 1) RETURNING * INTO c;
  v := public.mm__canje_nueva_version(c, 1, p_cuerpo, public.mm__canje_evaluar(p_cuerpo, cfg, v_dolar), '', u);
  RETURN public.mm__operacion_terminar(u, p_operacion_id, jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'canje', public.mm__canje_publico(c, v))),
                                       'canje', c.id::text, c.conversacion_ref);
END $$;

-- Cambio de un canje: versión nueva, evaluada de cero con la configuración vigente. p_cuerpo = { versionBase, equipo, valor,
-- moneda, observaciones?, motivo }. La autorización de la versión anterior queda anulada (sin herencia, también si se baja).
CREATE OR REPLACE FUNCTION public.mm_canje_revalorar(p_secreto TEXT, p_actor JSONB, p_operacion_id UUID, p_negocio TEXT, p_canje_id UUID, p_cuerpo JSONB) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  u public.comercial_usuarios;
  r JSONB;
  v_marca TEXT := public.mm__marca(p_negocio);
  cfg public.canje_configuracion;
  c public.canjes; v public.canje_versiones;
  v_motivo TEXT := btrim(COALESCE(p_cuerpo ->> 'motivo', ''));
  v_dolar NUMERIC;
BEGIN
  PERFORM public.mm__entrada(p_secreto, true);
  u := public.mm__actor(p_actor, true);
  r := public.mm__operacion_admitir(u, p_operacion_id, public.mm__huella(p_negocio, 'PUT', 'canjes/' || COALESCE(p_canje_id::text, ''), p_cuerpo), 'canje_revalorar', v_marca);
  IF r IS NOT NULL THEN RETURN r; END IF;

  IF v_marca IS NULL THEN RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(400, 'DATOS_INVALIDOS', 'Ese negocio no existe.')); END IF;
  -- El canje, bloqueado (bloqueo común de §6: resolver, revalorar y reclamar el envío pasan por acá).
  SELECT * INTO c FROM public.canjes WHERE id = p_canje_id FOR UPDATE;
  -- Otro vendedor, otra marca del actor u otra marca declarada: como si no existiera (no se revela nada).
  IF NOT FOUND OR NOT c.marca = ANY (u.marcas) OR c.marca <> v_marca OR (u.rol <> 'admin' AND c.vendedor_id <> u.id) THEN
    RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(404, 'NO_EXISTE', 'Ese canje no existe.'));
  END IF;
  IF jsonb_typeof(p_cuerpo) IS DISTINCT FROM 'object' THEN RETURN public.mm__canje_terminar(u, p_operacion_id, c, public.mm__error(400, 'DATOS_INVALIDOS', 'Faltan datos.')); END IF;
  IF jsonb_typeof(p_cuerpo -> 'versionBase') IS DISTINCT FROM 'number' OR (p_cuerpo ->> 'versionBase') !~ '^[0-9]{1,9}$' THEN
    RETURN public.mm__canje_terminar(u, p_operacion_id, c, public.mm__error(400, 'DATOS_INVALIDOS', 'Falta la versión que viste.'));
  END IF;
  IF (p_cuerpo ->> 'versionBase')::INTEGER <> c.version_actual THEN
    RETURN public.mm__canje_terminar(u, p_operacion_id, c, public.mm__error(409, 'CANJE_CAMBIADO', 'El canje cambió mientras tanto: volvé a abrirlo.'));
  END IF;
  r := public.mm__canje_validar(p_cuerpo, ARRAY['versionBase', 'equipo', 'valor', 'moneda', 'observaciones', 'motivo']);
  IF r IS NOT NULL THEN RETURN public.mm__canje_terminar(u, p_operacion_id, c, r); END IF;
  IF jsonb_typeof(p_cuerpo -> 'motivo') IS DISTINCT FROM 'string' OR v_motivo = '' OR length(v_motivo) > 200 THEN
    RETURN public.mm__canje_terminar(u, p_operacion_id, c, public.mm__error(400, 'DATOS_INVALIDOS', 'Escribí el motivo del cambio (hasta 200 caracteres).'));
  END IF;
  SELECT * INTO cfg FROM public.canje_configuracion WHERE marca = v_marca FOR SHARE;
  IF NOT FOUND THEN RETURN public.mm__canje_terminar(u, p_operacion_id, c, public.mm__error(400, 'RUBRO_NO_HABILITADO', 'Por ahora, el Plan Canje es solo de iPhone Mood.')); END IF;
  v_dolar := public.mm__ref_blue();
  IF v_dolar IS NULL THEN
    RETURN public.mm__canje_terminar(u, p_operacion_id, c, public.mm__error(503, 'NO_DISPONIBLE', 'Falta la cotización del dólar en el CRM: no se guardó nada. Volvé a confirmar cuando esté cargada.'));
  END IF;

  -- Orden común (script 49, si existe): el presupuesto que usa esta versión se bloquea ANTES que las autorizaciones.
  IF to_regprocedure('public.mm__presupuesto_de_version_bloquear(uuid, integer)') IS NOT NULL THEN
    PERFORM public.mm__presupuesto_de_version_bloquear(c.id, c.version_actual);
  END IF;
  -- La versión anterior pierde su autorización (pedida o aprobada) y los presupuestos que la usaban quedan desactualizados.
  UPDATE public.autorizaciones SET estado = 'anulada', anulada_motivo = 'versión nueva del canje'
   WHERE objeto_tipo = 'canje' AND objeto_id = c.id AND objeto_version = c.version_actual AND estado IN ('pedida', 'aprobada');
  PERFORM public.mm__canje_al_reemplazar(c.id, c.version_actual);
  v := public.mm__canje_nueva_version(c, c.version_actual + 1, p_cuerpo, public.mm__canje_evaluar(p_cuerpo, cfg, v_dolar), v_motivo, u);
  UPDATE public.canjes SET version_actual = v.version WHERE id = c.id RETURNING * INTO c;
  RETURN public.mm__operacion_terminar(u, p_operacion_id, jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'canje', public.mm__canje_publico(c, v))),
                                       'canje', c.id::text, c.conversacion_ref);
END $$;

-- Los canjes de una conversación (su versión vigente), del más nuevo al más viejo. Vendedor: los suyos; admin: todos.
-- Solo de las marcas del actor y de la marca de la conversación.
-- p_ref_anterior: solo si Mood Manager tuvo que cambiar la sal del chat; las dos referencias del MISMO chat se leen en una
-- sola consulta, bajo un solo control de permisos (revisión de Codex, ronda 18). La versión de 4 argumentos se reemplaza.
DROP FUNCTION IF EXISTS public.mm_canjes_listar(TEXT, JSONB, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.mm_canjes_listar(p_secreto TEXT, p_actor JSONB, p_negocio TEXT, p_conversacion_ref TEXT, p_ref_anterior TEXT DEFAULT NULL) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  u public.comercial_usuarios;
  v_marca TEXT := public.mm__marca(p_negocio);
  v_lista JSONB;
BEGIN
  PERFORM public.mm__entrada(p_secreto, false);
  u := public.mm__actor(p_actor, true);
  IF v_marca IS NULL OR p_conversacion_ref IS NULL OR p_conversacion_ref !~ '^c1_[0-9a-f]{64}$'
     OR (p_ref_anterior IS NOT NULL AND (p_ref_anterior !~ '^c1_[0-9a-f]{64}$' OR p_ref_anterior = p_conversacion_ref)) THEN
    RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Ese chat no existe.');
  END IF;
  IF NOT v_marca = ANY (u.marcas) THEN RETURN public.mm__error(403, 'MARCA_INCORRECTA', 'No trabajás con esa marca.'); END IF;
  SELECT COALESCE(jsonb_agg(public.mm__canje_publico(c, v) ORDER BY c.creado_en DESC, c.id DESC), '[]'::jsonb) INTO v_lista
    FROM public.canjes c JOIN public.canje_versiones v ON v.canje_id = c.id AND v.version = c.version_actual
   WHERE c.conversacion_ref IN (p_conversacion_ref, p_ref_anterior) AND c.marca = v_marca AND (u.rol = 'admin' OR c.vendedor_id = u.id);
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'canjes', v_lista));
END $$;

-- ── 7 · Permisos ─────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.mm_canje__no_borrar()                                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_canje__version_fija()                               FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__ref_blue()                                         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__ventas_usadas(TEXT, TEXT)                          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__canje_terminar(public.comercial_usuarios, UUID, public.canjes, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__objeto_visible(public.comercial_usuarios, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__canje_validar(JSONB, TEXT[])                       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__canje_evaluar(JSONB, public.canje_configuracion, NUMERIC) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__canje_nueva_version(public.canjes, INTEGER, JSONB, JSONB, TEXT, public.comercial_usuarios) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__canje_publico(public.canjes, public.canje_versiones) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__canje_al_reemplazar(UUID, INTEGER)                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_configuracion_canje(TEXT, JSONB, TEXT)              FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.canje_configuracion_cambiar(TEXT, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_canje_registrar(TEXT, JSONB, UUID, TEXT, JSONB, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_canje_revalorar(TEXT, JSONB, UUID, TEXT, UUID, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_canjes_listar(TEXT, JSONB, TEXT, TEXT, TEXT)        FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_configuracion_canje(TEXT, JSONB, TEXT)           TO anon;
GRANT EXECUTE ON FUNCTION public.mm_canje_registrar(TEXT, JSONB, UUID, TEXT, JSONB, BOOLEAN) TO anon;
GRANT EXECUTE ON FUNCTION public.mm_canje_revalorar(TEXT, JSONB, UUID, TEXT, UUID, JSONB) TO anon;
GRANT EXECUTE ON FUNCTION public.mm_canjes_listar(TEXT, JSONB, TEXT, TEXT, TEXT)     TO anon;
GRANT EXECUTE ON FUNCTION public.canje_configuracion_cambiar(TEXT, INTEGER, INTEGER, INTEGER) TO authenticated;

-- ── Cierre de permisos (revisión integral; igual en los scripts 44, 45, 46, 47 y 49) ──────────────────────────────
-- Supabase da por defecto permisos a anon, authenticated y service_role sobre todo lo nuevo. Las tablas y secuencias de
-- Mood Manager no son de nadie (solo las funciones las leen y escriben), y ninguna función de Mood Manager es de
-- service_role: _mm.js entra con anon y el secreto, y el CRM web con authenticated, cada uno solo por sus entradas.
DO $cierre$
DECLARE o RECORD; v_roles TEXT;
BEGIN
  SELECT string_agg(quote_ident(r), ', ') INTO v_roles FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r);
  FOR o IN SELECT c.oid::regclass AS n, c.relkind FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
            WHERE s.nspname = 'public' AND c.relkind IN ('r', 'S')
              AND c.relname ~ '^(mm_|canjes$|canje_versiones|canje_configuracion|autorizaciones$|comercial_usuarios|rubros_marca|cotizacion_historial|stock_precios_historial)' LOOP
    EXECUTE format('REVOKE ALL ON %s %s FROM PUBLIC%s', CASE WHEN o.relkind = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, o.n, COALESCE(', ' || v_roles, ''));
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    FOR o IN SELECT p.oid::regprocedure AS n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
              WHERE s.nspname = 'public'
                AND p.proname ~ '^(mm_|canje_configuracion|canjes_|autorizacion|stock_precios_historial|stock__precio_historial|comercial_usuario|rubro|venta_items__foto|stock__estado_usado)' LOOP
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM service_role', o.n);
    END LOOP;
  END IF;
END $cierre$;

COMMIT;

-- ── Verificación (✅ / ❌) ────────────────────────────────────────────────────
SELECT id, control, CASE WHEN ok THEN '✅' ELSE '❌' END AS resultado FROM (
  SELECT '45.1' AS id, 'Catálogos del estado del usado con la lista del contrato (5 estéticos, 2 funcionales) y stock.estado_funcional' AS control,
         (SELECT count(*) FROM public.estado_usado_estetico) = 5 AND (SELECT count(*) FROM public.estado_usado_funcional) = 2
         AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'stock' AND column_name = 'estado_funcional') AS ok
  UNION ALL SELECT '45.2', 'Configuración del canje de iPhone Mood cargada (versión ≥ 1) con su historial',
         EXISTS (SELECT 1 FROM public.canje_configuracion WHERE marca = 'im') AND EXISTS (SELECT 1 FROM public.canje_configuracion_historial WHERE marca = 'im')
  UNION ALL SELECT '45.3', 'canjes, canje_versiones, autorizaciones y la configuración con RLS y sin acceso de anon ni authenticated',
         (SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN ('public.canjes'::regclass, 'public.canje_versiones'::regclass, 'public.autorizaciones'::regclass,
            'public.canje_configuracion'::regclass, 'public.canje_configuracion_historial'::regclass))
         AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['canjes', 'canje_versiones', 'autorizaciones', 'canje_configuracion', 'canje_configuracion_historial']) t,
                                       unnest(ARRAY['anon', 'authenticated']) r
                          WHERE has_table_privilege(r, 'public.' || t, 'SELECT') OR has_table_privilege(r, 'public.' || t, 'INSERT')
                             OR has_table_privilege(r, 'public.' || t, 'UPDATE') OR has_table_privilege(r, 'public.' || t, 'DELETE'))
  UNION ALL SELECT '45.4', 'Las 4 funciones de entrada las ejecuta solo anon; el cambio de configuración solo authenticated; los ayudantes nadie',
         NOT EXISTS (SELECT 1 FROM unnest(ARRAY['public.mm_configuracion_canje(text, jsonb, text)', 'public.mm_canje_registrar(text, jsonb, uuid, text, jsonb, boolean)',
                                                'public.mm_canje_revalorar(text, jsonb, uuid, text, uuid, jsonb)', 'public.mm_canjes_listar(text, jsonb, text, text, text)']) f
                      WHERE NOT has_function_privilege('anon', f::regprocedure, 'EXECUTE') OR has_function_privilege('authenticated', f::regprocedure, 'EXECUTE')
                         OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a WHERE p.oid = f::regprocedure AND a.grantee = 0))
         AND has_function_privilege('authenticated', 'public.canje_configuracion_cambiar(text, integer, integer, integer)', 'EXECUTE')
         AND NOT has_function_privilege('anon', 'public.canje_configuracion_cambiar(text, integer, integer, integer)', 'EXECUTE')
         AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, unnest(ARRAY['anon', 'authenticated']) r
                          WHERE n.nspname = 'public' AND (p.proname LIKE 'mm\_\_%' OR p.proname LIKE 'mm\_canje\_\_%') AND has_function_privilege(r, p.oid, 'EXECUTE'))
  UNION ALL SELECT '45.5', 'Hay cotización ref_blue positiva (sin ella, el canje contesta NO_DISPONIBLE)', public.mm__ref_blue() IS NOT NULL
) c ORDER BY id;

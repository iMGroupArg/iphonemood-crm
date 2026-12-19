-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- Mood Manager 0.3.0 · Script 46 · Bloque B: rubros por marca, cotización ref_blue con historial, condiciones y catálogo
-- con cuotas calculadas por el CRM, costos de cada operación y rentabilidad ESTIMADA.
-- Contrato de integración 1.3 (rama de documentación del bot), §3, §5 y §10: C2, C15, C5, C10 y C11.
--
-- Requiere los scripts 44 (mm_base) y 45 (mm_canje). Idempotente: se puede correr de nuevo sin romper nada ni pisar lo que
-- un admin ya cambió. Termina con la verificación ✅ / ❌.
--
-- Qué hace (para Franco):
--   C2  · rubros_marca: de qué marca es cada rubro del stock y si Mood Manager lo puede presupuestar. 0.3.0 habilita SOLO
--         iphone (lo exige la tabla). herramienta nunca. Un rubro que no está en la tabla no tiene marca (RUBRO_SIN_MARCA).
--         La cambian solo los admins comerciales, desde el CRM web (rubro_marca_guardar).
--   C15 · cotizacion_historial: cada guardado de configuracion.ref_blue queda con valor, anterior, quién y cuándo (un disparador:
--         la pantalla actual del CRM web no cambia). Desde el CRM web solo la cambia un admin comercial activo. Mood Manager
--         usa la cotización SOLO si tiene fecha: después de correr este script, un admin la actualiza una vez (lo de todos los días).
--   C5  · mm_condiciones_vigentes y mm_catalogo: la financiación de pagos_config (factor de lista, cuotas bancarizadas y promo
--         Macro) calculada ACÁ, con la misma regla que la web: base = USD × ref_blue; contado = base × contado_factor;
--         lista = base × lista_factor; cuota = (lista × coeficiente) / cuotas, cada paso redondeado al peso; total = cuotas × cuota.
--   C11 · mm_costos_conceptos: comisión del vendedor, comisiones bancarias, comisiones de tarjetas, costo de financiación y
--         gastos directos, cada uno con su concepto único y qué otros incluye (así un cargo nunca se cuenta dos veces). Los
--         cargan los admins desde el CRM web (mm_costo_concepto_guardar). Lo que no está cargado sale "falta", nunca inventado.
--   C10 · mm_rentabilidad_estimada: precio del plan − costo del producto − los conceptos de C11. Siempre "estimada"; con algún
--         componente faltante, completa = false y los faltantes nombrados. Nunca va al cliente.
-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL lock_timeout = '10s';  -- si una tabla está ocupada más de 10 s, se cancela sin cambiar nada (plan, §3)

-- La clasificación "a pedido" del CRM (script stock_a_pedido): se repite el ADD COLUMN IF NOT EXISTS, como hacen los demás
-- scripts que la usan, para no depender del orden. Ya corrida, no cambia nada.
ALTER TABLE public.stock ADD COLUMN IF NOT EXISTS a_pedido BOOLEAN NOT NULL DEFAULT FALSE;

DO $$ BEGIN
  IF to_regprocedure('public.mm__entrada(text, boolean)') IS NULL OR to_regprocedure('public.mm__ref_blue()') IS NULL THEN
    RAISE EXCEPTION 'Antes de este script hay que correr el 44 (mm_base) y el 45 (mm_canje).';
  END IF;
  -- Desde este script la cotización (ref_blue) solo la cambia un admin comercial desde el CRM web (contrato §2 y §5). Si no
  -- hubiera ninguno con su cuenta web vinculada, NADIE podría actualizar el dólar desde el Panel: se frena antes.
  IF NOT EXISTS (SELECT 1 FROM public.comercial_usuarios c JOIN public.usuarios_autorizados a ON lower(a.email) = c.auth_email AND a.activo
                  WHERE c.rol = 'admin' AND c.activo AND c.auth_user_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Antes de este script tiene que haber al menos un admin comercial activo con su cuenta del CRM web vinculada (script 44): si no, nadie podría actualizar el dólar desde el Panel.';
  END IF;
END $$;

-- ── C2 · Rubros por marca ──────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.rubros_marca (
  rubro             TEXT PRIMARY KEY CHECK (rubro ~ '^[a-z][a-z0-9_]{0,39}$'),
  marca             TEXT CHECK (marca IN ('im', 'parfum')),
  presupuestable_mm BOOLEAN NOT NULL DEFAULT false,
  vendible_mm       BOOLEAN NOT NULL DEFAULT false,
  actualizado_por   TEXT NOT NULL,
  actualizado_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- herramienta es del taller: nunca en catálogo, búsqueda ni presupuesto.
  CONSTRAINT rubros_marca_herramienta_ck CHECK (rubro <> 'herramienta' OR (NOT presupuestable_mm AND NOT vendible_mm)),
  -- Sin marca no hay uso comercial.
  CONSTRAINT rubros_marca_sin_marca_ck CHECK (marca IS NOT NULL OR (NOT presupuestable_mm AND NOT vendible_mm)),
  -- 0.3.0 habilita SOLO iphone (cambiarlo es un cambio de versión, no de configuración).
  CONSTRAINT rubros_marca_0_3_0_ck CHECK (rubro = 'iphone' OR NOT presupuestable_mm)
);
-- La marca del rubro iphone es iPhone Mood (como en el servidor, rubros.js): un admin no la puede pasar a IM Parfum en
-- 0.3.0 (revisión integral: dos reglas de marca distintas dejaban simular con la otra marca).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rubros_marca_iphone_im_ck') THEN
    ALTER TABLE public.rubros_marca ADD CONSTRAINT rubros_marca_iphone_im_ck CHECK (rubro <> 'iphone' OR marca = 'im');
  END IF;
END $$;
ALTER TABLE public.rubros_marca ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rubros_marca FROM PUBLIC, anon, authenticated;
INSERT INTO public.rubros_marca (rubro, marca, presupuestable_mm, actualizado_por) VALUES
  ('iphone', 'im', true, 'carga inicial'), ('android', 'im', false, 'carga inicial'), ('mac', 'im', false, 'carga inicial'),
  ('ipad', 'im', false, 'carga inicial'), ('watch', 'im', false, 'carga inicial'), ('audio', 'im', false, 'carga inicial'),
  ('accesorio', 'im', false, 'carga inicial'), ('gaming', 'im', false, 'carga inicial'), ('repuesto', 'im', false, 'carga inicial'),
  ('herramienta', 'im', false, 'carga inicial'), ('otro', 'im', false, 'carga inicial'),
  ('perfumeria', 'parfum', false, 'carga inicial'), ('decant', 'parfum', false, 'carga inicial'), ('combo', 'parfum', false, 'carga inicial')
ON CONFLICT (rubro) DO NOTHING;

-- ¿Se puede presupuestar una unidad de este rubro para esta marca? NULL = sí; si no, el código de rechazo.
CREATE OR REPLACE FUNCTION public.mm__rubro_rechazo(p_categoria TEXT, p_marca TEXT) RETURNS TEXT
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.rubros_marca;
BEGIN
  SELECT * INTO r FROM public.rubros_marca WHERE rubro = lower(btrim(COALESCE(p_categoria, '')));
  IF NOT FOUND OR r.marca IS NULL THEN RETURN 'RUBRO_SIN_MARCA'; END IF;
  IF r.marca <> p_marca THEN RETURN 'MARCA_INCORRECTA'; END IF;
  IF NOT r.presupuestable_mm THEN RETURN 'RUBRO_NO_HABILITADO'; END IF;
  RETURN NULL;
END $$;

-- Alta o cambio de un rubro, desde el CRM web: solo un admin comercial activo con esa marca.
CREATE OR REPLACE FUNCTION public.rubro_marca_guardar(p_rubro TEXT, p_marca TEXT, p_presupuestable BOOLEAN, p_vendible BOOLEAN DEFAULT false) RETURNS VOID
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE yo public.comercial_usuarios; v_rubro TEXT := lower(btrim(COALESCE(p_rubro, ''))); v_antes TEXT; v_ahora TEXT;
BEGIN
  PERFORM public.mm__admin_web_previo();
  -- Candado por rubro ANTES de leer su marca (revisión de Codex, bloque B, vuelta 2): FOR UPDATE no bloquea una fila que
  -- todavía no existe, así que dos altas a la vez del mismo rubro podían pisarse. Con el candado se hacen de a una.
  PERFORM pg_advisory_xact_lock(hashtextextended('rubros_marca:' || v_rubro, 0));
  -- Quien toca un rubro tiene que ser admin de la marca que el rubro tiene HOY y de la que le queda (revisión de Codex,
  -- bloque B): un admin de una marca no puede llevarse ni dejar sin marca un rubro de la otra.
  SELECT marca INTO v_antes FROM public.rubros_marca WHERE rubro = v_rubro;
  IF v_antes IS NOT NULL THEN yo := public.mm__admin_web(v_antes); END IF;
  IF p_marca IS NOT NULL THEN yo := public.mm__admin_web(p_marca); END IF;
  IF yo.id IS NULL THEN yo := public.mm__admin_web(NULL); END IF;   -- rubro sin marca antes ni después: cualquier admin
  -- Ya con el admin controlado, el rubro bloqueado; si otro le cambió la marca mientras tanto, se frena (se vuelve a intentar).
  SELECT marca INTO v_ahora FROM public.rubros_marca WHERE rubro = v_rubro FOR UPDATE;
  IF v_ahora IS DISTINCT FROM v_antes THEN RAISE EXCEPTION 'RUBRO_CAMBIADO'; END IF;
  INSERT INTO public.rubros_marca (rubro, marca, presupuestable_mm, vendible_mm, actualizado_por)
  VALUES (v_rubro, p_marca, COALESCE(p_presupuestable, false), COALESCE(p_vendible, false), COALESCE(yo.auth_email, yo.mm_usuario_id))
  ON CONFLICT (rubro) DO UPDATE SET marca = EXCLUDED.marca, presupuestable_mm = EXCLUDED.presupuestable_mm, vendible_mm = EXCLUDED.vendible_mm,
    actualizado_por = EXCLUDED.actualizado_por, actualizado_en = now();
END $$;

-- Lo que ve un admin comercial en el Panel del CRM web (pestaña Mood Manager): todos los rubros con su marca.
CREATE OR REPLACE FUNCTION public.rubros_marca_listar() RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.mm__admin_web_previo();
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('rubro', rubro, 'marca', marca, 'presupuestable', presupuestable_mm, 'vendible', vendible_mm,
            'actualizadoPor', actualizado_por, 'actualizadoEn', to_char(actualizado_en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) ORDER BY rubro), '[]'::jsonb)
            FROM public.rubros_marca);
END $$;

-- ── C15 · Cotización ref_blue con historial ────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cotizacion_historial (
  id              BIGSERIAL PRIMARY KEY,
  fuente          TEXT NOT NULL DEFAULT 'ref_blue' CHECK (fuente = 'ref_blue'),
  valor           NUMERIC NOT NULL CHECK (valor >= 1),
  anterior        NUMERIC,
  actualizado_por TEXT NOT NULL,
  actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.cotizacion_historial ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cotizacion_historial FROM PUBLIC, anon, authenticated;

-- Quién escribe ref_blue (revisión de Codex, bloque B): desde el CRM web (rol authenticated) solo un admin comercial activo;
-- desde el SQL Editor (Franco: usuario postgres, sin otro rol) queda como "sql: postgres". Cualquier otro rol (anon,
-- service_role, el del bot…) se rechaza. Vale para el alta, el cambio, un cambio de clave y el borrado.
CREATE OR REPLACE FUNCTION public.mm__config_comercial_quien() RETURNS TEXT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_rol TEXT := COALESCE(NULLIF(current_setting('role', true), ''), 'none'); yo public.comercial_usuarios;
BEGIN
  IF v_rol = 'authenticated' THEN
    yo := public.mm__admin_web(NULL);
    RETURN COALESCE(yo.auth_email, yo.mm_usuario_id);
  END IF;
  IF v_rol = 'none' AND session_user IN ('postgres', 'supabase_admin') THEN RETURN 'sql: ' || session_user; END IF;
  RAISE EXCEPTION 'NO_AUTORIZADO';
END $$;

-- Lo que solo se puede hacer desde el SQL Editor (Franco): borrar o renombrar una clave comercial.
CREATE OR REPLACE FUNCTION public.mm__solo_sql() RETURNS VOID
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF COALESCE(NULLIF(current_setting('role', true), ''), 'none') <> 'none' OR session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'NO_AUTORIZADO';
  END IF;
END $$;

-- ANTES de escribir: valor válido (≥ 1) y quién. Un borrado o un cambio de clave (DESDE o HACIA ref_blue), solo desde el SQL Editor.
CREATE OR REPLACE FUNCTION public.configuracion__ref_blue() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_txt TEXT;
BEGIN
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND OLD.clave IS DISTINCT FROM NEW.clave) THEN
    PERFORM public.mm__solo_sql();
    IF TG_OP = 'DELETE' OR NEW.clave IS DISTINCT FROM 'ref_blue' THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  END IF;
  v_txt := btrim(COALESCE(NEW.valor, ''));
  IF v_txt !~ '^[0-9]{1,9}(\.[0-9]{1,8})?$' OR v_txt::NUMERIC < 1 THEN RAISE EXCEPTION 'COTIZACION_INVALIDA'; END IF;
  PERFORM public.mm__config_comercial_quien();
  RETURN NEW;
END $$;

-- DESPUÉS de escribir: una fila de historial por cada escritura APLICADA (con "upsert" se aplica el alta o el cambio, nunca
-- los dos, así que queda una sola). En el CRM web la cotización solo se guarda con el botón "Actualizar cotizaciones"
-- (Panel), así que guardar el MISMO valor también queda: es la confirmación del día.
CREATE OR REPLACE FUNCTION public.configuracion__ref_blue_historial() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO public.cotizacion_historial (valor, anterior, actualizado_por)
  VALUES (btrim(NEW.valor)::NUMERIC,
          CASE WHEN TG_OP = 'UPDATE' AND OLD.clave = 'ref_blue' AND btrim(COALESCE(OLD.valor, '')) ~ '^[0-9]{1,9}(\.[0-9]{1,8})?$' THEN btrim(OLD.valor)::NUMERIC END,
          public.mm__config_comercial_quien());
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS configuracion_ref_blue_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_ref_blue_alta_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_ref_blue_cambio_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_ref_blue_baja_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_ref_blue_historial_tg ON public.configuracion;
CREATE TRIGGER configuracion_ref_blue_alta_tg BEFORE INSERT ON public.configuracion
  FOR EACH ROW WHEN (NEW.clave = 'ref_blue') EXECUTE FUNCTION public.configuracion__ref_blue();
CREATE TRIGGER configuracion_ref_blue_cambio_tg BEFORE UPDATE ON public.configuracion
  FOR EACH ROW WHEN (NEW.clave = 'ref_blue' OR OLD.clave = 'ref_blue') EXECUTE FUNCTION public.configuracion__ref_blue();
CREATE TRIGGER configuracion_ref_blue_baja_tg BEFORE DELETE ON public.configuracion
  FOR EACH ROW WHEN (OLD.clave = 'ref_blue') EXECUTE FUNCTION public.configuracion__ref_blue();
CREATE TRIGGER configuracion_ref_blue_historial_tg AFTER INSERT OR UPDATE ON public.configuracion
  FOR EACH ROW WHEN (NEW.clave = 'ref_blue') EXECUTE FUNCTION public.configuracion__ref_blue_historial();

-- La financiación (pagos_config: factor de lista, coeficientes de cuotas y la promo) es configuración comercial: la cambian
-- solo los admins comerciales desde el CRM web, o Franco desde el SQL Editor. (Decisión de Angel 2.1, 13/12: el precio de
-- cada equipo lo cargan y cambian los empleados que manejan stock, con historial en stock_precios_historial, script 49;
-- las promociones, los descuentos personalizados y los usuarios y permisos quedan solo para admins.)
CREATE OR REPLACE FUNCTION public.configuracion__pagos_config() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  -- Borrarla o cambiarle la clave (DESDE o HACIA pagos_config), solo desde el SQL Editor (revisión de Codex, bloque B, vuelta 2).
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND OLD.clave IS DISTINCT FROM NEW.clave) THEN PERFORM public.mm__solo_sql();
  ELSE PERFORM public.mm__config_comercial_quien();
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
DROP TRIGGER IF EXISTS configuracion_pagos_config_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_pagos_config_alta_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_pagos_config_cambio_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_pagos_config_baja_tg ON public.configuracion;
CREATE TRIGGER configuracion_pagos_config_alta_tg BEFORE INSERT ON public.configuracion
  FOR EACH ROW WHEN (NEW.clave = 'pagos_config') EXECUTE FUNCTION public.configuracion__pagos_config();
CREATE TRIGGER configuracion_pagos_config_cambio_tg BEFORE UPDATE ON public.configuracion
  FOR EACH ROW WHEN (NEW.clave = 'pagos_config' OR OLD.clave = 'pagos_config') EXECUTE FUNCTION public.configuracion__pagos_config();
CREATE TRIGGER configuracion_pagos_config_baja_tg BEFORE DELETE ON public.configuracion
  FOR EACH ROW WHEN (OLD.clave = 'pagos_config') EXECUTE FUNCTION public.configuracion__pagos_config();

-- La cotización que usa Mood Manager: la vigente CON su fecha (el último cambio registrado tiene que ser ese mismo valor).
-- Sin historial (recién corrido el script) o con un valor cargado por fuera del disparador: NULL (NO_DISPONIBLE).
CREATE OR REPLACE FUNCTION public.mm__cotizacion() RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v NUMERIC := public.mm__ref_blue(); h public.cotizacion_historial;
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO h FROM public.cotizacion_historial ORDER BY id DESC LIMIT 1;
  IF NOT FOUND OR h.valor <> v THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('fuente', 'ref_blue', 'valor', v,
    'actualizadaEn', to_char(h.actualizado_en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
END $$;

-- ── C5 · Financiación de pagos_config ──────────────────────────────────────────────────────────────────────────────
-- La configuración validada, o NULL si no se puede usar. Misma regla que la web para "visible" (mostrar no es false y el
-- coeficiente es un número > 0) y los mismos rangos sanos que ya usa el bot (lista 1–3, bancarizadas 0,5–3, Macro 0,5–1,2).
-- Un nivel visible fuera de rango, con otra cantidad que 3/6/9/12 o repetido invalida todo (nunca se cotiza con un error de carga).
CREATE OR REPLACE FUNCTION public.mm__pagos() RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_txt TEXT; j JSONB; v_lista NUMERIC; v_contado NUMERIC := 1; b TEXT; c JSONB; v_n INTEGER; v_coef NUMERIC;
  v_min NUMERIC; v_max NUMERIC; v_niveles JSONB; v_vistos INTEGER[]; v_salida JSONB := '{}'::jsonb;
BEGIN
  SELECT valor INTO v_txt FROM public.configuracion WHERE clave = 'pagos_config';
  IF v_txt IS NULL THEN RETURN NULL; END IF;
  BEGIN j := v_txt::JSONB; EXCEPTION WHEN others THEN RETURN NULL; END;
  IF jsonb_typeof(j) IS DISTINCT FROM 'object' OR jsonb_typeof(j -> 'lista_factor') IS DISTINCT FROM 'number' THEN RETURN NULL; END IF;
  v_lista := (j ->> 'lista_factor')::NUMERIC;
  IF v_lista < 1 OR v_lista > 3 THEN RETURN NULL; END IF;
  IF j ? 'contado_factor' AND jsonb_typeof(j -> 'contado_factor') <> 'null' THEN
    IF jsonb_typeof(j -> 'contado_factor') <> 'number' THEN RETURN NULL; END IF;
    v_contado := (j ->> 'contado_factor')::NUMERIC;
    IF v_contado <= 0 THEN RETURN NULL; END IF;   -- la web no le pone rango; uno no positivo dejaría el precio en cero
  END IF;
  FOREACH b IN ARRAY ARRAY['otros', 'promo'] LOOP
    v_niveles := '[]'::jsonb; v_vistos := '{}';
    IF b = 'otros' THEN v_min := 0.5; v_max := 3; ELSE v_min := 0.5; v_max := 1.2; END IF;
    IF j ? b AND jsonb_typeof(j -> b) = 'object' AND jsonb_typeof(j -> b -> 'cuotas') = 'array' THEN
      FOR c IN SELECT * FROM jsonb_array_elements(j -> b -> 'cuotas') LOOP
        IF jsonb_typeof(c) <> 'object' THEN RETURN NULL; END IF;
        -- Igual que la web pública (precios.js: mostrar !== false && coef != null && coef > 0): una cuota sin coeficiente o
        -- con uno no positivo no se ofrece, aunque diga mostrar. Mood Manager muestra lo mismo que la web, a propósito.
        CONTINUE WHEN (c -> 'mostrar') = 'false'::jsonb OR NOT (c ? 'coef') OR jsonb_typeof(c -> 'coef') = 'null';
        IF jsonb_typeof(c -> 'coef') IS DISTINCT FROM 'number' THEN RETURN NULL; END IF;
        v_coef := (c ->> 'coef')::NUMERIC;
        CONTINUE WHEN v_coef <= 0;
        IF jsonb_typeof(c -> 'n') IS DISTINCT FROM 'number' OR (c ->> 'n') !~ '^(3|6|9|12)$' THEN RETURN NULL; END IF;
        v_n := (c ->> 'n')::INTEGER;
        IF v_n = ANY (v_vistos) OR v_coef < v_min OR v_coef > v_max THEN RETURN NULL; END IF;
        v_vistos := v_vistos || v_n;
        v_niveles := v_niveles || jsonb_build_object('cuotas', v_n, 'coef', v_coef);
      END LOOP;
    END IF;
    SELECT COALESCE(jsonb_agg(x ORDER BY (x ->> 'cuotas')::INTEGER), '[]'::jsonb) INTO v_niveles FROM jsonb_array_elements(v_niveles) x;
    v_salida := v_salida || jsonb_build_object(CASE b WHEN 'otros' THEN 'bancarizadas' ELSE 'macro' END, v_niveles);
  END LOOP;
  RETURN v_salida || jsonb_build_object('contadoFactor', v_contado, 'listaFactor', v_lista,
    'tituloMacro', CASE WHEN jsonb_typeof(j -> 'promo' -> 'titulo') = 'string' THEN left(j -> 'promo' ->> 'titulo', 80) END,
    'vigenciaMacro', CASE WHEN jsonb_typeof(j -> 'promo' -> 'vigencia') = 'string' THEN left(j -> 'promo' ->> 'vigencia', 80) END);
END $$;

-- Los precios de una unidad (USD de contado, enteros) con la cotización y la financiación: TODO el cálculo de 0.3.0 vive acá.
-- Math.round de JavaScript sobre un número de doble precisión (la web calcula así: precios.js, basesDePago y cuotasDe).
-- Con NUMERIC exacto, un producto como 100.005 × 2,3 redondea distinto que en la web (revisión de Codex, bloque B).
-- Math.round(x) = el entero más cercano, y en la mitad hacia arriba; x − floor(x) es exacto en doble precisión.
-- El paso a NUMERIC va por BIGINT (exacto para un entero de doble precisión); directo, PostgreSQL lo cortaría a 15 cifras
-- (revisión de Codex, bloque B, vuelta 2). Más allá de 2^53 JavaScript ya no representa cada entero: ahí no hay precio
-- (NULL); mm__unidades_presupuestables deja afuera esos montos (límite técnico de 1.000.000 USD por unidad).
CREATE OR REPLACE FUNCTION public.mm__redondeo_web(x DOUBLE PRECISION) RETURNS NUMERIC
LANGUAGE sql IMMUTABLE STRICT SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN abs(x) < 9007199254740992 THEN (CASE WHEN x - floor(x) >= 0.5 THEN floor(x) + 1 ELSE floor(x) END)::BIGINT::NUMERIC END
$$;

CREATE OR REPLACE FUNCTION public.mm__precios(p_precio_usd INTEGER, p_cot NUMERIC, p_pag JSONB) RETURNS JSONB
LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE v_base NUMERIC; v_lista NUMERIC; v_cuotas JSONB := '{}'::jsonb; b TEXT; v_niv JSONB;
BEGIN
  -- Cada paso como en la web: base = Math.round(usd × cotiz); lista = Math.round(base × lista_factor);
  -- total = Math.round(lista × coef); cuota = Math.round(total / n). Acá el total que se informa es cuotas × cuota (contrato §5).
  v_base := public.mm__redondeo_web(p_precio_usd::DOUBLE PRECISION * p_cot::DOUBLE PRECISION);
  v_lista := public.mm__redondeo_web(v_base::DOUBLE PRECISION * (p_pag ->> 'listaFactor')::DOUBLE PRECISION);
  FOREACH b IN ARRAY ARRAY['bancarizadas', 'macro'] LOOP
    SELECT COALESCE(jsonb_agg(jsonb_build_object('cuotas', n, 'coef', coef, 'monto', monto, 'total', monto * n) ORDER BY n), '[]'::jsonb) INTO v_niv
      FROM (SELECT (x ->> 'cuotas')::INTEGER n, (x ->> 'coef')::NUMERIC coef,
                   public.mm__redondeo_web(public.mm__redondeo_web(v_lista::DOUBLE PRECISION * (x ->> 'coef')::DOUBLE PRECISION)::DOUBLE PRECISION
                                           / (x ->> 'cuotas')::INTEGER) monto
              FROM jsonb_array_elements(p_pag -> b) x) q;
    v_cuotas := v_cuotas || jsonb_build_object(b, v_niv);
  END LOOP;
  RETURN jsonb_build_object('precioUsd', p_precio_usd,
    'precioContado', public.mm__redondeo_web(v_base::DOUBLE PRECISION * (p_pag ->> 'contadoFactor')::DOUBLE PRECISION),
    'precioLista', v_lista, 'cuotas', v_cuotas);
END $$;

-- Capacidad en GB como la muestra la web ("1TB" → "1024"; un formato raro va tal cual: mejor raro que inventado).
CREATE OR REPLACE FUNCTION public.mm__capacidad(p_storage TEXT) RETURNS TEXT
LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE m TEXT[]; n NUMERIC;
BEGIN
  IF p_storage IS NULL OR btrim(p_storage) = '' THEN RETURN NULL; END IF;
  m := regexp_match(btrim(p_storage), '^([0-9]+(?:[.,][0-9]+)?)\s*(TB|GB|MB)?$', 'i');
  IF m IS NULL THEN RETURN btrim(p_storage); END IF;
  n := replace(m[1], ',', '.')::NUMERIC;
  RETURN round(CASE upper(COALESCE(m[2], 'GB')) WHEN 'TB' THEN n * 1024 WHEN 'MB' THEN n / 1024 ELSE n END)::TEXT;
END $$;

-- Las unidades que Mood Manager puede presupuestar para una marca (0.3.0: iphone), disponibles y con precio. UN solo criterio
-- para el catálogo, la rentabilidad y el presupuesto (bloque D). Con existencias, o EXPRESAMENTE a pedido (stock.a_pedido,
-- la clasificación que ya tiene el CRM; decisión de Angel 2.2): un agotado sin a_pedido no se presupuesta.
CREATE OR REPLACE FUNCTION public.mm__unidades_presupuestables(p_marca TEXT)
RETURNS SETOF public.stock
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.* FROM public.stock s
    JOIN public.rubros_marca r ON r.rubro = lower(btrim(COALESCE(s.categoria, ''))) AND r.marca = p_marca AND r.presupuestable_mm
   WHERE s.estado_inventario = 'disponible' AND COALESCE(s.precio_ars, 0) > 0 AND COALESCE(s.cotizacion, 0) > 0
     AND round(s.precio_ars::NUMERIC / s.cotizacion::NUMERIC) BETWEEN 1 AND 1000000            -- de 1 a 1.000.000 USD (límite técnico: cada paso del precio entra en 2^53)
     AND (COALESCE(s.a_pedido, false)                                                            -- a pedido: sin stock físico, a propósito
          OR GREATEST(COALESCE(array_length(s.imeis, 1), 0), COALESCE(s.cantidad, 0)) > 0)       -- con existencias (lo mismo que informa "unidades")
$$;

CREATE OR REPLACE FUNCTION public.mm__unidad(s public.stock, p_cot NUMERIC, p_pag JSONB) RETURNS JSONB
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', s.id, 'rubro', lower(btrim(s.categoria)), 'nombre', s.nombre, 'modelo', s.modelo, 'capacidad', public.mm__capacidad(s.storage),
    'color', s.color, 'estado', s.estado_producto,
    'tipo', CASE WHEN lower(COALESCE(s.estado_producto, '')) LIKE '%sellado%' OR lower(COALESCE(s.estado_producto, '')) LIKE '%nuevo%' THEN 'nuevo' ELSE 'usado' END,
    'bateria', s.bateria_pct,
    'unidades', GREATEST(COALESCE(array_length(s.imeis, 1), 0), COALESCE(s.cantidad, 0)),
    -- "a pedido" solo si de verdad no hay existencias (con unidades, es entrega inmediata aunque tenga la marca).
    'disponibilidad', CASE WHEN COALESCE(s.a_pedido, false) AND GREATEST(COALESCE(array_length(s.imeis, 1), 0), COALESCE(s.cantidad, 0)) = 0
                           THEN 'a_pedido' ELSE 'inmediata' END
  ) || public.mm__precios(round(s.precio_ars::NUMERIC / s.cotizacion::NUMERIC)::INTEGER, p_cot, p_pag)
$$;

-- Lo común de las lecturas comerciales: entrada, actor bloqueado, marca. Devuelve el error listo, o NULL y la marca.
CREATE OR REPLACE FUNCTION public.mm__lectura(p_secreto TEXT, p_actor JSONB, p_negocio TEXT, OUT u public.comercial_usuarios, OUT v_marca TEXT, OUT v_error JSONB)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.mm__entrada(p_secreto, false);
  u := public.mm__actor(p_actor, true);
  v_marca := public.mm__marca(p_negocio);
  IF v_marca IS NULL THEN v_error := public.mm__error(400, 'DATOS_INVALIDOS', 'Falta el negocio.'); RETURN; END IF;
  IF NOT v_marca = ANY (u.marcas) THEN v_error := public.mm__error(403, 'MARCA_INCORRECTA', 'No trabajás con esa marca.'); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mm_condiciones_vigentes(p_secreto TEXT, p_actor JSONB, p_negocio TEXT) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE l RECORD; v_cot JSONB; v_pag JSONB;
BEGIN
  l := public.mm__lectura(p_secreto, p_actor, p_negocio);
  IF l.v_error IS NOT NULL THEN RETURN l.v_error; END IF;
  v_cot := public.mm__cotizacion();
  IF v_cot IS NULL THEN RETURN public.mm__error(503, 'NO_DISPONIBLE', 'Falta la cotización del dólar (ref_blue) con su fecha.'); END IF;
  v_pag := public.mm__pagos();
  IF v_pag IS NULL THEN RETURN public.mm__error(503, 'NO_DISPONIBLE', 'La financiación del CRM no se puede leer.'); END IF;
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'negocio', p_negocio, 'cotizacion', v_cot,
    'financiacion', v_pag, 'promociones', '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.mm_catalogo(p_secreto TEXT, p_actor JSONB, p_negocio TEXT) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE l RECORD; v_cot JSONB; v_pag JSONB; v_lista JSONB; v_modelos JSONB := '[]'::jsonb;
BEGIN
  l := public.mm__lectura(p_secreto, p_actor, p_negocio);
  IF l.v_error IS NOT NULL THEN RETURN l.v_error; END IF;
  v_cot := public.mm__cotizacion();
  IF v_cot IS NULL THEN RETURN public.mm__error(503, 'NO_DISPONIBLE', 'Falta la cotización del dólar (ref_blue) con su fecha.'); END IF;
  v_pag := public.mm__pagos();
  IF v_pag IS NULL THEN RETURN public.mm__error(503, 'NO_DISPONIBLE', 'La financiación del CRM no se puede leer.'); END IF;
  SELECT COALESCE(jsonb_agg(public.mm__unidad(s, (v_cot ->> 'valor')::NUMERIC, v_pag) ORDER BY s.modelo, s.storage, s.color, s.id), '[]'::jsonb)
    INTO v_lista FROM public.mm__unidades_presupuestables(l.v_marca) s;
  -- El vocabulario de modelos del Plan Canje (la misma vista pública que usa la web), si existe.
  IF l.v_marca = 'im' AND to_regclass('public.catalogo_modelos_publico') IS NOT NULL THEN
    EXECUTE $q$SELECT COALESCE(jsonb_agg(jsonb_build_object('modelo', modelo, 'capacidades', to_jsonb(capacidades)) ORDER BY orden, modelo), '[]'::jsonb)
                 FROM public.catalogo_modelos_publico$q$ INTO v_modelos;
  END IF;
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'negocio', p_negocio, 'cotizacion', v_cot,
    'financiacion', jsonb_build_object('tituloMacro', v_pag -> 'tituloMacro', 'vigenciaMacro', v_pag -> 'vigenciaMacro'),
    'unidades', v_lista, 'canjeModelos', v_modelos));
END $$;

-- ── C11 · Costos de cada operación (decisión 18) ───────────────────────────────────────────────────────────────────
-- Un concepto ÚNICO por fila. metodo: contado | bancarizada | macro. cuotas: NULL = cualquier cantidad de ese método (contado
-- siempre NULL). tipo: porcentaje (sobre el total que paga el cliente en ese plan, en USD), fijo_usd (por unidad) o
-- no_corresponde (expreso). incluye: conceptos que ESTE ya contiene (p. ej. un costo de financiación que trae la comisión de
-- la tarjeta): esos salen "no_corresponde" y nunca se suman dos veces.
CREATE TABLE IF NOT EXISTS public.mm_costos_conceptos (
  id              BIGSERIAL PRIMARY KEY,
  marca           TEXT NOT NULL CHECK (marca IN ('im', 'parfum')),
  concepto        TEXT NOT NULL CHECK (concepto IN ('comision_vendedor', 'comision_bancaria', 'comision_tarjeta', 'costo_financiacion', 'gastos_directos')),
  metodo          TEXT NOT NULL CHECK (metodo IN ('contado', 'bancarizada', 'macro')),
  cuotas          INTEGER CHECK (cuotas IN (3, 6, 9, 12)),
  tipo            TEXT NOT NULL CHECK (tipo IN ('porcentaje', 'fijo_usd', 'no_corresponde')),
  valor           NUMERIC,
  incluye         TEXT[] NOT NULL DEFAULT '{}',
  detalle         TEXT NOT NULL DEFAULT '' CHECK (length(detalle) <= 300),
  actualizado_por TEXT NOT NULL,
  actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT mm_costos_contado_ck CHECK (metodo <> 'contado' OR cuotas IS NULL),
  CONSTRAINT mm_costos_valor_ck CHECK (COALESCE((tipo = 'no_corresponde' AND valor IS NULL)
    OR (tipo = 'porcentaje' AND valor IS NOT NULL AND valor >= 0 AND valor <= 100)
    OR (tipo = 'fijo_usd' AND valor IS NOT NULL AND valor >= 0 AND valor <= 100000), false)),
  CONSTRAINT mm_costos_incluye_ck CHECK (incluye <@ ARRAY['comision_vendedor', 'comision_bancaria', 'comision_tarjeta', 'costo_financiacion', 'gastos_directos']
    AND NOT concepto = ANY (incluye))
);
-- Una base donde ya corrió una versión anterior de este script: el control nuevo del valor (un vacío nunca pasa).
ALTER TABLE public.mm_costos_conceptos DROP CONSTRAINT IF EXISTS mm_costos_valor_ck;
-- NOT VALID: una fila vieja que no cumpla no frena el script (revisión de Codex, vuelta 2); las altas y cambios nuevos sí
-- se controlan, el cálculo ya trata un valor vacío como "falta" y la verificación 46.8 avisa si quedó alguna para corregir.
ALTER TABLE public.mm_costos_conceptos ADD CONSTRAINT mm_costos_valor_ck CHECK (COALESCE((tipo = 'no_corresponde' AND valor IS NULL)
    OR (tipo = 'porcentaje' AND valor IS NOT NULL AND valor >= 0 AND valor <= 100)
    OR (tipo = 'fijo_usd' AND valor IS NOT NULL AND valor >= 0 AND valor <= 100000), false)) NOT VALID;
CREATE UNIQUE INDEX IF NOT EXISTS mm_costos_conceptos_clave ON public.mm_costos_conceptos (marca, concepto, metodo, COALESCE(cuotas, 0));
CREATE TABLE IF NOT EXISTS public.mm_costos_conceptos_historial (
  id BIGSERIAL PRIMARY KEY, marca TEXT NOT NULL, concepto TEXT NOT NULL, metodo TEXT NOT NULL, cuotas INTEGER,
  anterior JSONB, nuevo JSONB, actualizado_por TEXT NOT NULL, actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.mm_costos_conceptos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mm_costos_conceptos_historial ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mm_costos_conceptos, public.mm_costos_conceptos_historial FROM PUBLIC, anon, authenticated;

-- Alta, cambio o baja (p_tipo NULL) de un concepto, desde el CRM web: solo un admin comercial activo con esa marca. Historial.
CREATE OR REPLACE FUNCTION public.mm_costo_concepto_guardar(p_marca TEXT, p_concepto TEXT, p_metodo TEXT, p_cuotas INTEGER,
  p_tipo TEXT, p_valor NUMERIC, p_incluye TEXT[] DEFAULT '{}', p_detalle TEXT DEFAULT '') RETURNS VOID
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE yo public.comercial_usuarios; v_por TEXT; v_ant public.mm_costos_conceptos; v_nuevo public.mm_costos_conceptos;
BEGIN
  yo := public.mm__admin_web(p_marca);
  v_por := COALESCE(yo.auth_email, yo.mm_usuario_id);
  SELECT * INTO v_ant FROM public.mm_costos_conceptos
   WHERE marca = p_marca AND concepto = p_concepto AND metodo = p_metodo AND COALESCE(cuotas, 0) = COALESCE(p_cuotas, 0) FOR UPDATE;
  IF p_tipo IS NULL THEN
    DELETE FROM public.mm_costos_conceptos WHERE id = v_ant.id;
  ELSIF v_ant.id IS NULL THEN
    INSERT INTO public.mm_costos_conceptos (marca, concepto, metodo, cuotas, tipo, valor, incluye, detalle, actualizado_por)
    VALUES (p_marca, p_concepto, p_metodo, p_cuotas, p_tipo, p_valor, COALESCE(p_incluye, '{}'), COALESCE(p_detalle, ''), v_por) RETURNING * INTO v_nuevo;
  ELSE
    UPDATE public.mm_costos_conceptos SET tipo = p_tipo, valor = p_valor, incluye = COALESCE(p_incluye, '{}'), detalle = COALESCE(p_detalle, ''),
      actualizado_por = v_por, actualizado_en = now() WHERE id = v_ant.id RETURNING * INTO v_nuevo;
  END IF;
  INSERT INTO public.mm_costos_conceptos_historial (marca, concepto, metodo, cuotas, anterior, nuevo, actualizado_por)
  VALUES (p_marca, p_concepto, p_metodo, p_cuotas,
          CASE WHEN v_ant.id IS NOT NULL THEN jsonb_build_object('tipo', v_ant.tipo, 'valor', v_ant.valor, 'incluye', v_ant.incluye) END,
          CASE WHEN v_nuevo.id IS NOT NULL THEN jsonb_build_object('tipo', v_nuevo.tipo, 'valor', v_nuevo.valor, 'incluye', v_nuevo.incluye) END, v_por);
END $$;

-- Los conceptos cargados de una marca (Panel del CRM web, pestaña Mood Manager): solo un admin comercial de esa marca.
CREATE OR REPLACE FUNCTION public.mm_costos_conceptos_listar(p_marca TEXT) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.mm__admin_web_previo();
  PERFORM public.mm__admin_web(p_marca);
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('concepto', concepto, 'metodo', metodo, 'cuotas', cuotas, 'tipo', tipo, 'valor', valor,
            'incluye', to_jsonb(incluye), 'detalle', detalle, 'actualizadoPor', actualizado_por,
            'actualizadoEn', to_char(actualizado_en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) ORDER BY concepto, metodo, cuotas NULLS FIRST), '[]'::jsonb)
            FROM public.mm_costos_conceptos WHERE marca = p_marca);
END $$;

-- ── C10 · Rentabilidad estimada ────────────────────────────────────────────────────────────────────────────────────
-- El plan pedido, validado contra la financiación vigente: { metodo, cuotas } o NULL si no vale. Sin plan: contado.
CREATE OR REPLACE FUNCTION public.mm__plan(p_pago JSONB, p_pag JSONB) RETURNS JSONB
LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE v_metodo TEXT; v_n INTEGER;
BEGIN
  IF p_pago IS NULL OR p_pago = 'null'::jsonb THEN RETURN jsonb_build_object('metodo', 'contado', 'cuotas', NULL); END IF;
  IF jsonb_typeof(p_pago) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_pago) k WHERE k NOT IN ('metodo', 'cuotas')) THEN RETURN NULL; END IF;
  v_metodo := p_pago ->> 'metodo';
  IF jsonb_typeof(p_pago -> 'metodo') IS DISTINCT FROM 'string' THEN RETURN NULL; END IF;
  IF v_metodo = 'contado' THEN
    RETURN CASE WHEN COALESCE(jsonb_typeof(p_pago -> 'cuotas'), 'null') = 'null' THEN jsonb_build_object('metodo', 'contado', 'cuotas', NULL) END;
  END IF;
  IF v_metodo NOT IN ('bancarizada', 'macro') OR jsonb_typeof(p_pago -> 'cuotas') IS DISTINCT FROM 'number' OR (p_pago ->> 'cuotas') !~ '^(3|6|9|12)$' THEN RETURN NULL; END IF;
  v_n := (p_pago ->> 'cuotas')::INTEGER;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_pag -> CASE v_metodo WHEN 'bancarizada' THEN 'bancarizadas' ELSE 'macro' END) x
                  WHERE (x ->> 'cuotas')::INTEGER = v_n) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('metodo', v_metodo, 'cuotas', v_n);
END $$;

-- Lo que paga el cliente en ese plan, en pesos (contado o cuotas × monto), con los precios ya calculados por mm__precios.
CREATE OR REPLACE FUNCTION public.mm__total_plan(p_precios JSONB, p_plan JSONB) RETURNS NUMERIC
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN p_plan ->> 'metodo' = 'contado' THEN (p_precios ->> 'precioContado')::NUMERIC
    ELSE (SELECT (x ->> 'total')::NUMERIC FROM jsonb_array_elements(p_precios -> 'cuotas' -> CASE p_plan ->> 'metodo' WHEN 'bancarizada' THEN 'bancarizadas' ELSE 'macro' END) x
           WHERE (x ->> 'cuotas')::INTEGER = (p_plan ->> 'cuotas')::INTEGER) END
$$;

-- Los componentes de una unidad: { componentes, faltan, cargado } (montos en USD, al centavo).
CREATE OR REPLACE FUNCTION public.mm__componentes(p_marca TEXT, p_plan JSONB, p_precio_usd NUMERIC, p_costo_usd NUMERIC) RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  k TEXT; f public.mm_costos_conceptos; v_filas JSONB := '{}'::jsonb; v_comp JSONB := '[]'::jsonb; v_duenos TEXT[]; v_malos TEXT[] := '{}';
  v_cobra TEXT[] := '{}';
  v_faltan TEXT[] := '{}'; v_cargado NUMERIC := 0; v_monto NUMERIC; v_metodo TEXT := p_plan ->> 'metodo'; v_n INTEGER := (p_plan ->> 'cuotas')::INTEGER;
BEGIN
  -- Costo del producto: siempre corresponde; un costo sin cargar (0 o vacío) es "falta".
  IF COALESCE(p_costo_usd, 0) > 0 THEN
    v_comp := v_comp || jsonb_build_object('concepto', 'costo_producto', 'estado', 'cargado', 'monto', round(p_costo_usd, 2));
    v_cargado := v_cargado + round(p_costo_usd, 2);
  ELSE
    v_comp := v_comp || jsonb_build_object('concepto', 'costo_producto', 'estado', 'falta', 'monto', NULL);
    v_faltan := v_faltan || 'costo_producto'::TEXT;
  END IF;
  -- La fila más específica de cada concepto para este plan (las cuotas exactas antes que "cualquier cantidad").
  FOREACH k IN ARRAY ARRAY['comision_vendedor', 'comision_bancaria', 'comision_tarjeta', 'costo_financiacion', 'gastos_directos'] LOOP
    SELECT * INTO f FROM public.mm_costos_conceptos
     WHERE marca = p_marca AND concepto = k AND metodo = v_metodo AND (cuotas = v_n OR cuotas IS NULL)
     ORDER BY cuotas NULLS LAST LIMIT 1;
    IF FOUND THEN
      v_filas := v_filas || jsonb_build_object(k, to_jsonb(f));
      -- Solo un cargo que se COBRA (con su valor) puede contener a otros.
      IF f.tipo <> 'no_corresponde' AND f.valor IS NOT NULL AND cardinality(f.incluye) > 0 THEN v_cobra := v_cobra || k; END IF;
    END IF;
  END LOOP;
  -- Configuración EFECTIVA de este plan (revisión de Codex, bloque B): un cargo que contiene a otros no puede estar contenido
  -- en otro (sin cadenas ni ciclos) y cada concepto contenido tiene UN solo dueño. Si no se cumple, los conceptos de esa
  -- relación salen "falta": la estimada queda incompleta en vez de completa con algo sin descontar o descontado dos veces.
  FOREACH k IN ARRAY ARRAY['comision_vendedor', 'comision_bancaria', 'comision_tarjeta', 'costo_financiacion', 'gastos_directos'] LOOP
    v_duenos := ARRAY(SELECT d FROM unnest(v_cobra) d WHERE k = ANY (ARRAY(SELECT jsonb_array_elements_text(v_filas -> d -> 'incluye'))));
    IF cardinality(v_duenos) > 1 OR (cardinality(v_duenos) = 1 AND k = ANY (v_cobra)) THEN v_malos := v_malos || k || v_duenos; END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['comision_vendedor', 'comision_bancaria', 'comision_tarjeta', 'costo_financiacion', 'gastos_directos'] LOOP
    v_duenos := ARRAY(SELECT d FROM unnest(v_cobra) d WHERE k = ANY (ARRAY(SELECT jsonb_array_elements_text(v_filas -> d -> 'incluye'))));
    IF k = ANY (v_malos) OR (cardinality(v_duenos) = 1 AND v_duenos[1] = ANY (v_malos)) THEN
      -- También si va dentro de un cargo que quedó "falta" (revisión de Codex, vuelta 2): ese monto no se descontó.
      v_comp := v_comp || jsonb_build_object('concepto', k, 'estado', 'falta', 'monto', NULL, 'motivo', 'inclusion_invalida');
      v_faltan := v_faltan || k;
    ELSIF cardinality(v_duenos) = 1 THEN
      -- Ya va dentro de un cargo que SÍ se descuenta: se nombra cuál.
      v_comp := v_comp || jsonb_build_object('concepto', k, 'estado', 'no_corresponde', 'monto', NULL, 'incluidoEn', v_duenos[1]);
    ELSIF v_filas ? k AND v_filas -> k ->> 'tipo' <> 'no_corresponde' AND jsonb_typeof(v_filas -> k -> 'valor') IS DISTINCT FROM 'number' THEN
      v_comp := v_comp || jsonb_build_object('concepto', k, 'estado', 'falta', 'monto', NULL);   -- sin valor nunca es "cargado"
      v_faltan := v_faltan || k;
    ELSIF v_filas ? k THEN
      IF v_filas -> k ->> 'tipo' = 'no_corresponde' THEN
        v_comp := v_comp || jsonb_build_object('concepto', k, 'estado', 'no_corresponde', 'monto', NULL);
      ELSE
        v_monto := CASE v_filas -> k ->> 'tipo' WHEN 'porcentaje' THEN round(p_precio_usd * (v_filas -> k ->> 'valor')::NUMERIC / 100, 2)
                                                 ELSE round((v_filas -> k ->> 'valor')::NUMERIC, 2) END;
        v_comp := v_comp || jsonb_build_object('concepto', k, 'estado', 'cargado', 'monto', v_monto);
        v_cargado := v_cargado + v_monto;
      END IF;
    ELSIF v_metodo = 'contado' AND k IN ('comision_tarjeta', 'costo_financiacion') THEN
      -- De contado no hay tarjeta ni financiación (por definición del plan, no por un valor supuesto).
      v_comp := v_comp || jsonb_build_object('concepto', k, 'estado', 'no_corresponde', 'monto', NULL);
    ELSE
      v_comp := v_comp || jsonb_build_object('concepto', k, 'estado', 'falta', 'monto', NULL);
      v_faltan := v_faltan || k;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('componentes', v_comp, 'faltan', to_jsonb(v_faltan), 'cargado', v_cargado);
END $$;

CREATE OR REPLACE FUNCTION public.mm_rentabilidad_estimada(p_secreto TEXT, p_actor JSONB, p_negocio TEXT, p_unidades TEXT[], p_pago JSONB DEFAULT NULL) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE l RECORD; v_cot JSONB; v_pag JSONB; v_plan JSONB; s public.stock; v_pre JSONB; v_total NUMERIC; v_precio NUMERIC; v_c JSONB;
  v_rent NUMERIC; v_lista JSONB := '[]'::jsonb;
BEGIN
  l := public.mm__lectura(p_secreto, p_actor, p_negocio);
  IF l.v_error IS NOT NULL THEN RETURN l.v_error; END IF;
  IF p_unidades IS NULL OR cardinality(p_unidades) < 1 OR cardinality(p_unidades) > 50
     OR EXISTS (SELECT 1 FROM unnest(p_unidades) x WHERE x IS NULL OR x !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Pedí entre 1 y 50 unidades válidas.');
  END IF;
  v_cot := public.mm__cotizacion();
  IF v_cot IS NULL THEN RETURN public.mm__error(503, 'NO_DISPONIBLE', 'Falta la cotización del dólar (ref_blue) con su fecha.'); END IF;
  v_pag := public.mm__pagos();
  IF v_pag IS NULL THEN RETURN public.mm__error(503, 'NO_DISPONIBLE', 'La financiación del CRM no se puede leer.'); END IF;
  v_plan := public.mm__plan(p_pago, v_pag);
  IF v_plan IS NULL THEN RETURN public.mm__error(400, 'PAGO_INVALIDO', 'Esa forma de pago no está disponible.'); END IF;
  -- Solo las unidades que el actor puede ver (presupuestables de su marca); las demás no se mencionan.
  FOR s IN SELECT * FROM public.mm__unidades_presupuestables(l.v_marca) x WHERE x.id::TEXT = ANY (SELECT lower(y) FROM unnest(p_unidades) y) ORDER BY x.id LOOP
    v_pre := public.mm__precios(round(s.precio_ars::NUMERIC / s.cotizacion::NUMERIC)::INTEGER, (v_cot ->> 'valor')::NUMERIC, v_pag);
    v_total := public.mm__total_plan(v_pre, v_plan);
    v_precio := round(v_total / (v_cot ->> 'valor')::NUMERIC, 2);
    v_c := public.mm__componentes(l.v_marca, v_plan, v_precio, s.costo_usd);
    v_rent := v_precio - (v_c ->> 'cargado')::NUMERIC;
    v_lista := v_lista || jsonb_build_object('id', s.id, 'rubro', lower(btrim(s.categoria)), 'tipo', 'estimada', 'negocio', p_negocio, 'moneda', 'USD', 'pago', v_plan,
      'precio', v_precio, 'componentes', v_c -> 'componentes', 'faltan', v_c -> 'faltan',
      'completa', jsonb_array_length(v_c -> 'faltan') = 0, 'rentabilidad', v_rent,
      'rentabilidad_pct', CASE WHEN v_precio > 0 THEN round(v_rent * 100 / v_precio, 1) END);
  END LOOP;
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'negocio', p_negocio, 'cotizacion', v_cot, 'unidades', v_lista));
END $$;

-- ── Permisos ───────────────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.mm__rubro_rechazo(TEXT, TEXT)                              FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rubro_marca_guardar(TEXT, TEXT, BOOLEAN, BOOLEAN)          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.configuracion__ref_blue()                                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.configuracion__ref_blue_historial()                        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.configuracion__pagos_config()                              FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__solo_sql()                                             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__config_comercial_quien()                                       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__redondeo_web(DOUBLE PRECISION)                         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__cotizacion()                                           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__pagos()                                                FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__precios(INTEGER, NUMERIC, JSONB)                       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__capacidad(TEXT)                                        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__unidades_presupuestables(TEXT)                         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__unidad(public.stock, NUMERIC, JSONB)                   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__lectura(TEXT, JSONB, TEXT)                             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__plan(JSONB, JSONB)                                     FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__total_plan(JSONB, JSONB)                               FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__componentes(TEXT, JSONB, NUMERIC, NUMERIC)             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_costo_concepto_guardar(TEXT, TEXT, TEXT, INTEGER, TEXT, NUMERIC, TEXT[], TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_condiciones_vigentes(TEXT, JSONB, TEXT)                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rubros_marca_listar()                                      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_costos_conceptos_listar(TEXT)                           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_catalogo(TEXT, JSONB, TEXT)                             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_rentabilidad_estimada(TEXT, JSONB, TEXT, TEXT[], JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_condiciones_vigentes(TEXT, JSONB, TEXT)                 TO anon;
GRANT EXECUTE ON FUNCTION public.mm_catalogo(TEXT, JSONB, TEXT)                             TO anon;
GRANT EXECUTE ON FUNCTION public.mm_rentabilidad_estimada(TEXT, JSONB, TEXT, TEXT[], JSONB) TO anon;
GRANT EXECUTE ON FUNCTION public.rubro_marca_guardar(TEXT, TEXT, BOOLEAN, BOOLEAN)          TO authenticated;
GRANT EXECUTE ON FUNCTION public.rubros_marca_listar()                                      TO authenticated;
GRANT EXECUTE ON FUNCTION public.mm_costos_conceptos_listar(TEXT)                           TO authenticated;
GRANT EXECUTE ON FUNCTION public.mm_costo_concepto_guardar(TEXT, TEXT, TEXT, INTEGER, TEXT, NUMERIC, TEXT[], TEXT) TO authenticated;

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
  SELECT '46.1' AS id, 'rubros_marca con los 14 rubros del contrato; solo iphone presupuestable; herramienta nunca' AS control,
         (SELECT count(*) FROM public.rubros_marca WHERE rubro IN ('iphone','android','mac','ipad','watch','audio','accesorio','gaming','repuesto','herramienta','otro','perfumeria','decant','combo')) = 14
         AND NOT EXISTS (SELECT 1 FROM public.rubros_marca WHERE presupuestable_mm AND rubro <> 'iphone')
         AND NOT EXISTS (SELECT 1 FROM public.rubros_marca WHERE rubro = 'herramienta' AND (presupuestable_mm OR vendible_mm)) AS ok
  UNION ALL SELECT '46.2', 'Tablas nuevas con RLS y sin acceso de anon ni authenticated',
         (SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN ('public.rubros_marca'::regclass, 'public.cotizacion_historial'::regclass,
            'public.mm_costos_conceptos'::regclass, 'public.mm_costos_conceptos_historial'::regclass))
         AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['rubros_marca', 'cotizacion_historial', 'mm_costos_conceptos', 'mm_costos_conceptos_historial']) t,
                                       unnest(ARRAY['anon', 'authenticated']) r
                          WHERE has_table_privilege(r, 'public.' || t, 'SELECT') OR has_table_privilege(r, 'public.' || t, 'INSERT')
                             OR has_table_privilege(r, 'public.' || t, 'UPDATE') OR has_table_privilege(r, 'public.' || t, 'DELETE'))
  UNION ALL SELECT '46.3', 'Las 3 lecturas las ejecuta solo anon; las 2 pantallas de admin solo authenticated; los ayudantes nadie',
         NOT EXISTS (SELECT 1 FROM unnest(ARRAY['public.mm_condiciones_vigentes(text, jsonb, text)', 'public.mm_catalogo(text, jsonb, text)',
                                                'public.mm_rentabilidad_estimada(text, jsonb, text, text[], jsonb)']) f
                      WHERE NOT has_function_privilege('anon', f::regprocedure, 'EXECUTE') OR has_function_privilege('authenticated', f::regprocedure, 'EXECUTE')
                         OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a WHERE p.oid = f::regprocedure AND a.grantee = 0))
         AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['public.rubro_marca_guardar(text, text, boolean, boolean)',
                                                    'public.mm_costo_concepto_guardar(text, text, text, integer, text, numeric, text[], text)']) f
                          WHERE NOT has_function_privilege('authenticated', f::regprocedure, 'EXECUTE') OR has_function_privilege('anon', f::regprocedure, 'EXECUTE'))
         AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, unnest(ARRAY['anon', 'authenticated']) r
                          WHERE n.nspname = 'public' AND (p.proname LIKE 'mm\_\_%' OR p.proname LIKE 'configuracion\_\_%') AND has_function_privilege(r, p.oid, 'EXECUTE'))
  UNION ALL SELECT '46.4', 'Los 4 disparadores de ref_blue (alta, cambio, borrado e historial) están instalados y prendidos',
         (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.configuracion'::regclass AND tgenabled IN ('O', 'A')
            AND tgname IN ('configuracion_ref_blue_alta_tg', 'configuracion_ref_blue_cambio_tg', 'configuracion_ref_blue_baja_tg', 'configuracion_ref_blue_historial_tg')) = 4
  UNION ALL SELECT '46.7', 'pagos_config solo lo cambian los admins comerciales (disparadores prendidos)',
         (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.configuracion'::regclass AND tgenabled IN ('O', 'A')
            AND tgname IN ('configuracion_pagos_config_alta_tg', 'configuracion_pagos_config_cambio_tg', 'configuracion_pagos_config_baja_tg')) = 3
  UNION ALL SELECT '46.8', 'Todos los costos cargados tienen un valor válido (si sale ❌: corregirlos en Panel → Mood Manager)',
         NOT EXISTS (SELECT 1 FROM public.mm_costos_conceptos WHERE NOT COALESCE((tipo = 'no_corresponde' AND valor IS NULL)
            OR (tipo = 'porcentaje' AND valor IS NOT NULL AND valor >= 0 AND valor <= 100)
            OR (tipo = 'fijo_usd' AND valor IS NOT NULL AND valor >= 0 AND valor <= 100000), false))
  UNION ALL SELECT '46.5', 'La financiación de pagos_config se puede usar (si sale ❌: revisar Panel → Financiación con tarjeta)', public.mm__pagos() IS NOT NULL
  UNION ALL SELECT '46.6', 'La cotización tiene fecha (si sale ❌: es lo esperado recién corrido; un admin actualiza ref_blue una vez desde el CRM web)', public.mm__cotizacion() IS NOT NULL
) c ORDER BY id;

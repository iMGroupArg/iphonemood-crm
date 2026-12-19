-- ============================================================================
--  mm_autorizaciones — Mood Manager ↔ CRM: foto histórica de lo vendido (C16) y resolución de autorizaciones (C7)
--
--  PENDIENTE DE CORRER (script 47). DESPUÉS del 44 (mm_base), 45 (mm_canje) y 46 (mm_comercial). Idempotente.
--  Contrato 1.2 §3, §5, §6, §6.2. Correrlo con el rol postgres (SQL Editor de Supabase).
--  Necesita el 44 ACTUALIZADO (controla el rol antes de registrar una operación): si no está, este script se frena sin
--  cambiar nada. Volver a correr el 45 después de este ya no reemplaza la referencia (el 45 lo detecta y la deja).
--
--  QUÉ CREA
--    · C16 — la foto de lo vendido: cada renglón de venta (venta_items) guarda categoría, modelo, capacidad, estado
--      estético, estado funcional y batería del equipo TAL COMO ESTABAN en el stock cuando se vendió (o cuando el renglón
--      se vinculó al stock). La toma la base (nadie la manda ni la edita) y un cambio posterior del stock NO la toca.
--      También el PRECIO (vendido_precio_usd) y el equipo fotografiado (vendido_stock_id): editar precio_usd después no
--      cambia la referencia. Desvincular el renglón del stock (o borrar el equipo, si la base lo pone en NULL) y volver a
--      vincular ESE MISMO equipo conservan la foto. Vincularlo a OTRO equipo tampoco la pisa (la foto es inalterable): queda
--      la original con el motivo 'equipo_cambiado' y deja de ser referencia. Un renglón que nunca tuvo foto la toma al
--      vincularse (motivo 'foto_posterior_a_la_venta'). La referencia del Plan Canje se calcula SOLO con esa foto.
--      SOLO INFORMACIÓN VERIFICABLE (decisión de Angel, 13/12): es referencia válida únicamente la foto tomada en el ALTA
--      del renglón y dentro de las 24 h de registrada la venta (vendido_referencia_motivo NULL). Cualquier otra queda
--      guardada con el MOTIVO por el que no vale y nunca es referencia:
--        · 'venta_anterior_a_la_foto': ventas que ya existían al correr este script. NO se les toma foto: el stock de hoy
--          no prueba cómo estaba el equipo al venderse (no se inventan estados, batería ni precio).
--        · 'foto_posterior_a_la_venta': la foto se tomó al vincular el renglón después (o al darlo de alta más de 24 h
--          después de registrada la venta): muestra el stock de ese momento, no el de la venta.
--        · 'foto_del_stock_actual': foto que tomó una versión anterior de este script con el stock del día (solo puede
--          existir en una base de pruebas): se conserva pero no vale.
--        · 'sin_equipo_de_stock' / 'equipo_no_encontrado': no hay equipo del que tomar la foto.
--        · 'venta_cargada_tarde': la venta se registró más de un día después de su fecha de venta: la foto muestra el stock
--          del día en que se cargó, no el del día en que se vendió. (También se controla al leer: si después se le cambia
--          la fecha de venta a una anterior, deja de valer.)
--        · 'renglon_movido': el renglón se pasó a otra venta después de la foto: la foto queda, pero ya no prueba esa venta.
--        · 'equipo_cambiado': al renglón se le cambió el equipo de stock por otro: la foto original queda y no vale.
--      Los relojes son los de la escritura efectiva (clock_timestamp), no los del inicio de la transacción.
--      Una referencia con foto pero sin estado completo tampoco se usa (la referencia dice "estado_sin_registrar").
--    · C7 — autorizaciones: resolver (aprobar o rechazar) un canje que superó el umbral. Solo un admin comercial con esa
--      marca, desde Mood Manager (mm_autorizacion_resolver, con el registro de operaciones del 44) o desde el CRM web
--      (autorizacion_resolver_web). Atada a la versión del canje y a la huella de sus condiciones: con una versión, una
--      huella o una configuración viejas → AUTORIZACION_DESACTUALIZADA; ya resuelta → YA_RESUELTA. Listados para Mood
--      Manager (admin: todas las de la marca; vendedor: las suyas) y para el Panel del CRM web.
--    · Lectura de la configuración del Plan Canje para el Panel (canje_configuracion_leer_web; el cambio ya existe en el 45).
--
--  ORDEN DE BLOQUEO (el mismo que revalorar y que el cambio de configuración): actor → canje → configuración del canje
--  (compartida) → presupuesto que usa esa versión (si el 49 está) → autorización. Dos admins a la vez: uno resuelve y el otro recibe YA_RESUELTA.
--
--  QUÉ NO HACE (va en el script 48, que se corre DESPUÉS de publicar los formularios nuevos del CRM web)
--    · No exige el estado del usado al cargar stock: hoy el alta por trade-in en una venta, la compra a proveedor y la
--      división de lotes pueden guardar un usado sin estado funcional. Exigirlo antes de publicar esos formularios
--      frenaría ventas reales.
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '10s';  -- si una tabla está ocupada más de 10 s, se cancela sin cambiar nada (plan, §3)

-- El 44 tiene que ser el que controla el rol ANTES de registrar una operación (si no, un vendedor podría resolver).
DO $$ BEGIN
  IF COALESCE((SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.mm__operacion_admitir(public.comercial_usuarios, uuid, text, text, text)')), '')
     NOT LIKE '%NOT public.mm__permite(u.rol, p_tipo)%' THEN
    RAISE EXCEPTION 'Falta correr el script 44 actualizado (mm_base): correlo primero y después este.';
  END IF;
END $$;

-- Un canje con referencia guardado ANTES del 47 la sacó de una versión vieja del 45 que leía el estado del stock de hoy
-- (decisión 2.3: no es verificable). Ninguna base real tiene canjes; si una de pruebas los tiene, se frena para revisarla.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'venta_items' AND column_name = 'vendido_foto_en')
     AND to_regclass('public.canje_versiones') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.canje_versiones WHERE referencia_usd_cent IS NOT NULL) THEN
    RAISE EXCEPTION 'Hay canjes con referencia calculada antes del script 47 (con el stock de hoy): revisarlos a mano antes de seguir.';
  END IF;
END $$;

-- ── 1 · C16: la foto de lo vendido ───────────────────────────────────────────
ALTER TABLE public.venta_items
  ADD COLUMN IF NOT EXISTS vendido_categoria   TEXT,
  ADD COLUMN IF NOT EXISTS vendido_modelo      TEXT,
  ADD COLUMN IF NOT EXISTS vendido_capacidad   TEXT,
  ADD COLUMN IF NOT EXISTS vendido_estetico    TEXT,
  ADD COLUMN IF NOT EXISTS vendido_funcional   TEXT,
  ADD COLUMN IF NOT EXISTS vendido_bateria     INTEGER,
  ADD COLUMN IF NOT EXISTS vendido_precio_usd  NUMERIC,
  ADD COLUMN IF NOT EXISTS vendido_foto_en     TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS vendido_foto_origen TEXT,
  ADD COLUMN IF NOT EXISTS vendido_referencia_motivo TEXT,
  -- Lo que la venta decía al tomar la foto (revisión integral): si después cambia la fecha o se marca/desmarca regalo,
  -- la foto deja de valer en vez de pasar a ganar o a contar.
  ADD COLUMN IF NOT EXISTS vendido_venta_fecha DATE,
  ADD COLUMN IF NOT EXISTS vendido_es_regalo   BOOLEAN,
  -- La hora de carga de la venta al fotografiar: desempata ventas del mismo día sin depender de la venta viva.
  ADD COLUMN IF NOT EXISTS vendido_venta_creada TIMESTAMPTZ;
-- El equipo fotografiado (mismo tipo que stock_id): volver a vincular ESE equipo conserva la foto; otro equipo la renueva.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'venta_items' AND column_name = 'vendido_stock_id') THEN
    EXECUTE format('ALTER TABLE public.venta_items ADD COLUMN vendido_stock_id %s',
      (SELECT format_type(a.atttypid, a.atttypmod) FROM pg_attribute a WHERE a.attrelid = 'public.venta_items'::regclass AND a.attname = 'stock_id' AND NOT a.attisdropped));
  END IF;
END $$;
-- Una foto sin equipo fotografiado solo puede venir de una versión de prueba anterior de este script: no se adivina su
-- precio ni su equipo (el precio del renglón pudo cambiar). Se frena para revisarlo a mano.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.venta_items WHERE vendido_foto_en IS NOT NULL AND vendido_stock_id IS NULL) THEN
    RAISE EXCEPTION 'Hay fotos de lo vendido tomadas por una versión anterior del script 47 (sin equipo ni precio fotografiados): revisarlas a mano antes de seguir.';
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venta_items_foto_origen_ck') THEN
    ALTER TABLE public.venta_items ADD CONSTRAINT venta_items_foto_origen_ck
      CHECK (vendido_foto_origen IS NULL OR vendido_foto_origen IN ('alta', 'vinculo', 'migracion'));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venta_items_referencia_motivo_ck') THEN
    ALTER TABLE public.venta_items ADD CONSTRAINT venta_items_referencia_motivo_ck
      CHECK (vendido_referencia_motivo IS NULL OR vendido_referencia_motivo IN
             ('venta_anterior_a_la_foto', 'foto_posterior_a_la_venta', 'foto_del_stock_actual', 'sin_equipo_de_stock', 'equipo_no_encontrado',
              'venta_cargada_tarde', 'renglon_movido', 'equipo_cambiado', 'estado_incompleto', 'regalo'));
  END IF;
END $$;
-- Una base donde corrió una versión anterior del 47 tiene la lista corta: se reemplaza por la completa (mismo nombre).
DO $$ BEGIN
  IF pg_get_constraintdef((SELECT oid FROM pg_constraint WHERE conname = 'venta_items_referencia_motivo_ck')) NOT LIKE '%regalo%' THEN
    ALTER TABLE public.venta_items DROP CONSTRAINT venta_items_referencia_motivo_ck;
    ALTER TABLE public.venta_items ADD CONSTRAINT venta_items_referencia_motivo_ck
      CHECK (vendido_referencia_motivo IS NULL OR vendido_referencia_motivo IN
             ('venta_anterior_a_la_foto', 'foto_posterior_a_la_venta', 'foto_del_stock_actual', 'sin_equipo_de_stock', 'equipo_no_encontrado',
              'venta_cargada_tarde', 'renglon_movido', 'equipo_cambiado', 'estado_incompleto', 'regalo'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS venta_items_foto_modelo_idx ON public.venta_items (vendido_modelo, vendido_capacidad) WHERE vendido_foto_en IS NOT NULL;

-- La batería del stock como entero de 1 a 100, o vacía (un valor raro no se convierte en otro).
CREATE OR REPLACE FUNCTION public.mm__bateria_foto(p NUMERIC) RETURNS INTEGER
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN p IS NOT NULL AND p = trunc(p) AND p BETWEEN 1 AND 100 THEN p::INTEGER END
$$;

-- La foto la pone SIEMPRE la base: en el alta del renglón, o cuando se le cambia el equipo de stock por OTRO (vincular un
-- renglón cargado a mano, corregir el equipo). Cualquier otro cambio del renglón (IMEI, precio, garantía) conserva la foto
-- y su motivo tal cual, y también sacarle el equipo (stock_id a NULL, a mano o por el borrado del equipo): la venta sigue
-- siendo lo que fue. Lo que mande quien escribe en esas columnas se descarta. Solo vale como referencia la foto del alta
-- tomada dentro de las 24 h de registrada la venta (en el alta o al vincular un renglón que no tenía foto); las demás
-- llevan su motivo. Un renglón sin foto de una venta de más de 24 h queda SIN foto (nunca se reconstruye con el stock de hoy).
CREATE OR REPLACE FUNCTION public.venta_items__foto() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s RECORD; v_venta TIMESTAMPTZ; v_fecha DATE;
BEGIN
  -- Un renglón con foto la conserva SIEMPRE (también si se le cambia el equipo: entonces deja de valer). Uno sin foto solo
  -- la toma al vincularlo si su venta se registró hace menos de 24 h (es tan contemporánea como el alta); si no, sigue SIN
  -- foto: el stock de hoy no reconstruye la evidencia de una venta vieja (revisión integral).
  IF TG_OP = 'UPDATE' AND OLD.vendido_foto_en IS NULL AND NEW.stock_id IS NOT NULL AND NEW.stock_id IS DISTINCT FROM OLD.stock_id THEN
    SELECT v.creado_en INTO v_venta FROM public.ventas v WHERE v.id = NEW.venta_id;
    IF v_venta IS NULL OR clock_timestamp() > v_venta + interval '24 hours' OR NEW.venta_id IS DISTINCT FROM OLD.venta_id THEN
      NEW.vendido_categoria := NULL; NEW.vendido_modelo := NULL; NEW.vendido_capacidad := NULL; NEW.vendido_estetico := NULL;
      NEW.vendido_funcional := NULL; NEW.vendido_bateria := NULL; NEW.vendido_precio_usd := NULL; NEW.vendido_stock_id := NULL;
      NEW.vendido_foto_en := NULL; NEW.vendido_foto_origen := NULL; NEW.vendido_venta_fecha := NULL; NEW.vendido_es_regalo := NULL;
      NEW.vendido_venta_creada := NULL;
      NEW.vendido_referencia_motivo := COALESCE(OLD.vendido_referencia_motivo, 'foto_posterior_a_la_venta');
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.stock_id IS NOT DISTINCT FROM OLD.stock_id OR NEW.stock_id IS NULL OR OLD.vendido_foto_en IS NOT NULL) THEN
    NEW.vendido_categoria := OLD.vendido_categoria; NEW.vendido_modelo := OLD.vendido_modelo; NEW.vendido_capacidad := OLD.vendido_capacidad;
    NEW.vendido_estetico := OLD.vendido_estetico; NEW.vendido_funcional := OLD.vendido_funcional; NEW.vendido_bateria := OLD.vendido_bateria;
    NEW.vendido_precio_usd := OLD.vendido_precio_usd; NEW.vendido_stock_id := OLD.vendido_stock_id;
    NEW.vendido_foto_en := OLD.vendido_foto_en; NEW.vendido_foto_origen := OLD.vendido_foto_origen;
    NEW.vendido_referencia_motivo := OLD.vendido_referencia_motivo;
    NEW.vendido_venta_fecha := OLD.vendido_venta_fecha; NEW.vendido_es_regalo := OLD.vendido_es_regalo; NEW.vendido_venta_creada := OLD.vendido_venta_creada;
    -- Pasar el renglón a OTRA venta conserva la foto, pero ya no prueba esa venta: deja de valer como referencia.
    IF NEW.venta_id IS DISTINCT FROM OLD.venta_id AND OLD.vendido_foto_en IS NOT NULL THEN
      NEW.vendido_referencia_motivo := COALESCE(OLD.vendido_referencia_motivo, 'renglon_movido');
    END IF;
    IF OLD.vendido_foto_en IS NOT NULL AND NEW.stock_id IS NOT NULL AND NEW.stock_id IS DISTINCT FROM OLD.vendido_stock_id THEN
      NEW.vendido_referencia_motivo := COALESCE(NEW.vendido_referencia_motivo, 'equipo_cambiado');
    END IF;
    RETURN NEW;
  END IF;
  NEW.vendido_categoria := NULL; NEW.vendido_modelo := NULL; NEW.vendido_capacidad := NULL; NEW.vendido_estetico := NULL;
  NEW.vendido_funcional := NULL; NEW.vendido_bateria := NULL; NEW.vendido_precio_usd := NULL; NEW.vendido_stock_id := NULL;
  NEW.vendido_foto_en := NULL; NEW.vendido_foto_origen := NULL; NEW.vendido_referencia_motivo := 'sin_equipo_de_stock';
  NEW.vendido_venta_fecha := NULL; NEW.vendido_es_regalo := NULL;
  NEW.vendido_venta_creada := NULL;
  IF NEW.stock_id IS NOT NULL THEN
    -- Una venta registrada hace más de 24 h no se fotografía (alta o vínculo): el stock de hoy no prueba cómo era el
    -- equipo vendido. Queda SIN foto y con el motivo (revisión integral, vuelta 2).
    SELECT v.creado_en, v.fecha_venta INTO v_venta, v_fecha FROM public.ventas v WHERE v.id = NEW.venta_id;
    IF v_venta IS NULL OR clock_timestamp() > v_venta + interval '24 hours' THEN
      NEW.vendido_referencia_motivo := 'foto_posterior_a_la_venta';
      RETURN NEW;
    END IF;
    NEW.vendido_referencia_motivo := 'equipo_no_encontrado';
    SELECT st.categoria, st.modelo, st.storage, st.estado_producto, st.estado_funcional, st.bateria_pct INTO s
      FROM public.stock st WHERE st.id = NEW.stock_id;
    IF FOUND THEN
      NEW.vendido_categoria := NULLIF(btrim(s.categoria), '');
      NEW.vendido_modelo := NULLIF(btrim(s.modelo), '');
      NEW.vendido_capacidad := NULLIF(btrim(s.storage), '');
      NEW.vendido_estetico := NULLIF(btrim(s.estado_producto), '');
      NEW.vendido_funcional := NULLIF(btrim(s.estado_funcional), '');
      NEW.vendido_bateria := public.mm__bateria_foto(s.bateria_pct::NUMERIC);
      NEW.vendido_precio_usd := NEW.precio_usd;
      NEW.vendido_stock_id := NEW.stock_id;
      NEW.vendido_foto_en := clock_timestamp();
      NEW.vendido_foto_origen := CASE TG_OP WHEN 'INSERT' THEN 'alta' ELSE 'vinculo' END;
      SELECT v.creado_en, v.fecha_venta INTO v_venta, v_fecha FROM public.ventas v WHERE v.id = NEW.venta_id;
      NEW.vendido_venta_fecha := v_fecha;
      NEW.vendido_venta_creada := v_venta;
      NEW.vendido_es_regalo := COALESCE(NEW.es_regalo, FALSE);
      NEW.vendido_referencia_motivo := CASE WHEN v_venta IS NULL OR clock_timestamp() > v_venta + interval '24 hours'
                                              THEN 'foto_posterior_a_la_venta'
                                            -- Una venta de días atrás cargada hoy: la foto es del stock de hoy, no del día de la venta.
                                            WHEN v_fecha IS NULL OR v_fecha < (clock_timestamp() AT TIME ZONE 'America/Argentina/Buenos_Aires')::DATE - 1
                                              THEN 'venta_cargada_tarde'
                                            WHEN COALESCE(NEW.es_regalo, FALSE) THEN 'regalo'
                                            -- Un usado sin los tres datos del estado no prueba nada: queda anotado por qué.
                                            WHEN lower(btrim(COALESCE(s.categoria, ''))) = 'iphone' AND s.estado_producto IS DISTINCT FROM 'Nuevo / Sellado'
                                                 AND (NEW.vendido_estetico IS NULL OR NEW.vendido_funcional IS NULL OR NEW.vendido_bateria IS NULL)
                                              THEN 'estado_incompleto' END;
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Ventas que ya existían: NO se les toma foto (el stock de hoy no prueba cómo estaba el equipo al venderse). Solo se
-- anota el motivo, ANTES de prender el disparador. Una foto 'migracion' de una versión anterior de este script (tomada con
-- el stock del día) se conserva pero queda marcada: nunca es referencia. Volver a correrlo no cambia nada (el disparador
-- siempre deja foto o motivo, así que solo quedan sin ninguno los renglones de antes del script).
DROP TRIGGER IF EXISTS venta_items_foto_tg ON public.venta_items;
UPDATE public.venta_items
   SET vendido_referencia_motivo = CASE WHEN vendido_foto_origen = 'migracion' THEN 'foto_del_stock_actual' ELSE 'venta_anterior_a_la_foto' END
 WHERE vendido_referencia_motivo IS NULL AND (vendido_foto_en IS NULL OR vendido_foto_origen = 'migracion');
CREATE TRIGGER venta_items_foto_tg BEFORE INSERT OR UPDATE ON public.venta_items
  FOR EACH ROW EXECUTE FUNCTION public.venta_items__foto();

-- La referencia del Plan Canje, SOLO con la foto (reemplaza la del 45, que leía el stock en vivo). Mismo criterio de
-- ventas que cuentan; un renglón sin foto no cuenta (nunca se adivina el equipo). Una foto sin respaldo histórico
-- (vendido_referencia_motivo no vacío) sale SIN estado: nunca coincide con un pedido y, si son las únicas de ese modelo y
-- capacidad, la referencia dice "estado_sin_registrar".
CREATE OR REPLACE FUNCTION public.mm__ventas_usadas(p_modelo TEXT, p_capacidad TEXT)
RETURNS TABLE (precio_cent BIGINT, fecha DATE, cargada TIMESTAMPTZ, venta_id BIGINT, item_id BIGINT, estetico TEXT, funcional TEXT, bateria INTEGER)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  -- Vale la foto sin motivo y cuya venta sigue diciendo lo mismo que al fotografiarla (fecha, no regalo). La fecha y el
  -- orden salen de la foto, no de la venta viva: un cambio posterior la deja sin valor, nunca la hace ganar.
  WITH f AS (
    SELECT vi.*, vi.vendido_venta_creada AS v_creado,
           (vi.vendido_referencia_motivo IS NULL AND vi.vendido_venta_fecha IS NOT NULL AND v.fecha_venta = vi.vendido_venta_fecha
            AND vi.vendido_es_regalo IS FALSE AND COALESCE(vi.es_regalo, FALSE) = FALSE AND vi.venta_id = v.id) AS vale
      FROM public.venta_items vi
      JOIN public.ventas v ON v.id = vi.venta_id
     WHERE vi.vendido_foto_en IS NOT NULL
       AND lower(btrim(COALESCE(vi.vendido_categoria, ''))) = 'iphone'
       AND vi.vendido_estetico IS DISTINCT FROM 'Nuevo / Sellado'
       AND vi.vendido_modelo = p_modelo AND vi.vendido_capacidad = p_capacidad
       AND v.estado IS DISTINCT FROM 'anulada'
       AND COALESCE(vi.es_regalo, FALSE) = FALSE
       AND vi.vendido_precio_usd > 0
       AND v.fecha_venta IS NOT NULL AND v.fecha_venta <= CURRENT_DATE + 1)
  SELECT round(f.vendido_precio_usd * 100)::BIGINT, COALESCE(f.vendido_venta_fecha, CURRENT_DATE - 36500), f.v_creado, f.venta_id, f.id,
         CASE WHEN f.vale THEN f.vendido_estetico END, CASE WHEN f.vale THEN f.vendido_funcional END, CASE WHEN f.vale THEN f.vendido_bateria END
    FROM f
  UNION ALL
  -- Renglones SIN foto (ventas de antes del 47 o vinculadas tarde): nunca dan estado ni precio de referencia, solo dicen
  -- que hubo ventas de ese modelo sin evidencia verificable ("estado_sin_registrar" en vez de "nunca_vendido").
  SELECT 1, CURRENT_DATE - 36500, v.creado_en, v.id, vi.id, NULL::TEXT, NULL::TEXT, NULL::INTEGER
    FROM public.venta_items vi
    JOIN public.ventas v ON v.id = vi.venta_id
    JOIN public.stock  s ON s.id = vi.stock_id
   WHERE vi.vendido_foto_en IS NULL
     AND lower(btrim(COALESCE(s.categoria, ''))) = 'iphone'
     AND s.estado_producto IS DISTINCT FROM 'Nuevo / Sellado'
     AND s.modelo = p_modelo AND s.storage = p_capacidad
     AND v.estado IS DISTINCT FROM 'anulada'
     AND COALESCE(vi.es_regalo, FALSE) = FALSE
$$;

-- ── 2 · C7: autorizaciones ───────────────────────────────────────────────────
-- Lo que se ve de una autorización (Mood Manager y Panel). Las condiciones son las que se autorizan; nunca datos de la
-- venta de referencia (solo su precio y fecha) ni del cliente (la conversación va como referencia opaca).
CREATE OR REPLACE FUNCTION public.mm__autorizacion_publica(a public.autorizaciones) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', a.id, 'tipo', a.tipo, 'estado', a.estado,
    'objeto', jsonb_build_object('tipo', a.objeto_tipo, 'id', a.objeto_id, 'version', a.objeto_version),
    'huella', a.huella,
    'condiciones', jsonb_build_object(
      'equipo', a.condiciones -> 'equipo',
      'valor', (a.condiciones ->> 'valor_centavos')::NUMERIC / 100, 'moneda', a.condiciones ->> 'moneda',
      'referencia', CASE WHEN a.condiciones ->> 'referencia_usd_cent' IS NULL THEN NULL
                    ELSE jsonb_build_object('valor', (a.condiciones ->> 'referencia_usd_cent')::NUMERIC / 100, 'fecha', a.condiciones ->> 'referencia_fecha') END,
      'porcentaje', (a.condiciones ->> 'porcentaje')::NUMERIC, 'umbral', (a.condiciones ->> 'umbral')::INTEGER,
      'configVersion', (a.condiciones ->> 'config_version')::INTEGER),
    'marca', a.marca, 'conversacionRef', a.conversacion_ref,
    'pedidaPor', (SELECT nombre FROM public.comercial_usuarios WHERE id = a.pedida_por),
    'pedidaEn', to_char(a.pedida_en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'resueltaPor', (SELECT nombre FROM public.comercial_usuarios WHERE id = a.resuelta_por),
    'resueltaEn', to_char(a.resuelta_en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'canal', CASE a.canal WHEN 'mood_manager' THEN 'mm' WHEN 'crm_web' THEN 'web' END,
    'nota', NULLIF(a.nota, ''))
$$;

-- Gancho de C8 (bloque D): el presupuesto que esperaba este canje queda vigente (aprobado, si todos sus canjes están en
-- regla) o canje_rechazado. Lo hace el script 49 SOLO si ya existe: el orden de los scripts no importa.
CREATE OR REPLACE FUNCTION public.mm__canje_al_resolver(p_canje UUID, p_version INTEGER, p_decision TEXT) RETURNS VOID
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF to_regprocedure('public.mm__presupuestos_al_cambiar_canje(uuid, integer, text)') IS NOT NULL THEN
    PERFORM public.mm__presupuestos_al_cambiar_canje(p_canje, p_version, p_decision);
  END IF;
END $$;

-- El núcleo común de las dos entradas. El admin YA está controlado (y su fila bloqueada) por quien llama.
-- Devuelve { status, cuerpo } (como las demás funciones de Mood Manager) y el canje para atar la operación.
CREATE OR REPLACE FUNCTION public.mm__autorizacion_resolver_nucleo(u public.comercial_usuarios, p_autorizacion_id UUID, p_cuerpo JSONB,
    p_canal TEXT, OUT r JSONB, OUT o_canje UUID, OUT o_conversacion TEXT)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a public.autorizaciones;
  c public.canjes;
  cfg public.canje_configuracion;
  v public.canje_versiones;
  v_decision TEXT := p_cuerpo ->> 'decision';
  v_nota TEXT := btrim(COALESCE(p_cuerpo ->> 'nota', ''));
BEGIN
  -- Primero se ubica (sin bloquear) para llegar al canje; después se bloquea en el orden común.
  SELECT * INTO a FROM public.autorizaciones WHERE id = p_autorizacion_id;
  IF NOT FOUND OR NOT a.marca = ANY (u.marcas) OR a.objeto_tipo <> 'canje' THEN
    r := public.mm__error(404, 'NO_EXISTE', 'Esa autorización no existe.'); RETURN;
  END IF;
  SELECT * INTO c FROM public.canjes WHERE id = a.objeto_id FOR UPDATE;
  o_canje := c.id; o_conversacion := c.conversacion_ref;   -- desde acá, la operación queda atada a ESTE canje
  SELECT * INTO cfg FROM public.canje_configuracion WHERE marca = c.marca FOR SHARE;
  IF to_regprocedure('public.mm__presupuesto_de_version_bloquear(uuid, integer)') IS NOT NULL THEN
    PERFORM public.mm__presupuesto_de_version_bloquear(c.id, a.objeto_version);
  END IF;
  SELECT * INTO a FROM public.autorizaciones WHERE id = p_autorizacion_id FOR UPDATE;

  IF jsonb_typeof(p_cuerpo) IS DISTINCT FROM 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_cuerpo) k WHERE k NOT IN ('objetoVersion', 'huellaCondiciones', 'decision', 'nota'))
     OR jsonb_typeof(p_cuerpo -> 'objetoVersion') IS DISTINCT FROM 'number' OR (p_cuerpo ->> 'objetoVersion') !~ '^[0-9]{1,9}$'
     OR jsonb_typeof(p_cuerpo -> 'huellaCondiciones') IS DISTINCT FROM 'string' OR (p_cuerpo ->> 'huellaCondiciones') !~ '^[0-9a-f]{64}$'
     OR jsonb_typeof(p_cuerpo -> 'decision') IS DISTINCT FROM 'string' OR v_decision NOT IN ('aprobar', 'rechazar')
     OR (p_cuerpo ? 'nota' AND jsonb_typeof(p_cuerpo -> 'nota') <> 'null' AND (jsonb_typeof(p_cuerpo -> 'nota') <> 'string' OR length(v_nota) > 500)) THEN
    r := public.mm__error(400, 'DATOS_INVALIDOS', 'Faltan datos para resolver (versión, huella y decisión).'); RETURN;
  END IF;

  IF a.estado IN ('aprobada', 'rechazada', 'consumida') THEN
    r := public.mm__error(409, 'YA_RESUELTA', 'Esa autorización ya se resolvió.'); RETURN;
  END IF;
  SELECT * INTO v FROM public.canje_versiones WHERE canje_id = c.id AND version = a.objeto_version;
  -- Desactualizada: anulada, o lo que vio el admin ya no es lo vigente (versión, huella, configuración del canje).
  IF a.estado <> 'pedida' OR (p_cuerpo ->> 'objetoVersion')::INTEGER <> a.objeto_version OR p_cuerpo ->> 'huellaCondiciones' <> a.huella
     OR c.version_actual <> a.objeto_version OR v.estado <> 'pendiente' OR cfg.marca IS NULL
     OR (a.condiciones ->> 'config_version')::INTEGER IS DISTINCT FROM cfg.version THEN
    r := public.mm__error(409, 'AUTORIZACION_DESACTUALIZADA', 'El canje o la configuración cambiaron: esa autorización ya no vale.'); RETURN;
  END IF;
  -- Un borrador que venció no se autoriza (contrato §6): su pedido queda anulado (script 49, si existe).
  IF to_regprocedure('public.mm__presupuesto_de_version_vencido(uuid, integer)') IS NOT NULL THEN
    IF public.mm__presupuesto_de_version_vencido(c.id, a.objeto_version) THEN
      UPDATE public.autorizaciones SET estado = 'anulada', anulada_motivo = 'presupuesto vencido' WHERE id = a.id;
      r := public.mm__error(409, 'AUTORIZACION_DESACTUALIZADA', 'El presupuesto que esperaba este canje venció o cambió: esa autorización ya no vale.'); RETURN;
    END IF;
  END IF;

  UPDATE public.autorizaciones SET estado = CASE v_decision WHEN 'aprobar' THEN 'aprobada' ELSE 'rechazada' END,
         resuelta_por = u.id, resuelta_en = now(), canal = p_canal, nota = v_nota
   WHERE id = a.id RETURNING * INTO a;
  UPDATE public.canje_versiones SET estado = CASE v_decision WHEN 'aprobar' THEN 'autorizada' ELSE 'rechazada' END
   WHERE canje_id = c.id AND version = a.objeto_version;
  PERFORM public.mm__canje_al_resolver(c.id, a.objeto_version, v_decision);
  r := jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'autorizacion', public.mm__autorizacion_publica(a)));
END $$;

-- Mood Manager: POST autorizaciones/:id/resolver. Solo admin (mm__permite, §3); idempotente por operacionId.
CREATE OR REPLACE FUNCTION public.mm_autorizacion_resolver(p_secreto TEXT, p_actor JSONB, p_operacion_id UUID, p_negocio TEXT,
    p_autorizacion_id UUID, p_cuerpo JSONB) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  u public.comercial_usuarios;
  r JSONB; v_canje UUID; v_conv TEXT;
  v_marca TEXT := public.mm__marca(p_negocio);
BEGIN
  PERFORM public.mm__entrada(p_secreto, true);
  u := public.mm__actor(p_actor, true);
  r := public.mm__operacion_admitir(u, p_operacion_id,
         public.mm__huella(p_negocio, 'POST', 'autorizaciones/' || COALESCE(p_autorizacion_id::text, '') || '/resolver', p_cuerpo), 'autorizacion_resolver', v_marca);
  IF r IS NOT NULL THEN RETURN r; END IF;
  IF v_marca IS NULL THEN RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(400, 'DATOS_INVALIDOS', 'Ese negocio no existe.')); END IF;
  -- Otra marca declarada: como si no existiera (no se revela nada).
  IF NOT EXISTS (SELECT 1 FROM public.autorizaciones WHERE id = p_autorizacion_id AND marca = v_marca) THEN
    RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(404, 'NO_EXISTE', 'Esa autorización no existe.'));
  END IF;
  SELECT n.r, n.o_canje, n.o_conversacion INTO r, v_canje, v_conv FROM public.mm__autorizacion_resolver_nucleo(u, p_autorizacion_id, p_cuerpo, 'mood_manager') n;
  IF v_canje IS NULL THEN RETURN public.mm__operacion_terminar(u, p_operacion_id, r); END IF;
  RETURN public.mm__operacion_terminar(u, p_operacion_id, r, 'canje', v_canje::text, v_conv);
END $$;

-- Cursor de las listas: la última que se vio (pedida_en con microsegundos, id). Las siguientes son las más viejas que esa.
CREATE OR REPLACE FUNCTION public.mm__autorizaciones_pagina(p_marca TEXT, p_estado TEXT, p_solo_de BIGINT, p_antes_en TIMESTAMPTZ, p_antes_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH f AS (SELECT * FROM public.autorizaciones
              WHERE marca = p_marca AND (p_estado IS NULL OR estado = p_estado) AND (p_solo_de IS NULL OR (objeto_tipo = 'canje' AND EXISTS (SELECT 1 FROM public.canjes cj WHERE cj.id = objeto_id AND cj.vendedor_id = p_solo_de)))
                AND (p_antes_en IS NULL OR (pedida_en, id) < (p_antes_en, p_antes_id))
              ORDER BY pedida_en DESC, id DESC LIMIT 201),
       p AS (SELECT * FROM f ORDER BY pedida_en DESC, id DESC LIMIT 200),
       u AS (SELECT * FROM p ORDER BY pedida_en, id LIMIT 1)
  SELECT jsonb_build_object(
    'autorizaciones', (SELECT COALESCE(jsonb_agg(public.mm__autorizacion_publica(p) ORDER BY p.pedida_en DESC, p.id DESC), '[]'::jsonb) FROM p),
    'siguiente', CASE WHEN (SELECT count(*) FROM f) > 200 THEN
      (SELECT jsonb_build_object('antesEn', to_char(u.pedida_en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), 'antesId', u.id) FROM u) END)
$$;

-- Mood Manager: GET autorizaciones?negocio&estado[&antesEn&antesId]. Admin: todas las de la marca; vendedor: las de SUS canjes (dueño del canje, como en canjes y reconciliación).
DROP FUNCTION IF EXISTS public.mm_autorizaciones_listar(TEXT, JSONB, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.mm_autorizaciones_listar(p_secreto TEXT, p_actor JSONB, p_negocio TEXT, p_estado TEXT DEFAULT NULL,
  p_antes_en TIMESTAMPTZ DEFAULT NULL, p_antes_id UUID DEFAULT NULL) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  u public.comercial_usuarios;
  v_marca TEXT := public.mm__marca(p_negocio);
  v_lista JSONB;
BEGIN
  PERFORM public.mm__entrada(p_secreto, false);
  u := public.mm__actor(p_actor, true);
  IF v_marca IS NULL THEN RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Ese negocio no existe.'); END IF;
  IF NOT v_marca = ANY (u.marcas) THEN RETURN public.mm__error(403, 'MARCA_INCORRECTA', 'No trabajás con esa marca.'); END IF;
  IF p_estado IS NOT NULL AND p_estado NOT IN ('pedida', 'aprobada', 'rechazada', 'anulada', 'consumida') THEN
    RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Ese estado no existe.');
  END IF;
  IF (p_antes_en IS NULL) <> (p_antes_id IS NULL) THEN RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'El cursor de la lista está incompleto.'); END IF;
  v_lista := public.mm__autorizaciones_pagina(v_marca, p_estado, CASE WHEN u.rol = 'admin' THEN NULL ELSE u.id END, p_antes_en, p_antes_id);
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true) || v_lista);
END $$;

-- CRM web (Panel → Mood Manager): las autorizaciones de una marca, para un admin comercial de esa marca.
-- Devuelve { autorizaciones, siguiente } (siguiente: el cursor para "Ver más", o null).
DROP FUNCTION IF EXISTS public.autorizaciones_listar_web(TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.autorizaciones_listar_web(p_marca TEXT, p_estado TEXT DEFAULT 'pedida', p_antes_en TIMESTAMPTZ DEFAULT NULL, p_antes_id UUID DEFAULT NULL) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.mm__admin_web(p_marca);
  IF p_estado IS NOT NULL AND p_estado NOT IN ('pedida', 'aprobada', 'rechazada', 'anulada', 'consumida') THEN RAISE EXCEPTION 'DATOS_INVALIDOS'; END IF;
  IF (p_antes_en IS NULL) <> (p_antes_id IS NULL) THEN RAISE EXCEPTION 'DATOS_INVALIDOS'; END IF;
  RETURN public.mm__autorizaciones_pagina(p_marca, p_estado, NULL, p_antes_en, p_antes_id);
END $$;

-- CRM web: resolver desde el Panel. Un error vuelve como excepción con su código (NO_EXISTE, YA_RESUELTA,
-- AUTORIZACION_DESACTUALIZADA, DATOS_INVALIDOS, NO_AUTORIZADO). Un doble clic: el segundo recibe YA_RESUELTA.
CREATE OR REPLACE FUNCTION public.autorizacion_resolver_web(p_autorizacion_id UUID, p_objeto_version INTEGER, p_huella TEXT, p_decision TEXT, p_nota TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  yo public.comercial_usuarios;
  v_marca TEXT;
  r JSONB;
BEGIN
  PERFORM public.mm__admin_web_previo();
  -- Solo entre las marcas del admin: una autorización de otra marca y una que no existe dicen lo mismo (NO_EXISTE).
  SELECT a.marca INTO v_marca FROM public.autorizaciones a
   WHERE a.id = p_autorizacion_id
     AND a.marca = ANY ((SELECT cu.marcas FROM public.comercial_usuarios cu WHERE cu.auth_user_id = (auth.jwt() ->> 'sub')::uuid AND cu.activo AND cu.rol = 'admin')::TEXT[]);
  IF NOT FOUND THEN RAISE EXCEPTION 'NO_EXISTE'; END IF;
  yo := public.mm__admin_web(v_marca);   -- admin de ESA marca, con su fila bloqueada hasta el final
  SELECT n.r INTO r FROM public.mm__autorizacion_resolver_nucleo(yo, p_autorizacion_id,
         jsonb_strip_nulls(jsonb_build_object('objetoVersion', p_objeto_version, 'huellaCondiciones', p_huella, 'decision', p_decision, 'nota', p_nota)), 'crm_web') n;
  -- Si el núcleo anuló el pedido (el presupuesto venció), una excepción desharía esa anulación: se devuelve el error como
  -- dato ({ok:false, codigo}) para que quede anulado (revisión integral). Los demás errores no cambiaron nada: excepción.
  IF (r ->> 'status')::INTEGER <> 200 THEN
    IF EXISTS (SELECT 1 FROM public.autorizaciones WHERE id = p_autorizacion_id AND estado = 'anulada' AND anulada_motivo = 'presupuesto vencido') THEN
      RETURN jsonb_build_object('ok', false, 'codigo', r -> 'cuerpo' ->> 'codigo');
    END IF;
    RAISE EXCEPTION '%', r -> 'cuerpo' ->> 'codigo';
  END IF;
  RETURN r -> 'cuerpo' -> 'autorizacion';
END $$;

-- CRM web: la configuración vigente del Plan Canje y sus últimos cambios (el cambio es canje_configuracion_cambiar, del 45).
CREATE OR REPLACE FUNCTION public.canje_configuracion_leer_web(p_marca TEXT) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE cfg public.canje_configuracion;
BEGIN
  PERFORM public.mm__admin_web(p_marca);
  SELECT * INTO cfg FROM public.canje_configuracion WHERE marca = p_marca;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('umbralPorcentaje', cfg.umbral_porcentaje, 'diasReferencia', cfg.dias_referencia, 'version', cfg.version,
    'actualizadaEn', to_char(cfg.actualizada_en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'actualizadaPor', cfg.actualizada_por,
    'historial', (SELECT COALESCE(jsonb_agg(jsonb_build_object('version', h.version, 'umbral', h.umbral_nuevo, 'dias', h.dias_nuevo, 'por', h.por,
                    'en', to_char(h.en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY h.version DESC), '[]'::jsonb)
                    FROM (SELECT * FROM public.canje_configuracion_historial WHERE marca = p_marca ORDER BY version DESC LIMIT 20) h));
END $$;

-- ── 3 · Permisos ─────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.mm__bateria_foto(NUMERIC)                                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.venta_items__foto()                                        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__ventas_usadas(TEXT, TEXT)                              FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__autorizacion_publica(public.autorizaciones)            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__canje_al_resolver(UUID, INTEGER, TEXT)                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__autorizacion_resolver_nucleo(public.comercial_usuarios, UUID, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_autorizacion_resolver(TEXT, JSONB, UUID, TEXT, UUID, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__autorizaciones_pagina(TEXT, TEXT, BIGINT, TIMESTAMPTZ, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_autorizaciones_listar(TEXT, JSONB, TEXT, TEXT, TIMESTAMPTZ, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.autorizaciones_listar_web(TEXT, TEXT, TIMESTAMPTZ, UUID)   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.autorizacion_resolver_web(UUID, INTEGER, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.canje_configuracion_leer_web(TEXT)                         FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_autorizacion_resolver(TEXT, JSONB, UUID, TEXT, UUID, JSONB) TO anon;
GRANT EXECUTE ON FUNCTION public.mm_autorizaciones_listar(TEXT, JSONB, TEXT, TEXT, TIMESTAMPTZ, UUID) TO anon;
GRANT EXECUTE ON FUNCTION public.autorizaciones_listar_web(TEXT, TEXT, TIMESTAMPTZ, UUID)   TO authenticated;
GRANT EXECUTE ON FUNCTION public.autorizacion_resolver_web(UUID, INTEGER, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.canje_configuracion_leer_web(TEXT)                         TO authenticated;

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
  SELECT '47.1' AS id, 'venta_items tiene las columnas de la foto y el disparador que la toma está prendido' AS control,
         (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'venta_items' AND column_name LIKE 'vendido\_%') = 14
         AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.venta_items'::regclass AND tgname = 'venta_items_foto_tg' AND tgenabled IN ('O', 'A')) AS ok
  UNION ALL SELECT '47.2', 'Cada renglón tiene foto válida o el motivo por el que no vale; las ventas viejas, sin foto (no se reconstruyen con el stock de hoy)',
         NOT EXISTS (SELECT 1 FROM public.venta_items WHERE vendido_foto_en IS NULL AND vendido_referencia_motivo IS NULL)
         AND NOT EXISTS (SELECT 1 FROM public.venta_items WHERE vendido_foto_en IS NOT NULL AND vendido_stock_id IS NULL)
         AND NOT EXISTS (SELECT 1 FROM public.venta_items WHERE vendido_foto_origen = 'migracion' AND vendido_referencia_motivo IS NULL)
         AND NOT EXISTS (SELECT 1 FROM public.venta_items WHERE vendido_foto_en IS NOT NULL AND vendido_referencia_motivo IS NULL
                          AND (vendido_venta_creada IS NULL OR vendido_foto_en > vendido_venta_creada + interval '24 hours'))
         AND (SELECT prosrc FROM pg_proc WHERE oid = 'public.mm__ventas_usadas(text, text)'::regprocedure) LIKE '%vendido_referencia_motivo IS NULL%'
  UNION ALL SELECT '47.3', 'La referencia del Plan Canje usa la foto (equipo, precio y fecha), nunca el estado del stock en vivo',
         (SELECT prosrc FROM pg_proc WHERE oid = 'public.mm__ventas_usadas(text, text)'::regprocedure) LIKE '%vendido_modelo%'
         AND (SELECT prosrc FROM pg_proc WHERE oid = 'public.mm__ventas_usadas(text, text)'::regprocedure) LIKE '%vendido_precio_usd%'
         AND (SELECT prosrc FROM pg_proc WHERE oid = 'public.mm__ventas_usadas(text, text)'::regprocedure) LIKE '%vendido_venta_fecha%'
         AND (SELECT prosrc FROM pg_proc WHERE oid = 'public.mm__ventas_usadas(text, text)'::regprocedure) LIKE '%NULL::TEXT, NULL::TEXT, NULL::INTEGER%'
         AND (SELECT prosrc FROM pg_proc WHERE oid = 'public.mm__ventas_usadas(text, text)'::regprocedure) !~ 's\.(estado_funcional|bateria_pct)'
  UNION ALL SELECT '47.4', 'Las 2 entradas de Mood Manager las ejecuta solo anon; las 3 del Panel solo authenticated; los ayudantes nadie',
         NOT EXISTS (SELECT 1 FROM unnest(ARRAY['public.mm_autorizacion_resolver(text, jsonb, uuid, text, uuid, jsonb)', 'public.mm_autorizaciones_listar(text, jsonb, text, text, timestamptz, uuid)']) f
                      WHERE NOT has_function_privilege('anon', f::regprocedure, 'EXECUTE') OR has_function_privilege('authenticated', f::regprocedure, 'EXECUTE')
                         OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a WHERE p.oid = f::regprocedure AND a.grantee = 0))
         AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['public.autorizaciones_listar_web(text, text, timestamptz, uuid)', 'public.autorizacion_resolver_web(uuid, integer, text, text, text)',
                                                    'public.canje_configuracion_leer_web(text)']) f
                          WHERE NOT has_function_privilege('authenticated', f::regprocedure, 'EXECUTE') OR has_function_privilege('anon', f::regprocedure, 'EXECUTE'))
         AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, unnest(ARRAY['anon', 'authenticated']) r
                          WHERE n.nspname = 'public' AND (p.proname LIKE 'mm\_\_%' OR p.proname = 'venta_items__foto') AND has_function_privilege(r, p.oid, 'EXECUTE'))
  UNION ALL SELECT '47.5', 'El 44 controla el rol antes de registrar una operación (un vendedor no resuelve)',
         COALESCE((SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.mm__operacion_admitir(public.comercial_usuarios, uuid, text, text, text)')), '') LIKE '%NOT public.mm__permite(u.rol, p_tipo)%'
) c ORDER BY id;

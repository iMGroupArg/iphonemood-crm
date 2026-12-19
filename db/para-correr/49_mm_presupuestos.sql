-- ============================================================================
--  mm_presupuestos — Mood Manager ↔ CRM: presupuestos (C8), proyección pública (C12), historial (C13) y envío (C9),
--  más el historial de cambios de precio del stock (decisión de Angel 2.1, 13/12).
--
--  PENDIENTE DE CORRER (script 49). DESPUÉS del 44 (mm_base), 45 (mm_canje), 46 (mm_comercial) y 47 (mm_autorizaciones).
--  Idempotente. Contrato §5, §6, §7.4, §8. Correrlo con el rol postgres (SQL Editor de Supabase).
--  El 48 (estado obligatorio del usado) es OTRO script y se corre al final, después de publicar los formularios.
--
--  QUÉ CREA
--    · Historial de precios del stock (stock_precios_historial): cada alta con precio y cada cambio de precio_ars o de
--      cotizacion de una fila de stock deja producto, precio anterior y nuevo (en pesos, cotización y dólares), usuario
--      (el correo de la sesión del CRM web) y fecha y hora. Lo escribe la base (disparador): nadie lo edita ni lo borra.
--      Los empleados que gestionan stock siguen poniendo y cambiando precios (decisión 2.1); un cambio de precio NO toca
--      ningún presupuesto guardado (cada presupuesto guarda sus importes).
--    · C8 — presupuestos de Mood Manager (mm_presupuestos): simular (no guarda) y crear (guarda TODO lo que vio la persona:
--      equipos con disponibilidad, precios, cotización, canjes con su versión, plan elegido, rentabilidad estimada interna,
--      vigencia). Un presupuesto NO reserva ni descuenta stock y NO es una venta. Cada versión de canje se usa en un solo
--      presupuesto. Los importes los calcula SOLO la base, con los mismos pasos que la web (mm__precios del 46).
--    · C12 — proyección pública por lista permitida (mm__presupuesto_publico / mm_presupuesto_por_token): nunca costos,
--      rentabilidad, márgenes, referencias del Plan Canje, umbrales, autorizantes, ids internos ni datos de otra marca.
--      Del canje, solo el importe (ni el modelo, ni el estado, ni la batería del equipo del cliente).
--    · C13 — leer uno y listar (por chat o general), del más nuevo al más viejo, 50 por página con cursor.
--    · C9 — envío: preparar (crea el intento y un permiso de despacho de un solo uso), consumir el permiso (último
--      control, bajo el mismo bloqueo que resolver y revalorar), anotar el resultado y recuperar lo que quedó colgado.
--      La llamada a Meta la hace el servidor de Mood Manager, nunca la base. Sin reintentos automáticos: un resultado
--      incierto queda incierto y solo un reenvío A PROPÓSITO vuelve a mandar (con el riesgo de duplicado documentado).
--
--  DISPONIBILIDAD (decisión 2.2): un equipo "a pedido" es una fila con stock.a_pedido = true (la clasificación que ya
--  tiene el CRM). Se presupuesta con stock 0, se marca "a_pedido" en el presupuesto y el cliente ve que está sujeto a
--  confirmación de disponibilidad y plazo. Con unidades en stock es entrega inmediata aunque tenga la marca. Un agotado
--  SIN a_pedido no se presupuesta. Un iPhone a pedido existe recién con el script 51 (opción A de Angel): sin IMEI, 0
--  unidades, nuevo/sellado, y nunca se vende (se vende la unidad real cuando llega). Un presupuesto no reserva ni vende.
--
--  CAMBIOS QUE INVALIDAN UN PRESUPUESTO (no se puede mandar más; su link deja de andar; los pedidos de autorización de
--  TODOS sus canjes se anulan): un canje revalorado o rechazado; un cambio de configuración del Plan Canje que haría pedir
--  autorización a un canje aceptado (umbral más bajo, o más días de referencia para uno sin referencia) o que deja sin
--  valor un pedido pendiente. Un canje ya AUTORIZADO conserva su autorización.
--
--  PLAZOS DEL ENVÍO (mm__envio_plazo): el permiso se consume dentro de 60 segundos; consumido, el servidor tiene 30 s para
--  empezar (cuenta desde ANTES de pedir el consumo), Meta hasta 20 s y quedan 40 s de margen: recién a los 90 s se puede
--  reenviar. Consumido y sin anotar a los 10 minutos → incierto. Los vencimientos se miran con clock_timestamp().
--
--  ORDEN DE BLOQUEO (el mismo que resolver y revalorar): actor → canjes (por id) → configuración del canje (compartida)
--  → presupuesto → autorizaciones → despacho. Revalorar (45) y resolver (47) bloquean el presupuesto de la versión antes
--  de tocar autorizaciones (mm__presupuesto_de_version_bloquear). La recuperación toma de una vez todos los canjes de su
--  lote (por id) y la configuración de las marcas del lote antes de recorrerlo.
-- ============================================================================

DO $$
BEGIN
  IF to_regprocedure('public.mm__operacion_admitir(public.comercial_usuarios, uuid, text, text, text)') IS NULL
     OR COALESCE((SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.mm__operacion_admitir(public.comercial_usuarios, uuid, text, text, text)')), '') NOT LIKE '%NOT public.mm__permite(u.rol, p_tipo)%' THEN
    RAISE EXCEPTION 'Falta correr el script 44 actualizado (mm_base).';
  END IF;
  IF to_regclass('public.canje_versiones') IS NULL THEN RAISE EXCEPTION 'Falta correr el script 45 (mm_canje).'; END IF;
  IF to_regprocedure('public.mm__precios(integer, numeric, jsonb)') IS NULL THEN RAISE EXCEPTION 'Falta correr el script 46 (mm_comercial).'; END IF;
  IF to_regprocedure('public.mm__autorizacion_resolver_nucleo(public.comercial_usuarios, uuid, jsonb, text)') IS NULL THEN
    RAISE EXCEPTION 'Falta correr el script 47 (mm_autorizaciones).';
  END IF;
  -- Los enganches del 45 y del 47 llaman a las funciones de este script SOLO si existen (el orden no importa). Una versión
  -- vieja del 45 o del 47 no las llamaría y los presupuestos no se enterarían de una autorización o de un cambio de canje.
  IF COALESCE((SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.mm__canje_al_reemplazar(uuid, integer)')), '') NOT LIKE '%mm__presupuestos_al_cambiar_canje%'
     OR COALESCE((SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.mm__canje_al_resolver(uuid, integer, text)')), '') NOT LIKE '%mm__presupuestos_al_cambiar_canje%'
     OR COALESCE((SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.mm__objeto_visible(public.comercial_usuarios, text, text, text)')), '') NOT LIKE '%mm__presupuesto_visible%'
     OR COALESCE((SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.canje_configuracion_cambiar(text, integer, integer, integer)')), '') NOT LIKE '%mm__presupuestos_al_cambiar_config%'
     OR COALESCE((SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.mm__autorizacion_resolver_nucleo(public.comercial_usuarios, uuid, jsonb, text)')), '') NOT LIKE '%mm__presupuesto_de_version_vencido%' THEN
    RAISE EXCEPTION 'Falta volver a correr los scripts 45 y 47 actualizados (los enganches de presupuestos).';
  END IF;
END $$;

BEGIN;
SET LOCAL lock_timeout = '10s';  -- si una tabla está ocupada más de 10 s, se cancela sin cambiar nada (plan, §3)

-- ── 1 · Historial de precios del stock (decisión 2.1) ─────────────────────────
CREATE TABLE IF NOT EXISTS public.stock_precios_historial (
  id                  BIGSERIAL PRIMARY KEY,
  stock_id            UUID NOT NULL,
  producto            TEXT NULL,
  precio_ars_anterior NUMERIC NULL, cotizacion_anterior NUMERIC NULL, precio_usd_anterior NUMERIC NULL,
  precio_ars_nuevo    NUMERIC NULL, cotizacion_nueva    NUMERIC NULL, precio_usd_nuevo    NUMERIC NULL,
  usuario             TEXT NOT NULL,
  cambiado_en         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_precios_historial_stock_idx ON public.stock_precios_historial (stock_id, cambiado_en DESC);
ALTER TABLE public.stock_precios_historial ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stock_precios_historial FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.mm__usd_de(p_ars NUMERIC, p_cot NUMERIC) RETURNS NUMERIC
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN COALESCE(p_ars, 0) > 0 AND COALESCE(p_cot, 0) > 0 THEN round(p_ars / p_cot) END
$$;

-- Quién cambió: el correo de la sesión del CRM web (JWT de Supabase) o, desde el SQL Editor, el rol de la base.
CREATE OR REPLACE FUNCTION public.mm__quien_sesion() RETURNS TEXT
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE v TEXT;
BEGIN
  BEGIN
    v := NULLIF(btrim(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email'), '');
  EXCEPTION WHEN others THEN v := NULL;
  END;
  RETURN left(COALESCE(v, 'base:' || session_user), 200);
END $$;

CREATE OR REPLACE FUNCTION public.stock__precio_historial() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.precio_ars IS NULL AND NEW.cotizacion IS NULL THEN RETURN NULL; END IF;
    INSERT INTO public.stock_precios_historial (stock_id, producto, precio_ars_nuevo, cotizacion_nueva, precio_usd_nuevo, usuario, cambiado_en)
    VALUES (NEW.id, NEW.nombre, NEW.precio_ars, NEW.cotizacion, public.mm__usd_de(NEW.precio_ars, NEW.cotizacion), public.mm__quien_sesion(), clock_timestamp());
  ELSIF NEW.precio_ars IS DISTINCT FROM OLD.precio_ars OR NEW.cotizacion IS DISTINCT FROM OLD.cotizacion THEN
    INSERT INTO public.stock_precios_historial (stock_id, producto, precio_ars_anterior, cotizacion_anterior, precio_usd_anterior,
                                                precio_ars_nuevo, cotizacion_nueva, precio_usd_nuevo, usuario, cambiado_en)
    VALUES (NEW.id, NEW.nombre, OLD.precio_ars, OLD.cotizacion, public.mm__usd_de(OLD.precio_ars, OLD.cotizacion),
            NEW.precio_ars, NEW.cotizacion, public.mm__usd_de(NEW.precio_ars, NEW.cotizacion), public.mm__quien_sesion(), clock_timestamp());
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS stock_precio_historial_tg ON public.stock;
-- Sin lista de columnas: AFTER ve la fila final, así que también registra un precio cambiado por otro disparador BEFORE.
CREATE TRIGGER stock_precio_historial_tg AFTER INSERT OR UPDATE ON public.stock
  FOR EACH ROW EXECUTE FUNCTION public.stock__precio_historial();

CREATE OR REPLACE FUNCTION public.stock_precios_historial__fijo() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN RAISE EXCEPTION 'El historial de precios no se edita ni se borra'; END $$;
DROP TRIGGER IF EXISTS stock_precios_historial_fijo_tg ON public.stock_precios_historial;
CREATE TRIGGER stock_precios_historial_fijo_tg BEFORE UPDATE OR DELETE ON public.stock_precios_historial
  FOR EACH ROW EXECUTE FUNCTION public.stock_precios_historial__fijo();

-- Lectura para el CRM web (cualquier usuario autorizado del CRM: los mismos que ven el stock).
CREATE OR REPLACE FUNCTION public.stock_precios_historial_listar(p_stock_id UUID) RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.is_authorized_user() THEN RAISE EXCEPTION 'NO_AUTORIZADO'; END IF;
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('producto', h.producto,
            'anterior', jsonb_build_object('ars', h.precio_ars_anterior, 'cotizacion', h.cotizacion_anterior, 'usd', h.precio_usd_anterior),
            'nuevo', jsonb_build_object('ars', h.precio_ars_nuevo, 'cotizacion', h.cotizacion_nueva, 'usd', h.precio_usd_nuevo),
            'usuario', h.usuario, 'en', h.cambiado_en) ORDER BY h.cambiado_en DESC, h.id DESC), '[]'::jsonb)
            FROM (SELECT * FROM public.stock_precios_historial WHERE stock_id = p_stock_id ORDER BY cambiado_en DESC, id DESC LIMIT 200) h);
END $$;

-- ── 2 · Tablas de presupuestos ────────────────────────────────────────────────
-- Vigencia de un presupuesto de Mood Manager: la misma que los presupuestos del bot (2 días) hasta que Angel diga otra.
CREATE TABLE IF NOT EXISTS public.mm_presupuesto_config (
  marca           TEXT PRIMARY KEY CHECK (marca IN ('im', 'parfum')),
  dias_validez    INTEGER NOT NULL CHECK (dias_validez BETWEEN 1 AND 30),
  actualizado_por TEXT NOT NULL,
  actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.mm_presupuesto_config (marca, dias_validez, actualizado_por) VALUES ('im', 2, 'carga inicial') ON CONFLICT (marca) DO NOTHING;
ALTER TABLE public.mm_presupuesto_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mm_presupuesto_config FROM PUBLIC, anon, authenticated;

CREATE SEQUENCE IF NOT EXISTS public.mm_presupuestos_numero_seq START 1001;
CREATE TABLE IF NOT EXISTS public.mm_presupuestos (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  numero           BIGINT NOT NULL UNIQUE DEFAULT nextval('public.mm_presupuestos_numero_seq'),
  token            TEXT NOT NULL UNIQUE CHECK (token ~ '^[0-9a-f]{32}$'),       -- el del link público
  marca            TEXT NOT NULL CHECK (marca IN ('im', 'parfum')),
  conversacion_ref TEXT NOT NULL REFERENCES public.mm_conversaciones(ref),       -- el cliente, por referencia opaca
  canal            TEXT NOT NULL CHECK (canal IN ('whatsapp', 'instagram')),
  vendedor_id      BIGINT NOT NULL REFERENCES public.comercial_usuarios(id),
  operacion_id     UUID NOT NULL,
  estado           TEXT NOT NULL CHECK (estado IN ('borrador_pendiente', 'vigente', 'canje_rechazado', 'desactualizado', 'vencido', 'convertido', 'anulado')),
  creado_en        TIMESTAMPTZ NOT NULL DEFAULT now(),
  vence_en         TIMESTAMPTZ NOT NULL,
  cotizacion       NUMERIC NOT NULL CHECK (cotizacion > 0),
  cotizacion_en    TIMESTAMPTZ NOT NULL,
  pago             JSONB NOT NULL,           -- { metodo, cuotas, monto, total } del plan elegido
  resumen          JSONB NOT NULL,           -- lo que vio la persona (equipos, canjes, subtotales, total, plan, opciones)
  rentabilidad     JSONB NOT NULL,           -- INTERNA: nunca sale por la proyección pública ni por el mensaje
  huella           TEXT NOT NULL CHECK (huella ~ '^[0-9a-f]{64}$'),
  envio            TEXT NULL CHECK (envio IN ('reclamado', 'enviado', 'fallido', 'incierto')),
  pudo_llegar      BOOLEAN NOT NULL DEFAULT false,
  intento          INTEGER NOT NULL DEFAULT 0 CHECK (intento >= 0),
  actualizado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT mm_presupuestos_vence_ck CHECK (vence_en > creado_en)
);
CREATE INDEX IF NOT EXISTS mm_presupuestos_marca_idx ON public.mm_presupuestos (marca, creado_en DESC, id DESC);
CREATE INDEX IF NOT EXISTS mm_presupuestos_chat_idx ON public.mm_presupuestos (conversacion_ref, creado_en DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS mm_presupuestos_operacion_uq ON public.mm_presupuestos (vendedor_id, operacion_id);

CREATE TABLE IF NOT EXISTS public.mm_envio_intentos (
  presupuesto_id UUID NOT NULL REFERENCES public.mm_presupuestos(id),
  intento        INTEGER NOT NULL CHECK (intento >= 1),
  operacion_id   UUID NOT NULL,                          -- el operacionId ORIGINAL de la app (§7.4)
  actor_id       BIGINT NOT NULL REFERENCES public.comercial_usuarios(id),
  reenvio        BOOLEAN NOT NULL,
  estado         TEXT NOT NULL CHECK (estado IN ('reclamado', 'enviado', 'fallido', 'incierto', 'no_salio')),
  mensaje_ref    TEXT NULL CHECK (length(mensaje_ref) <= 200),
  error          TEXT NULL CHECK (length(error) <= 300),
  creado_en      TIMESTAMPTZ NOT NULL DEFAULT now(),
  cerrado_en     TIMESTAMPTZ NULL,
  PRIMARY KEY (presupuesto_id, intento)
);
CREATE UNIQUE INDEX IF NOT EXISTS mm_envio_intentos_activo_uq ON public.mm_envio_intentos (presupuesto_id) WHERE estado = 'reclamado';

CREATE TABLE IF NOT EXISTS public.mm_despachos (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  presupuesto_id UUID NOT NULL,
  intento        INTEGER NOT NULL,
  token_sha256   TEXT NOT NULL CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),   -- el token NO se guarda: solo su huella
  vence_en       TIMESTAMPTZ NOT NULL,          -- hasta cuándo se puede CONSUMIR
  consumido_en   TIMESTAMPTZ NULL,
  anulado_en     TIMESTAMPTZ NULL,
  anotado_en     TIMESTAMPTZ NULL,
  UNIQUE (presupuesto_id, intento),
  FOREIGN KEY (presupuesto_id, intento) REFERENCES public.mm_envio_intentos(presupuesto_id, intento),
  CONSTRAINT mm_despachos_ck CHECK (NOT (consumido_en IS NOT NULL AND anulado_en IS NOT NULL))
);

ALTER TABLE public.mm_presupuestos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mm_envio_intentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mm_despachos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mm_presupuestos, public.mm_envio_intentos, public.mm_despachos FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.mm_presupuestos_numero_seq FROM PUBLIC, anon, authenticated;

-- Nada se borra; lo guardado de un presupuesto no se edita (solo su estado y el resumen del envío).
CREATE OR REPLACE FUNCTION public.mm_presupuestos__fijo() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Los presupuestos y sus envíos no se borran (contrato §8)'; END IF;
  IF TG_TABLE_NAME = 'mm_presupuestos'
     AND (to_jsonb(NEW) - 'estado' - 'envio' - 'pudo_llegar' - 'intento' - 'actualizado_en')
         IS DISTINCT FROM (to_jsonb(OLD) - 'estado' - 'envio' - 'pudo_llegar' - 'intento' - 'actualizado_en') THEN
    RAISE EXCEPTION 'Lo guardado de un presupuesto no se edita: se hace otro presupuesto';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mm_presupuestos_fijo_tg ON public.mm_presupuestos;
CREATE TRIGGER mm_presupuestos_fijo_tg BEFORE UPDATE OR DELETE ON public.mm_presupuestos FOR EACH ROW EXECUTE FUNCTION public.mm_presupuestos__fijo();
DROP TRIGGER IF EXISTS mm_envio_intentos_fijo_tg ON public.mm_envio_intentos;
CREATE TRIGGER mm_envio_intentos_fijo_tg BEFORE DELETE ON public.mm_envio_intentos FOR EACH ROW EXECUTE FUNCTION public.mm_presupuestos__fijo();
DROP TRIGGER IF EXISTS mm_despachos_fijo_tg ON public.mm_despachos;
CREATE TRIGGER mm_despachos_fijo_tg BEFORE DELETE ON public.mm_despachos FOR EACH ROW EXECUTE FUNCTION public.mm_presupuestos__fijo();

-- ── 3 · Ayudantes ─────────────────────────────────────────────────────────────
-- Plazos del envío (§7.4): consumir el permiso dentro de 60 s de prepararlo; un consumido sin anotar queda incierto a los
-- 10 minutos; un reenvío solo se admite pasados 30 s (inicio) + 20 s (Meta) + 40 s de margen desde el consumo.
CREATE OR REPLACE FUNCTION public.mm__envio_plazo(p_cual TEXT) RETURNS INTERVAL
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE p_cual WHEN 'consumir' THEN interval '60 seconds' WHEN 'incierto' THEN interval '10 minutes' WHEN 'reenvio' THEN interval '90 seconds' END
$$;

-- El estado que se informa: uno vigente o en borrador cuya fecha pasó, está vencido (aunque el recuperador no haya pasado).
CREATE OR REPLACE FUNCTION public.mm__presupuesto_estado(p public.mm_presupuestos) RETURNS TEXT
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN p.estado IN ('vigente', 'borrador_pendiente') AND p.vence_en <= now() THEN 'vencido' ELSE p.estado END
$$;

CREATE OR REPLACE FUNCTION public.mm__iso(t TIMESTAMPTZ) RETURNS TEXT
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT to_char(t AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
$$;

-- Lo que recibe el servidor de Mood Manager de un presupuesto (interno: vendedor y referencia del chat sí; costos y
-- rentabilidad no, que viajan solo en la simulación y la creación). El token del link solo si se puede mandar o ya salió.
CREATE OR REPLACE FUNCTION public.mm__presupuesto_interno(p public.mm_presupuestos) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', p.id, 'numero', p.numero::TEXT, 'estado', public.mm__presupuesto_estado(p),
    'envio', p.envio, 'pudoLlegar', p.pudo_llegar, 'intento', p.intento,
    -- Por qué el último intento terminó como terminó (0.3.0, §7 del entorno aislado): solo un CÓDIGO de la lista (nunca texto
    -- libre), que la app traduce. Ej.: ventana_cerrada, rechazado_por_meta, sin_respuesta, sin_anotacion, respuesta_tardia.
    'envioMotivo', (SELECT CASE WHEN i.error IN ('plantilla', 'respuesta_tardia', 'eco_instagram', 'canal', 'texto', 'texto_largo', 'ventana_cerrada',
                        'destino', 'sin_configurar', 'sin_conexion', 'rechazado_por_meta', 'permiso_vencido', 'sin_respuesta', 'conexion_cortada',
                        'respuesta_ambigua', 'sin_anotacion') THEN i.error END FROM public.mm_envio_intentos i
                     WHERE i.presupuesto_id = p.id AND i.intento = p.intento AND i.estado <> 'reclamado'),
    'token', CASE WHEN public.mm__presupuesto_estado(p) = 'vigente' OR p.envio = 'enviado' THEN p.token END,
    'conversacionRef', p.conversacion_ref, 'canal', p.canal,
    'vendedor', (SELECT nombre FROM public.comercial_usuarios WHERE id = p.vendedor_id),
    'creadoEn', public.mm__iso(p.creado_en), 'venceEn', public.mm__iso(p.vence_en),
    'totalAPagar', (p.resumen ->> 'totalAPagar')::NUMERIC, 'totalUsd', (p.resumen ->> 'totalUsd')::NUMERIC,
    'pago', p.pago,
    'items', (SELECT COALESCE(jsonb_agg(i ->> 'nombre' ORDER BY o), '[]'::jsonb) FROM jsonb_array_elements(p.resumen -> 'items') WITH ORDINALITY x(i, o)),
    'unidades', (SELECT COALESCE(jsonb_agg(i ->> 'id' ORDER BY o), '[]'::jsonb) FROM jsonb_array_elements(p.resumen -> 'items') WITH ORDINALITY x(i, o)),
    'disponibilidad', (SELECT COALESCE(jsonb_agg(i ->> 'disponibilidad' ORDER BY o), '[]'::jsonb) FROM jsonb_array_elements(p.resumen -> 'items') WITH ORDINALITY x(i, o)),
    'canjes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('canjeId', c ->> 'canjeId', 'version', (c ->> 'version')::INTEGER) ORDER BY o), '[]'::jsonb)
                 FROM jsonb_array_elements(p.resumen -> 'canjes') WITH ORDINALITY x(c, o)),
    'cotizacion', p.resumen -> 'cotizacion')
$$;

-- C12: lo ÚNICO que ve el cliente (página pública, mensaje). Lista permitida, armada campo por campo.
CREATE OR REPLACE FUNCTION public.mm__presupuesto_publico(p public.mm_presupuestos) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'numero', p.numero::TEXT, 'creadoEn', public.mm__iso(p.creado_en), 'venceEn', public.mm__iso(p.vence_en),
    'equipos', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                  'nombre', i ->> 'nombre', 'capacidad', i ->> 'capacidad', 'color', i ->> 'color', 'tipo', i ->> 'tipo',
                  'bateria', CASE WHEN i ->> 'tipo' = 'usado' THEN (i ->> 'bateria')::INTEGER END,
                  'disponibilidad', i ->> 'disponibilidad', 'precioContado', (i ->> 'precioContado')::NUMERIC) ORDER BY o), '[]'::jsonb)
                  FROM jsonb_array_elements(p.resumen -> 'items') WITH ORDINALITY x(i, o)),
    'canjes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('valorPesos', (c ->> 'valorPesos')::NUMERIC) ORDER BY o), '[]'::jsonb)
                 FROM jsonb_array_elements(p.resumen -> 'canjes') WITH ORDINALITY x(c, o)),
    'totalContado', (p.resumen ->> 'subtotalContado')::NUMERIC,
    'totalAPagar', (p.resumen ->> 'totalAPagar')::NUMERIC,
    'pago', jsonb_build_object('metodo', p.pago ->> 'metodo', 'cuotas', (p.pago ->> 'cuotas')::INTEGER,
                               'monto', (p.pago ->> 'monto')::NUMERIC, 'total', (p.pago ->> 'total')::NUMERIC),
    'aPedido', EXISTS (SELECT 1 FROM jsonb_array_elements(p.resumen -> 'items') i WHERE i ->> 'disponibilidad' = 'a_pedido'),
    'avisoAPedido', CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(p.resumen -> 'items') i WHERE i ->> 'disponibilidad' = 'a_pedido')
                         THEN 'Los equipos indicados "a pedido" no están en stock: quedan sujetos a confirmación de disponibilidad y plazo de entrega.' END)
$$;

-- ¿Puede el actor ver este presupuesto? Admin: los de sus marcas; vendedor: los suyos. Lo usa el 44/45 (mm__objeto_visible).
CREATE OR REPLACE FUNCTION public.mm__presupuesto_visible(u public.comercial_usuarios, p_id TEXT, p_conversacion_ref TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.mm_presupuestos p
                  WHERE p.id::TEXT = p_id AND p.marca = ANY (u.marcas) AND (u.rol = 'admin' OR p.vendedor_id = u.id)
                    AND (p_conversacion_ref IS NULL OR p.conversacion_ref = p_conversacion_ref))
$$;

-- La conversación para LEER/simular: sin registrarla (simular no escribe). NULL si sirve.
CREATE OR REPLACE FUNCTION public.mm__conversacion_lectura(p_conv JSONB, p_marca TEXT) RETURNS TEXT
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c public.mm_conversaciones;
BEGIN
  IF jsonb_typeof(p_conv) IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_conv) k WHERE k NOT IN ('ref', 'canal'))
     OR COALESCE(p_conv ->> 'ref', '') !~ '^c1_[0-9a-f]{64}$' OR COALESCE(p_conv ->> 'canal', '') NOT IN ('whatsapp', 'instagram') THEN
    RETURN 'DATOS_INVALIDOS';
  END IF;
  SELECT * INTO c FROM public.mm_conversaciones WHERE ref = p_conv ->> 'ref';
  IF FOUND AND c.marca <> p_marca THEN RETURN 'MARCA_INCORRECTA'; END IF;
  IF FOUND AND c.canal <> p_conv ->> 'canal' THEN RETURN 'DATOS_INVALIDOS'; END IF;
  RETURN NULL;
END $$;

-- Pesos con dos decimales en texto, para los mensajes de error ("$ 1.234.567,50").
CREATE OR REPLACE FUNCTION public.mm__pesos_txt(p_cent NUMERIC) RETURNS TEXT
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT '$ ' || replace(replace(replace(to_char(p_cent / 100, 'FM999G999G999G990D00'), ',', '#'), '.', ','), '#', '.')
$$;

-- ── 4 · El cálculo (C8): TODO en la base, con los pasos de la web ────────────────
-- p_cuerpo = { conversacion: { ref, canal }, unidades: [uuid], canjes: [{ canjeId, version }], pago: { metodo, cuotas } | null }
-- Devuelve { error } (respuesta lista) o { resumen, rentabilidad, huella, pares, estado }.
--   · Cada equipo: base = Math.round(usd × cot) y contado = Math.round(base × contadoFactor) (mm__precios).
--   · Canje: USD → round(centavos × cot) en centavos de peso; ARS tal cual. Con la cotización del cálculo.
--   · Subtotal = Σ contado; total a pagar = subtotal − Σ canjes (en centavos). Canjes > subtotal → CANJE_MAYOR_AL_PRECIO.
--   · Cuotas sobre el SALDO, como la página pública (precios.js: saldo → lista → total del plan → cuota):
--     lista = Math.round((Σ base − Σ canjes) × listaFactor); total = Math.round(lista × coef); cuota = Math.round(total / n);
--     el total informado es cuotas × cuota (contrato §5). Sin saldo (canje = precio) solo hay contado.
--   · Rentabilidad estimada: el canje NO es un gasto: entra como parte de lo cobrado (en especie, por el valor tomado);
--     las comisiones y costos de la forma de pago van sobre lo que se paga en DINERO, repartido por equipo según su contado.
CREATE OR REPLACE FUNCTION public.mm__presupuesto_calcular(u public.comercial_usuarios, p_marca TEXT, p_cuerpo JSONB) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_ids UUID[]; v_pares JSONB; v_cot JSONB; v_dolar NUMERIC; v_pag JSONB; v_plan JSONB; cfg public.canje_configuracion;
  s public.stock; v_usd INTEGER; v_pre JSONB; v_base NUMERIC; v_items JSONB := '[]'::jsonb; v_costos JSONB := '[]'::jsonb;
  v_sub_cent NUMERIC := 0; v_base_total NUMERIC := 0; v_sub_usd NUMERIC := 0;
  par JSONB; c public.canjes; v public.canje_versiones; v_cj JSONB := '[]'::jsonb; v_cj_cent NUMERIC := 0; v_cj_usd NUMERIC := 0;
  v_pesos_cent NUMERIC; v_total_cent NUMERIC; v_opciones JSONB := '[]'::jsonb; v_elegida JSONB; b TEXT; x JSONB; v_lista NUMERIC; v_tot NUMERIC; v_monto NUMERIC;
  v_pendiente BOOLEAN := false; v_dinero_usd NUMERIC; i JSONB; v_comp JSONB; k TEXT; v_por_concepto JSONB := '{}'::jsonb;
  v_componentes JSONB := '[]'::jsonb; v_faltan JSONB := '[]'::jsonb; v_cargado NUMERIC := 0; v_precio NUMERIC; v_rent JSONB; v_resumen JSONB;
  v_n INTEGER; v_estados TEXT[]; v_inc TEXT[]; v_filas public.stock[]; v_dias INTEGER;
BEGIN
  IF jsonb_typeof(p_cuerpo) IS DISTINCT FROM 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_cuerpo) kk WHERE kk NOT IN ('conversacion', 'unidades', 'canjes', 'pago', 'huella')) THEN
    RETURN jsonb_build_object('error', public.mm__error(400, 'CAMPO_NO_PERMITIDO', 'El pedido trae datos que no corresponden (los precios los pone el CRM).'));
  END IF;
  -- Equipos: de 1 a 50 ids distintos (límite técnico, no comercial).
  IF jsonb_typeof(p_cuerpo -> 'unidades') IS DISTINCT FROM 'array' OR jsonb_array_length(p_cuerpo -> 'unidades') NOT BETWEEN 1 AND 50
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_cuerpo -> 'unidades') e
                 WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    RETURN jsonb_build_object('error', public.mm__error(400, 'UNIDAD_INVALIDA', 'Elegí entre 1 y 50 equipos del catálogo.'));
  END IF;
  v_ids := ARRAY(SELECT lower(e #>> '{}')::UUID FROM jsonb_array_elements(p_cuerpo -> 'unidades') e);
  IF cardinality(v_ids) <> (SELECT count(DISTINCT x2) FROM unnest(v_ids) x2) THEN
    RETURN jsonb_build_object('error', public.mm__error(400, 'UNIDAD_INVALIDA', 'Cada equipo va una sola vez.'));
  END IF;
  v_pares := COALESCE(p_cuerpo -> 'canjes', '[]'::jsonb);
  IF jsonb_typeof(v_pares) <> 'array' OR jsonb_array_length(v_pares) > 50
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_pares) e WHERE jsonb_typeof(e) <> 'object'
                  OR EXISTS (SELECT 1 FROM jsonb_object_keys(e) kk WHERE kk NOT IN ('canjeId', 'version'))
                  OR COALESCE(e ->> 'canjeId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  OR jsonb_typeof(e -> 'version') IS DISTINCT FROM 'number' OR (e ->> 'version') !~ '^[1-9][0-9]{0,8}$')
     OR jsonb_array_length(v_pares) <> (SELECT count(DISTINCT lower(e ->> 'canjeId')) FROM jsonb_array_elements(v_pares) e) THEN
    RETURN jsonb_build_object('error', public.mm__error(400, 'CANJE_INVALIDO', 'Cada canje va una sola vez, con su versión.'));
  END IF;

  v_cot := public.mm__cotizacion();
  IF v_cot IS NULL THEN RETURN jsonb_build_object('error', public.mm__error(503, 'NO_DISPONIBLE', 'Falta la cotización del dólar (ref_blue) con su fecha: no se guardó nada.')); END IF;
  v_dolar := (v_cot ->> 'valor')::NUMERIC;
  v_pag := public.mm__pagos();
  IF v_pag IS NULL THEN RETURN jsonb_build_object('error', public.mm__error(503, 'NO_DISPONIBLE', 'La financiación del CRM no se puede leer: no se guardó nada.')); END IF;
  v_plan := public.mm__plan(p_cuerpo -> 'pago', v_pag);
  IF v_plan IS NULL THEN RETURN jsonb_build_object('error', public.mm__error(400, 'PAGO_INVALIDO', 'Esa forma de pago no está disponible.')); END IF;

  -- Los equipos: solo los presupuestables de la marca (el MISMO criterio que el catálogo). Uno que ya no está: se avisa.
  -- Una sola lectura: las filas que se validan son las que se cotizan (ninguna se cae entre una consulta y otra).
  v_filas := ARRAY(SELECT x2 FROM public.mm__unidades_presupuestables(p_marca) x2 JOIN unnest(v_ids) WITH ORDINALITY o(id, n) ON o.id = x2.id ORDER BY o.n);
  IF COALESCE(cardinality(v_filas), 0) <> cardinality(v_ids) THEN
    RETURN jsonb_build_object('error', public.mm__error(409, 'UNIDAD_INVALIDA', 'Uno de los equipos ya no está disponible para presupuestar: actualizá el catálogo.'));
  END IF;
  FOREACH s IN ARRAY v_filas LOOP
    v_usd := round(s.precio_ars::NUMERIC / s.cotizacion::NUMERIC)::INTEGER;
    v_pre := public.mm__precios(v_usd, v_dolar, v_pag);
    v_base := public.mm__redondeo_web(v_usd::DOUBLE PRECISION * v_dolar::DOUBLE PRECISION);
    IF v_pre ->> 'precioContado' IS NULL OR v_base IS NULL THEN
      RETURN jsonb_build_object('error', public.mm__error(409, 'UNIDAD_INVALIDA', 'El precio de uno de los equipos no se puede calcular.'));
    END IF;
    v_items := v_items || jsonb_build_object('id', s.id, 'nombre', s.nombre, 'modelo', s.modelo, 'capacidad', public.mm__capacidad(s.storage),
      'color', s.color,
      'tipo', CASE WHEN lower(COALESCE(s.estado_producto, '')) LIKE '%sellado%' OR lower(COALESCE(s.estado_producto, '')) LIKE '%nuevo%' THEN 'nuevo' ELSE 'usado' END,
      'bateria', public.mm__bateria_foto(s.bateria_pct::NUMERIC),
      'disponibilidad', CASE WHEN COALESCE(s.a_pedido, false) AND GREATEST(COALESCE(array_length(s.imeis, 1), 0), COALESCE(s.cantidad, 0)) = 0
                             THEN 'a_pedido' ELSE 'inmediata' END,
      'precioUsd', v_usd, 'precioContado', (v_pre ->> 'precioContado')::NUMERIC);
    v_costos := v_costos || jsonb_build_object('costo', s.costo_usd);
    v_sub_cent := v_sub_cent + (v_pre ->> 'precioContado')::NUMERIC * 100;
    v_base_total := v_base_total + v_base;
    v_sub_usd := v_sub_usd + v_usd;
  END LOOP;

  -- Los canjes: de esta marca y esta conversación, del vendedor (o cualquiera para un admin), en su versión vigente,
  -- sin usar en otro presupuesto, no rechazados y evaluados con la configuración vigente.
  IF jsonb_array_length(v_pares) > 0 THEN
    SELECT * INTO cfg FROM public.canje_configuracion WHERE marca = p_marca;
  END IF;
  FOR par IN SELECT e FROM jsonb_array_elements(v_pares) WITH ORDINALITY q(e, n) ORDER BY n LOOP
    SELECT * INTO c FROM public.canjes WHERE id = (par ->> 'canjeId')::UUID AND marca = p_marca AND conversacion_ref = p_cuerpo #>> '{conversacion,ref}'
       AND (u.rol = 'admin' OR vendedor_id = u.id);
    IF NOT FOUND THEN RETURN jsonb_build_object('error', public.mm__error(400, 'CANJE_INVALIDO', 'Ese canje no existe en esta conversación.')); END IF;
    IF (par ->> 'version')::INTEGER <> c.version_actual THEN
      RETURN jsonb_build_object('error', public.mm__error(409, 'CANJE_CAMBIADO', 'El canje cambió: volvé a cargarlo.'));
    END IF;
    SELECT * INTO v FROM public.canje_versiones WHERE canje_id = c.id AND version = c.version_actual;
    IF v.presupuesto_id IS NOT NULL THEN
      -- Sin el número: el otro presupuesto puede ser de otro vendedor (revisión integral).
      RETURN jsonb_build_object('error', public.mm__error(409, 'CANJE_EN_OTRO_PRESUPUESTO',
        'Esta versión del canje ya se usó en otro presupuesto: cambiala (con un motivo) para usarla en otro; si pasa del porcentaje configurado, se pide otra autorización.'));
    END IF;
    IF v.estado = 'rechazada' THEN RETURN jsonb_build_object('error', public.mm__error(409, 'CANJE_RECHAZADO', 'Ese canje fue rechazado: cambiá el valor o sacalo.')); END IF;
    IF cfg.version IS NULL OR v.config_version <> cfg.version THEN
      RETURN jsonb_build_object('error', public.mm__error(409, 'CANJE_DESACTUALIZADO', 'Cambió la configuración del Plan Canje: guardá el canje de nuevo (con un motivo) para que el CRM lo vuelva a controlar.'));
    END IF;
    v_pesos_cent := CASE WHEN v.moneda = 'USD' THEN round(v.valor_centavos * v_dolar) ELSE v.valor_centavos END;
    -- El umbral se controla también con la cotización de ESTE presupuesto, en centavos enteros como el 45 (revisión
    -- integral): un canje aceptado con otra cotización que con la de hoy pasaría el porcentaje no se usa sin volver a evaluarlo.
    IF v.estado = 'aceptada' AND v.referencia_usd_cent IS NOT NULL AND v_pesos_cent * 100 > v.umbral * round(v.referencia_usd_cent * v_dolar) THEN
      RETURN jsonb_build_object('error', public.mm__error(409, 'CANJE_DESACTUALIZADO', 'Con la cotización de hoy el canje pasa el porcentaje configurado: guardalo de nuevo (con un motivo) para que el CRM lo vuelva a controlar.'));
    END IF;
    v_pendiente := v_pendiente OR v.estado = 'pendiente';
    v_cj := v_cj || jsonb_build_object('canjeId', c.id, 'version', v.version, 'estado', v.estado,
      'valorPesos', v_pesos_cent / 100,
      'valorUsd', CASE WHEN v.moneda = 'USD' THEN v.valor_centavos::NUMERIC / 100 ELSE round(v.valor_centavos / v_dolar) / 100 END,
      'equipo', v.modelo || ' ' || v.capacidad || CASE WHEN v.capacidad ~ '^[0-9]+$' THEN 'GB' ELSE '' END || ' · ' || v.estado_estetico || ' · batería ' || v.bateria || ' %');
    v_cj_cent := v_cj_cent + v_pesos_cent;
    v_cj_usd := v_cj_usd + CASE WHEN v.moneda = 'USD' THEN v.valor_centavos::NUMERIC / 100 ELSE round(v.valor_centavos / v_dolar) / 100 END;
  END LOOP;

  -- Decisión 28 (y la de Angel del 12/12): igual al precio se permite; mayor, no.
  IF v_cj_cent > v_sub_cent THEN
    RETURN jsonb_build_object('error', public.mm__error(409, 'CANJE_MAYOR_AL_PRECIO',
      'Los canjes suman ' || public.mm__pesos_txt(v_cj_cent) || ' y los equipos ' || public.mm__pesos_txt(v_sub_cent) || ': el canje no puede superar el precio. Bajá el valor del canje o sumá otro equipo.'));
  END IF;
  v_total_cent := v_sub_cent - v_cj_cent;

  -- Las formas de pago (todas las visibles) sobre el saldo.
  v_opciones := jsonb_build_array(jsonb_build_object('metodo', 'contado', 'cuotas', NULL, 'monto', v_total_cent / 100, 'total', v_total_cent / 100));
  IF v_total_cent > 0 THEN
    v_lista := public.mm__redondeo_web((v_base_total::DOUBLE PRECISION - (v_cj_cent / 100)::DOUBLE PRECISION) * (v_pag ->> 'listaFactor')::DOUBLE PRECISION);
    FOREACH b IN ARRAY ARRAY['bancarizadas', 'macro'] LOOP
      FOR x IN SELECT e FROM jsonb_array_elements(v_pag -> b) e ORDER BY (e ->> 'cuotas')::INTEGER LOOP
        v_tot := public.mm__redondeo_web(v_lista::DOUBLE PRECISION * (x ->> 'coef')::DOUBLE PRECISION);
        v_monto := public.mm__redondeo_web(v_tot::DOUBLE PRECISION / (x ->> 'cuotas')::INTEGER);
        v_opciones := v_opciones || jsonb_build_object('metodo', CASE b WHEN 'bancarizadas' THEN 'bancarizada' ELSE 'macro' END,
          'cuotas', (x ->> 'cuotas')::INTEGER, 'monto', v_monto, 'total', v_monto * (x ->> 'cuotas')::INTEGER);
      END LOOP;
    END LOOP;
  END IF;
  SELECT e INTO v_elegida FROM jsonb_array_elements(v_opciones) e
   WHERE e ->> 'metodo' = v_plan ->> 'metodo' AND (e -> 'cuotas') IS NOT DISTINCT FROM (v_plan -> 'cuotas')
      OR (e ->> 'metodo' = 'contado' AND v_plan ->> 'metodo' = 'contado') LIMIT 1;
  IF v_elegida IS NULL THEN
    RETURN jsonb_build_object('error', public.mm__error(400, 'PAGO_INVALIDO', 'Sin diferencia a pagar no hay cuotas: elegí contado.'));
  END IF;

  -- Rentabilidad estimada (decisión 18), interna.
  v_dinero_usd := round((v_elegida ->> 'total')::NUMERIC / v_dolar, 2);
  FOR i IN SELECT jsonb_build_object('item', it, 'costo', co -> 'costo') FROM jsonb_array_elements(v_items) WITH ORDINALITY a(it, n)
             JOIN jsonb_array_elements(v_costos) WITH ORDINALITY b2(co, m) ON a.n = b2.m LOOP
    v_comp := public.mm__componentes(p_marca, v_plan,
                round(v_dinero_usd * (i #>> '{item,precioContado}')::NUMERIC * 100 / NULLIF(v_sub_cent, 0), 2),
                (i ->> 'costo')::NUMERIC);
    FOR x IN SELECT e FROM jsonb_array_elements(v_comp -> 'componentes') e LOOP
      v_por_concepto := jsonb_set(v_por_concepto, ARRAY[x ->> 'concepto'], COALESCE(v_por_concepto -> (x ->> 'concepto'), '[]'::jsonb) || x);
    END LOOP;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['costo_producto', 'comision_vendedor', 'comision_bancaria', 'comision_tarjeta', 'costo_financiacion', 'gastos_directos'] LOOP
    v_estados := ARRAY(SELECT e ->> 'estado' FROM jsonb_array_elements(COALESCE(v_por_concepto -> k, '[]'::jsonb)) e);
    IF 'falta' = ANY (v_estados) OR cardinality(v_estados) = 0 THEN
      v_componentes := v_componentes || jsonb_build_object('concepto', k, 'estado', 'falta', 'monto', NULL);
      v_faltan := v_faltan || to_jsonb(k);
    ELSIF 'cargado' = ANY (v_estados) THEN
      v_tot := (SELECT sum((e ->> 'monto')::NUMERIC) FROM jsonb_array_elements(v_por_concepto -> k) e WHERE e ->> 'estado' = 'cargado');
      v_componentes := v_componentes || jsonb_build_object('concepto', k, 'estado', 'cargado', 'monto', v_tot);
      v_cargado := v_cargado + v_tot;
    ELSE
      v_inc := ARRAY(SELECT DISTINCT e ->> 'incluidoEn' FROM jsonb_array_elements(v_por_concepto -> k) e);
      v_componentes := v_componentes || (jsonb_build_object('concepto', k, 'estado', 'no_corresponde', 'monto', NULL)
        || CASE WHEN cardinality(v_inc) = 1 AND v_inc[1] IS NOT NULL THEN jsonb_build_object('incluidoEn', v_inc[1]) ELSE '{}'::jsonb END);
    END IF;
  END LOOP;
  v_precio := v_dinero_usd + v_cj_usd;
  v_rent := jsonb_build_object('tipo', 'estimada', 'negocio', CASE p_marca WHEN 'im' THEN 'im' ELSE p_marca END, 'moneda', 'USD', 'pago', v_plan,
    'precio', v_precio, 'dinero', v_dinero_usd, 'canjes', v_cj_usd,
    'componentes', v_componentes, 'faltan', v_faltan, 'completa', jsonb_array_length(v_faltan) = 0,
    'rentabilidad', v_precio - v_cargado, 'rentabilidad_pct', CASE WHEN v_precio > 0 THEN round((v_precio - v_cargado) * 100 / v_precio, 1) END);

  v_resumen := jsonb_build_object('items', v_items, 'canjes', v_cj,
    'subtotalContado', v_sub_cent / 100, 'subtotalUsd', v_sub_usd,
    'totalAPagar', v_total_cent / 100, 'totalUsd', round(v_total_cent / v_dolar) / 100,
    'pago', v_elegida, 'opcionesPago', v_opciones,
    'quedara', CASE WHEN v_pendiente THEN 'borrador_pendiente' ELSE 'vigente' END,
    'cotizacion', v_cot);
  -- La huella cubre todo lo que cambia lo que se guarda: lo pedido (equipos y canjes), el resumen, la rentabilidad, la
  -- financiación completa del CRM (aunque redondee igual) y la vigencia que va a tener.
  SELECT dias_validez INTO v_dias FROM public.mm_presupuesto_config WHERE marca = p_marca;
  v_dias := COALESCE(v_dias, 2);
  RETURN jsonb_build_object('resumen', v_resumen, 'rentabilidad', v_rent,
    'huella', encode(extensions.digest(jsonb_build_object('a', u.id, 'm', p_marca, 'r', p_cuerpo -> 'conversacion', 'u', to_jsonb(v_ids), 'c', v_pares,
                                                          's', v_resumen, 'p', v_rent, 'g', v_pag, 'd', v_dias)::TEXT, 'sha256'), 'hex'),
    'pares', v_pares, 'pago', v_elegida, 'dias', v_dias);
END $$;

-- ── 5 · Entradas de Mood Manager: simular, crear, leer, listar ─────────────────
-- Simular: NO escribe nada (ni la conversación). Devuelve el resumen con la huella que exige crear.
CREATE OR REPLACE FUNCTION public.mm_presupuesto_simular(p_secreto TEXT, p_actor JSONB, p_negocio TEXT, p_cuerpo JSONB) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE l RECORD; v_err TEXT; r JSONB;
BEGIN
  l := public.mm__lectura(p_secreto, p_actor, p_negocio);
  IF l.v_error IS NOT NULL THEN RETURN l.v_error; END IF;
  IF NOT public.mm__permite((l.u).rol, 'presupuesto_crear') THEN RETURN public.mm__error(403, 'NO_AUTORIZADO', 'Tu usuario no puede hacer esto.'); END IF;
  IF jsonb_typeof(p_cuerpo) = 'object' AND p_cuerpo ? 'huella' THEN RETURN public.mm__error(400, 'CAMPO_NO_PERMITIDO', 'La huella la da el CRM.'); END IF;
  v_err := public.mm__conversacion_lectura(p_cuerpo -> 'conversacion', l.v_marca);
  IF v_err IS NOT NULL THEN
    RETURN public.mm__error(CASE WHEN v_err = 'MARCA_INCORRECTA' THEN 403 ELSE 400 END, v_err, CASE WHEN v_err = 'MARCA_INCORRECTA' THEN 'Ese chat es de otra marca.' ELSE 'Ese chat no existe.' END);
  END IF;
  r := public.mm__presupuesto_calcular(l.u, l.v_marca, p_cuerpo);
  IF r ? 'error' THEN RETURN r -> 'error'; END IF;
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'resumen', (r -> 'resumen') || jsonb_build_object('huella', r ->> 'huella'),
    'rentabilidad', r -> 'rentabilidad'));
END $$;

-- Crear: reclama la operación, bloquea los canjes y la configuración, vuelve a calcular y exige la MISMA huella que vio la
-- persona (si algo cambió: PRECIO_CAMBIO con el resumen nuevo y no se guarda nada). Ata cada versión de canje a este presupuesto.
CREATE OR REPLACE FUNCTION public.mm_presupuesto_crear(p_secreto TEXT, p_actor JSONB, p_operacion_id UUID, p_negocio TEXT, p_cuerpo JSONB) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  u public.comercial_usuarios; r JSONB; v_err TEXT; v_marca TEXT := public.mm__marca(p_negocio); calc JSONB; p public.mm_presupuestos;
  v_dias INTEGER; v_ref TEXT := p_cuerpo #>> '{conversacion,ref}';
BEGIN
  PERFORM public.mm__entrada(p_secreto, true);
  u := public.mm__actor(p_actor, true);
  r := public.mm__operacion_admitir(u, p_operacion_id, public.mm__huella(p_negocio, 'POST', 'presupuestos', p_cuerpo), 'presupuesto_crear', v_marca);
  IF r IS NOT NULL THEN RETURN r; END IF;
  IF v_marca IS NULL THEN RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(400, 'DATOS_INVALIDOS', 'Ese negocio no existe.')); END IF;
  IF NOT v_marca = ANY (u.marcas) THEN RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(403, 'MARCA_INCORRECTA', 'No trabajás con esa marca.')); END IF;
  IF jsonb_typeof(p_cuerpo) IS DISTINCT FROM 'object' OR jsonb_typeof(p_cuerpo -> 'huella') IS DISTINCT FROM 'string' OR (p_cuerpo ->> 'huella') !~ '^[0-9a-f]{64}$' THEN
    RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(400, 'DATOS_INVALIDOS', 'Falta el resumen confirmado: simulá antes de guardar.'));
  END IF;
  v_err := public.mm__conversacion_lectura(p_cuerpo -> 'conversacion', v_marca);
  IF v_err IS NOT NULL THEN
    RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(CASE WHEN v_err = 'MARCA_INCORRECTA' THEN 403 ELSE 400 END, v_err,
      CASE WHEN v_err = 'MARCA_INCORRECTA' THEN 'Ese chat es de otra marca.' ELSE 'Ese chat no existe.' END));
  END IF;
  -- Bloqueos en el orden común: canjes (por id) → configuración del canje (compartida).
  PERFORM 1 FROM public.canjes WHERE id IN (SELECT (e ->> 'canjeId')::UUID
                                               FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_cuerpo -> 'canjes') = 'array' THEN p_cuerpo -> 'canjes' ELSE '[]'::jsonb END) e
                                             WHERE jsonb_typeof(e) = 'object' AND COALESCE(e ->> 'canjeId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.canje_configuracion WHERE marca = v_marca FOR SHARE;
  calc := public.mm__presupuesto_calcular(u, v_marca, p_cuerpo);
  IF calc ? 'error' THEN RETURN public.mm__operacion_terminar(u, p_operacion_id, calc -> 'error'); END IF;
  IF calc ->> 'huella' IS DISTINCT FROM p_cuerpo ->> 'huella' THEN
    RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(409, 'PRECIO_CAMBIO', 'Cambió algo del precio, del dólar o del canje: revisá el resumen nuevo.',
      NULL, jsonb_build_object('resumen', calc -> 'resumen')));
  END IF;
  v_err := public.mm__conversacion(v_ref, p_cuerpo #>> '{conversacion,canal}', v_marca);
  IF v_err IS NOT NULL THEN
    RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(CASE WHEN v_err = 'MARCA_INCORRECTA' THEN 403 ELSE 400 END, v_err, 'Ese chat no existe.'));
  END IF;
  v_dias := (calc ->> 'dias')::INTEGER;
  INSERT INTO public.mm_presupuestos (token, marca, conversacion_ref, canal, vendedor_id, operacion_id, estado, vence_en, cotizacion, cotizacion_en,
                                      pago, resumen, rentabilidad, huella)
  VALUES (encode(extensions.gen_random_bytes(16), 'hex'), v_marca, v_ref, p_cuerpo #>> '{conversacion,canal}', u.id, p_operacion_id,
          calc #>> '{resumen,quedara}', now() + make_interval(days => COALESCE(v_dias, 2)),
          (calc #>> '{resumen,cotizacion,valor}')::NUMERIC, (calc #>> '{resumen,cotizacion,actualizadaEn}')::TIMESTAMPTZ,
          calc -> 'pago', calc -> 'resumen', calc -> 'rentabilidad', calc ->> 'huella')
  RETURNING * INTO p;
  UPDATE public.canje_versiones v SET presupuesto_id = p.id
    FROM jsonb_array_elements(calc -> 'pares') e
   WHERE v.canje_id = (e ->> 'canjeId')::UUID AND v.version = (e ->> 'version')::INTEGER;
  RETURN public.mm__operacion_terminar(u, p_operacion_id,
    jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'presupuesto', public.mm__presupuesto_interno(p), 'rentabilidad', p.rentabilidad)),
    'presupuesto', p.id::TEXT, p.conversacion_ref);
END $$;

CREATE OR REPLACE FUNCTION public.mm_presupuesto_leer(p_secreto TEXT, p_actor JSONB, p_negocio TEXT, p_presupuesto_id UUID) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE l RECORD; p public.mm_presupuestos;
BEGIN
  l := public.mm__lectura(p_secreto, p_actor, p_negocio);
  IF l.v_error IS NOT NULL THEN RETURN l.v_error; END IF;
  SELECT * INTO p FROM public.mm_presupuestos WHERE id = p_presupuesto_id AND marca = l.v_marca AND ((l.u).rol = 'admin' OR vendedor_id = (l.u).id);
  IF NOT FOUND THEN RETURN public.mm__error(404, 'NO_EXISTE', 'Ese presupuesto no existe.'); END IF;
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'presupuesto', public.mm__presupuesto_interno(p)));
END $$;

-- Historial: por chat (p_conversacion_ref) o general (con estado y fechas opcionales). 50 por página, del más nuevo al más
-- viejo por (creado_en, id), con cursor estricto: sin repetidos ni salteados aunque se creen presupuestos entre páginas.
-- El estado que se filtra es el informado (un vigente cuya fecha pasó cuenta como vencido).
CREATE OR REPLACE FUNCTION public.mm_presupuestos_listar(p_secreto TEXT, p_actor JSONB, p_negocio TEXT, p_conversacion_ref TEXT DEFAULT NULL,
    p_estado TEXT DEFAULT NULL, p_desde TIMESTAMPTZ DEFAULT NULL, p_hasta TIMESTAMPTZ DEFAULT NULL,
    p_antes_en TIMESTAMPTZ DEFAULT NULL, p_antes_id UUID DEFAULT NULL) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE l RECORD; v_lista JSONB; v_hay BOOLEAN; v_ult_en TIMESTAMPTZ; v_ult_id UUID;
BEGIN
  l := public.mm__lectura(p_secreto, p_actor, p_negocio);
  IF l.v_error IS NOT NULL THEN RETURN l.v_error; END IF;
  IF (p_antes_en IS NULL) <> (p_antes_id IS NULL) THEN RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'El cursor va completo (fecha e id).'); END IF;
  IF p_estado IS NOT NULL AND p_estado NOT IN ('borrador_pendiente', 'vigente', 'canje_rechazado', 'desactualizado', 'vencido', 'convertido', 'anulado') THEN
    RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Ese estado no existe.');
  END IF;
  IF p_conversacion_ref IS NOT NULL AND p_conversacion_ref !~ '^c1_[0-9a-f]{64}$' THEN RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Ese chat no existe.'); END IF;
  -- Se leen 51: si hay un 51.º, el cursor de la página siguiente es el 50.º.
  SELECT COALESCE(jsonb_agg(public.mm__presupuesto_interno(x.p) ORDER BY x.n) FILTER (WHERE x.n <= 50), '[]'::jsonb),
         count(*) > 50, max(x.en) FILTER (WHERE x.n = 50), (array_agg(x.id) FILTER (WHERE x.n = 50))[1]
    INTO v_lista, v_hay, v_ult_en, v_ult_id
    FROM (SELECT p, p.creado_en AS en, p.id, row_number() OVER (ORDER BY p.creado_en DESC, p.id DESC) AS n
            FROM public.mm_presupuestos p
           WHERE p.marca = l.v_marca AND ((l.u).rol = 'admin' OR p.vendedor_id = (l.u).id)
             AND (p_conversacion_ref IS NULL OR p.conversacion_ref = p_conversacion_ref)
             AND (p_estado IS NULL OR public.mm__presupuesto_estado(p) = p_estado)
             AND (p_desde IS NULL OR p.creado_en >= p_desde) AND (p_hasta IS NULL OR p.creado_en < p_hasta)
             AND (p_antes_en IS NULL OR (p.creado_en, p.id) < (p_antes_en, p_antes_id))
           ORDER BY p.creado_en DESC, p.id DESC LIMIT 51) x;
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'presupuestos', v_lista,
    'siguiente', CASE WHEN v_hay THEN jsonb_build_object('antesEn', public.mm__iso(v_ult_en), 'antesId', v_ult_id) END));
END $$;

-- ── 6 · Envío (C9) ─────────────────────────────────────────────────────────────
-- Las condiciones para que salga (o siga pudiendo salir) un mensaje: presupuesto vigente y cada canje en su versión, en
-- regla (aceptado o autorizado, con la autorización todavía viva) y atado a ESTE presupuesto. NULL = en regla.
CREATE OR REPLACE FUNCTION public.mm__envio_control(p public.mm_presupuestos) RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE e JSONB; v public.canje_versiones; c public.canjes;
BEGIN
  IF public.mm__presupuesto_estado(p) = 'borrador_pendiente' THEN RETURN public.mm__error(409, 'CANJE_PENDIENTE', 'Falta que Angel o Franco autoricen el canje.'); END IF;
  IF public.mm__presupuesto_estado(p) <> 'vigente' THEN RETURN public.mm__error(409, 'NO_VIGENTE', 'Ese presupuesto ya no está vigente: armá uno nuevo.'); END IF;
  FOR e IN SELECT x FROM jsonb_array_elements(p.resumen -> 'canjes') x LOOP
    SELECT * INTO c FROM public.canjes WHERE id = (e ->> 'canjeId')::UUID;
    SELECT * INTO v FROM public.canje_versiones WHERE canje_id = c.id AND version = (e ->> 'version')::INTEGER;
    IF c.version_actual <> v.version OR v.presupuesto_id IS DISTINCT FROM p.id OR v.estado NOT IN ('aceptada', 'autorizada')
       OR (v.estado = 'autorizada' AND NOT EXISTS (SELECT 1 FROM public.autorizaciones a WHERE a.objeto_tipo = 'canje' AND a.objeto_id = v.canje_id
                                                       AND a.objeto_version = v.version AND a.estado IN ('aprobada', 'consumida'))) THEN
      RETURN public.mm__error(409, 'NO_VIGENTE', 'Un canje de este presupuesto cambió o perdió su autorización: armá uno nuevo.');
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

-- Bloquea en el orden común (canjes → configuración → presupuesto) y devuelve el presupuesto bloqueado.
CREATE OR REPLACE FUNCTION public.mm__presupuesto_bloquear(p_id UUID) RETURNS public.mm_presupuestos
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE p public.mm_presupuestos;
BEGIN
  SELECT * INTO p FROM public.mm_presupuestos WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.canjes WHERE id IN (SELECT (e ->> 'canjeId')::UUID FROM jsonb_array_elements(p.resumen -> 'canjes') e) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.canje_configuracion WHERE marca = p.marca FOR SHARE;
  SELECT * INTO p FROM public.mm_presupuestos WHERE id = p_id FOR UPDATE;
  RETURN p;
END $$;

-- Cierra un intento (y la operación de la app que lo pidió) con su desenlace, en la misma transacción. El presupuesto
-- (ya bloqueado) refleja el último intento: no_salio se informa como fallido (§7.4).
CREATE OR REPLACE FUNCTION public.mm__envio_cerrar(p public.mm_presupuestos, i public.mm_envio_intentos, p_desenlace TEXT, p_ref TEXT, p_error TEXT) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a public.comercial_usuarios; v_envio TEXT := CASE p_desenlace WHEN 'no_salio' THEN 'fallido' ELSE p_desenlace END; r JSONB;
BEGIN
  UPDATE public.mm_envio_intentos SET estado = p_desenlace, mensaje_ref = left(p_ref, 200), error = left(p_error, 300), cerrado_en = now()
   WHERE presupuesto_id = i.presupuesto_id AND intento = i.intento AND estado = 'reclamado';
  UPDATE public.mm_presupuestos SET envio = v_envio, pudo_llegar = pudo_llegar OR p_desenlace IN ('enviado', 'incierto'), actualizado_en = now()
   WHERE id = p.id RETURNING * INTO p;
  SELECT * INTO a FROM public.comercial_usuarios WHERE id = i.actor_id;
  -- La referencia de Meta que quedó (si salió): el servidor la usa tal cual para la Bandeja (revisión de Codex del entorno).
  r := jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'envio', jsonb_build_object('estado', v_envio,
    'mensajeRef', CASE WHEN p_desenlace = 'enviado' THEN left(p_ref, 200) END), 'presupuesto', public.mm__presupuesto_interno(p)));
  IF EXISTS (SELECT 1 FROM public.mm_operaciones WHERE actor_id = a.id AND operacion_id = i.operacion_id AND estado = 'en_curso') THEN
    r := public.mm__operacion_terminar(a, i.operacion_id, r, 'presupuesto', p.id::TEXT, p.conversacion_ref);
  END IF;
  RETURN r;
END $$;

-- Recuperación de UN presupuesto ya bloqueado: un permiso sin consumir que venció se anula (no salió nada); uno consumido sin
-- anotar pasados 10 minutos queda incierto (pudo haber llegado). El vencimiento nunca autoriza a despachar otra vez.
CREATE OR REPLACE FUNCTION public.mm__envio_recuperar_uno(p public.mm_presupuestos) RETURNS INTEGER
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE i public.mm_envio_intentos; d public.mm_despachos; v_n INTEGER := 0;
BEGIN
  SELECT * INTO i FROM public.mm_envio_intentos WHERE presupuesto_id = p.id AND estado = 'reclamado';
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT * INTO d FROM public.mm_despachos WHERE presupuesto_id = p.id AND intento = i.intento FOR UPDATE;
  IF d.consumido_en IS NULL AND d.anulado_en IS NULL AND d.vence_en <= now() THEN
    UPDATE public.mm_despachos SET anulado_en = now() WHERE id = d.id;
    PERFORM public.mm__envio_cerrar(p, i, 'no_salio', NULL, 'permiso_vencido');
    v_n := 1;
  ELSIF d.consumido_en IS NOT NULL AND d.anotado_en IS NULL AND d.consumido_en + public.mm__envio_plazo('incierto') <= now() THEN
    UPDATE public.mm_despachos SET anotado_en = now() WHERE id = d.id;
    PERFORM public.mm__envio_cerrar(p, i, 'incierto', NULL, 'sin_anotacion');
    v_n := 1;
  END IF;
  RETURN v_n;
END $$;

-- Preparar (POST presupuestos/:id/enviar, primer tramo): admite la operación de la app y la deja EN CURSO hasta que el
-- despacho se anote, se anule o se recupere. p_cuerpo = { reenviar: bool, intentoBase?: int }.
CREATE OR REPLACE FUNCTION public.mm_presupuesto_preparar_envio(p_secreto TEXT, p_actor JSONB, p_operacion_id UUID, p_negocio TEXT,
    p_presupuesto_id UUID, p_cuerpo JSONB) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  u public.comercial_usuarios; r JSONB; v_marca TEXT := public.mm__marca(p_negocio); p public.mm_presupuestos; v_reenviar BOOLEAN;
  v_ult public.mm_envio_intentos; v_ult_d public.mm_despachos; v_token TEXT; v_desp UUID;
BEGIN
  PERFORM public.mm__entrada(p_secreto, true);
  u := public.mm__actor(p_actor, true);
  r := public.mm__operacion_admitir(u, p_operacion_id, public.mm__huella(p_negocio, 'POST', 'presupuestos/' || COALESCE(p_presupuesto_id::TEXT, '') || '/enviar', p_cuerpo),
                                    'presupuesto_enviar', v_marca);
  IF r IS NOT NULL THEN RETURN r; END IF;
  IF v_marca IS NULL THEN RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(400, 'DATOS_INVALIDOS', 'Ese negocio no existe.')); END IF;
  IF NOT v_marca = ANY (u.marcas) THEN RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(403, 'MARCA_INCORRECTA', 'No trabajás con esa marca.')); END IF;
  IF jsonb_typeof(p_cuerpo) IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_cuerpo) k WHERE k NOT IN ('reenviar', 'intentoBase'))
     OR jsonb_typeof(p_cuerpo -> 'reenviar') IS DISTINCT FROM 'boolean'
     OR ((p_cuerpo ->> 'reenviar')::BOOLEAN AND (jsonb_typeof(p_cuerpo -> 'intentoBase') IS DISTINCT FROM 'number' OR (p_cuerpo ->> 'intentoBase') !~ '^[0-9]{1,9}$'))
     OR (NOT (p_cuerpo ->> 'reenviar')::BOOLEAN AND p_cuerpo ? 'intentoBase') THEN
    RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(400, 'DATOS_INVALIDOS', 'Pedido de envío mal formado.'));
  END IF;
  v_reenviar := (p_cuerpo ->> 'reenviar')::BOOLEAN;
  IF NOT public.mm__presupuesto_visible(u, p_presupuesto_id::TEXT, NULL)
     OR NOT EXISTS (SELECT 1 FROM public.mm_presupuestos WHERE id = p_presupuesto_id AND marca = v_marca) THEN
    RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(404, 'NO_EXISTE', 'Ese presupuesto no existe.'));
  END IF;
  p := public.mm__presupuesto_bloquear(p_presupuesto_id);
  PERFORM public.mm__envio_recuperar_uno(p);
  SELECT * INTO p FROM public.mm_presupuestos WHERE id = p_presupuesto_id;
  r := public.mm__envio_control(p);
  IF r IS NOT NULL THEN RETURN public.mm__operacion_terminar(u, p_operacion_id, r, 'presupuesto', p.id::TEXT, p.conversacion_ref); END IF;
  IF p.envio = 'reclamado' THEN
    RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(409, 'ENVIO_EN_CURSO', 'Ya se está mandando desde otra sesión: esperá y revisá el estado.'), 'presupuesto', p.id::TEXT, p.conversacion_ref);
  END IF;
  IF NOT v_reenviar THEN
    IF p.envio = 'enviado' THEN
      RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(409, 'YA_ENVIADO', 'Ya se mandó. Si querés mandarlo otra vez, elegí "Reenviar".'), 'presupuesto', p.id::TEXT, p.conversacion_ref);
    END IF;
    IF p.envio = 'incierto' OR p.pudo_llegar THEN
      RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(409, 'ENVIO_INCIERTO', 'Un envío anterior llegó o pudo haber llegado: si querés mandarlo otra vez, elegí "Reenviar".'), 'presupuesto', p.id::TEXT, p.conversacion_ref);
    END IF;
  ELSE
    IF (p_cuerpo ->> 'intentoBase')::INTEGER <> p.intento THEN
      RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(409, 'ENVIO_CAMBIADO', 'El envío cambió mientras lo mirabas: revisá el estado y confirmá otra vez.'), 'presupuesto', p.id::TEXT, p.conversacion_ref);
    END IF;
  END IF;
  -- Un reenvío (o un envío después de un fallido) recién cuando la ventana del último permiso consumido terminó.
  SELECT * INTO v_ult_d FROM public.mm_despachos WHERE presupuesto_id = p.id ORDER BY intento DESC LIMIT 1;
  IF v_ult_d.consumido_en IS NOT NULL AND v_ult_d.consumido_en + public.mm__envio_plazo('reenvio') > now() THEN
    RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(409, 'ENVIO_EN_CURSO', 'El envío anterior todavía se está cerrando: esperá un minuto y revisá el estado.'), 'presupuesto', p.id::TEXT, p.conversacion_ref);
  END IF;
  INSERT INTO public.mm_envio_intentos (presupuesto_id, intento, operacion_id, actor_id, reenvio, estado)
  VALUES (p.id, p.intento + 1, p_operacion_id, u.id, v_reenviar, 'reclamado');
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO public.mm_despachos (presupuesto_id, intento, token_sha256, vence_en)
  VALUES (p.id, p.intento + 1, encode(extensions.digest(v_token, 'sha256'), 'hex'), now() + public.mm__envio_plazo('consumir'))
  RETURNING id INTO v_desp;
  UPDATE public.mm_presupuestos SET envio = 'reclamado', intento = intento + 1, actualizado_en = now() WHERE id = p.id RETURNING * INTO p;
  -- La operación queda EN CURSO, atada al presupuesto (para el control de alcance al consultarla).
  UPDATE public.mm_operaciones SET objeto_tipo = 'presupuesto', objeto_id = p.id::TEXT, conversacion_ref = p.conversacion_ref, actualizada_en = now()
   WHERE actor_id = u.id AND operacion_id = p_operacion_id;
  -- Solo para el servidor de Mood Manager: el permiso (nunca llega a la app) y lo público para armar el mensaje.
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'operacionId', p_operacion_id,
    'despacho', jsonb_build_object('id', v_desp, 'token', v_token, 'intento', p.intento),
    'presupuesto', public.mm__presupuesto_interno(p), 'publico', public.mm__presupuesto_publico(p), 'token', p.token));
END $$;

-- Consumir el permiso (último control transaccional, §7.4.2). Un solo uso: un permiso ya consumido, anulado, ajeno o con
-- otro token se rechaza SIN cambiar nada. Si un control falla sobre un permiso auténtico y activo, se anula y la operación
-- queda hecha con "no salió" (fallido).
CREATE OR REPLACE FUNCTION public.mm_presupuesto_consumir_despacho(p_secreto TEXT, p_actor JSONB, p_despacho_id UUID, p_token TEXT) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE u public.comercial_usuarios; d public.mm_despachos; i public.mm_envio_intentos; p public.mm_presupuestos; r JSONB;
BEGIN
  PERFORM public.mm__entrada(p_secreto, true);
  u := public.mm__actor(p_actor, true);
  SELECT * INTO d FROM public.mm_despachos WHERE id = p_despacho_id;
  IF NOT FOUND OR p_token IS NULL OR encode(extensions.digest(p_token, 'sha256'), 'hex') <> d.token_sha256 THEN
    RETURN public.mm__error(409, 'DESPACHO_INVALIDO', 'Ese permiso de envío no existe.');
  END IF;
  SELECT * INTO i FROM public.mm_envio_intentos WHERE presupuesto_id = d.presupuesto_id AND intento = d.intento;
  IF i.actor_id <> u.id THEN RETURN public.mm__error(409, 'DESPACHO_INVALIDO', 'Ese permiso de envío no existe.'); END IF;
  p := public.mm__presupuesto_bloquear(d.presupuesto_id);
  -- Orden común: canjes → configuración → presupuesto → autorizaciones → despacho (revisión integral).
  PERFORM 1 FROM public.autorizaciones a, jsonb_array_elements(p.resumen -> 'canjes') e
   WHERE a.objeto_tipo = 'canje' AND a.objeto_id = (e ->> 'canjeId')::UUID AND a.objeto_version = (e ->> 'version')::INTEGER
   ORDER BY a.id FOR UPDATE OF a;
  SELECT * INTO d FROM public.mm_despachos WHERE id = p_despacho_id FOR UPDATE;
  SELECT * INTO i FROM public.mm_envio_intentos WHERE presupuesto_id = d.presupuesto_id AND intento = d.intento;
  IF d.consumido_en IS NOT NULL OR d.anulado_en IS NOT NULL OR i.estado <> 'reclamado' THEN
    RETURN public.mm__error(409, 'DESPACHO_INVALIDO', 'Ese permiso de envío ya se usó o se anuló.');
  END IF;
  r := public.mm__envio_control(p);
  -- now() es el inicio de la transacción: si esperó un bloqueo, el plazo real pudo haber pasado. Se mira el reloj ahora.
  IF r IS NULL AND (d.vence_en <= clock_timestamp() OR p.vence_en <= clock_timestamp()) THEN
    r := public.mm__error(409, 'NO_VIGENTE', 'El permiso de envío o el presupuesto venció.');
  END IF;
  IF r IS NULL AND (NOT public.mm__permite(u.rol, 'presupuesto_enviar') OR NOT p.marca = ANY (u.marcas) OR NOT public.mm__presupuesto_visible(u, p.id::TEXT, NULL)) THEN
    r := public.mm__error(403, 'NO_AUTORIZADO', 'Tu usuario ya no puede mandar este presupuesto.');
  END IF;
  IF r IS NOT NULL THEN
    UPDATE public.mm_despachos SET anulado_en = now() WHERE id = d.id;
    PERFORM public.mm__envio_cerrar(p, i, 'no_salio', NULL, left(r #>> '{cuerpo,codigo}', 50));
    RETURN jsonb_build_object('status', 409, 'cuerpo', jsonb_build_object('ok', false, 'codigo', 'NO_SALIO', 'error', 'No se mandó: ' || (r #>> '{cuerpo,error}'),
      'motivo', r #>> '{cuerpo,codigo}', 'operacionId', i.operacion_id));
  END IF;
  UPDATE public.mm_despachos SET consumido_en = clock_timestamp() WHERE id = d.id AND consumido_en IS NULL;
  -- El primer uso consume la autorización de cada canje (queda atada a este presupuesto y versión; un reenvío no la vuelve a consumir).
  UPDATE public.autorizaciones a SET estado = 'consumida'
    FROM jsonb_array_elements(p.resumen -> 'canjes') e
   WHERE a.objeto_tipo = 'canje' AND a.objeto_id = (e ->> 'canjeId')::UUID AND a.objeto_version = (e ->> 'version')::INTEGER AND a.estado = 'aprobada';
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'iniciarDentroDeSegundos', 30));
END $$;

-- Anotar el resultado de ESE despacho: enviado (con la referencia del mensaje de Meta), fallido o incierto. Una anotación
-- tardía (después de la recuperación) no pisa nada.
CREATE OR REPLACE FUNCTION public.mm_presupuesto_marcar_envio(p_secreto TEXT, p_actor JSONB, p_despacho_id UUID, p_token TEXT,
    p_resultado TEXT, p_mensaje_ref TEXT DEFAULT NULL, p_error TEXT DEFAULT NULL) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE u public.comercial_usuarios; d public.mm_despachos; i public.mm_envio_intentos; p public.mm_presupuestos; r JSONB; v_ve BOOLEAN;
BEGIN
  PERFORM public.mm__entrada(p_secreto, true);
  u := public.mm__actor(p_actor, true);
  IF p_resultado IS NULL OR p_resultado NOT IN ('enviado', 'fallido', 'incierto') OR (p_resultado = 'enviado' AND COALESCE(btrim(p_mensaje_ref), '') = '')
     -- El motivo: un código de la lista y coherente con el resultado; nunca texto libre (revisión de Codex: ni un teléfono).
     OR (p_error IS NOT NULL AND NOT ((p_resultado = 'enviado' AND p_error = 'plantilla')
        OR (p_resultado = 'fallido' AND p_error IN ('canal', 'texto', 'texto_largo', 'ventana_cerrada', 'destino', 'sin_configurar', 'sin_conexion', 'rechazado_por_meta'))
        OR (p_resultado = 'incierto' AND p_error IN ('sin_respuesta', 'conexion_cortada', 'respuesta_ambigua')))) THEN
    RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Resultado de envío mal formado.');
  END IF;
  SELECT * INTO d FROM public.mm_despachos WHERE id = p_despacho_id;
  IF NOT FOUND OR p_token IS NULL OR encode(extensions.digest(p_token, 'sha256'), 'hex') <> d.token_sha256 THEN
    RETURN public.mm__error(409, 'DESPACHO_INVALIDO', 'Ese permiso de envío no existe.');
  END IF;
  SELECT * INTO i FROM public.mm_envio_intentos WHERE presupuesto_id = d.presupuesto_id AND intento = d.intento;
  IF i.actor_id <> u.id THEN RETURN public.mm__error(409, 'DESPACHO_INVALIDO', 'Ese permiso de envío no existe.'); END IF;
  SELECT * INTO p FROM public.mm_presupuestos WHERE id = d.presupuesto_id FOR UPDATE;
  SELECT * INTO d FROM public.mm_despachos WHERE id = p_despacho_id FOR UPDATE;
  SELECT * INTO i FROM public.mm_envio_intentos WHERE presupuesto_id = d.presupuesto_id AND intento = d.intento;
  v_ve := public.mm__permite(u.rol, 'presupuesto_enviar') AND p.marca = ANY (u.marcas) AND public.mm__presupuesto_visible(u, p.id::TEXT, NULL);
  IF d.consumido_en IS NULL OR d.anotado_en IS NOT NULL OR i.estado <> 'reclamado' THEN
    IF NOT v_ve THEN RETURN public.mm__error(403, 'NO_AUTORIZADO', 'Tu usuario ya no puede ver este presupuesto.', NULL,
                                             jsonb_build_object('anotado', d.anotado_en IS NOT NULL OR i.estado <> 'reclamado')); END IF;
    RETURN public.mm__error(409, 'YA_ANOTADO', 'Ese envío ya tiene resultado.', NULL,
      jsonb_build_object('envio', jsonb_build_object('estado', CASE i.estado WHEN 'no_salio' THEN 'fallido' ELSE i.estado END,
        'mensajeRef', CASE WHEN i.estado = 'enviado' THEN i.mensaje_ref END), 'presupuesto', public.mm__presupuesto_interno(p)));
  END IF;
  UPDATE public.mm_despachos SET anotado_en = now() WHERE id = d.id;
  r := public.mm__envio_cerrar(p, i, p_resultado, p_mensaje_ref, p_error);
  -- El desenlace quedó anotado (y la operación cerrada). Si el usuario perdió el permiso o la marca a mitad del envío,
  -- no se le devuelve el presupuesto.
  IF NOT v_ve THEN RETURN public.mm__error(403, 'NO_AUTORIZADO', 'El resultado quedó anotado, pero tu usuario ya no puede ver este presupuesto.', NULL, jsonb_build_object('anotado', true)); END IF;
  RETURN r;
END $$;

-- Aceptación tardía (observación D3 de Codex): un envío que quedó INCIERTO y después se supo que Meta lo aceptó (la respuesta
-- llegó tarde, o Instagram mandó el eco con el link de este presupuesto) pasa a ENVIADO sin mandar nada otra vez. Solo desde
-- incierto: un fallido (seguro que no salió) nunca cambia, y un enviado con otra referencia es un conflicto. Lo pide el servidor
-- que despachó, con el token del permiso (prueba de que es ese intento) y en nombre de quien lo mandó. Repetirlo da lo mismo.
-- Si después hubo un reenvío, el intento viejo queda enviado pero el estado del presupuesto es el del último intento.
CREATE OR REPLACE FUNCTION public.mm_presupuesto_reconciliar_envio(p_secreto TEXT, p_actor JSONB, p_despacho_id UUID, p_token TEXT,
    p_mensaje_ref TEXT, p_evidencia TEXT) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE u public.comercial_usuarios; d public.mm_despachos; i public.mm_envio_intentos; p public.mm_presupuestos;
        v_ref TEXT := btrim(COALESCE(p_mensaje_ref, ''));
BEGIN
  PERFORM public.mm__entrada(p_secreto, true);
  u := public.mm__actor(p_actor, true);
  IF v_ref = '' OR length(v_ref) > 200 OR p_evidencia IS NULL OR p_evidencia NOT IN ('respuesta_tardia', 'eco_instagram') THEN
    RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Reconciliación mal formada.');
  END IF;
  SELECT * INTO d FROM public.mm_despachos WHERE id = p_despacho_id;
  IF NOT FOUND OR p_token IS NULL OR encode(extensions.digest(p_token, 'sha256'), 'hex') <> d.token_sha256 THEN
    RETURN public.mm__error(409, 'DESPACHO_INVALIDO', 'Ese permiso de envío no existe.');
  END IF;
  SELECT * INTO i FROM public.mm_envio_intentos WHERE presupuesto_id = d.presupuesto_id AND intento = d.intento;
  IF i.actor_id <> u.id THEN RETURN public.mm__error(409, 'DESPACHO_INVALIDO', 'Ese permiso de envío no existe.'); END IF;
  -- Mismo orden que marcar: presupuesto, después el intento.
  SELECT * INTO p FROM public.mm_presupuestos WHERE id = d.presupuesto_id FOR UPDATE;
  SELECT * INTO i FROM public.mm_envio_intentos WHERE presupuesto_id = d.presupuesto_id AND intento = d.intento FOR UPDATE;
  IF i.estado = 'enviado' AND i.mensaje_ref = v_ref THEN
    NULL;   -- ya reconciliado (o anotado enviado con esa misma referencia): lo mismo
  ELSIF i.estado <> 'incierto' THEN
    RETURN public.mm__error(409, 'NO_RECONCILIABLE', 'Solo un envío incierto puede pasar a enviado.', NULL,
      jsonb_build_object('envio', jsonb_build_object('estado', CASE i.estado WHEN 'no_salio' THEN 'fallido' ELSE i.estado END,
        -- Para que la Bandeja copie lo del CRM (revisión de Codex): la referencia de Meta de ese intento, si salió.
        'mensajeRef', CASE WHEN i.estado = 'enviado' THEN i.mensaje_ref END)));
  ELSE
    UPDATE public.mm_envio_intentos SET estado = 'enviado', mensaje_ref = v_ref, error = p_evidencia
     WHERE presupuesto_id = i.presupuesto_id AND intento = i.intento;
    IF p.intento = i.intento AND p.envio = 'incierto' THEN
      UPDATE public.mm_presupuestos SET envio = 'enviado', actualizado_en = now() WHERE id = p.id RETURNING * INTO p;
    END IF;
  END IF;
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'envio', jsonb_build_object('estado', p.envio),
    'presupuesto', public.mm__presupuesto_interno(p)));
END $$;

-- Recuperación general (la llama el servidor de Mood Manager cada minuto): despachos colgados y borradores vencidos (sus
-- pedidos de autorización se anulan: un borrador que vence no se autoriza). Devuelve cuántos cerró.
CREATE OR REPLACE FUNCTION public.mm_envios_recuperar(p_secreto TEXT) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id UUID; p public.mm_presupuestos; v_n INTEGER := 0; v_b INTEGER := 0; v_envios UUID[]; v_borradores UUID[];
BEGIN
  PERFORM public.mm__entrada(p_secreto, true);
  v_envios := ARRAY(SELECT DISTINCT d.presupuesto_id FROM public.mm_despachos d JOIN public.mm_envio_intentos i ON i.presupuesto_id = d.presupuesto_id AND i.intento = d.intento
               WHERE i.estado = 'reclamado' AND ((d.consumido_en IS NULL AND d.anulado_en IS NULL AND d.vence_en <= now())
                                                 OR (d.consumido_en IS NOT NULL AND d.anotado_en IS NULL AND d.consumido_en + public.mm__envio_plazo('incierto') <= now()))
               ORDER BY 1 LIMIT 200);
  v_borradores := ARRAY(SELECT id FROM public.mm_presupuestos WHERE estado = 'borrador_pendiente' AND vence_en <= now() ORDER BY id LIMIT 200);
  -- Mismo orden que crear, revalorar y resolver: todos los canjes del lote por id, después la configuración. Así un lote
  -- con varios presupuestos no se cruza con una creación (que toma esos canjes en orden ascendente).
  PERFORM 1 FROM public.canjes WHERE id IN (SELECT (e ->> 'canjeId')::UUID FROM public.mm_presupuestos pr, jsonb_array_elements(pr.resumen -> 'canjes') e
                                             WHERE pr.id = ANY (v_envios || v_borradores)) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.canje_configuracion WHERE marca IN (SELECT marca FROM public.mm_presupuestos WHERE id = ANY (v_envios || v_borradores))
    ORDER BY marca FOR SHARE;
  -- Y después, para TODO el lote: presupuestos, autorizaciones y despachos, cada uno ordenado (revisión integral). Ningún
  -- despacho queda tomado mientras se espera el presupuesto o las autorizaciones de otro.
  PERFORM 1 FROM public.mm_presupuestos WHERE id = ANY (v_envios || v_borradores) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.autorizaciones a, public.mm_presupuestos pr, jsonb_array_elements(pr.resumen -> 'canjes') e
   WHERE pr.id = ANY (v_envios || v_borradores)
     AND a.objeto_tipo = 'canje' AND a.objeto_id = (e ->> 'canjeId')::UUID AND a.objeto_version = (e ->> 'version')::INTEGER
   ORDER BY a.id FOR UPDATE OF a;
  PERFORM 1 FROM public.mm_despachos WHERE presupuesto_id = ANY (v_envios) ORDER BY id FOR UPDATE;
  FOREACH v_id IN ARRAY v_envios LOOP
    p := public.mm__presupuesto_bloquear(v_id);
    v_n := v_n + public.mm__envio_recuperar_uno(p);
  END LOOP;
  FOREACH v_id IN ARRAY v_borradores LOOP
    p := public.mm__presupuesto_bloquear(v_id);
    IF p.estado = 'borrador_pendiente' AND p.vence_en <= now() THEN
      UPDATE public.autorizaciones a SET estado = 'anulada', anulada_motivo = 'presupuesto vencido'
        FROM jsonb_array_elements(p.resumen -> 'canjes') e
       WHERE a.objeto_tipo = 'canje' AND a.objeto_id = (e ->> 'canjeId')::UUID AND a.objeto_version = (e ->> 'version')::INTEGER AND a.estado = 'pedida';
      UPDATE public.mm_presupuestos SET estado = 'vencido', actualizado_en = now() WHERE id = p.id;
      v_b := v_b + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'envios', v_n, 'borradores', v_b));
END $$;

-- ── 7 · Enganches que llaman el 45 (revalorar) y el 47 (resolver) ───────────────
-- Una versión de canje usada en un presupuesto: reemplazada → desactualizado; rechazada → canje_rechazado; aprobada → vigente
-- si todos sus canjes quedaron en regla. Corre dentro de la transacción (y con los bloqueos) de quien llama.
CREATE OR REPLACE FUNCTION public.mm__presupuestos_al_cambiar_canje(p_canje UUID, p_version INTEGER, p_evento TEXT) RETURNS VOID
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE p public.mm_presupuestos;
BEGIN
  SELECT pr.* INTO p FROM public.mm_presupuestos pr JOIN public.canje_versiones v ON v.presupuesto_id = pr.id
   WHERE v.canje_id = p_canje AND v.version = p_version FOR UPDATE OF pr;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_evento IN ('reemplazada', 'rechazar') AND p.estado IN ('borrador_pendiente', 'vigente') THEN
    UPDATE public.mm_presupuestos SET estado = CASE p_evento WHEN 'rechazar' THEN 'canje_rechazado' ELSE 'desactualizado' END, actualizado_en = now() WHERE id = p.id;
    -- Los OTROS canjes del presupuesto que esperaban autorización ya no sirven para nada: su pedido se anula.
    UPDATE public.autorizaciones a SET estado = 'anulada', anulada_motivo = 'el presupuesto cambió (otro canje)'
      FROM jsonb_array_elements(p.resumen -> 'canjes') e
     WHERE a.objeto_tipo = 'canje' AND a.objeto_id = (e ->> 'canjeId')::UUID AND a.objeto_version = (e ->> 'version')::INTEGER AND a.estado = 'pedida';
  ELSIF p_evento = 'aprobar' AND p.estado = 'borrador_pendiente'
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p.resumen -> 'canjes') e JOIN public.canje_versiones v
                          ON v.canje_id = (e ->> 'canjeId')::UUID AND v.version = (e ->> 'version')::INTEGER
                         WHERE v.estado NOT IN ('aceptada', 'autorizada')) THEN
    UPDATE public.mm_presupuestos SET estado = 'vigente', actualizado_en = now() WHERE id = p.id;
  END IF;
END $$;

-- Cambio de configuración del Plan Canje (lo llama el 45). Queda desactualizado (y sin link público), con todos los pedidos
-- de autorización de sus canjes anulados, todo presupuesto vigente o en borrador de la marca con un canje evaluado con la
-- configuración anterior que:
--   · esperaba autorización (ya no se puede autorizar con condiciones viejas), o
--   · fue aceptado sin autorización y con la configuración nueva la pediría: supera el umbral nuevo, o no tenía referencia
--     (vieja, o sin una venta con el estado registrado) y con más días de referencia podría tenerla.
-- Los canjes AUTORIZADOS por un admin siguen valiendo (la autorización fue sobre ese valor y esa versión).
CREATE OR REPLACE FUNCTION public.mm__presupuestos_al_cambiar_config(p_marca TEXT) RETURNS VOID
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE p public.mm_presupuestos; cfg public.canje_configuracion; v_ids UUID[]; v_id UUID;
BEGIN
  SELECT * INTO cfg FROM public.canje_configuracion WHERE marca = p_marca;
  -- Primero se juntan TODOS los afectados; después se bloquean (presupuestos por id, luego sus autorizaciones por id) y
  -- recién entonces se procesa. Un FOR … FOR UPDATE bloquearía de a tramos (cursor) y podría tomar autorizaciones antes
  -- que el resto de los presupuestos (revisión integral, vuelta 2).
  v_ids := ARRAY(SELECT pr.id FROM public.mm_presupuestos pr
            WHERE pr.marca = p_marca AND pr.estado IN ('borrador_pendiente', 'vigente')
              AND EXISTS (SELECT 1 FROM jsonb_array_elements(pr.resumen -> 'canjes') e JOIN public.canje_versiones v
                            ON v.canje_id = (e ->> 'canjeId')::UUID AND v.version = (e ->> 'version')::INTEGER
                           WHERE v.config_version <> cfg.version
                             AND (v.estado = 'pendiente'
                                  OR (v.estado = 'aceptada' AND ((v.referencia_usd_cent IS NOT NULL
                                        AND (CASE WHEN v.moneda = 'USD' THEN round(v.valor_centavos * COALESCE((pr.resumen #>> '{cotizacion,valor}')::NUMERIC, v.cotizacion)) ELSE v.valor_centavos END) * 100
                                            > cfg.umbral_porcentaje * round(v.referencia_usd_cent * COALESCE((pr.resumen #>> '{cotizacion,valor}')::NUMERIC, v.cotizacion)))
                                                                 OR (v.sin_referencia_motivo IN ('referencia_vencida', 'estado_sin_registrar') AND cfg.dias_referencia > v.dias_referencia)))))
            ORDER BY pr.id);
  PERFORM 1 FROM public.mm_presupuestos WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.autorizaciones a, public.mm_presupuestos pr, jsonb_array_elements(pr.resumen -> 'canjes') e
   WHERE pr.id = ANY (v_ids) AND a.objeto_tipo = 'canje' AND a.objeto_id = (e ->> 'canjeId')::UUID AND a.objeto_version = (e ->> 'version')::INTEGER
   ORDER BY a.id FOR UPDATE OF a;
  FOREACH v_id IN ARRAY v_ids LOOP
    SELECT * INTO p FROM public.mm_presupuestos WHERE id = v_id;
    CONTINUE WHEN p.estado NOT IN ('borrador_pendiente', 'vigente');
    UPDATE public.autorizaciones a SET estado = 'anulada', anulada_motivo = 'cambio de configuración del Plan Canje'
      FROM jsonb_array_elements(p.resumen -> 'canjes') e
     WHERE a.objeto_tipo = 'canje' AND a.objeto_id = (e ->> 'canjeId')::UUID AND a.objeto_version = (e ->> 'version')::INTEGER AND a.estado = 'pedida';
    UPDATE public.mm_presupuestos SET estado = 'desactualizado', actualizado_en = now() WHERE id = p.id;
  END LOOP;
END $$;

-- Bloquea el presupuesto que usa esta versión de canje (si hay). Lo llaman revalorar (45) y resolver (47) después del canje
-- y la configuración y ANTES de tocar autorizaciones: el mismo orden que crear, consumir, recuperar y el cambio de
-- configuración (canjes → configuración → presupuesto → autorizaciones). Así no hay ciclos entre dos canjes del mismo presupuesto.
CREATE OR REPLACE FUNCTION public.mm__presupuesto_de_version_bloquear(p_canje UUID, p_version INTEGER) RETURNS VOID
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.mm_presupuestos pr JOIN public.canje_versiones v ON v.presupuesto_id = pr.id
   WHERE v.canje_id = p_canje AND v.version = p_version FOR UPDATE OF pr;
END $$;

-- ¿El presupuesto que espera esta versión ya no se puede mandar? (vencido, desactualizado, con un canje rechazado o
-- anulado). El 47 no resuelve esa autorización: la anula.
CREATE OR REPLACE FUNCTION public.mm__presupuesto_de_version_vencido(p_canje UUID, p_version INTEGER) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.canje_versiones v JOIN public.mm_presupuestos p ON p.id = v.presupuesto_id
                  WHERE v.canje_id = p_canje AND v.version = p_version
                    AND (p.vence_en <= clock_timestamp() OR p.estado NOT IN ('borrador_pendiente', 'vigente')))
$$;

-- ── 8 · Proyección pública por token (C12): la página del cliente ───────────────
-- Solo un presupuesto vigente (o ya enviado y todavía no vencido ni cambiado). Cualquier otro caso: NULL (sin decir por qué).
CREATE OR REPLACE FUNCTION public.mm_presupuesto_por_token(p_token TEXT) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.mm__presupuesto_publico(p) FROM public.mm_presupuestos p
   WHERE p_token ~ '^[0-9a-f]{32}$' AND p.token = p_token AND public.mm__presupuesto_estado(p) = 'vigente'
$$;

-- ── Permisos ───────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.mm__usd_de(NUMERIC, NUMERIC)                                     FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__quien_sesion()                                              FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stock__precio_historial()                                       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stock_precios_historial__fijo()                                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stock_precios_historial_listar(UUID)                            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_presupuestos__fijo()                                         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__envio_plazo(TEXT)                                           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__presupuesto_estado(public.mm_presupuestos)                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__iso(TIMESTAMPTZ)                                            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__presupuesto_interno(public.mm_presupuestos)                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__presupuesto_publico(public.mm_presupuestos)                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__presupuesto_visible(public.comercial_usuarios, TEXT, TEXT)  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__conversacion_lectura(JSONB, TEXT)                           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__pesos_txt(NUMERIC)                                          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__presupuesto_calcular(public.comercial_usuarios, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_presupuesto_simular(TEXT, JSONB, TEXT, JSONB)                FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_presupuesto_crear(TEXT, JSONB, UUID, TEXT, JSONB)            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_presupuesto_leer(TEXT, JSONB, TEXT, UUID)                    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_presupuestos_listar(TEXT, JSONB, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__envio_control(public.mm_presupuestos)                       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__presupuesto_bloquear(UUID)                                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__envio_cerrar(public.mm_presupuestos, public.mm_envio_intentos, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__envio_recuperar_uno(public.mm_presupuestos)                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_presupuesto_preparar_envio(TEXT, JSONB, UUID, TEXT, UUID, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_presupuesto_consumir_despacho(TEXT, JSONB, UUID, TEXT)       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_presupuesto_marcar_envio(TEXT, JSONB, UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_envios_recuperar(TEXT)                                       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_presupuesto_reconciliar_envio(TEXT, JSONB, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__presupuestos_al_cambiar_canje(UUID, INTEGER, TEXT)          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__presupuesto_de_version_vencido(UUID, INTEGER)               FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__presupuesto_de_version_bloquear(UUID, INTEGER)              FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__presupuestos_al_cambiar_config(TEXT)                        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_presupuesto_por_token(TEXT)                                  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_presupuesto_simular(TEXT, JSONB, TEXT, JSONB)                TO anon;
GRANT EXECUTE ON FUNCTION public.mm_presupuesto_crear(TEXT, JSONB, UUID, TEXT, JSONB)            TO anon;
GRANT EXECUTE ON FUNCTION public.mm_presupuesto_leer(TEXT, JSONB, TEXT, UUID)                    TO anon;
GRANT EXECUTE ON FUNCTION public.mm_presupuestos_listar(TEXT, JSONB, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, UUID) TO anon;
GRANT EXECUTE ON FUNCTION public.mm_presupuesto_preparar_envio(TEXT, JSONB, UUID, TEXT, UUID, JSONB) TO anon;
GRANT EXECUTE ON FUNCTION public.mm_presupuesto_consumir_despacho(TEXT, JSONB, UUID, TEXT)       TO anon;
GRANT EXECUTE ON FUNCTION public.mm_presupuesto_marcar_envio(TEXT, JSONB, UUID, TEXT, TEXT, TEXT, TEXT) TO anon;
GRANT EXECUTE ON FUNCTION public.mm_envios_recuperar(TEXT)                                       TO anon;
GRANT EXECUTE ON FUNCTION public.mm_presupuesto_reconciliar_envio(TEXT, JSONB, UUID, TEXT, TEXT, TEXT) TO anon;
GRANT EXECUTE ON FUNCTION public.mm_presupuesto_por_token(TEXT)                                  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stock_precios_historial_listar(UUID)                            TO authenticated;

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
  SELECT '49.1' AS id, 'Tablas de presupuestos, intentos y despachos creadas y cerradas (sin permisos para anon ni authenticated)' AS control,
         to_regclass('public.mm_presupuestos') IS NOT NULL AND to_regclass('public.mm_envio_intentos') IS NOT NULL AND to_regclass('public.mm_despachos') IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['public.mm_presupuestos', 'public.mm_envio_intentos', 'public.mm_despachos', 'public.stock_precios_historial']) t, unnest(ARRAY['anon', 'authenticated']) r
                          WHERE has_table_privilege(r, t, 'SELECT') OR has_table_privilege(r, t, 'INSERT') OR has_table_privilege(r, t, 'UPDATE') OR has_table_privilege(r, t, 'DELETE')) AS ok
  UNION ALL SELECT '49.2', 'El historial de precios del stock está prendido',
         EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.stock'::regclass AND tgname = 'stock_precio_historial_tg' AND tgenabled IN ('O', 'A'))
  UNION ALL SELECT '49.3', 'Las 9 entradas de Mood Manager las ejecuta solo anon; la página pública anon y authenticated; los ayudantes nadie',
         NOT EXISTS (SELECT 1 FROM unnest(ARRAY['public.mm_presupuesto_simular(text, jsonb, text, jsonb)', 'public.mm_presupuesto_crear(text, jsonb, uuid, text, jsonb)',
                       'public.mm_presupuesto_leer(text, jsonb, text, uuid)', 'public.mm_presupuestos_listar(text, jsonb, text, text, text, timestamptz, timestamptz, timestamptz, uuid)',
                       'public.mm_presupuesto_preparar_envio(text, jsonb, uuid, text, uuid, jsonb)', 'public.mm_presupuesto_consumir_despacho(text, jsonb, uuid, text)',
                       'public.mm_presupuesto_marcar_envio(text, jsonb, uuid, text, text, text, text)', 'public.mm_envios_recuperar(text)',
                       'public.mm_presupuesto_reconciliar_envio(text, jsonb, uuid, text, text, text)']) f
                      WHERE NOT has_function_privilege('anon', f::regprocedure, 'EXECUTE') OR has_function_privilege('authenticated', f::regprocedure, 'EXECUTE')
                         OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a WHERE p.oid = f::regprocedure AND a.grantee = 0))
         AND has_function_privilege('anon', 'public.mm_presupuesto_por_token(text)', 'EXECUTE')
         AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, unnest(ARRAY['anon', 'authenticated']) r
                          WHERE n.nspname = 'public' AND (p.proname LIKE 'mm\_\_%' OR p.proname IN ('stock__precio_historial', 'mm_presupuestos__fijo', 'stock_precios_historial__fijo'))
                            AND has_function_privilege(r, p.oid, 'EXECUTE'))
  UNION ALL SELECT '49.4', 'Los enganches del 45 y del 47 llaman a los presupuestos',
         COALESCE((SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.mm__canje_al_reemplazar(uuid, integer)')), '') LIKE '%mm__presupuestos_al_cambiar_canje%'
         AND COALESCE((SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.mm__canje_al_resolver(uuid, integer, text)')), '') LIKE '%mm__presupuestos_al_cambiar_canje%'
         AND COALESCE((SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.mm__objeto_visible(public.comercial_usuarios, text, text, text)')), '') LIKE '%mm__presupuesto_visible%'
  UNION ALL SELECT '49.5', 'La proyección pública no nombra costos, rentabilidad, referencias, umbrales, vendedor ni ids internos',
         (SELECT prosrc FROM pg_proc WHERE oid = 'public.mm__presupuesto_publico(public.mm_presupuestos)'::regprocedure) !~* '(costo|rentabilidad|referencia|umbral|vendedor|conversacion|canjeId|''id''|token|huella|marca)'
  UNION ALL SELECT '49.6', 'Permisos cerrados: ninguna tabla ni secuencia de Mood Manager es de anon, authenticated ni service_role, y ninguna función de Mood Manager es de service_role',
         NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace, (SELECT rolname AS r FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')) rr
                      WHERE s.nspname = 'public' AND c.relkind IN ('r', 'S')
                        AND c.relname ~ '^(mm_|canjes$|canje_versiones|canje_configuracion|autorizaciones$|comercial_usuarios|rubros_marca|cotizacion_historial|stock_precios_historial)'
                        AND (CASE WHEN c.relkind = 'S' THEN has_sequence_privilege(r, c.oid, 'USAGE,SELECT,UPDATE')
                                  ELSE has_table_privilege(r, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') END))
         AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace, (SELECT rolname AS r FROM pg_roles WHERE rolname = 'service_role') rr
                          WHERE s.nspname = 'public'
                            AND p.proname ~ '^(mm_|canje_configuracion|canjes_|autorizacion|stock_precios_historial|stock__precio_historial|comercial_usuario|rubro|venta_items__foto|stock__estado_usado)'
                            AND has_function_privilege(rr.r, p.oid, 'EXECUTE'))
) c ORDER BY id;

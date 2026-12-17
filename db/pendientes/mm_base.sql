-- ============================================================================
--  mm_base — Mood Manager ↔ CRM, bloque A: identidad comercial (C1), entrada del servidor (C3, lado base)
--            y registro de operaciones con reconciliación (C4)
--
--  PENDIENTE DE CORRER (script 44). Contrato: docs del repo bot-comercial-iphone-mood,
--  docs/fase2-crm/CONTRATO_INTEGRACION_0.3.0.md (versión 1.2, §3, §4.2, §7). Idempotente: se puede correr de nuevo.
--  Correrlo con el rol postgres (SQL Editor de Supabase). NO toca ninguna tabla existente.
--
--  QUÉ CREA
--    · mm_config: el hash del secreto que el servidor del CRM (api/_mm.js) le manda a la base. Sin hash cargado,
--      todo queda CERRADO. El secreto se genera acá con mm_generar_secreto() y se muestra una sola vez.
--    · comercial_usuarios (+ historial): quién es quién para Mood Manager. La BASE decide el rol y las marcas;
--      Mood Manager solo dice "soy U-…" (su ID interno). Alta y cambios: solo admins (CRM web) o el SQL Editor.
--    · mm_conversaciones: cada chat (referencia opaca que arma Mood Manager) queda atado a UNA marca.
--    · mm_operaciones: el registro durable de toda escritura incierta, clave (actor, operacion_id). La clave
--      NUNCA se borra; después de 90 días se puede depurar solo el resultado (queda la lápida).
--    · Funciones de entrada (las llama api/_mm.js con la clave pública + el secreto): mm_identidad y
--      mm_operacion_reconciliar. Las escrituras comerciales vienen en los scripts siguientes y usan los ayudantes
--      de este (mm__entrada, mm__actor, mm__operacion_admitir, mm__operacion_terminar).
--
--  CÓMO ENTRA MOOD MANAGER (ajuste al contrato 1.2 §2/§4.2, propuesto para la 1.3)
--    El contrato decía "EXECUTE solo para el rol mm_integracion". En este CRM las funciones de Vercel no tienen la
--    clave service_role ni el secreto JWT (y no deben tenerlos): llaman a la base con la clave pública (rol anon)
--    más un secreto propio que la base verifica por hash, igual que presupuesto_bot_crear (script 13) y la
--    ventanilla de los agentes (script 26). Por eso las funciones mm_* de entrada:
--      · se otorgan SOLO a anon (ni PUBLIC, ni authenticated: un usuario logueado del CRM web no las llama);
--      · lo primero que hacen es verificar el secreto (mm__entrada) y rechazar GET (el secreto nunca en una URL);
--      · las escrituras rechazan además una transacción de solo lectura.
--    Los ayudantes mm__* no los ejecuta nadie más que el dueño.
--
--  REGLAS DE C4 (contrato §7.2, texto acordado con Codex)
--    · Escritura: el PRIMER paso después de identificar al actor es
--        INSERT INTO mm_operaciones (…, 'en_curso') ON CONFLICT DO NOTHING
--      Si no insertó: descartada → 409 OPERACION_DESCARTADA; otra huella → 409 OPERACION_CAMBIADA; en curso →
--      409 OPERACION_EN_CURSO; hecha → el resultado guardado (después de volver a controlar permisos); lápida →
--      409 OPERACION_VENCIDA. Si insertó: hace el trabajo y deja 'hecha' + resultado EN LA MISMA TRANSACCIÓN
--      (también los rechazos definitivos: se devuelven, no se tiran como error, para que queden guardados).
--    · Reconciliación (POST): INSERT … 'descartada' ON CONFLICT DO NOTHING. Si insertó: no_existe (desde ahora nada
--      se ejecuta con ese id). Si no: el estado de la fila. Nunca un SELECT previo para decidir que el id está libre.
--    · Permisos en cada paso (§7.3): también al devolver un resultado guardado o una lápida.
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'Correr este archivo con el rol postgres (SQL Editor de Supabase): % no saltea RLS', current_user;
  END IF;
  IF to_regprocedure('extensions.digest(text, text)') IS NULL OR to_regprocedure('extensions.gen_random_bytes(integer)') IS NULL THEN
    RAISE EXCEPTION 'Falta pgcrypto en el esquema extensions (Supabase lo trae)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION 'Faltan los roles anon y authenticated de Supabase';
  END IF;
  IF to_regclass('public.usuarios_autorizados') IS NULL OR to_regprocedure('public.is_authorized_user()') IS NULL THEN
    RAISE EXCEPTION 'Falta usuarios_autorizados / is_authorized_user() (migración de RLS)';
  END IF;
  IF to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'Falta auth.users (Supabase Auth): el vínculo con el CRM web es por el id de la cuenta';
  END IF;
END $$;

-- ── 1 · Secreto del servidor del CRM ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mm_config (
  clave      TEXT PRIMARY KEY,
  valor      TEXT NOT NULL,
  cambiado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT mm_config_clave_ck CHECK (clave IN ('rpc_secret_sha256', 'rpc_secret_sha256_siguiente')),
  CONSTRAINT mm_config_hash_ck  CHECK (valor ~ '^[0-9a-f]{64}$')
);
ALTER TABLE public.mm_config ENABLE ROW LEVEL SECURITY;          -- sin políticas: nadie la lee por la API
REVOKE ALL ON public.mm_config FROM PUBLIC, anon, authenticated;

-- ¿El secreto coincide con alguno de los dos hashes (el vigente o el de una rotación en curso)? Corto = no.
CREATE OR REPLACE FUNCTION public.mm__secreto_ok(p_secreto TEXT) RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_h TEXT;
BEGIN
  IF p_secreto IS NULL OR length(p_secreto) < 32 OR length(p_secreto) > 200 THEN RETURN FALSE; END IF;
  v_h := encode(extensions.digest(p_secreto, 'sha256'), 'hex');
  RETURN EXISTS (SELECT 1 FROM public.mm_config WHERE clave IN ('rpc_secret_sha256', 'rpc_secret_sha256_siguiente') AND valor = v_h);
END $$;

-- Puerta de toda función de entrada. Nunca por GET/HEAD (PostgREST pondría el secreto en la URL); una escritura
-- tampoco en una transacción de solo lectura.
CREATE OR REPLACE FUNCTION public.mm__entrada(p_secreto TEXT, p_escritura BOOLEAN) RETURNS VOID
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF upper(COALESCE(current_setting('request.method', true), '')) IN ('GET', 'HEAD') THEN
    RAISE EXCEPTION 'METODO_NO_PERMITIDO';
  END IF;
  IF public.mm__secreto_ok(p_secreto) IS NOT TRUE THEN RAISE EXCEPTION 'no autorizado'; END IF;
  IF p_escritura AND current_setting('transaction_read_only') = 'on' THEN RAISE EXCEPTION 'METODO_NO_PERMITIDO'; END IF;
END $$;

-- Genera un secreto nuevo, guarda SOLO su hash y lo devuelve UNA vez (para pegarlo en Vercel como MM_RPC_SECRET).
-- p_rotacion = true lo guarda como "siguiente" (el viejo sigue valiendo hasta mm_rotacion_terminar()).
CREATE OR REPLACE FUNCTION public.mm_generar_secreto(p_rotacion BOOLEAN DEFAULT false) RETURNS TEXT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_s TEXT := encode(extensions.gen_random_bytes(32), 'hex');
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('mm_config_secreto'));
  INSERT INTO public.mm_config (clave, valor) VALUES (CASE WHEN p_rotacion THEN 'rpc_secret_sha256_siguiente' ELSE 'rpc_secret_sha256' END,
                                                      encode(extensions.digest(v_s, 'sha256'), 'hex'))
  ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, cambiado_en = now();
  RETURN v_s;
END $$;

CREATE OR REPLACE FUNCTION public.mm_rotacion_terminar() RETURNS VOID
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('mm_config_secreto'));
  SELECT valor INTO v FROM public.mm_config WHERE clave = 'rpc_secret_sha256_siguiente';
  IF v IS NULL THEN RAISE EXCEPTION 'No hay una rotación en curso'; END IF;
  INSERT INTO public.mm_config (clave, valor) VALUES ('rpc_secret_sha256', v)
  ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, cambiado_en = now();
  DELETE FROM public.mm_config WHERE clave = 'rpc_secret_sha256_siguiente';
END $$;

-- ── 2 · Identidad comercial (C1) ─────────────────────────────────────────────
-- Marcas: los mismos códigos que usa Mood Manager ('im' = iPhone Mood, 'parfum' = iM Parfum).
CREATE TABLE IF NOT EXISTS public.comercial_usuarios (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mm_usuario_id   TEXT NOT NULL UNIQUE,              -- el ID interno U-… de Mood Manager (nunca el nombre de usuario)
  nombre          TEXT NOT NULL,                      -- cómo se muestra (vendedor del presupuesto, quién autorizó)
  persona_id      UUID NULL,                          -- la persona del CRM, si corresponde
  auth_user_id    UUID NULL UNIQUE,                   -- su cuenta del CRM web (auth.users.id = sub del JWT): EL vínculo
  auth_email      TEXT NULL,                          -- el correo de esa cuenta al vincularla (solo para mostrar)
  rol             TEXT NOT NULL,
  marcas          TEXT[] NOT NULL,
  activo          BOOLEAN NOT NULL DEFAULT true,
  creado_por      TEXT NOT NULL,
  creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_por TEXT NOT NULL,
  actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT comercial_usuarios_mm_ck     CHECK (mm_usuario_id ~ '^U-[0-9a-f]{16}$'),
  CONSTRAINT comercial_usuarios_nombre_ck CHECK (length(btrim(nombre)) BETWEEN 1 AND 60),
  CONSTRAINT comercial_usuarios_rol_ck    CHECK (rol IN ('admin', 'vendedor')),
  CONSTRAINT comercial_usuarios_marcas_ck CHECK (cardinality(marcas) BETWEEN 1 AND 2 AND marcas <@ ARRAY['im', 'parfum']::TEXT[]),
  CONSTRAINT comercial_usuarios_email_ck  CHECK (auth_email IS NULL OR auth_email = lower(btrim(auth_email))),
  CONSTRAINT comercial_usuarios_auth_ck   CHECK ((auth_user_id IS NULL) = (auth_email IS NULL))
);
-- Actualización de una base donde ya corrió una versión anterior de este script (vínculo por correo, sin auth_user_id):
-- se agrega la columna, se completa por el correo (una sola cuenta por correo) y recién después se exige el par.
ALTER TABLE public.comercial_usuarios ADD COLUMN IF NOT EXISTS auth_user_id UUID NULL;
ALTER TABLE public.comercial_usuarios DROP CONSTRAINT IF EXISTS comercial_usuarios_auth_email_key;
CREATE UNIQUE INDEX IF NOT EXISTS comercial_usuarios_auth_user_id_key ON public.comercial_usuarios (auth_user_id);
DO $$
DECLARE v_amb INTEGER; v_sin INTEGER;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'comercial_usuarios_auth_ck') THEN
    SELECT count(*) INTO v_amb FROM public.comercial_usuarios c
     WHERE c.auth_user_id IS NULL AND c.auth_email IS NOT NULL AND (SELECT count(*) FROM auth.users a WHERE lower(a.email) = c.auth_email) > 1;
    IF v_amb > 0 THEN RAISE EXCEPTION 'Hay % usuario(s) comerciales cuyo correo corresponde a MÁS de una cuenta del CRM web: vincularlos a mano antes de seguir.', v_amb; END IF;
    UPDATE public.comercial_usuarios c SET auth_user_id = a.id, actualizado_por = 'script 44 (vínculo por id)', actualizado_en = now()
      FROM auth.users a WHERE c.auth_user_id IS NULL AND c.auth_email IS NOT NULL AND lower(a.email) = c.auth_email;
    SELECT count(*) INTO v_sin FROM public.comercial_usuarios WHERE (auth_user_id IS NULL) <> (auth_email IS NULL);
    IF v_sin > 0 THEN RAISE EXCEPTION 'Hay % usuario(s) comerciales con un correo que no tiene cuenta del CRM web: corregirlos antes de seguir.', v_sin; END IF;
    ALTER TABLE public.comercial_usuarios ADD CONSTRAINT comercial_usuarios_auth_ck CHECK ((auth_user_id IS NULL) = (auth_email IS NULL));
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.comercial_usuarios_historial (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id  BIGINT NOT NULL REFERENCES public.comercial_usuarios(id),
  accion      TEXT NOT NULL CHECK (accion IN ('alta', 'cambio')),
  antes       JSONB NULL,
  despues     JSONB NOT NULL,
  por         TEXT NOT NULL,
  en          TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.comercial_usuarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comercial_usuarios_historial ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.comercial_usuarios, public.comercial_usuarios_historial FROM PUBLIC, anon, authenticated;

-- Todo alta o cambio deja historial; nada se borra (se desactiva).
CREATE OR REPLACE FUNCTION public.comercial_usuarios__historial() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  f_a JSONB; f_d JSONB;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Los usuarios comerciales no se borran: se desactivan (activo = false)'; END IF;
  f_d := jsonb_build_object('mm_usuario_id', NEW.mm_usuario_id, 'nombre', NEW.nombre, 'persona_id', NEW.persona_id, 'auth_user_id', NEW.auth_user_id, 'auth_email', NEW.auth_email,
                            'rol', NEW.rol, 'marcas', to_jsonb(NEW.marcas), 'activo', NEW.activo);
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.comercial_usuarios_historial (usuario_id, accion, antes, despues, por) VALUES (NEW.id, 'alta', NULL, f_d, NEW.creado_por);
  ELSE
    IF NEW.mm_usuario_id IS DISTINCT FROM OLD.mm_usuario_id THEN RAISE EXCEPTION 'El ID de Mood Manager de un usuario no se cambia: dar de alta otro'; END IF;
    f_a := jsonb_build_object('mm_usuario_id', OLD.mm_usuario_id, 'nombre', OLD.nombre, 'persona_id', OLD.persona_id, 'auth_user_id', OLD.auth_user_id, 'auth_email', OLD.auth_email,
                              'rol', OLD.rol, 'marcas', to_jsonb(OLD.marcas), 'activo', OLD.activo);
    IF f_a IS DISTINCT FROM f_d THEN
      INSERT INTO public.comercial_usuarios_historial (usuario_id, accion, antes, despues, por) VALUES (NEW.id, 'cambio', f_a, f_d, NEW.actualizado_por);
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS comercial_usuarios_historial_tg ON public.comercial_usuarios;
CREATE TRIGGER comercial_usuarios_historial_tg AFTER INSERT OR UPDATE ON public.comercial_usuarios
  FOR EACH ROW EXECUTE FUNCTION public.comercial_usuarios__historial();
DROP TRIGGER IF EXISTS comercial_usuarios_no_borrar_tg ON public.comercial_usuarios;
CREATE TRIGGER comercial_usuarios_no_borrar_tg BEFORE DELETE ON public.comercial_usuarios
  FOR EACH ROW EXECUTE FUNCTION public.comercial_usuarios__historial();

-- El admin comercial que llama desde el CRM web: por el id ESTABLE de su cuenta (sub del JWT), nunca solo por el correo
-- (una cuenta reemplazada que recibe el mismo correo es otra persona y no hereda nada). Lo toma FOR SHARE: una baja o un
-- cambio de rol simultáneo espera, y si se confirmó antes, la fila ya no cumple y no hay permiso (sin ventana entre el
-- control y el efecto). Sin admin: NO_AUTORIZADO.
CREATE OR REPLACE FUNCTION public.mm__admin_web(p_marca TEXT DEFAULT NULL) RETURNS public.comercial_usuarios
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_sub TEXT := COALESCE(auth.jwt() ->> 'sub', '');
  u public.comercial_usuarios;
BEGIN
  IF v_sub !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'NO_AUTORIZADO'; END IF;
  -- El mismo control que is_authorized_user() (usuarios_autorizados por el correo del JWT), pero con la fila BLOQUEADA:
  -- una baja general del CRM web en curso espera, y una confirmada antes frena (revisión de Codex, ronda 17).
  PERFORM 1 FROM public.usuarios_autorizados WHERE email = (auth.jwt() ->> 'email') AND activo = true FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NO_AUTORIZADO'; END IF;
  SELECT * INTO u FROM public.comercial_usuarios
   WHERE auth_user_id = v_sub::uuid AND activo AND rol = 'admin' AND (p_marca IS NULL OR p_marca = ANY (marcas))
   FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NO_AUTORIZADO'; END IF;
  RETURN u;
END $$;

-- El mismo control, SIN bloquear nada: lo primero que hace la pantalla de usuarios, para que alguien que no es admin no
-- llegue a tomar (ni a esperar) el bloqueo de un perfil ajeno (revisión de Codex, ronda 18). Después se repite bloqueado.
CREATE OR REPLACE FUNCTION public.mm__admin_web_previo() RETURNS VOID
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_sub TEXT := COALESCE(auth.jwt() ->> 'sub', '');
BEGIN
  IF v_sub !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR NOT EXISTS (SELECT 1 FROM public.usuarios_autorizados WHERE email = (auth.jwt() ->> 'email') AND activo = true)
     OR NOT EXISTS (SELECT 1 FROM public.comercial_usuarios WHERE auth_user_id = v_sub::uuid AND activo AND rol = 'admin') THEN
    RAISE EXCEPTION 'NO_AUTORIZADO';
  END IF;
END $$;

-- Alta o cambio desde el CRM web: solo un admin comercial activo. p_auth_email: el correo de una cuenta EXISTENTE del CRM
-- web (se vincula su id; si la cuenta se reemplaza, hay que volver a vincularla). Devuelve el id.
-- La carga inicial (Angel, Franco y Lautaro) la hace Franco desde el SQL Editor con un INSERT por fila (ver el final).
CREATE OR REPLACE FUNCTION public.comercial_usuario_guardar(
  p_mm_usuario_id TEXT, p_nombre TEXT, p_rol TEXT, p_marcas TEXT[], p_activo BOOLEAN, p_auth_email TEXT DEFAULT NULL
) RETURNS BIGINT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  yo public.comercial_usuarios;
  v_por TEXT;
  v_email TEXT := NULLIF(lower(btrim(COALESCE(p_auth_email, ''))), '');
  v_sub TEXT := COALESCE(auth.jwt() ->> 'sub', '');
  v_auth UUID;
  v_n INTEGER;
  v_id BIGINT;
BEGIN
  -- 1) Control previo sin bloqueos: quien no es admin se va sin tocar ninguna fila (ronda 18).
  -- 2) Un turno a la vez para esta pantalla (bloqueo de transacción, no de filas): dos admins nunca se cruzan (ronda 17).
  -- 3) El control de admin otra vez, YA con su autorización general y su perfil bloqueados: una baja confirmada mientras
  --    esperaba el turno frena acá, antes de tocar el perfil de destino (ronda 19).
  -- 4) Recién entonces, el perfil de destino.
  PERFORM public.mm__admin_web_previo();
  PERFORM pg_advisory_xact_lock(hashtext('mm.comercial_usuario_guardar'));
  yo := public.mm__admin_web(NULL);
  PERFORM 1 FROM public.comercial_usuarios WHERE mm_usuario_id = p_mm_usuario_id FOR UPDATE;
  v_por := COALESCE(yo.auth_email, yo.mm_usuario_id);
  IF v_email IS NOT NULL THEN
    SELECT count(*), min(id::text)::uuid INTO v_n, v_auth FROM auth.users WHERE lower(email) = v_email;
    IF v_n = 0 THEN RAISE EXCEPTION 'CUENTA_WEB_INEXISTENTE'; END IF;
    IF v_n > 1 THEN RAISE EXCEPTION 'CUENTA_WEB_AMBIGUA'; END IF;
  END IF;
  INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, auth_user_id, auth_email, rol, marcas, activo, creado_por, actualizado_por)
  VALUES (p_mm_usuario_id, btrim(p_nombre), v_auth, v_email, p_rol, p_marcas, COALESCE(p_activo, true), v_por, v_por)
  ON CONFLICT (mm_usuario_id) DO UPDATE SET
    nombre = EXCLUDED.nombre, auth_user_id = EXCLUDED.auth_user_id, auth_email = EXCLUDED.auth_email, rol = EXCLUDED.rol,
    marcas = EXCLUDED.marcas, activo = EXCLUDED.activo, actualizado_por = v_por, actualizado_en = now()
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- El actor de un pedido de Mood Manager: SOLO { "mm_usuario_id": "U-…" }. Un rol, una marca o cualquier otra clave
-- que mande el pedido se rechaza (CAMPO_NO_PERMITIDO): el rol y las marcas salen de esta tabla, nunca del pedido.
-- Sin fila: ACTOR_DESCONOCIDO. Desactivado: NO_AUTORIZADO. p_bloquear: lo toma FOR SHARE, así un cambio de rol o una baja
-- simultánea espera a que termine el pedido (y el siguiente ya lo ve). Todas las funciones de entrada lo piden bloqueado,
-- también las lecturas: el perfil que autoriza es el mismo que rige hasta la respuesta (revisión de Codex, ronda 16).
CREATE OR REPLACE FUNCTION public.mm__actor(p_actor JSONB, p_bloquear BOOLEAN) RETURNS public.comercial_usuarios
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE u public.comercial_usuarios;
BEGIN
  IF p_actor IS NULL OR jsonb_typeof(p_actor) <> 'object' THEN RAISE EXCEPTION 'ACTOR_DESCONOCIDO'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_actor) k WHERE k <> 'mm_usuario_id') THEN RAISE EXCEPTION 'CAMPO_NO_PERMITIDO'; END IF;
  IF jsonb_typeof(p_actor -> 'mm_usuario_id') IS DISTINCT FROM 'string' OR (p_actor ->> 'mm_usuario_id') !~ '^U-[0-9a-f]{16}$' THEN
    RAISE EXCEPTION 'ACTOR_DESCONOCIDO';
  END IF;
  IF p_bloquear THEN
    SELECT * INTO u FROM public.comercial_usuarios WHERE mm_usuario_id = p_actor ->> 'mm_usuario_id' FOR SHARE;
  ELSE
    SELECT * INTO u FROM public.comercial_usuarios WHERE mm_usuario_id = p_actor ->> 'mm_usuario_id';
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACTOR_DESCONOCIDO'; END IF;
  IF NOT u.activo THEN RAISE EXCEPTION 'NO_AUTORIZADO'; END IF;
  RETURN u;
END $$;

-- Marca de un negocio declarado. El negocio declarado NO concede acceso por sí solo: se cruza con las marcas del actor
-- y con la marca de los objetos (chat, canje, presupuesto).
CREATE OR REPLACE FUNCTION public.mm__marca(p_negocio TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN p_negocio IN ('im', 'parfum') THEN p_negocio END
$$;

-- ¿Puede este rol hacer este tipo de operación? (contrato §3: resolver autorizaciones es solo de admins)
CREATE OR REPLACE FUNCTION public.mm__permite(p_rol TEXT, p_tipo TEXT) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN p_rol = 'admin' THEN p_tipo IN ('canje_registrar', 'canje_revalorar', 'presupuesto_crear', 'presupuesto_enviar', 'autorizacion_resolver')
    WHEN p_rol = 'vendedor' THEN p_tipo IN ('canje_registrar', 'canje_revalorar', 'presupuesto_crear', 'presupuesto_enviar')
    ELSE false END
$$;

-- ── 3 · Conversaciones: cada referencia opaca de chat, atada a una marca ─────
-- Mood Manager manda una referencia opaca (hash con sal, nunca el id de Meta). La primera vez que aparece queda
-- atada a la marca con la que vino; un pedido posterior de otra marca con esa referencia se rechaza.
CREATE TABLE IF NOT EXISTS public.mm_conversaciones (
  ref       TEXT PRIMARY KEY,
  marca     TEXT NOT NULL,
  canal     TEXT NOT NULL,
  creada_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT mm_conversaciones_ref_ck   CHECK (ref ~ '^c1_[0-9a-f]{64}$'),
  CONSTRAINT mm_conversaciones_marca_ck CHECK (marca IN ('im', 'parfum')),
  CONSTRAINT mm_conversaciones_canal_ck CHECK (canal IN ('whatsapp', 'instagram'))
);
ALTER TABLE public.mm_conversaciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mm_conversaciones FROM PUBLIC, anon, authenticated;

-- Devuelve NULL si la conversación es válida para esa marca (y la registra si es nueva) o el código del rechazo.
CREATE OR REPLACE FUNCTION public.mm__conversacion(p_ref TEXT, p_canal TEXT, p_marca TEXT) RETURNS TEXT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c public.mm_conversaciones;
BEGIN
  IF p_ref IS NULL OR p_ref !~ '^c1_[0-9a-f]{64}$' OR p_canal IS NULL OR p_canal NOT IN ('whatsapp', 'instagram') OR p_marca IS NULL THEN
    RETURN 'DATOS_INVALIDOS';
  END IF;
  INSERT INTO public.mm_conversaciones (ref, marca, canal) VALUES (p_ref, p_marca, p_canal) ON CONFLICT (ref) DO NOTHING;
  SELECT * INTO c FROM public.mm_conversaciones WHERE ref = p_ref;
  IF c.marca <> p_marca THEN RETURN 'MARCA_INCORRECTA'; END IF;
  IF c.canal <> p_canal THEN RETURN 'DATOS_INVALIDOS'; END IF;
  RETURN NULL;
END $$;

-- ── 4 · Registro de operaciones (C4) ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mm_operaciones (
  actor_id         BIGINT NOT NULL REFERENCES public.comercial_usuarios(id),
  operacion_id     UUID NOT NULL,
  estado           TEXT NOT NULL,
  huella           TEXT NULL,                 -- negocio + método + ruta + cuerpo canónico (sha256); NULL en un descarte
  tipo             TEXT NULL,
  marca            TEXT NULL,
  objeto_tipo      TEXT NULL,                 -- lo mínimo para volver a controlar permisos sobre una lápida
  objeto_id        TEXT NULL,
  conversacion_ref TEXT NULL,
  resultado_status INTEGER NULL,
  resultado        JSONB NULL,
  depurada         BOOLEAN NOT NULL DEFAULT false,
  creada_en        TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizada_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (actor_id, operacion_id),
  CONSTRAINT mm_operaciones_estado_ck CHECK (estado IN ('en_curso', 'hecha', 'descartada')),
  CONSTRAINT mm_operaciones_huella_ck CHECK ((estado = 'descartada') = (huella IS NULL) AND (huella IS NULL OR huella ~ '^[0-9a-f]{64}$')),
  CONSTRAINT mm_operaciones_tipo_ck   CHECK (tipo IS NULL OR tipo IN ('canje_registrar', 'canje_revalorar', 'presupuesto_crear', 'presupuesto_enviar', 'autorizacion_resolver')),
  CONSTRAINT mm_operaciones_marca_ck  CHECK (marca IS NULL OR marca IN ('im', 'parfum')),
  CONSTRAINT mm_operaciones_res_ck    CHECK (estado <> 'hecha' OR depurada OR (resultado IS NOT NULL AND resultado_status BETWEEN 200 AND 599)),
  CONSTRAINT mm_operaciones_dep_ck    CHECK (NOT depurada OR (estado <> 'en_curso' AND resultado IS NULL))
);
ALTER TABLE public.mm_operaciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mm_operaciones FROM PUBLIC, anon, authenticated;

-- La clave de una operación nunca se borra (ni siquiera el dueño por error): sin esto, un pedido tardío podría
-- volver a reclamar un id usado.
CREATE OR REPLACE FUNCTION public.mm_operaciones__no_borrar() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN RAISE EXCEPTION 'Las operaciones de Mood Manager no se borran (contrato §7.2): se depura solo el resultado'; END $$;
DROP TRIGGER IF EXISTS mm_operaciones_no_borrar_tg ON public.mm_operaciones;
CREATE TRIGGER mm_operaciones_no_borrar_tg BEFORE DELETE ON public.mm_operaciones FOR EACH ROW EXECUTE FUNCTION public.mm_operaciones__no_borrar();
DROP TRIGGER IF EXISTS mm_operaciones_no_vaciar_tg ON public.mm_operaciones;
CREATE TRIGGER mm_operaciones_no_vaciar_tg BEFORE TRUNCATE ON public.mm_operaciones FOR EACH STATEMENT EXECUTE FUNCTION public.mm_operaciones__no_borrar();

-- Huella canónica de un pedido. jsonb ya normaliza el orden de las claves y los espacios.
CREATE OR REPLACE FUNCTION public.mm__huella(p_negocio TEXT, p_metodo TEXT, p_ruta TEXT, p_cuerpo JSONB) RETURNS TEXT
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT encode(extensions.digest(jsonb_build_object('n', p_negocio, 'm', p_metodo, 'r', p_ruta, 'c', COALESCE(p_cuerpo, 'null'::jsonb))::text, 'sha256'), 'hex')
$$;

-- Respuesta de error con el mismo formato en todos lados (§9). Siempre lleva operacionId si se conoce.
CREATE OR REPLACE FUNCTION public.mm__error(p_status INTEGER, p_codigo TEXT, p_texto TEXT, p_operacion_id UUID DEFAULT NULL, p_extra JSONB DEFAULT NULL) RETURNS JSONB
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('status', p_status,
           'cuerpo', COALESCE(p_extra, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('ok', false, 'codigo', p_codigo, 'error', p_texto, 'operacionId', p_operacion_id)))
$$;

-- Alcance VIGENTE sobre el objeto de una operación (canje, presupuesto…). Lo completa el script de cada objeto (el 45 para
-- canjes): un vendedor no recupera el resultado ni el estado de una operación sobre un canje que hoy no es suyo, aunque la
-- operación la haya hecho él cuando era admin. Se crea solo si todavía no existe: volver a correr este script no pisa la
-- versión de los scripts siguientes.
DO $$
BEGIN
  IF to_regprocedure('public.mm__objeto_visible(public.comercial_usuarios, text, text, text)') IS NULL THEN
    EXECUTE $f$CREATE FUNCTION public.mm__objeto_visible(u public.comercial_usuarios, p_objeto_tipo TEXT, p_objeto_id TEXT, p_conversacion_ref TEXT)
      RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS 'SELECT p_objeto_tipo IS NULL'$f$;
  END IF;
END $$;

-- ¿El actor puede ver/usar el resultado de esta fila? (§7.3: identidad activa ya controlada por mm__actor; marca vigente;
-- rol vigente para ese tipo de operación; alcance vigente sobre su objeto). Lo que no pasa no revela nada.
CREATE OR REPLACE FUNCTION public.mm__operacion_visible(u public.comercial_usuarios, o public.mm_operaciones) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (o.marca IS NULL OR o.marca = ANY (u.marcas)) AND (o.tipo IS NULL OR public.mm__permite(u.rol, o.tipo))
     AND public.mm__objeto_visible(u, o.objeto_tipo, o.objeto_id, o.conversacion_ref)
$$;

-- PRIMER PASO de toda escritura. Devuelve NULL si la operación quedó admitida (el que llama hace el trabajo y termina con
-- mm__operacion_terminar en la misma transacción) o la respuesta que hay que devolver sin hacer nada.
CREATE OR REPLACE FUNCTION public.mm__operacion_admitir(
  u public.comercial_usuarios, p_operacion_id UUID, p_huella TEXT, p_tipo TEXT, p_marca TEXT
) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_ins INTEGER;
  o public.mm_operaciones;
BEGIN
  IF p_operacion_id IS NULL THEN RETURN public.mm__error(400, 'SIN_OPERACION', 'Falta el identificador de la operación.'); END IF;
  -- El rol se controla ANTES de registrar nada (bloque C: un vendedor no resuelve autorizaciones). Sin esto, una operación
  -- NUEVA de un tipo que el rol no puede hacer quedaba admitida: solo la repetición pasaba por mm__operacion_visible.
  -- Una operación que YA existe sigue el camino de siempre (fuera del alcance vigente: OPERACION_AJENA, sin decir nada).
  IF p_tipo IS NOT NULL AND NOT public.mm__permite(u.rol, p_tipo)
     AND NOT EXISTS (SELECT 1 FROM public.mm_operaciones WHERE actor_id = u.id AND operacion_id = p_operacion_id) THEN
    RETURN public.mm__error(403, 'NO_AUTORIZADO', 'Tu usuario no puede hacer esto.', p_operacion_id);   -- con su id: /api/mm lo exige en una escritura
  END IF;
  INSERT INTO public.mm_operaciones (actor_id, operacion_id, estado, huella, tipo, marca)
  VALUES (u.id, p_operacion_id, 'en_curso', p_huella, p_tipo, p_marca)
  ON CONFLICT (actor_id, operacion_id) DO NOTHING;
  GET DIAGNOSTICS v_ins = ROW_COUNT;
  IF v_ins = 1 THEN RETURN NULL; END IF;

  SELECT * INTO o FROM public.mm_operaciones WHERE actor_id = u.id AND operacion_id = p_operacion_id;
  -- Primero el alcance VIGENTE (marca declarada, marcas y rol del actor, objeto): fuera de él no se dice nada, ni siquiera
  -- que fue descartada (revisión de Codex, ronda 17).
  IF NOT public.mm__operacion_visible(u, o) OR o.marca IS DISTINCT FROM p_marca THEN
    RETURN public.mm__error(404, 'OPERACION_AJENA', 'Esa operación no es de este negocio.', p_operacion_id);
  END IF;
  IF o.estado = 'descartada' THEN
    RETURN public.mm__error(409, 'OPERACION_DESCARTADA', 'Esa operación se dio por no hecha: hacé un pedido nuevo.', p_operacion_id);
  END IF;
  IF o.huella IS DISTINCT FROM p_huella THEN
    RETURN public.mm__error(409, 'OPERACION_CAMBIADA', 'Esa operación ya se hizo con otros datos.', p_operacion_id);
  END IF;
  IF o.depurada THEN
    RETURN public.mm__error(409, 'OPERACION_VENCIDA', 'Esa operación se cerró hace tiempo y su resultado ya no está guardado.', p_operacion_id);
  END IF;
  IF o.estado = 'en_curso' THEN
    RETURN public.mm__error(409, 'OPERACION_EN_CURSO', 'Esa operación todavía se está procesando.', p_operacion_id);
  END IF;
  RETURN jsonb_build_object('status', o.resultado_status, 'cuerpo', o.resultado);
END $$;

-- Cierra una operación admitida con su resultado (también un rechazo definitivo) y lo devuelve.
CREATE OR REPLACE FUNCTION public.mm__operacion_terminar(
  u public.comercial_usuarios, p_operacion_id UUID, p_respuesta JSONB,
  p_objeto_tipo TEXT DEFAULT NULL, p_objeto_id TEXT DEFAULT NULL, p_conversacion_ref TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_status INTEGER := (p_respuesta ->> 'status')::INTEGER;
  v_cuerpo JSONB := (p_respuesta -> 'cuerpo') || jsonb_build_object('operacionId', p_operacion_id);
  v_n INTEGER;
BEGIN
  IF v_status IS NULL OR v_status NOT BETWEEN 200 AND 599 OR jsonb_typeof(p_respuesta -> 'cuerpo') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'mm__operacion_terminar: respuesta mal formada';
  END IF;
  UPDATE public.mm_operaciones
     SET estado = 'hecha', resultado_status = v_status, resultado = v_cuerpo,
         objeto_tipo = COALESCE(p_objeto_tipo, objeto_tipo), objeto_id = COALESCE(p_objeto_id, objeto_id),
         conversacion_ref = COALESCE(p_conversacion_ref, conversacion_ref), actualizada_en = now()
   WHERE actor_id = u.id AND operacion_id = p_operacion_id AND estado = 'en_curso';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION 'mm__operacion_terminar: la operación no estaba en curso'; END IF;
  RETURN jsonb_build_object('status', v_status, 'cuerpo', v_cuerpo);
END $$;

-- ── 5 · Funciones de entrada ─────────────────────────────────────────────────
-- Quién soy para el CRM: rol y marcas vigentes (lo que decide la base, no lo que diga Mood Manager).
CREATE OR REPLACE FUNCTION public.mm_identidad(p_secreto TEXT, p_actor JSONB) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE u public.comercial_usuarios;
BEGIN
  PERFORM public.mm__entrada(p_secreto, false);
  u := public.mm__actor(p_actor, true);
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true,
           'usuario', jsonb_build_object('nombre', u.nombre, 'rol', u.rol, 'marcas', to_jsonb(u.marcas))));
END $$;

-- Reconciliación (§7.2), POST, dentro de la marca declarada (p_negocio). 'no_existe' deja el id descartado para siempre
-- EN ESA MARCA. Una marca que el actor no tiene se rechaza ANTES de registrar nada; una fila de otra marca, o cuyo objeto
-- hoy no le corresponde, contesta OPERACION_AJENA sin decir en qué estado está.
CREATE OR REPLACE FUNCTION public.mm_operacion_reconciliar(p_secreto TEXT, p_actor JSONB, p_operacion_id UUID, p_negocio TEXT) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  u public.comercial_usuarios;
  o public.mm_operaciones;
  v_ins INTEGER;
  v_estado TEXT;
  v_marca TEXT := public.mm__marca(p_negocio);
BEGIN
  PERFORM public.mm__entrada(p_secreto, true);
  u := public.mm__actor(p_actor, true);
  IF p_operacion_id IS NULL THEN RETURN public.mm__error(400, 'SIN_OPERACION', 'Falta el identificador de la operación.'); END IF;
  IF v_marca IS NULL THEN RETURN public.mm__error(400, 'DATOS_INVALIDOS', 'Ese negocio no existe.', p_operacion_id); END IF;
  IF NOT v_marca = ANY (u.marcas) THEN RETURN public.mm__error(403, 'MARCA_INCORRECTA', 'No trabajás con esa marca.', p_operacion_id); END IF;
  INSERT INTO public.mm_operaciones (actor_id, operacion_id, estado, marca) VALUES (u.id, p_operacion_id, 'descartada', v_marca)
  ON CONFLICT (actor_id, operacion_id) DO NOTHING;
  GET DIAGNOSTICS v_ins = ROW_COUNT;
  IF v_ins = 1 THEN
    v_estado := 'no_existe';
  ELSE
    SELECT * INTO o FROM public.mm_operaciones WHERE actor_id = u.id AND operacion_id = p_operacion_id;
    IF o.marca IS DISTINCT FROM v_marca OR NOT public.mm__operacion_visible(u, o) THEN
      RETURN public.mm__error(404, 'OPERACION_AJENA', 'Esa operación no es de este negocio.', p_operacion_id);
    ELSIF o.estado = 'descartada' THEN
      v_estado := 'no_existe';
    ELSIF o.estado = 'en_curso' THEN
      v_estado := 'en_curso';
    ELSIF o.depurada THEN
      v_estado := 'vencida';
    ELSE
      v_estado := 'hecha';
    END IF;
  END IF;
  RETURN jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'operacionId', p_operacion_id, 'estado', v_estado));
END $$;

-- Depuración de resultados viejos (cron o SQL Editor; nunca desde Mood Manager). Deja la lápida: la clave, el estado,
-- la huella, el tipo, la marca y el objeto. Devuelve cuántas depuró.
CREATE OR REPLACE FUNCTION public.mm_operaciones_depurar(p_dias INTEGER DEFAULT 90) RETURNS INTEGER
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_n INTEGER;
BEGIN
  IF p_dias IS NULL OR p_dias < 90 THEN RAISE EXCEPTION 'Se conservan al menos 90 días (contrato §7.2)'; END IF;
  UPDATE public.mm_operaciones SET resultado = NULL, resultado_status = NULL, depurada = true, actualizada_en = now()
   WHERE estado = 'hecha' AND NOT depurada AND actualizada_en < now() - make_interval(days => p_dias);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

-- ── 6 · Permisos ─────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.mm__secreto_ok(TEXT)                       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__entrada(TEXT, BOOLEAN)                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_generar_secreto(BOOLEAN)                FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_rotacion_terminar()                     FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.comercial_usuarios__historial()            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.comercial_usuario_guardar(TEXT, TEXT, TEXT, TEXT[], BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__admin_web(TEXT)                         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__admin_web_previo()                      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__objeto_visible(public.comercial_usuarios, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__actor(JSONB, BOOLEAN)                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__marca(TEXT)                            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__permite(TEXT, TEXT)                    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__conversacion(TEXT, TEXT, TEXT)         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_operaciones__no_borrar()                FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__huella(TEXT, TEXT, TEXT, JSONB)        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__error(INTEGER, TEXT, TEXT, UUID, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__operacion_visible(public.comercial_usuarios, public.mm_operaciones) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__operacion_admitir(public.comercial_usuarios, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm__operacion_terminar(public.comercial_usuarios, UUID, JSONB, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_identidad(TEXT, JSONB)                  FROM PUBLIC, anon, authenticated;
-- La versión anterior (sin marca) se reemplaza: nadie debe poder reconciliar sin decir de qué negocio.
DROP FUNCTION IF EXISTS public.mm_operacion_reconciliar(TEXT, JSONB, UUID);
REVOKE ALL ON FUNCTION public.mm_operacion_reconciliar(TEXT, JSONB, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mm_operaciones_depurar(INTEGER)            FROM PUBLIC, anon, authenticated;
-- Entrada de Mood Manager: solo anon (con el secreto). Pantalla de usuarios del CRM web: solo authenticated (y adentro, solo admins).
GRANT EXECUTE ON FUNCTION public.mm_identidad(TEXT, JSONB)                  TO anon;
GRANT EXECUTE ON FUNCTION public.mm_operacion_reconciliar(TEXT, JSONB, UUID, TEXT) TO anon;
GRANT EXECUTE ON FUNCTION public.comercial_usuario_guardar(TEXT, TEXT, TEXT, TEXT[], BOOLEAN, TEXT) TO authenticated;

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
  SELECT '44.1' AS id, 'Existen comercial_usuarios (+ historial), mm_conversaciones, mm_operaciones y mm_config' AS control,
         to_regclass('public.comercial_usuarios') IS NOT NULL AND to_regclass('public.comercial_usuarios_historial') IS NOT NULL
         AND to_regclass('public.mm_conversaciones') IS NOT NULL AND to_regclass('public.mm_operaciones') IS NOT NULL
         AND to_regclass('public.mm_config') IS NOT NULL AS ok
  UNION ALL SELECT '44.2', 'Todas con RLS y sin acceso de anon ni authenticated',
         (SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN ('public.comercial_usuarios'::regclass, 'public.comercial_usuarios_historial'::regclass,
            'public.mm_conversaciones'::regclass, 'public.mm_operaciones'::regclass, 'public.mm_config'::regclass))
         AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['comercial_usuarios', 'comercial_usuarios_historial', 'mm_conversaciones', 'mm_operaciones', 'mm_config']) t,
                                       unnest(ARRAY['anon', 'authenticated']) r
                          WHERE has_table_privilege(r, 'public.' || t, 'SELECT') OR has_table_privilege(r, 'public.' || t, 'INSERT')
                             OR has_table_privilege(r, 'public.' || t, 'UPDATE') OR has_table_privilege(r, 'public.' || t, 'DELETE'))
  UNION ALL SELECT '44.3', 'Las funciones de entrada las ejecuta anon y NO authenticated ni PUBLIC',
         has_function_privilege('anon', 'public.mm_identidad(text, jsonb)', 'EXECUTE')
         AND has_function_privilege('anon', 'public.mm_operacion_reconciliar(text, jsonb, uuid, text)', 'EXECUTE')
         AND NOT has_function_privilege('authenticated', 'public.mm_identidad(text, jsonb)', 'EXECUTE')
         AND NOT has_function_privilege('authenticated', 'public.mm_operacion_reconciliar(text, jsonb, uuid, text)', 'EXECUTE')
         AND to_regprocedure('public.mm_operacion_reconciliar(text, jsonb, uuid)') IS NULL
         AND NOT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                          WHERE p.oid IN ('public.mm_identidad(text, jsonb)'::regprocedure, 'public.mm_operacion_reconciliar(text, jsonb, uuid, text)'::regprocedure)
                            AND a.grantee = 0)
  UNION ALL SELECT '44.4', 'Los ayudantes mm__* y la generación del secreto no los ejecuta anon ni authenticated',
         NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, unnest(ARRAY['anon', 'authenticated']) r
                      WHERE n.nspname = 'public' AND (p.proname LIKE 'mm\_\_%' OR p.proname IN ('mm_generar_secreto', 'mm_rotacion_terminar', 'mm_operaciones_depurar'))
                        AND has_function_privilege(r, p.oid, 'EXECUTE'))
  UNION ALL SELECT '44.5', 'Hay un secreto cargado (si sale ❌: correr SELECT public.mm_generar_secreto(); y pegar el resultado en Vercel como MM_RPC_SECRET)',
         EXISTS (SELECT 1 FROM public.mm_config WHERE clave = 'rpc_secret_sha256')
  UNION ALL SELECT '44.6', 'Hay al menos un admin comercial activo (si sale ❌: falta la carga inicial)',
         EXISTS (SELECT 1 FROM public.comercial_usuarios WHERE activo AND rol = 'admin')
) c ORDER BY id;

-- ── Carga inicial (la hace Franco con Angel, fila por fila; NO se corre sola) ────────────────────────────────
-- Los mm_usuario_id los da Angel desde Mood Manager (Ajustes → Usuarios: el ID interno "U-…", no el nombre).
-- El vínculo con el CRM web es el id de la cuenta (auth.users.id), tomado por el correo en el momento de la carga.
--   INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, auth_user_id, auth_email, rol, marcas, creado_por, actualizado_por)
--   SELECT 'U-0000000000000000', 'Angel', id, lower(email), 'admin', ARRAY['im','parfum'], 'carga inicial', 'carga inicial'
--     FROM auth.users WHERE lower(email) = 'correo-del-crm-web@ejemplo';
--   (sin cuenta del CRM web: VALUES (…, NULL, NULL, …): usa Mood Manager pero no administra desde el CRM web)
--   … Franco: 'admin'; Lautaro: 'vendedor' (con las marcas que correspondan).

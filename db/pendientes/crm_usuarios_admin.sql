-- 50 · Usuarios del CRM: solo los administradores los administran (Mood Manager 0.3.0, decisión 2.1)
--
-- QUÉ CAMBIA
--   Hasta ahora cualquier usuario autorizado del CRM podía dar acceso, desactivar o borrar a otros (políticas del
--   2026-07-01). Decisión de Angel: SOLO los administradores (Angel y Franco) crean, modifican, desactivan o eliminan
--   OTROS usuarios. Los empleados siguen entrando, cargando stock y cambiando precios igual que antes.
--
--   · Columna usuarios_autorizados.es_admin (por defecto false).
--   · public.is_crm_admin(): usuario autorizado, activo y administrador (por el correo del JWT, como is_authorized_user).
--   · Agregar, modificar y borrar usuarios: solo con is_crm_admin() (las políticas de la base; el CRM web solo lo refleja).
--   · Resguardos desde el CRM web (roles anon / authenticated), además de las políticas:
--       - nadie se nombra ni deja de ser administrador desde la web: es_admin se cambia SOLO desde el editor SQL;
--       - un administrador no se modifica, desactiva ni borra a sí mismo, y no toca a otro administrador
--         (así ninguno puede dejar afuera al otro; eso también va por el editor SQL);
--       - un usuario nuevo entra activo y sin ser administrador.
--   · Historial: cada alta, cambio o baja queda en usuarios_autorizados_historial (quién, qué, cuándo). Lo leen los admins.
--
-- PRIMERA INSTALACIÓN
--   Marca como administradores las cuentas del CRM vinculadas a los administradores comerciales activos de Mood Manager
--   (comercial_usuarios con rol 'admin' y cuenta vinculada: hoy Angel y Franco, ver script 44). No lleva correos escritos
--   (el repositorio es público). Si no encuentra ninguno, NO sigue: así nadie queda sin poder administrar usuarios.
--   Para revisar o corregir después (editor SQL):
--     SELECT email, nombre, activo, es_admin FROM public.usuarios_autorizados ORDER BY es_admin DESC, email;
--     UPDATE public.usuarios_autorizados SET es_admin = true  WHERE email = '<correo>';   -- nombrar
--     UPDATE public.usuarios_autorizados SET es_admin = false WHERE email = '<correo>';   -- sacar
--
-- ORDEN: después del 44 (comercial_usuarios) y del 46. Idempotente. No borra ni cambia ningún usuario existente
-- (solo agrega la columna y marca a los administradores).
--
-- VUELTA ATRÁS (editor SQL; vuelve a las políticas del 2026-07-01, no borra datos):
--   DROP TRIGGER IF EXISTS usuarios_autorizados__resguardo ON public.usuarios_autorizados;
--   DROP POLICY IF EXISTS "usuarios_autorizados_insert" ON public.usuarios_autorizados;
--   DROP POLICY IF EXISTS "usuarios_autorizados_update" ON public.usuarios_autorizados;
--   DROP POLICY IF EXISTS "usuarios_autorizados_delete" ON public.usuarios_autorizados;
--   CREATE POLICY "usuarios_autorizados_insert" ON public.usuarios_autorizados FOR INSERT WITH CHECK (public.is_authorized_user());
--   CREATE POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados FOR UPDATE USING (public.is_authorized_user());
--   CREATE POLICY "usuarios_autorizados_delete" ON public.usuarios_autorizados FOR DELETE USING (public.is_authorized_user());

BEGIN;

DO $$ BEGIN
  IF to_regclass('public.usuarios_autorizados') IS NULL OR to_regprocedure('public.is_authorized_user()') IS NULL THEN
    RAISE EXCEPTION 'Falta usuarios_autorizados / is_authorized_user() (migración de RLS).';
  END IF;
  IF to_regclass('public.comercial_usuarios') IS NULL THEN
    RAISE EXCEPTION 'Antes de este script tiene que estar corrido el 44 (comercial_usuarios).';
  END IF;
END $$;

ALTER TABLE public.usuarios_autorizados ADD COLUMN IF NOT EXISTS es_admin BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.is_crm_admin() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.usuarios_autorizados
                  WHERE email = (auth.jwt() ->> 'email') AND activo = true AND es_admin = true)
$$;
REVOKE ALL ON FUNCTION public.is_crm_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_crm_admin() TO authenticated;   -- la usan las políticas (corren como quien llama)

-- Primera instalación: los administradores comerciales vinculados pasan a ser administradores del CRM.
DO $$
DECLARE n INTEGER;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.usuarios_autorizados WHERE es_admin) THEN
    UPDATE public.usuarios_autorizados ua SET es_admin = true
      FROM public.comercial_usuarios cu
     WHERE cu.rol = 'admin' AND cu.activo AND cu.auth_user_id IS NOT NULL AND cu.auth_email IS NOT NULL
       AND lower(btrim(cu.auth_email)) = lower(btrim(ua.email)) AND ua.activo;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN
      RAISE EXCEPTION 'No hay ningún administrador comercial activo con su cuenta del CRM vinculada (script 44/46). Vincular a Angel y Franco y volver a correr: sin un administrador, nadie podría dar acceso.';
    END IF;
  END IF;
END $$;

-- Historial de cambios de usuarios (nunca se borra).
CREATE TABLE IF NOT EXISTS public.usuarios_autorizados_historial (
  id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  accion  TEXT NOT NULL CHECK (accion IN ('alta', 'cambio', 'baja')),
  email   TEXT NOT NULL,
  antes   JSONB NULL,
  despues JSONB NULL,
  por     TEXT NOT NULL,
  en      TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.usuarios_autorizados_historial ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.usuarios_autorizados_historial FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.usuarios_autorizados_historial TO authenticated;
DROP POLICY IF EXISTS "usuarios_historial_admin" ON public.usuarios_autorizados_historial;
CREATE POLICY "usuarios_historial_admin" ON public.usuarios_autorizados_historial FOR SELECT USING (public.is_crm_admin());
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON public.usuarios_autorizados_historial FROM service_role;
  END IF;
END $$;
DO $$
DECLARE s TEXT;
BEGIN
  FOR s IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind = 'S' AND c.relname LIKE 'usuarios_autorizados_historial%' LOOP
    EXECUTE format('REVOKE ALL ON SEQUENCE public.%I FROM PUBLIC, anon, authenticated', s);
  END LOOP;
END $$;

-- Resguardos desde la web + historial. Corre como dueño (SECURITY DEFINER) para poder escribir el historial; las reglas
-- de la web se aplican cuando quien llama es anon o authenticated (PostgREST). El editor SQL (postgres) no tiene resguardos.
CREATE OR REPLACE FUNCTION public.usuarios_autorizados__resguardo() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_web BOOLEAN := session_user IN ('anon', 'authenticated') OR current_setting('role', true) IN ('anon', 'authenticated');
  v_yo  TEXT := lower(btrim(COALESCE(auth.jwt() ->> 'email', '')));
  v_por TEXT := COALESCE(NULLIF(auth.jwt() ->> 'email', ''), session_user::TEXT);
BEGIN
  IF v_web THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.es_admin THEN RAISE EXCEPTION 'USUARIOS_ADMIN_SOLO_SQL: un administrador se nombra desde el editor SQL, no desde la web.'; END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.es_admin IS DISTINCT FROM OLD.es_admin THEN RAISE EXCEPTION 'USUARIOS_ADMIN_SOLO_SQL: un administrador se nombra o se saca desde el editor SQL.'; END IF;
      IF lower(btrim(OLD.email)) = v_yo THEN RAISE EXCEPTION 'USUARIOS_PROPIO: nadie se modifica a sí mismo desde la web.'; END IF;
      IF OLD.es_admin THEN RAISE EXCEPTION 'USUARIOS_OTRO_ADMIN: un administrador no se modifica ni se desactiva desde la web.'; END IF;
    ELSE
      IF lower(btrim(OLD.email)) = v_yo THEN RAISE EXCEPTION 'USUARIOS_PROPIO: nadie se borra a sí mismo desde la web.'; END IF;
      IF OLD.es_admin THEN RAISE EXCEPTION 'USUARIOS_OTRO_ADMIN: un administrador no se borra desde la web.'; END IF;
    END IF;
  END IF;
  INSERT INTO public.usuarios_autorizados_historial (accion, email, antes, despues, por)
  VALUES (CASE TG_OP WHEN 'INSERT' THEN 'alta' WHEN 'UPDATE' THEN 'cambio' ELSE 'baja' END,
          CASE WHEN TG_OP = 'DELETE' THEN OLD.email ELSE NEW.email END,
          CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
          CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END,
          v_por);
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.usuarios_autorizados__resguardo() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS usuarios_autorizados__resguardo ON public.usuarios_autorizados;
CREATE TRIGGER usuarios_autorizados__resguardo BEFORE INSERT OR UPDATE OR DELETE ON public.usuarios_autorizados
  FOR EACH ROW EXECUTE FUNCTION public.usuarios_autorizados__resguardo();

-- Las políticas de escritura: solo administradores. La lectura no cambia (cada uno ve la suya; los autorizados ven la lista).
DROP POLICY IF EXISTS "usuarios_autorizados_insert" ON public.usuarios_autorizados;
DROP POLICY IF EXISTS "usuarios_autorizados_update" ON public.usuarios_autorizados;
DROP POLICY IF EXISTS "usuarios_autorizados_delete" ON public.usuarios_autorizados;
CREATE POLICY "usuarios_autorizados_insert" ON public.usuarios_autorizados FOR INSERT WITH CHECK (public.is_crm_admin());
CREATE POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados FOR UPDATE USING (public.is_crm_admin()) WITH CHECK (public.is_crm_admin());
CREATE POLICY "usuarios_autorizados_delete" ON public.usuarios_autorizados FOR DELETE USING (public.is_crm_admin());
ALTER TABLE public.usuarios_autorizados ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON FUNCTION public.usuarios_autorizados__resguardo() FROM service_role;
  END IF;
END $$;

COMMIT; -- ── Verificación ───────────────────────────────────────────────────────────────────────────────────────

SELECT * FROM (VALUES
  ('50.1', 'Hay al menos un administrador activo del CRM',
   CASE WHEN EXISTS (SELECT 1 FROM public.usuarios_autorizados WHERE es_admin AND activo) THEN '✅' ELSE '❌' END),
  ('50.2', 'Agregar, modificar y borrar usuarios exige is_crm_admin()',
   CASE WHEN (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'usuarios_autorizados'
               AND cmd IN ('INSERT', 'UPDATE', 'DELETE') AND COALESCE(qual, '') || COALESCE(with_check, '') LIKE '%is_crm_admin()%') = 3
         AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'usuarios_autorizados'
               AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL') AND COALESCE(qual, '') || COALESCE(with_check, '') NOT LIKE '%is_crm_admin()%')
        THEN '✅' ELSE '❌' END),
  ('50.3', 'El resguardo (sin autonombrarse admin, sin tocarse a sí mismo ni a otro admin) y el historial están activos',
   CASE WHEN EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'usuarios_autorizados__resguardo' AND tgenabled = 'O')
         AND to_regclass('public.usuarios_autorizados_historial') IS NOT NULL THEN '✅' ELSE '❌' END),
  ('50.4', 'El historial no se puede escribir desde la web ni desde anon',
   CASE WHEN NOT has_table_privilege('authenticated', 'public.usuarios_autorizados_historial', 'INSERT, UPDATE, DELETE')
         AND NOT has_table_privilege('anon', 'public.usuarios_autorizados_historial', 'SELECT, INSERT, UPDATE, DELETE')
        THEN '✅' ELSE '❌' END)
) AS v(id, control, resultado);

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
--       - un usuario nuevo entra sin ser administrador;
--       - y, aunque una función privilegiada escribiera la tabla en nombre de alguien de la web, el resguardo vuelve a
--         exigir que ese alguien sea administrador (no depende solo de las políticas).
--   · Nadie más que el editor SQL escribe la tabla: TRUNCATE, TRIGGER y REFERENCES quedan revocados para la web, y
--     service_role (que saltea las políticas) queda solo con lectura. Ningún endpoint del CRM la escribe.
--   · Historial: cada alta, cambio o baja que SE HIZO queda en usuarios_autorizados_historial (quién, qué, cuándo; se anota
--     después del cambio, así un "insert ... on conflict" que no hizo nada no deja un alta falsa). Lo leen los admins.
--
-- PRIMERA INSTALACIÓN
--   Marca como administradores las cuentas del CRM vinculadas a los administradores comerciales activos de Mood Manager
--   (comercial_usuarios con rol 'admin' y cuenta vinculada: hoy Angel y Franco, ver script 44). No lleva correos escritos
--   (el repositorio es público). Si no encuentra ninguno, NO sigue: así nadie queda sin poder administrar usuarios.
--   El correo tiene que estar escrito igual que el de la cuenta (minúsculas, sin espacios): es como lo compara el CRM.
--   Si hay correos repetidos escritos distinto (mayúsculas, espacios), NO sigue y dice cómo verlos.
--   "Primera instalación" = la columna es_admin todavía no existe. Volver a correr el script nunca vuelve a nombrar a
--   nadie, aunque por SQL se hayan sacado todos los administradores (el control 50.1 lo muestra en ❌).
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
--   DROP TRIGGER IF EXISTS usuarios_autorizados__historial ON public.usuarios_autorizados;
--   (si hace falta devolverle la escritura a service_role: GRANT INSERT, UPDATE, DELETE ON public.usuarios_autorizados TO service_role;)
--   DROP POLICY IF EXISTS "usuarios_autorizados_insert" ON public.usuarios_autorizados;
--   DROP POLICY IF EXISTS "usuarios_autorizados_update" ON public.usuarios_autorizados;
--   DROP POLICY IF EXISTS "usuarios_autorizados_delete" ON public.usuarios_autorizados;
--   CREATE POLICY "usuarios_autorizados_insert" ON public.usuarios_autorizados FOR INSERT WITH CHECK (public.is_authorized_user());
--   CREATE POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados FOR UPDATE USING (public.is_authorized_user());
--   CREATE POLICY "usuarios_autorizados_delete" ON public.usuarios_autorizados FOR DELETE USING (public.is_authorized_user());

BEGIN;
SET LOCAL lock_timeout = '10s';  -- si una tabla está ocupada más de 10 s, se cancela sin cambiar nada (plan, §3)

DO $$ BEGIN
  IF to_regclass('public.usuarios_autorizados') IS NULL OR to_regprocedure('public.is_authorized_user()') IS NULL THEN
    RAISE EXCEPTION 'Falta usuarios_autorizados / is_authorized_user() (migración de RLS).';
  END IF;
  IF to_regclass('public.comercial_usuarios') IS NULL THEN
    RAISE EXCEPTION 'Antes de este script tiene que estar corrido el 44 (comercial_usuarios).';
  END IF;
END $$;



-- Primera instalación (la columna todavía no existe): los administradores comerciales vinculados pasan a ser
-- administradores del CRM. Se compara el correo exacto (como is_authorized_user / is_crm_admin), en minúsculas.
DO $$
DECLARE n INTEGER;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'usuarios_autorizados' AND column_name = 'es_admin') THEN
    SELECT count(*) INTO n FROM (SELECT lower(btrim(email)) FROM public.usuarios_autorizados GROUP BY 1 HAVING count(*) > 1) d;
    IF n > 0 THEN
      RAISE EXCEPTION 'Hay % correo(s) repetidos en usuarios_autorizados escritos distinto (mayúsculas o espacios). Verlos con: SELECT lower(btrim(email)), array_agg(email) FROM public.usuarios_autorizados GROUP BY 1 HAVING count(*) > 1; dejar uno y volver a correr.', n;
    END IF;
    ALTER TABLE public.usuarios_autorizados ADD COLUMN es_admin BOOLEAN NOT NULL DEFAULT false;
    UPDATE public.usuarios_autorizados ua SET es_admin = true
      FROM public.comercial_usuarios cu
     WHERE cu.rol = 'admin' AND cu.activo AND cu.auth_user_id IS NOT NULL AND cu.auth_email IS NOT NULL
       AND ua.email = lower(btrim(cu.auth_email)) AND ua.activo;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN
      RAISE EXCEPTION 'No hay ningún administrador comercial activo con su cuenta del CRM vinculada y el mismo correo (minúsculas, sin espacios) en usuarios_autorizados (script 44/46). Vincular a Angel y Franco y volver a correr: sin un administrador, nadie podría dar acceso.';
    END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.is_crm_admin() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.usuarios_autorizados
                  WHERE email = (auth.jwt() ->> 'email') AND activo = true AND es_admin = true)
$$;
REVOKE ALL ON FUNCTION public.is_crm_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_crm_admin() TO authenticated;   -- la usan las políticas (corren como quien llama)

-- Nadie fuera del editor SQL escribe la tabla de usuarios: sin TRUNCATE/TRIGGER/REFERENCES para la web (TRUNCATE no pasa
-- por las políticas ni por los triggers de fila) y service_role solo lee.
REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.usuarios_autorizados FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.usuarios_autorizados FROM service_role;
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

-- Resguardos desde la web (ANTES del cambio). Las reglas se aplican cuando quien llama es anon o authenticated
-- (PostgREST; también si llega por una función privilegiada, porque el rol de la sesión sigue siendo ese).
-- El editor SQL (postgres) no tiene resguardos.
CREATE OR REPLACE FUNCTION public.usuarios_autorizados__resguardo() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_web BOOLEAN := session_user IN ('anon', 'authenticated') OR current_setting('role', true) IN ('anon', 'authenticated');
  v_yo  TEXT := lower(btrim(COALESCE(auth.jwt() ->> 'email', '')));
BEGIN
  IF v_web THEN
    IF public.is_crm_admin() IS NOT TRUE THEN
      RAISE EXCEPTION 'USUARIOS_SOLO_ADMIN: solo los administradores dan, modifican o quitan accesos.' USING ERRCODE = '42501';
    END IF;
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
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.usuarios_autorizados__resguardo() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS usuarios_autorizados__resguardo ON public.usuarios_autorizados;
CREATE TRIGGER usuarios_autorizados__resguardo BEFORE INSERT OR UPDATE OR DELETE ON public.usuarios_autorizados
  FOR EACH ROW EXECUTE FUNCTION public.usuarios_autorizados__resguardo();

-- Historial (DESPUÉS del cambio: solo lo que de verdad pasó). Corre como dueño para poder escribirlo.
CREATE OR REPLACE FUNCTION public.usuarios_autorizados__historial() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_por TEXT := COALESCE(NULLIF(auth.jwt() ->> 'email', ''), session_user::TEXT);
BEGIN
  INSERT INTO public.usuarios_autorizados_historial (accion, email, antes, despues, por)
  VALUES (CASE TG_OP WHEN 'INSERT' THEN 'alta' WHEN 'UPDATE' THEN 'cambio' ELSE 'baja' END,
          CASE WHEN TG_OP = 'DELETE' THEN OLD.email ELSE NEW.email END,
          CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
          CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END,
          v_por);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.usuarios_autorizados__historial() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS usuarios_autorizados__historial ON public.usuarios_autorizados;
CREATE TRIGGER usuarios_autorizados__historial AFTER INSERT OR UPDATE OR DELETE ON public.usuarios_autorizados
  FOR EACH ROW EXECUTE FUNCTION public.usuarios_autorizados__historial();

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
    REVOKE ALL ON FUNCTION public.usuarios_autorizados__historial() FROM service_role;
  END IF;
END $$;

COMMIT; -- ── Verificación ───────────────────────────────────────────────────────────────────────────────────────

SELECT * FROM (VALUES
  ('50.1', 'Hay al menos un administrador activo del CRM (con el correo escrito como el de la cuenta)',
   CASE WHEN EXISTS (SELECT 1 FROM public.usuarios_autorizados WHERE es_admin AND activo AND email = lower(btrim(email))) THEN '✅' ELSE '❌' END),
  ('50.2', 'Agregar, modificar y borrar usuarios exige is_crm_admin()',
   CASE WHEN (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'usuarios_autorizados'
               AND cmd IN ('INSERT', 'UPDATE', 'DELETE') AND COALESCE(qual, '') || COALESCE(with_check, '') LIKE '%is_crm_admin()%') = 3
         AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'usuarios_autorizados'
               AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL') AND COALESCE(qual, '') || COALESCE(with_check, '') NOT LIKE '%is_crm_admin()%')
        THEN '✅' ELSE '❌' END),
  ('50.3', 'El resguardo (sin autonombrarse admin, sin tocarse a sí mismo ni a otro admin) y el historial están activos',
   CASE WHEN EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'usuarios_autorizados__resguardo' AND tgenabled = 'O')
         AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'usuarios_autorizados__historial' AND tgenabled = 'O')
         AND to_regclass('public.usuarios_autorizados_historial') IS NOT NULL THEN '✅' ELSE '❌' END),
  ('50.4', 'El historial no se puede escribir desde la web ni desde anon',
   CASE WHEN NOT has_table_privilege('authenticated', 'public.usuarios_autorizados_historial', 'INSERT, UPDATE, DELETE')
         AND NOT has_table_privilege('anon', 'public.usuarios_autorizados_historial', 'SELECT, INSERT, UPDATE, DELETE')
        THEN '✅' ELSE '❌' END),
  ('50.5', 'Fuera del editor SQL nadie vacía la tabla de usuarios ni la escribe saltando las políticas (TRUNCATE; service_role solo lee)',
   CASE WHEN NOT has_table_privilege('anon', 'public.usuarios_autorizados', 'TRUNCATE, TRIGGER, REFERENCES')
         AND NOT has_table_privilege('authenticated', 'public.usuarios_autorizados', 'TRUNCATE, TRIGGER, REFERENCES')
         AND (NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')
              OR NOT has_table_privilege('service_role', 'public.usuarios_autorizados', 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES'))
        THEN '✅' ELSE '❌' END)
) AS v(id, control, resultado);

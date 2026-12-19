-- ============================================================================
--  10 · Carga inicial de las personas de Mood Manager en el CRM (después del 44 y ANTES del 45/46)
--
--  Dónde: SQL Editor de Supabase, proyecto iphonemood. Una sola vez.
--  Antes de correrlo, reemplazar en las 3 filas de abajo (y nada más):
--    · U-…      → el ID interno de cada persona en Mood Manager (Bandeja → Ajustes → Usuarios; empieza con U- y
--                 sigue con 16 letras o números). No es el nombre.
--    · CORREO_… → el correo de Google con el que esa persona entra al CRM web. Lautaro no administra el CRM: queda NULL.
--  No guardar este archivo con correos en el repositorio (es público): se completa solo en el editor.
--
--  Qué hace: da de alta a Angel y Franco como admins y a Lautaro como vendedor, de las dos marcas, vinculando a los
--  admins con su cuenta del CRM web. Si algo no cierra (un ID mal escrito, un correo que no tiene cuenta del CRM o tiene
--  más de una, un correo que no está autorizado en el CRM), NO carga nada y dice qué fila revisar.
--  Volver a correrlo no duplica ni pisa a nadie (las filas ya cargadas se dejan como están).
-- ============================================================================
BEGIN;
CREATE TEMP TABLE carga_mm (fila INT, mm_usuario_id TEXT, nombre TEXT, correo TEXT, rol TEXT, marcas TEXT[]) ON COMMIT DROP;
INSERT INTO carga_mm VALUES
  (1, 'U-REEMPLAZAR_ANGEL',   'Angel',   'CORREO_CRM_DE_ANGEL',  'admin',    ARRAY['im', 'parfum']),
  (2, 'U-REEMPLAZAR_FRANCO',  'Franco',  'CORREO_CRM_DE_FRANCO', 'admin',    ARRAY['im', 'parfum']),
  (3, 'U-REEMPLAZAR_LAUTARO', 'Lautaro', NULL,                   'vendedor', ARRAY['im', 'parfum']);

DO $$
DECLARE c RECORD; v_n INT;
BEGIN
  IF to_regclass('public.comercial_usuarios') IS NULL THEN RAISE EXCEPTION 'Primero hay que correr el script 44.'; END IF;
  FOR c IN SELECT * FROM carga_mm ORDER BY fila LOOP
    IF c.mm_usuario_id !~ '^U-[A-Za-z0-9]{16}$' THEN
      RAISE EXCEPTION 'Fila %: el ID de Mood Manager tiene que ser U- y 16 letras o números (todavía dice "%").', c.fila, c.mm_usuario_id;
    END IF;
    IF c.rol = 'admin' AND c.correo IS NULL THEN RAISE EXCEPTION 'Fila %: un admin necesita su correo del CRM web.', c.fila; END IF;
    IF c.correo IS NOT NULL THEN
      IF c.correo LIKE 'CORREO\_%' THEN RAISE EXCEPTION 'Fila %: falta reemplazar el correo.', c.fila; END IF;
      SELECT count(*) INTO v_n FROM auth.users WHERE lower(email) = lower(btrim(c.correo));
      IF v_n = 0 THEN RAISE EXCEPTION 'Fila %: ese correo nunca entró al CRM web (no tiene cuenta).', c.fila; END IF;
      IF v_n > 1 THEN RAISE EXCEPTION 'Fila %: ese correo tiene más de una cuenta del CRM web.', c.fila; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.usuarios_autorizados WHERE lower(btrim(email)) = lower(btrim(c.correo)) AND activo) THEN
        RAISE EXCEPTION 'Fila %: ese correo no está autorizado (activo) en el CRM web.', c.fila;
      END IF;
    END IF;
  END LOOP;
  IF (SELECT count(DISTINCT mm_usuario_id) FROM carga_mm) <> 3 THEN RAISE EXCEPTION 'Hay dos filas con el mismo ID de Mood Manager.'; END IF;
  IF (SELECT count(DISTINCT lower(btrim(correo))) FROM carga_mm WHERE correo IS NOT NULL) <> (SELECT count(*) FROM carga_mm WHERE correo IS NOT NULL) THEN
    RAISE EXCEPTION 'Hay dos filas con el mismo correo.';
  END IF;
END $$;

INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, auth_user_id, auth_email, rol, marcas, creado_por, actualizado_por)
SELECT c.mm_usuario_id, c.nombre, u.id, lower(u.email), c.rol, c.marcas, 'carga inicial', 'carga inicial'
  FROM carga_mm c LEFT JOIN auth.users u ON c.correo IS NOT NULL AND lower(u.email) = lower(btrim(c.correo))
ON CONFLICT (mm_usuario_id) DO NOTHING;
COMMIT;

-- Cómo quedó (sin correos):
SELECT mm_usuario_id, nombre, rol, marcas, activo, (auth_user_id IS NOT NULL) AS vinculado_al_crm_web
  FROM public.comercial_usuarios ORDER BY rol, nombre;

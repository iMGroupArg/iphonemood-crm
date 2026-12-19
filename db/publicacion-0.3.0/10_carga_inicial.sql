-- ============================================================================
--  10 · Carga inicial de las personas de Mood Manager en el CRM (después del 44 y ANTES del 45/46)
--
--  Dónde: SQL Editor de Supabase, proyecto iphonemood. Una sola vez (correrlo de nuevo igual no cambia nada).
--  Antes de correrlo, reemplazar en las 3 filas de abajo (y nada más):
--    · U-…      → el ID interno de cada persona en Mood Manager (Bandeja → Ajustes → Usuarios; empieza con U- y
--                 sigue con 16 letras o números). No es el nombre. Mirá en esa pantalla que cada ID sea de la persona
--                 de su fila: la base solo puede comprobar la forma del ID, no a quién pertenece.
--    · CORREO_… → el correo de Google con el que esa persona entra al CRM web. Lautaro no administra el CRM: queda NULL.
--  No guardar este archivo con correos en el repositorio (es público): se completa solo en el editor.
--
--  Qué hace: da de alta a Angel y Franco como admins y a Lautaro como vendedor, de las dos marcas, vinculando a los
--  admins con su cuenta del CRM web. Antes del COMMIT comprueba que en la tabla queden EXACTAMENTE esas tres personas,
--  con esos ID, roles, marcas, cuentas y correos. Si algo no cierra (un ID mal escrito o repetido, un correo sin cuenta
--  del CRM o con más de una, un correo que no está autorizado y activo en el CRM escrito igual que su cuenta, o una
--  persona ya cargada con otros datos), NO carga nada y dice qué fila revisar.
-- ============================================================================
BEGIN;
CREATE TEMP TABLE carga_mm (fila INT, mm_usuario_id TEXT, nombre TEXT, correo TEXT, rol TEXT, marcas TEXT[]) ON COMMIT DROP;
INSERT INTO carga_mm VALUES
  (1, 'U-REEMPLAZAR_ANGEL',   'Angel',   'CORREO_CRM_DE_ANGEL',  'admin',    ARRAY['im', 'parfum']),
  (2, 'U-REEMPLAZAR_FRANCO',  'Franco',  'CORREO_CRM_DE_FRANCO', 'admin',    ARRAY['im', 'parfum']),
  (3, 'U-REEMPLAZAR_LAUTARO', 'Lautaro', NULL,                   'vendedor', ARRAY['im', 'parfum']);

DO $$
DECLARE c RECORD; v_n INT; v_cuenta UUID; v_email TEXT; v_actual public.comercial_usuarios;
BEGIN
  IF to_regclass('public.comercial_usuarios') IS NULL THEN RAISE EXCEPTION 'Primero hay que correr el script 44.'; END IF;
  IF (SELECT count(DISTINCT mm_usuario_id) FROM carga_mm) <> 3 THEN RAISE EXCEPTION 'Hay dos filas con el mismo ID de Mood Manager.'; END IF;
  IF (SELECT count(DISTINCT lower(btrim(correo))) FROM carga_mm WHERE correo IS NOT NULL) <> (SELECT count(*) FROM carga_mm WHERE correo IS NOT NULL) THEN
    RAISE EXCEPTION 'Hay dos filas con el mismo correo.';
  END IF;
  FOR c IN SELECT * FROM carga_mm ORDER BY fila LOOP
    IF c.mm_usuario_id !~ '^U-[A-Za-z0-9]{16}$' THEN
      RAISE EXCEPTION 'Fila %: el ID de Mood Manager tiene que ser U- y 16 letras o números (todavía dice "%").', c.fila, c.mm_usuario_id;
    END IF;
    IF c.rol = 'admin' AND c.correo IS NULL THEN RAISE EXCEPTION 'Fila %: un admin necesita su correo del CRM web.', c.fila; END IF;
    v_cuenta := NULL; v_email := NULL;
    IF c.correo IS NOT NULL THEN
      IF c.correo LIKE 'CORREO\_%' THEN RAISE EXCEPTION 'Fila %: falta reemplazar el correo.', c.fila; END IF;
      SELECT count(*), min(id::text)::uuid, min(email) INTO v_n, v_cuenta, v_email FROM auth.users WHERE lower(email) = lower(btrim(c.correo));
      IF v_n = 0 THEN RAISE EXCEPTION 'Fila %: ese correo nunca entró al CRM web (no tiene cuenta).', c.fila; END IF;
      IF v_n > 1 THEN RAISE EXCEPTION 'Fila %: ese correo tiene más de una cuenta del CRM web.', c.fila; END IF;
      -- El CRM compara el correo EXACTO de la cuenta con el de usuarios_autorizados: tiene que estar escrito igual.
      IF NOT EXISTS (SELECT 1 FROM public.usuarios_autorizados WHERE email = v_email AND activo) THEN
        RAISE EXCEPTION 'Fila %: ese correo no está autorizado y activo en el CRM web escrito exactamente igual que su cuenta.', c.fila;
      END IF;
      v_email := lower(v_email);
    END IF;
    SELECT * INTO v_actual FROM public.comercial_usuarios WHERE mm_usuario_id = c.mm_usuario_id;
    IF FOUND THEN
      -- Ya estaba cargada: solo se acepta si es EXACTAMENTE la misma persona con los mismos datos.
      IF v_actual.rol IS DISTINCT FROM c.rol OR v_actual.marcas IS DISTINCT FROM c.marcas OR NOT v_actual.activo
         OR v_actual.auth_user_id IS DISTINCT FROM v_cuenta OR v_actual.auth_email IS DISTINCT FROM v_email THEN
        RAISE EXCEPTION 'Fila %: ese ID ya está cargado con otros datos (rol, marcas, cuenta o estado). Revisarlo antes de seguir.', c.fila;
      END IF;
    ELSE
      INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, auth_user_id, auth_email, rol, marcas, creado_por, actualizado_por)
      VALUES (c.mm_usuario_id, c.nombre, v_cuenta, v_email, c.rol, c.marcas, 'carga inicial', 'carga inicial');
    END IF;
  END LOOP;
  -- Lo que queda: exactamente estas tres personas, activas, y solo dos admins (Angel y Franco) vinculados al CRM web.
  IF (SELECT count(*) FROM public.comercial_usuarios) <> 3
     OR (SELECT count(*) FROM public.comercial_usuarios u JOIN carga_mm k ON k.mm_usuario_id = u.mm_usuario_id
          WHERE u.activo AND u.rol = k.rol AND u.marcas = k.marcas AND (u.auth_user_id IS NOT NULL) = (k.correo IS NOT NULL)) <> 3
     OR (SELECT count(*) FROM public.comercial_usuarios WHERE rol = 'admin' AND activo AND auth_user_id IS NOT NULL) <> 2 THEN
    RAISE EXCEPTION 'Después de la carga no quedan exactamente las tres personas esperadas (hay otras cargadas o datos distintos). No se cargó nada.';
  END IF;
END $$;
COMMIT;

-- Cómo quedó (sin correos):
SELECT mm_usuario_id, nombre, rol, marcas, activo, (auth_user_id IS NOT NULL) AS vinculado_al_crm_web
  FROM public.comercial_usuarios ORDER BY rol, nombre;

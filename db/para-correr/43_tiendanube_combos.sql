-- ════════════════════════════════════════════════════════════════════════════════════════
--  43_tiendanube_combos.sql — TIENDANUBE F2a: COMBOS (un pack = lista de componentes del stock)
--
--  Un pack de Tiendanube (ej. «Trilogía Khamrah · 3 decants de 10 ml») descuenta VARIOS productos del stock (un decant de cada perfume): no entra en el
--  vínculo uno a uno. Acá se define de qué está hecho cada pack: una lista de (producto del stock, cantidad por pack).
--  · Un producto de Tiendanube es SIMPLE (vinculado a un stock, script 42) o COMBO (lista de componentes), nunca los dos.
--  · Esta fase SOLO guarda la definición del combo: no toca ventas, stock, cajas ni Tiendanube. Las ventas (F2) y la cantidad disponible (F3) la usarán.
--  · Cualquier combo nuevo se arma desde el CRM (pantalla «Armar combo»): no hace falta tocar código.
--  Idempotente. REQUISITO: script 42. Después de correrlo, re-correr el script 26.
-- ════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.tn_publicaciones') IS NULL OR to_regprocedure('public.is_authorized_user()') IS NULL THEN
    RAISE EXCEPTION 'Falta el script 42 (tn_publicaciones) o is_authorized_user(). Correrlos antes que este.';
  END IF;
END $$;

-- ── 1 · Componentes de cada combo ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.tn_combo_componentes (
  id          BIGSERIAL   PRIMARY KEY,
  store_id    BIGINT      NOT NULL,
  variante_id BIGINT      NOT NULL,                         -- la variante de Tiendanube que ES el pack
  stock_id    UUID        NOT NULL REFERENCES public.stock (id) ON DELETE RESTRICT,   -- RESTRICT: un componente no desaparece en silencio (el pack vendería menos de lo que dice)
  cantidad    INTEGER     NOT NULL CHECK (cantidad BETWEEN 1 AND 100),                -- unidades de este componente por cada pack vendido
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT tn_combo_pub_fk FOREIGN KEY (store_id, variante_id) REFERENCES public.tn_publicaciones (store_id, variante_id) ON DELETE CASCADE,
  CONSTRAINT tn_combo_uq UNIQUE (store_id, variante_id, stock_id)                       -- un mismo producto no aparece dos veces en un pack (se suma la cantidad)
);
CREATE INDEX IF NOT EXISTS tn_combo_stock_idx ON public.tn_combo_componentes (stock_id);

ALTER TABLE public.tn_combo_componentes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tn_combo_lectura ON public.tn_combo_componentes;
CREATE POLICY tn_combo_lectura ON public.tn_combo_componentes FOR SELECT TO authenticated USING (public.is_authorized_user());
REVOKE ALL ON TABLE public.tn_combo_componentes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.tn_combo_componentes TO authenticated;
REVOKE ALL ON SEQUENCE public.tn_combo_componentes_id_seq FROM PUBLIC, anon, authenticated;

-- Historial: guarda también la composición anterior/nueva del combo (auditoría).
ALTER TABLE public.tn_vinculos_historial ADD COLUMN IF NOT EXISTS detalle JSONB;

-- ── 2 · Guardar el combo completo (reemplaza la lista entera, en una transacción) ──────────────────
--  p_componentes: [{stock_id, cantidad}, …] (1 a 20, sin repetir producto). Versión esperada como en vincular. El pack pasa a ser COMBO: se desvincula de un stock simple.
DROP FUNCTION IF EXISTS public.tn_combo_guardar(BIGINT, BIGINT, JSONB, INTEGER);
CREATE FUNCTION public.tn_combo_guardar(p_store_id BIGINT, p_variante_id BIGINT, p_componentes JSONB, p_version_esperada INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_pub public.tn_publicaciones%ROWTYPE; e JSONB; v_ids UUID[] := '{}'; v_id UUID; v_cant INTEGER; s RECORD; v_version INTEGER; v_antes JSONB;
        v_usuario TEXT := left(NULLIF(btrim(COALESCE(auth.jwt() ->> 'email', '')), ''), 200);
BEGIN
  IF public.is_authorized_user() IS NOT TRUE THEN RAISE EXCEPTION 'no autorizado' USING ERRCODE = '42501'; END IF;
  IF p_componentes IS NULL OR jsonb_typeof(p_componentes) <> 'array' OR jsonb_array_length(p_componentes) NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'COMPONENTES_INVALIDOS'; END IF;
  -- 1) Forma de cada elemento y lista de productos (sin tocar nada todavía).
  FOR e IN SELECT value FROM jsonb_array_elements(p_componentes) LOOP
    IF jsonb_typeof(e) <> 'object' OR (e ->> 'stock_id') !~ '^[0-9a-fA-F-]{36}$' OR (e ->> 'cantidad') !~ '^[0-9]{1,3}$' THEN RAISE EXCEPTION 'COMPONENTE_INVALIDO'; END IF;
    v_id := (e ->> 'stock_id')::UUID; v_cant := (e ->> 'cantidad')::INTEGER;
    IF v_cant NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'COMPONENTE_INVALIDO'; END IF;
    IF v_id = ANY (v_ids) THEN RAISE EXCEPTION 'COMPONENTE_REPETIDO'; END IF;
    v_ids := v_ids || v_id;
  END LOOP;
  -- 2) Bloqueos en el MISMO orden que un borrado de stock (primero el stock, ordenado por id; después la publicación): evita interbloqueos.
  PERFORM 1 FROM public.stock WHERE id = ANY (v_ids) ORDER BY id FOR SHARE;
  SELECT * INTO v_pub FROM public.tn_publicaciones WHERE store_id = p_store_id AND variante_id = p_variante_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'VARIANTE_INEXISTENTE'; END IF;
  IF p_version_esperada IS DISTINCT FROM v_pub.version THEN RAISE EXCEPTION 'VINCULO_CAMBIO_CONCURRENTE'; END IF;
  -- 3) Validar TODO antes de escribir.
  FOREACH v_id IN ARRAY v_ids LOOP
    SELECT st.categoria, st.imeis, st.estado_inventario INTO s FROM public.stock st WHERE st.id = v_id;
    IF NOT FOUND OR s.estado_inventario = 'eliminado' THEN RAISE EXCEPTION 'STOCK_INEXISTENTE'; END IF;
    IF lower(COALESCE(s.categoria, '')) IN ('iphone', 'android', 'mac', 'ipad') OR COALESCE(array_length(s.imeis, 1), 0) > 0 THEN RAISE EXCEPTION 'STOCK_CON_IMEI'; END IF;
  END LOOP;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('stock_id', c.stock_id, 'cantidad', c.cantidad) ORDER BY c.id), '[]'::jsonb) INTO v_antes FROM public.tn_combo_componentes c WHERE c.store_id = p_store_id AND c.variante_id = p_variante_id;

  DELETE FROM public.tn_combo_componentes WHERE store_id = p_store_id AND variante_id = p_variante_id;
  INSERT INTO public.tn_combo_componentes (store_id, variante_id, stock_id, cantidad)
    SELECT p_store_id, p_variante_id, (x ->> 'stock_id')::UUID, (x ->> 'cantidad')::INTEGER FROM jsonb_array_elements(p_componentes) x;

  -- El pack deja de estar vinculado a un stock simple (es combo); versión + 1 e historial.
  UPDATE public.tn_publicaciones SET stock_id = NULL, version = version + 1, vinculado_por = v_usuario, vinculado_en = now() WHERE id = v_pub.id RETURNING version INTO v_version;
  INSERT INTO public.tn_vinculos_historial (store_id, variante_id, stock_anterior, stock_nuevo, usuario, detalle) VALUES (p_store_id, p_variante_id, v_pub.stock_id, NULL, COALESCE(v_usuario, '') || ' (combo)', jsonb_build_object('antes', v_antes, 'despues', p_componentes));
  RETURN v_version;
END $$;

-- ── 3 · Quitar el combo (el pack queda sin vincular) ──────────────────────────────────────────
DROP FUNCTION IF EXISTS public.tn_combo_quitar(BIGINT, BIGINT, INTEGER);
CREATE FUNCTION public.tn_combo_quitar(p_store_id BIGINT, p_variante_id BIGINT, p_version_esperada INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_pub public.tn_publicaciones%ROWTYPE; v_version INTEGER; v_n INTEGER; v_antes JSONB;
        v_usuario TEXT := left(NULLIF(btrim(COALESCE(auth.jwt() ->> 'email', '')), ''), 200);
BEGIN
  IF public.is_authorized_user() IS NOT TRUE THEN RAISE EXCEPTION 'no autorizado' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_pub FROM public.tn_publicaciones WHERE store_id = p_store_id AND variante_id = p_variante_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'VARIANTE_INEXISTENTE'; END IF;
  IF p_version_esperada IS DISTINCT FROM v_pub.version THEN RAISE EXCEPTION 'VINCULO_CAMBIO_CONCURRENTE'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('stock_id', c.stock_id, 'cantidad', c.cantidad) ORDER BY c.id), '[]'::jsonb) INTO v_antes FROM public.tn_combo_componentes c WHERE c.store_id = p_store_id AND c.variante_id = p_variante_id;
  DELETE FROM public.tn_combo_componentes WHERE store_id = p_store_id AND variante_id = p_variante_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN RETURN v_pub.version; END IF;                                  -- no era combo: sin cambios
  UPDATE public.tn_publicaciones SET version = version + 1, vinculado_por = v_usuario, vinculado_en = now() WHERE id = v_pub.id RETURNING version INTO v_version;
  INSERT INTO public.tn_vinculos_historial (store_id, variante_id, stock_anterior, stock_nuevo, usuario, detalle) VALUES (p_store_id, p_variante_id, NULL, NULL, COALESCE(v_usuario, '') || ' (combo quitado)', jsonb_build_object('antes', v_antes, 'despues', '[]'::jsonb));
  RETURN v_version;
END $$;

-- ── 4 · Un pack no puede ser combo Y vínculo simple a la vez: vincular rechaza si ya es combo ──────────────
--  (Se vuelve a definir tn_publicacion_vincular del script 42 con UNA línea nueva: ES_COMBO.)
CREATE OR REPLACE FUNCTION public.tn_publicacion_vincular(p_store_id BIGINT, p_variante_id BIGINT, p_stock_id UUID, p_version_esperada INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_pub public.tn_publicaciones%ROWTYPE; s RECORD; v_ant UUID; v_version INTEGER;
        v_usuario TEXT := left(NULLIF(btrim(COALESCE(auth.jwt() ->> 'email', '')), ''), 200);
BEGIN
  IF public.is_authorized_user() IS NOT TRUE THEN RAISE EXCEPTION 'no autorizado' USING ERRCODE = '42501'; END IF;
  IF p_stock_id IS NULL THEN RAISE EXCEPTION 'STOCK_INEXISTENTE'; END IF;
  PERFORM 1 FROM public.stock WHERE id = p_stock_id FOR SHARE;                   -- primero el stock y después la publicación (mismo orden que un borrado de stock: sin interbloqueos)
  SELECT * INTO v_pub FROM public.tn_publicaciones WHERE store_id = p_store_id AND variante_id = p_variante_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'VARIANTE_INEXISTENTE'; END IF;
  IF p_version_esperada IS DISTINCT FROM v_pub.version THEN RAISE EXCEPTION 'VINCULO_CAMBIO_CONCURRENTE'; END IF;
  IF EXISTS (SELECT 1 FROM public.tn_combo_componentes c WHERE c.store_id = p_store_id AND c.variante_id = p_variante_id) THEN RAISE EXCEPTION 'ES_COMBO'; END IF;
  SELECT st.categoria, st.imeis, st.estado_inventario INTO s FROM public.stock st WHERE st.id = p_stock_id FOR SHARE;
  IF NOT FOUND OR s.estado_inventario = 'eliminado' THEN RAISE EXCEPTION 'STOCK_INEXISTENTE'; END IF;
  IF lower(COALESCE(s.categoria, '')) IN ('iphone', 'android', 'mac', 'ipad') OR COALESCE(array_length(s.imeis, 1), 0) > 0 THEN RAISE EXCEPTION 'STOCK_CON_IMEI'; END IF;
  v_ant := v_pub.stock_id;
  UPDATE public.tn_publicaciones SET stock_id = p_stock_id, version = version + 1, vinculado_por = v_usuario, vinculado_en = now() WHERE id = v_pub.id RETURNING version INTO v_version;
  INSERT INTO public.tn_vinculos_historial (store_id, variante_id, stock_anterior, stock_nuevo, usuario) VALUES (p_store_id, p_variante_id, v_ant, p_stock_id, v_usuario);
  RETURN v_version;
END $$;

-- ── 5 · Permisos: solo el CRM (usuario autorizado) ────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.tn_combo_guardar(BIGINT, BIGINT, JSONB, INTEGER), public.tn_combo_quitar(BIGINT, BIGINT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tn_combo_guardar(BIGINT, BIGINT, JSONB, INTEGER), public.tn_combo_quitar(BIGINT, BIGINT, INTEGER) TO authenticated;
REVOKE ALL ON FUNCTION public.tn_publicacion_vincular(BIGINT, BIGINT, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tn_publicacion_vincular(BIGINT, BIGINT, UUID, INTEGER) TO authenticated;

COMMIT;

-- ── Verificación: 4 filas con ✅ ──────────────────────────────────────────────────────────────
SELECT 'tabla de componentes' AS control,
       CASE WHEN to_regclass('public.tn_combo_componentes') IS NOT NULL
             AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tn_combo_uq' AND conrelid = 'public.tn_combo_componentes'::regclass) THEN '✅' ELSE '❌' END AS resultado
UNION ALL
SELECT 'funciones creadas', CASE WHEN to_regprocedure('public.tn_combo_guardar(bigint,bigint,jsonb,integer)') IS NOT NULL AND to_regprocedure('public.tn_combo_quitar(bigint,bigint,integer)') IS NOT NULL THEN '✅' ELSE '❌' END
UNION ALL
SELECT 'tabla: el CRM solo lee; nadie escribe por la API',
       CASE WHEN has_table_privilege('authenticated', 'public.tn_combo_componentes', 'SELECT') AND NOT has_table_privilege('authenticated', 'public.tn_combo_componentes', 'INSERT')
             AND NOT has_table_privilege('authenticated', 'public.tn_combo_componentes', 'UPDATE') AND NOT has_table_privilege('authenticated', 'public.tn_combo_componentes', 'DELETE')
             AND NOT has_table_privilege('anon', 'public.tn_combo_componentes', 'SELECT') THEN '✅' ELSE '❌' END
UNION ALL
SELECT 'funciones: cerradas a PUBLIC y solo para el CRM',
       CASE WHEN NOT EXISTS (SELECT 1 FROM pg_proc p, LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                              WHERE p.oid IN ('public.tn_combo_guardar(bigint,bigint,jsonb,integer)'::regprocedure, 'public.tn_combo_quitar(bigint,bigint,integer)'::regprocedure,
                                              'public.tn_publicacion_vincular(bigint,bigint,uuid,integer)'::regprocedure) AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')
             AND NOT has_function_privilege('anon', 'public.tn_combo_guardar(bigint,bigint,jsonb,integer)', 'EXECUTE')
             AND has_function_privilege('authenticated', 'public.tn_combo_guardar(bigint,bigint,jsonb,integer)', 'EXECUTE') THEN '✅' ELSE '❌' END;

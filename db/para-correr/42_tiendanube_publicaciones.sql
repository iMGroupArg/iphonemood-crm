-- ════════════════════════════════════════════════════════════════════════════════════════
--  42_tiendanube_publicaciones.sql — TIENDANUBE, FASE 1: la tienda y el vínculo producto/variante → stock
--
--  Plan T (Tiendanube + stock unificado). Esta fase SOLO LEE: nada se escribe en Tiendanube y no se toca stock, ventas ni cajas.
--  · tn_tiendas: la(s) tienda(s) conectadas. SIN secretos: el token de la aplicación a medida vive en una variable de Vercel (TN_ACCESS_TOKEN).
--  · tn_publicaciones: cada VARIANTE de Tiendanube (un producto sin variantes tiene una sola) y el stock del CRM al que corresponde.
--    Todo lleva store_id (hoy una sola tienda; el día que haya otra no hay que rehacer nada).
--  · tn_publicaciones_sincronizar: la usa el servidor (con el secreto) para guardar lo que LEE de Tiendanube. Nunca toca el vínculo.
--  · tn_publicacion_vincular / tn_publicacion_desvincular: las usa el CRM (usuario autorizado). El vínculo lo elige una persona.
--  Idempotente. REQUISITOS: scripts 3 (meli_secreto_ok) y de stock; is_authorized_user(). Después de correrlo, re-correr el script 26.
-- ════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.meli_secreto_ok(text)') IS NULL OR to_regprocedure('public.is_authorized_user()') IS NULL OR to_regclass('public.stock') IS NULL THEN
    RAISE EXCEPTION 'Faltan el script 3 (meli_secreto_ok), is_authorized_user() o la tabla stock. Correrlos antes que este.';
  END IF;
END $$;

-- ── 1 · Tiendas (sin secretos) ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.tn_tiendas (
  store_id     BIGINT      PRIMARY KEY CHECK (store_id > 0),
  nombre       TEXT        CHECK (nombre IS NULL OR char_length(nombre) <= 200),
  activa       BOOLEAN     NOT NULL DEFAULT TRUE,
  ultimo_ok    TIMESTAMPTZ,                       -- última lectura completa que salió bien
  ultimo_error TEXT        CHECK (ultimo_error IS NULL OR char_length(ultimo_error) <= 300),
  creada_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.tn_tiendas IS 'Tiendas de Tiendanube conectadas (script 42). SIN token: el token está en la variable TN_ACCESS_TOKEN de Vercel.';

-- ── 2 · Publicaciones: una fila por VARIANTE de Tiendanube ────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.tn_publicaciones (
  id              BIGSERIAL   PRIMARY KEY,
  store_id        BIGINT      NOT NULL REFERENCES public.tn_tiendas (store_id),
  producto_id     BIGINT      NOT NULL CHECK (producto_id > 0),
  variante_id     BIGINT      NOT NULL CHECK (variante_id > 0),
  sku             TEXT        CHECK (sku IS NULL OR char_length(sku) <= 100),
  titulo          TEXT        CHECK (titulo IS NULL OR char_length(titulo) <= 300),            -- nombre del producto en Tiendanube
  titulo_variante TEXT        CHECK (titulo_variante IS NULL OR char_length(titulo_variante) <= 200),   -- ej. «30 ml»
  cantidad_tn     INTEGER     CHECK (cantidad_tn IS NULL OR cantidad_tn BETWEEN 0 AND 1000000),    -- NULL = sin control de stock en Tiendanube
  precio_tn       NUMERIC(18,2) CHECK (precio_tn IS NULL OR precio_tn >= 0),
  publicado       BOOLEAN,                                   -- visible en la tienda (false = oculto/borrador)
  stock_id        UUID        REFERENCES public.stock (id) ON DELETE SET NULL,
  version         INTEGER     NOT NULL DEFAULT 1,
  vinculado_por   TEXT        CHECK (vinculado_por IS NULL OR char_length(vinculado_por) <= 200),
  vinculado_en    TIMESTAMPTZ,
  leido_en        TIMESTAMPTZ NOT NULL DEFAULT now(),       -- cuándo se leyó por última vez de Tiendanube
  creada_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT tn_publicaciones_variante_uq UNIQUE (store_id, variante_id)
);
CREATE INDEX IF NOT EXISTS tn_publicaciones_stock ON public.tn_publicaciones (stock_id) WHERE stock_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS tn_publicaciones_producto ON public.tn_publicaciones (store_id, producto_id);

CREATE TABLE IF NOT EXISTS public.tn_vinculos_historial (
  id          BIGSERIAL   PRIMARY KEY,
  store_id    BIGINT      NOT NULL,
  variante_id BIGINT      NOT NULL,
  stock_anterior UUID,
  stock_nuevo    UUID,
  usuario     TEXT,
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Si se BORRA el stock vinculado, la base pone stock_id en NULL (ON DELETE SET NULL): ese cambio también sube la versión y deja rastro en el historial,
-- para que una pantalla que vio el vínculo anterior no lo pise creyendo que sigue igual.
CREATE OR REPLACE FUNCTION public.tn__publicacion_stock_borrado() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$     -- SECURITY DEFINER: el historial se escribe aunque quien borra el stock no tenga permiso sobre esa tabla
BEGIN
  IF OLD.stock_id IS NOT NULL AND NEW.stock_id IS NULL AND NEW.version = OLD.version THEN
    NEW.version := OLD.version + 1; NEW.vinculado_por := 'sistema (stock eliminado)'; NEW.vinculado_en := now();
    INSERT INTO public.tn_vinculos_historial (store_id, variante_id, stock_anterior, stock_nuevo, usuario) VALUES (OLD.store_id, OLD.variante_id, OLD.stock_id, NULL, 'sistema (stock eliminado)');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tn_publicacion_stock_borrado_tg ON public.tn_publicaciones;
CREATE TRIGGER tn_publicacion_stock_borrado_tg BEFORE UPDATE OF stock_id ON public.tn_publicaciones FOR EACH ROW EXECUTE FUNCTION public.tn__publicacion_stock_borrado();
REVOKE ALL ON FUNCTION public.tn__publicacion_stock_borrado() FROM PUBLIC, anon, authenticated;

-- Permisos: el CRM (usuarios autorizados) LEE las publicaciones y las tiendas; nadie escribe directo por la API.
ALTER TABLE public.tn_tiendas            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tn_publicaciones      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tn_vinculos_historial ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tn_tiendas_lectura ON public.tn_tiendas;
CREATE POLICY tn_tiendas_lectura ON public.tn_tiendas FOR SELECT TO authenticated USING (public.is_authorized_user());
DROP POLICY IF EXISTS tn_publicaciones_lectura ON public.tn_publicaciones;
CREATE POLICY tn_publicaciones_lectura ON public.tn_publicaciones FOR SELECT TO authenticated USING (public.is_authorized_user());
DROP POLICY IF EXISTS tn_vinculos_historial_lectura ON public.tn_vinculos_historial;
CREATE POLICY tn_vinculos_historial_lectura ON public.tn_vinculos_historial FOR SELECT TO authenticated USING (public.is_authorized_user());
REVOKE ALL ON TABLE public.tn_tiendas, public.tn_publicaciones, public.tn_vinculos_historial FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.tn_tiendas, public.tn_publicaciones, public.tn_vinculos_historial TO authenticated;
REVOKE ALL ON SEQUENCE public.tn_publicaciones_id_seq, public.tn_vinculos_historial_id_seq FROM PUBLIC, anon, authenticated;

-- ── 3 · Guardar lo que el servidor LEE de Tiendanube (con el secreto) ──────────────────────────
--  p_items: arreglo (hasta 200) de {producto_id, variante_id, sku, titulo, titulo_variante, cantidad, precio, publicado}.
--  Crea la tienda si no existe y crea/actualiza SOLO los datos leídos; NUNCA toca stock_id, version ni vinculado_*.
DROP FUNCTION IF EXISTS public.tn_publicaciones_sincronizar(TEXT, BIGINT, JSONB);
CREATE FUNCTION public.tn_publicaciones_sincronizar(p_secreto TEXT, p_store_id BIGINT, p_items JSONB)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE e JSONB; n INTEGER := 0; v_prod BIGINT; v_var BIGINT; v_cant INTEGER; v_precio NUMERIC;
BEGIN
  IF public.meli_secreto_ok(p_secreto) IS NOT TRUE THEN RAISE EXCEPTION 'no autorizado'; END IF;
  IF p_store_id IS NULL OR p_store_id <= 0 THEN RAISE EXCEPTION 'TIENDA_INVALIDA'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 200 THEN RAISE EXCEPTION 'ITEMS_INVALIDOS'; END IF;
  INSERT INTO public.tn_tiendas (store_id) VALUES (p_store_id) ON CONFLICT (store_id) DO NOTHING;
  FOR e IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(e) <> 'object' OR (e ->> 'producto_id') !~ '^[1-9][0-9]{0,17}$' OR (e ->> 'variante_id') !~ '^[1-9][0-9]{0,17}$' THEN RAISE EXCEPTION 'ITEM_INVALIDO'; END IF;
    v_prod := (e ->> 'producto_id')::BIGINT; v_var := (e ->> 'variante_id')::BIGINT;
    -- Ausente o nulo = «sin dato» (cantidad NULL = sin control de stock en Tiendanube). PRESENTE pero inválido = error: no se pisa un dato bueno con NULL.
    IF e ? 'cantidad' AND jsonb_typeof(e -> 'cantidad') <> 'null' THEN
      IF (e ->> 'cantidad') !~ '^[0-9]{1,7}$' THEN RAISE EXCEPTION 'ITEM_INVALIDO'; END IF;         -- primero el formato…
      IF (e ->> 'cantidad')::BIGINT > 1000000 THEN RAISE EXCEPTION 'ITEM_INVALIDO'; END IF;         -- …y recién después el valor (sin depender del orden de un OR)
    END IF;
    IF e ? 'precio' AND jsonb_typeof(e -> 'precio') <> 'null' AND (e ->> 'precio') !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' THEN RAISE EXCEPTION 'ITEM_INVALIDO'; END IF;
    v_cant   := CASE WHEN e ? 'cantidad' AND jsonb_typeof(e -> 'cantidad') <> 'null' THEN (e ->> 'cantidad')::INTEGER END;
    v_precio := CASE WHEN e ? 'precio' AND jsonb_typeof(e -> 'precio') <> 'null' THEN (e ->> 'precio')::NUMERIC END;
    INSERT INTO public.tn_publicaciones (store_id, producto_id, variante_id, sku, titulo, titulo_variante, cantidad_tn, precio_tn, publicado, leido_en)
    VALUES (p_store_id, v_prod, v_var, left(NULLIF(btrim(e ->> 'sku'), ''), 100), left(NULLIF(btrim(e ->> 'titulo'), ''), 300),
            left(NULLIF(btrim(e ->> 'titulo_variante'), ''), 200), v_cant, v_precio,
            CASE WHEN jsonb_typeof(e -> 'publicado') = 'boolean' THEN (e ->> 'publicado')::BOOLEAN END, now())
    ON CONFLICT (store_id, variante_id) DO UPDATE
       SET producto_id = EXCLUDED.producto_id, sku = EXCLUDED.sku, titulo = EXCLUDED.titulo, titulo_variante = EXCLUDED.titulo_variante,
           cantidad_tn = EXCLUDED.cantidad_tn, precio_tn = EXCLUDED.precio_tn, publicado = EXCLUDED.publicado, leido_en = now();
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', TRUE, 'guardadas', n);
END $$;

-- Marca el resultado de una lectura COMPLETA (ok o error) en la tienda.
DROP FUNCTION IF EXISTS public.tn_tienda_resultado(TEXT, BIGINT, BOOLEAN, TEXT);
CREATE FUNCTION public.tn_tienda_resultado(p_secreto TEXT, p_store_id BIGINT, p_ok BOOLEAN, p_error TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF public.meli_secreto_ok(p_secreto) IS NOT TRUE THEN RAISE EXCEPTION 'no autorizado'; END IF;
  IF p_store_id IS NULL OR p_store_id <= 0 THEN RAISE EXCEPTION 'TIENDA_INVALIDA'; END IF;
  INSERT INTO public.tn_tiendas (store_id) VALUES (p_store_id) ON CONFLICT (store_id) DO NOTHING;
  UPDATE public.tn_tiendas SET ultimo_ok = CASE WHEN p_ok THEN now() ELSE ultimo_ok END,
         ultimo_error = CASE WHEN p_ok THEN NULL ELSE left(COALESCE(NULLIF(btrim(p_error), ''), 'error'), 300) END
   WHERE store_id = p_store_id;
  RETURN jsonb_build_object('ok', TRUE);
END $$;

-- ── 4 · Vincular / desvincular (el CRM; lo elige una persona) ─────────────────────────────────
--  Mismas reglas que Mercado Libre: versión esperada (nadie pisa el cambio de otro), el stock tiene que existir y no tener IMEI.
--  A DIFERENCIA de Mercado Libre, un producto «a pedido» SÍ se puede vincular (en Tiendanube se publica sin límite).
DROP FUNCTION IF EXISTS public.tn_publicacion_vincular(BIGINT, BIGINT, UUID, INTEGER);
CREATE FUNCTION public.tn_publicacion_vincular(p_store_id BIGINT, p_variante_id BIGINT, p_stock_id UUID, p_version_esperada INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_pub public.tn_publicaciones%ROWTYPE; s RECORD; v_ant UUID; v_version INTEGER;
        v_usuario TEXT := left(NULLIF(btrim(COALESCE(auth.jwt() ->> 'email', '')), ''), 200);
BEGIN
  IF public.is_authorized_user() IS NOT TRUE THEN RAISE EXCEPTION 'no autorizado' USING ERRCODE = '42501'; END IF;
  IF p_stock_id IS NULL THEN RAISE EXCEPTION 'STOCK_INEXISTENTE'; END IF;
  SELECT * INTO v_pub FROM public.tn_publicaciones WHERE store_id = p_store_id AND variante_id = p_variante_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'VARIANTE_INEXISTENTE'; END IF;
  IF p_version_esperada IS DISTINCT FROM v_pub.version THEN RAISE EXCEPTION 'VINCULO_CAMBIO_CONCURRENTE'; END IF;
  SELECT st.categoria, st.imeis, st.estado_inventario INTO s FROM public.stock st WHERE st.id = p_stock_id FOR SHARE;
  IF NOT FOUND OR s.estado_inventario = 'eliminado' THEN RAISE EXCEPTION 'STOCK_INEXISTENTE'; END IF;
  IF lower(COALESCE(s.categoria, '')) IN ('iphone', 'android', 'mac', 'ipad') OR COALESCE(array_length(s.imeis, 1), 0) > 0 THEN RAISE EXCEPTION 'STOCK_CON_IMEI'; END IF;
  v_ant := v_pub.stock_id;
  UPDATE public.tn_publicaciones SET stock_id = p_stock_id, version = version + 1, vinculado_por = v_usuario, vinculado_en = now()
   WHERE id = v_pub.id RETURNING version INTO v_version;
  INSERT INTO public.tn_vinculos_historial (store_id, variante_id, stock_anterior, stock_nuevo, usuario) VALUES (p_store_id, p_variante_id, v_ant, p_stock_id, v_usuario);
  RETURN v_version;
END $$;

DROP FUNCTION IF EXISTS public.tn_publicacion_desvincular(BIGINT, BIGINT, INTEGER);
CREATE FUNCTION public.tn_publicacion_desvincular(p_store_id BIGINT, p_variante_id BIGINT, p_version_esperada INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_pub public.tn_publicaciones%ROWTYPE; v_version INTEGER;
        v_usuario TEXT := left(NULLIF(btrim(COALESCE(auth.jwt() ->> 'email', '')), ''), 200);
BEGIN
  IF public.is_authorized_user() IS NOT TRUE THEN RAISE EXCEPTION 'no autorizado' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_pub FROM public.tn_publicaciones WHERE store_id = p_store_id AND variante_id = p_variante_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'VARIANTE_INEXISTENTE'; END IF;
  IF p_version_esperada IS DISTINCT FROM v_pub.version THEN RAISE EXCEPTION 'VINCULO_CAMBIO_CONCURRENTE'; END IF;
  IF v_pub.stock_id IS NULL THEN RETURN v_pub.version; END IF;                       -- ya estaba desvinculada: sin cambios
  UPDATE public.tn_publicaciones SET stock_id = NULL, version = version + 1, vinculado_por = v_usuario, vinculado_en = now()
   WHERE id = v_pub.id RETURNING version INTO v_version;
  INSERT INTO public.tn_vinculos_historial (store_id, variante_id, stock_anterior, stock_nuevo, usuario) VALUES (p_store_id, p_variante_id, v_pub.stock_id, NULL, v_usuario);
  RETURN v_version;
END $$;

-- ── 5 · Permisos de las funciones ────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.tn_publicaciones_sincronizar(TEXT, BIGINT, JSONB), public.tn_tienda_resultado(TEXT, BIGINT, BOOLEAN, TEXT),
  public.tn_publicacion_vincular(BIGINT, BIGINT, UUID, INTEGER), public.tn_publicacion_desvincular(BIGINT, BIGINT, INTEGER) FROM PUBLIC, anon, authenticated;
-- El servidor usa la clave pública + el secreto (como el resto de la familia meli_*): anon y authenticated, guardadas por el secreto.
GRANT EXECUTE ON FUNCTION public.tn_publicaciones_sincronizar(TEXT, BIGINT, JSONB), public.tn_tienda_resultado(TEXT, BIGINT, BOOLEAN, TEXT) TO anon, authenticated;
-- Vincular/desvincular: solo el CRM (usuario autorizado).
GRANT EXECUTE ON FUNCTION public.tn_publicacion_vincular(BIGINT, BIGINT, UUID, INTEGER), public.tn_publicacion_desvincular(BIGINT, BIGINT, INTEGER) TO authenticated;

COMMIT;

-- ── Verificación: 5 filas con ✅ ──────────────────────────────────────────────────────────────
SELECT 'tablas creadas' AS control,
       CASE WHEN to_regclass('public.tn_tiendas') IS NOT NULL AND to_regclass('public.tn_publicaciones') IS NOT NULL AND to_regclass('public.tn_vinculos_historial') IS NOT NULL THEN '✅' ELSE '❌' END AS resultado
UNION ALL
SELECT 'variante única por tienda',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tn_publicaciones_variante_uq' AND conrelid = 'public.tn_publicaciones'::regclass) THEN '✅' ELSE '❌' END
UNION ALL
SELECT 'funciones creadas',
       CASE WHEN to_regprocedure('public.tn_publicaciones_sincronizar(text,bigint,jsonb)') IS NOT NULL AND to_regprocedure('public.tn_tienda_resultado(text,bigint,boolean,text)') IS NOT NULL
             AND to_regprocedure('public.tn_publicacion_vincular(bigint,bigint,uuid,integer)') IS NOT NULL AND to_regprocedure('public.tn_publicacion_desvincular(bigint,bigint,integer)') IS NOT NULL THEN '✅' ELSE '❌' END
UNION ALL
SELECT 'tablas: el CRM solo lee; nadie escribe por la API',
       CASE WHEN has_table_privilege('authenticated', 'public.tn_publicaciones', 'SELECT') AND NOT has_table_privilege('authenticated', 'public.tn_publicaciones', 'INSERT')
             AND NOT has_table_privilege('authenticated', 'public.tn_publicaciones', 'UPDATE') AND NOT has_table_privilege('authenticated', 'public.tn_publicaciones', 'DELETE')
             AND NOT has_table_privilege('anon', 'public.tn_publicaciones', 'SELECT') AND NOT has_table_privilege('anon', 'public.tn_tiendas', 'SELECT') THEN '✅' ELSE '❌' END
UNION ALL
SELECT 'funciones: cerradas a PUBLIC y vincular solo para el CRM',
       CASE WHEN NOT EXISTS (SELECT 1 FROM pg_proc p, LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                              WHERE p.oid IN ('public.tn_publicaciones_sincronizar(text,bigint,jsonb)'::regprocedure, 'public.tn_tienda_resultado(text,bigint,boolean,text)'::regprocedure,
                                              'public.tn_publicacion_vincular(bigint,bigint,uuid,integer)'::regprocedure, 'public.tn_publicacion_desvincular(bigint,bigint,integer)'::regprocedure)
                                AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')                         -- grantee 0 = PUBLIC
             AND NOT has_function_privilege('anon', 'public.tn_publicacion_vincular(bigint,bigint,uuid,integer)', 'EXECUTE')
             AND has_function_privilege('authenticated', 'public.tn_publicacion_vincular(bigint,bigint,uuid,integer)', 'EXECUTE') THEN '✅' ELSE '❌' END;

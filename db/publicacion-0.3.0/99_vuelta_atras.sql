-- ============================================================================
--  99 · Vuelta atrás de Mood Manager 0.3.0 en la base real: stock, ventas y configuración vuelven a comportarse como antes
--
--  CUÁNDO: es el ÚLTIMO paso de la recuperación (plan, §3), solo si el CRM web de siempre sigue haciendo algo distinto
--  de lo esperado con el stock, las ventas o la configuración DESPUÉS de:
--    1) apagar el envío real y lo comercial en Railway CON UN DESPLIEGUE NUEVO (nunca un "Rollback" sin revisar sus
--       variables) y comprobar en la app y en los registros que quedó apagado;
--    2) sacar el 48 (las dos líneas de su encabezado) si se vuelve al CRM web viejo;
--    3) volver a la publicación anterior del CRM web en Vercel (la anotada antes de la etapa 4).
--  Antes de correrlo: el 21 (qué quedó instalado). No se corre "por las dudas".
--
--  QUÉ HACE (todo en una transacción: o entra entero o no entra nada):
--    · Primero comprueba que la protección de usuarios del CRM (50) y la regla "a pedido" (51) estén o completas o sin
--      instalar. Si alguna está a medias o cambiada, NO hace nada y lo dice: eso se revisa antes.
--    · Saca los disparadores que 0.3.0 agregó a tablas que ya existían:
--        configuracion (46: el dólar y la financiación solo los cambia un admin, con historial),
--        venta_items   (47: la foto de lo vendido),
--        stock         (48: estado obligatorio del usado; 49: historial de precios).
--  QUÉ NO HACE (a propósito):
--    · No toca los usuarios del CRM (script 50): las políticas, el resguardo, el historial y los permisos QUEDAN. Así
--      ningún empleado puede nombrarse administrador ni sacar a un administrador, ni siquiera por la API. Los
--      administradores (Angel y Franco) siguen dando acceso como siempre. Esto es comportamiento NUEVO que queda.
--    · No toca la regla "a pedido" del 51 ni sus dos disparadores (también comportamiento nuevo que queda): la regla es
--      más amplia que la anterior y protege los iPhone a pedido que se hayan cargado.
--    · No borra ninguna tabla, columna ni fila: lo cargado con 0.3.0 (presupuestos, canjes, autorizaciones, historiales)
--      queda guardado, sin uso.
--  Mientras estén sacados: el dólar y los precios cambian sin historial, y las ventas nuevas quedan sin foto. Al volver a
--  publicar, el 47 las marca "venta anterior a la foto" (nunca sirven de referencia para el Plan Canje): no se inventa nada.
--  Después del 99: el 21 dice "sin sus disparadores" en 46, 47, 48 y 49; el 50 y el 51 siguen completos (o sin instalar).
--  Volver a publicar después: plan, §3 ("Volver a publicar").
--
--  Correrlo con el rol postgres (SQL Editor de Supabase). Termina con la verificación ✅ / ❌.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';
DO $$
BEGIN
  IF EXISTS (WITH
-- [estado-instalacion:inicio] Bloque común de 20, 21 y 99 (la prueba exige que sea idéntico en los tres). Solo lee el
-- catálogo de la base: funciona aunque no esté instalado nada de 0.3.0. Para cada script (44 a 51) arma la lista de sus
-- piezas (tablas, columnas, funciones, disparadores, restricciones, políticas y permisos) y dice si cada una está y si está
-- como la deja el script. Muestra solo nombres del repositorio, nunca definiciones.
ei_disp AS (
  SELECT c.relname::text AS tabla, g.tgname::text AS disparador, pn.nspname || '.' || p.proname AS funcion, g.tgtype::int AS tipo,
         g.tgenabled::text AS habilitado, g.tgnargs::int AS argumentos, g.tgqual IS NOT NULL AS con_condicion,
         COALESCE((SELECT pg_catalog.array_agg(a.attname::text ORDER BY a.attname::text) FROM pg_catalog.unnest(g.tgattr::int2[]) k(n)
                    JOIN pg_catalog.pg_attribute a ON a.attrelid = g.tgrelid AND a.attnum = k.n), '{}'::text[]) AS columnas
    FROM pg_catalog.pg_trigger g
    JOIN pg_catalog.pg_class c ON c.oid = g.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_proc p ON p.oid = g.tgfoid JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
   WHERE n.nspname = 'public' AND NOT g.tgisinternal),
-- tipo: la suma de PostgreSQL (1 por fila, 2 antes, 4 alta, 8 baja, 16 cambio, 32 vaciado).
ei_disp_esperados(script, tabla, disparador, funcion, tipo, columnas, con_condicion) AS (VALUES
  ('44', 'comercial_usuarios', 'comercial_usuarios_historial_tg', 'comercial_usuarios__historial', 21, '{}'::text[], false),
  ('44', 'comercial_usuarios', 'comercial_usuarios_no_borrar_tg', 'comercial_usuarios__historial', 11, '{}', false),
  ('44', 'mm_operaciones', 'mm_operaciones_no_borrar_tg', 'mm_operaciones__no_borrar', 11, '{}', false),
  ('44', 'mm_operaciones', 'mm_operaciones_no_vaciar_tg', 'mm_operaciones__no_borrar', 34, '{}', false),
  ('45', 'autorizaciones', 'autorizaciones_no_borrar_tg', 'mm_canje__no_borrar', 11, '{}', false),
  ('45', 'canje_versiones', 'canje_versiones_fija_tg', 'mm_canje__version_fija', 19, '{}', false),
  ('45', 'canje_versiones', 'canje_versiones_no_borrar_tg', 'mm_canje__no_borrar', 11, '{}', false),
  ('45', 'canjes', 'canjes_no_borrar_tg', 'mm_canje__no_borrar', 11, '{}', false),
  ('46', 'configuracion', 'configuracion_ref_blue_alta_tg', 'configuracion__ref_blue', 7, '{}', true),
  ('46', 'configuracion', 'configuracion_ref_blue_cambio_tg', 'configuracion__ref_blue', 19, '{}', true),
  ('46', 'configuracion', 'configuracion_ref_blue_baja_tg', 'configuracion__ref_blue', 11, '{}', true),
  ('46', 'configuracion', 'configuracion_ref_blue_historial_tg', 'configuracion__ref_blue_historial', 21, '{}', true),
  ('46', 'configuracion', 'configuracion_pagos_config_alta_tg', 'configuracion__pagos_config', 7, '{}', true),
  ('46', 'configuracion', 'configuracion_pagos_config_cambio_tg', 'configuracion__pagos_config', 19, '{}', true),
  ('46', 'configuracion', 'configuracion_pagos_config_baja_tg', 'configuracion__pagos_config', 11, '{}', true),
  ('47', 'venta_items', 'venta_items_foto_tg', 'venta_items__foto', 23, '{}', false),
  ('48', 'stock', 'stock_estado_usado_estricto', 'stock__estado_usado_estricto', 23, '{}', false),
  ('49', 'stock', 'stock_precio_historial_tg', 'stock__precio_historial', 21, '{}', false),
  ('49', 'stock_precios_historial', 'stock_precios_historial_fijo_tg', 'stock_precios_historial__fijo', 27, '{}', false),
  ('49', 'mm_presupuestos', 'mm_presupuestos_fijo_tg', 'mm_presupuestos__fijo', 27, '{}', false),
  ('49', 'mm_envio_intentos', 'mm_envio_intentos_fijo_tg', 'mm_presupuestos__fijo', 11, '{}', false),
  ('49', 'mm_despachos', 'mm_despachos_fijo_tg', 'mm_presupuestos__fijo', 11, '{}', false),
  ('50', 'usuarios_autorizados', 'usuarios_autorizados__resguardo', 'usuarios_autorizados__resguardo', 31, '{}', false),
  ('50', 'usuarios_autorizados', 'usuarios_autorizados__historial', 'usuarios_autorizados__historial', 29, '{}', false),
  ('51', 'venta_items', 'venta_items__sin_iphone_a_pedido', 'venta_items__sin_iphone_a_pedido', 23, '{stock_id}', false),
  ('51', 'stock', 'stock__vendido_no_pasa_a_pedido', 'stock__vendido_no_pasa_a_pedido', 19, '{a_pedido,categoria}', false)),
-- Tablas e índices nuevos (todas las tablas nuevas tienen la seguridad por filas activa).
ei_tablas(script, nombre) AS (VALUES
  ('44', 'mm_config'), ('44', 'comercial_usuarios'), ('44', 'comercial_usuarios_historial'), ('44', 'mm_conversaciones'), ('44', 'mm_operaciones'),
  ('45', 'estado_usado_estetico'), ('45', 'estado_usado_funcional'), ('45', 'canje_configuracion'), ('45', 'canje_configuracion_historial'),
  ('45', 'canjes'), ('45', 'canje_versiones'), ('45', 'autorizaciones'),
  ('46', 'rubros_marca'), ('46', 'cotizacion_historial'), ('46', 'mm_costos_conceptos'), ('46', 'mm_costos_conceptos_historial'),
  ('47', 'venta_items_foto_modelo_idx'),
  ('49', 'stock_precios_historial'), ('49', 'mm_presupuesto_config'), ('49', 'mm_presupuestos'), ('49', 'mm_envio_intentos'), ('49', 'mm_despachos'),
  ('50', 'usuarios_autorizados_historial')),
ei_columnas(script, tabla, columna) AS (VALUES
  ('45', 'stock', 'estado_funcional'), ('50', 'usuarios_autorizados', 'es_admin'),
  ('47', 'venta_items', 'vendido_categoria'), ('47', 'venta_items', 'vendido_modelo'), ('47', 'venta_items', 'vendido_capacidad'),
  ('47', 'venta_items', 'vendido_estetico'), ('47', 'venta_items', 'vendido_funcional'), ('47', 'venta_items', 'vendido_bateria'),
  ('47', 'venta_items', 'vendido_foto_en'), ('47', 'venta_items', 'vendido_foto_origen'), ('47', 'venta_items', 'vendido_referencia_motivo'),
  ('47', 'venta_items', 'vendido_precio_usd'), ('47', 'venta_items', 'vendido_stock_id'), ('47', 'venta_items', 'vendido_venta_fecha'),
  ('47', 'venta_items', 'vendido_venta_creada'), ('47', 'venta_items', 'vendido_es_regalo')),
ei_funciones(script, nombre) AS (VALUES
  ('44', 'mm_generar_secreto'), ('44', 'mm_identidad'), ('44', 'mm__entrada'), ('45', 'mm_canje_registrar'), ('46', 'mm__cotizacion'),
  ('46', 'mm_catalogo'), ('47', 'venta_items__foto'), ('47', 'mm_autorizacion_resolver'), ('48', 'stock__estado_usado_estricto'),
  ('49', 'mm_presupuesto_crear'), ('49', 'stock__precio_historial'), ('50', 'is_crm_admin'), ('50', 'usuarios_autorizados__resguardo'),
  ('50', 'usuarios_autorizados__historial'), ('51', 'venta_items__sin_iphone_a_pedido'), ('51', 'stock__vendido_no_pasa_a_pedido')),
ei_restricciones(script, tabla, nombre) AS (VALUES
  ('45', 'stock', 'stock_estado_funcional_fk'), ('47', 'venta_items', 'venta_items_referencia_motivo_ck'),
  ('47', 'venta_items', 'venta_items_foto_origen_ck')),
-- Las políticas de usuarios del CRM tal como las deja el 50 (texto que devuelve PostgreSQL; "public." delante de las dos
-- funciones es la única variante admitida: depende de la ruta de búsqueda).
ei_pol AS (
  SELECT p.polname::text AS politica,
         CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' ELSE 'ALL' END AS cmd,
         p.polpermissive AS permisiva, p.polroles = '{0}'::oid[] AS para_todos,
         pg_catalog.regexp_replace(COALESCE(pg_catalog.pg_get_expr(p.polqual, p.polrelid), ''), 'public\.(is_crm_admin|is_authorized_user)\(', '\1(', 'g') AS usa,
         pg_catalog.regexp_replace(COALESCE(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid), ''), 'public\.(is_crm_admin|is_authorized_user)\(', '\1(', 'g') AS revisa
    FROM pg_catalog.pg_policy p WHERE p.polrelid = pg_catalog.to_regclass('public.usuarios_autorizados')),
ei_pol_50(politica, cmd, usa, revisa) AS (VALUES
  ('usuarios_autorizados_delete', 'DELETE', 'is_crm_admin()', ''),
  ('usuarios_autorizados_insert', 'INSERT', '', 'is_crm_admin()'),
  ('usuarios_autorizados_select_all', 'SELECT', 'is_authorized_user()', ''),
  ('usuarios_autorizados_select_own', 'SELECT', '((auth.role() = ''authenticated''::text) AND (email = (auth.jwt() ->> ''email''::text)))', ''),
  ('usuarios_autorizados_update', 'UPDATE', 'is_crm_admin()', 'is_crm_admin()')),
-- La regla "a pedido" tal como la deja el 51 (texto que devuelve PostgreSQL).
ei_regla_51(def) AS (VALUES (
  'CHECK (((NOT a_pedido) OR ((COALESCE(array_length(imeis, 1), 0) = 0) AND ((lower(btrim(COALESCE(categoria, ''''::text))) <> ALL (ARRAY[''iphone''::text, ''android''::text, ''mac''::text, ''ipad''::text])) OR ((lower(btrim(COALESCE(categoria, ''''::text))) = ''iphone''::text) AND (NOT (cantidad IS DISTINCT FROM 0)) AND (btrim(COALESCE(estado_producto, ''''::text)) = ''Nuevo / Sellado''::text))))))')),
-- Cada pieza: presente (cuenta para decir "el script se corrió"), correcta (está como la deja el script) y si es uno de
-- los disparadores que saca el 99 (en configuracion, venta_items y stock).
ei_componentes(script, componente, presente, correcto, lo_saca_el_99) AS (
  SELECT e.script, 'disparador ' || e.tabla || '.' || e.disparador, d.disparador IS NOT NULL,
         COALESCE(d.funcion = 'public.' || e.funcion AND d.tipo = e.tipo AND d.columnas = e.columnas AND d.con_condicion = e.con_condicion
                  AND d.habilitado = 'O' AND d.argumentos = 0, false),
         e.script IN ('46', '47', '48', '49') AND e.tabla IN ('configuracion', 'venta_items', 'stock')
    FROM ei_disp_esperados e LEFT JOIN ei_disp d ON d.tabla = e.tabla AND d.disparador = e.disparador
  UNION ALL
  SELECT t.script, CASE WHEN c.relkind = 'i' OR t.nombre LIKE '%\_idx' THEN 'índice ' ELSE 'tabla ' END || t.nombre, c.oid IS NOT NULL,
         COALESCE((c.relkind = 'i' AND x.indisvalid) OR (c.relkind = 'r' AND c.relrowsecurity), false), false
    FROM ei_tablas t
    LEFT JOIN pg_catalog.pg_class c ON c.oid = pg_catalog.to_regclass('public.' || t.nombre)
    LEFT JOIN pg_catalog.pg_index x ON x.indexrelid = c.oid
  UNION ALL
  SELECT k.script, 'columna ' || k.tabla || '.' || k.columna, a.attnum IS NOT NULL,
         COALESCE(k.columna <> 'es_admin' OR (a.atttypid = 'boolean'::regtype AND a.attnotnull
                  AND pg_catalog.pg_get_expr(df.adbin, df.adrelid) = 'false'), false) AND a.attnum IS NOT NULL, false
    FROM ei_columnas k
    LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = pg_catalog.to_regclass('public.' || k.tabla) AND a.attname = k.columna AND NOT a.attisdropped AND a.attnum > 0
    LEFT JOIN pg_catalog.pg_attrdef df ON df.adrelid = a.attrelid AND df.adnum = a.attnum
  UNION ALL
  SELECT f.script, 'función ' || f.nombre, p.oid IS NOT NULL,
         COALESCE(f.nombre <> 'is_crm_admin' OR (p.prosecdef AND p.provolatile = 's' AND p.prorettype = 'boolean'::regtype AND p.pronargs = 0), false)
           AND p.oid IS NOT NULL, false
    FROM ei_funciones f
    LEFT JOIN LATERAL (SELECT p.* FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                        WHERE n.nspname = 'public' AND p.proname = f.nombre ORDER BY p.pronargs LIMIT 1) p ON true
  UNION ALL
  SELECT r.script, 'restricción ' || r.tabla || '.' || r.nombre, k.oid IS NOT NULL, COALESCE(k.convalidated, false), false
    FROM ei_restricciones r
    LEFT JOIN pg_catalog.pg_constraint k ON k.conrelid = pg_catalog.to_regclass('public.' || r.tabla) AND k.conname = r.nombre
  UNION ALL
  -- 51: la regla "a pedido" ya existía antes; cuenta como del 51 solo si es la nueva (habla de "Nuevo / Sellado").
  SELECT '51', 'restricción stock.stock_a_pedido_sin_imei (la del 51)',
         COALESCE(pg_catalog.strpos(pg_catalog.pg_get_constraintdef(k.oid), 'Nuevo / Sellado') > 0, false),
         COALESCE(k.contype = 'c' AND k.convalidated AND pg_catalog.pg_get_constraintdef(k.oid) = (SELECT def FROM ei_regla_51), false), false
    FROM (SELECT 1) uno
    LEFT JOIN pg_catalog.pg_constraint k ON k.conrelid = pg_catalog.to_regclass('public.stock') AND k.conname = 'stock_a_pedido_sin_imei'
  UNION ALL
  SELECT '50', 'políticas de usuarios del CRM (las 5 del 50, con la seguridad por filas activa)',
         EXISTS (SELECT 1 FROM ei_pol WHERE usa LIKE '%is_crm_admin()%' OR revisa LIKE '%is_crm_admin()%'),
         (SELECT count(*) FROM ei_pol) = 5
         AND (SELECT count(*) FROM ei_pol p JOIN ei_pol_50 e USING (politica, cmd, usa, revisa) WHERE p.permisiva AND p.para_todos) = 5
         AND COALESCE((SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = pg_catalog.to_regclass('public.usuarios_autorizados')), false),
         false
  UNION ALL
  -- Permisos que el 50 saca (no cuentan para decir "se corrió": antes del 50 ya existían).
  SELECT '50', 'permisos sobre usuarios del CRM (sin vaciado ni disparadores para la web; service_role solo lee)', false,
         COALESCE(NOT pg_catalog.has_table_privilege('anon', pg_catalog.to_regclass('public.usuarios_autorizados'), 'TRUNCATE, TRIGGER, REFERENCES')
                  AND NOT pg_catalog.has_table_privilege('authenticated', pg_catalog.to_regclass('public.usuarios_autorizados'), 'TRUNCATE, TRIGGER, REFERENCES')
                  AND (NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role')
                       OR NOT pg_catalog.has_table_privilege(CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN 'service_role' ELSE 'postgres' END,
                                                             pg_catalog.to_regclass('public.usuarios_autorizados'), 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES')), false),
         false),
ei_estado AS (
  SELECT script,
         CASE WHEN NOT bool_or(presente) THEN 'no instalado'
              WHEN bool_and(correcto) THEN 'completo'
              WHEN script IN ('46', '47', '48', '49') AND COALESCE(bool_and(correcto) FILTER (WHERE NOT lo_saca_el_99), true)
                   AND NOT bool_or(presente) FILTER (WHERE lo_saca_el_99) THEN 'sin sus disparadores (como después del 99)'
              ELSE 'inconsistente' END AS estado,
         COALESCE(pg_catalog.string_agg(componente, ', ' ORDER BY componente) FILTER (WHERE NOT correcto), '') AS revisar
    FROM ei_componentes GROUP BY script) /* [estado-instalacion:fin] */
             SELECT 1 FROM ei_estado WHERE script IN ('50', '51') AND estado NOT IN ('completo', 'no instalado')) THEN
    RAISE EXCEPTION 'La protección de usuarios (50) o la regla "a pedido" (51) está a medias o cambiada: no se sacó nada. Correr el 21 y revisarlo antes.';
  END IF;
END $$;
-- 46 · configuracion
DROP TRIGGER IF EXISTS configuracion_ref_blue_alta_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_ref_blue_cambio_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_ref_blue_baja_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_ref_blue_historial_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_pagos_config_alta_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_pagos_config_cambio_tg ON public.configuracion;
DROP TRIGGER IF EXISTS configuracion_pagos_config_baja_tg ON public.configuracion;
-- 47 · venta_items
DROP TRIGGER IF EXISTS venta_items_foto_tg ON public.venta_items;
-- 48 y 49 · stock
DROP TRIGGER IF EXISTS stock_estado_usado_estricto ON public.stock;
DROP TRIGGER IF EXISTS stock_precio_historial_tg ON public.stock;
COMMIT;

-- ── Verificación (si esta consulta diera un ERROR, la transacción de arriba YA se confirmó: correr el 21) ──────────
WITH
-- [estado-instalacion:inicio] Bloque común de 20, 21 y 99 (la prueba exige que sea idéntico en los tres). Solo lee el
-- catálogo de la base: funciona aunque no esté instalado nada de 0.3.0. Para cada script (44 a 51) arma la lista de sus
-- piezas (tablas, columnas, funciones, disparadores, restricciones, políticas y permisos) y dice si cada una está y si está
-- como la deja el script. Muestra solo nombres del repositorio, nunca definiciones.
ei_disp AS (
  SELECT c.relname::text AS tabla, g.tgname::text AS disparador, pn.nspname || '.' || p.proname AS funcion, g.tgtype::int AS tipo,
         g.tgenabled::text AS habilitado, g.tgnargs::int AS argumentos, g.tgqual IS NOT NULL AS con_condicion,
         COALESCE((SELECT pg_catalog.array_agg(a.attname::text ORDER BY a.attname::text) FROM pg_catalog.unnest(g.tgattr::int2[]) k(n)
                    JOIN pg_catalog.pg_attribute a ON a.attrelid = g.tgrelid AND a.attnum = k.n), '{}'::text[]) AS columnas
    FROM pg_catalog.pg_trigger g
    JOIN pg_catalog.pg_class c ON c.oid = g.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_proc p ON p.oid = g.tgfoid JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
   WHERE n.nspname = 'public' AND NOT g.tgisinternal),
-- tipo: la suma de PostgreSQL (1 por fila, 2 antes, 4 alta, 8 baja, 16 cambio, 32 vaciado).
ei_disp_esperados(script, tabla, disparador, funcion, tipo, columnas, con_condicion) AS (VALUES
  ('44', 'comercial_usuarios', 'comercial_usuarios_historial_tg', 'comercial_usuarios__historial', 21, '{}'::text[], false),
  ('44', 'comercial_usuarios', 'comercial_usuarios_no_borrar_tg', 'comercial_usuarios__historial', 11, '{}', false),
  ('44', 'mm_operaciones', 'mm_operaciones_no_borrar_tg', 'mm_operaciones__no_borrar', 11, '{}', false),
  ('44', 'mm_operaciones', 'mm_operaciones_no_vaciar_tg', 'mm_operaciones__no_borrar', 34, '{}', false),
  ('45', 'autorizaciones', 'autorizaciones_no_borrar_tg', 'mm_canje__no_borrar', 11, '{}', false),
  ('45', 'canje_versiones', 'canje_versiones_fija_tg', 'mm_canje__version_fija', 19, '{}', false),
  ('45', 'canje_versiones', 'canje_versiones_no_borrar_tg', 'mm_canje__no_borrar', 11, '{}', false),
  ('45', 'canjes', 'canjes_no_borrar_tg', 'mm_canje__no_borrar', 11, '{}', false),
  ('46', 'configuracion', 'configuracion_ref_blue_alta_tg', 'configuracion__ref_blue', 7, '{}', true),
  ('46', 'configuracion', 'configuracion_ref_blue_cambio_tg', 'configuracion__ref_blue', 19, '{}', true),
  ('46', 'configuracion', 'configuracion_ref_blue_baja_tg', 'configuracion__ref_blue', 11, '{}', true),
  ('46', 'configuracion', 'configuracion_ref_blue_historial_tg', 'configuracion__ref_blue_historial', 21, '{}', true),
  ('46', 'configuracion', 'configuracion_pagos_config_alta_tg', 'configuracion__pagos_config', 7, '{}', true),
  ('46', 'configuracion', 'configuracion_pagos_config_cambio_tg', 'configuracion__pagos_config', 19, '{}', true),
  ('46', 'configuracion', 'configuracion_pagos_config_baja_tg', 'configuracion__pagos_config', 11, '{}', true),
  ('47', 'venta_items', 'venta_items_foto_tg', 'venta_items__foto', 23, '{}', false),
  ('48', 'stock', 'stock_estado_usado_estricto', 'stock__estado_usado_estricto', 23, '{}', false),
  ('49', 'stock', 'stock_precio_historial_tg', 'stock__precio_historial', 21, '{}', false),
  ('49', 'stock_precios_historial', 'stock_precios_historial_fijo_tg', 'stock_precios_historial__fijo', 27, '{}', false),
  ('49', 'mm_presupuestos', 'mm_presupuestos_fijo_tg', 'mm_presupuestos__fijo', 27, '{}', false),
  ('49', 'mm_envio_intentos', 'mm_envio_intentos_fijo_tg', 'mm_presupuestos__fijo', 11, '{}', false),
  ('49', 'mm_despachos', 'mm_despachos_fijo_tg', 'mm_presupuestos__fijo', 11, '{}', false),
  ('50', 'usuarios_autorizados', 'usuarios_autorizados__resguardo', 'usuarios_autorizados__resguardo', 31, '{}', false),
  ('50', 'usuarios_autorizados', 'usuarios_autorizados__historial', 'usuarios_autorizados__historial', 29, '{}', false),
  ('51', 'venta_items', 'venta_items__sin_iphone_a_pedido', 'venta_items__sin_iphone_a_pedido', 23, '{stock_id}', false),
  ('51', 'stock', 'stock__vendido_no_pasa_a_pedido', 'stock__vendido_no_pasa_a_pedido', 19, '{a_pedido,categoria}', false)),
-- Tablas e índices nuevos (todas las tablas nuevas tienen la seguridad por filas activa).
ei_tablas(script, nombre) AS (VALUES
  ('44', 'mm_config'), ('44', 'comercial_usuarios'), ('44', 'comercial_usuarios_historial'), ('44', 'mm_conversaciones'), ('44', 'mm_operaciones'),
  ('45', 'estado_usado_estetico'), ('45', 'estado_usado_funcional'), ('45', 'canje_configuracion'), ('45', 'canje_configuracion_historial'),
  ('45', 'canjes'), ('45', 'canje_versiones'), ('45', 'autorizaciones'),
  ('46', 'rubros_marca'), ('46', 'cotizacion_historial'), ('46', 'mm_costos_conceptos'), ('46', 'mm_costos_conceptos_historial'),
  ('47', 'venta_items_foto_modelo_idx'),
  ('49', 'stock_precios_historial'), ('49', 'mm_presupuesto_config'), ('49', 'mm_presupuestos'), ('49', 'mm_envio_intentos'), ('49', 'mm_despachos'),
  ('50', 'usuarios_autorizados_historial')),
ei_columnas(script, tabla, columna) AS (VALUES
  ('45', 'stock', 'estado_funcional'), ('50', 'usuarios_autorizados', 'es_admin'),
  ('47', 'venta_items', 'vendido_categoria'), ('47', 'venta_items', 'vendido_modelo'), ('47', 'venta_items', 'vendido_capacidad'),
  ('47', 'venta_items', 'vendido_estetico'), ('47', 'venta_items', 'vendido_funcional'), ('47', 'venta_items', 'vendido_bateria'),
  ('47', 'venta_items', 'vendido_foto_en'), ('47', 'venta_items', 'vendido_foto_origen'), ('47', 'venta_items', 'vendido_referencia_motivo'),
  ('47', 'venta_items', 'vendido_precio_usd'), ('47', 'venta_items', 'vendido_stock_id'), ('47', 'venta_items', 'vendido_venta_fecha'),
  ('47', 'venta_items', 'vendido_venta_creada'), ('47', 'venta_items', 'vendido_es_regalo')),
ei_funciones(script, nombre) AS (VALUES
  ('44', 'mm_generar_secreto'), ('44', 'mm_identidad'), ('44', 'mm__entrada'), ('45', 'mm_canje_registrar'), ('46', 'mm__cotizacion'),
  ('46', 'mm_catalogo'), ('47', 'venta_items__foto'), ('47', 'mm_autorizacion_resolver'), ('48', 'stock__estado_usado_estricto'),
  ('49', 'mm_presupuesto_crear'), ('49', 'stock__precio_historial'), ('50', 'is_crm_admin'), ('50', 'usuarios_autorizados__resguardo'),
  ('50', 'usuarios_autorizados__historial'), ('51', 'venta_items__sin_iphone_a_pedido'), ('51', 'stock__vendido_no_pasa_a_pedido')),
ei_restricciones(script, tabla, nombre) AS (VALUES
  ('45', 'stock', 'stock_estado_funcional_fk'), ('47', 'venta_items', 'venta_items_referencia_motivo_ck'),
  ('47', 'venta_items', 'venta_items_foto_origen_ck')),
-- Las políticas de usuarios del CRM tal como las deja el 50 (texto que devuelve PostgreSQL; "public." delante de las dos
-- funciones es la única variante admitida: depende de la ruta de búsqueda).
ei_pol AS (
  SELECT p.polname::text AS politica,
         CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' ELSE 'ALL' END AS cmd,
         p.polpermissive AS permisiva, p.polroles = '{0}'::oid[] AS para_todos,
         pg_catalog.regexp_replace(COALESCE(pg_catalog.pg_get_expr(p.polqual, p.polrelid), ''), 'public\.(is_crm_admin|is_authorized_user)\(', '\1(', 'g') AS usa,
         pg_catalog.regexp_replace(COALESCE(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid), ''), 'public\.(is_crm_admin|is_authorized_user)\(', '\1(', 'g') AS revisa
    FROM pg_catalog.pg_policy p WHERE p.polrelid = pg_catalog.to_regclass('public.usuarios_autorizados')),
ei_pol_50(politica, cmd, usa, revisa) AS (VALUES
  ('usuarios_autorizados_delete', 'DELETE', 'is_crm_admin()', ''),
  ('usuarios_autorizados_insert', 'INSERT', '', 'is_crm_admin()'),
  ('usuarios_autorizados_select_all', 'SELECT', 'is_authorized_user()', ''),
  ('usuarios_autorizados_select_own', 'SELECT', '((auth.role() = ''authenticated''::text) AND (email = (auth.jwt() ->> ''email''::text)))', ''),
  ('usuarios_autorizados_update', 'UPDATE', 'is_crm_admin()', 'is_crm_admin()')),
-- La regla "a pedido" tal como la deja el 51 (texto que devuelve PostgreSQL).
ei_regla_51(def) AS (VALUES (
  'CHECK (((NOT a_pedido) OR ((COALESCE(array_length(imeis, 1), 0) = 0) AND ((lower(btrim(COALESCE(categoria, ''''::text))) <> ALL (ARRAY[''iphone''::text, ''android''::text, ''mac''::text, ''ipad''::text])) OR ((lower(btrim(COALESCE(categoria, ''''::text))) = ''iphone''::text) AND (NOT (cantidad IS DISTINCT FROM 0)) AND (btrim(COALESCE(estado_producto, ''''::text)) = ''Nuevo / Sellado''::text))))))')),
-- Cada pieza: presente (cuenta para decir "el script se corrió"), correcta (está como la deja el script) y si es uno de
-- los disparadores que saca el 99 (en configuracion, venta_items y stock).
ei_componentes(script, componente, presente, correcto, lo_saca_el_99) AS (
  SELECT e.script, 'disparador ' || e.tabla || '.' || e.disparador, d.disparador IS NOT NULL,
         COALESCE(d.funcion = 'public.' || e.funcion AND d.tipo = e.tipo AND d.columnas = e.columnas AND d.con_condicion = e.con_condicion
                  AND d.habilitado = 'O' AND d.argumentos = 0, false),
         e.script IN ('46', '47', '48', '49') AND e.tabla IN ('configuracion', 'venta_items', 'stock')
    FROM ei_disp_esperados e LEFT JOIN ei_disp d ON d.tabla = e.tabla AND d.disparador = e.disparador
  UNION ALL
  SELECT t.script, CASE WHEN c.relkind = 'i' OR t.nombre LIKE '%\_idx' THEN 'índice ' ELSE 'tabla ' END || t.nombre, c.oid IS NOT NULL,
         COALESCE((c.relkind = 'i' AND x.indisvalid) OR (c.relkind = 'r' AND c.relrowsecurity), false), false
    FROM ei_tablas t
    LEFT JOIN pg_catalog.pg_class c ON c.oid = pg_catalog.to_regclass('public.' || t.nombre)
    LEFT JOIN pg_catalog.pg_index x ON x.indexrelid = c.oid
  UNION ALL
  SELECT k.script, 'columna ' || k.tabla || '.' || k.columna, a.attnum IS NOT NULL,
         COALESCE(k.columna <> 'es_admin' OR (a.atttypid = 'boolean'::regtype AND a.attnotnull
                  AND pg_catalog.pg_get_expr(df.adbin, df.adrelid) = 'false'), false) AND a.attnum IS NOT NULL, false
    FROM ei_columnas k
    LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = pg_catalog.to_regclass('public.' || k.tabla) AND a.attname = k.columna AND NOT a.attisdropped AND a.attnum > 0
    LEFT JOIN pg_catalog.pg_attrdef df ON df.adrelid = a.attrelid AND df.adnum = a.attnum
  UNION ALL
  SELECT f.script, 'función ' || f.nombre, p.oid IS NOT NULL,
         COALESCE(f.nombre <> 'is_crm_admin' OR (p.prosecdef AND p.provolatile = 's' AND p.prorettype = 'boolean'::regtype AND p.pronargs = 0), false)
           AND p.oid IS NOT NULL, false
    FROM ei_funciones f
    LEFT JOIN LATERAL (SELECT p.* FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                        WHERE n.nspname = 'public' AND p.proname = f.nombre ORDER BY p.pronargs LIMIT 1) p ON true
  UNION ALL
  SELECT r.script, 'restricción ' || r.tabla || '.' || r.nombre, k.oid IS NOT NULL, COALESCE(k.convalidated, false), false
    FROM ei_restricciones r
    LEFT JOIN pg_catalog.pg_constraint k ON k.conrelid = pg_catalog.to_regclass('public.' || r.tabla) AND k.conname = r.nombre
  UNION ALL
  -- 51: la regla "a pedido" ya existía antes; cuenta como del 51 solo si es la nueva (habla de "Nuevo / Sellado").
  SELECT '51', 'restricción stock.stock_a_pedido_sin_imei (la del 51)',
         COALESCE(pg_catalog.strpos(pg_catalog.pg_get_constraintdef(k.oid), 'Nuevo / Sellado') > 0, false),
         COALESCE(k.contype = 'c' AND k.convalidated AND pg_catalog.pg_get_constraintdef(k.oid) = (SELECT def FROM ei_regla_51), false), false
    FROM (SELECT 1) uno
    LEFT JOIN pg_catalog.pg_constraint k ON k.conrelid = pg_catalog.to_regclass('public.stock') AND k.conname = 'stock_a_pedido_sin_imei'
  UNION ALL
  SELECT '50', 'políticas de usuarios del CRM (las 5 del 50, con la seguridad por filas activa)',
         EXISTS (SELECT 1 FROM ei_pol WHERE usa LIKE '%is_crm_admin()%' OR revisa LIKE '%is_crm_admin()%'),
         (SELECT count(*) FROM ei_pol) = 5
         AND (SELECT count(*) FROM ei_pol p JOIN ei_pol_50 e USING (politica, cmd, usa, revisa) WHERE p.permisiva AND p.para_todos) = 5
         AND COALESCE((SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = pg_catalog.to_regclass('public.usuarios_autorizados')), false),
         false
  UNION ALL
  -- Permisos que el 50 saca (no cuentan para decir "se corrió": antes del 50 ya existían).
  SELECT '50', 'permisos sobre usuarios del CRM (sin vaciado ni disparadores para la web; service_role solo lee)', false,
         COALESCE(NOT pg_catalog.has_table_privilege('anon', pg_catalog.to_regclass('public.usuarios_autorizados'), 'TRUNCATE, TRIGGER, REFERENCES')
                  AND NOT pg_catalog.has_table_privilege('authenticated', pg_catalog.to_regclass('public.usuarios_autorizados'), 'TRUNCATE, TRIGGER, REFERENCES')
                  AND (NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role')
                       OR NOT pg_catalog.has_table_privilege(CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN 'service_role' ELSE 'postgres' END,
                                                             pg_catalog.to_regclass('public.usuarios_autorizados'), 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES')), false),
         false),
ei_estado AS (
  SELECT script,
         CASE WHEN NOT bool_or(presente) THEN 'no instalado'
              WHEN bool_and(correcto) THEN 'completo'
              WHEN script IN ('46', '47', '48', '49') AND COALESCE(bool_and(correcto) FILTER (WHERE NOT lo_saca_el_99), true)
                   AND NOT bool_or(presente) FILTER (WHERE lo_saca_el_99) THEN 'sin sus disparadores (como después del 99)'
              ELSE 'inconsistente' END AS estado,
         COALESCE(pg_catalog.string_agg(componente, ', ' ORDER BY componente) FILTER (WHERE NOT correcto), '') AS revisar
    FROM ei_componentes GROUP BY script) /* [estado-instalacion:fin] */,
quedan AS (
  SELECT tabla || '.' || disparador AS d FROM ei_disp
   WHERE disparador IN ('configuracion_ref_blue_alta_tg', 'configuracion_ref_blue_cambio_tg', 'configuracion_ref_blue_baja_tg',
                        'configuracion_ref_blue_historial_tg', 'configuracion_pagos_config_alta_tg', 'configuracion_pagos_config_cambio_tg',
                        'configuracion_pagos_config_baja_tg', 'venta_items_foto_tg', 'stock_estado_usado_estricto', 'stock_precio_historial_tg'))
SELECT * FROM (
  SELECT '99.1' AS id, 'Se sacaron los disparadores de los scripts 46 a 49 en configuracion, venta_items y stock' AS control,
         CASE WHEN NOT EXISTS (SELECT 1 FROM quedan) THEN '✅' ELSE '❌ quedan: ' || (SELECT pg_catalog.string_agg(d, ', ' ORDER BY d) FROM quedan) END AS resultado
  UNION ALL
  SELECT '99.2', 'Usuarios del CRM (50): protección completa (políticas, resguardo, historial, permisos), o el 50 no se había corrido',
         (SELECT CASE estado WHEN 'completo' THEN '✅ completa' WHEN 'no instalado' THEN '✅ (el 50 no se había corrido)'
                 ELSE '❌ ' || estado || ': ' || revisar END FROM ei_estado WHERE script = '50')
  UNION ALL
  SELECT '99.3', 'Regla "a pedido" (51): regla validada y sus dos disparadores activos, o el 51 no se había corrido',
         (SELECT CASE estado WHEN 'completo' THEN '✅ completa' WHEN 'no instalado' THEN '✅ (el 51 no se había corrido)'
                 ELSE '❌ ' || estado || ': ' || revisar END FROM ei_estado WHERE script = '51')
) v ORDER BY id;

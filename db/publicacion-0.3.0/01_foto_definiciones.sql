-- ============================================================================
--  01 · Foto de las definiciones de hoy (SOLO LECTURA) — para guardar en la computadora, NO para el chat
--
--  Dónde: SQL Editor de Supabase, proyecto iphonemood, en la etapa 1 (con los respaldos), antes de cualquier script.
--  Qué hace: lista cómo están hoy las cinco tablas que tocan los scripts (stock, ventas, venta_items, configuracion,
--  usuarios_autorizados): columnas, restricciones, índices, disparadores, políticas, seguridad por filas y permisos, más
--  la función is_authorized_user. No lee filas.
--  Qué hacer con el resultado: el botón de descarga del editor (CSV) y guardarlo en la misma carpeta que los respaldos,
--  con el nombre 01_definiciones_antes.csv. NO se pega en el chat ni se sube a ningún lado: las definiciones pueden
--  llevar textos escritos adentro. Sirve para, si hiciera falta, dejar algo exactamente como estaba.
-- ============================================================================
WITH t(tabla) AS (VALUES ('stock'), ('ventas'), ('venta_items'), ('configuracion'), ('usuarios_autorizados')),
r AS (SELECT t.tabla, c.oid FROM t JOIN pg_catalog.pg_class c ON c.oid = pg_catalog.to_regclass('public.' || t.tabla))
SELECT * FROM (
  SELECT 'columna' AS tipo, r.tabla, a.attname::text AS nombre,
         pg_catalog.format_type(a.atttypid, a.atttypmod) || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END
         || COALESCE(' DEFAULT ' || pg_catalog.pg_get_expr(d.adbin, d.adrelid), '') AS definicion
    FROM r JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped
    LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  UNION ALL
  SELECT 'restricción', r.tabla, k.conname::text, pg_catalog.pg_get_constraintdef(k.oid)
    FROM r JOIN pg_catalog.pg_constraint k ON k.conrelid = r.oid
  UNION ALL
  SELECT 'índice', r.tabla, i.relname::text, pg_catalog.pg_get_indexdef(i.oid)
    FROM r JOIN pg_catalog.pg_index x ON x.indrelid = r.oid JOIN pg_catalog.pg_class i ON i.oid = x.indexrelid
  UNION ALL
  SELECT 'disparador', r.tabla, g.tgname::text, pg_catalog.pg_get_triggerdef(g.oid) || ' [habilitado: ' || g.tgenabled::text || ']'
    FROM r JOIN pg_catalog.pg_trigger g ON g.tgrelid = r.oid AND NOT g.tgisinternal
  UNION ALL
  SELECT 'política', r.tabla, p.polname::text,
         CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' ELSE 'ALL' END
         || CASE WHEN p.polpermissive THEN ' PERMISSIVE' ELSE ' RESTRICTIVE' END
         || ' TO ' || (SELECT pg_catalog.string_agg(CASE WHEN o = 0 THEN 'public' ELSE pg_catalog.pg_get_userbyid(o) END, ', ') FROM pg_catalog.unnest(p.polroles) o)
         || COALESCE(' USING (' || pg_catalog.pg_get_expr(p.polqual, p.polrelid) || ')', '')
         || COALESCE(' WITH CHECK (' || pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) || ')', '')
    FROM r JOIN pg_catalog.pg_policy p ON p.polrelid = r.oid
  UNION ALL
  SELECT 'tabla', r.tabla, 'seguridad por filas y permisos',
         'RLS ' || CASE WHEN c.relrowsecurity THEN 'activa' ELSE 'apagada' END || CASE WHEN c.relforcerowsecurity THEN ' (forzada)' ELSE '' END
         || ' · réplica ' || c.relreplident::text || ' · permisos ' || COALESCE(c.relacl::text, '(los de siempre)')
    FROM r JOIN pg_catalog.pg_class c ON c.oid = r.oid
  UNION ALL
  SELECT 'permiso de columna', r.tabla, a.attname::text, a.attacl::text
    FROM r JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid AND a.attacl IS NOT NULL
  UNION ALL
  SELECT 'función', 'usuarios_autorizados', 'is_authorized_user()', pg_catalog.pg_get_functiondef(p.oid)
    FROM pg_catalog.pg_proc p WHERE p.oid = pg_catalog.to_regprocedure('public.is_authorized_user()')
) v ORDER BY tabla, tipo, nombre;

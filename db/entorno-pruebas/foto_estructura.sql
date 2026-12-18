-- MOOD MANAGER 0.3.0 - FOTO DE LA ESTRUCTURA DEL CRM (mm-foto-estructura-2)
--
-- SOLO LECTURA. Es UNA sola consulta SELECT sobre el catalogo de PostgreSQL (pg_catalog). No cambia nada.
-- NO lee ninguna fila de ninguna tabla (ni clientes, ni ventas, ni usuarios, ni stock), ni la boveda (vault),
-- ni las tareas programadas (cron), ni la configuracion de la base, ni los valores actuales de las secuencias.
-- Trae solo los "planos" del esquema public: tablas, columnas, restricciones, relaciones, indices, funciones, vistas,
-- disparadores, seguridad por filas (RLS), politicas, permisos y duenos.
--
-- ANTES de entregar nada, la propia consulta revisa los planos (patrones de credenciales y de datos personales, y la
-- configuracion propia de cada funcion). Si encuentra algo, NO entrega la foto: devuelve una sola fila
-- "mm-foto-RECHAZADA" con la lista de objetos y que parece (nunca el valor). Los disparadores que llaman a internet
-- (webhooks de Supabase, pg_net, http, o una funcion que los usa) van SIN su definicion, solo el nombre.
--
-- Donde se corre: Supabase -> proyecto REAL -> SQL Editor -> New query -> pegar todo -> Run -> Export -> Download CSV.
-- La herramienta db/entorno-pruebas/armar.mjs (modo "foto") lee ese CSV, verifica que este completo (huella md5),
-- lo vuelve a revisar y lo carga en la base de PRUEBAS. Despues corre ESTA MISMA consulta en la base de pruebas y
-- compara objeto por objeto: si algo difiere, no queda nada cargado.
-- Guia: docs/fase2-crm/ENTORNO_AISLADO_0.3.0.md (repo de Mood Manager), seccion 3, paso 4.
--
-- Nota: pg_catalog se busca siempre primero (salvo que el search_path lo nombre; si lo nombra, la foto se rechaza),
-- asi que ningun objeto de public puede reemplazar a las funciones del catalogo que usa esta consulta.
WITH
patrones(categoria, tipo, re, i) AS (VALUES
-- PATRONES-INICIO (armar.mjs lee esta misma lista para su segunda revision: una sola fuente)
  ('credencial', 'token JWT', 'eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}', false),
  ('credencial', 'clave de Supabase', 'sb_(secret|publishable)_[A-Za-z0-9_-]{10,}', false),
  ('credencial', 'clave de un servicio', '(sk|pk|rk)_(live|test)_[A-Za-z0-9]{10,}|sk-(ant-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|EAA[A-Za-z0-9]{30,}', false),
  ('credencial', 'clave privada', '-----BEGIN [A-Z ]*PRIVATE KEY-----', false),
  ('credencial', 'direccion de base de datos con clave', 'postgres(ql)?://[^ \t\r\n:''"/]+:[^ \t\r\n@''"]+@', true),
  ('credencial', 'Bearer con un token escrito', 'bearer[ \t]+[A-Za-z0-9._~+/=-]{16,}', true),
  ('credencial', 'clave o secreto asignado', '(password|passwd|pwd|secret|secreto|token|api_?key|apikey|contrasena|private_?key)[A-Za-z0-9_]*[ \t]*(:=|=>|=|:)[ \t]*''[^'' \t]{8,}''', true),
  ('credencial', 'clave en una variable declarada', '(password|passwd|pwd|secret|secreto|token|api_?key|apikey|contrasena)[A-Za-z0-9_]*[ \t]+[A-Za-z][A-Za-z0-9_ ()]*[ \t]*(:=|=|default)[ \t]*''[^'' \t]{8,}''', true),
  ('credencial', 'clave en un JSON o en un encabezado', '[''"](x-)?(api[_-]?key|apikey|authorization|token|secret|password|access[_-]?token|client[_-]?secret|private[_-]?key)[''"][ \t]*[:,][ \t]*[''"][^''" \t]{8,}', true),
  ('credencial', 'clave en una cadena de conexion', 'password[ \t]*=[ \t]*[^ \t''"&;]{6,}', true),
  ('credencial', 'clave en una direccion web', '[?&](token|key|apikey|api_key|secret|password|access_token|sig|signature|auth)=[^&''" \t]{8,}', true),
  ('credencial', 'configuracion con un valor escrito', 'set[ \t]+"?[a-z_][a-z0-9_.]*\.[a-z0-9_]+"?[ \t]+(to|=)[ \t]+''', true),
  ('credencial', 'texto largo al azar (posible clave)', '(?<![A-Za-z0-9+/_-])(?=[A-Za-z0-9+/_-]*[A-Z])(?=[A-Za-z0-9+/_-]*[a-z])(?=[A-Za-z0-9+/_-]*[0-9])[A-Za-z0-9+/_-]{32,}', false),
  ('credencial', 'numero hexadecimal largo (posible clave o huella)', '(?<![0-9A-Za-z])[0-9a-fA-F]{40,}(?![0-9A-Za-z])', false),
  ('credencial', 'instala extensiones o conexiones externas', 'create[ \t\r\n]+(extension|server|foreign[ \t\r\n]+data[ \t\r\n]+wrapper|user[ \t\r\n]+mapping)|alter[ \t\r\n]+extension|dblink_connect', true),
  ('personal', 'correo electronico', '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}', false),
  ('personal', 'telefono', '\+[0-9][0-9 -]{9,16}[0-9]|(?<![0-9])549?[0-9]{10}(?![0-9])|(?<![0-9])[0-9]{2,4}[ -][0-9]{3,4}[ -][0-9]{4}(?![0-9])', false),
  ('personal', 'CUIT o DNI', '(?<![0-9])[0-9]{2}-[0-9]{8}-[0-9](?![0-9])|(?<![0-9])[0-9]{1,2}\.[0-9]{3}\.[0-9]{3}(?![0-9])', false),
  ('llamada', 'llama a internet o a tareas programadas', 'net\.[a-z_]+[ \t]*\(|http_(get|post|put|patch|delete|head|request)[ \t]*\(|extensions\.http[a-z_]*[ \t]*\(|dblink[a-z_]*[ \t]*\(|cron\.[a-z_]+[ \t]*\(|supabase_functions\.|pg_background[a-z_]*[ \t]*\(', true)
-- PATRONES-FIN
),
pub AS (SELECT n.oid FROM pg_namespace n WHERE n.nspname = 'public'),
rel AS (
  SELECT c.oid, c.relname, c.relkind, c.relpersistence, c.reloptions, c.relispartition, c.relreplident, c.relowner,
         format('%I.%I', 'public', c.relname) AS nombre
    FROM pg_class c
   WHERE c.relnamespace = (SELECT oid FROM pub) AND c.relname <> 'entorno_pruebas'
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
),
identidad AS (
  SELECT d.refobjid AS tabla, d.refobjsubid AS col, s.seqrelid, s.seqincrement, s.seqmin, s.seqmax, s.seqstart, s.seqcache, s.seqcycle,
         format('%I.%I', sn.nspname, sc.relname) AS secuencia
    FROM pg_depend d
    JOIN pg_class sc ON sc.oid = d.objid AND sc.relkind = 'S'
    JOIN pg_namespace sn ON sn.oid = sc.relnamespace
    JOIN pg_sequence s ON s.seqrelid = sc.oid
   WHERE d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass AND d.deptype = 'i'
),
columnas AS (
  SELECT a.attrelid AS rel, a.attnum,
         format('%I %s', a.attname, format_type(a.atttypid, a.atttypmod))
      || CASE WHEN a.attcollation <> 0 AND a.attcollation <> ty.typcollation THEN ' COLLATE ' || a.attcollation::regcollation::text ELSE '' END
      || CASE WHEN a.attidentity IN ('a', 'd') THEN
              CASE a.attidentity WHEN 'a' THEN ' GENERATED ALWAYS AS IDENTITY' ELSE ' GENERATED BY DEFAULT AS IDENTITY' END
           || format(' (SEQUENCE NAME %s INCREMENT BY %s MINVALUE %s MAXVALUE %s START WITH %s CACHE %s%s)', i.secuencia, i.seqincrement,
                     i.seqmin, i.seqmax, i.seqstart, i.seqcache, CASE WHEN i.seqcycle THEN ' CYCLE' ELSE ' NO CYCLE' END)
         ELSE '' END
      || CASE WHEN a.attgenerated = 's' THEN ' GENERATED ALWAYS AS (' || pg_get_expr(ad.adbin, ad.adrelid) || ') STORED'
              WHEN a.attgenerated = '' AND ad.adbin IS NOT NULL THEN ' DEFAULT ' || pg_get_expr(ad.adbin, ad.adrelid)
              ELSE '' END
      || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END AS def
    FROM pg_attribute a
    JOIN pg_type ty ON ty.oid = a.atttypid
    LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
    LEFT JOIN identidad i ON i.tabla = a.attrelid AND i.col = a.attnum
   WHERE a.attrelid IN (SELECT r.oid FROM rel r WHERE r.relkind = 'r') AND a.attnum > 0 AND NOT a.attisdropped
),
disparadores AS (
  SELECT tg.oid, r.nombre AS tabla, tg.tgname, tg.tgenabled, fn.nspname AS esquema_funcion, f.proname AS funcion,
         (fn.nspname IN ('supabase_functions', 'net')
          OR EXISTS (SELECT 1 FROM pg_depend d JOIN pg_extension e ON e.oid = d.refobjid
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = f.oid AND d.deptype = 'e'
                        AND e.extname IN ('pg_net', 'http', 'dblink', 'postgres_fdw', 'pg_cron', 'wrappers', 'pg_background'))
          OR EXISTS (SELECT 1 FROM patrones pt WHERE pt.categoria = 'llamada' AND f.prosrc ~* pt.re)) AS externo
    FROM pg_trigger tg
    JOIN rel r ON r.oid = tg.tgrelid
    JOIN pg_proc f ON f.oid = tg.tgfoid
    JOIN pg_namespace fn ON fn.oid = f.pronamespace
   WHERE NOT tg.tgisinternal
),
objetos AS (
  SELECT 'tipo' AS clase, format('%I.%I', 'public', t.typname) AS nombre,
         format('CREATE TYPE %I.%I AS ENUM (%s)', 'public', t.typname,
                (SELECT coalesce(string_agg(quote_literal(e.enumlabel), ', ' ORDER BY e.enumsortorder), '') FROM pg_enum e WHERE e.enumtypid = t.oid)) AS ddl,
         pg_get_userbyid(t.typowner)::text AS dueno, NULL::text AS estado
    FROM pg_type t
   WHERE t.typnamespace = (SELECT oid FROM pub) AND t.typtype = 'e'
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e')
  UNION ALL
  SELECT 'secuencia', r.nombre,
         format('CREATE SEQUENCE %s AS %s INCREMENT BY %s MINVALUE %s MAXVALUE %s START WITH %s CACHE %s%s', r.nombre, format_type(s.seqtypid, NULL),
                s.seqincrement, s.seqmin, s.seqmax, s.seqstart, s.seqcache, CASE WHEN s.seqcycle THEN ' CYCLE' ELSE ' NO CYCLE' END),
         pg_get_userbyid(r.relowner)::text, NULL
    FROM rel r JOIN pg_sequence s ON s.seqrelid = r.oid
   WHERE r.relkind = 'S' AND NOT EXISTS (SELECT 1 FROM identidad i WHERE i.seqrelid = r.oid)
  UNION ALL
  SELECT 'tabla', r.nombre,
         format('CREATE %sTABLE %s (%s)%s', CASE WHEN r.relpersistence = 'u' THEN 'UNLOGGED ' ELSE '' END, r.nombre,
                (SELECT coalesce(string_agg(c.def, ', ' ORDER BY c.attnum), '') FROM columnas c WHERE c.rel = r.oid),
                coalesce(' WITH (' || array_to_string(r.reloptions, ', ') || ')', '')),
         pg_get_userbyid(r.relowner)::text, NULL
    FROM rel r WHERE r.relkind = 'r' AND NOT r.relispartition
  UNION ALL
  SELECT CASE p.prokind WHEN 'p' THEN 'procedimiento' ELSE 'funcion' END, p.oid::regprocedure::text, pg_get_functiondef(p.oid),
         pg_get_userbyid(p.proowner)::text, NULL
    FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
   WHERE p.pronamespace = (SELECT oid FROM pub) AND p.prokind IN ('f', 'p') AND l.lanname IN ('sql', 'plpgsql')
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  UNION ALL
  SELECT 'vista', r.nombre,
         format('CREATE VIEW %s%s AS %s', r.nombre, coalesce(' WITH (' || array_to_string(r.reloptions, ', ') || ')', ''), pg_get_viewdef(r.oid)),
         pg_get_userbyid(r.relowner)::text, NULL
    FROM rel r WHERE r.relkind = 'v'
  UNION ALL
  SELECT 'secuencia_de', r.nombre, format('ALTER SEQUENCE %s OWNED BY %s.%I', r.nombre, t.nombre, a.attname), NULL, NULL
    FROM rel r
    JOIN pg_depend d ON d.classid = 'pg_class'::regclass AND d.objid = r.oid AND d.deptype = 'a' AND d.refclassid = 'pg_class'::regclass AND d.refobjsubid > 0
    JOIN rel t ON t.oid = d.refobjid
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid
   WHERE r.relkind = 'S'
  UNION ALL
  SELECT CASE WHEN con.contype = 'f' THEN 'clave_foranea' ELSE 'restriccion' END, format('%s.%I', r.nombre, con.conname),
         format('ALTER TABLE %s ADD CONSTRAINT %I %s', r.nombre, con.conname, pg_get_constraintdef(con.oid)), NULL, NULL
    FROM pg_constraint con JOIN rel r ON r.oid = con.conrelid
   WHERE r.relkind = 'r' AND con.contype IN ('p', 'u', 'c', 'f', 'x')
  UNION ALL
  SELECT 'indice', format('%I.%I', 'public', ic.relname), pg_get_indexdef(i.indexrelid), NULL, NULL
    FROM pg_index i JOIN rel t ON t.oid = i.indrelid AND t.relkind = 'r' JOIN pg_class ic ON ic.oid = i.indexrelid
   WHERE NOT EXISTS (SELECT 1 FROM pg_constraint con WHERE con.conindid = i.indexrelid AND con.conrelid = i.indrelid AND con.contype IN ('p', 'u', 'x'))
  UNION ALL
  SELECT 'identidad_replica', r.nombre,
         format('ALTER TABLE %s REPLICA IDENTITY %s', r.nombre,
                CASE r.relreplident WHEN 'f' THEN 'FULL' WHEN 'n' THEN 'NOTHING'
                     ELSE 'USING INDEX ' || (SELECT format('%I', ic.relname) FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid
                                              WHERE i.indrelid = r.oid AND i.indisreplident) END), NULL, NULL
    FROM rel r WHERE r.relkind = 'r' AND r.relreplident <> 'd'
  UNION ALL
  SELECT 'disparador', format('%s.%I', dp.tabla, dp.tgname), pg_get_triggerdef(dp.oid), NULL, dp.tgenabled::text
    FROM disparadores dp WHERE NOT dp.externo
),
-- Permisos (las mismas consultas que armar.mjs usa para compararlos: SQL_OBJETOS_BASE y SQL_PERMISOS).
perm_o AS (
    SELECT CASE p.prokind WHEN 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END AS tipo, p.oid::regprocedure::text AS nombre,
           COALESCE(p.proacl, acldefault('f'::"char", p.proowner)) AS acl, NULL::oid AS rel
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    UNION ALL
    SELECT CASE WHEN c.relkind = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, c.oid::regclass::text,
           COALESCE(c.relacl, acldefault((CASE WHEN c.relkind = 'S' THEN 's' ELSE 'r' END)::"char", c.relowner)), c.oid
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S') AND c.relname <> 'entorno_pruebas'
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
),
perm_todos AS (
    SELECT o.tipo, o.nombre, NULL::text AS columna, a.grantee, a.privilege_type, a.is_grantable
      FROM perm_o o CROSS JOIN LATERAL aclexplode(o.acl) a
    UNION ALL
    SELECT o.tipo, o.nombre, att.attname::text, a.grantee, a.privilege_type, a.is_grantable
      FROM perm_o o JOIN pg_attribute att ON att.attrelid = o.rel AND att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL
      CROSS JOIN LATERAL aclexplode(att.attacl) a
),
perm_filas AS (
  SELECT t.tipo, t.nombre, t.columna, CASE WHEN t.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END AS rol, t.privilege_type AS priv, t.is_grantable AS da
    FROM perm_todos t LEFT JOIN pg_roles r ON r.oid = t.grantee
   WHERE t.grantee = 0 OR r.rolname = ANY (ARRAY['anon', 'authenticated', 'service_role'])
),
-- RLS y politicas (las mismas consultas que armar.mjs usa para compararlas: SQL_RLS y SQL_POLITICAS).
rls_tablas AS (
  SELECT format('%I.%I', n.nspname, c.relname) AS tabla, c.relrowsecurity AS rls, c.relforcerowsecurity AS forzada
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> 'entorno_pruebas'
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
),
politicas AS (
  SELECT format('%I.%I', schemaname, tablename) AS tabla, policyname AS nombre, permissive AS tipo, roles::text[] AS roles, cmd AS orden,
         qual AS usando, with_check AS chequeo
    FROM pg_policies WHERE schemaname = 'public' AND tablename <> 'entorno_pruebas'
),
-- La revision ANTES de entregar: si algo coincide con un patron de credencial o de dato personal, no se entrega la foto.
textos AS (
  SELECT o.clase, o.nombre, o.ddl AS t FROM objetos o
  UNION ALL
  SELECT 'politica', p.tabla || ' ' || p.nombre, coalesce(p.usando, '') || ' ' || coalesce(p.chequeo, '') FROM politicas p
),
sospechas AS (
  SELECT DISTINCT x.clase, x.nombre, pt.tipo
    FROM textos x JOIN patrones pt ON pt.categoria IN ('credencial', 'personal') AND CASE WHEN pt.i THEN x.t ~* pt.re ELSE x.t ~ pt.re END
  UNION
  SELECT CASE p.prokind WHEN 'p' THEN 'procedimiento' ELSE 'funcion' END, p.oid::regprocedure::text,
         'configuracion propia de la funcion (' || split_part(cfg, '=', 1) || ')'
    FROM pg_proc p CROSS JOIN LATERAL unnest(p.proconfig) AS cfg
   WHERE p.pronamespace = (SELECT oid FROM pub) AND p.prokind IN ('f', 'p')
     AND split_part(cfg, '=', 1) NOT IN ('search_path', 'statement_timeout', 'lock_timeout', 'work_mem')
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  UNION
  SELECT 'configuracion', 'search_path', 'el search_path nombra pg_catalog' WHERE current_setting('search_path') ~* 'pg_catalog'
),
foto AS (
  SELECT json_build_object(
    'formato', 'mm-foto-estructura-2',
    'version', current_setting('server_version_num')::int,
    'version_texto', current_setting('server_version'),
    'search_path', current_setting('search_path'),
    'usuario', current_user::text,
    'colacion', (SELECT json_build_object('collate', d.datcollate, 'ctype', d.datctype) FROM pg_database d WHERE d.datname = current_database()),
    'tiene_stock', to_regclass('public.stock') IS NOT NULL,
    'tiene_marca_pruebas', to_regclass('public.entorno_pruebas') IS NOT NULL,
    'extensiones', (SELECT coalesce(json_agg(json_build_object('nombre', e.extname, 'esquema', n.nspname, 'version', e.extversion) ORDER BY e.extname), '[]'::json)
                      FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname <> 'plpgsql'),
    'objetos', (SELECT coalesce(json_agg(json_build_object('clase', o.clase, 'nombre', o.nombre, 'ddl', o.ddl, 'dueno', o.dueno, 'estado', o.estado)
                                         ORDER BY o.clase, o.nombre), '[]'::json) FROM objetos o),
    'excluidos', (SELECT coalesce(json_agg(json_build_object('clase', 'disparador', 'nombre', format('%s.%I', dp.tabla, dp.tgname),
                                                             'motivo', format('llama a %I.%I (internet)', dp.esquema_funcion, dp.funcion)) ORDER BY dp.tabla, dp.tgname), '[]'::json)
                    FROM disparadores dp WHERE dp.externo),
    'no_soportado', json_build_object(
        'tablas_particionadas', (SELECT count(*) FROM rel r WHERE r.relkind = 'p' OR r.relispartition),
        'herencia', (SELECT count(*) FROM pg_inherits h JOIN rel r ON r.oid = h.inhrelid),
        'vistas_materializadas', (SELECT count(*) FROM rel r WHERE r.relkind = 'm'),
        'tablas_foraneas', (SELECT count(*) FROM rel r WHERE r.relkind = 'f'),
        'tipos_compuestos', (SELECT count(*) FROM rel r WHERE r.relkind = 'c'),
        'reglas', (SELECT count(*) FROM pg_rewrite w JOIN rel r ON r.oid = w.ev_class WHERE w.rulename <> '_RETURN'),
        'otros_tipos', (SELECT count(*) FROM pg_type t WHERE t.typnamespace = (SELECT oid FROM pub) AND t.typtype IN ('d', 'r', 'm')
                          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e')),
        'agregados_o_ventana', (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = (SELECT oid FROM pub) AND p.prokind IN ('a', 'w')
                          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')),
        'otros_lenguajes', (SELECT count(*) FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
                             WHERE p.pronamespace = (SELECT oid FROM pub) AND p.prokind IN ('f', 'p') AND l.lanname NOT IN ('sql', 'plpgsql')
                               AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')),
        'operadores', (SELECT count(*) FROM pg_operator o WHERE o.oprnamespace = (SELECT oid FROM pub)
                          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_operator'::regclass AND d.objid = o.oid AND d.deptype = 'e')),
        'estadisticas', (SELECT count(*) FROM pg_statistic_ext s WHERE s.stxnamespace = (SELECT oid FROM pub)),
        'secuencias_unlogged', (SELECT count(*) FROM rel r WHERE r.relkind = 'S' AND r.relpersistence = 'u'),
        'columnas_virtuales', (SELECT count(*) FROM pg_attribute a JOIN rel r ON r.oid = a.attrelid
                                WHERE a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated <> '' AND a.attgenerated <> 's'),
        'vistas_con_valores_por_defecto', (SELECT count(*) FROM pg_attrdef ad JOIN rel r ON r.oid = ad.adrelid WHERE r.relkind = 'v'),
        'indices_invalidos', (SELECT count(*) FROM pg_index i JOIN rel r ON r.oid = i.indrelid WHERE NOT (i.indisvalid AND i.indisready AND i.indislive)),
        'disparadores_internos_cambiados', (SELECT count(*) FROM pg_trigger tg JOIN rel r ON r.oid = tg.tgrelid WHERE tg.tgisinternal AND tg.tgenabled <> 'O'),
        'publicacion_filtrada', (SELECT count(*) FROM pg_publication_rel pr JOIN pg_publication pb ON pb.oid = pr.prpubid JOIN rel r ON r.oid = pr.prrelid
                                  WHERE pb.pubname = 'supabase_realtime' AND (pr.prqual IS NOT NULL OR pr.prattrs IS NOT NULL)),
        'publicacion_de_todas_las_tablas', (SELECT count(*) FROM pg_publication pb WHERE pb.pubname = 'supabase_realtime' AND pb.puballtables)),
    'permisos', json_build_object(
        'objetos', (SELECT coalesce(json_agg(json_build_object('tipo', o.tipo, 'nombre', o.nombre) ORDER BY o.tipo, o.nombre), '[]'::json) FROM perm_o o),
        'filas', (SELECT coalesce(json_agg(row_to_json(f) ORDER BY f.tipo, f.nombre, f.columna, f.rol, f.priv), '[]'::json) FROM perm_filas f)),
    'permisos_esquema', (SELECT coalesce(json_agg(json_build_object('rol', CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END, 'priv', a.privilege_type, 'da', a.is_grantable)
                                                  ORDER BY CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END, a.privilege_type), '[]'::json)
                           FROM pg_namespace n CROSS JOIN LATERAL aclexplode(COALESCE(n.nspacl, acldefault('n'::"char", n.nspowner))) a LEFT JOIN pg_roles r ON r.oid = a.grantee
                          WHERE n.nspname = 'public' AND (a.grantee = 0 OR r.rolname = ANY (ARRAY['anon', 'authenticated', 'service_role']))),
    'permisos_tipos', (SELECT coalesce(json_agg(json_build_object('tipo', format('%I.%I', 'public', t.typname), 'rol', CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END,
                                                                  'priv', a.privilege_type, 'da', a.is_grantable)
                                                ORDER BY t.typname, CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END, a.privilege_type), '[]'::json)
                         FROM pg_type t CROSS JOIN LATERAL aclexplode(COALESCE(t.typacl, acldefault('T'::"char", t.typowner))) a LEFT JOIN pg_roles r ON r.oid = a.grantee
                        WHERE t.typnamespace = (SELECT oid FROM pub) AND t.typtype = 'e'
                          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e')
                          AND (a.grantee = 0 OR r.rolname = ANY (ARRAY['anon', 'authenticated', 'service_role']))),
    'otros_roles', (SELECT coalesce(json_agg(DISTINCT r.rolname::text), '[]'::json) FROM perm_todos t JOIN pg_roles r ON r.oid = t.grantee
                     WHERE r.rolname <> ALL (ARRAY['anon', 'authenticated', 'service_role', 'supabase_admin', current_user::text])),
    'rls', json_build_object(
        'tablas', (SELECT coalesce(json_agg(row_to_json(x) ORDER BY x.tabla), '[]'::json) FROM rls_tablas x),
        'politicas', (SELECT coalesce(json_agg(row_to_json(x) ORDER BY x.tabla, x.nombre), '[]'::json) FROM politicas x)),
    'publicacion', (SELECT coalesce(json_agg(format('%I.%I', pt.schemaname, pt.tablename) ORDER BY pt.tablename), '[]'::json)
                      FROM pg_publication_tables pt WHERE pt.pubname = 'supabase_realtime' AND pt.schemaname = 'public')
  )::text AS t
)
SELECT 'mm-foto-estructura-2' AS marca, n AS parte, ceil(length(f.t) / 60000.0)::int AS de, md5(f.t) AS md5_total,
       substr(f.t, (n - 1) * 60000 + 1, 60000) AS contenido
  FROM foto f CROSS JOIN LATERAL generate_series(1, ceil(length(f.t) / 60000.0)::int) AS n
 WHERE NOT EXISTS (SELECT 1 FROM sospechas)
UNION ALL
SELECT 'mm-foto-RECHAZADA', 1, 1, '',
       (SELECT json_agg(json_build_object('clase', s.clase, 'nombre', s.nombre, 'que', s.tipo) ORDER BY s.clase, s.nombre, s.tipo)::text FROM sospechas s)
 WHERE EXISTS (SELECT 1 FROM sospechas)
 ORDER BY 2;

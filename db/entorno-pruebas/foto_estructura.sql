-- MOOD MANAGER 0.3.0 - FOTO DE LA ESTRUCTURA DEL CRM (mm-foto-estructura-3)
--
-- SOLO LECTURA. Es UNA sola consulta SELECT sobre el catalogo de PostgreSQL (pg_catalog). No cambia nada.
-- NO lee ninguna fila de ninguna tabla (ni clientes, ni ventas, ni usuarios, ni stock), ni la boveda (vault),
-- ni las tareas programadas (cron), ni la configuracion de la base, ni los valores actuales de las secuencias.
-- Trae solo los "planos" del esquema public: tablas, columnas, restricciones, relaciones, indices, funciones, vistas,
-- disparadores, seguridad por filas (RLS), politicas, permisos (tambien los predeterminados) y duenos.
--
-- ANTES de entregar nada, la propia consulta revisa TODO lo que entregaria (patrones de credenciales y de datos personales,
-- y la configuracion propia de cada funcion). Si encuentra algo, NO entrega la foto: devuelve una sola fila
-- "mm-foto-RECHAZADA" con la lista de objetos y que parece (nunca el valor; si el nombre tambien parece sensible, lo oculta).
-- Los disparadores que llaman a internet (webhooks de Supabase, pg_net, http, o una funcion propia que los usa, aunque sea a
-- traves de otras funciones propias) van SIN su definicion ni sus argumentos, solo el nombre.
--
-- Todas las tablas, funciones y tipos del catalogo van con su esquema (pg_catalog.): ningun objeto de la base puede
-- ocupar su lugar. Las unicas funciones que se llaman son las de lectura del propio PostgreSQL.
--
-- Donde se corre: Supabase -> proyecto REAL -> SQL Editor -> New query -> pegar todo -> Run -> Export -> Download CSV.
-- La herramienta db/entorno-pruebas/armar.mjs (modo "foto") lee ese CSV, verifica que este completo (huella md5, tambien
-- contra la que se ve en el SQL Editor), lo vuelve a revisar y lo carga en la base de PRUEBAS. Despues corre ESTA MISMA
-- consulta en la base de pruebas y compara todo: si algo difiere, no queda nada cargado.
-- Guia: docs/fase2-crm/ENTORNO_AISLADO_0.3.0.md (repo de Mood Manager), seccion 3, paso 4.
WITH RECURSIVE
patrones(categoria, tipo, re, i) AS (VALUES
-- PATRONES-INICIO (armar.mjs lee esta misma lista para su segunda revision: una sola fuente)
  ('credencial', 'token JWT', 'eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]+)?', false),
  ('credencial', 'clave de Supabase', 'sb_(secret|publishable)_[A-Za-z0-9_-]{10,}', false),
  ('credencial', 'clave de un servicio', '(sk|pk|rk)_(live|test)_[A-Za-z0-9]{10,}|sk-(ant-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|EAA[A-Za-z0-9]{30,}', false),
  ('credencial', 'clave privada', '-----BEGIN [A-Z ]*PRIVATE KEY-----', false),
  ('credencial', 'direccion de base de datos con clave', 'postgres(ql)?://[^\s:''"/]+:[^\s@''"]+@', true),
  ('credencial', 'Bearer con un token escrito', 'bearer\s+[A-Za-z0-9._~+/=-]{16,}', true),
  ('credencial', 'encabezado de autenticacion escrito', '''(bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}''', true),
  ('credencial', 'clave o secreto asignado', '(password|passwd|pwd|secret|secreto|token|api_?key|apikey|contrasena|private_?key)[A-Za-z0-9_]*\s*(:=|=>|=|:)\s*(''[^'']{8,}''|\$[A-Za-z_]*\$[^$]{8,}\$)', true),
  ('credencial', 'clave en una variable declarada', '(password|passwd|pwd|secret|secreto|token|api_?key|apikey|contrasena)[A-Za-z0-9_]*\s+[A-Za-z][A-Za-z0-9_ ()]*\s*(:=|=|default)\s*(''[^'']{8,}''|\$[A-Za-z_]*\$[^$]{8,}\$)', true),
  ('credencial', 'clave en un JSON o en un encabezado', '[''"](x-)?(api[_-]?key|apikey|authorization|token|secret|password|access[_-]?token|client[_-]?secret|private[_-]?key)[''"]\s*[:,]\s*[''"][^''"]{6,}[''"](?!\s*\|\|)', true),
  ('credencial', 'clave en una cadena de conexion', '(host|dbname|user)\s*=\s*[^\s'']+[^'']*(?<![A-Za-z0-9_])password\s*=\s*[^\s''&;]{4,}|(?<![A-Za-z0-9_])password\s*=\s*[^\s''&;]{4,}[^'']*\s(host|dbname|user)\s*=', true),
  ('credencial', 'clave en una direccion web', '[?&](token|key|apikey|api_key|secret|password|access_token|sig|signature|auth|code)=[^&''"\s]{6,}', true),
  ('credencial', 'posible clave en la ruta de una direccion web', 'https?://[^\s''"/]+(/[^\s''"/?#]*)*/(?=[^\s''"/?#]*[0-9])(?=[^\s''"/?#]*[A-Za-z])[A-Za-z0-9_-]{10,}', true),
  ('credencial', 'configuracion con un valor escrito', 'set\s+"?[a-z_][a-z0-9_.]*\.[a-z0-9_]+"?\s+(to|=)\s+''', true),
  ('credencial', 'texto largo al azar (posible clave)', '(?<=[''"=:/])(?=[A-Za-z0-9+/_-]*[A-Z])(?=[A-Za-z0-9+/_-]*[a-z])(?=[A-Za-z0-9+/_-]*[0-9])[A-Za-z0-9+/_-]{32,}', false),
  ('credencial', 'numero hexadecimal largo (posible clave o huella)', '(?<![0-9A-Za-z])[0-9a-fA-F]{40,}(?![0-9A-Za-z])', false),
  ('credencial', 'instala extensiones o conexiones externas', 'create\s+(extension|server|foreign\s+data\s+wrapper|user\s+mapping)|alter\s+extension|dblink_connect', true),
  ('personal', 'correo electronico', '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}', false),
  ('personal', 'telefono', '\+[0-9][0-9 -]{9,16}[0-9]|(?<![0-9A-Za-z-])549?[0-9]{10}(?![0-9A-Za-z-])|(?<![0-9A-Za-z-])[0-9]{2,4}[ -][0-9]{3,4}[ -][0-9]{4}(?![0-9A-Za-z-])|(?<![A-Za-z])(tel|telefono|celular|whatsapp|phone|movil)[^0-9\n]{0,15}[0-9]{8,13}(?![0-9])', true),
  ('personal', 'CUIT o DNI', '(?<![0-9])[0-9]{2}-[0-9]{8}-[0-9](?![0-9])|(?<![0-9.])[0-9]{1,2}\.[0-9]{3}\.(?!000)[0-9]{3}(?![0-9.])|(?<![A-Za-z])(cuit|cuil)[^0-9\n]{0,15}[0-9]{11}(?![0-9])|(?<![A-Za-z])(dni|documento)[^0-9\n]{0,15}[0-9]{7,8}(?![0-9])', true),
  ('llamada', 'llama a internet o a tareas programadas', 'net\.[a-z_]+\s*\(|http_(get|post|put|patch|delete|head|request)\s*\(|extensions\.http[a-z_]*\s*\(|dblink[a-z_]*\s*\(|cron\.[a-z_]+\s*\(|supabase_functions\.|pg_background[a-z_]*\s*\(', true)
-- PATRONES-FIN
),
pub AS (SELECT n.oid FROM pg_catalog.pg_namespace n WHERE n.nspname = 'public'),
yo AS (SELECT r.oid, r.rolname FROM pg_catalog.pg_roles r WHERE r.rolname = current_user),
rel AS (
  SELECT c.oid, c.relname, c.relkind, c.relpersistence, c.reloptions, c.relispartition, c.relreplident, c.relowner,
         pg_catalog.format('%I.%I', 'public', c.relname) AS nombre
    FROM pg_catalog.pg_class c
   WHERE c.relnamespace = (SELECT oid FROM pub) AND c.relname <> 'entorno_pruebas'
     AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_class'::pg_catalog.regclass AND d.objid = c.oid AND d.deptype = 'e')
),
funcs AS (
  SELECT p.oid, p.proname, p.prosrc, p.prokind, p.prolang, p.proowner, p.proacl, p.proconfig
    FROM pg_catalog.pg_proc p
   WHERE p.pronamespace = (SELECT oid FROM pub)
     AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid = p.oid AND d.deptype = 'e')
),
identidad AS (
  SELECT d.refobjid AS tabla, d.refobjsubid AS col, s.seqrelid, s.seqtypid, s.seqincrement, s.seqmin, s.seqmax, s.seqstart, s.seqcache, s.seqcycle,
         pg_catalog.format('%I.%I', sn.nspname, sc.relname) AS secuencia
    FROM pg_catalog.pg_depend d
    JOIN pg_catalog.pg_class sc ON sc.oid = d.objid AND sc.relkind = 'S'
    JOIN pg_catalog.pg_namespace sn ON sn.oid = sc.relnamespace
    JOIN pg_catalog.pg_sequence s ON s.seqrelid = sc.oid
   WHERE d.classid = 'pg_catalog.pg_class'::pg_catalog.regclass AND d.refclassid = 'pg_catalog.pg_class'::pg_catalog.regclass AND d.deptype = 'i'
),
columnas AS (
  SELECT a.attrelid AS rel, a.attnum,
         pg_catalog.format('%I %s', a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod))
      || CASE WHEN a.attcollation <> 0 AND a.attcollation <> ty.typcollation THEN ' COLLATE ' || a.attcollation::pg_catalog.regcollation::pg_catalog.text ELSE '' END
      || CASE WHEN a.attidentity IN ('a', 'd') THEN
              CASE a.attidentity WHEN 'a' THEN ' GENERATED ALWAYS AS IDENTITY' ELSE ' GENERATED BY DEFAULT AS IDENTITY' END
           || pg_catalog.format(' (SEQUENCE NAME %s INCREMENT BY %s MINVALUE %s MAXVALUE %s START WITH %s CACHE %s%s)', i.secuencia,
                     i.seqincrement, i.seqmin, i.seqmax, i.seqstart, i.seqcache, CASE WHEN i.seqcycle THEN ' CYCLE' ELSE ' NO CYCLE' END)
         ELSE '' END
      || CASE WHEN a.attgenerated = 's' THEN ' GENERATED ALWAYS AS (' || pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) || ') STORED'
              WHEN a.attgenerated = '' AND ad.adbin IS NOT NULL THEN ' DEFAULT ' || pg_catalog.pg_get_expr(ad.adbin, ad.adrelid)
              ELSE '' END
      || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END AS def
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_type ty ON ty.oid = a.atttypid
    LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
    LEFT JOIN identidad i ON i.tabla = a.attrelid AND i.col = a.attnum
   WHERE a.attrelid IN (SELECT r.oid FROM rel r WHERE r.relkind = 'r') AND a.attnum > 0 AND NOT a.attisdropped
),
-- Funciones propias que llaman a internet, directa o indirectamente (una funcion propia que nombra a otra que llama, a
-- cualquier profundidad). Es por nombre: ante la duda se considera que llama (solo hace que se excluyan mas disparadores).
llaman(oid) AS (
  SELECT f.oid FROM funcs f WHERE EXISTS (SELECT 1 FROM patrones pt WHERE pt.categoria = 'llamada' AND f.prosrc ~* pt.re)
  UNION
  SELECT f.oid FROM llaman l JOIN funcs g ON g.oid = l.oid JOIN funcs f ON f.prosrc ~* ('(^|[^A-Za-z0-9_$])"?' || pg_catalog.regexp_replace(g.proname, '([^A-Za-z0-9_])', '\\\1', 'g') || '"?\s*\(')
),
disparadores AS (
  SELECT tg.oid, r.nombre AS tabla, tg.tgname, tg.tgenabled, fn.nspname AS esquema_funcion, f.proname AS funcion,
         (fn.nspname IN ('supabase_functions', 'net')
          OR EXISTS (SELECT 1 FROM pg_catalog.pg_depend d JOIN pg_catalog.pg_extension e ON e.oid = d.refobjid
                      WHERE d.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid = f.oid AND d.deptype = 'e'
                        AND e.extname IN ('pg_net', 'http', 'dblink', 'postgres_fdw', 'pg_cron', 'wrappers', 'pg_background'))
          OR f.oid IN (SELECT l.oid FROM llaman l)) AS externo
    FROM pg_catalog.pg_trigger tg
    JOIN rel r ON r.oid = tg.tgrelid
    JOIN pg_catalog.pg_proc f ON f.oid = tg.tgfoid
    JOIN pg_catalog.pg_namespace fn ON fn.oid = f.pronamespace
   WHERE NOT tg.tgisinternal
),
objetos AS (
  SELECT 'tipo' AS clase, pg_catalog.format('%I.%I', 'public', t.typname) AS nombre,
         pg_catalog.format('CREATE TYPE %I.%I AS ENUM (%s)', 'public', t.typname,
                (SELECT coalesce(pg_catalog.string_agg(pg_catalog.quote_literal(e.enumlabel), ', ' ORDER BY e.enumsortorder), '') FROM pg_catalog.pg_enum e WHERE e.enumtypid = t.oid)) AS ddl,
         pg_catalog.pg_get_userbyid(t.typowner)::pg_catalog.text AS dueno, NULL::pg_catalog.text AS estado
    FROM pg_catalog.pg_type t
   WHERE t.typnamespace = (SELECT oid FROM pub) AND t.typtype = 'e'
     AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_type'::pg_catalog.regclass AND d.objid = t.oid AND d.deptype = 'e')
  UNION ALL
  SELECT 'secuencia', r.nombre,
         pg_catalog.format('CREATE SEQUENCE %s AS %s INCREMENT BY %s MINVALUE %s MAXVALUE %s START WITH %s CACHE %s%s', r.nombre, pg_catalog.format_type(s.seqtypid, NULL),
                s.seqincrement, s.seqmin, s.seqmax, s.seqstart, s.seqcache, CASE WHEN s.seqcycle THEN ' CYCLE' ELSE ' NO CYCLE' END),
         pg_catalog.pg_get_userbyid(r.relowner)::pg_catalog.text, NULL
    FROM rel r JOIN pg_catalog.pg_sequence s ON s.seqrelid = r.oid
   WHERE r.relkind = 'S' AND NOT EXISTS (SELECT 1 FROM identidad i WHERE i.seqrelid = r.oid)
  UNION ALL
  SELECT 'tabla', r.nombre,
         pg_catalog.format('CREATE %sTABLE %s (%s)%s', CASE WHEN r.relpersistence = 'u' THEN 'UNLOGGED ' ELSE '' END, r.nombre,
                (SELECT coalesce(pg_catalog.string_agg(c.def, ', ' ORDER BY c.attnum), '') FROM columnas c WHERE c.rel = r.oid),
                coalesce(' WITH (' || pg_catalog.array_to_string(r.reloptions, ', ') || ')', '')),
         pg_catalog.pg_get_userbyid(r.relowner)::pg_catalog.text, NULL
    FROM rel r WHERE r.relkind = 'r' AND NOT r.relispartition
  UNION ALL
  SELECT CASE f.prokind WHEN 'p' THEN 'procedimiento' ELSE 'funcion' END, f.oid::pg_catalog.regprocedure::pg_catalog.text, pg_catalog.pg_get_functiondef(f.oid),
         pg_catalog.pg_get_userbyid(f.proowner)::pg_catalog.text, NULL
    FROM funcs f JOIN pg_catalog.pg_language l ON l.oid = f.prolang
   WHERE f.prokind IN ('f', 'p') AND l.lanname IN ('sql', 'plpgsql')
  UNION ALL
  SELECT 'vista', r.nombre,
         pg_catalog.format('CREATE VIEW %s%s AS %s', r.nombre, coalesce(' WITH (' || pg_catalog.array_to_string(r.reloptions, ', ') || ')', ''), pg_catalog.pg_get_viewdef(r.oid)),
         pg_catalog.pg_get_userbyid(r.relowner)::pg_catalog.text, NULL
    FROM rel r WHERE r.relkind = 'v'
  UNION ALL
  SELECT 'secuencia_de', r.nombre, pg_catalog.format('ALTER SEQUENCE %s OWNED BY %s.%I', r.nombre, t.nombre, a.attname), NULL, NULL
    FROM rel r
    JOIN pg_catalog.pg_depend d ON d.classid = 'pg_catalog.pg_class'::pg_catalog.regclass AND d.objid = r.oid AND d.deptype = 'a'
                               AND d.refclassid = 'pg_catalog.pg_class'::pg_catalog.regclass AND d.refobjsubid > 0
    JOIN rel t ON t.oid = d.refobjid
    JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid
   WHERE r.relkind = 'S'
  UNION ALL
  SELECT CASE WHEN con.contype = 'f' THEN 'clave_foranea' ELSE 'restriccion' END, pg_catalog.format('%s.%I', r.nombre, con.conname),
         pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT %I %s', r.nombre, con.conname, pg_catalog.pg_get_constraintdef(con.oid)), NULL, NULL
    FROM pg_catalog.pg_constraint con JOIN rel r ON r.oid = con.conrelid
   WHERE r.relkind = 'r' AND con.contype IN ('p', 'u', 'c', 'f', 'x')
  UNION ALL
  SELECT 'indice', pg_catalog.format('%I.%I', 'public', ic.relname), pg_catalog.pg_get_indexdef(i.indexrelid), NULL, NULL
    FROM pg_catalog.pg_index i JOIN rel t ON t.oid = i.indrelid AND t.relkind = 'r' JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
   WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint con WHERE con.conindid = i.indexrelid AND con.conrelid = i.indrelid AND con.contype IN ('p', 'u', 'x'))
  UNION ALL
  SELECT 'identidad_replica', r.nombre,
         pg_catalog.format('ALTER TABLE %s REPLICA IDENTITY %s', r.nombre,
                CASE r.relreplident WHEN 'f' THEN 'FULL' WHEN 'n' THEN 'NOTHING'
                     ELSE 'USING INDEX ' || (SELECT pg_catalog.format('%I', ic.relname) FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
                                              WHERE i.indrelid = r.oid AND i.indisreplident) END), NULL, NULL
    FROM rel r
   WHERE r.relkind = 'r' AND (r.relreplident IN ('f', 'n')
                              OR (r.relreplident = 'i' AND EXISTS (SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid = r.oid AND i.indisreplident)))
  UNION ALL
  SELECT 'disparador', pg_catalog.format('%s.%I', dp.tabla, dp.tgname), pg_catalog.pg_get_triggerdef(dp.oid), NULL, dp.tgenabled::pg_catalog.text
    FROM disparadores dp WHERE NOT dp.externo
),
-- Permisos (las mismas consultas que armar.mjs usa para compararlos: SQL_OBJETOS_BASE y SQL_PERMISOS; aca con el dueno).
perm_o AS (
    SELECT CASE f.prokind WHEN 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END AS tipo, f.oid::pg_catalog.regprocedure::pg_catalog.text AS nombre,
           COALESCE(f.proacl, pg_catalog.acldefault('f'::pg_catalog."char", f.proowner)) AS acl, NULL::pg_catalog.oid AS rel, f.proowner AS dueno
      FROM funcs f WHERE f.prokind IN ('f', 'p')
    UNION ALL
    SELECT CASE WHEN c.relkind = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, c.oid::pg_catalog.regclass::pg_catalog.text,
           COALESCE(c.relacl, pg_catalog.acldefault((CASE WHEN c.relkind = 'S' THEN 's' ELSE 'r' END)::pg_catalog."char", c.relowner)), c.oid, c.relowner
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S') AND c.relname <> 'entorno_pruebas'
       AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_class'::pg_catalog.regclass AND d.objid = c.oid AND d.deptype = 'e')
),
perm_todos AS (
    SELECT o.tipo, o.nombre, NULL::pg_catalog.text AS columna, a.grantee, a.privilege_type, a.is_grantable, o.dueno
      FROM perm_o o CROSS JOIN LATERAL pg_catalog.aclexplode(o.acl) a
    UNION ALL
    SELECT o.tipo, o.nombre, att.attname::pg_catalog.text, a.grantee, a.privilege_type, a.is_grantable, o.dueno
      FROM perm_o o JOIN pg_catalog.pg_attribute att ON att.attrelid = o.rel AND att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL
      CROSS JOIN LATERAL pg_catalog.aclexplode(att.attacl) a
),
perm_filas AS (
  SELECT t.tipo, t.nombre, t.columna, CASE WHEN t.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END AS rol, t.privilege_type AS priv, t.is_grantable AS da
    FROM perm_todos t LEFT JOIN pg_catalog.pg_roles r ON r.oid = t.grantee
   WHERE t.grantee = 0 OR r.rolname = ANY (ARRAY['anon', 'authenticated', 'service_role'])
),
acl_esquema AS (
  SELECT a.grantee, a.privilege_type, a.is_grantable, n.nspowner AS dueno
    FROM pg_catalog.pg_namespace n CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(n.nspacl, pg_catalog.acldefault('n'::pg_catalog."char", n.nspowner))) a
   WHERE n.nspname = 'public'
),
acl_tipos AS (
  SELECT t.typname, a.grantee, a.privilege_type, a.is_grantable, t.typowner AS dueno
    FROM pg_catalog.pg_type t CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(t.typacl, pg_catalog.acldefault('T'::pg_catalog."char", t.typowner))) a
   WHERE t.typnamespace = (SELECT oid FROM pub) AND t.typtype = 'e'
     AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_type'::pg_catalog.regclass AND d.objid = t.oid AND d.deptype = 'e')
),
-- Permisos predeterminados (los que reciben los objetos que se creen despues, por ejemplo con los scripts) de quien corre la
-- consulta, en general y en public. En general, si no hay ninguno escrito, valen los de fabrica de PostgreSQL.
predeterminados AS (
  SELECT '' AS esquema, k.tipo, a.grantee, a.privilege_type, a.is_grantable
    FROM (VALUES ('r', 'r'), ('S', 's'), ('f', 'f'), ('T', 'T'), ('n', 'n')) AS k(tipo, fabrica)
    LEFT JOIN pg_catalog.pg_default_acl d ON d.defaclrole = (SELECT oid FROM yo) AND d.defaclnamespace = 0 AND d.defaclobjtype = k.tipo::pg_catalog."char"
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(d.defaclacl, pg_catalog.acldefault(k.fabrica::pg_catalog."char", (SELECT oid FROM yo)))) a
  UNION ALL
  SELECT 'public', d.defaclobjtype::pg_catalog.text, a.grantee, a.privilege_type, a.is_grantable
    FROM pg_catalog.pg_default_acl d CROSS JOIN LATERAL pg_catalog.aclexplode(d.defaclacl) a
   WHERE d.defaclrole = (SELECT oid FROM yo) AND d.defaclnamespace = (SELECT oid FROM pub)
),
-- RLS y politicas (las mismas consultas que armar.mjs usa para compararlas: SQL_RLS y SQL_POLITICAS).
rls_tablas AS (
  SELECT pg_catalog.format('%I.%I', n.nspname, c.relname) AS tabla, c.relrowsecurity AS rls, c.relforcerowsecurity AS forzada
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> 'entorno_pruebas'
     AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_class'::pg_catalog.regclass AND d.objid = c.oid AND d.deptype = 'e')
),
politicas AS (
  SELECT pg_catalog.format('%I.%I', schemaname, tablename) AS tabla, policyname::pg_catalog.text AS nombre, permissive AS tipo, roles::pg_catalog.text[] AS roles,
         cmd AS orden, qual AS usando, with_check AS chequeo
    FROM pg_catalog.pg_policies WHERE schemaname = 'public' AND tablename <> 'entorno_pruebas'
),
contemplados(rol) AS (VALUES ('agentes_revisor'), ('agentes_ro'), ('supabase_admin')),
foto AS (
  SELECT pg_catalog.json_build_object(
    'formato', 'mm-foto-estructura-3',
    'version', pg_catalog.current_setting('server_version_num')::pg_catalog.int4,
    'version_texto', pg_catalog.current_setting('server_version'),
    'search_path', pg_catalog.current_setting('search_path'),
    'usuario', current_user::pg_catalog.text,
    'colacion', (SELECT pg_catalog.json_build_object('collate', d.datcollate::pg_catalog.text, 'ctype', d.datctype::pg_catalog.text, 'proveedor', d.datlocprovider::pg_catalog.text,
                        'locale', coalesce(pg_catalog.to_jsonb(d) ->> 'datlocale', pg_catalog.to_jsonb(d) ->> 'daticulocale', ''), 'version', coalesce(d.datcollversion, ''))
                   FROM pg_catalog.pg_database d WHERE d.datname = pg_catalog.current_database()),
    'tiene_stock', pg_catalog.to_regclass('public.stock') IS NOT NULL,
    'tiene_marca_pruebas', pg_catalog.to_regclass('public.entorno_pruebas') IS NOT NULL,
    'extensiones', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('nombre', e.extname::pg_catalog.text, 'esquema', n.nspname::pg_catalog.text, 'version', e.extversion) ORDER BY e.extname), '[]'::pg_catalog.json)
                      FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace WHERE e.extname <> 'plpgsql'),
    'objetos', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('clase', o.clase, 'nombre', o.nombre, 'ddl', o.ddl, 'dueno', o.dueno, 'estado', o.estado)
                                         ORDER BY o.clase, o.nombre), '[]'::pg_catalog.json) FROM objetos o),
    'excluidos', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('clase', 'disparador', 'nombre', pg_catalog.format('%s.%I', dp.tabla, dp.tgname),
                                                             'motivo', pg_catalog.format('llama a %I.%I (internet)', dp.esquema_funcion, dp.funcion)) ORDER BY dp.tabla, dp.tgname), '[]'::pg_catalog.json)
                    FROM disparadores dp WHERE dp.externo),
    'no_soportado', pg_catalog.json_build_object(
        'tablas_particionadas', (SELECT pg_catalog.count(*) FROM rel r WHERE r.relkind = 'p' OR r.relispartition),
        'herencia', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_inherits h JOIN rel r ON r.oid = h.inhrelid),
        'vistas_materializadas', (SELECT pg_catalog.count(*) FROM rel r WHERE r.relkind = 'm'),
        'tablas_foraneas', (SELECT pg_catalog.count(*) FROM rel r WHERE r.relkind = 'f'),
        'tipos_compuestos', (SELECT pg_catalog.count(*) FROM rel r WHERE r.relkind = 'c'),
        'reglas', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_rewrite w JOIN rel r ON r.oid = w.ev_class WHERE w.rulename <> '_RETURN'),
        'otros_tipos', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_type t WHERE t.typnamespace = (SELECT oid FROM pub) AND t.typtype IN ('d', 'r', 'm')
                          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_type'::pg_catalog.regclass AND d.objid = t.oid AND d.deptype = 'e')),
        'tipos_base', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_type t WHERE t.typnamespace = (SELECT oid FROM pub) AND t.typtype IN ('b', 'p') AND t.typcategory <> 'A'
                          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_type'::pg_catalog.regclass AND d.objid = t.oid AND d.deptype = 'e')),
        'agregados_o_ventana', (SELECT pg_catalog.count(*) FROM funcs f WHERE f.prokind IN ('a', 'w')),
        'otros_lenguajes', (SELECT pg_catalog.count(*) FROM funcs f JOIN pg_catalog.pg_language l ON l.oid = f.prolang WHERE f.prokind IN ('f', 'p') AND l.lanname NOT IN ('sql', 'plpgsql')),
        'operadores', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_operator o WHERE o.oprnamespace = (SELECT oid FROM pub)
                          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_operator'::pg_catalog.regclass AND d.objid = o.oid AND d.deptype = 'e')),
        'estadisticas', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_statistic_ext s WHERE s.stxnamespace = (SELECT oid FROM pub)),
        'secuencias_unlogged', (SELECT pg_catalog.count(*) FROM rel r WHERE r.relkind = 'S' AND r.relpersistence = 'u'),
        'columnas_virtuales', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_attribute a JOIN rel r ON r.oid = a.attrelid
                                WHERE a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated <> '' AND a.attgenerated <> 's'),
        'vistas_con_valores_por_defecto', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_attrdef ad JOIN rel r ON r.oid = ad.adrelid WHERE r.relkind = 'v'),
        'identidad_con_otro_tipo', (SELECT pg_catalog.count(*) FROM identidad i JOIN rel r ON r.oid = i.tabla
                                     JOIN pg_catalog.pg_attribute a ON a.attrelid = i.tabla AND a.attnum = i.col WHERE a.atttypid <> i.seqtypid),
        'indices_invalidos', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_index i JOIN rel r ON r.oid = i.indrelid WHERE NOT (i.indisvalid AND i.indisready AND i.indislive)),
        'identidad_replica_sin_indice', (SELECT pg_catalog.count(*) FROM rel r WHERE r.relkind = 'r' AND r.relreplident = 'i'
                                          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid = r.oid AND i.indisreplident)),
        'disparadores_internos_cambiados', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger tg JOIN rel r ON r.oid = tg.tgrelid WHERE tg.tgisinternal AND tg.tgenabled <> 'O'),
        'publicacion_filtrada', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_publication_rel pr JOIN pg_catalog.pg_publication pb ON pb.oid = pr.prpubid JOIN rel r ON r.oid = pr.prrelid
                                  WHERE pb.pubname = 'supabase_realtime' AND (pr.prqual IS NOT NULL OR pr.prattrs IS NOT NULL)),
        'publicacion_de_todas_las_tablas', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_publication pb WHERE pb.pubname = 'supabase_realtime' AND pb.puballtables),
        'publicacion_por_esquema', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_publication_namespace pn JOIN pg_catalog.pg_publication pb ON pb.oid = pn.pnpubid
                                     WHERE pb.pubname = 'supabase_realtime')),
    'permisos', pg_catalog.json_build_object(
        'objetos', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('tipo', o.tipo, 'nombre', o.nombre) ORDER BY o.tipo, o.nombre), '[]'::pg_catalog.json) FROM perm_o o),
        'filas', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.row_to_json(f) ORDER BY f.tipo, f.nombre, f.columna, f.rol, f.priv), '[]'::pg_catalog.json) FROM perm_filas f)),
    'permisos_dueno', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('tipo', t.tipo, 'nombre', t.nombre, 'columna', t.columna, 'priv', t.privilege_type, 'da', t.is_grantable)
                                                    ORDER BY t.tipo, t.nombre, t.columna, t.privilege_type), '[]'::pg_catalog.json)
                         FROM perm_todos t WHERE t.grantee = t.dueno),
    'permisos_esquema', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('rol', CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END, 'priv', a.privilege_type, 'da', a.is_grantable)
                                                  ORDER BY CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END, a.privilege_type), '[]'::pg_catalog.json)
                           FROM acl_esquema a LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
                          WHERE a.grantee = 0 OR r.rolname = ANY (ARRAY['anon', 'authenticated', 'service_role'])),
    'permisos_tipos', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('tipo', pg_catalog.format('%I.%I', 'public', a.typname), 'rol', CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END,
                                                                  'priv', a.privilege_type, 'da', a.is_grantable)
                                                ORDER BY a.typname, CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END, a.privilege_type), '[]'::pg_catalog.json)
                         FROM acl_tipos a LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
                        WHERE a.grantee = 0 OR r.rolname = ANY (ARRAY['anon', 'authenticated', 'service_role'])),
    'permisos_predeterminados', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('esquema', p.esquema, 'tipo', p.tipo, 'rol', CASE WHEN p.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END,
                                                                            'priv', p.privilege_type, 'da', p.is_grantable)
                                                          ORDER BY p.esquema, p.tipo, CASE WHEN p.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END, p.privilege_type), '[]'::pg_catalog.json)
                                   FROM predeterminados p LEFT JOIN pg_catalog.pg_roles r ON r.oid = p.grantee
                                  WHERE p.grantee = 0 OR r.rolname = ANY (ARRAY['anon', 'authenticated', 'service_role', current_user::pg_catalog.text])),
    -- Roles con permisos que no se copian (ni el dueno ni los tres de Supabase): los contemplados se informan; otro frena la carga.
    'otros_roles', (SELECT coalesce(pg_catalog.json_agg(DISTINCT x.rolname), '[]'::pg_catalog.json) FROM (
                       SELECT r.rolname::pg_catalog.text AS rolname FROM perm_todos t JOIN pg_catalog.pg_roles r ON r.oid = t.grantee WHERE t.grantee <> t.dueno
                       UNION SELECT r.rolname::pg_catalog.text FROM acl_esquema a JOIN pg_catalog.pg_roles r ON r.oid = a.grantee WHERE a.grantee <> a.dueno
                       UNION SELECT r.rolname::pg_catalog.text FROM acl_tipos a JOIN pg_catalog.pg_roles r ON r.oid = a.grantee WHERE a.grantee <> a.dueno) x
                     WHERE x.rolname <> ALL (ARRAY['anon', 'authenticated', 'service_role', current_user::pg_catalog.text])),
    'roles_contemplados', (SELECT pg_catalog.json_agg(c.rol ORDER BY c.rol) FROM contemplados c),
    'roles', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('rol', r.rolname::pg_catalog.text, 'super', r.rolsuper, 'bypassrls', r.rolbypassrls, 'hereda', r.rolinherit,
                        'miembro_de', (SELECT coalesce(pg_catalog.json_agg(g.rolname::pg_catalog.text ORDER BY g.rolname), '[]'::pg_catalog.json)
                                         FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles g ON g.oid = m.roleid WHERE m.member = r.oid)) ORDER BY r.rolname), '[]'::pg_catalog.json)
                FROM pg_catalog.pg_roles r WHERE r.rolname = ANY (ARRAY['anon', 'authenticated', 'service_role', current_user::pg_catalog.text])),
    'rls', pg_catalog.json_build_object(
        'tablas', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.row_to_json(x) ORDER BY x.tabla), '[]'::pg_catalog.json) FROM rls_tablas x),
        'politicas', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.row_to_json(x) ORDER BY x.tabla, x.nombre), '[]'::pg_catalog.json) FROM politicas x)),
    'publicacion', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.format('%I.%I', pt.schemaname, pt.tablename) ORDER BY pt.tablename), '[]'::pg_catalog.json)
                      FROM pg_catalog.pg_publication_tables pt WHERE pt.pubname = 'supabase_realtime' AND pt.schemaname = 'public'),
    'publicacion_opciones', coalesce((SELECT pg_catalog.json_build_object('existe', true, 'insert', pb.pubinsert, 'update', pb.pubupdate, 'delete', pb.pubdelete,
                                              'truncate', pb.pubtruncate, 'raiz', pb.pubviaroot)
                                        FROM pg_catalog.pg_publication pb WHERE pb.pubname = 'supabase_realtime'),
                                     pg_catalog.json_build_object('existe', false, 'insert', false, 'update', false, 'delete', false, 'truncate', false, 'raiz', false))
  )::pg_catalog.text AS t
),
-- La revision ANTES de entregar: si algo de lo que se entregaria coincide con un patron de credencial o de dato personal,
-- o una funcion tiene una configuracion propia fuera de la lista revisada, NO se entrega la foto.
textos AS (
  SELECT o.clase, o.nombre, o.nombre || ' ' || o.ddl AS t FROM objetos o
  UNION ALL
  SELECT 'politica', p.tabla || '.' || p.nombre,
         p.nombre || ' ' || pg_catalog.array_to_string(p.roles, ' ') || ' ' || coalesce(p.usando, '') || ' ' || coalesce(p.chequeo, '') FROM politicas p
),
config AS (
  SELECT CASE f.prokind WHEN 'p' THEN 'procedimiento' ELSE 'funcion' END AS clase, f.oid::pg_catalog.regprocedure::pg_catalog.text AS nombre,
         pg_catalog.split_part(cfg, '=', 1) AS param, pg_catalog.substr(cfg, pg_catalog.strpos(cfg, '=') + 1) AS valor
    FROM funcs f CROSS JOIN LATERAL pg_catalog.unnest(f.proconfig) AS cfg WHERE f.prokind IN ('f', 'p')
),
sospechas_obj AS (
  SELECT DISTINCT x.clase, x.nombre, pt.tipo AS que
    FROM textos x JOIN patrones pt ON pt.categoria IN ('credencial', 'personal') AND CASE WHEN pt.i THEN x.t ~* pt.re ELSE x.t ~ pt.re END
  UNION
  SELECT c.clase, c.nombre,
         'configuracion propia de la funcion (' || CASE WHEN c.param ~ '^[a-z_][a-z0-9_.]{0,62}$' THEN c.param ELSE 'nombre no valido' END || ')'
    FROM config c
   WHERE c.param NOT IN ('search_path', 'statement_timeout', 'lock_timeout', 'work_mem')
      OR (c.param = 'search_path' AND c.valor !~ '^\s*(""|("?\$?[A-Za-z_][A-Za-z0-9_$]*"?\s*,\s*)*"?\$?[A-Za-z_][A-Za-z0-9_$]*"?)\s*$')
      OR (c.param <> 'search_path' AND c.valor !~ '^[0-9]+\s*[A-Za-z]{0,3}$')
  UNION
  SELECT 'configuracion', 'search_path', 'el search_path de la sesion nombra pg_catalog' WHERE pg_catalog.current_setting('search_path') ~* 'pg_catalog'
),
-- Y todo el resto de lo que se entregaria (nombres, roles, motivos, configuracion), por si algo no estaba en un objeto.
sospechas AS (
  SELECT s.clase, s.nombre, s.que FROM sospechas_obj s
  UNION
  SELECT DISTINCT 'foto', '(otra parte de la foto)', pt.tipo
    FROM foto f JOIN patrones pt ON pt.categoria IN ('credencial', 'personal') AND CASE WHEN pt.i THEN f.t ~* pt.re ELSE f.t ~ pt.re END
   WHERE NOT EXISTS (SELECT 1 FROM sospechas_obj)
)
SELECT 'mm-foto-estructura-3' AS marca, n AS parte, pg_catalog.ceil(pg_catalog.length(f.t) / 60000.0)::pg_catalog.int4 AS de, pg_catalog.md5(f.t) AS md5_total,
       pg_catalog.substr(f.t, (n - 1) * 60000 + 1, 60000) AS contenido
  FROM foto f CROSS JOIN LATERAL pg_catalog.generate_series(1, pg_catalog.ceil(pg_catalog.length(f.t) / 60000.0)::pg_catalog.int4) AS n
 WHERE NOT EXISTS (SELECT 1 FROM sospechas)
UNION ALL
SELECT 'mm-foto-RECHAZADA', 1, 1, '',
       (SELECT pg_catalog.json_agg(pg_catalog.json_build_object('clase', s.clase,
                 'nombre', CASE WHEN pg_catalog.length(s.nombre) > 200 OR EXISTS (SELECT 1 FROM patrones p2 WHERE p2.categoria IN ('credencial', 'personal')
                                                                                  AND CASE WHEN p2.i THEN s.nombre ~* p2.re ELSE s.nombre ~ p2.re END)
                                THEN '(nombre oculto: tambien parece sensible)' ELSE s.nombre END,
                 'que', s.que) ORDER BY s.clase, s.nombre, s.que)::pg_catalog.text FROM sospechas s)
 WHERE EXISTS (SELECT 1 FROM sospechas)
 ORDER BY 2;

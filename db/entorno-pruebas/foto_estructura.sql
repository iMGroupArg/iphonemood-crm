-- MOOD MANAGER 0.3.0 - FOTO DE LA ESTRUCTURA DEL CRM (mm-foto-estructura-4)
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
  ('credencial', 'encabezado de autenticacion escrito', '''(?:bearer|basic)\s+(?:[A-Za-z0-9._~+/=-]|''\s*(?:\|\|\s*)?(?:[Ee]|[Uu]&)?''){6}', true),
  ('credencial', 'encabezado de autenticacion concatenado con un valor escrito', '''(?:bearer|basic)\s*''\s*(?:::\s*[A-Za-z_][A-Za-z0-9_ ."]*)?\|\|[\s(]*(?:[Ee]|[Uu]&)?''', true),
  -- Valores: se buscan en el texto tal cual y en el cuerpo de cada funcion leido con el lector de SQL (lex_res.n1), donde todo
  -- texto ($etiqueta$, E'...', U&'...') quedo escrito como '...' con las comillas duplicadas. Alcanza con 8 (6 en JSON) caracteres
  -- desde que empieza el texto, contando tambien la continuacion en otro texto pegado ('abc' 'def', 'abc' || 'def', con o sin
  -- conversion ::tipo). Un nombre de metadato (v_token_tipo, v_token_estado...) con una sola palabra como valor no cuenta.
  ('credencial', 'clave o secreto asignado', '(?:password|passwd|pwd|secret|secreto|token|api_?key|apikey|contrasena|private_?key|client_?secret)(?![A-Za-z0-9_]*_(?:type|tipo|name|nombre|header|field|campo|label|kind|status|estado|expiration|expira|vencimiento)(?![A-Za-z0-9_])[^''\n]{0,60}''[A-Za-z][A-Za-z_-]{0,30}''(?!\s*(?:\|\||'')))[A-Za-z0-9_]*\s*(?::=|=>|=|:)[\s(]*(?:[Ee]|[Uu]&)?''(?:[^'']|''\s*(?:::\s*[A-Za-z_][A-Za-z0-9_ ."]*)?(?:\|\|\s*)?(?:[Ee]|[Uu]&)?''){8}', true),
  ('credencial', 'clave en una variable declarada', '(?:password|passwd|pwd|secret|secreto|token|api_?key|apikey|contrasena|private_?key|client_?secret)(?![A-Za-z0-9_]*_(?:type|tipo|name|nombre|header|field|campo|label|kind|status|estado|expiration|expira|vencimiento)(?![A-Za-z0-9_])[^''\n]{0,60}''[A-Za-z][A-Za-z_-]{0,30}''(?!\s*(?:\|\||'')))[A-Za-z0-9_]*\s+[A-Za-z][A-Za-z0-9_ ()]*\s*(?::=|=|default)[\s(]*(?:[Ee]|[Uu]&)?''(?:[^'']|''\s*(?:::\s*[A-Za-z_][A-Za-z0-9_ ."]*)?(?:\|\|\s*)?(?:[Ee]|[Uu]&)?''){8}', true),
  ('credencial', 'clave en un JSON o en un encabezado', '''(?:x-)?(?:api[_-]?key|apikey|authorization|token|secret|password|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|private[_-]?key)''(?:\s*::\s*[A-Za-z_][A-Za-z0-9_ ."]*)?\s*,[\s(]*(?:[Ee]|[Uu]&)?''(?!(?:bearer|basic)\s*'')(?:[^'']|''\s*(?:::\s*[A-Za-z_][A-Za-z0-9_ ."]*)?(?:\|\|\s*)?(?:[Ee]|[Uu]&)?''){6}|"(?:x-)?(?:api[_-]?key|apikey|authorization|token|secret|password|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|private[_-]?key)"\s*:\s*"(?!(?:bearer|basic)\s*")(?:[^"\\]|\\(?:[^\\]|\\)){6}', true),
  ('credencial', 'clave en una cadena de conexion', '(host|dbname|user)\s*=\s*[^\s'']+[^'']*(?<![A-Za-z0-9_])password\s*=\s*[^\s''&;]{4,}|(?<![A-Za-z0-9_])password\s*=\s*[^\s''&;]{4,}[^'']*\s(host|dbname|user)\s*=', true),
  ('credencial', 'clave en una direccion web', '[?&](token|key|apikey|api_key|secret|password|access_token|refresh_token|id_token|client_secret|private_key|sig|signature|auth|code)=[^&''"\s]{6,}', true),
  ('credencial', 'posible clave en la ruta de una direccion web', 'https?://[^\s''"/]+(/[^\s''"/?#]*)*/(?=[A-Za-z0-9_]*[0-9])(?=[A-Za-z0-9_]*[A-Za-z])[A-Za-z0-9_]{10,}(?![A-Za-z0-9_-])', true),
  ('credencial', 'configuracion con un valor escrito', 'set\s+"?[a-z_][a-z0-9_.]*\.[a-z0-9_]+"?\s+(to|=)\s+''', true),
  ('credencial', 'texto largo al azar (posible clave)', '(?<=[''"=:/])(?=[A-Za-z0-9+/_-]*[A-Z])(?=[A-Za-z0-9+/_-]*[a-z])(?=[A-Za-z0-9+/_-]*[0-9])[A-Za-z0-9+/_-]{32,}', false),
  ('credencial', 'numero hexadecimal largo (posible clave o huella)', '(?<![0-9A-Za-z])[0-9a-fA-F]{40,}(?![0-9A-Za-z])', false),
  ('credencial', 'instala extensiones o conexiones externas', 'create\s+(extension|server|foreign\s+data\s+wrapper|user\s+mapping)|alter\s+extension|dblink_connect', true),
  ('personal', 'correo electronico', '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}', false),
  ('personal', 'telefono', '\+[0-9][0-9 -]{9,16}[0-9]|(?<![0-9A-Za-z-])549?[0-9]{10}(?![0-9A-Za-z-])|(?<![0-9A-Za-z-])[0-9]{2,4}[ -][0-9]{3,4}[ -][0-9]{4}(?![0-9A-Za-z-])|(?<![A-Za-z])(tel|telefono|celular|whatsapp|phone|movil)[^0-9\n]{0,15}[0-9]{8,13}(?![0-9])', true),
  ('personal', 'CUIT o DNI', '(?<![0-9])[0-9]{2}-[0-9]{8}-[0-9](?![0-9])|(?<![0-9.])[0-9]{1,2}\.[0-9]{3}\.(?!000)[0-9]{3}(?![0-9.])|(?<![A-Za-z])(cuit|cuil)[^0-9\n]{0,15}[0-9]{11}(?![0-9])|(?<![A-Za-z])(dni|documento)[^0-9\n]{0,15}([0-9]{7,8}|[0-9]{1,2}\.[0-9]{3}\.[0-9]{3})(?![0-9])', true),
  -- Llamadas: a proposito MAS amplio que una llamada (cualquier mencion, tambien en comentarios o textos): ante la duda se
  -- considera que llama y su disparador no viaja. La herramienta distingue despues las llamadas de verdad (quedan inertes) de
  -- las menciones dudosas (frena para revisarlas).
  ('llamada', 'llama a internet o a tareas programadas', '(?<![A-Za-z0-9_$])"?net"?\s*\.|(?<![A-Za-z0-9_$])"?http_(?:get|post|put|patch|delete|head|request|set_curlopt|reset_curlopt|list_curlopt)(?![A-Za-z0-9_$])|(?<![A-Za-z0-9_$])"?http"?\s*(?:\(|/\*|--)|"?extensions"?\s*\.\s*"?http|(?<![A-Za-z0-9_$])dblink[a-z_]*(?![A-Za-z0-9_$])|(?<![A-Za-z0-9_$])"?cron"?\s*\.|(?<![A-Za-z0-9_$.])"?(?:schedule|unschedule|schedule_in_database|alter_job)"?\s*(?:\(|/\*|--)|"?supabase_functions"?\s*\.|(?<![A-Za-z0-9_$])pg_background[a-z_]*(?![A-Za-z0-9_$])', true)
-- PATRONES-FIN
),
pub AS (SELECT n.oid FROM pg_catalog.pg_namespace n WHERE n.nspname OPERATOR(pg_catalog.=) 'public'),
yo AS (SELECT r.oid, r.rolname FROM pg_catalog.pg_roles r WHERE r.rolname OPERATOR(pg_catalog.=) current_user),
rel AS (
  SELECT c.oid, c.relname, c.relkind, c.relpersistence, c.reloptions, c.relispartition, c.relreplident, c.relowner,
         pg_catalog.format('%I.%I', 'public', c.relname) AS nombre
    FROM pg_catalog.pg_class c
   WHERE c.relnamespace OPERATOR(pg_catalog.=) (SELECT oid FROM pub) AND c.relname OPERATOR(pg_catalog.<>) 'entorno_pruebas'
     AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_class'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) c.oid AND d.deptype OPERATOR(pg_catalog.=) 'e')
),
funcs AS (
  SELECT p.oid, p.proname, p.prosrc, p.prokind, p.prolang, p.proowner, p.proacl, p.proconfig, x.def,
         -- El cuerpo: prosrc, o la definicion entera si es una funcion con cuerpo SQL estandar (BEGIN ATOMIC, prosrc vacio).
         CASE WHEN p.prosqlbody IS NULL THEN p.prosrc ELSE x.def END AS cuerpo
    FROM pg_catalog.pg_proc p
    CROSS JOIN LATERAL (SELECT CASE WHEN p.prokind OPERATOR(pg_catalog.=) ANY (ARRAY['f', 'p']) THEN pg_catalog.pg_get_functiondef(p.oid) ELSE p.prosrc END AS def) x
   WHERE p.pronamespace OPERATOR(pg_catalog.=) (SELECT oid FROM pub)
     AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) p.oid AND d.deptype OPERATOR(pg_catalog.=) 'e')
),
identidad AS (
  SELECT d.refobjid AS tabla, d.refobjsubid AS col, s.seqrelid, s.seqtypid, s.seqincrement, s.seqmin, s.seqmax, s.seqstart, s.seqcache, s.seqcycle,
         pg_catalog.format('%I.%I', sn.nspname, sc.relname) AS secuencia
    FROM pg_catalog.pg_depend d
    JOIN pg_catalog.pg_class sc ON sc.oid OPERATOR(pg_catalog.=) d.objid AND sc.relkind OPERATOR(pg_catalog.=) 'S'
    JOIN pg_catalog.pg_namespace sn ON sn.oid OPERATOR(pg_catalog.=) sc.relnamespace
    JOIN pg_catalog.pg_sequence s ON s.seqrelid OPERATOR(pg_catalog.=) sc.oid
   WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_class'::pg_catalog.regclass AND d.refclassid OPERATOR(pg_catalog.=) 'pg_catalog.pg_class'::pg_catalog.regclass AND d.deptype OPERATOR(pg_catalog.=) 'i'
),
columnas AS (
  SELECT a.attrelid AS rel, a.attnum,
         pg_catalog.format('%I %s', a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod))
      OPERATOR(pg_catalog.||) CASE WHEN a.attcollation OPERATOR(pg_catalog.<>) 0 AND a.attcollation OPERATOR(pg_catalog.<>) ty.typcollation THEN ' COLLATE ' OPERATOR(pg_catalog.||) a.attcollation::pg_catalog.regcollation::pg_catalog.text ELSE '' END
      OPERATOR(pg_catalog.||) CASE WHEN a.attidentity OPERATOR(pg_catalog.=) ANY (ARRAY['a', 'd']) THEN
              CASE WHEN a.attidentity OPERATOR(pg_catalog.=) 'a' THEN ' GENERATED ALWAYS AS IDENTITY' ELSE ' GENERATED BY DEFAULT AS IDENTITY' END
           OPERATOR(pg_catalog.||) pg_catalog.format(' (SEQUENCE NAME %s INCREMENT BY %s MINVALUE %s MAXVALUE %s START WITH %s CACHE %s%s)', i.secuencia,
                     i.seqincrement, i.seqmin, i.seqmax, i.seqstart, i.seqcache, CASE WHEN i.seqcycle THEN ' CYCLE' ELSE ' NO CYCLE' END)
         ELSE '' END
      OPERATOR(pg_catalog.||) CASE WHEN a.attgenerated OPERATOR(pg_catalog.=) 's' THEN ' GENERATED ALWAYS AS (' OPERATOR(pg_catalog.||) pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) OPERATOR(pg_catalog.||) ') STORED'
              WHEN a.attgenerated OPERATOR(pg_catalog.=) '' AND ad.adbin IS NOT NULL THEN ' DEFAULT ' OPERATOR(pg_catalog.||) pg_catalog.pg_get_expr(ad.adbin, ad.adrelid)
              ELSE '' END
      OPERATOR(pg_catalog.||) CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END AS def
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_type ty ON ty.oid OPERATOR(pg_catalog.=) a.atttypid
    LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid OPERATOR(pg_catalog.=) a.attrelid AND ad.adnum OPERATOR(pg_catalog.=) a.attnum
    LEFT JOIN identidad i ON i.tabla OPERATOR(pg_catalog.=) a.attrelid AND i.col OPERATOR(pg_catalog.=) a.attnum
   WHERE a.attrelid OPERATOR(pg_catalog.=) ANY (SELECT r.oid FROM rel r WHERE r.relkind OPERATOR(pg_catalog.=) 'r') AND a.attnum OPERATOR(pg_catalog.>) 0 AND NOT a.attisdropped
),
-- Lector de SQL (Codex v6 H1) para el CUERPO de cada funcion propia: es el unico texto que PostgreSQL guarda tal cual lo
-- escribio alguien (con comentarios, $etiqueta$, E'...', U&'...'). Vistas, indices, restricciones, disparadores, politicas y
-- valores por defecto los vuelve a escribir PostgreSQL (sin comentarios, con los textos entre '...').
-- El cuerpo se corta antes de cada caracter especial (' " $ - / * \ y los saltos de linea): cada pieza empieza con uno y el
-- resto de la pieza no tiene ninguno. Despues se recorren las piezas en orden con un automata (el mismo de normalizarSql en
-- armar.mjs, y una prueba compara los dos): codigo (c), texto '...' (s), texto E'...' (e), nombre "..." (i), texto $etiqueta$
-- (d), comentario de linea (l) y comentario de bloque (b, con profundidad). "salta": el primer caracter de la pieza ya se uso.
-- Salen dos versiones: n1, sin comentarios y con cada texto escrito como '...' (comillas duplicadas, tambien los $etiqueta$);
-- y n2, solo el codigo: textos tapados ('~') y los nombres entre comillas sin comillas, con todo lo que no sea letra, numero,
-- _ o $ cambiado por ~ (asi "net"."http_post"( se lee net.http_post( pero un alias "net.http_post(" no).
-- Todo con la intercalacion "C" (la de prosrc): se compara caracter por caracter, igual en cualquier servidor.
-- Rendimiento: las piezas de cada funcion van en listas de a 50 (posicion 1: la pieza anterior; 2 a 51: las 50 piezas; 52: la
-- siguiente). Cada paso lleva su lista y lee su pieza por posicion; solo al empezar una lista nueva (cada 50 piezas) la busca.
-- Asi todo el recorrido es lineal (una busqueda por paso en todas las piezas lo hacia cuadratico).
lex_piezas AS MATERIALIZED (
  SELECT f.oid, p.n, p.t
    FROM funcs f CROSS JOIN LATERAL pg_catalog.regexp_split_to_table(f.cuerpo COLLATE pg_catalog."C", '(?=[-''"$/*\\\r\n])') WITH ORDINALITY AS p(t, n)
),
lex_bloques AS MATERIALIZED (
  SELECT u.oid, u.b, pg_catalog.array_agg(u.t ORDER BY u.k) AS a
    FROM (SELECT p.oid, ((p.n OPERATOR(pg_catalog.-) 1) OPERATOR(pg_catalog./) 50) AS b, ((p.n OPERATOR(pg_catalog.-) (((p.n OPERATOR(pg_catalog.-) 1) OPERATOR(pg_catalog./) 50) OPERATOR(pg_catalog.*) 50)) OPERATOR(pg_catalog.+) 1) AS k, p.t FROM lex_piezas p
          UNION ALL
          SELECT p.oid, (p.n OPERATOR(pg_catalog./) 50), 1, p.t FROM lex_piezas p WHERE (p.n OPERATOR(pg_catalog.%) 50) OPERATOR(pg_catalog.=) 0
          UNION ALL
          SELECT p.oid, ((p.n OPERATOR(pg_catalog.-) 51) OPERATOR(pg_catalog./) 50), 52, p.t FROM lex_piezas p WHERE p.n OPERATOR(pg_catalog.>) 50 AND ((p.n OPERATOR(pg_catalog.-) 1) OPERATOR(pg_catalog.%) 50) OPERATOR(pg_catalog.=) 0
          UNION ALL
          SELECT f.oid, 0, 1, NULL::pg_catalog.text COLLATE pg_catalog."C" FROM funcs f) u
   GROUP BY u.oid, u.b
),
lex(oid, n, e, tag, prof, salta, blq, o1, o2) AS (
  SELECT f.oid, 0::pg_catalog.int8, 'c'::pg_catalog.text, ''::pg_catalog.text COLLATE pg_catalog."C", 0, false, NULL::pg_catalog.text[] COLLATE pg_catalog."C",
         ''::pg_catalog.text COLLATE pg_catalog."C", ''::pg_catalog.text COLLATE pg_catalog."C" FROM funcs f
  UNION ALL
  SELECT l.oid, p.n,
         -- p: recien cerrado un E'...' (sin salto de linea todavia); q: ya hubo uno; m: comentario -- dentro de esa zona. Espacios,
         -- saltos y comentarios -- la mantienen; un /* */ o cualquier otro codigo la termina (como el estado xqs de PostgreSQL).
         CASE WHEN k.k OPERATOR(pg_catalog.=) ANY (ARRAY['abre_s', 'abre_e', 'abre_i', 'abre_d', 'abre_b']) THEN pg_catalog.substr(k.k, 6, 1)
              WHEN k.k OPERATOR(pg_catalog.=) 'abre_l' THEN CASE WHEN l.e OPERATOR(pg_catalog.=) ANY (ARRAY['p', 'q']) THEN 'm' ELSE 'l' END
              WHEN k.k OPERATOR(pg_catalog.=) 'cierra' THEN CASE WHEN l.e OPERATOR(pg_catalog.=) 'e' AND p.r OPERATOR(pg_catalog.~) '^[ \t\f\v]*$' THEN 'p' ELSE 'c' END
              WHEN k.k OPERATOR(pg_catalog.=) 'fin_l' THEN CASE WHEN l.e OPERATOR(pg_catalog.=) 'm' AND p.r OPERATOR(pg_catalog.~) '^[ \t\f\v]*$' THEN 'q' ELSE 'c' END
              WHEN k.k OPERATOR(pg_catalog.=) 'codigo' THEN CASE WHEN l.e OPERATOR(pg_catalog.=) ANY (ARRAY['p', 'q']) AND p.c OPERATOR(pg_catalog.=) ANY (ARRAY[E'\n', E'\r']) AND p.r OPERATOR(pg_catalog.~) '^[ \t\f\v]*$' THEN 'q' ELSE 'c' END
              WHEN k.k OPERATOR(pg_catalog.=) 'cierra_d' THEN 'c'
              WHEN k.k OPERATOR(pg_catalog.=) 'menos_b' AND l.prof OPERATOR(pg_catalog.=) 1 THEN 'c'
              ELSE l.e END,
         CASE WHEN k.k OPERATOR(pg_catalog.=) 'abre_d' THEN p.r WHEN k.k OPERATOR(pg_catalog.=) 'cierra_d' THEN '' ELSE l.tag END,
         CASE WHEN k.k OPERATOR(pg_catalog.=) 'abre_b' THEN 1 WHEN k.k OPERATOR(pg_catalog.=) 'mas_b' THEN l.prof OPERATOR(pg_catalog.+) 1 WHEN k.k OPERATOR(pg_catalog.=) 'menos_b' THEN l.prof OPERATOR(pg_catalog.-) 1 ELSE l.prof END,
         k.k OPERATOR(pg_catalog.=) ANY (ARRAY['abre_d', 'abre_l', 'abre_b', 'esc', 'doble', 'cierra_d', 'mas_b', 'menos_b']),
         y.a,
         CASE WHEN k.k OPERATOR(pg_catalog.=) 'resto' THEN CASE WHEN l.e OPERATOR(pg_catalog.=) ANY (ARRAY['c', 'p', 'q', 's', 'e', 'i', 'd']) THEN p.r ELSE '' END
           WHEN k.k OPERATOR(pg_catalog.=) 'codigo' THEN p.t
           WHEN k.k OPERATOR(pg_catalog.=) 'abre_s' THEN '''' OPERATOR(pg_catalog.||) p.r WHEN k.k OPERATOR(pg_catalog.=) 'abre_e' THEN '''' OPERATOR(pg_catalog.||) p.r WHEN k.k OPERATOR(pg_catalog.=) 'abre_i' THEN '"' OPERATOR(pg_catalog.||) p.r
           WHEN k.k OPERATOR(pg_catalog.=) 'abre_d' THEN '''' WHEN k.k OPERATOR(pg_catalog.=) 'abre_l' THEN '' WHEN k.k OPERATOR(pg_catalog.=) 'abre_b' THEN ' '
           WHEN k.k OPERATOR(pg_catalog.=) 'esc' THEN '\' OPERATOR(pg_catalog.||) CASE WHEN p.sig OPERATOR(pg_catalog.=) '''' THEN '''''' ELSE coalesce(p.sig, '') END
           WHEN k.k OPERATOR(pg_catalog.=) 'contenido' THEN CASE WHEN p.c OPERATOR(pg_catalog.=) '''' THEN '''''' OPERATOR(pg_catalog.||) p.r ELSE p.t END
           WHEN k.k OPERATOR(pg_catalog.=) 'doble' THEN CASE WHEN l.e OPERATOR(pg_catalog.=) 'i' THEN '""' ELSE '''''' END
           WHEN k.k OPERATOR(pg_catalog.=) 'cierra' THEN CASE WHEN l.e OPERATOR(pg_catalog.=) 'i' THEN '"' ELSE '''' END OPERATOR(pg_catalog.||) p.r
           WHEN k.k OPERATOR(pg_catalog.=) 'cierra_d' THEN ''''
           WHEN k.k OPERATOR(pg_catalog.=) 'fin_l' THEN p.t
           WHEN k.k OPERATOR(pg_catalog.=) 'menos_b' THEN CASE WHEN l.prof OPERATOR(pg_catalog.=) 1 THEN ' ' ELSE '' END
           ELSE '' END,
         CASE WHEN k.k OPERATOR(pg_catalog.=) 'resto' THEN CASE WHEN l.e OPERATOR(pg_catalog.=) ANY (ARRAY['c', 'p', 'q']) THEN p.r WHEN l.e OPERATOR(pg_catalog.=) 'i' THEN pg_catalog.regexp_replace(p.r, '[^A-Za-z0-9_$\u0080-\U0010FFFF]', '~', 'g') ELSE '' END
           WHEN k.k OPERATOR(pg_catalog.=) 'codigo' THEN p.t
           WHEN k.k OPERATOR(pg_catalog.=) 'abre_s' THEN '''~' WHEN k.k OPERATOR(pg_catalog.=) 'abre_e' THEN '''~' WHEN k.k OPERATOR(pg_catalog.=) 'abre_d' THEN '''~'
           WHEN k.k OPERATOR(pg_catalog.=) 'abre_i' THEN pg_catalog.regexp_replace(p.r, '[^A-Za-z0-9_$\u0080-\U0010FFFF]', '~', 'g')
           WHEN k.k OPERATOR(pg_catalog.=) 'abre_b' THEN ' '
           WHEN k.k OPERATOR(pg_catalog.=) 'contenido' THEN CASE WHEN l.e OPERATOR(pg_catalog.=) 'i' THEN pg_catalog.regexp_replace(p.t, '[^A-Za-z0-9_$\u0080-\U0010FFFF]', '~', 'g') ELSE '' END
           WHEN k.k OPERATOR(pg_catalog.=) 'doble' THEN CASE WHEN l.e OPERATOR(pg_catalog.=) 'i' THEN '~' ELSE '' END
           WHEN k.k OPERATOR(pg_catalog.=) 'cierra' THEN CASE WHEN l.e OPERATOR(pg_catalog.=) 'i' THEN p.r ELSE '''' OPERATOR(pg_catalog.||) p.r END
           WHEN k.k OPERATOR(pg_catalog.=) 'cierra_d' THEN ''''
           WHEN k.k OPERATOR(pg_catalog.=) 'fin_l' THEN p.t
           WHEN k.k OPERATOR(pg_catalog.=) 'menos_b' THEN CASE WHEN l.prof OPERATOR(pg_catalog.=) 1 THEN ' ' ELSE '' END
           ELSE '' END
    FROM lex l
    CROSS JOIN LATERAL (SELECT CASE WHEN (l.n OPERATOR(pg_catalog.%) 50) OPERATOR(pg_catalog.=) 0 THEN (SELECT x.a FROM lex_bloques x WHERE x.oid OPERATOR(pg_catalog.=) l.oid AND x.b OPERATOR(pg_catalog.=) (l.n OPERATOR(pg_catalog./) 50)) ELSE l.blq END AS a OFFSET 0) y
    CROSS JOIN LATERAL (SELECT l.n OPERATOR(pg_catalog.+) 1 AS n, q.t, pg_catalog.substr(q.t, 1, 1) AS c, pg_catalog.substr(q.t, 2) AS r, pg_catalog.length(q.t) AS largo,
                               q.ant, pg_catalog.substr(q.sig, 1, 1) AS sig
                          FROM (SELECT y.a[(l.n OPERATOR(pg_catalog.%) 50) OPERATOR(pg_catalog.+) 2] AS t, y.a[(l.n OPERATOR(pg_catalog.%) 50) OPERATOR(pg_catalog.+) 1] AS ant, y.a[(l.n OPERATOR(pg_catalog.%) 50) OPERATOR(pg_catalog.+) 3] AS sig OFFSET 0) q
                         WHERE q.t IS NOT NULL) p
    CROSS JOIN LATERAL (SELECT CASE WHEN l.salta THEN 'resto'
      WHEN l.e OPERATOR(pg_catalog.=) ANY (ARRAY['c', 'p', 'q']) THEN CASE WHEN p.c OPERATOR(pg_catalog.=) '''' AND l.e OPERATOR(pg_catalog.=) 'q' THEN 'abre_e'
        WHEN p.c OPERATOR(pg_catalog.=) '''' AND coalesce(p.ant, '') OPERATOR(pg_catalog.~) '(^|[^A-Za-z0-9_$\u0080-\U0010FFFF])[Ee]$' THEN 'abre_e'
        WHEN p.c OPERATOR(pg_catalog.=) '''' THEN 'abre_s'
        WHEN p.c OPERATOR(pg_catalog.=) '"' THEN 'abre_i'
        WHEN p.c OPERATOR(pg_catalog.=) '$' AND p.sig OPERATOR(pg_catalog.=) '$' AND p.t OPERATOR(pg_catalog.~) '^\$([A-Za-z_\u0080-\U0010FFFF][A-Za-z0-9_\u0080-\U0010FFFF]*)?$'
             AND coalesce(p.ant, '') OPERATOR(pg_catalog.!~) '[A-Za-z0-9_$\u0080-\U0010FFFF]$' THEN 'abre_d'
        WHEN p.t OPERATOR(pg_catalog.=) '-' AND p.sig OPERATOR(pg_catalog.=) '-' THEN 'abre_l'
        WHEN p.t OPERATOR(pg_catalog.=) '/' AND p.sig OPERATOR(pg_catalog.=) '*' THEN 'abre_b'
        ELSE 'codigo' END
      WHEN l.e OPERATOR(pg_catalog.=) ANY (ARRAY['s', 'e', 'i']) THEN CASE WHEN l.e OPERATOR(pg_catalog.=) 'e' AND p.c OPERATOR(pg_catalog.=) '\' THEN CASE WHEN p.largo OPERATOR(pg_catalog.=) 1 THEN 'esc' ELSE 'contenido' END
        WHEN p.c OPERATOR(pg_catalog.=) CASE WHEN l.e OPERATOR(pg_catalog.=) 'i' THEN '"' ELSE '''' END THEN CASE WHEN p.largo OPERATOR(pg_catalog.=) 1 AND p.sig OPERATOR(pg_catalog.=) p.c THEN 'doble' ELSE 'cierra' END
        ELSE 'contenido' END
      WHEN l.e OPERATOR(pg_catalog.=) 'd' THEN CASE WHEN p.c OPERATOR(pg_catalog.=) '$' AND p.sig OPERATOR(pg_catalog.=) '$' AND p.t OPERATOR(pg_catalog.=) ('$' OPERATOR(pg_catalog.||) l.tag) THEN 'cierra_d' ELSE 'contenido' END
      WHEN l.e OPERATOR(pg_catalog.=) ANY (ARRAY['l', 'm']) THEN CASE WHEN p.c OPERATOR(pg_catalog.=) ANY (ARRAY[E'\n', E'\r']) THEN 'fin_l' ELSE 'nada' END
      ELSE CASE WHEN p.t OPERATOR(pg_catalog.=) '/' AND p.sig OPERATOR(pg_catalog.=) '*' THEN 'mas_b' WHEN p.t OPERATOR(pg_catalog.=) '*' AND p.sig OPERATOR(pg_catalog.=) '/' THEN 'menos_b' ELSE 'nada' END
    END AS k) k
),
lex_res AS (
  SELECT l.oid, pg_catalog.string_agg(l.o1, '' ORDER BY l.n) AS n1, pg_catalog.string_agg(l.o2, '' ORDER BY l.n) AS n2,
         (pg_catalog.array_agg(l.e ORDER BY l.n DESC))[1] OPERATOR(pg_catalog.=) ANY (ARRAY['c', 'l', 'p', 'q', 'm']) AND NOT (pg_catalog.array_agg(l.salta ORDER BY l.n DESC))[1] AS ok
    FROM lex l GROUP BY l.oid
),
-- Funciones propias que mencionan una llamada a internet en su cuerpo: tal cual (tambien en comentarios y textos), sin
-- comentarios (n1) y solo el codigo (n2). Un cuerpo que no se puede leer entero se considera que llama (y ademas se rechaza).
llaman_directa(oid) AS (
  SELECT DISTINCT v.oid
    FROM (SELECT f.oid, f.cuerpo AS t FROM funcs f
          UNION ALL SELECT x.oid, x.n1 FROM lex_res x
          UNION ALL SELECT x.oid, x.n2 FROM lex_res x
          UNION ALL SELECT x.oid, 'net.' FROM lex_res x WHERE NOT x.ok) v
    JOIN patrones pt ON pt.categoria OPERATOR(pg_catalog.=) 'llamada' AND v.t OPERATOR(pg_catalog.~*) pt.re
),
-- Y, a cualquier profundidad, las que NOMBRAN en su cuerpo a una de esas (por mencion: ante la duda se considera que llama), o
-- dependen de una de esas en el catalogo (por ejemplo, en el valor por defecto de un argumento), tambien a traves de un operador
-- (Codex v6 H4). Solo hace que se excluyan mas disparadores; la herramienta confirma despues cada exclusion o frena.
llaman(oid) AS (
  SELECT d.oid FROM llaman_directa d
  UNION
  SELECT x.oid FROM llaman l CROSS JOIN LATERAL (
      SELECT f.oid FROM funcs g
        CROSS JOIN LATERAL (SELECT '(^|[^A-Za-z0-9_$])' OPERATOR(pg_catalog.||) pg_catalog.regexp_replace(g.proname, '([^A-Za-z0-9_])', '\\\1', 'g') OPERATOR(pg_catalog.||) '([^A-Za-z0-9_$]|$)' AS re) q
        JOIN funcs f ON f.cuerpo OPERATOR(pg_catalog.~*) q.re
       WHERE g.oid OPERATOR(pg_catalog.=) l.oid
      UNION
      SELECT d.objid FROM pg_catalog.pg_depend d
       WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.refclassid OPERATOR(pg_catalog.=) 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.refobjid OPERATOR(pg_catalog.=) l.oid
         AND d.objid OPERATOR(pg_catalog.=) ANY (SELECT f.oid FROM funcs f)
      UNION
      SELECT d.objid FROM pg_catalog.pg_operator o JOIN pg_catalog.pg_depend d ON d.refclassid OPERATOR(pg_catalog.=) 'pg_catalog.pg_operator'::pg_catalog.regclass AND d.refobjid OPERATOR(pg_catalog.=) o.oid
       WHERE o.oprcode::pg_catalog.oid OPERATOR(pg_catalog.=) l.oid AND d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) ANY (SELECT f.oid FROM funcs f)) x
),
-- Las funciones de cada disparador: la que ejecuta y las de su condicion WHEN (por sus dependencias en pg_depend: funciones, y
-- las que implementan los operadores que usa).
trig_funcs AS (
  SELECT tg.oid AS tg, x.fn, x.principal, f.oid::pg_catalog.regprocedure::pg_catalog.text AS nombre,
         (n.nspname OPERATOR(pg_catalog.=) ANY (ARRAY['supabase_functions', 'net'])
          OR EXISTS (SELECT 1 FROM pg_catalog.pg_depend d JOIN pg_catalog.pg_extension e ON e.oid OPERATOR(pg_catalog.=) d.refobjid
                      WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) f.oid AND d.deptype OPERATOR(pg_catalog.=) 'e'
                        AND e.extname OPERATOR(pg_catalog.=) ANY (ARRAY['pg_net', 'http', 'dblink', 'postgres_fdw', 'pg_cron', 'wrappers', 'pg_background']))) AS externa,
         x.fn OPERATOR(pg_catalog.=) ANY (SELECT d.oid FROM llaman_directa d) AS directa,
         x.fn OPERATOR(pg_catalog.=) ANY (SELECT l.oid FROM llaman l) AS llama,
         (n.nspname OPERATOR(pg_catalog.<>) ALL (ARRAY['public', 'supabase_functions', 'net', 'pg_catalog'])
          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) f.oid AND d.deptype OPERATOR(pg_catalog.=) 'e')) AS otro
    FROM pg_catalog.pg_trigger tg
    JOIN rel r ON r.oid OPERATOR(pg_catalog.=) tg.tgrelid
    CROSS JOIN LATERAL (SELECT tg.tgfoid AS fn, true AS principal
                        UNION
                        SELECT d.refobjid, false FROM pg_catalog.pg_depend d
                         WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_trigger'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) tg.oid
                           AND d.refclassid OPERATOR(pg_catalog.=) 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.refobjid OPERATOR(pg_catalog.<>) tg.tgfoid
                        UNION
                        SELECT o.oprcode::pg_catalog.oid, false FROM pg_catalog.pg_depend d JOIN pg_catalog.pg_operator o ON o.oid OPERATOR(pg_catalog.=) d.refobjid
                         WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_trigger'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) tg.oid
                           AND d.refclassid OPERATOR(pg_catalog.=) 'pg_catalog.pg_operator'::pg_catalog.regclass) x
    JOIN pg_catalog.pg_proc f ON f.oid OPERATOR(pg_catalog.=) x.fn
    JOIN pg_catalog.pg_namespace n ON n.oid OPERATOR(pg_catalog.=) f.pronamespace
   WHERE NOT tg.tgisinternal
),
disparadores AS (
  SELECT tg.oid, r.nombre AS tabla, tg.tgname, tg.tgenabled, fn.nspname AS esquema_funcion, f.proname AS funcion,
         EXISTS (SELECT 1 FROM trig_funcs x WHERE x.tg OPERATOR(pg_catalog.=) tg.oid AND (x.externa OR x.llama)) AS externo,
         EXISTS (SELECT 1 FROM trig_funcs x WHERE x.tg OPERATOR(pg_catalog.=) tg.oid AND x.otro) AS otro_esquema,
         -- Por que se excluye (para que la herramienta lo confirme): la funcion que lo causa y como.
         (SELECT x.nombre FROM trig_funcs x WHERE x.tg OPERATOR(pg_catalog.=) tg.oid AND (x.externa OR x.llama) ORDER BY x.principal DESC, x.externa DESC, x.nombre LIMIT 1) AS causa_funcion,
         (SELECT CASE WHEN NOT x.principal THEN 'condicion' WHEN x.externa THEN 'externa' WHEN x.directa THEN 'llama' ELSE 'cadena' END
            FROM trig_funcs x WHERE x.tg OPERATOR(pg_catalog.=) tg.oid AND (x.externa OR x.llama) ORDER BY x.principal DESC, x.externa DESC, x.nombre LIMIT 1) AS causa_por
    FROM pg_catalog.pg_trigger tg
    JOIN rel r ON r.oid OPERATOR(pg_catalog.=) tg.tgrelid
    JOIN pg_catalog.pg_proc f ON f.oid OPERATOR(pg_catalog.=) tg.tgfoid
    JOIN pg_catalog.pg_namespace fn ON fn.oid OPERATOR(pg_catalog.=) f.pronamespace
   WHERE NOT tg.tgisinternal
),
objetos AS (
  SELECT 'tipo' AS clase, pg_catalog.format('%I.%I', 'public', t.typname) AS nombre,
         pg_catalog.format('CREATE TYPE %I.%I AS ENUM (%s)', 'public', t.typname,
                (SELECT coalesce(pg_catalog.string_agg(pg_catalog.quote_literal(e.enumlabel), ', ' ORDER BY e.enumsortorder), '') FROM pg_catalog.pg_enum e WHERE e.enumtypid OPERATOR(pg_catalog.=) t.oid)) AS ddl,
         pg_catalog.pg_get_userbyid(t.typowner)::pg_catalog.text AS dueno, NULL::pg_catalog.text AS estado
    FROM pg_catalog.pg_type t
   WHERE t.typnamespace OPERATOR(pg_catalog.=) (SELECT oid FROM pub) AND t.typtype OPERATOR(pg_catalog.=) 'e'
     AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_type'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) t.oid AND d.deptype OPERATOR(pg_catalog.=) 'e')
  UNION ALL
  SELECT 'secuencia', r.nombre,
         pg_catalog.format('CREATE SEQUENCE %s AS %s INCREMENT BY %s MINVALUE %s MAXVALUE %s START WITH %s CACHE %s%s', r.nombre, pg_catalog.format_type(s.seqtypid, NULL),
                s.seqincrement, s.seqmin, s.seqmax, s.seqstart, s.seqcache, CASE WHEN s.seqcycle THEN ' CYCLE' ELSE ' NO CYCLE' END),
         pg_catalog.pg_get_userbyid(r.relowner)::pg_catalog.text, NULL
    FROM rel r JOIN pg_catalog.pg_sequence s ON s.seqrelid OPERATOR(pg_catalog.=) r.oid
   WHERE r.relkind OPERATOR(pg_catalog.=) 'S' AND NOT EXISTS (SELECT 1 FROM identidad i WHERE i.seqrelid OPERATOR(pg_catalog.=) r.oid)
  UNION ALL
  SELECT 'tabla', r.nombre,
         pg_catalog.format('CREATE %sTABLE %s (%s)%s', CASE WHEN r.relpersistence OPERATOR(pg_catalog.=) 'u' THEN 'UNLOGGED ' ELSE '' END, r.nombre,
                (SELECT coalesce(pg_catalog.string_agg(c.def, ', ' ORDER BY c.attnum), '') FROM columnas c WHERE c.rel OPERATOR(pg_catalog.=) r.oid),
                coalesce(' WITH (' OPERATOR(pg_catalog.||) pg_catalog.array_to_string(r.reloptions, ', ') OPERATOR(pg_catalog.||) ')', '')),
         pg_catalog.pg_get_userbyid(r.relowner)::pg_catalog.text, NULL
    FROM rel r WHERE r.relkind OPERATOR(pg_catalog.=) 'r' AND NOT r.relispartition
  UNION ALL
  SELECT CASE WHEN f.prokind OPERATOR(pg_catalog.=) 'p' THEN 'procedimiento' ELSE 'funcion' END, f.oid::pg_catalog.regprocedure::pg_catalog.text, pg_catalog.pg_get_functiondef(f.oid),
         pg_catalog.pg_get_userbyid(f.proowner)::pg_catalog.text, NULL
    FROM funcs f JOIN pg_catalog.pg_language l ON l.oid OPERATOR(pg_catalog.=) f.prolang
   WHERE f.prokind OPERATOR(pg_catalog.=) ANY (ARRAY['f', 'p']) AND l.lanname OPERATOR(pg_catalog.=) ANY (ARRAY['sql', 'plpgsql'])
  UNION ALL
  SELECT 'vista', r.nombre,
         pg_catalog.format('CREATE VIEW %s%s AS %s', r.nombre, coalesce(' WITH (' OPERATOR(pg_catalog.||) pg_catalog.array_to_string(r.reloptions, ', ') OPERATOR(pg_catalog.||) ')', ''), pg_catalog.pg_get_viewdef(r.oid)),
         pg_catalog.pg_get_userbyid(r.relowner)::pg_catalog.text, NULL
    FROM rel r WHERE r.relkind OPERATOR(pg_catalog.=) 'v'
  UNION ALL
  SELECT 'secuencia_de', r.nombre, pg_catalog.format('ALTER SEQUENCE %s OWNED BY %s.%I', r.nombre, t.nombre, a.attname), NULL, NULL
    FROM rel r
    JOIN pg_catalog.pg_depend d ON d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_class'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) r.oid AND d.deptype OPERATOR(pg_catalog.=) 'a'
                               AND d.refclassid OPERATOR(pg_catalog.=) 'pg_catalog.pg_class'::pg_catalog.regclass AND d.refobjsubid OPERATOR(pg_catalog.>) 0
    JOIN rel t ON t.oid OPERATOR(pg_catalog.=) d.refobjid
    JOIN pg_catalog.pg_attribute a ON a.attrelid OPERATOR(pg_catalog.=) t.oid AND a.attnum OPERATOR(pg_catalog.=) d.refobjsubid
   WHERE r.relkind OPERATOR(pg_catalog.=) 'S'
  UNION ALL
  SELECT CASE WHEN con.contype OPERATOR(pg_catalog.=) 'f' THEN 'clave_foranea' ELSE 'restriccion' END, pg_catalog.format('%s.%I', r.nombre, con.conname),
         pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT %I %s', r.nombre, con.conname, pg_catalog.pg_get_constraintdef(con.oid)), NULL, NULL
    FROM pg_catalog.pg_constraint con JOIN rel r ON r.oid OPERATOR(pg_catalog.=) con.conrelid
   WHERE r.relkind OPERATOR(pg_catalog.=) 'r' AND con.contype OPERATOR(pg_catalog.=) ANY (ARRAY['p', 'u', 'c', 'f', 'x'])
  UNION ALL
  SELECT 'indice', pg_catalog.format('%I.%I', 'public', ic.relname), pg_catalog.pg_get_indexdef(i.indexrelid), NULL, NULL
    FROM pg_catalog.pg_index i JOIN rel t ON t.oid OPERATOR(pg_catalog.=) i.indrelid AND t.relkind OPERATOR(pg_catalog.=) 'r' JOIN pg_catalog.pg_class ic ON ic.oid OPERATOR(pg_catalog.=) i.indexrelid
   WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint con WHERE con.conindid OPERATOR(pg_catalog.=) i.indexrelid AND con.conrelid OPERATOR(pg_catalog.=) i.indrelid AND con.contype OPERATOR(pg_catalog.=) ANY (ARRAY['p', 'u', 'x']))
  UNION ALL
  SELECT 'identidad_replica', r.nombre,
         pg_catalog.format('ALTER TABLE %s REPLICA IDENTITY %s', r.nombre,
                CASE WHEN r.relreplident OPERATOR(pg_catalog.=) 'f' THEN 'FULL' WHEN r.relreplident OPERATOR(pg_catalog.=) 'n' THEN 'NOTHING'
                     ELSE 'USING INDEX ' OPERATOR(pg_catalog.||) (SELECT pg_catalog.format('%I', ic.relname) FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class ic ON ic.oid OPERATOR(pg_catalog.=) i.indexrelid
                                              WHERE i.indrelid OPERATOR(pg_catalog.=) r.oid AND i.indisreplident) END), NULL, NULL
    FROM rel r
   WHERE r.relkind OPERATOR(pg_catalog.=) 'r' AND (r.relreplident OPERATOR(pg_catalog.=) ANY (ARRAY['f', 'n'])
                              OR (r.relreplident OPERATOR(pg_catalog.=) 'i' AND EXISTS (SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid OPERATOR(pg_catalog.=) r.oid AND i.indisreplident)))
  UNION ALL
  SELECT 'disparador', pg_catalog.format('%s.%I', dp.tabla, dp.tgname), pg_catalog.pg_get_triggerdef(dp.oid), NULL, dp.tgenabled::pg_catalog.text
    FROM disparadores dp WHERE NOT dp.externo AND NOT dp.otro_esquema
),
-- Permisos (las mismas consultas que armar.mjs usa para compararlos: SQL_OBJETOS_BASE y SQL_PERMISOS; aca con el dueno).
perm_o AS (
    SELECT CASE WHEN f.prokind OPERATOR(pg_catalog.=) 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END AS tipo, f.oid::pg_catalog.regprocedure::pg_catalog.text AS nombre,
           COALESCE(f.proacl, pg_catalog.acldefault('f'::pg_catalog."char", f.proowner)) AS acl, NULL::pg_catalog.oid AS rel, f.proowner AS dueno
      FROM funcs f WHERE f.prokind OPERATOR(pg_catalog.=) ANY (ARRAY['f', 'p'])
    UNION ALL
    SELECT CASE WHEN c.relkind OPERATOR(pg_catalog.=) 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, c.oid::pg_catalog.regclass::pg_catalog.text,
           COALESCE(c.relacl, pg_catalog.acldefault((CASE WHEN c.relkind OPERATOR(pg_catalog.=) 'S' THEN 's' ELSE 'r' END)::pg_catalog."char", c.relowner)), c.oid, c.relowner
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid OPERATOR(pg_catalog.=) c.relnamespace
     WHERE n.nspname OPERATOR(pg_catalog.=) 'public' AND c.relkind OPERATOR(pg_catalog.=) ANY (ARRAY['r', 'p', 'v', 'm', 'f', 'S']) AND c.relname OPERATOR(pg_catalog.<>) 'entorno_pruebas'
       AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_class'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) c.oid AND d.deptype OPERATOR(pg_catalog.=) 'e')
),
perm_todos AS (
    SELECT o.tipo, o.nombre, NULL::pg_catalog.text AS columna, a.grantee, a.privilege_type, a.is_grantable, o.dueno
      FROM perm_o o CROSS JOIN LATERAL pg_catalog.aclexplode(o.acl) a
    UNION ALL
    SELECT o.tipo, o.nombre, att.attname::pg_catalog.text, a.grantee, a.privilege_type, a.is_grantable, o.dueno
      FROM perm_o o JOIN pg_catalog.pg_attribute att ON att.attrelid OPERATOR(pg_catalog.=) o.rel AND att.attnum OPERATOR(pg_catalog.>) 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL
      CROSS JOIN LATERAL pg_catalog.aclexplode(att.attacl) a
),
perm_filas AS (
  SELECT t.tipo, t.nombre, t.columna, CASE WHEN t.grantee OPERATOR(pg_catalog.=) 0 THEN 'PUBLIC' ELSE r.rolname END AS rol, t.privilege_type AS priv, t.is_grantable AS da
    FROM perm_todos t LEFT JOIN pg_catalog.pg_roles r ON r.oid OPERATOR(pg_catalog.=) t.grantee
   WHERE t.grantee OPERATOR(pg_catalog.=) 0 OR r.rolname OPERATOR(pg_catalog.=) ANY (ARRAY['anon', 'authenticated', 'service_role'])
),
acl_esquema AS (
  SELECT a.grantee, a.privilege_type, a.is_grantable, n.nspowner AS dueno
    FROM pg_catalog.pg_namespace n CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(n.nspacl, pg_catalog.acldefault('n'::pg_catalog."char", n.nspowner))) a
   WHERE n.nspname OPERATOR(pg_catalog.=) 'public'
),
acl_tipos AS (
  SELECT t.typname, a.grantee, a.privilege_type, a.is_grantable, t.typowner AS dueno
    FROM pg_catalog.pg_type t CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(t.typacl, pg_catalog.acldefault('T'::pg_catalog."char", t.typowner))) a
   WHERE t.typnamespace OPERATOR(pg_catalog.=) (SELECT oid FROM pub) AND t.typtype OPERATOR(pg_catalog.=) 'e'
     AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_type'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) t.oid AND d.deptype OPERATOR(pg_catalog.=) 'e')
),
-- Permisos predeterminados (los que reciben los objetos que se creen despues, por ejemplo con los scripts) de quien corre la
-- consulta, en general y en public. En general, si no hay ninguno escrito, valen los de fabrica de PostgreSQL.
predeterminados AS (
  SELECT '' AS esquema, k.tipo, a.grantee, a.privilege_type, a.is_grantable
    FROM (VALUES ('r', 'r'), ('S', 's'), ('f', 'f'), ('T', 'T'), ('n', 'n')) AS k(tipo, fabrica)
    LEFT JOIN pg_catalog.pg_default_acl d ON d.defaclrole OPERATOR(pg_catalog.=) (SELECT oid FROM yo) AND d.defaclnamespace OPERATOR(pg_catalog.=) 0 AND d.defaclobjtype OPERATOR(pg_catalog.=) k.tipo::pg_catalog."char"
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(d.defaclacl, pg_catalog.acldefault(k.fabrica::pg_catalog."char", (SELECT oid FROM yo)))) a
  UNION ALL
  SELECT 'public', d.defaclobjtype::pg_catalog.text, a.grantee, a.privilege_type, a.is_grantable
    FROM pg_catalog.pg_default_acl d CROSS JOIN LATERAL pg_catalog.aclexplode(d.defaclacl) a
   WHERE d.defaclrole OPERATOR(pg_catalog.=) (SELECT oid FROM yo) AND d.defaclnamespace OPERATOR(pg_catalog.=) (SELECT oid FROM pub)
),
-- RLS y politicas (las mismas consultas que armar.mjs usa para compararlas: SQL_RLS y SQL_POLITICAS).
rls_tablas AS (
  SELECT pg_catalog.format('%I.%I', n.nspname, c.relname) AS tabla, c.relrowsecurity AS rls, c.relforcerowsecurity AS forzada
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid OPERATOR(pg_catalog.=) c.relnamespace
   WHERE n.nspname OPERATOR(pg_catalog.=) 'public' AND c.relkind OPERATOR(pg_catalog.=) ANY (ARRAY['r', 'p']) AND c.relname OPERATOR(pg_catalog.<>) 'entorno_pruebas'
     AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_class'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) c.oid AND d.deptype OPERATOR(pg_catalog.=) 'e')
),
politicas AS (
  SELECT pg_catalog.format('%I.%I', schemaname, tablename) AS tabla, policyname::pg_catalog.text AS nombre, permissive AS tipo, roles::pg_catalog.text[] AS roles,
         cmd AS orden, qual AS usando, with_check AS chequeo
    FROM pg_catalog.pg_policies WHERE schemaname OPERATOR(pg_catalog.=) 'public' AND tablename OPERATOR(pg_catalog.<>) 'entorno_pruebas'
),
contemplados(rol) AS (VALUES ('agentes_revisor'), ('agentes_ro'), ('supabase_admin')),
foto AS (
  SELECT pg_catalog.json_build_object(
    'formato', 'mm-foto-estructura-4',
    'version', pg_catalog.current_setting('server_version_num')::pg_catalog.int4,
    'version_texto', pg_catalog.current_setting('server_version'),
    'search_path', pg_catalog.current_setting('search_path'),
    'usuario', current_user::pg_catalog.text,
    'colacion', (SELECT pg_catalog.json_build_object('collate', d.datcollate::pg_catalog.text, 'ctype', d.datctype::pg_catalog.text, 'proveedor', d.datlocprovider::pg_catalog.text,
                        'locale', coalesce(pg_catalog.to_jsonb(d) OPERATOR(pg_catalog.->>) 'datlocale', pg_catalog.to_jsonb(d) OPERATOR(pg_catalog.->>) 'daticulocale', ''), 'version', coalesce(d.datcollversion, ''))
                   FROM pg_catalog.pg_database d WHERE d.datname OPERATOR(pg_catalog.=) pg_catalog.current_database()),
    'tiene_stock', pg_catalog.to_regclass('public.stock') IS NOT NULL,
    'tiene_marca_pruebas', pg_catalog.to_regclass('public.entorno_pruebas') IS NOT NULL,
    'extensiones', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('nombre', e.extname::pg_catalog.text, 'esquema', n.nspname::pg_catalog.text, 'version', e.extversion) ORDER BY e.extname), '[]'::pg_catalog.json)
                      FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid OPERATOR(pg_catalog.=) e.extnamespace WHERE e.extname OPERATOR(pg_catalog.<>) 'plpgsql'),
    'objetos', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('clase', o.clase, 'nombre', o.nombre, 'ddl', o.ddl, 'dueno', o.dueno, 'estado', o.estado)
                                         ORDER BY o.clase, o.nombre), '[]'::pg_catalog.json) FROM objetos o),
    'excluidos', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('clase', 'disparador', 'nombre', pg_catalog.format('%s.%I', dp.tabla, dp.tgname),
                                                             'motivo', pg_catalog.format('llama a %I.%I (internet)', dp.esquema_funcion, dp.funcion),
                                                             'funcion', dp.causa_funcion, 'por', dp.causa_por) ORDER BY dp.tabla, dp.tgname), '[]'::pg_catalog.json)
                    FROM disparadores dp WHERE dp.externo),
    'no_soportado', pg_catalog.json_build_object(
        'tablas_particionadas', (SELECT pg_catalog.count(*) FROM rel r WHERE r.relkind OPERATOR(pg_catalog.=) 'p' OR r.relispartition),
        'herencia', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_inherits h JOIN rel r ON r.oid OPERATOR(pg_catalog.=) h.inhrelid),
        'vistas_materializadas', (SELECT pg_catalog.count(*) FROM rel r WHERE r.relkind OPERATOR(pg_catalog.=) 'm'),
        'tablas_foraneas', (SELECT pg_catalog.count(*) FROM rel r WHERE r.relkind OPERATOR(pg_catalog.=) 'f'),
        'tipos_compuestos', (SELECT pg_catalog.count(*) FROM rel r WHERE r.relkind OPERATOR(pg_catalog.=) 'c'),
        'reglas', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_rewrite w JOIN rel r ON r.oid OPERATOR(pg_catalog.=) w.ev_class WHERE w.rulename OPERATOR(pg_catalog.<>) '_RETURN'),
        'otros_tipos', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_type t WHERE t.typnamespace OPERATOR(pg_catalog.=) (SELECT oid FROM pub) AND t.typtype OPERATOR(pg_catalog.=) ANY (ARRAY['d', 'r', 'm'])
                          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_type'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) t.oid AND d.deptype OPERATOR(pg_catalog.=) 'e')),
        'tipos_base', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_type t WHERE t.typnamespace OPERATOR(pg_catalog.=) (SELECT oid FROM pub) AND t.typtype OPERATOR(pg_catalog.=) ANY (ARRAY['b', 'p']) AND t.typcategory OPERATOR(pg_catalog.<>) 'A'
                          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_type'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) t.oid AND d.deptype OPERATOR(pg_catalog.=) 'e')),
        'agregados_o_ventana', (SELECT pg_catalog.count(*) FROM funcs f WHERE f.prokind OPERATOR(pg_catalog.=) ANY (ARRAY['a', 'w'])),
        'funciones_con_cuerpo_sql_estandar', (SELECT pg_catalog.count(*) FROM funcs f JOIN pg_catalog.pg_proc p ON p.oid OPERATOR(pg_catalog.=) f.oid WHERE p.prosqlbody IS NOT NULL),
        'disparadores_con_funcion_de_otro_esquema', (SELECT pg_catalog.count(*) FROM disparadores dp WHERE dp.otro_esquema AND NOT dp.externo),
        -- Disparadores sobre tablas de otros esquemas (por ejemplo auth.users) que usan una funcion propia de public: la foto no
        -- los trae; si los hay, frena hasta decidir si el CRM los necesita (solo se lee el catalogo, ninguna fila).
        'disparadores_de_otros_esquemas_con_funcion_propia', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger tg
                          JOIN pg_catalog.pg_class c ON c.oid OPERATOR(pg_catalog.=) tg.tgrelid JOIN pg_catalog.pg_proc f ON f.oid OPERATOR(pg_catalog.=) tg.tgfoid
                         WHERE NOT tg.tgisinternal AND c.relnamespace OPERATOR(pg_catalog.<>) (SELECT oid FROM pub) AND f.pronamespace OPERATOR(pg_catalog.=) (SELECT oid FROM pub)
                           AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) f.oid AND d.deptype OPERATOR(pg_catalog.=) 'e')),
        'otros_lenguajes', (SELECT pg_catalog.count(*) FROM funcs f JOIN pg_catalog.pg_language l ON l.oid OPERATOR(pg_catalog.=) f.prolang WHERE f.prokind OPERATOR(pg_catalog.=) ANY (ARRAY['f', 'p']) AND l.lanname OPERATOR(pg_catalog.<>) ALL (ARRAY['sql', 'plpgsql'])),
        'operadores', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_operator o WHERE o.oprnamespace OPERATOR(pg_catalog.=) (SELECT oid FROM pub)
                          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_operator'::pg_catalog.regclass AND d.objid OPERATOR(pg_catalog.=) o.oid AND d.deptype OPERATOR(pg_catalog.=) 'e')),
        'estadisticas', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_statistic_ext s WHERE s.stxnamespace OPERATOR(pg_catalog.=) (SELECT oid FROM pub)),
        'secuencias_unlogged', (SELECT pg_catalog.count(*) FROM rel r WHERE r.relkind OPERATOR(pg_catalog.=) 'S' AND r.relpersistence OPERATOR(pg_catalog.=) 'u'),
        'columnas_virtuales', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_attribute a JOIN rel r ON r.oid OPERATOR(pg_catalog.=) a.attrelid
                                WHERE a.attnum OPERATOR(pg_catalog.>) 0 AND NOT a.attisdropped AND a.attgenerated OPERATOR(pg_catalog.<>) '' AND a.attgenerated OPERATOR(pg_catalog.<>) 's'),
        'vistas_con_valores_por_defecto', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_attrdef ad JOIN rel r ON r.oid OPERATOR(pg_catalog.=) ad.adrelid WHERE r.relkind OPERATOR(pg_catalog.=) 'v'),
        'identidad_con_otro_tipo', (SELECT pg_catalog.count(*) FROM identidad i JOIN rel r ON r.oid OPERATOR(pg_catalog.=) i.tabla
                                     JOIN pg_catalog.pg_attribute a ON a.attrelid OPERATOR(pg_catalog.=) i.tabla AND a.attnum OPERATOR(pg_catalog.=) i.col WHERE a.atttypid OPERATOR(pg_catalog.<>) i.seqtypid),
        'indices_invalidos', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_index i JOIN rel r ON r.oid OPERATOR(pg_catalog.=) i.indrelid WHERE NOT (i.indisvalid AND i.indisready AND i.indislive)),
        'identidad_replica_sin_indice', (SELECT pg_catalog.count(*) FROM rel r WHERE r.relkind OPERATOR(pg_catalog.=) 'r' AND r.relreplident OPERATOR(pg_catalog.=) 'i'
                                          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid OPERATOR(pg_catalog.=) r.oid AND i.indisreplident)),
        'disparadores_internos_cambiados', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger tg JOIN rel r ON r.oid OPERATOR(pg_catalog.=) tg.tgrelid WHERE tg.tgisinternal AND tg.tgenabled OPERATOR(pg_catalog.<>) 'O'),
        'publicacion_filtrada', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_publication_rel pr JOIN pg_catalog.pg_publication pb ON pb.oid OPERATOR(pg_catalog.=) pr.prpubid JOIN rel r ON r.oid OPERATOR(pg_catalog.=) pr.prrelid
                                  WHERE pb.pubname OPERATOR(pg_catalog.=) 'supabase_realtime' AND (pr.prqual IS NOT NULL OR pr.prattrs IS NOT NULL)),
        'publicacion_de_todas_las_tablas', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_publication pb WHERE pb.pubname OPERATOR(pg_catalog.=) 'supabase_realtime' AND pb.puballtables),
        'publicacion_por_esquema', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_publication_namespace pn JOIN pg_catalog.pg_publication pb ON pb.oid OPERATOR(pg_catalog.=) pn.pnpubid
                                     WHERE pb.pubname OPERATOR(pg_catalog.=) 'supabase_realtime')),
    'permisos', pg_catalog.json_build_object(
        'objetos', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('tipo', o.tipo, 'nombre', o.nombre) ORDER BY o.tipo, o.nombre), '[]'::pg_catalog.json) FROM perm_o o),
        'filas', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.row_to_json(f) ORDER BY f.tipo, f.nombre, f.columna, f.rol, f.priv), '[]'::pg_catalog.json) FROM perm_filas f)),
    'permisos_dueno', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('tipo', t.tipo, 'nombre', t.nombre, 'columna', t.columna, 'priv', t.privilege_type, 'da', t.is_grantable)
                                                    ORDER BY t.tipo, t.nombre, t.columna, t.privilege_type), '[]'::pg_catalog.json)
                         FROM (SELECT x.tipo, x.nombre, x.columna, x.privilege_type, x.is_grantable FROM perm_todos x WHERE x.grantee OPERATOR(pg_catalog.=) x.dueno
                               UNION ALL
                               SELECT 'SCHEMA', 'public', NULL, a.privilege_type, a.is_grantable FROM acl_esquema a WHERE a.grantee OPERATOR(pg_catalog.=) a.dueno
                               UNION ALL
                               SELECT 'TYPE', pg_catalog.format('%I.%I', 'public', a.typname), NULL, a.privilege_type, a.is_grantable FROM acl_tipos a WHERE a.grantee OPERATOR(pg_catalog.=) a.dueno) t),
    'dueno_esquema', (SELECT pg_catalog.pg_get_userbyid(n.nspowner)::pg_catalog.text FROM pg_catalog.pg_namespace n WHERE n.nspname OPERATOR(pg_catalog.=) 'public'),
    'permisos_esquema', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('rol', CASE WHEN a.grantee OPERATOR(pg_catalog.=) 0 THEN 'PUBLIC' ELSE r.rolname END, 'priv', a.privilege_type, 'da', a.is_grantable)
                                                  ORDER BY CASE WHEN a.grantee OPERATOR(pg_catalog.=) 0 THEN 'PUBLIC' ELSE r.rolname END, a.privilege_type), '[]'::pg_catalog.json)
                           FROM acl_esquema a LEFT JOIN pg_catalog.pg_roles r ON r.oid OPERATOR(pg_catalog.=) a.grantee
                          WHERE a.grantee OPERATOR(pg_catalog.=) 0 OR r.rolname OPERATOR(pg_catalog.=) ANY (ARRAY['anon', 'authenticated', 'service_role'])),
    'permisos_tipos', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('tipo', pg_catalog.format('%I.%I', 'public', a.typname), 'rol', CASE WHEN a.grantee OPERATOR(pg_catalog.=) 0 THEN 'PUBLIC' ELSE r.rolname END,
                                                                  'priv', a.privilege_type, 'da', a.is_grantable)
                                                ORDER BY a.typname, CASE WHEN a.grantee OPERATOR(pg_catalog.=) 0 THEN 'PUBLIC' ELSE r.rolname END, a.privilege_type), '[]'::pg_catalog.json)
                         FROM acl_tipos a LEFT JOIN pg_catalog.pg_roles r ON r.oid OPERATOR(pg_catalog.=) a.grantee
                        WHERE a.grantee OPERATOR(pg_catalog.=) 0 OR r.rolname OPERATOR(pg_catalog.=) ANY (ARRAY['anon', 'authenticated', 'service_role'])),
    'permisos_predeterminados', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('esquema', p.esquema, 'tipo', p.tipo, 'rol', CASE WHEN p.grantee OPERATOR(pg_catalog.=) 0 THEN 'PUBLIC' ELSE r.rolname END,
                                                                            'priv', p.privilege_type, 'da', p.is_grantable)
                                                          ORDER BY p.esquema, p.tipo, CASE WHEN p.grantee OPERATOR(pg_catalog.=) 0 THEN 'PUBLIC' ELSE r.rolname END, p.privilege_type), '[]'::pg_catalog.json)
                                   FROM predeterminados p LEFT JOIN pg_catalog.pg_roles r ON r.oid OPERATOR(pg_catalog.=) p.grantee
                                  WHERE p.grantee OPERATOR(pg_catalog.=) 0 OR r.rolname OPERATOR(pg_catalog.=) ANY (ARRAY['anon', 'authenticated', 'service_role', current_user::pg_catalog.text])),
    -- Roles con permisos que no se copian (ni el dueno ni los tres de Supabase): los contemplados se informan; otro frena la carga.
    'otros_roles', (SELECT coalesce(pg_catalog.json_agg(DISTINCT x.rolname), '[]'::pg_catalog.json) FROM (
                       SELECT r.rolname::pg_catalog.text AS rolname FROM perm_todos t JOIN pg_catalog.pg_roles r ON r.oid OPERATOR(pg_catalog.=) t.grantee WHERE t.grantee OPERATOR(pg_catalog.<>) t.dueno
                       UNION SELECT r.rolname::pg_catalog.text FROM acl_esquema a JOIN pg_catalog.pg_roles r ON r.oid OPERATOR(pg_catalog.=) a.grantee WHERE a.grantee OPERATOR(pg_catalog.<>) a.dueno
                       UNION SELECT r.rolname::pg_catalog.text FROM acl_tipos a JOIN pg_catalog.pg_roles r ON r.oid OPERATOR(pg_catalog.=) a.grantee WHERE a.grantee OPERATOR(pg_catalog.<>) a.dueno
                       UNION SELECT r.rolname::pg_catalog.text FROM predeterminados p JOIN pg_catalog.pg_roles r ON r.oid OPERATOR(pg_catalog.=) p.grantee) x
                     WHERE x.rolname OPERATOR(pg_catalog.<>) ALL (ARRAY['anon', 'authenticated', 'service_role', current_user::pg_catalog.text])),
    'roles_contemplados', (SELECT pg_catalog.json_agg(c.rol ORDER BY c.rol) FROM contemplados c),
    'roles', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('rol', r.rolname::pg_catalog.text, 'super', r.rolsuper, 'bypassrls', r.rolbypassrls, 'hereda', r.rolinherit,
                        'miembro_de', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('rol', g.rol, 'hereda', g.hereda, 'set', g.puede_set, 'admin', g.admin) ORDER BY g.rol), '[]'::pg_catalog.json)
                                         FROM (SELECT gr.rolname::pg_catalog.text AS rol, pg_catalog.bool_or(m.inherit_option) AS hereda, pg_catalog.bool_or(m.set_option) AS puede_set,
                                                      pg_catalog.bool_or(m.admin_option) AS admin
                                                 FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles gr ON gr.oid OPERATOR(pg_catalog.=) m.roleid WHERE m.member OPERATOR(pg_catalog.=) r.oid GROUP BY gr.rolname) g),
                        -- Pertenencias EFECTIVAS (tambien a traves de otros roles, a cualquier profundidad) y permisos sobre el esquema public.
                        'efectivos', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('rol', g.rolname::pg_catalog.text, 'usa', pg_catalog.pg_has_role(r.oid, g.oid, 'USAGE'),
                                                                                  'set', pg_catalog.pg_has_role(r.oid, g.oid, 'SET')) ORDER BY g.rolname), '[]'::pg_catalog.json)
                                        FROM pg_catalog.pg_roles g WHERE g.oid OPERATOR(pg_catalog.<>) r.oid AND pg_catalog.pg_has_role(r.oid, g.oid, 'MEMBER')),
                        'esquema', pg_catalog.json_build_object('usage', pg_catalog.has_schema_privilege(r.oid, 'public', 'USAGE'), 'create', pg_catalog.has_schema_privilege(r.oid, 'public', 'CREATE'),
                                                                'da_usage', pg_catalog.has_schema_privilege(r.oid, 'public', 'USAGE WITH GRANT OPTION'),
                                                                'da_create', pg_catalog.has_schema_privilege(r.oid, 'public', 'CREATE WITH GRANT OPTION')))
                     ORDER BY r.rolname), '[]'::pg_catalog.json)
                FROM pg_catalog.pg_roles r WHERE r.rolname OPERATOR(pg_catalog.=) ANY (ARRAY['anon', 'authenticated', 'service_role', current_user::pg_catalog.text])),
    'rls', pg_catalog.json_build_object(
        'tablas', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.row_to_json(x) ORDER BY x.tabla), '[]'::pg_catalog.json) FROM rls_tablas x),
        'politicas', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.row_to_json(x) ORDER BY x.tabla, x.nombre), '[]'::pg_catalog.json) FROM politicas x)),
    'publicacion', (SELECT coalesce(pg_catalog.json_agg(pg_catalog.format('%I.%I', pt.schemaname, pt.tablename) ORDER BY pt.tablename), '[]'::pg_catalog.json)
                      FROM pg_catalog.pg_publication_tables pt WHERE pt.pubname OPERATOR(pg_catalog.=) 'supabase_realtime' AND pt.schemaname OPERATOR(pg_catalog.=) 'public'),
    'publicacion_opciones', coalesce((SELECT pg_catalog.json_build_object('existe', true, 'insert', pb.pubinsert, 'update', pb.pubupdate, 'delete', pb.pubdelete,
                                              'truncate', pb.pubtruncate, 'raiz', pb.pubviaroot)
                                        FROM pg_catalog.pg_publication pb WHERE pb.pubname OPERATOR(pg_catalog.=) 'supabase_realtime'),
                                     pg_catalog.json_build_object('existe', false, 'insert', false, 'update', false, 'delete', false, 'truncate', false, 'raiz', false))
  )::pg_catalog.text AS t
),
-- La revision ANTES de entregar: si algo de lo que se entregaria coincide con un patron de credencial o de dato personal,
-- o una funcion tiene una configuracion propia fuera de la lista revisada, NO se entrega la foto.
textos_crudos AS (
  SELECT o.clase, o.nombre, o.nombre OPERATOR(pg_catalog.||) ' ' OPERATOR(pg_catalog.||) o.ddl AS t FROM objetos o
  UNION ALL
  SELECT 'politica', p.tabla OPERATOR(pg_catalog.||) '.' OPERATOR(pg_catalog.||) p.nombre,
         p.nombre OPERATOR(pg_catalog.||) ' ' OPERATOR(pg_catalog.||) pg_catalog.array_to_string(p.roles, ' ') OPERATOR(pg_catalog.||) ' ' OPERATOR(pg_catalog.||) coalesce(p.usando, '') OPERATOR(pg_catalog.||) ' ' OPERATOR(pg_catalog.||) coalesce(p.chequeo, '') FROM politicas p
),
-- Los textos que se revisan: tal cual, y el cuerpo de cada funcion leido con el lector de SQL (lex_res.n1: sin comentarios y
-- con cada texto escrito como '...'), para que ni un comentario ni una forma rara de escribir un texto escondan una clave.
textos AS (
  SELECT x.clase, x.nombre, x.t FROM textos_crudos x
  UNION ALL
  SELECT CASE WHEN f.prokind OPERATOR(pg_catalog.=) 'p' THEN 'procedimiento' ELSE 'funcion' END, f.oid::pg_catalog.regprocedure::pg_catalog.text, x.n1
    FROM lex_res x JOIN funcs f ON f.oid OPERATOR(pg_catalog.=) x.oid
),
config AS (
  SELECT CASE WHEN f.prokind OPERATOR(pg_catalog.=) 'p' THEN 'procedimiento' ELSE 'funcion' END AS clase, f.oid::pg_catalog.regprocedure::pg_catalog.text AS nombre,
         pg_catalog.split_part(cfg, '=', 1) AS param, pg_catalog.substr(cfg, pg_catalog.strpos(cfg, '=') OPERATOR(pg_catalog.+) 1) AS valor
    FROM funcs f CROSS JOIN LATERAL pg_catalog.unnest(f.proconfig) AS cfg WHERE f.prokind OPERATOR(pg_catalog.=) ANY (ARRAY['f', 'p'])
),
sospechas_obj AS (
  SELECT DISTINCT x.clase, x.nombre, pt.tipo AS que
    FROM textos x JOIN patrones pt ON pt.categoria OPERATOR(pg_catalog.=) ANY (ARRAY['credencial', 'personal']) AND CASE WHEN pt.i THEN x.t OPERATOR(pg_catalog.~*) pt.re ELSE x.t OPERATOR(pg_catalog.~) pt.re END
  UNION
  -- Un cuerpo de funcion que el lector no puede leer entero (comillas o comentarios sin cerrar) no se pudo revisar: no se entrega.
  SELECT CASE WHEN f.prokind OPERATOR(pg_catalog.=) 'p' THEN 'procedimiento' ELSE 'funcion' END, f.oid::pg_catalog.regprocedure::pg_catalog.text,
         'definicion que no se pudo leer entera (comillas o comentarios sin cerrar)'
    FROM lex_res x JOIN funcs f ON f.oid OPERATOR(pg_catalog.=) x.oid WHERE NOT x.ok
  UNION
  SELECT c.clase, c.nombre,
         CASE WHEN c.param OPERATOR(pg_catalog.=) ANY (ARRAY['search_path', 'statement_timeout', 'lock_timeout', 'work_mem']) THEN 'configuracion propia de la funcion (' OPERATOR(pg_catalog.||) c.param OPERATOR(pg_catalog.||) ' con un valor raro)'
              ELSE 'configuracion propia de la funcion (no permitida)' END
    FROM config c
   WHERE c.param OPERATOR(pg_catalog.<>) ALL (ARRAY['search_path', 'statement_timeout', 'lock_timeout', 'work_mem'])
      OR (c.param OPERATOR(pg_catalog.=) 'search_path' AND c.valor OPERATOR(pg_catalog.!~) '^\s*(""|((\$?[A-Za-z_][A-Za-z0-9_$]*|"[A-Za-z0-9_$ -]+")\s*,\s*)*(\$?[A-Za-z_][A-Za-z0-9_$]*|"[A-Za-z0-9_$ -]+"))\s*$')
      OR (c.param OPERATOR(pg_catalog.<>) 'search_path' AND c.valor OPERATOR(pg_catalog.!~) '^[0-9]+\s*[A-Za-z]{0,3}$')
  UNION
  SELECT 'configuracion', 'search_path', 'el search_path de la sesion nombra pg_catalog' WHERE pg_catalog.current_setting('search_path') OPERATOR(pg_catalog.~*) 'pg_catalog'
),
-- Y todo el resto de lo que se entregaria (nombres, roles, motivos, configuracion), texto por texto, por si algo no estaba en un objeto.
hojas AS (
  SELECT h.v OPERATOR(pg_catalog.#>>) '{}'::pg_catalog.text[] AS t
    FROM foto f CROSS JOIN LATERAL pg_catalog.jsonb_path_query(f.t::pg_catalog.jsonb, 'strict $.**'::pg_catalog.jsonpath) AS h(v)
   WHERE pg_catalog.jsonb_typeof(h.v) OPERATOR(pg_catalog.=) 'string'
),
sospechas AS (
  SELECT s.clase, s.nombre, s.que FROM sospechas_obj s
  UNION
  SELECT DISTINCT 'foto', '(otra parte de la foto)', pt.tipo
    FROM hojas x JOIN patrones pt ON pt.categoria OPERATOR(pg_catalog.=) ANY (ARRAY['credencial', 'personal']) AND CASE WHEN pt.i THEN x.t OPERATOR(pg_catalog.~*) pt.re ELSE x.t OPERATOR(pg_catalog.~) pt.re END
   WHERE NOT EXISTS (SELECT 1 FROM sospechas_obj)
),
-- La lista de rechazo misma, con los nombres que tambien parecen sensibles ocultos; si aun asi algo de la lista coincide con un
-- patron, se entrega solo un aviso fijo.
rechazo AS (
  SELECT pg_catalog.json_agg(pg_catalog.json_build_object('clase', s.clase,
           'nombre', CASE WHEN pg_catalog.length(s.nombre) OPERATOR(pg_catalog.>) 200 OR EXISTS (SELECT 1 FROM patrones p2 WHERE p2.categoria OPERATOR(pg_catalog.=) ANY (ARRAY['credencial', 'personal'])
                                                                            AND CASE WHEN p2.i THEN s.nombre OPERATOR(pg_catalog.~*) p2.re ELSE s.nombre OPERATOR(pg_catalog.~) p2.re END)
                          THEN '(nombre oculto: tambien parece sensible)' ELSE s.nombre END,
           'que', s.que) ORDER BY s.clase, s.nombre, s.que)::pg_catalog.text AS t
    FROM sospechas s
)
SELECT 'mm-foto-estructura-4' AS marca, n AS parte, pg_catalog.ceil(pg_catalog.length(f.t) OPERATOR(pg_catalog./) 60000.0)::pg_catalog.int4 AS de, pg_catalog.md5(f.t) AS md5_total,
       pg_catalog.substr(f.t, (n OPERATOR(pg_catalog.-) 1) OPERATOR(pg_catalog.*) 60000 OPERATOR(pg_catalog.+) 1, 60000) AS contenido
  FROM foto f CROSS JOIN LATERAL pg_catalog.generate_series(1, pg_catalog.ceil(pg_catalog.length(f.t) OPERATOR(pg_catalog./) 60000.0)::pg_catalog.int4) AS n
 WHERE NOT EXISTS (SELECT 1 FROM sospechas)
UNION ALL
SELECT 'mm-foto-RECHAZADA', 1, 1, '',
       CASE WHEN EXISTS (SELECT 1 FROM patrones p3 WHERE p3.categoria OPERATOR(pg_catalog.=) ANY (ARRAY['credencial', 'personal']) AND CASE WHEN p3.i THEN r.t OPERATOR(pg_catalog.~*) p3.re ELSE r.t OPERATOR(pg_catalog.~) p3.re END)
            THEN '[{"clase":"foto","nombre":"(oculto)","que":"la lista de rechazos tambien parece sensible"}]' ELSE r.t END
  FROM rechazo r
 WHERE EXISTS (SELECT 1 FROM sospechas)
 ORDER BY 2;

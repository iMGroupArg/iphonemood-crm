-- ============================================================================
--  11 · Secreto entre el CRM web y la base (después del 44, una sola vez)
--
--  Dónde: SQL Editor de Supabase, proyecto iphonemood, en UNA sola pestaña (no correrlo en dos a la vez).
--  Qué hace: si todavía no hay secreto, genera uno y lo muestra UNA SOLA VEZ (la base guarda solo su huella). Si ya hay
--  uno, NO genera otro: dice "YA HAY UN SECRETO" (así nunca se pisa el que ya está cargado en Vercel).
--  Las dos líneas van juntas: la primera traba la generación hasta el final, para que la segunda mire si ya hay uno
--  después de trabar (dos corridas a la vez no generan dos secretos distintos).
--
--  Qué hacer con el resultado: copiarlo DIRECTO a Vercel → Settings → Environment Variables → MM_RPC_SECRET (solo
--  "Production"). Nunca al chat, a un archivo ni a un mensaje.
--  Si se pierde ANTES de cargarlo en Vercel: correr una vez `SELECT public.mm_generar_secreto();` (genera otro y reemplaza
--  la huella) y cargar ese. Si ya estaba cargado en Vercel, no hace falta hacer nada.
-- ============================================================================
SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mm_config_secreto'));
SELECT CASE WHEN EXISTS (SELECT 1 FROM public.mm_config WHERE clave = 'rpc_secret_sha256')
            THEN 'YA HAY UN SECRETO: no se generó otro (ver el encabezado)'
            ELSE public.mm_generar_secreto() END AS mm_rpc_secret;

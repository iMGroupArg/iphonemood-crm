-- ============================================================================
--  11 · Secreto entre el CRM web y la base (después del 44). Se muestra UNA sola vez.
--
--  Si todavía no hay secreto, genera uno, guarda solo su huella y lo muestra: copiarlo directo a Vercel (proyecto real,
--  Settings → Environment Variables → MM_RPC_SECRET, solo "Production"). No pegarlo en ningún chat ni archivo.
--  Si YA hay uno (por ejemplo, se cortó la conexión después de generarlo), NO genera otro: lo dice y se frena.
--    · Si el anterior se perdió y TODAVÍA no se cargó en Vercel, se puede pisar con:  SELECT public.mm_generar_secreto();
--    · Si ya está en Vercel, no se toca (cambiarlo es una rotación: avisar).
-- ============================================================================
SELECT CASE WHEN EXISTS (SELECT 1 FROM public.mm_config WHERE clave = 'rpc_secret_sha256')
            THEN 'YA HAY UN SECRETO: no se generó otro (ver el encabezado)'
            ELSE public.mm_generar_secreto() END AS mm_rpc_secret;

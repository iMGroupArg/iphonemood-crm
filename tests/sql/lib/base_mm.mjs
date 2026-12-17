// Base común de los bancos de Mood Manager (scripts 44+): el esquema mínimo de Supabase de lib/base_meli.mjs, los scripts
// REALES de db/pendientes en el orden de corrida y una escritura DE PRUEBA que usa los ayudantes de C4 exactamente como lo
// hacen las escrituras comerciales (identificar al actor → admitir la operación → efecto → terminar, todo en una transacción).
import crypto from 'node:crypto';
import { SQL, ESQUEMA_MINIMO as ESQUEMA_BASE } from './base_meli.mjs';

// Cuentas del CRM web (Supabase Auth) inventadas: el vínculo comercial es por su id (sub del JWT), no por el correo.
export const subDe = (email) => { const h = crypto.createHash('md5').update(String(email)).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`; };
const CUENTAS_WEB = ['angel@prueba.invalid', 'franco@prueba.invalid', 'empleado@prueba.invalid'];
export const ESQUEMA_MINIMO = ESQUEMA_BASE + `
    -- Como Supabase: service_role nace con todo sobre lo nuevo (tablas, secuencias y funciones). Los scripts de Mood Manager
    -- se lo tienen que sacar (revisión integral).
    DO $r$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF; END $r$;
    GRANT USAGE ON SCHEMA public TO service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
    CREATE TABLE IF NOT EXISTS auth.users (id UUID PRIMARY KEY, email TEXT UNIQUE);
    INSERT INTO auth.users (id, email) VALUES ${CUENTAS_WEB.map((e) => `('${subDe(e)}', '${e}')`).join(', ')};
`;
export { SQL };

// Como el CRM web: el JWT trae el correo Y el id de la cuenta (sub). `sub` se puede forzar (cuenta reemplazada).
export const comoWeb = async (db, rol, email, fn, sub = email ? subDe(email) : null) => {
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [email ? JSON.stringify({ email, sub }) : '{}']);
  await db.query(`SET ROLE ${rol}`);
  try { return await fn(); } finally {
    await db.query('RESET ROLE');
    await db.query(`SELECT set_config('request.jwt.claims', '{}', false)`);
  }
};
export const SECRETO_MM = 'secreto-de-prueba-de-mood-manager-0123456789abcdef';
export const hashMm = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Actores de prueba (IDs inventados con el formato de Mood Manager).
export const ACTORES = {
  angel: { mm: 'U-a000000000000001', nombre: 'Angel', rol: 'admin', marcas: ['im', 'parfum'], email: 'angel@prueba.invalid' },
  franco: { mm: 'U-f000000000000002', nombre: 'Franco', rol: 'admin', marcas: ['im', 'parfum'], email: 'franco@prueba.invalid' },
  lautaro: { mm: 'U-1000000000000003', nombre: 'Lautaro', rol: 'vendedor', marcas: ['im'], email: null },
  parfum: { mm: 'U-2000000000000004', nombre: 'Vendedora Parfum', rol: 'vendedor', marcas: ['parfum'], email: null },
};
export const actor = (k) => JSON.stringify({ mm_usuario_id: ACTORES[k].mm });

// Una escritura de prueba: registra un "efecto" en una tabla propia. p_pausa_antes / p_pausa_despues duermen antes o después
// de reclamar el id (para las pruebas de concurrencia). p_rechazar devuelve un rechazo DEFINITIVO (409, queda guardado).
// p_romper tira un error inesperado DESPUÉS de reclamar (se deshace todo: la operación no queda hecha).
export const ESCRITURA_DE_PRUEBA = `
  CREATE TABLE IF NOT EXISTS public.prueba_efectos (id BIGSERIAL PRIMARY KEY, operacion UUID, valor TEXT);
  CREATE OR REPLACE FUNCTION public.prueba_escribir(p_secreto TEXT, p_actor JSONB, p_operacion_id UUID, p_negocio TEXT, p_cuerpo JSONB,
      p_tipo TEXT DEFAULT 'canje_registrar', p_pausa_antes NUMERIC DEFAULT 0, p_pausa_despues NUMERIC DEFAULT 0,
      p_rechazar BOOLEAN DEFAULT false, p_romper BOOLEAN DEFAULT false) RETURNS JSONB
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $f$
  DECLARE u public.comercial_usuarios; r JSONB; v_id BIGINT;
  BEGIN
    PERFORM public.mm__entrada(p_secreto, true);
    u := public.mm__actor(p_actor, true);
    IF p_pausa_antes > 0 THEN PERFORM pg_sleep(p_pausa_antes); END IF;
    r := public.mm__operacion_admitir(u, p_operacion_id, public.mm__huella(p_negocio, 'POST', 'prueba', p_cuerpo), p_tipo, public.mm__marca(p_negocio));
    IF r IS NOT NULL THEN RETURN r; END IF;
    IF p_pausa_despues > 0 THEN PERFORM pg_sleep(p_pausa_despues); END IF;
    IF p_romper THEN RAISE EXCEPTION 'falla inesperada de prueba'; END IF;
    IF p_rechazar THEN
      RETURN public.mm__operacion_terminar(u, p_operacion_id, public.mm__error(409, 'CANJE_CAMBIADO', 'rechazo definitivo de prueba'));
    END IF;
    INSERT INTO public.prueba_efectos (operacion, valor) VALUES (p_operacion_id, p_cuerpo ->> 'v') RETURNING id INTO v_id;
    RETURN public.mm__operacion_terminar(u, p_operacion_id, jsonb_build_object('status', 200, 'cuerpo', jsonb_build_object('ok', true, 'efecto', v_id)));
  END $f$;
  REVOKE ALL ON FUNCTION public.prueba_escribir(TEXT, JSONB, UUID, TEXT, JSONB, TEXT, NUMERIC, NUMERIC, BOOLEAN, BOOLEAN) FROM PUBLIC, authenticated;
  GRANT EXECUTE ON FUNCTION public.prueba_escribir(TEXT, JSONB, UUID, TEXT, JSONB, TEXT, NUMERIC, NUMERIC, BOOLEAN, BOOLEAN) TO anon;
  REVOKE ALL ON public.prueba_efectos FROM anon, authenticated;
`;

// Carga inicial de prueba (lo que en producción hace Franco fila por fila desde el SQL Editor).
export async function cargarActores(q) {
  for (const a of Object.values(ACTORES)) {
    await q(`INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, auth_user_id, auth_email, rol, marcas, creado_por, actualizado_por)
             VALUES ($1,$2,$3,$4,$5,$6,'carga inicial','carga inicial') ON CONFLICT (mm_usuario_id) DO NOTHING`, [a.mm, a.nombre, a.email ? subDe(a.email) : null, a.email, a.rol, a.marcas]);
  }
}

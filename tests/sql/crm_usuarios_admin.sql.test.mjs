// Banco de pruebas de db/pendientes/crm_usuarios_admin.sql (script 50: usuarios del CRM solo para administradores,
// decisión 2.1) contra un Postgres REAL (pglite), con las políticas del 2026-07-01 tal cual y los privilegios de Supabase.
//
//   cd tests/sql && node crm_usuarios_admin.sql.test.mjs
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { SQL, ESQUEMA_MINIMO, cargarActores, comoWeb } from './lib/base_mm.mjs';

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + String(det).slice(0, 600)}`); };
const falla = async (fn) => { try { await fn(); return null; } catch (e) { return String(e.message || e).slice(0, 300); } };

// La tabla real del CRM (id, email, nombre, activo, creado_en) y las políticas de db/migrations/20260701_rls_politicas.sql.
const USUARIOS_CRM = `
  DROP TABLE public.usuarios_autorizados CASCADE;
  CREATE TABLE public.usuarios_autorizados (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), email TEXT NOT NULL UNIQUE,
    nombre TEXT, activo BOOLEAN NOT NULL DEFAULT true, creado_en TIMESTAMPTZ NOT NULL DEFAULT now());
  CREATE OR REPLACE FUNCTION public.is_authorized_user() RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM public.usuarios_autorizados WHERE email = (auth.jwt() ->> 'email') AND activo = true) $$;
  CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('role', true) $$;
  ALTER TABLE public.usuarios_autorizados ENABLE ROW LEVEL SECURITY;
  CREATE POLICY "usuarios_autorizados_select_own" ON public.usuarios_autorizados FOR SELECT
    USING (auth.role() = 'authenticated' AND email = (auth.jwt() ->> 'email'));
  CREATE POLICY "usuarios_autorizados_select_all" ON public.usuarios_autorizados FOR SELECT USING (public.is_authorized_user());
  CREATE POLICY "usuarios_autorizados_insert" ON public.usuarios_autorizados FOR INSERT WITH CHECK (public.is_authorized_user());
  CREATE POLICY "usuarios_autorizados_update" ON public.usuarios_autorizados FOR UPDATE USING (public.is_authorized_user());
  CREATE POLICY "usuarios_autorizados_delete" ON public.usuarios_autorizados FOR DELETE USING (public.is_authorized_user());
  GRANT ALL ON public.usuarios_autorizados TO anon, authenticated;
  INSERT INTO public.usuarios_autorizados (email, nombre) VALUES
    ('angel@prueba.invalid', 'Angel'), ('franco@prueba.invalid', 'Franco'), ('empleado@prueba.invalid', 'Empleado'), ('otro@prueba.invalid', 'Otro');
`;

async function base({ conAdmins = true } = {}) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(ESQUEMA_MINIMO);
  await db.exec(USUARIOS_CRM);
  await db.exec('CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
  await db.exec(SQL('catalogo_modelos_publico.sql'));
  await db.exec(SQL('mm_base.sql'));
  if (conAdmins) await cargarActores((s, p) => db.query(s, p));
  return db;
}
const web = (db, email, sql, p = []) => comoWeb(db, 'authenticated', email, () => db.query(sql, p));
const fila = async (db, email) => (await db.query(`SELECT * FROM public.usuarios_autorizados WHERE email = $1`, [email])).rows[0];

// ── 1 · Instalación ──────────────────────────────────────────────────────────────────────────────────────────────
{
  const sinAdmins = await base({ conAdmins: false });
  const e = await falla(() => sinAdmins.exec(SQL('crm_usuarios_admin.sql')));
  await sinAdmins.exec('ROLLBACK');
  check('1 Sin ningún administrador comercial vinculado, el 50 no sigue (nadie quedaría sin poder dar acceso) y no cambia nada',
    /No hay ningún administrador comercial/.test(e || '') && (await sinAdmins.query(`SELECT count(*)::int n FROM pg_policies WHERE policyname = 'usuarios_autorizados_insert' AND with_check LIKE '%is_crm_admin%'`)).rows[0].n === 0, e);

  const db = await base();
  const ver = (await db.exec(SQL('crm_usuarios_admin.sql'))).at(-1).rows;
  check('1 Instalación: todos los controles ✅', ver.length === 5 && ver.every((r) => r.resultado === '✅'), JSON.stringify(ver));
  const admins = (await db.query(`SELECT email FROM public.usuarios_autorizados WHERE es_admin ORDER BY email`)).rows.map((r) => r.email);
  check('1 Quedan como administradores del CRM los admins comerciales vinculados (Angel y Franco), nadie más', JSON.stringify(admins) === JSON.stringify(['angel@prueba.invalid', 'franco@prueba.invalid']), JSON.stringify(admins));
  const ver2 = (await db.exec(SQL('crm_usuarios_admin.sql'))).at(-1).rows;
  check('1 Se puede correr dos veces (idempotente)', ver2.every((r) => r.resultado === '✅'), JSON.stringify(ver2));
  // Si después se saca a uno por SQL, volver a correrlo NO lo vuelve a nombrar.
  await db.query(`UPDATE public.usuarios_autorizados SET es_admin = false WHERE email = 'franco@prueba.invalid'`);
  await db.exec(SQL('crm_usuarios_admin.sql'));
  check('1 Volver a correrlo no pisa lo que se decidió por SQL', !(await fila(db, 'franco@prueba.invalid')).es_admin);
  await db.query(`UPDATE public.usuarios_autorizados SET es_admin = true WHERE email = 'franco@prueba.invalid'`);

  // ── 2 · Un empleado (autorizado, no admin) ──────────────────────────────────────────────────────────────────────
  const eAlta = await falla(() => web(db, 'empleado@prueba.invalid', `INSERT INTO public.usuarios_autorizados (email, nombre) VALUES ('nuevo@prueba.invalid', 'x')`));
  check('2 Un empleado NO da acceso a nadie (lo frena la base)', /row-level security|violates|USUARIOS_SOLO_ADMIN/i.test(eAlta || ''), eAlta);
  const nCambio = (await web(db, 'empleado@prueba.invalid', `UPDATE public.usuarios_autorizados SET activo = false WHERE email = 'otro@prueba.invalid' RETURNING id`)).rows.length;
  const nBaja = (await web(db, 'empleado@prueba.invalid', `DELETE FROM public.usuarios_autorizados WHERE email = 'otro@prueba.invalid' RETURNING id`)).rows.length;
  check('2 Un empleado NO desactiva ni borra a otro (0 filas afectadas)', nCambio === 0 && nBaja === 0 && (await fila(db, 'otro@prueba.invalid')).activo === true, `${nCambio} ${nBaja}`);
  const nYo = (await web(db, 'empleado@prueba.invalid', `UPDATE public.usuarios_autorizados SET es_admin = true WHERE email = 'empleado@prueba.invalid' RETURNING id`)).rows.length;
  check('2 Un empleado no se nombra administrador', nYo === 0 && !(await fila(db, 'empleado@prueba.invalid')).es_admin);
  const lista = (await web(db, 'empleado@prueba.invalid', `SELECT email FROM public.usuarios_autorizados`)).rows.length;
  check('2 Un empleado sigue viendo la lista (la lectura no cambia) y entra igual', lista === 4);
  const hEmp = (await web(db, 'empleado@prueba.invalid', `SELECT count(*)::int n FROM public.usuarios_autorizados_historial`)).rows[0].n;
  check('2 Un empleado no ve el historial de usuarios', hEmp === 0);
  const eAnon = await falla(() => comoWeb(db, 'anon', null, () => db.query(`INSERT INTO public.usuarios_autorizados (email) VALUES ('x@prueba.invalid')`)));
  check('2 Sin sesión (anon) tampoco', !!eAnon, eAnon);

  // ── 3 · Un administrador ───────────────────────────────────────────────────────────────────────────────────────
  await web(db, 'angel@prueba.invalid', `INSERT INTO public.usuarios_autorizados (email, nombre) VALUES ('nuevo@prueba.invalid', 'Nuevo')`);
  check('3 Un administrador da acceso a un usuario nuevo (entra activo y sin ser admin)', (await fila(db, 'nuevo@prueba.invalid'))?.activo === true && (await fila(db, 'nuevo@prueba.invalid'))?.es_admin === false);
  await web(db, 'angel@prueba.invalid', `UPDATE public.usuarios_autorizados SET activo = false, nombre = 'Otro (baja)' WHERE email = 'otro@prueba.invalid'`);
  check('3 Un administrador modifica y desactiva a otro usuario', (await fila(db, 'otro@prueba.invalid')).activo === false && (await fila(db, 'otro@prueba.invalid')).nombre === 'Otro (baja)');
  await web(db, 'franco@prueba.invalid', `DELETE FROM public.usuarios_autorizados WHERE email = 'otro@prueba.invalid'`);
  check('3 Otro administrador lo elimina', !(await fila(db, 'otro@prueba.invalid')));
  const eAdm = await falla(() => web(db, 'angel@prueba.invalid', `INSERT INTO public.usuarios_autorizados (email, es_admin) VALUES ('jefe@prueba.invalid', true)`));
  const eProm = await falla(() => web(db, 'angel@prueba.invalid', `UPDATE public.usuarios_autorizados SET es_admin = true WHERE email = 'empleado@prueba.invalid'`));
  check('3 Ni un administrador nombra administradores desde la web (solo por el editor SQL)', /USUARIOS_ADMIN_SOLO_SQL/.test(eAdm || '') && /USUARIOS_ADMIN_SOLO_SQL/.test(eProm || ''), `${eAdm} | ${eProm}`);
  const eOtroAdm = await falla(() => web(db, 'angel@prueba.invalid', `UPDATE public.usuarios_autorizados SET activo = false WHERE email = 'franco@prueba.invalid'`));
  const eBorrAdm = await falla(() => web(db, 'franco@prueba.invalid', `DELETE FROM public.usuarios_autorizados WHERE email = 'angel@prueba.invalid'`));
  check('3 Un administrador no desactiva ni borra al otro (ninguno deja afuera al otro)', /USUARIOS_OTRO_ADMIN|USUARIOS_PROPIO/.test(eOtroAdm || '') && /USUARIOS_OTRO_ADMIN|USUARIOS_PROPIO/.test(eBorrAdm || '')
    && (await fila(db, 'franco@prueba.invalid')).activo && !!(await fila(db, 'angel@prueba.invalid')), `${eOtroAdm} | ${eBorrAdm}`);
  const ePropio = await falla(() => web(db, 'angel@prueba.invalid', `DELETE FROM public.usuarios_autorizados WHERE email = 'angel@prueba.invalid'`));
  check('3 Nadie se borra a sí mismo desde la web', /USUARIOS_PROPIO|USUARIOS_OTRO_ADMIN/.test(ePropio || ''), ePropio);
  // Un administrador desactivado (por SQL) deja de poder administrar.
  await db.query(`UPDATE public.usuarios_autorizados SET activo = false WHERE email = 'franco@prueba.invalid'`);
  const nInact = await falla(() => web(db, 'franco@prueba.invalid', `INSERT INTO public.usuarios_autorizados (email) VALUES ('y@prueba.invalid')`));
  check('3 Un administrador desactivado ya no administra', !!nInact, nInact);
  await db.query(`UPDATE public.usuarios_autorizados SET activo = true WHERE email = 'franco@prueba.invalid'`);

  // ── 4 · Historial y editor SQL ─────────────────────────────────────────────────────────────────────────────────
  const h = (await web(db, 'angel@prueba.invalid', `SELECT accion, email, por FROM public.usuarios_autorizados_historial WHERE email IN ('nuevo@prueba.invalid', 'otro@prueba.invalid') ORDER BY id`)).rows;
  check('4 El historial registra alta, cambio y baja con quién lo hizo (lo ve un administrador)',
    JSON.stringify(h.map((x) => x.accion)) === JSON.stringify(['alta', 'cambio', 'baja']) && h[0].por === 'angel@prueba.invalid' && h[2].por === 'franco@prueba.invalid', JSON.stringify(h));
  const eHist = await falla(() => web(db, 'angel@prueba.invalid', `DELETE FROM public.usuarios_autorizados_historial`));
  check('4 Nadie borra el historial desde la web', !!eHist, eHist);
  await db.query(`UPDATE public.usuarios_autorizados SET es_admin = true WHERE email = 'empleado@prueba.invalid'`);
  check('4 Desde el editor SQL sí se nombra un administrador (y queda en el historial)', (await fila(db, 'empleado@prueba.invalid')).es_admin
    && (await db.query(`SELECT count(*)::int n FROM public.usuarios_autorizados_historial WHERE email = 'empleado@prueba.invalid' AND accion = 'cambio'`)).rows[0].n === 1);

  // ── 5 · Lo demás del CRM no cambia ──────────────────────────────────────────────────────────────────────────────
  await db.query(`UPDATE public.usuarios_autorizados SET es_admin = false WHERE email = 'empleado@prueba.invalid'`);
  check('5 is_authorized_user() sigue igual para un empleado (stock y precios siguen con sus permisos)',
    (await web(db, 'empleado@prueba.invalid', `SELECT public.is_authorized_user() a, public.is_crm_admin() b`)).rows[0].a === true
    && (await web(db, 'empleado@prueba.invalid', `SELECT public.is_crm_admin() b`)).rows[0].b === false);
  check('5 is_crm_admin() no la puede llamar anon', !!(await falla(() => comoWeb(db, 'anon', null, () => db.query(`SELECT public.is_crm_admin()`)))));
}

// ── 6 · Revisión de Codex (vuelta 1 de lo nuevo): A2, B1, B2, B3, B4 ───────────────────────────────────────────────
{
  const db = await base();
  await db.exec(SQL('crm_usuarios_admin.sql'));
  // A2: una función privilegiada que escribe la tabla en nombre de un empleado igual exige que sea administrador.
  await db.exec(`CREATE FUNCTION public.prueba_privilegiada(p_email TEXT) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    UPDATE public.usuarios_autorizados SET nombre = 'cambiado' WHERE email = p_email $$;
    GRANT EXECUTE ON FUNCTION public.prueba_privilegiada(TEXT) TO authenticated;`);
  const ePriv = await falla(() => web(db, 'empleado@prueba.invalid', `SELECT public.prueba_privilegiada('otro@prueba.invalid')`));
  check('6 (A2) Una función privilegiada llamada por un empleado no le cambia nada a otro usuario (USUARIOS_SOLO_ADMIN)',
    /USUARIOS_SOLO_ADMIN/.test(ePriv || '') && (await fila(db, 'otro@prueba.invalid')).nombre === 'Otro', ePriv);
  // B1: TRUNCATE no pasa por las políticas: queda revocado.
  const eTrunc = await falla(() => web(db, 'angel@prueba.invalid', `TRUNCATE public.usuarios_autorizados`));
  const eTruncEmp = await falla(() => web(db, 'empleado@prueba.invalid', `TRUNCATE public.usuarios_autorizados CASCADE`));
  check('6 (B1) Nadie vacía la tabla de usuarios desde la web (TRUNCATE revocado), ni un administrador',
    /permission denied/i.test(eTrunc || '') && /permission denied/i.test(eTruncEmp || '') && (await db.query(`SELECT count(*)::int n FROM public.usuarios_autorizados`)).rows[0].n === 4, `${eTrunc} | ${eTruncEmp}`);
  // B4: el historial se anota después del cambio: un "on conflict do nothing" no deja un alta falsa; un "do update", un solo cambio.
  const antesH = (await db.query(`SELECT count(*)::int n FROM public.usuarios_autorizados_historial`)).rows[0].n;
  await web(db, 'angel@prueba.invalid', `INSERT INTO public.usuarios_autorizados (email, nombre) VALUES ('otro@prueba.invalid', 'x') ON CONFLICT (email) DO NOTHING`);
  const trasNada = (await db.query(`SELECT count(*)::int n FROM public.usuarios_autorizados_historial`)).rows[0].n;
  await web(db, 'angel@prueba.invalid', `INSERT INTO public.usuarios_autorizados (email, nombre) VALUES ('otro@prueba.invalid', 'x') ON CONFLICT (email) DO UPDATE SET nombre = 'Otro 2'`);
  const trasUpd = (await db.query(`SELECT accion FROM public.usuarios_autorizados_historial ORDER BY id`)).rows.slice(trasNada).map((r) => r.accion);
  check('6 (B4) "On conflict do nothing" no deja un alta en el historial; "do update" deja un solo cambio',
    trasNada === antesH && JSON.stringify(trasUpd) === JSON.stringify(['cambio']), JSON.stringify([antesH, trasNada, trasUpd]));
  // B2: si por SQL se sacan TODOS los administradores, volver a correr el 50 no nombra a nadie (y el 50.1 lo muestra).
  await db.query(`UPDATE public.usuarios_autorizados SET es_admin = false`);
  const ver = (await db.exec(SQL('crm_usuarios_admin.sql'))).at(-1).rows;
  check('6 (B2) Sin ningún administrador, volver a correr el 50 no nombra a nadie y el 50.1 queda en ❌ (lo demás ✅)',
    (await db.query(`SELECT count(*)::int n FROM public.usuarios_autorizados WHERE es_admin`)).rows[0].n === 0
    && ver.find((r) => r.id === '50.1').resultado === '❌' && ver.filter((r) => r.id !== '50.1').every((r) => r.resultado === '✅'), JSON.stringify(ver));
}
{
  // B3: correos repetidos escritos distinto: la primera instalación no sigue y no cambia nada.
  const dup = await base();
  await dup.query(`INSERT INTO public.usuarios_autorizados (email, nombre) VALUES ('Angel@prueba.invalid ', 'Angel bis')`);
  const eDup = await falla(() => dup.exec(SQL('crm_usuarios_admin.sql')));
  await dup.exec('ROLLBACK');
  const col = (await dup.query(`SELECT count(*)::int n FROM information_schema.columns WHERE table_name = 'usuarios_autorizados' AND column_name = 'es_admin'`)).rows[0].n;
  check('6 (B3) Correos repetidos escritos distinto: el 50 no sigue, dice cómo verlos y no cambia nada', /repetidos/.test(eDup || '') && col === 0, eDup);
  // B3: un correo con mayúsculas no queda como administrador (nunca coincidiría con la cuenta) y el 50 no sigue si no queda otro.
  const may = await base();
  await may.query(`UPDATE public.usuarios_autorizados SET email = upper(email) WHERE email IN ('angel@prueba.invalid', 'franco@prueba.invalid')`);
  const eMay = await falla(() => may.exec(SQL('crm_usuarios_admin.sql')));
  await may.exec('ROLLBACK');
  check('6 (B3) Con los correos de los admins en mayúsculas no nombra a nadie y no sigue', /No hay ningún administrador comercial/.test(eMay || ''), eMay);
}

console.log(`\n${ok} pasan, ${fail} fallan de ${ok + fail}`);
process.exit(fail ? 1 : 0);

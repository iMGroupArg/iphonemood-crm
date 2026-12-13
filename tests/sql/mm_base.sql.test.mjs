// Banco de pruebas de db/pendientes/mm_base.sql (script 44: Mood Manager, bloque A) contra un Postgres REAL (pglite).
//
//   cd tests/sql && node mm_base.sql.test.mjs
//
// Lo que tiene que quedar demostrado (contrato 1.2 §3, §7.2, §7.3; tareas C1, C3 lado base, C4):
//   · sin el secreto del servidor, nada entra; nunca por GET; una escritura nunca en una transacción de solo lectura;
//   · el rol y las marcas los decide la base (un pedido que dice "admin" no sirve); sin fila → ACTOR_DESCONOCIDO;
//   · el registro de operaciones: el mismo pedido devuelve lo guardado sin repetir el efecto; otro pedido con el mismo id
//     → OPERACION_CAMBIADA; reconciliar deja el id descartado y una escritura tardía no hace nada; un rechazo definitivo
//     también queda guardado; la clave nunca se borra; la lápida contesta 'vencida' / OPERACION_VENCIDA;
//   · permisos en cada paso: una marca revocada o un rol que ya no corresponde no revela el resultado guardado;
//   · los ayudantes y las tablas no los toca el navegador (anon ni authenticated), ni los agentes.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import crypto from 'node:crypto';
import { SQL, ESQUEMA_MINIMO, SECRETO_MM, hashMm, ACTORES, actor, ESCRITURA_DE_PRUEBA, cargarActores, subDe } from './lib/base_mm.mjs';
import { comoWeb as comoRol } from './lib/base_mm.mjs';

let ok = 0, fail = 0;
const check = (n, cond, det = '') => { cond ? ok++ : fail++; console.log(`${cond ? '  ok  ' : ' FALLA'} │ ${n}${cond ? '' : '  → ' + det}`); };
const falla = async (fn) => { try { await fn(); return null; } catch (e) { return String(e.message || e).slice(0, 300); } };
const uuid = () => crypto.randomUUID();

async function base({ conSecreto = true, conActores = true } = {}) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(ESQUEMA_MINIMO);
  await db.exec('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
  // Los roles de la red de agentes (script 26) ya existen en producción: no tienen que heredar nada de esto.
  await db.exec('CREATE ROLE agentes_ro NOLOGIN; CREATE ROLE agentes_revisor NOLOGIN;');
  await db.exec(SQL('mm_base.sql'));
  if (conSecreto) await db.query(`INSERT INTO public.mm_config (clave, valor) VALUES ('rpc_secret_sha256', $1)`, [hashMm(SECRETO_MM)]);
  if (conActores) await cargarActores((s, p) => db.query(s, p));
  await db.exec(ESCRITURA_DE_PRUEBA);
  return db;
}
const comoAnon = async (db, fn) => { await db.query('SET ROLE anon'); try { return await fn(); } finally { await db.query('RESET ROLE'); } };
const val = (rows) => rows.rows[0].r;
const identidad = (db, a, secreto = SECRETO_MM) => comoAnon(db, async () => val(await db.query(`SELECT public.mm_identidad($1, $2::jsonb) AS r`, [secreto, a])));
const reconciliar = (db, a, op, secreto = SECRETO_MM, negocio = 'im') => comoAnon(db, async () => val(await db.query(`SELECT public.mm_operacion_reconciliar($1, $2::jsonb, $3::uuid, $4) AS r`, [secreto, a, op, negocio])));
const escribir = (db, a, op, o = {}) => comoAnon(db, async () => val(await db.query(
  `SELECT public.prueba_escribir($1, $2::jsonb, $3::uuid, $4, $5::jsonb, $6, 0, 0, $7, $8) AS r`,
  [o.secreto ?? SECRETO_MM, a, op, o.negocio ?? 'im', JSON.stringify(o.cuerpo ?? { v: 'x' }), o.tipo ?? 'canje_registrar', o.rechazar ?? false, o.romper ?? false])));
const efectos = async (db, op) => (await db.query(`SELECT count(*)::int n FROM public.prueba_efectos WHERE operacion = $1`, [op])).rows[0].n;
const envejecer = (db, op, dias = 91) => db.query(`UPDATE public.mm_operaciones SET actualizada_en = now() - make_interval(days => $2) WHERE operacion_id = $1`, [op, dias]);
const codigo = (e) => (String(e || '').match(/[A-Z_]{6,}|no autorizado/) || [''])[0];

console.log('\n══ Mood Manager, bloque A: identidad, entrada y operaciones (Postgres en WebAssembly) ══\n');

// ── 1 · Corre limpio, dos veces; verificación ─────────────────────────────────
{
  const db = await base({ conSecreto: false, conActores: false });
  const e1 = await falla(() => db.exec(SQL('mm_base.sql'))), e2 = await falla(() => db.exec(SQL('mm_base.sql')));
  check('1 El script 44 corre dos veces más sin romper (idempotente)', !e1 && !e2, `${e1} | ${e2}`);
  const res = await db.exec(SQL('mm_base.sql'));
  const ver = res.at(-1).rows;
  const de = (id) => ver.find((r) => r.id === id)?.resultado;
  check('1 La verificación da ✅ en 44.1 a 44.4 (tablas, RLS, permisos de entrada y de ayudantes)', ['44.1', '44.2', '44.3', '44.4'].every((i) => de(i) === '✅'), JSON.stringify(ver));
  check('1 … y ❌ en 44.5 y 44.6 mientras falten el secreto y la carga inicial (avisa qué hacer)', de('44.5') === '❌' && de('44.6') === '❌', JSON.stringify(ver));
  const s = val(await db.query(`SELECT public.mm_generar_secreto() AS r`));
  await cargarActores((x, p) => db.query(x, p));
  const ver2 = (await db.exec(SQL('mm_base.sql'))).at(-1).rows;
  check('1 Con mm_generar_secreto() y la carga inicial, todo ✅', ver2.every((r) => r.resultado === '✅') && /^[0-9a-f]{64}$/.test(s), JSON.stringify(ver2));
  const guardado = (await db.query(`SELECT valor FROM public.mm_config WHERE clave = 'rpc_secret_sha256'`)).rows[0].valor;
  check('1 La base guarda SOLO el hash del secreto generado (nunca el secreto)', guardado === hashMm(s) && guardado !== s);
  const sinSuper = new PGlite({ extensions: { pgcrypto } });
  await sinSuper.exec(ESQUEMA_MINIMO + `CREATE ROLE comun NOLOGIN; GRANT CREATE ON SCHEMA public TO comun;`);
  await sinSuper.exec('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions');
  const eRol = await falla(async () => { await sinSuper.exec('SET ROLE comun'); await sinSuper.exec(SQL('mm_base.sql')); });
  check('1 Corrido con un rol que no saltea RLS, frena con un mensaje claro', /rol postgres/.test(eRol || ''), eRol);
}

// ── 2 · El secreto del servidor (C3, lado base) ───────────────────────────────
{
  const db = await base();
  check('2 Con el secreto correcto, entra', (await identidad(db, actor('lautaro'))).status === 200);
  check('2 Con un secreto equivocado: no autorizado', codigo(await falla(() => identidad(db, actor('lautaro'), 'otro-secreto-que-no-es-0123456789abcdef'))) === 'no autorizado');
  check('2 Sin secreto (NULL) o corto: no autorizado, sin calcular nada', codigo(await falla(() => identidad(db, actor('lautaro'), null))) === 'no autorizado'
    && codigo(await falla(() => identidad(db, actor('lautaro'), 'corto'))) === 'no autorizado');
  const db2 = await base({ conSecreto: false });
  check('2 Sin hash cargado, CERRADO aunque manden algo largo', codigo(await falla(() => identidad(db2, actor('lautaro')))) === 'no autorizado');
  // Rotación: el viejo y el nuevo valen a la vez; al terminar, solo el nuevo.
  const nuevo = val(await db.query(`SELECT public.mm_generar_secreto(true) AS r`));
  check('2 Durante una rotación valen el secreto viejo y el nuevo', (await identidad(db, actor('lautaro'))).status === 200 && (await identidad(db, actor('lautaro'), nuevo)).status === 200);
  await db.query(`SELECT public.mm_rotacion_terminar()`);
  check('2 Al terminar la rotación, el viejo deja de valer y el nuevo sigue', codigo(await falla(() => identidad(db, actor('lautaro')))) === 'no autorizado'
    && (await identidad(db, actor('lautaro'), nuevo)).status === 200);
  // Nunca por GET (PostgREST pondría el secreto en la URL) y una escritura nunca en solo lectura.
  const db3 = await base();
  await db3.query(`SELECT set_config('request.method', 'GET', false)`);
  check('2 Por GET se rechaza ANTES de mirar el secreto (METODO_NO_PERMITIDO), también en una lectura', codigo(await falla(() => identidad(db3, actor('lautaro')))) === 'METODO_NO_PERMITIDO'
    && codigo(await falla(() => identidad(db3, actor('lautaro'), 'mal'))) === 'METODO_NO_PERMITIDO');
  await db3.query(`SELECT set_config('request.method', 'POST', false)`);
  await db3.query('SET ROLE anon');
  const eRo = await falla(async () => { await db3.query('BEGIN READ ONLY'); try { return await db3.query(`SELECT public.mm_operacion_reconciliar($1, $2::jsonb, $3::uuid, 'im')`, [SECRETO_MM, actor('lautaro'), uuid()]); } finally { await db3.query('ROLLBACK'); } });
  await db3.query('RESET ROLE');
  check('2 Una escritura (reconciliar) en una transacción de solo lectura: METODO_NO_PERMITIDO', codigo(eRo) === 'METODO_NO_PERMITIDO', eRo);
}

// ── 3 · Identidad comercial (C1) ───────────────────────────────────────────────
{
  const db = await base();
  const yo = await identidad(db, actor('lautaro'));
  check('3 mm_identidad devuelve el rol y las marcas QUE DICE LA BASE', yo.cuerpo.usuario.rol === 'vendedor' && JSON.stringify(yo.cuerpo.usuario.marcas) === '["im"]', JSON.stringify(yo));
  check('3 Un pedido que además dice "rol: admin" se rechaza (CAMPO_NO_PERMITIDO): el rol nunca sale del pedido',
    codigo(await falla(() => identidad(db, JSON.stringify({ mm_usuario_id: ACTORES.lautaro.mm, rol: 'admin' })))) === 'CAMPO_NO_PERMITIDO');
  check('3 Un actor sin fila: ACTOR_DESCONOCIDO', codigo(await falla(() => identidad(db, JSON.stringify({ mm_usuario_id: 'U-9999999999999999' })))) === 'ACTOR_DESCONOCIDO');
  check('3 Un nombre de usuario en vez del ID interno, o un actor mal formado: ACTOR_DESCONOCIDO',
    codigo(await falla(() => identidad(db, JSON.stringify({ mm_usuario_id: 'lautaro' })))) === 'ACTOR_DESCONOCIDO'
    && codigo(await falla(() => identidad(db, '"U-1000000000000003"'))) === 'ACTOR_DESCONOCIDO'
    && codigo(await falla(() => identidad(db, null))) === 'ACTOR_DESCONOCIDO');
  await db.query(`UPDATE public.comercial_usuarios SET activo = false, actualizado_por = 'prueba' WHERE mm_usuario_id = $1`, [ACTORES.lautaro.mm]);
  check('3 Un usuario desactivado: NO_AUTORIZADO', codigo(await falla(() => identidad(db, actor('lautaro')))) === 'NO_AUTORIZADO');
  const hist = (await db.query(`SELECT accion, antes->>'activo' a, despues->>'activo' d, por FROM public.comercial_usuarios_historial h
                                JOIN public.comercial_usuarios u ON u.id = h.usuario_id WHERE u.mm_usuario_id = $1 ORDER BY h.id`, [ACTORES.lautaro.mm])).rows;
  check('3 El historial guarda el alta y el cambio (antes, después, quién)', hist.length === 2 && hist[0].accion === 'alta' && hist[1].a === 'true' && hist[1].d === 'false' && hist[1].por === 'prueba', JSON.stringify(hist));
  check('3 Un usuario comercial no se borra (se desactiva)', /no se borran/.test(await falla(() => db.query(`DELETE FROM public.comercial_usuarios WHERE mm_usuario_id = $1`, [ACTORES.lautaro.mm])) || ''));
  check('3 El ID de Mood Manager de un usuario no se cambia', /no se cambia/.test(await falla(() => db.query(`UPDATE public.comercial_usuarios SET mm_usuario_id = 'U-1000000000000009' WHERE mm_usuario_id = $1`, [ACTORES.lautaro.mm])) || ''));
  check('3 Rol o marca fuera de la lista: la base lo rechaza',
    !!(await falla(() => db.query(`INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, rol, marcas, creado_por, actualizado_por) VALUES ('U-3000000000000005','X','gerente',ARRAY['im'],'p','p')`)))
    && !!(await falla(() => db.query(`INSERT INTO public.comercial_usuarios (mm_usuario_id, nombre, rol, marcas, creado_por, actualizado_por) VALUES ('U-3000000000000005','X','vendedor',ARRAY['otra'],'p','p')`))));

  // Alta y cambios desde el CRM web: solo un admin comercial (por su usuario del CRM web).
  await db.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('franco@prueba.invalid', true), ('empleado@prueba.invalid', true)`);
  const guardar = (email, rol = 'vendedor') => comoRol(db, 'authenticated', email, async () =>
    (await db.query(`SELECT public.comercial_usuario_guardar('U-3000000000000005', 'Nuevo', $1, ARRAY['im'], true) AS r`, [rol])).rows[0].r);
  check('3 Un usuario del CRM web que NO es admin comercial no puede dar de alta (NO_AUTORIZADO)', codigo(await falla(() => guardar('empleado@prueba.invalid'))) === 'NO_AUTORIZADO');
  const id = await guardar('franco@prueba.invalid');
  const por = (await db.query(`SELECT creado_por FROM public.comercial_usuarios WHERE id = $1`, [id])).rows[0].creado_por;
  check('3 Franco (admin comercial con su usuario del CRM web) da de alta y queda registrado quién', !!id && por === 'franco@prueba.invalid', por);
  await guardar('franco@prueba.invalid', 'admin');
  check('3 … y el cambio de rol deja historial', (await db.query(`SELECT count(*)::int n FROM public.comercial_usuarios_historial WHERE usuario_id = $1`, [id])).rows[0].n === 2);
  check('3 La clave pública (anon) no puede dar de alta usuarios', !!(await falla(() => comoAnon(db, () => db.query(`SELECT public.comercial_usuario_guardar('U-3000000000000006','X','admin',ARRAY['im'],true)`)))));
}

// ── 4 · El navegador y los agentes no tocan nada de esto ──────────────────────
{
  const db = await base();
  const tablas = ['comercial_usuarios', 'comercial_usuarios_historial', 'mm_conversaciones', 'mm_operaciones', 'mm_config'];
  let abiertas = [];
  for (const rol of ['anon', 'authenticated']) for (const t of tablas) {
    const e = await falla(() => comoRol(db, rol, 'franco@prueba.invalid', () => db.query(`SELECT * FROM public.${t}`)));
    if (!e) abiertas.push(`${rol}:${t}`);
  }
  check('4 Ninguna tabla nueva se lee con la clave pública ni con un usuario logueado', abiertas.length === 0, abiertas.join(','));
  const ayudantes = (await db.query(`SELECT p.oid::regprocedure::text f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                                      WHERE n.nspname='public' AND p.proname LIKE 'mm\\_\\_%'`)).rows.map((r) => r.f);
  const ejecutables = [];
  for (const f of ayudantes) for (const r of ['anon', 'authenticated', 'agentes_ro', 'agentes_revisor']) {
    if ((await db.query(`SELECT has_function_privilege($1, $2::regprocedure, 'EXECUTE') x`, [r, f])).rows[0].x) ejecutables.push(`${r}:${f}`);
  }
  check(`4 Ninguno de los ${ayudantes.length} ayudantes mm__* lo ejecuta anon, authenticated ni los agentes`, ayudantes.length >= 10 && ejecutables.length === 0, ejecutables.join(', '));
  const entrada = [];
  for (const f of ['public.mm_identidad(text, jsonb)', 'public.mm_operacion_reconciliar(text, jsonb, uuid, text)']) for (const r of ['authenticated', 'agentes_ro', 'agentes_revisor']) {
    if ((await db.query(`SELECT has_function_privilege($1, $2::regprocedure, 'EXECUTE') x`, [r, f])).rows[0].x) entrada.push(`${r}:${f}`);
  }
  check('4 Las funciones de entrada solo las ejecuta anon: ni un usuario logueado ni los agentes (control 26.9)', entrada.length === 0, entrada.join(', '));
  check('4 La generación del secreto y la depuración no las ejecuta la clave pública', !!(await falla(() => comoAnon(db, () => db.query(`SELECT public.mm_generar_secreto()`))))
    && !!(await falla(() => comoAnon(db, () => db.query(`SELECT public.mm_operaciones_depurar(90)`)))));
}

// ── 5 · Operaciones: escritura, repetición, otro pedido, reconciliación ──────────
{
  const db = await base();
  const op = uuid();
  const r1 = await escribir(db, actor('lautaro'), op, { cuerpo: { v: 'uno' } });
  check('5 Primera escritura: hace el efecto y devuelve el resultado con su operacionId', r1.status === 200 && r1.cuerpo.ok === true && r1.cuerpo.operacionId === op && await efectos(db, op) === 1, JSON.stringify(r1));
  const r2 = await escribir(db, actor('lautaro'), op, { cuerpo: { v: 'uno' } });
  check('5 Repetir EL MISMO pedido devuelve lo guardado y NO repite el efecto', JSON.stringify(r2) === JSON.stringify(r1) && await efectos(db, op) === 1, JSON.stringify(r2));
  const r3 = await escribir(db, actor('lautaro'), op, { cuerpo: { v: 'dos' } });
  check('5 Otro cuerpo con el mismo id: 409 OPERACION_CAMBIADA, sin efecto, con el operacionId', r3.status === 409 && r3.cuerpo.codigo === 'OPERACION_CAMBIADA' && r3.cuerpo.operacionId === op && await efectos(db, op) === 1);
  const r3b = await escribir(db, actor('lautaro'), op, { cuerpo: { v: 'uno' }, negocio: 'parfum' });
  check('5 Mismo cuerpo con otro negocio (o ruta): también es otro pedido → OPERACION_CAMBIADA', r3b.cuerpo.codigo === 'OPERACION_CAMBIADA' || r3b.cuerpo.codigo === 'OPERACION_AJENA', JSON.stringify(r3b));
  check('5 Reconciliar una operación hecha: hecha', (await reconciliar(db, actor('lautaro'), op)).cuerpo.estado === 'hecha');
  // El mismo id de OTRA persona es otra operación (la clave es por actor).
  const r4 = await escribir(db, actor('angel'), op, { cuerpo: { v: 'otra persona' } });
  check('5 El mismo id usado por otra persona es OTRA operación (la clave es actor + id)', r4.status === 200 && await efectos(db, op) === 2);
  check('5 … y reconciliar ese id como un tercero dice no_existe (nunca revela la de otro)', (await reconciliar(db, actor('franco'), op)).cuerpo.estado === 'no_existe');

  // Reconciliar primero: el id queda descartado; una escritura tardía no hace nada.
  const op2 = uuid();
  const c1 = await reconciliar(db, actor('lautaro'), op2);
  check('5 Reconciliar un id que nunca llegó: no_existe, con su operacionId y status 200', c1.status === 200 && c1.cuerpo.estado === 'no_existe' && c1.cuerpo.operacionId === op2, JSON.stringify(c1));
  const w = await escribir(db, actor('lautaro'), op2);
  check('5 Una escritura que llega DESPUÉS con ese id: 409 OPERACION_DESCARTADA, sin efecto', w.status === 409 && w.cuerpo.codigo === 'OPERACION_DESCARTADA' && w.cuerpo.operacionId === op2 && await efectos(db, op2) === 0);
  check('5 Reconciliar otra vez sigue diciendo no_existe', (await reconciliar(db, actor('lautaro'), op2)).cuerpo.estado === 'no_existe');

  // Un rechazo definitivo también queda guardado (no se vuelve a evaluar).
  const op3 = uuid();
  const rr = await escribir(db, actor('lautaro'), op3, { rechazar: true });
  check('5 Un rechazo definitivo devuelve 409 con su código y queda como hecha', rr.status === 409 && rr.cuerpo.codigo === 'CANJE_CAMBIADO' && (await reconciliar(db, actor('lautaro'), op3)).cuerpo.estado === 'hecha');
  check('5 Repetirlo devuelve el MISMO rechazo guardado (aunque ahora pasaría)', JSON.stringify(await escribir(db, actor('lautaro'), op3)) === JSON.stringify(rr) && await efectos(db, op3) === 0);

  // Una falla inesperada después de reclamar deshace TODO: la operación no queda hecha ni en curso.
  const op4 = uuid();
  const eR = await falla(() => escribir(db, actor('lautaro'), op4, { romper: true }));
  check('5 Una falla inesperada después de reclamar: error y NADA queda (ni efecto ni operación)', !!eR && await efectos(db, op4) === 0
    && (await db.query(`SELECT count(*)::int n FROM public.mm_operaciones WHERE operacion_id = $1`, [op4])).rows[0].n === 0);
  check('5 … así que reconciliar dice no_existe y la persona decide de nuevo con un id nuevo', (await reconciliar(db, actor('lautaro'), op4)).cuerpo.estado === 'no_existe');
  check('5 Sin id de operación: 400 SIN_OPERACION', (await escribir(db, actor('lautaro'), null)).cuerpo.codigo === 'SIN_OPERACION' && (await reconciliar(db, actor('lautaro'), null)).cuerpo.codigo === 'SIN_OPERACION');
}

// ── 6 · La clave nunca se borra; lápidas; permisos al devolver lo guardado ──────
{
  const db = await base();
  const op = uuid();
  await escribir(db, actor('lautaro'), op);
  check('6 Las operaciones no se borran (ni por error del dueño)', /no se borran/.test(await falla(() => db.query(`DELETE FROM public.mm_operaciones`)) || '')
    && /no se borran/.test(await falla(() => db.query(`TRUNCATE public.mm_operaciones`)) || ''));
  check('6 La depuración exige conservar al menos 90 días', /90/.test(await falla(() => db.query(`SELECT public.mm_operaciones_depurar(30)`)) || ''));
  check('6 Antes de 90 días no depura nada', val(await db.query(`SELECT public.mm_operaciones_depurar() AS r`)) === 0);
  await envejecer(db, op);
  const n = val(await db.query(`SELECT public.mm_operaciones_depurar() AS r`));
  const fila = (await db.query(`SELECT estado, depurada, resultado, huella FROM public.mm_operaciones WHERE operacion_id = $1`, [op])).rows[0];
  check('6 Después de 90 días depura el RESULTADO y deja la lápida (clave, estado, huella)', n === 1 && fila.depurada === true && fila.resultado === null && fila.estado === 'hecha' && !!fila.huella, JSON.stringify(fila));
  check('6 Reconciliar una lápida de algo hecho: vencida', (await reconciliar(db, actor('lautaro'), op)).cuerpo.estado === 'vencida');
  const rep = await escribir(db, actor('lautaro'), op);
  check('6 Repetir el pedido sobre una lápida: 409 OPERACION_VENCIDA con su operacionId, sin efecto', rep.status === 409 && rep.cuerpo.codigo === 'OPERACION_VENCIDA' && rep.cuerpo.operacionId === op && await efectos(db, op) === 1);
  const otro = await escribir(db, actor('lautaro'), op, { cuerpo: { v: 'otro' } });
  check('6 Otro pedido con el id de una lápida: OPERACION_CAMBIADA (nunca se vuelve a ejecutar)', otro.cuerpo.codigo === 'OPERACION_CAMBIADA' && await efectos(db, op) === 1);
  // Lápida de un rechazo: nunca dice que se hizo algo distinto de lo que se guardó.
  const opR = uuid();
  await escribir(db, actor('lautaro'), opR, { rechazar: true });
  await envejecer(db, opR); await db.query(`SELECT public.mm_operaciones_depurar()`);
  check('6 La lápida de un RECHAZO también contesta vencida / OPERACION_VENCIDA (la app muestra un aviso neutro)',
    (await reconciliar(db, actor('lautaro'), opR)).cuerpo.estado === 'vencida' && (await escribir(db, actor('lautaro'), opR)).cuerpo.codigo === 'OPERACION_VENCIDA');
  // Lápida de un descarte: sigue siendo no_existe / DESCARTADA.
  const opD = uuid();
  await reconciliar(db, actor('lautaro'), opD);
  await envejecer(db, opD); await db.query(`SELECT public.mm_operaciones_depurar()`);
  check('6 Un descarte viejo sigue diciendo no_existe y una escritura tardía OPERACION_DESCARTADA',
    (await reconciliar(db, actor('lautaro'), opD)).cuerpo.estado === 'no_existe' && (await escribir(db, actor('lautaro'), opD)).cuerpo.codigo === 'OPERACION_DESCARTADA' && await efectos(db, opD) === 0);

  // Permisos vigentes al devolver un resultado guardado o una lápida (§7.3).
  const opM = uuid(), opL = uuid();
  await escribir(db, actor('lautaro'), opM);
  await escribir(db, actor('lautaro'), opL);
  await envejecer(db, opL); await db.query(`SELECT public.mm_operaciones_depurar()`);
  await db.query(`UPDATE public.comercial_usuarios SET marcas = ARRAY['parfum'], actualizado_por = 'prueba' WHERE mm_usuario_id = $1`, [ACTORES.lautaro.mm]);
  const rm = await escribir(db, actor('lautaro'), opM), cm = await reconciliar(db, actor('lautaro'), opM), cp = await reconciliar(db, actor('lautaro'), opM, SECRETO_MM, 'parfum');
  check('6 Revocada la marca: repetir NO devuelve el resultado guardado (404 OPERACION_AJENA); reconciliar desde la marca revocada: MARCA_INCORRECTA; desde la otra: OPERACION_AJENA',
    rm.status === 404 && rm.cuerpo.codigo === 'OPERACION_AJENA' && !('efecto' in rm.cuerpo) && cm.status === 403 && cm.cuerpo.codigo === 'MARCA_INCORRECTA'
    && cp.status === 404 && cp.cuerpo.codigo === 'OPERACION_AJENA' && !('estado' in cp.cuerpo), JSON.stringify([rm, cm, cp]));
  check('6 … tampoco sobre una lápida (revocar la marca después de depurar)', (await reconciliar(db, actor('lautaro'), opL, SECRETO_MM, 'parfum')).cuerpo.codigo === 'OPERACION_AJENA'
    && (await escribir(db, actor('lautaro'), opL)).cuerpo.codigo === 'OPERACION_AJENA');
  // Un admin que resolvió algo y después pasa a vendedor: ya no ve ese resultado.
  const opA = uuid();
  await escribir(db, actor('franco'), opA, { tipo: 'autorizacion_resolver' });
  await db.query(`UPDATE public.comercial_usuarios SET rol = 'vendedor', actualizado_por = 'prueba' WHERE mm_usuario_id = $1`, [ACTORES.franco.mm]);
  check('6 Un admin que pasó a vendedor no recibe el resultado guardado de una resolución (rol vigente)', (await escribir(db, actor('franco'), opA, { tipo: 'autorizacion_resolver' })).cuerpo.codigo === 'OPERACION_AJENA'
    && (await reconciliar(db, actor('franco'), opA)).cuerpo.codigo === 'OPERACION_AJENA');
  // Bloque C: una operación NUEVA de un tipo que el rol no puede hacer se rechaza antes de registrarse (403, sin fila).
  const opV = uuid();
  const rv = await escribir(db, actor('lautaro'), opV, { tipo: 'autorizacion_resolver' });
  check('6 Un vendedor que intenta una resolución NUEVA: 403 NO_AUTORIZADO y no queda registrada', rv.status === 403 && rv.cuerpo.codigo === 'NO_AUTORIZADO'
    && (await db.query(`SELECT count(*)::int n FROM public.mm_operaciones WHERE operacion_id = $1`, [opV])).rows[0].n === 0, JSON.stringify(rv));
  // Un usuario desactivado no reconcilia nada.
  await db.query(`UPDATE public.comercial_usuarios SET activo = false, actualizado_por = 'prueba' WHERE mm_usuario_id = $1`, [ACTORES.angel.mm]);
  check('6 Un usuario desactivado no puede reconciliar ni repetir (NO_AUTORIZADO antes de mirar la operación)', codigo(await falla(() => reconciliar(db, actor('angel'), uuid()))) === 'NO_AUTORIZADO');
}

// ── 6b · Reconciliación dentro de la marca declarada (revisión de Codex, ronda 16) ──
{
  const db = await base();
  const filas = async (op) => (await db.query(`SELECT count(*)::int n FROM public.mm_operaciones WHERE operacion_id = $1`, [op])).rows[0].n;
  const op = uuid();
  await escribir(db, actor('angel'), op);                         // Angel tiene las dos marcas; la operación es de iPhone Mood
  const desdeParfum = await reconciliar(db, actor('angel'), op, SECRETO_MM, 'parfum');
  check('6b Una operación de iPhone Mood consultada desde iM Parfum (actor con las dos marcas): 404 OPERACION_AJENA, sin estado',
    desdeParfum.status === 404 && desdeParfum.cuerpo.codigo === 'OPERACION_AJENA' && !('estado' in desdeParfum.cuerpo), JSON.stringify(desdeParfum));
  check('6b … y desde iPhone Mood: hecha', (await reconciliar(db, actor('angel'), op)).cuerpo.estado === 'hecha');
  const nueva = uuid();
  const sinMarca = await reconciliar(db, actor('lautaro'), nueva, SECRETO_MM, 'parfum');
  check('6b Un id nuevo en una marca que el actor NO tiene: 403 MARCA_INCORRECTA y NO se registra ningún descarte', sinMarca.status === 403 && sinMarca.cuerpo.codigo === 'MARCA_INCORRECTA' && await filas(nueva) === 0);
  const raro = await reconciliar(db, actor('lautaro'), uuid(), SECRETO_MM, 'otra');
  check('6b Un negocio que no existe: 400 DATOS_INVALIDOS', raro.status === 400 && raro.cuerpo.codigo === 'DATOS_INVALIDOS');
  const opD = uuid();
  await reconciliar(db, actor('angel'), opD, SECRETO_MM, 'parfum');
  const d = (await db.query(`SELECT estado, marca FROM public.mm_operaciones WHERE operacion_id = $1`, [opD])).rows[0];
  check('6b El descarte queda con su marca, y consultarlo desde la otra marca no dice nada', d.estado === 'descartada' && d.marca === 'parfum'
    && (await reconciliar(db, actor('angel'), opD)).cuerpo.codigo === 'OPERACION_AJENA');
  const opX = uuid();
  await reconciliar(db, actor('angel'), opX);                    // descartada en iPhone Mood
  const tardiaOtra = await escribir(db, actor('angel'), opX, { negocio: 'parfum' });
  check('6b Una escritura tardía desde OTRA marca sobre un id descartado: OPERACION_AJENA (no revela que fue descartado)', tardiaOtra.status === 404 && tardiaOtra.cuerpo.codigo === 'OPERACION_AJENA', JSON.stringify(tardiaOtra));
  check('6b La función vieja (sin marca) ya no existe', (await db.query(`SELECT to_regprocedure('public.mm_operacion_reconciliar(text, jsonb, uuid)') AS f`)).rows[0].f === null);
}

// ── 6c · Vínculo con el CRM web por el id de la cuenta, y rotación del secreto (ronda 16) ──
{
  const db = await base();
  const guardar = (email, sub, mm = 'U-3000000000000005', vincular = null) => comoRol(db, 'authenticated', email, async () =>
    (await db.query(`SELECT public.comercial_usuario_guardar($1, 'Nuevo', 'vendedor', ARRAY['im'], true, $2) AS r`, [mm, vincular])).rows[0].r, sub);
  await db.query(`INSERT INTO public.usuarios_autorizados (email, activo) VALUES ('franco@prueba.invalid', true), ('empleado@prueba.invalid', true) ON CONFLICT DO NOTHING`);
  check('6c Franco (admin, su cuenta) da de alta', typeof (await guardar('franco@prueba.invalid')) !== 'undefined');
  const reemplazada = await falla(() => guardar('franco@prueba.invalid', '00000000-0000-4000-8000-000000000099'));
  check('6c Una cuenta REEMPLAZADA con el mismo correo (otro id) no hereda el permiso: NO_AUTORIZADO', codigo(reemplazada) === 'NO_AUTORIZADO', reemplazada);
  check('6c Sin id de cuenta en el JWT: NO_AUTORIZADO', codigo(await falla(() => guardar('franco@prueba.invalid', null))) === 'NO_AUTORIZADO');
  const vinc = await guardar('franco@prueba.invalid', undefined, 'U-3000000000000006', 'Empleado@Prueba.invalid');
  const fila = (await db.query(`SELECT auth_user_id, auth_email FROM public.comercial_usuarios WHERE id = $1`, [vinc])).rows[0];
  check('6c Vincular una cuenta del CRM web guarda su id (y el correo solo para mostrar)', fila.auth_user_id === subDe('empleado@prueba.invalid') && fila.auth_email === 'empleado@prueba.invalid', JSON.stringify(fila));
  await db.query(`INSERT INTO auth.users (id, email) VALUES ('00000000-0000-4000-8000-0000000000aa', 'EMPLEADO@prueba.invalid')`);
  check('6c Un correo que corresponde a DOS cuentas (distinta mayúscula): CUENTA_WEB_AMBIGUA, sin vincular ninguna', codigo(await falla(() => guardar('franco@prueba.invalid', undefined, 'U-3000000000000008', 'empleado@prueba.invalid'))) === 'CUENTA_WEB_AMBIGUA');
  check('6c Vincular un correo que no tiene cuenta: CUENTA_WEB_INEXISTENTE', codigo(await falla(() => guardar('franco@prueba.invalid', undefined, 'U-3000000000000007', 'nadie@prueba.invalid'))) === 'CUENTA_WEB_INEXISTENTE');
  // Rotación: terminar con la vigente ausente la crea; sin rotación en curso, frena.
  await db.query(`DELETE FROM public.mm_config WHERE clave = 'rpc_secret_sha256'`);
  const s2 = (await db.query(`SELECT public.mm_generar_secreto(true) AS s`)).rows[0].s;
  await db.query(`SELECT public.mm_rotacion_terminar()`);
  const cfg = (await db.query(`SELECT clave, valor FROM public.mm_config ORDER BY clave`)).rows;
  check('6c Terminar una rotación sin secreto vigente lo crea con el siguiente (no queda la base sin secreto)', cfg.length === 1 && cfg[0].clave === 'rpc_secret_sha256' && cfg[0].valor === hashMm(s2), JSON.stringify(cfg));
  await db.query(`UPDATE public.usuarios_autorizados SET activo = false WHERE email = 'franco@prueba.invalid'`);
  check('6c Dado de baja en el CRM web (usuarios_autorizados), el admin comercial ya no administra: NO_AUTORIZADO', codigo(await falla(() => guardar('franco@prueba.invalid'))) === 'NO_AUTORIZADO');
  check('6c Terminar sin rotación en curso: frena', /rotación/.test(await falla(() => db.query(`SELECT public.mm_rotacion_terminar()`)) || ''));
}

// ── 7 · Conversaciones atadas a una marca ─────────────────────────────────────
{
  const db = await base();
  const ref = 'c1_' + 'a'.repeat(64);
  const conv = (r, canal, marca) => db.query(`SELECT public.mm__conversacion($1,$2,$3) AS r`, [r, canal, marca]).then(val);
  check('7 La primera vez, la conversación queda atada a su marca', await conv(ref, 'whatsapp', 'im') === null);
  check('7 La misma referencia con otra marca: MARCA_INCORRECTA', await conv(ref, 'whatsapp', 'parfum') === 'MARCA_INCORRECTA');
  check('7 La misma referencia por otro canal: DATOS_INVALIDOS', await conv(ref, 'instagram', 'im') === 'DATOS_INVALIDOS');
  check('7 Una referencia que no tiene el formato opaco (por ejemplo un teléfono): DATOS_INVALIDOS', await conv('5493415550000', 'whatsapp', 'im') === 'DATOS_INVALIDOS');
}

console.log(`\n${ok} pasan, ${fail} fallan de ${ok + fail}`);
process.exit(fail ? 1 : 0);

// Script 40 (db/pendientes/venta_pagos_colegio.sql): columnas del cobro vía Colegio de Ingenieros, contra Postgres real (pglite).
//   cd tests/sql && node venta_pagos_colegio.sql.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SQL = fs.readFileSync(path.join(AQUI, '../../db/pendientes/venta_pagos_colegio.sql'), 'utf8');
const COPIA = fs.readFileSync(path.join(AQUI, '../../db/para-correr/40_venta_pagos_colegio.sql'), 'utf8');
let ok = 0, fail = 0;
const check = (n, c, d = '') => { c ? ok++ : fail++; console.log(`${c ? '  ok  ' : ' FALLA'} │ ${n}${c ? '' : '  → ' + d}`); };
const falla = async (fn) => { try { await fn(); return null; } catch (e) { return String(e.message || e).slice(0, 200); } };

const db = new PGlite();
await db.exec(`
  CREATE TABLE public.ventas (id BIGSERIAL PRIMARY KEY);
  CREATE TABLE public.venta_pagos (id BIGSERIAL PRIMARY KEY, venta_id BIGINT REFERENCES public.ventas(id) ON DELETE CASCADE,
    persona_id UUID, bolsillo TEXT, monto NUMERIC, es_tarjeta BOOLEAN DEFAULT false, diferencial_ars NUMERIC DEFAULT 0, cotizacion_diferencial NUMERIC);
  CREATE TABLE public.configuracion (clave TEXT PRIMARY KEY, valor TEXT);
  INSERT INTO public.ventas DEFAULT VALUES;
  INSERT INTO public.venta_pagos (venta_id, bolsillo, monto) VALUES (1, 'USD cash', 100), (1, 'ARS transferencia', 50);
`);
check('El archivo de pendientes y la copia de para-correr son idénticos', SQL === COPIA);
check('Corre limpio', (await falla(() => db.exec(SQL))) === null);
check('Corre de nuevo sin romper (idempotente)', (await falla(() => db.exec(SQL))) === null);
const { rows: viejos } = await db.query(`SELECT es_colegio, comision_pct, comision_usd, neto_caja FROM public.venta_pagos ORDER BY id`);
check('Los pagos que ya existían quedan como estaban: no son Colegio y sin comisión', viejos.length === 2 && viejos.every(r => r.es_colegio === false && r.comision_pct === null && r.comision_usd === null && r.neto_caja === null), JSON.stringify(viejos));
const { rows: cfg } = await db.query(`SELECT valor FROM public.configuracion WHERE clave = 'colegio_comision'`);
check('Guarda 3,5 % en pesos y 4 % en dólares', cfg.length === 1 && JSON.parse(cfg[0].valor).ars === 3.5 && JSON.parse(cfg[0].valor).usd === 4, JSON.stringify(cfg));
await db.query(`UPDATE public.configuracion SET valor = '{"ars":5,"usd":6}' WHERE clave = 'colegio_comision'`);
await db.exec(SQL);
const { rows: cfg2 } = await db.query(`SELECT valor FROM public.configuracion WHERE clave = 'colegio_comision'`);
check('Si Franco ya cambió los porcentajes, volver a correr el script NO los pisa', JSON.parse(cfg2[0].valor).ars === 5, JSON.stringify(cfg2));

const ins = (cols, vals) => db.query(`INSERT INTO public.venta_pagos (venta_id, bolsillo, monto, ${cols}) VALUES (1, 'ARS transferencia', 350, ${vals})`);
check('Un pago del Colegio completo (3,5 %, comisión 12,25, neto 337,75) entra', (await falla(() => ins('es_colegio, comision_pct, comision_usd, neto_caja', `true, 3.5, 12.25, 337.75`))) === null);
check('Un pago del Colegio sin neto se rechaza', (await falla(() => ins('es_colegio, comision_pct, comision_usd', `true, 3.5, 12.25`))) !== null);
check('Un pago del Colegio sin comisión se rechaza', (await falla(() => ins('es_colegio, comision_pct, neto_caja', `true, 3.5, 337.75`))) !== null);
check('Un porcentaje de 100 o más se rechaza', (await falla(() => ins('es_colegio, comision_pct, comision_usd, neto_caja', `true, 100, 12, 300`))) !== null);
check('Un neto o una comisión negativos se rechazan', (await falla(() => ins('es_colegio, comision_pct, comision_usd, neto_caja', `true, 3.5, -1, 300`))) !== null
  && (await falla(() => ins('es_colegio, comision_pct, comision_usd, neto_caja', `true, 3.5, 12, -300`))) !== null);
check('Un pago común no puede traer datos del Colegio', (await falla(() => ins('comision_usd', `12`))) !== null);
check('Un pago común sin nada de Colegio entra como siempre', (await falla(() => ins('es_tarjeta', 'false'))) === null);

console.log(`\n${ok} pasan, ${fail} fallan`);
process.exit(fail ? 1 : 0);

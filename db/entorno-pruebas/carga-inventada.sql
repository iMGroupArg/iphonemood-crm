-- Carga INVENTADA para la base de PRUEBAS de Mood Manager 0.3.0 (la corre armar.mjs, paso "scripts", una sola vez).
-- Nada de esto es real: equipos, IMEI (empiezan con 00000), precios y dólar son de mentira. Nunca correr en la base real
-- (armar.mjs lo impide: exige la marca public.entorno_pruebas).
-- Todo o nada: si una fila no entra (por una columna obligatoria de la base real que acá no se completa), no entra ninguna y
-- el stock se carga a mano desde el CRM web de pruebas.

INSERT INTO public.configuracion (clave, valor) VALUES
  ('ref_blue', '1200'),
  ('pagos_config', '{"contado_factor":1,"lista_factor":1.45,"otros":{"cuotas":[{"n":3,"coef":0.9,"mostrar":true},{"n":6,"coef":0.82,"mostrar":true}]},"promo":{"cuotas":[]}}')
ON CONFLICT (clave) DO NOTHING;

INSERT INTO public.stock (nombre, categoria, modelo, storage, color, estado_producto, estado_funcional, bateria_pct,
                          precio_ars, cotizacion, costo_usd, cantidad, imeis, estado_inventario, a_pedido) VALUES
  -- Nuevo con 2 unidades.
  ('iPhone 15 128GB (PRUEBA)', 'iphone', 'iPhone 15', '128GB', 'Negro', 'Nuevo / Sellado', NULL, NULL,
   1440000, 1200, 800, 2, ARRAY['000000000000101', '000000000000102'], 'disponible', false),
  -- Usado con su estado completo.
  ('iPhone 13 128GB (PRUEBA)', 'iphone', 'iPhone 13', '128GB', 'Azul', 'Excelente', 'Funciona todo', 88,
   720000, 1200, 380, 1, ARRAY['000000000000201'], 'disponible', false),
  -- A pedido (opción A): sin IMEI, 0 unidades, nuevo/sellado.
  ('iPhone 16 Pro 256GB (PRUEBA, a pedido)', 'iphone', 'iPhone 16 Pro', '256GB', 'Titanio negro', 'Nuevo / Sellado', NULL, NULL,
   2400000, 1200, 1500, 0, ARRAY[]::text[], 'disponible', true),
  -- Agotado: no tiene que aparecer en el catálogo de la app.
  ('iPhone 14 128GB (PRUEBA, agotado)', 'iphone', 'iPhone 14', '128GB', 'Blanco', 'Nuevo / Sellado', NULL, NULL,
   1080000, 1200, 600, 0, ARRAY[]::text[], 'disponible', false);

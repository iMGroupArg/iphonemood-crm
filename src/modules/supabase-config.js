// ============================================================
// CONEXIÓN A SUPABASE — acá vive la base de datos real
// Las credenciales vienen de config.js (ignorado por git).
// ============================================================

const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.__APP_CONFIG__;

const supa = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ============================================================
// CARGA INICIAL — trae todos los datos reales de Supabase
// y los acomoda en el formato que ya usa el resto de la app (State)
// ============================================================
const DB = {
  personasMap: {}, // nombre -> id  (para traducir entre lo que ve el usuario y lo que guarda la base)
  personasIdToNombre: {}, // id -> nombre

  async cargarTodo() {
    const [personasRes, cajasRes, stockRes, garantiasRes, ventasRes, ventaItemsRes, ventaPagosRes,
           reparacionesRes, repRepuestosRes, repPagosRes, catGastoRes, gastosRes, cambiosRes,
           gastosFijosRes, cierresRes, inversoresRes, inversorPagosRes, activosFijosRes,
           proveedoresRes, lotesRes, loteItemsRes, lotePagosRes, proveedorCreditosRes,
           turnosSlotsRes, turnosReservasRes,
           deudasRes, deudaPagosRes, configRes, adelantosRes] = await Promise.all([
      supa.from('personas').select('*'),
      supa.from('cajas').select('*'),
      supa.from('stock').select('*'),
      supa.from('garantias').select('*'),
      supa.from('ventas').select('*').order('id', { ascending: false }),
      supa.from('venta_items').select('*'),
      supa.from('venta_pagos').select('*'),
      supa.from('reparaciones').select('*'),
      supa.from('reparacion_repuestos').select('*'),
      supa.from('reparacion_pagos').select('*'),
      supa.from('categorias_gasto').select('*'),
      supa.from('gastos').select('*').order('creado_en', { ascending: false }),
      supa.from('cambios').select('*').order('creado_en', { ascending: false }),
      supa.from('gastos_fijos_plantilla').select('*').order('orden', { ascending: true }),
      supa.from('cierres_mensuales').select('*').order('mes', { ascending: false }),
      supa.from('inversores').select('*').order('creado_en', { ascending: false }),
      supa.from('inversor_pagos').select('*').order('fecha', { ascending: false }),
      supa.from('activos_fijos').select('*').order('categoria', { ascending: true }),
      supa.from('proveedores').select('*').order('creado_en', { ascending: false }),
      supa.from('lotes_compra').select('*').order('id', { ascending: false }),
      supa.from('lote_items').select('*'),
      supa.from('lote_pagos').select('*').order('id', { ascending: true }),
      supa.from('proveedor_creditos').select('*').order('id', { ascending: true }),
      supa.from('turnos_slots').select('*').order('fecha').order('hora_inicio'),
      supa.from('turnos_reservas').select('*').order('creado_en', { ascending: false }),
      supa.from('deudas_manuales').select('*').order('creado_en', { ascending: false }),
      supa.from('deuda_pagos').select('*').order('creado_en', { ascending: false }),
      supa.from('configuracion').select('*'),
      supa.from('adelantos_socios').select('*').order('creado_en', { ascending: false }),
    ]);

    // mapa de personas (id <-> nombre), lo usamos todo el tiempo para traducir
    (personasRes.data || []).forEach(p => {
      this.personasMap[p.nombre] = p.id;
      this.personasIdToNombre[p.id] = p.nombre;
    });
    State.personas = (personasRes.data || []).map(p => p.nombre);

    // cajas: armamos State.cajas[persona][bolsillo] = saldo
    State.cajas = {};
    State.personas.forEach(p => State.cajas[p] = {});
    (cajasRes.data || []).forEach(c => {
      const nombre = this.personasIdToNombre[c.persona_id];
      if (nombre) State.cajas[nombre][c.bolsillo] = Number(c.saldo);
    });

    // stock
    const CATS_IMEI = ['iphone', 'android', 'mac', 'ipad'];
    State.stock = (stockRes.data || []).map(s => {
      const esIMEI = CATS_IMEI.includes(s.categoria);
      return {
        id: s.id, cat: s.categoria, nombre: s.nombre,
        imeis: esIMEI ? [...(s.imeis || [])] : undefined,
        cantidad: Number(s.cantidad) || 0,
        cantidadDeclarada: Number(s.cantidad) || 0,
        costoUSD: Number(s.costo_usd), cotiz: Number(s.cotizacion), precioARS: Number(s.precio_ars),
        proveedor: s.proveedor, custodio: this.personasIdToNombre[s.custodio_id] || '', notas: s.notas || '',
        precioReventa: s.precio_reventa ? Number(s.precio_reventa) : null,
        precioMayorista: s.precio_mayorista ? Number(s.precio_mayorista) : null,
        costoReparacion: Number(s.costo_reparacion) || 0,
        modelo: s.modelo || '', storage: s.storage || '', color: s.color || '',
        bateriaPct: s.bateria_pct ?? null, ciclosBateria: s.ciclos_bateria ?? null, ram: s.ram || '',
        estadoProducto: s.estado_producto || '', estadoFuncional: s.estado_funcional || null, grado: s.grado || 'Sin grado',
        esim: !!s.esim, tieneCaja: !!s.tiene_caja, numeroSerie: s.numero_serie || '',
        destacado: !!s.destacado, estadoInventario: s.estado_inventario || 'disponible',
        imagenUrl: s.imagen_url || '', comboItems: s.combo_items || '', aPedido: s.a_pedido === true
      };
    });

    // garantías — tipo ('nuevo'|'usado'|null) es lo que conecta una categoría
    // del catálogo con la condición del producto vendido, para asignarla sola.
    State.garantias = (garantiasRes.data || []).map(g => ({ id: g.id, nombre: g.nombre, dias: g.dias, color: g.color, tipo: g.tipo || null }));

    // categorías de gasto
    State.categoriasGasto = (catGastoRes.data || []).map(c => ({ id: c.id, nombre: c.nombre, color: c.color }));

    // gastos
    State.gastos = (gastosRes.data || []).map(g => ({
      id: g.id, fecha: this.fmtFecha(this._utc(g.creado_en)), fechaISO: this._utc(g.creado_en), motivo: g.motivo, cat: g.categoria_id,
      responsable: this.personasIdToNombre[g.responsable_id] || '',
      caja: `${this.personasIdToNombre[g.persona_caja_id] || ''}-${g.bolsillo}`,
      moneda: g.moneda, monto: Number(g.monto), estado: g.estado,
      _personaCajaId: g.persona_caja_id, _bolsillo: g.bolsillo,
      esFijo: !!g.es_fijo, mesCierre: g.mes_cierre || null,
      esSueldoSocio: !!g.es_sueldo_socio, socioNombre: g.socio_nombre || null,
      cotizacionUsada: g.cotizacion_usada ? Number(g.cotizacion_usada) : null,
      comprobanteUrl: g.comprobante_url || null
    }));

    State.gastosFijosPlantilla = (gastosFijosRes.data || []).map(g => ({
      id: g.id, motivo: g.motivo, cat: g.categoria_id, montoSugerido: Number(g.monto_sugerido) || 0,
      moneda: g.moneda || 'ARS', orden: g.orden || 0, activo: g.activo !== false
    }));

    // inversores
    State.inversores = (inversoresRes.data || []).map(i => ({
      id: i.id, nombre: i.nombre, contacto: i.contacto || '', tipo: i.tipo,
      capitalInicialUSD: Number(i.capital_inicial_usd) || 0,
      porcentaje: Number(i.porcentaje) || 0,
      cuotaMensualUSD: Number(i.cuota_mensual_usd) || 0,
      activo: i.activo !== false, notas: i.notas || '',
    }));
    State.inversorPagos = (inversorPagosRes.data || []).map(p => ({
      id: p.id, inversorId: p.inversor_id, montoUSD: Number(p.monto_usd),
      fecha: p.fecha, concepto: p.concepto || '', mesReferencia: p.mes_referencia || '',
    }));
    State.activosFijos = (activosFijosRes.data || []).map(a => ({
      id: a.id, nombre: a.nombre, valorUSD: Number(a.valor_usd), categoria: a.categoria || 'mobiliario',
      fechaCompra: a.fecha_compra || '', notas: a.notas || '',
    }));

    State.cierresMensuales = (cierresRes.data || []).map(c => ({
      id: c.id, mes: c.mes, totalIngresos: Number(c.total_ingresos), totalGastos: Number(c.total_gastos),
      balance: Number(c.balance), reparto: c.reparto || {}, cerradoEn: c.cerrado_en, cerradoPor: c.cerrado_por
    }));

    // cambios (cueva)
    State.cambios = (cambiosRes.data || []).map(c => ({
      id: c.id, fecha: this.fmtFecha(c.creado_en), fechaISO: c.creado_en, tipo: c.tipo,
      entrega: Number(c.entrega), recibe: Number(c.recibe), cotiz: Number(c.cotizacion),
      cotizRef: c.cotiz_ref ? Number(c.cotiz_ref) : null,
      vieneDeVenta: !!c.viene_de_venta,
      origenP: this.personasIdToNombre[c.origen_persona_id] || '', origenB: c.origen_bolsillo,
      destinoP: this.personasIdToNombre[c.destino_persona_id] || '', destinoB: c.destino_bolsillo
    }));

    // ventas con sus items y pagos anidados
    const itemsPorVenta = {}, pagosPorVenta = {};
    (ventaItemsRes.data || []).forEach(i => {
      if (!itemsPorVenta[i.venta_id]) itemsPorVenta[i.venta_id] = [];
      itemsPorVenta[i.venta_id].push({
        // El id del renglón se necesita para poder vincularlo despues a una
        // fila de stock real (ver Ventas.asignarStockReal).
        id: i.id,
        nombre: i.nombre, precio: Number(i.precio_usd), costo: Number(i.costo_usd), stockId: i.stock_id, imei: i.imei, regalo: i.es_regalo || false,
        garantiaId: i.garantia_id ?? null, garantiaDias: i.garantia_dias ?? null,
        garantiaInicio: i.garantia_inicio || null, garantiaFin: i.garantia_fin || null,
      });
    });
    (ventaPagosRes.data || []).forEach(p => {
      if (!pagosPorVenta[p.venta_id]) pagosPorVenta[p.venta_id] = [];
      const persona = this.personasIdToNombre[p.persona_id] || '';
      pagosPorVenta[p.venta_id].push({
        id: p.id, caja: `${persona}-${p.bolsillo}`, monto: Number(p.monto), persona, bolsillo: p.bolsillo,
        esTarjeta: !!p.es_tarjeta, diferencialArs: Number(p.diferencial_ars) || 0,
        cotizacionDiferencial: p.cotizacion_diferencial ? Number(p.cotizacion_diferencial) : null,
        // Cobro vía Colegio de Ingenieros (script 40): `monto` es el BRUTO que pagó el cliente; a la caja entró `netoCaja`.
        esColegio: !!p.es_colegio, comisionPct: p.comision_pct != null ? Number(p.comision_pct) : null,
        comisionUsd: p.comision_usd != null ? Number(p.comision_usd) : 0, netoCaja: p.neto_caja != null ? Number(p.neto_caja) : null
      });
    });
    // Las ventas ANULADAS (hoy solo las de Mercado Libre revertidas: esas no se borran,
    // para no perder el rastro de la plata) no se cargan: no cuentan en nada.
    State.ventas = (ventasRes.data || []).filter(v => v.estado !== 'anulada').map(v => ({
      id: v.id, fecha: this.fmtFecha(v.fecha_venta || v.creado_en), fechaISO: v.fecha_venta || v.creado_en, cliente: v.cliente,
      clienteDni: v.cliente_dni || '', clienteTel: v.cliente_tel || '', clienteEmail: v.cliente_email || '',
      tipoVenta: v.tipo_venta || 'minorista',
      // Mercado Libre: la orden de origen, la cotización congelada al procesar y el costo
      // del canal (comisión + envío) EXPLÍCITO en dólares. null = venta normal.
      meliOrdenId: v.meli_orden_id ?? null,
      meliCotizacion: v.meli_cotizacion ? Number(v.meli_cotizacion) : null,
      costoCanal: v.costo_canal_usd != null ? Number(v.costo_canal_usd) : 0,
      comisionVendedor: Number(v.comision_vendedor) || 0,
      vendedor: this.personasIdToNombre[v.vendedor_id] || '',
      items: itemsPorVenta[v.id] || [], pagos: pagosPorVenta[v.id] || [],
      estado: v.estado, tradeIn: v.trade_in_data ? { ...v.trade_in_data, valor: Number(v.trade_in_valor), modelo: v.trade_in_modelo } : (v.trade_in_modelo ? { modelo: v.trade_in_modelo, valor: Number(v.trade_in_valor) } : null),
      notas: []
    }));
    State.nextVentaId = State.ventas.length ? Math.max(...State.ventas.map(v => v.id)) + 1 : 1;

    // reparaciones con sus repuestos y pagos anidados
    const repuestosPorRep = {}, pagosPorRep = {};
    (repRepuestosRes.data || []).forEach(r => {
      if (!repuestosPorRep[r.reparacion_id]) repuestosPorRep[r.reparacion_id] = [];
      repuestosPorRep[r.reparacion_id].push({ id: r.id, nombre: r.nombre, costo: Number(r.costo_usd), fromStock: r.de_stock, stockId: r.stock_id, devolucionEstado: r.devolucion_estado || null });
    });
    (repPagosRes.data || []).forEach(p => {
      if (!pagosPorRep[p.reparacion_id]) pagosPorRep[p.reparacion_id] = [];
      const persona = this.personasIdToNombre[p.persona_id] || '';
      pagosPorRep[p.reparacion_id].push({ id: p.id, caja: `${persona}-${p.bolsillo}`, monto: Number(p.monto), persona, bolsillo: p.bolsillo });
    });
    State.reparaciones = (reparacionesRes.data || []).map(r => ({
      id: r.id, cliente: r.cliente, tel: r.telefono || '', equipo: r.equipo, falla: r.falla || '',
      clave: r.clave_desbloqueo || '', estado: r.estado, fechaIngreso: this.fmtFecha(r.creado_en),
      diagnostico: r.diagnostico || '', presupuestoAprobado: r.presupuesto_aprobado,
      repuestos: repuestosPorRep[r.id] || [], pagos: pagosPorRep[r.id] || [],
      costoMO: Number(r.costo_mano_obra), precioFinal: Number(r.precio_final),
      tecnico: r.tecnico || '', custodio: this.personasIdToNombre[r.custodio_id] || '',
      notas: r.notas || '', equipoDevuelto: r.equipo_devuelto,
      tokenSeguimiento: r.token_seguimiento || null,
      condicionIngreso: r.condicion_ingreso || {},
    }));

    // proveedores
    State.proveedores = (proveedoresRes.data || []).map(p => ({
      id: p.id, nombre: p.nombre, contacto: p.contacto || '', telefono: p.telefono || '',
      email: p.email || '', notas: p.notas || '', activo: p.activo !== false,
    }));
    State.lotesCompra = (lotesRes.data || []).map(l => ({
      id: l.id, proveedorId: l.proveedor_id, nombre: l.nombre || '',
      fechaOrden: l.fecha_orden, fechaLlegadaEsperada: l.fecha_llegada_esperada || '',
      fechaRecepcion: l.fecha_recepcion || '', estado: l.estado || 'programado', notas: l.notas || '',
    }));
    State.loteItems = (loteItemsRes.data || []).map(i => ({ logisticaManual: i.logistica_manual != null ? Number(i.logistica_manual) : null,
      id: i.id, loteId: i.lote_id, nombre: i.nombre, cat: i.cat || 'iphone',
      modelo: i.modelo || '', storage: i.storage || '', color: i.color || '',
      cantidad: Number(i.cantidad), precioUsd: Number(i.precio_usd), grado: i.grado || '', notas: i.notas || '',
      estadoProducto: i.estado_producto || 'Nuevo / Sellado',
      unidades: Array.isArray(i.unidades) ? i.unidades : [],
    }));
    State.lotePagos = (lotePagosRes.data || []).map(p => ({
      id: p.id, loteId: p.lote_id, tipo: p.tipo,
      montoUsd: Number(p.monto_usd), montoUsdt: Number(p.monto_usdt),
      comisionPct: Number(p.comision_pct), comisionUsd: Number(p.comision_usd),
      // Conversión con sobrante (script 14): NULL = fila vieja, se lee como siempre. Un 0 es un valor.
      usdtLote: p.usdt_lote == null ? null : Number(p.usdt_lote), comisionLoteUsd: p.comision_lote_usd == null ? null : Number(p.comision_lote_usd),
      moneda: p.moneda || 'USD', persona: p.persona || '', bolsillo: p.bolsillo || '',
      personaDest: p.persona_dest || '', bolsilloDestino: p.bolsillo_dest || '',
      fecha: p.fecha || '', notas: p.notas || '',
    }));

    // proveedor_creditos — cuenta corriente CON el proveedor (plata que nos
    // debe, no que le debemos). Ver comentario en la migración SQL.
    State.proveedorCreditos = (proveedorCreditosRes.data || []).map(c => ({
      id: c.id, proveedorId: c.proveedor_id, tipo: c.tipo, montoUsd: Number(c.monto_usd),
      loteId: c.lote_id, fecha: c.fecha || '', notas: c.notas || '',
    }));

    State.turnosSlots = (turnosSlotsRes.data || []).map(s => ({
      id: s.id, fecha: s.fecha, horaInicio: s.hora_inicio, horaFin: s.hora_fin,
      encargado: s.encargado || '', disponible: s.disponible,
    }));
    State.turnosReservas = (turnosReservasRes.data || []).map(r => ({
      id: r.id, slotId: r.slot_id, nombre: r.nombre, telefono: r.telefono,
      email: r.email || '', equipo: r.equipo || '', comentarios: r.comentarios || '',
      estado: r.estado, encargado: r.encargado || '', token: r.token,
    }));

    // cuenta corriente
    State.deudas = (deudasRes.data || []).map(d => ({
      id: d.id, cliente: d.cliente, clienteTel: d.cliente_tel || '',
      descripcion: d.descripcion, concepto: d.concepto || null,
      moneda: d.moneda, monto: Number(d.monto), montoPagado: Number(d.monto_pagado) || 0,
      estado: d.estado, notas: d.notas || '', creadoEn: d.creado_en,
    }));
    State.deudaPagos = (deudaPagosRes.data || []).map(p => ({
      id: p.id, deudaId: p.deuda_id, monto: Number(p.monto), moneda: p.moneda,
      persona: p.persona || '', bolsillo: p.bolsillo || '', notas: p.notas || '',
      fecha: p.fecha || '',
    }));

    State.adelantos = (adelantosRes.data || []).map(a => ({
      id: a.id, socio: a.socio, motivo: a.motivo, monto: Number(a.monto),
      moneda: a.moneda, fecha: a.fecha, estado: a.estado,
      fechaCobro: a.fecha_cobro || null, cajaDebito: a.caja_debito || null,
      notas: a.notas || '',
    }));

    // cotizaciones persistidas — tienen prioridad sobre el valor hardcodeado en state.js
    const cfg = {};
    (configRes.data || []).forEach(r => { cfg[r.clave] = r.valor; });
    if (cfg.ref_blue)  State.refBlue      = Number(cfg.ref_blue);
    if (cfg.ref_usdt) { State.refUsdt = Number(cfg.ref_usdt); State._refUsdtCustomizado = true; }
    if (cfg.ref_blue_compra) State.refBlueCompra = Number(cfg.ref_blue_compra);
    // Comisión del Colegio de Ingenieros (% en pesos y en dólares): se edita en Panel; sin nada cargado valen 3,5 y 4.
    State.colegioComision = { ...State.COLEGIO_PCT_DEFECTO };
    if (cfg.colegio_comision) {
      try {
        const c = JSON.parse(cfg.colegio_comision);
        if (c && Number.isFinite(Number(c.ars)) && Number(c.ars) >= 0 && Number(c.ars) < 100) State.colegioComision.ars = Number(c.ars);
        if (c && Number.isFinite(Number(c.usd)) && Number(c.usd) >= 0 && Number(c.usd) < 100) State.colegioComision.usd = Number(c.usd);
      } catch (e) { console.warn('colegio_comision con formato inválido, se usan los porcentajes de siempre:', e); }
    }

    // Colores y capacidades que se fueron agregando por modelo desde el CRM,
    // sin tocar código. Extienden el catálogo fijo de stock.js: cuando sale un
    // color nuevo, se carga una vez y queda para todas las cargas siguientes.
    // Va en `configuracion` y no en una tabla propia porque es exactamente el
    // mismo caso que landing_categorias o banner: un puñado de valores que
    // tienen que poder cambiar sin deploy.
    State.catalogoSpecs = {};
    if (cfg.catalogo_specs) {
      try {
        const obj = JSON.parse(cfg.catalogo_specs);
        if (obj && typeof obj === 'object') State.catalogoSpecs = obj;
      } catch (e) { console.warn('catalogo_specs con formato inválido, se ignora:', e); }
    }

    // Órdenes de Mercado Libre (si la integración todavía no está instalada, la tabla
    // no existe: se ignora sin romper la carga de todo lo demás).
    await this.cargarMeliOrdenes();
  },

  // Órdenes de Mercado Libre para la pantalla y para "pendiente de liberar".
  // Nunca tira: ante cualquier error deja la lista vacía y marca `State.meliError`.
  marcarFactura(args) { return supa.rpc('meli_factura_marcar', args); },
  async cargarMeliOrdenes() {
    State.meliOrdenes = []; State.meliError = false;
    try {
      const COLS_BASE = 'id,meli_order_id,cuenta_id,estado,estado_envio,comprador,fecha_orden,moneda,bruto,neto,comision_envio,fecha_liberacion,financiera_completa,revisar,motivo_revisar,procesada,stock_descontado,venta_id,acreditado,monto_acreditado,acreditado_en,revertida_en';
      // Cierre a mano (script 12): si todavía no se corrió, esas columnas no existen y se sigue sin ellas (la pantalla no se rompe).
      const sondaCierre = await supa.from('meli_ordenes').select('cerrada_manual_en').limit(1);
      // Solo una columna INEXISTENTE (script 12 sin correr) habilita el modo sin cierre; cualquier otro error corta la carga:
      // si no, un fallo pasajero haría ver como abiertas a las órdenes cerradas.
      const faltaColumna = sondaCierre.error && (sondaCierre.error.code === '42703' || /cerrada_manual|column .* does not exist|Could not find/i.test(String(sondaCierre.error.message || '')));
      if (sondaCierre.error && !faltaColumna) { State.meliError = true; return; }
      State.meliCierre = !sondaCierre.error;    // false = el script 12 no está corrido: la pantalla no ofrece los botones de cierre
      // Números de Mercado Libre (script 35): pack_id y envío. Son solo para MOSTRAR: si faltan (script sin correr) o la prueba falla por lo que sea, se sigue sin ellos.
      const sondaNum = await supa.from('meli_ordenes').select('ml_pack_id').limit(1);
      const COLS = (sondaCierre.error ? COLS_BASE : COLS_BASE + ',cerrada_manual_en,cerrada_manual_por,cerrada_manual_motivo,cerrada_manual_nota,cerrada_manual_venta_id')
        + (sondaNum.error ? '' : ',ml_pack_id,ml_shipment_id');
      // Las 300 más nuevas para la pantalla, MÁS todas las que siguen abiertas sin importar
      // cuán viejas sean: "pendiente de liberar" y el Capital se calculan con esto, y una
      // orden vieja sin acreditar no puede desaparecer de la suma por quedar fuera del límite.
      // Las abiertas se piden por páginas de 1.000 (el tope de filas de la API): si no, por
      // encima de ese número se perderían de las sumas de "a liberar" y del Capital.
      const traerAbiertas = async () => {
        // Cursor por id (no por posición): si otra sesión acredita una orden entre dos
        // páginas, una paginación por offset saltearía una orden que sigue abierta.
        const todas = [];
        for (let ultimo = 0; ; ) {
          const r = await supa.from('meli_ordenes').select(COLS).eq('procesada', true).eq('acreditado', false)
            .is('revertida_en', null).gt('id', ultimo).order('id', { ascending: true }).limit(1000);
          if (r.error) return { error: r.error };
          const fila = r.data || [];
          todas.push(...fila);
          if (fila.length < 1000) return { data: todas };
          ultimo = fila[fila.length - 1].id;
        }
      };
      const [recientes, abiertas] = await Promise.all([
        supa.from('meli_ordenes').select(COLS).order('fecha_orden', { ascending: false }).limit(300),
        traerAbiertas(),
      ]);
      if (recientes.error || abiertas.error) { State.meliError = true; return; }
      const porId = new Map();
      [...(recientes.data || []), ...(abiertas.data || [])].forEach(o => porId.set(o.id, o));
      const filas = [...porId.values()].sort((a, b) => String(b.fecha_orden || '').localeCompare(String(a.fecha_orden || '')));
      const ids = filas.map(o => o.id);
      const itemsPor = {};
      // Los productos, de a 100 órdenes por pedido (cada orden puede traer varios y la API
      // devuelve como mucho 1.000 filas por consulta).
      for (let k = 0; k < ids.length; k += 100) {
        const { data: its, error: errIts } = await supa.from('meli_orden_items')
          .select('orden_id,meli_item_id,meli_variacion_id,titulo,cantidad,stock_id,precio_unitario').in('orden_id', ids.slice(k, k + 100)).limit(1000);
        if (errIts) { State.meliError = true; return; }
        (its || []).forEach(i => { (itemsPor[i.orden_id] = itemsPor[i.orden_id] || []).push(i); });
      }
      const num = x => (x === null || x === undefined ? null : Number(x));   // NULL se queda NULL: nunca 0
      State.meliOrdenes = filas.map(o => ({
        id: o.id, orderId: o.meli_order_id, packId: o.ml_pack_id || null, envioId: o.ml_shipment_id || null, cuentaId: o.cuenta_id, estado: o.estado, comprador: o.comprador,
        fechaOrden: o.fecha_orden, moneda: o.moneda || 'ARS',
        bruto: num(o.bruto), neto: num(o.neto), comisionEnvio: num(o.comision_envio),
        fechaLiberacion: o.fecha_liberacion, financieraCompleta: !!o.financiera_completa,
        revisar: !!o.revisar, motivoRevisar: o.motivo_revisar || '',
        procesada: !!o.procesada, stockDescontado: !!o.stock_descontado, ventaId: o.venta_id,
        acreditado: !!o.acreditado, montoAcreditado: num(o.monto_acreditado), acreditadoEn: o.acreditado_en,
        revertidaEn: o.revertida_en, items: itemsPor[o.id] || [],
        cerradaManual: o.cerrada_manual_en ? { en: o.cerrada_manual_en, por: o.cerrada_manual_por, motivo: o.cerrada_manual_motivo, nota: o.cerrada_manual_nota, ventaId: o.cerrada_manual_venta_id } : null,
      }));
    } catch (e) {
      console.warn('No se pudieron leer las órdenes de Mercado Libre:', e);
      State.meliOrdenes = []; State.meliError = true;
    } finally { if (window.MeliFacturas) await window.MeliFacturas.cargar(supa); }
  },

  // Agrega un valor al catálogo de un modelo y lo persiste. Devuelve true solo
  // si de verdad era nuevo y quedó guardado.
  async agregarSpecDeModelo(modelo, campo, valor) {
    const v = String(valor || '').trim();
    if (!modelo || !v || !['c', 's'].includes(campo)) return false;
    const cat = State.catalogoSpecs || (State.catalogoSpecs = {});
    const delModelo = cat[modelo] || (cat[modelo] = {});
    const lista = delModelo[campo] || (delModelo[campo] = []);
    if (lista.some(x => x.toLowerCase() === v.toLowerCase())) return false;
    lista.push(v);
    const { error } = await supa.from('configuracion')
      .upsert({ clave: 'catalogo_specs', valor: JSON.stringify(cat) });
    if (error) {
      console.error('No se pudo guardar el catálogo de specs:', error);
      lista.pop();   // se revierte en memoria para no mentir en pantalla
      return false;
    }
    return true;
  },

  async crearAdelanto({ socio, motivo, monto, moneda, fecha, notas }) {
    return await supa.from('adelantos_socios').insert({ socio, motivo, monto, moneda, fecha, notas: notas || null, estado: 'pendiente' }).select().single();
  },

  async cobrarAdelanto(id, fechaCobro, cajaDebito) {
    const { error } = await supa.from('adelantos_socios').update({ estado: 'cobrado', fecha_cobro: fechaCobro, caja_debito: cajaDebito }).eq('id', id);
    if (error) { console.error('No se pudo marcar el adelanto como cobrado:', error); return false; }
    return true;
  },

  async eliminarAdelanto(id) {
    await supa.from('adelantos_socios').delete().eq('id', id);
  },

  // ─── Rubros visibles en la landing pública (precios.html) ───
  // Se guardan como array JSON en configuracion.landing_categorias. La landing
  // lo lee al cargar, así que prender o apagar un rubro no requiere deploy.
  async leerLandingCategorias() {
    const { data, error } = await supa.from('configuracion')
      .select('valor').eq('clave', 'landing_categorias').maybeSingle();
    if (error || !data) return null;
    try {
      const lista = JSON.parse(data.valor);
      return Array.isArray(lista) ? lista : null;
    } catch { return null; }
  },

  async guardarLandingCategorias(lista) {
    await supa.from('configuracion')
      .upsert({ clave: 'landing_categorias', valor: JSON.stringify(lista) });
  },

  // ─── Banner de la landing ───
  // Las diapositivas viven en configuracion.banner y las imágenes en el bucket
  // público `products`, con el prefijo `banner-` para distinguirlas de las
  // fotos de producto (la landing las resuelve por nombre y no debe confundir
  // una portada de oferta con un iPhone).
  async leerBanner() {
    const { data, error } = await supa.from('configuracion')
      .select('valor').eq('clave', 'banner').maybeSingle();
    if (error || !data) return [];
    try { const l = JSON.parse(data.valor); return Array.isArray(l) ? l : []; } catch { return []; }
  },

  async guardarBanner(slides) {
    return await supa.from('configuracion')
      .upsert({ clave: 'banner', valor: JSON.stringify(slides) });
  },

  // Sube la imagen del banner y devuelve el nombre con el que quedó guardada.
  // Se le pone la fecha y hora adelante para no pisar una que ya esté en uso:
  // si se reemplaza un archivo con el mismo nombre, los navegadores que lo
  // tengan en caché siguen mostrando el viejo.
  async subirImagenBanner(file) {
    const limpio = (file.name || 'banner').toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '');
    const nombre = `banner-${Date.now()}-${limpio}`;
    const { error } = await supa.storage.from('products')
      .upload(nombre, file, { upsert: false, contentType: file.type || undefined });
    if (error) return { error };
    return { nombre };
  },

  async borrarImagenBanner(nombre) {
    if (!nombre || !nombre.startsWith('banner-')) return;   // no tocar fotos de producto
    await supa.storage.from('products').remove([nombre]);
  },

  // ─── Ingresando (equipos en camino, landing pública) ───
  // Se guarda en configuracion.ingresando, igual que el banner: es contenido
  // de la web, no inventario. Meterlo en `stock` obligaría a inventarle un
  // precio y una cantidad a algo que todavía no existe, y ensuciaría todos
  // los informes de stock y de capital.
  async leerIngresando() {
    const { data, error } = await supa.from('configuracion')
      .select('valor').eq('clave', 'ingresando').maybeSingle();
    if (error || !data) return [];
    try { const l = JSON.parse(data.valor); return Array.isArray(l) ? l : []; } catch { return []; }
  },

  async guardarIngresando(lista) {
    return await supa.from('configuracion')
      .upsert({ clave: 'ingresando', valor: JSON.stringify(lista) });
  },

  async subirImagenIngreso(file) {
    const limpio = (file.name || 'ingreso').toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '');
    const nombre = `ingreso-${Date.now()}-${limpio}`;
    const { error } = await supa.storage.from('products')
      .upload(nombre, file, { upsert: false, contentType: file.type || undefined });
    if (error) return { error };
    return { nombre };
  },

  // ─── Blog (posicionamiento en Google) ───
  // El CRM lee la tabla completa porque necesita ver los borradores. La web
  // pública lee la vista `blog_publico`, que solo deja pasar lo publicado.
  async listarBlog() {
    const { data, error } = await supa.from('blog_posts')
      .select('*')
      .order('publicado_en', { ascending: false, nullsFirst: true })
      .order('creado_en', { ascending: false })
      .limit(300);
    if (error) { console.error('listarBlog', error); return []; }
    return data || [];
  },

  async guardarPost(fila) {
    if (fila.id) {
      const { id, ...resto } = fila;
      return await supa.from('blog_posts').update(resto).eq('id', id).select().maybeSingle();
    }
    return await supa.from('blog_posts').insert(fila).select().maybeSingle();
  },

  async eliminarPost(id) {
    return await supa.from('blog_posts').delete().eq('id', id);
  },

  // ¿Hay otro artículo con esta dirección? El slug es la URL pública y es
  // UNIQUE en la base: conviene avisarlo antes de que falle el guardado.
  async slugOcupado(slug, idPropio) {
    const { data } = await supa.from('blog_posts').select('id').eq('slug', slug).limit(2);
    return (data || []).some(r => r.id !== idPropio);
  },

  // Las imágenes del blog van al mismo bucket que las de producto, con el
  // prefijo blog- para poder distinguirlas (y para que borrarlas nunca toque
  // una foto de catálogo).
  async subirImagenBlog(file) {
    const limpio = (file.name || 'nota').toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '');
    const nombre = `blog-${Date.now()}-${limpio}`;
    const { error } = await supa.storage.from('products')
      .upload(nombre, file, { upsert: false, contentType: file.type || undefined });
    if (error) return { error };
    return { nombre };
  },

  // ─── Presupuestos con canje ───
  async listarPresupuestos() {
    // Los presupuestos de PRUEBA del bot (origen 'bot_prueba') no van en la lista: se excluyen ANTES del límite de 100 para que no
    // desplacen a los reales. Si todavía no se corrió el script 13 (la columna no existe), se sigue sin el filtro.
    let r = await supa.from('presupuestos').select('*').neq('origen', 'bot_prueba').order('creado_en', { ascending: false }).limit(100);
    if (r.error && (r.error.code === '42703' || /origen/i.test(String(r.error.message || '')))) {
      r = await supa.from('presupuestos').select('*').order('creado_en', { ascending: false }).limit(100);
    }
    return r.data || [];
  },
  // Borra los teléfonos / usuarios de contacto vencidos (180 días). Silencioso: si todavía no se corrió el script 13, no hace nada.
  async limpiarContactosPresupuestos() {
    try { await supa.rpc('presupuestos_limpiar_contactos'); } catch { /* sin el script 13 */ }
  },
  async crearPresupuesto(fila) {
    return await supa.from('presupuestos').insert(fila);
  },
  async eliminarPresupuesto(token) {
    await supa.from('presupuestos').delete().eq('token', token);
  },

  // Borrado en tanda. Va en UNA sola consulta y no en un bucle de borrados
  // sueltos: con treinta presupuestos marcados serían treinta viajes a la
  // base, y si alguno falla la mitad queda borrada sin saber cuál.
  async eliminarPresupuestos(tokens) {
    if (!tokens || !tokens.length) return { error: null, borrados: 0 };
    const { data, error } = await supa.from('presupuestos')
      .delete().in('token', tokens).select('token');
    return { error, borrados: (data || []).length };
  },

  // ─── Financiación con tarjeta (landing pública) ───
  // La landing lee configuracion.pagos_config en cada carga. El panel edita
  // lista_factor + los coeficientes de la promo y de "otras tarjetas".
  // Se guarda MERGEANDO sobre lo que ya hay, para no pisar claves que el
  // panel no muestra (regalo, contado_factor).
  async leerPagosConfig() {
    const { data, error } = await supa.from('configuracion')
      .select('valor').eq('clave', 'pagos_config').maybeSingle();
    if (error || !data) return null;
    try { return JSON.parse(data.valor); } catch { return null; }
  },

  async guardarPagosConfig(parcial) {
    const actual = (await this.leerPagosConfig()) || {};
    const nuevo = { ...actual, ...parcial };
    // El formato nuevo reemplaza al viejo: si quedaron las claves viejas,
    // se eliminan para que no convivan dos fuentes de verdad.
    delete nuevo.cuotas_fijas; delete nuevo.promos;
    // Desde el script 46 la financiación solo la cambia un admin comercial: un rechazo de la base no puede pasar como guardado.
    const { error } = await supa.from('configuracion')
      .upsert({ clave: 'pagos_config', valor: JSON.stringify(nuevo) });
    if (!error) return null;
    return /NO_AUTORIZADO/.test(String(error.message || '')) ? 'Solo un admin comercial puede cambiar la financiación.' : 'No se pudo guardar. Probá de nuevo.';
  },

  // Devuelve null si se guardaron las dos, o el motivo si alguna no se guardó. Desde el script 46 el dólar (ref_blue) solo
  // lo cambia un admin comercial y queda en un historial: un rechazo de la base ya no puede pasar como "guardado".
  // Las dos van en UN solo guardado (una sola sentencia en la base): se guardan las dos o ninguna (revisión de Codex, bloque B).
  async guardarCotizacionesDB(blue, usdt) {
    const { error: err } = await supa.from('configuracion').upsert([
      { clave: 'ref_blue', valor: String(blue) },
      { clave: 'ref_usdt', valor: String(usdt) },
    ]);
    if (!err) { State._refUsdtCustomizado = true; return null; }
    const m = String(err.message || '');
    if (/NO_AUTORIZADO/.test(m)) return 'Solo un admin comercial puede cambiar el dólar.';
    if (/COTIZACION_INVALIDA/.test(m)) return 'El valor del dólar no es válido (tiene que ser un número mayor o igual a 1).';
    return 'No se pudo guardar. Probá de nuevo.';
  },

  // La columna gastos.creado_en guarda la hora SIN zona horaria, en UTC. Sin zona, el navegador la
  // toma como hora LOCAL y un gasto cargado el 8/10 a las 21:02 (Argentina) aparecía como 9/10 00:02.
  // Esta función le agrega la zona (UTC) cuando falta y deja todo lo demás igual:
  //   · sin zona («2026-10-09 00:02:11.5», con espacio o con T)  → se le pone la Z (UTC)
  //   · con zona (Z, +00:00, +0000, -03, -03:00)                → se normaliza a ±HH:MM (el navegador no acepta «-03»)
  //   · solo fecha, vacío, solo espacios, no-texto o formato desconocido → no se toca
  // Se aplica SOLO a columnas confirmadas como «timestamp sin zona en UTC» (hoy: gastos.creado_en).
  _utc(v) {
    if (typeof v !== 'string') return v;
    const t = v.trim();
    if (!t || /^\d{4}-\d{2}-\d{2}$/.test(t)) return t || v;   // vacío o solo fecha
    const m = t.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.(\d+))?)?)\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i);
    if (!m) return v;                                              // formato que no conocemos: tal cual
    const dia = m[1];
    const hora = m[2].replace(/\.(\d+)$/, (_, f) => '.' + (f + '00').slice(0, 3));   // los navegadores esperan exactamente 3 decimales
    const zona = m[4];
    if (!zona || zona.toUpperCase() === 'Z') return `${dia}T${hora}Z`;
    const z = zona.replace(':', '');
    return `${dia}T${hora}${z[0]}${z.slice(1, 3)}:${z.slice(3, 5) || '00'}`;
  },
  fmtFecha(iso) {
    if (!iso) return 'Hoy';
    // Una fecha sola ("2026-07-30") la interpreta el navegador como medianoche
    // UTC, y al mostrarla en hora argentina (UTC-3) retrocedía un día.
    // Cuando no viene la hora, la armamos como fecha local.
    const soloFecha = /^\d{4}-\d{2}-\d{2}$/.test(String(iso).trim());
    const d = soloFecha
      ? (([a, m, dia]) => new Date(a, m - 1, dia))(String(iso).trim().split('-').map(Number))
      : new Date(iso);
    return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' });
  },

  personaId(nombre) { return this.personasMap[nombre]; },

  // ===== ESCRITURAS =====

  // Devuelve true solo si el saldo quedó realmente guardado.
  // Antes salía en silencio cuando la persona no estaba mapeada o fallaba la
  // escritura: la pantalla mostraba un saldo y la base tenía otro.
  async actualizarSaldoCaja(persona, bolsillo, nuevoSaldo) {
    const pid = this.personaId(persona);
    if (!pid) {
      console.error(`No se encontró la persona "${persona}" — el saldo NO se guardó.`);
      return false;
    }
    const { error, count } = await supa.from('cajas')
      .update({ saldo: nuevoSaldo, actualizado_en: new Date().toISOString() }, { count: 'exact' })
      .eq('persona_id', pid).eq('bolsillo', bolsillo);
    if (error) { console.error('Error guardando el saldo de caja:', persona, bolsillo, error); return false; }
    if (count === 0) {
      console.error(`No existe la caja "${bolsillo}" de ${persona} — el saldo NO se guardó.`);
      return false;
    }
    return true;
  },

  // Llama a una función atómica de caja (ver db/pendientes/caja_aplicar_delta.sql)
  // y clasifica la respuesta. Nunca se manda un saldo absoluto: la base suma
  // sobre el saldo real, así dos pestañas no pueden pisarse.
  //
  // Devuelve { ok:true, data } o { ok:false, motivo }:
  //   'rpc_ausente' → la migración todavía no se corrió
  //   'rechazada'   → la base dijo que no (caja inexistente, sin permiso, clave mal usada):
  //                   NO se aplicó nada
  //   'red'         → NO se pudo confirmar si se aplicó o no
  //
  // Un fallo de red se reintenta UNA vez con la MISMA clave: si el primer pedido
  // sí se había aplicado, la base lo reconoce y no lo repite. Pero si el primer
  // intento quedó incierto, NINGÚN resultado posterior puede declarar que "no se
  // aplicó": el primero pudo haberse aplicado igual (por ejemplo, el reintento
  // cae con un 403 porque se revocó la sesión). Queda 'red', es decir, sin confirmar.
  async _rpcCaja(nombre, args) {
    let hubo_ambiguo = false;
    for (let intento = 0; intento < 2; intento++) {
      let res;
      try { res = await supa.rpc(nombre, args); }
      catch (e) { res = { data: null, error: { message: String(e), code: '' }, status: 0 }; }
      const { data, error } = res;
      if (!error) return { ok: true, data };
      // Sin código de Postgres, o 5xx: la petición pudo haberse aplicado igual.
      const ambiguo = !error.code || res.status === 0 || res.status >= 500;
      if (ambiguo) {
        hubo_ambiguo = true;
        console.warn(`Movimiento de caja sin confirmar (${nombre}, intento ${intento + 1}):`, error);
        continue;
      }
      if (hubo_ambiguo) {
        console.error(`Tras un intento incierto, la base respondió ${error.code} (${nombre}). Queda sin confirmar:`, error);
        return { ok: false, motivo: 'red' };
      }
      // La clave fue cancelada por una duda anterior: ese movimiento comprobadamente
      // no se aplicó, así que se puede repetir con una clave nueva sin duplicar.
      if (String(error.message || '').includes('clave_cancelada')) return { ok: false, motivo: 'clave_cancelada' };
      // PostgREST: función inexistente (PGRST202) o Postgres 42883.
      if (error.code === 'PGRST202' || error.code === '42883') return { ok: false, motivo: 'rpc_ausente' };
      console.error(`La base rechazó el movimiento de caja (${nombre}):`, args, error);
      return { ok: false, motivo: 'rechazada' };
    }
    return { ok: false, motivo: 'red' };
  },

  _quienMueve() {
    return (typeof Auth !== 'undefined'
      ? (Auth.usuario?.nombre || Auth.usuario?.email || 'Desconocido') : 'Desconocido');
  },

  // UNA caja. Devuelve { ok:true, saldoPost } o { ok:false, motivo }.
  async aplicarDeltaCaja(persona, bolsillo, delta, ref, clave) {
    const pid = this.personaId(persona);
    if (!pid) {
      console.error(`No se encontró la persona "${persona}" — el movimiento NO se aplicó.`);
      return { ok: false, motivo: 'rechazada' };
    }
    const r = await this._rpcCaja('caja_aplicar_delta', {
      p_persona_id: pid, p_bolsillo: bolsillo, p_delta: delta,
      p_tipo: ref?.tipo || 'otro',
      p_referencia: ref?.referencia != null ? String(ref.referencia) : null,
      p_descripcion: ref?.descripcion || null,
      p_creado_por: this._quienMueve(),
      p_clave: clave || null,
    });
    return r.ok ? { ok: true, saldoPost: Number(r.data) } : r;
  },

  // DOS cajas en una sola transacción: salen y entran las dos patas, o no pasa
  // nada. Devuelve { ok:true, saldoOrigen, saldoDestino } o { ok:false, motivo }.
  async moverCajaAtomico(origen, destino, ref, clave) {
    const po = this.personaId(origen.persona), pd = this.personaId(destino.persona);
    if (!po || !pd) {
      console.error('No se encontró la persona del traspaso — NO se movió nada.', origen.persona, destino.persona);
      return { ok: false, motivo: 'rechazada' };
    }
    const r = await this._rpcCaja('caja_mover_atomico', {
      p_origen_persona: po, p_origen_bolsillo: origen.bolsillo,
      p_destino_persona: pd, p_destino_bolsillo: destino.bolsillo,
      p_monto_origen: origen.monto, p_monto_destino: destino.monto,
      p_clave: clave,
      p_tipo: ref?.tipo || 'movimiento',
      p_referencia: ref?.referencia != null ? String(ref.referencia) : null,
      p_desc_origen: origen.descripcion || ref?.descripcion || null,
      p_desc_destino: destino.descripcion || ref?.descripcion || null,
      p_creado_por: this._quienMueve(),
    });
    if (!r.ok) return r;
    const fila = Array.isArray(r.data) ? r.data[0] : r.data;
    return { ok: true, saldoOrigen: Number(fila?.saldo_origen), saldoDestino: Number(fila?.saldo_destino) };
  },

  // Cierra una duda de red: ¿el movimiento con esta clave se aplicó o no?
  // La base responde 'aplicada' (con el saldo que quedó) o 'cancelada' — y en ese
  // caso deja la clave inhabilitada, así que un pedido viejo que llegara tarde
  // ya no se acepta. Para un traspaso se pasa la clave de su primera pata (":o").
  // Devuelve { estado, saldoPost } o null si TAMPOCO se pudo consultar (sin red).
  async resolverClaveCaja(clave) {
    const r = await this._rpcCaja('caja_resolver_clave', { p_clave: clave });
    if (!r.ok) return null;
    const fila = Array.isArray(r.data) ? r.data[0] : r.data;
    if (!fila?.estado) return null;
    return { estado: fila.estado, saldoPost: fila.saldo_post != null ? Number(fila.saldo_post) : null };
  },

  // Saldo real de una caja según la base (null si no se pudo leer).
  async leerSaldoCaja(persona, bolsillo) {
    const pid = this.personaId(persona);
    if (!pid) return null;
    try {
      const { data, error } = await supa.from('cajas').select('saldo')
        .eq('persona_id', pid).eq('bolsillo', bolsillo).maybeSingle();
      if (error || !data) return null;
      return Number(data.saldo);
    } catch (e) { return null; }
  },

  async crearMovimientoCaja({ tipo, descripcion, origenPersona, origenBolsillo, destinoPersona, destinoBolsillo, monto, moneda, creadoPor }) {
    const row = {
      tipo, descripcion: descripcion || null, monto, moneda,
      origen_persona_id: this.personaId(origenPersona) || null,
      origen_bolsillo: origenBolsillo || null,
      destino_persona_id: destinoPersona ? (this.personaId(destinoPersona) || null) : null,
      destino_bolsillo: destinoBolsillo || null,
      creado_por: creadoPor || null,
    };
    const { data, error } = await supa.from('caja_movimientos').insert(row).select().single();
    if (error) throw error;
    return data;
  },

  async subirComprobanteCaja(movimientoId, file) {
    const ext = file.name.split('.').pop();
    const path = `caja_movimientos/${movimientoId}_${Date.now()}.${ext}`;
    const { error } = await supa.storage.from('comprobantes').upload(path, file, { upsert: true });
    if (error) throw error;
    await supa.from('caja_movimientos').update({ comprobante_url: path }).eq('id', movimientoId);
    return path;
  },

  async getComprobanteCajaUrl(path) {
    const { data } = await supa.storage.from('comprobantes').createSignedUrl(path, 3600);
    return data?.signedUrl || null;
  },

  async listarMovimientosCaja(limit = 100) {
    const { data } = await supa.from('caja_movimientos')
      .select('*').order('creado_en', { ascending: false }).limit(limit);
    return (data || []).map(m => ({
      ...m,
      origenP: this.personasIdToNombre[m.origen_persona_id] || '',
      destinoP: this.personasIdToNombre[m.destino_persona_id] || '',
    }));
  },

  async guardarProductoStock(obj, idExistente) {
    const row = {
      categoria: obj.cat, nombre: obj.nombre, imeis: obj.imeis || [], cantidad: obj.cantidad || 0,
      costo_usd: obj.costoUSD, cotizacion: obj.cotiz, precio_ars: obj.precioARS,
      proveedor: obj.proveedor, custodio_id: this.personaId(obj.custodio) || null, notas: obj.notas || '',
      precio_reventa: obj.precioReventa || null, precio_mayorista: obj.precioMayorista || null,
      costo_reparacion: obj.costoReparacion || 0,
      modelo: obj.modelo || null, storage: obj.storage || null, color: obj.color || null,
      bateria_pct: obj.bateriaPct || null, ciclos_bateria: obj.ciclosBateria || null, ram: obj.ram || null,
      estado_producto: obj.estadoProducto || null, grado: obj.grado || 'Sin grado',
      // 0.3.0 (decisión 2.4): el estado funcional del usado. La columna llega con el script 45;
      // si todavía no está, el paracaídas de abajo la saca y lo avisa.
      estado_funcional: obj.estadoFuncional || null,
      esim: !!obj.esim, tiene_caja: !!obj.tieneCaja, numero_serie: obj.numeroSerie || null,
      destacado: !!obj.destacado, estado_inventario: obj.estadoInventario || 'disponible',
      imagen_url: obj.imagenUrl || null, combo_items: obj.comboItems || null,
      // "a pedido" (script stock_a_pedido; iPhone con el 51). Solo si el objeto lo trae: un objeto incompleto
      // no le saca la marca a una ficha (en un alta sin el dato queda el valor de la base: no).
      ...(typeof obj.aPedido === 'boolean' ? { a_pedido: obj.aPedido } : {})
    };
    if (idExistente) {
      let { error, count } = await supa.from('stock').update(row).eq('id', idExistente).select('id');
      let camposOmitidos = [];
      // Mismo paracaídas que el alta: si la base todavía no tiene alguna columna
      // nueva (migración sin correr), se reintenta sin ella en vez de bloquear
      // TODA edición de stock. Los campos que no entraron se avisan por toast.
      if (error && this._esErrorDeColumnaFaltante(error)) {
        console.warn('guardarProductoStock update: la base rechazó una columna, reintento sin las nuevas:', error.message);
        const faltante = (error.message || '').match(/'([a-z_]+)' column/)?.[1];
        const row2 = { ...row };
        // Se saca la columna que la base nombró; si no la nombró, las más nuevas.
        const candidatas = faltante ? [faltante] : ['combo_items', 'imagen_url', 'destacado'];
        candidatas.forEach(c => { if (c in row2) { delete row2[c]; camposOmitidos.push(c); } });
        const res2 = await supa.from('stock').update(row2).eq('id', idExistente).select('id');
        error = res2.error; count = res2.count;
        if (error) camposOmitidos = [];
      }
      const sinPermiso = !error && count === 0;
      return { id: idExistente, error: error || (sinPermiso ? new Error('Sin permisos para actualizar este producto. Revisá los permisos en Supabase.') : null), camposOmitidos };
    } else {
      let { data, error } = await supa.from('stock').insert(row).select().single();
      let camposOmitidos = [];
      // Fallback: reintentar solo con columnas base, PERO únicamente si el motivo
      // es que la base todavía no tiene alguna columna nueva. Antes se reintentaba
      // ante cualquier error y, si el segundo intento entraba, el producto quedaba
      // guardado a medias (sin precio de reventa, batería, imagen…) diciendo "listo".
      if (error && this._esErrorDeColumnaFaltante(error)) {
        console.warn('guardarProductoStock: la base rechazó una columna, reintento sin las nuevas:', error.message);
        const rowBase = {
          categoria: row.categoria, nombre: row.nombre, imeis: row.imeis, cantidad: row.cantidad,
          costo_usd: row.costo_usd, cotizacion: row.cotizacion, precio_ars: row.precio_ars,
          proveedor: row.proveedor, custodio_id: row.custodio_id, notas: row.notas || '',
          modelo: row.modelo, storage: row.storage, color: row.color,
          estado_producto: row.estado_producto, grado: row.grado,
          estado_inventario: row.estado_inventario,
        };
        const vacio = v => v === null || v === undefined || v === '' || v === false || v === 0;
        const omitidos = Object.keys(row).filter(k => !(k in rowBase) && !vacio(row[k]));
        const res2 = await supa.from('stock').insert(rowBase).select().single();
        data = res2.data; error = res2.error;
        if (!error) camposOmitidos = omitidos;
      }
      return { id: data?.id, error, camposOmitidos };
    }
  },

  // ¿El error es "esta columna no existe" y no otra cosa (un IMEI duplicado, un
  // permiso, un dato inválido)? Solo en ese caso tiene sentido reintentar.
  _esErrorDeColumnaFaltante(error) {
    const txt = `${error?.code || ''} ${error?.message || ''}`.toLowerCase();
    return txt.includes('pgrst204')
        || txt.includes('42703')
        || txt.includes('schema cache')
        || (txt.includes('column') && txt.includes('does not exist'));
  },

  async registrarMovimientoStock(stockId, tipo, detalle, cantidadAntes, cantidadDespues, datos = null) {
    const usuarioNombre = Auth.usuario?.nombre || Auth.usuario?.email || 'Desconocido';
    await supa.from('stock_movimientos').insert({
      stock_id: stockId, tipo, detalle,
      cantidad_antes: cantidadAntes, cantidad_despues: cantidadDespues,
      usuario_nombre: usuarioNombre,
      ...(datos ? { datos } : {})
    });
  },

  // 0.3.0 (decisión 2.1): los cambios de precio de un producto, del más nuevo al más viejo (máx. 200).
  //   → { cambios: [...] } o { cambios: [], error: 'texto para mostrar' }
  async historialPreciosStock(stockId) {
    const { data, error } = await supa.rpc('stock_precios_historial_listar', { p_stock_id: stockId });
    if (error) {
      const falta = /could not find|does not exist|PGRST202/i.test(`${error.code || ''} ${error.message || ''}`);
      return { cambios: [], error: falta ? 'El historial de precios llega con el script 49 (todavía no está corrido).' : 'No se pudo leer el historial de precios.' };
    }
    return { cambios: Array.isArray(data) ? data : [] };
  },

  async listarMovimientosStock(stockId) {
    let query = supa.from('stock_movimientos').select('*').order('creado_en', { ascending: false });
    if (stockId) query = query.eq('stock_id', stockId);
    else query = query.limit(200);
    const { data, error } = await query;
    return data || [];
  },

  // Las escrituras de stock devuelven true/false (antes se perdía el error): los
  // flujos que las usan después de mover plata necesitan saber si se guardó.
  async actualizarImeisStock(stockId, imeis) {
    const { error } = await supa.from('stock').update({ imeis }).eq('id', stockId);
    if (error) { console.error('No se pudieron guardar los IMEIs del stock:', error); return false; }
    return true;
  },
  // Actualiza solo el precio, sin tocar el resto de la ficha.
  // Devuelve true solo si la fila se modificó de verdad.
  async actualizarPrecioStock(stockId, precioARS) {
    const { error, count } = await supa.from('stock')
      .update({ precio_ars: precioARS }, { count: 'exact' })
      .eq('id', stockId);
    if (error) { console.error('No se pudo actualizar el precio:', stockId, error); return false; }
    return count !== 0;
  },

  async actualizarCantidadStock(stockId, cantidad) {
    const { error } = await supa.from('stock').update({ cantidad }).eq('id', stockId);
    if (error) { console.error('No se pudo guardar la cantidad del stock:', error); return false; }
    return true;
  },

  async eliminarProductoStock(stockId) {
    await supa.from('stock').delete().eq('id', stockId);
  },

  // Descuento / reposición de stock POR DELTA, atómico en la base (stock_ajustar):
  // la base suma o resta sobre el valor REAL de la fila, no sobre la copia de la
  // pantalla, así no pisa lo que otro haya movido (otra pestaña, Mercado Libre).
  // NO reintenta nunca: la función no tiene clave de idempotencia, y repetir un
  // pedido cuya respuesta se perdió descontaría dos veces.
  //   → { ok:true, cantidad, imeis, estado, unidades }
  //   → { ok:false, definitivo:true,  codigo, mensaje }  la base lo rechazó: NO se escribió nada
  //   → { ok:false, definitivo:false, codigo:'SIN_CONFIRMAR' }  pudo haberse aplicado o no
  async ajustarStock({ stockId, delta, tipo, detalle, imei = null, estadoDestino = null }) {
    let res;
    try {
      res = await supa.rpc('stock_ajustar', {
        p_stock_id: stockId, p_delta: delta, p_tipo: tipo, p_detalle: detalle,
        p_imei: imei || null, p_estado_destino: estadoDestino || null,
      });
    } catch (e) {
      res = { data: null, error: { message: String(e), code: '' }, status: 0 };
    }
    const { data, error } = res;
    if (error) {
      const msg = String(error.message || '');
      if (error.code === 'PGRST202' || error.code === '42883') {
        return { ok: false, definitivo: true, codigo: 'RPC_AUSENTE', mensaje: 'falta correr stock_ajustar en Supabase' };
      }
      const conocido = msg.match(/\b(STOCK_INEXISTENTE|STOCK_INSUFICIENTE|IMEI_NO_ESTA|IMEI_REQUERIDO|IMEI_DELTA_UNO|DELTA_INVALIDO|CANTIDAD_FUERA_DE_RANGO|IMEIS_INVALIDOS|AISLAMIENTO_NO_SOPORTADO|ESTADO_INVALIDO|ESTADO_INCONSISTENTE|TIPO_REQUERIDO)\b/);
      if (conocido) return { ok: false, definitivo: true, codigo: conocido[1], mensaje: msg };
      if (/no autorizado|IMEI duplicado/i.test(msg) || error.code === '42501') {
        return { ok: false, definitivo: true, codigo: 'RECHAZADO', mensaje: msg };
      }
      // Cualquier otra cosa (sin código, 5xx, corte de red): no se sabe si se aplicó.
      console.error('stock_ajustar sin confirmar:', { stockId, delta, tipo }, error);
      return { ok: false, definitivo: false, codigo: 'SIN_CONFIRMAR', mensaje: msg };
    }
    const fila = Array.isArray(data) ? (data.length === 1 ? data[0] : null) : (data && typeof data === 'object' ? data : null);
    if (!fila || typeof fila.cantidad !== 'number') {
      console.error('stock_ajustar devolvió una respuesta inesperada:', data);
      return { ok: false, definitivo: false, codigo: 'SIN_CONFIRMAR', mensaje: 'respuesta inesperada' };
    }
    return { ok: true, cantidad: fila.cantidad, imeis: fila.imeis || [], estado: fila.estado_inventario, unidades: fila.unidades };
  },

  async actualizarEstadoInventario(stockId, estado) {
    // Mismo arreglo que arriba: sin mirar las filas afectadas, esto decía que
    // guardó un estado que nunca se escribió.
    const { data, error } = await supa.from('stock').update({ estado_inventario: estado }).eq('id', stockId).select('id');
    if (error) { console.error('No se pudo guardar el estado del stock:', error); return false; }
    return Array.isArray(data) && data.length === 1;
  },

  // Libro mayor de cajas: deja registrado cada entrada y salida.
  // No corta el flujo si falla — el saldo ya se guardó por otro lado —,
  // pero devuelve false para que quien llama pueda avisarlo.
  async registrarMovimientoCaja(mov) {
    try {
      const { error } = await supa.from('caja_ledger').insert({
        persona_id:  this.personaId(mov.persona) || null,
        persona:     mov.persona,
        bolsillo:    mov.bolsillo,
        delta:       mov.delta,
        saldo_post:  mov.saldoPost ?? null,
        tipo:        mov.tipo || 'otro',
        referencia:  mov.referencia != null ? String(mov.referencia) : null,
        descripcion: mov.descripcion || null,
        // Mismo criterio que el resto del CRM: el nombre si lo hay, si no el mail.
        creado_por:  (typeof Auth !== 'undefined'
                      ? (Auth.usuario?.nombre || Auth.usuario?.email || 'Desconocido')
                      : 'Desconocido'),
      });
      if (error) { console.error('No se pudo registrar el movimiento de caja:', mov, error); return false; }
      return true;
    } catch (e) {
      console.error('No se pudo registrar el movimiento de caja:', mov, e);
      return false;
    }
  },

  // Control de cuadre: compara el saldo real de cada caja contra la suma de
  // sus movimientos. Si difieren, algo se escribió mal y hay que revisarlo.
  // Devuelve { ok, sinLibro, diferencias: [{persona, bolsillo, saldo, suma, dif}] }
  async cuadreCajas() {
    // El libro se lee COMPLETO y por páginas: el servicio corta cada respuesta en 1.000 filas, y sumar solo las primeras
    // 1.000 hace parecer que "no cuadra" una caja sana. Se ordena por id para que las páginas no se repitan ni se salteen.
    const data = [];
    for (let desde = 0; ; desde += 1000) {
      const { data: pagina, error } = await supa.from('caja_ledger').select('persona,bolsillo,delta').order('id', { ascending: true }).range(desde, desde + 999);
      if (error) return { ok: false, sinLibro: true, diferencias: [] };
      data.push(...(pagina || []));
      if (!pagina || pagina.length < 1000) break;
    }
    if (!data.length) return { ok: true, sinLibro: true, diferencias: [] };

    const suma = {};
    data.forEach(m => {
      const k = `${m.persona}||${m.bolsillo}`;
      suma[k] = (suma[k] || 0) + Number(m.delta);
    });

    const diferencias = [];
    Object.entries(State.cajas).forEach(([persona, bolsillos]) => {
      Object.entries(bolsillos).forEach(([bolsillo, saldo]) => {
        const s = suma[`${persona}||${bolsillo}`] || 0;
        const dif = Number(saldo) - s;
        if (Math.abs(dif) > 0.01) diferencias.push({ persona, bolsillo, saldo: Number(saldo), suma: s, dif });
      });
    });
    diferencias.sort((a, b) => Math.abs(b.dif) - Math.abs(a.dif));
    return { ok: diferencias.length === 0, sinLibro: false, diferencias };
  },

  // Movimientos del libro, con filtros. `desde` y `hasta` son fechas locales
  // en formato AAAA-MM-DD; `hasta` se toma inclusive (hasta las 23:59:59).
  async movimientosCaja({ persona, bolsillo, tipo, desde, hasta, limite = 500 } = {}) {
    // Las marcas 'clave_cancelada' son internas (cierran una duda de red), no movimientos de plata.
    let q = supa.from('caja_ledger').select('*').neq('tipo', 'clave_cancelada').order('creado_en', { ascending: false }).limit(limite);
    if (persona)  q = q.eq('persona', persona);
    if (bolsillo) q = q.eq('bolsillo', bolsillo);
    if (tipo)     q = q.eq('tipo', tipo);
    if (desde) {
      const [a, m, d] = desde.split('-').map(Number);
      q = q.gte('creado_en', new Date(a, m - 1, d, 0, 0, 0).toISOString());
    }
    if (hasta) {
      const [a, m, d] = hasta.split('-').map(Number);
      q = q.lte('creado_en', new Date(a, m - 1, d, 23, 59, 59, 999).toISOString());
    }
    const { data, error } = await q;
    if (error) { console.error('No se pudo leer el libro de caja:', error); return []; }
    return data || [];
  },

  // Vincula un renglón de venta cargado a mano con la fila de stock real que
  // llegó después. Devuelve true solo si la base confirmó el cambio.
  async vincularItemVentaAStock(itemId, { stockId, imei, costoUSD, nombre }) {
    const row = { stock_id: stockId, imei: imei || null };
    if (costoUSD != null) row.costo_usd = costoUSD;
    if (nombre) row.nombre = nombre;
    // `.select('id')` + chequeo de filas: antes solo se miraba `error`, así que
    // devolvía `true` aunque el UPDATE no tocara NINGUNA fila (id inexistente o
    // RLS). Es el mismo bug que ya se había corregido en `actualizarPrecioStock`.
    const { data, error } = await supa.from('venta_items').update(row).eq('id', itemId).select('id');
    if (error) { console.error('No se pudo vincular el item de venta al stock:', error); return false; }
    return Array.isArray(data) && data.length === 1;
  },

  async actualizarNotasStock(stockId, notas) {
    await supa.from('stock').update({ notas }).eq('id', stockId);
  },

  // Baja lógica: no borra la fila para no romper el vínculo con venta_items,
  // pero la saca del inventario disponible y del selector de ventas.
  async darDeBajaProductoStock(stockId, motivo) {
    const { data } = await supa.from('stock').select('notas').eq('id', stockId).maybeSingle();
    const notas = [(data?.notas || '').trim(), motivo].filter(Boolean).join(' · ');
    const { error } = await supa.from('stock')
      .update({ estado_inventario: 'eliminado', cantidad: 0, imeis: [], notas })
      .eq('id', stockId);
    if (error) { console.error('No se pudo dar de baja el producto del stock:', error); return false; }
    return true;
  },

  // Busca el equipo que entró como trade-in de una venta (para poder revertirlo
  // al anularla, incluso después de recargar la página).
  async buscarStockTradeInDeVenta(ventaId) {
    const { data } = await supa.from('stock')
      .select('id')
      .eq('proveedor', 'Trade-In')
      .ilike('notas', `%Trade-in de venta #${ventaId}%`)
      .eq('estado_inventario', 'disponible');
    return (data || []).map(r => r.id);
  },

  async cancelarDeudaDeVenta(ventaId) {
    const { data, error } = await supa.from('deudas_manuales')
      .delete().eq('concepto', String(ventaId)).select('id');
    if (error) { console.error('No se pudo cancelar la deuda de la venta:', error); return null; }
    return (data || []).map(r => r.id);
  },

  async crearVenta(draft, estado) {
    const ventaBase = {
      cliente: draft.cliente, vendedor_id: this.personaId(draft.vendedor) || null, estado,
      cliente_dni: draft.clienteDni || null, cliente_tel: draft.clienteTel || null,
    };
    const ventaFull = {
      ...ventaBase,
      trade_in_modelo: draft.tradeIn?.modelo || null, trade_in_valor: draft.tradeIn?.valor || 0,
      trade_in_data: draft.tradeIn ? draft.tradeIn : null,
      cliente_email: draft.clienteEmail || null,
      tipo_venta: draft.tipoVenta || 'minorista', comision_vendedor: draft.comisionVendedor || 0,
      fecha_venta: draft.fechaVenta || null
    };
    let { data: ventaRow, error } = await supa.from('ventas').insert(ventaFull).select().single();
    if (error) {
      // Fallback: intentar solo con columnas base si alguna columna nueva no existe aún
      console.warn('crearVenta full insert falló, reintentando con base:', error.message);
      const res2 = await supa.from('ventas').insert(ventaBase).select().single();
      ventaRow = res2.data;
      if (res2.error || !ventaRow) { console.error(res2.error); return null; }
    }
    if (!ventaRow) return null;

    const itemsToInsert = draft.items.map(it => ({
      venta_id: ventaRow.id, stock_id: it.stockId || null, imei: it.imei || null,
      nombre: it.nombre, costo_usd: it.costo || 0, precio_usd: it.precio,
      es_regalo: !!it.regalo,
      garantia_id: it.garantiaId || null, garantia_dias: it.garantiaDias || null,
      garantia_inicio: it.garantiaInicio || null, garantia_fin: it.garantiaFin || null,
    }));
    if (itemsToInsert.length) {
      const { error: itemsErr } = await supa.from('venta_items').insert(itemsToInsert);
      if (itemsErr) {
        // Fallback: reintentar sin las columnas de garantía si la migración
        // todavía no se corrió (ver garantia_venta_items_migration.sql)
        const sinGarantia = itemsToInsert.map(({ garantia_id, garantia_dias, garantia_inicio, garantia_fin, ...rest }) => rest);
        const { error: err2 } = await supa.from('venta_items').insert(sinGarantia);
        if (err2) {
          // Fallback final: reintentar sin es_regalo tampoco, si esa columna no existe
          const itemsFallback = sinGarantia.map(({ es_regalo, ...rest }) => rest);
          const { error: err3 } = await supa.from('venta_items').insert(itemsFallback);
          if (err3) {
            // Una venta sin sus ítems no sirve: se borra la cabecera y se informa
            // el fallo, así quien llama devuelve la plata cobrada (antes devolvía
            // el id igual y la venta quedaba "guardada" sin nada adentro).
            console.error('No se pudieron guardar los ítems de la venta:', err3);
            await this._borrarVentaParcial(ventaRow.id);
            return null;
          }
        }
      }
    }

    const pagosToInsert = draft.pagos.map(p => ({
      venta_id: ventaRow.id, persona_id: this.personaId(p.persona), bolsillo: p.bolsillo, monto: p.monto,
      es_tarjeta: !!p.esTarjeta, diferencial_ars: p.diferencialArs || 0,
      cotizacion_diferencial: p.bolsillo?.startsWith('ARS') ? (p.cotizacionDiferencial || State.refBlue) : null,
      ...this._camposColegio(p)
    }));
    if (pagosToInsert.length) {
      const { data: pagosInserted, error: pagosErr } = await supa.from('venta_pagos').insert(pagosToInsert).select();
      if (pagosErr || !pagosInserted || pagosInserted.length !== pagosToInsert.length) {
        // Sin sus pagos la venta no refleja lo cobrado: al recargar quedaría "sin
        // pagos" mientras la caja ya los recibió (y cobrar de nuevo los duplicaba).
        // Se borra la venta completa (cascada) y se informa el fallo.
        console.error('No se pudieron guardar los pagos de la venta:', pagosErr);
        await this._borrarVentaParcial(ventaRow.id);
        return null;
      }
      draft.pagos.forEach((p, i) => { if (pagosInserted[i]) p.id = pagosInserted[i].id; });
    }

    return ventaRow.id;
  },

  // Borra una venta que quedó a medias. Si el borrado también falla, avisa con el
  // número: esa venta quedó en la base sin todos sus ítems o cobros.
  async _borrarVentaParcial(ventaId) {
    const { error } = await supa.from('ventas').delete().eq('id', ventaId);
    if (!error) return true;
    console.error('No se pudo borrar la venta a medias:', error);
    if (typeof toast === 'function') {
      toast(`⚠️ ATENCIÓN: la venta #${ventaId} quedó a medias en la base (sin todos sus ítems o cobros) y no se pudo borrar. La plata y el stock de este intento se devuelven solos: NO la anules desde Ventas (lo devolvería dos veces). Avisá para borrarla directo de la base.`);
    }
    return false;
  },

  async agregarNotaVenta(ventaId, texto) {
    const usuarioNombre = Auth.usuario?.nombre || Auth.usuario?.email || '';
    const { data } = await supa.from('venta_notas').insert({ venta_id: ventaId, texto, usuario_nombre: usuarioNombre }).select().single();
    return data;
  },
  async cargarNotasVenta(ventaId) {
    const { data } = await supa.from('venta_notas').select('*').eq('venta_id', ventaId).order('creado_en', { ascending: true });
    return data || [];
  },
  async actualizarComisionVenta(ventaId, comision) {
    await supa.from('ventas').update({ comision_vendedor: comision }).eq('id', ventaId);
  },

  async anularVenta(ventaId) {
    const { data, error } = await supa.from('ventas').delete().eq('id', ventaId).select('id'); // borra en cascada items y pagos
    if (error) { console.error('No se pudo borrar la venta:', error); return false; }
    // Si no borró ninguna fila, otra pestaña ya la anuló: quien llama NO debe
    // volver a reponer stock (se repondría dos veces).
    return (data && data.length) ? true : 'ya_borrada';
  },

  // Columnas del cobro vía Colegio de Ingenieros: SOLO viajan si el pago es del Colegio, así los demás cobros siguen funcionando aunque el script 40 todavía no se haya corrido.
  _camposColegio(p) {
    if (!p || !p.esColegio) return {};
    return { es_colegio: true, comision_pct: p.comisionPct, comision_usd: p.comisionUsd, neto_caja: p.netoCaja };
  },
  async guardarColegioComision(ars, usd) {
    const { error } = await supa.from('configuracion').upsert({ clave: 'colegio_comision', valor: JSON.stringify({ ars: Number(ars), usd: Number(usd) }) });
    if (error) { console.error('No se pudo guardar la comisión del Colegio:', error); return false; }
    State.colegioComision = { ars: Number(ars), usd: Number(usd) };
    return true;
  },

  // Guarda la cotización usada y devuelve el id del pago.
  // Sin la cotización, al revertir el cobro se usaba el blue del día de la
  // reversión y la caja quedaba descuadrada. Sin el id, el pago recién
  // agregado no se podía eliminar hasta recargar la página.
  async agregarPagoVenta(ventaId, pago) {
    const { data, error } = await supa.from('venta_pagos').insert({
      venta_id: ventaId, persona_id: this.personaId(pago.persona),
      bolsillo: pago.bolsillo, monto: pago.monto,
      es_tarjeta: !!pago.esTarjeta, diferencial_ars: pago.diferencialArs || 0,
      cotizacion_diferencial: pago.bolsillo?.startsWith('ARS')
        ? (pago.cotizacionDiferencial || State.refBlue) : null,
      ...this._camposColegio(pago)
    }).select().single();
    if (error) { console.error('No se pudo guardar el pago:', error); return null; }
    return data?.id || null;
  },

  async eliminarPagoVenta(pagoId) {
    const { error } = await supa.from('venta_pagos').delete().eq('id', pagoId);
    return !error;
  },

  async actualizarEstadoVenta(ventaId, estado) {
    await supa.from('ventas').update({ estado }).eq('id', ventaId);
  },

  // Devuelve el link de seguimiento que la base genera al crear la reparación (o null si no se pudo leer): la pantalla lo
  // necesita ya, sin esperar a recargar.
  async crearReparacion(o) {
    const { data } = await supa.from('reparaciones').insert({
      id: o.id, cliente: o.cliente, telefono: o.tel, equipo: o.equipo, falla: o.falla,
      clave_desbloqueo: o.clave, estado: o.estado, diagnostico: o.diagnostico,
      presupuesto_aprobado: o.presupuestoAprobado, tecnico: o.tecnico,
      custodio_id: this.personaId(o.custodio) || null, costo_mano_obra: o.costoMO,
      precio_final: o.precioFinal, notas: o.notas, equipo_devuelto: o.equipoDevuelto,
      condicion_ingreso: o.condicionIngreso || {},
    }).select('token_seguimiento').single();
    return data?.token_seguimiento || null;
  },
  async actualizarReparacion(o) {
    const { error } = await supa.from('reparaciones').update({
      cliente: o.cliente, telefono: o.tel, equipo: o.equipo, falla: o.falla,
      clave_desbloqueo: o.clave, tecnico: o.tecnico,
      estado: o.estado, diagnostico: o.diagnostico, presupuesto_aprobado: o.presupuestoAprobado,
      custodio_id: this.personaId(o.custodio) || null, costo_mano_obra: o.costoMO,
      precio_final: o.precioFinal, notas: o.notas, equipo_devuelto: o.equipoDevuelto,
      condicion_ingreso: o.condicionIngreso || {},
    }).eq('id', o.id);
    if (error) { console.error('No se pudo actualizar la reparación:', error); return false; }
    return true;
  },
  async agregarRepuestoReparacion(reparacionId, repuesto) {
    await supa.from('reparacion_repuestos').insert({
      reparacion_id: reparacionId, nombre: repuesto.nombre, costo_usd: repuesto.costo,
      de_stock: repuesto.fromStock, stock_id: repuesto.stockId || null
    });
  },
  async agregarPagoReparacion(reparacionId, pago) {
    const { data, error } = await supa.from('reparacion_pagos').insert({
      reparacion_id: reparacionId, persona_id: this.personaId(pago.persona), bolsillo: pago.bolsillo, monto: pago.monto
    }).select().single();
    if (error || !data) { console.error('No se pudo guardar el pago de la reparación:', error); return false; }
    // Devuelve el id del pago (truthy): identifica ese cobro para siempre y evita
    // que una clave de reversión se reutilice con un cobro nuevo.
    return data.id;
  },
  // `idsRepuestos` acota qué repuestos de stock se borran. Antes borraba TODOS
  // los de la orden, incluidos los que no se habían podido devolver: se perdía
  // el único rastro de qué quedaba pendiente y el reintento no devolvía nada.
  // `idsPagos` (opcional) acota qué pagos se borran: SOLO los que se revirtieron en esta pantalla. Sin él borraba todos los de la orden, también un cobro
  // que otra pestaña acababa de cargar y que nunca se devolvió a su caja.
  async limpiarMovimientosReparacion(reparacionId, idsRepuestos = null, idsPagos = null) {
    let qp = supa.from('reparacion_pagos').delete().eq('reparacion_id', reparacionId);
    if (Array.isArray(idsPagos)) qp = idsPagos.length ? qp.in('id', idsPagos) : null;
    const r1 = qp ? await qp : { error: null };
    let q = supa.from('reparacion_repuestos').delete().eq('reparacion_id', reparacionId).eq('de_stock', true);
    if (Array.isArray(idsRepuestos)) {
      if (!idsRepuestos.length) return !r1.error;   // nada confirmado: no se borra ninguno
      q = q.in('id', idsRepuestos);
    }
    const r2 = await q;
    if (r1.error || r2.error) { console.error('No se pudieron limpiar los movimientos de la reparación:', r1.error || r2.error); return false; }
    return true;
  },

  // Borra la orden en la base con UNA llamada atómica (script 41, reparacion_borrar): la base bloquea la orden, comprueba que no queden pagos ni
  // repuestos de stock y recién entonces borra la orden y lo que cuelga. No toca cajas ni stock. Devuelve { ok:true } o { error: CÓDIGO }.
  async eliminarReparacion(reparacionId) {
    try {
      const { data, error } = await supa.rpc('reparacion_borrar', { p_id: String(reparacionId) });
      if (error) {
        const m = String(error.message || error.details || '');
        const cod = ['TIENE_MOVIMIENTOS', 'CAJA_CON_COBRO', 'ORDEN_INEXISTENTE', 'no autorizado'].find(c => m.includes(c));
        if (!cod) console.error('No se pudo borrar la reparación:', error);
        return { error: cod || 'DESCONOCIDO', detalle: String(error.details || '') };
      }
      return data && data.ok === true ? { ok: true } : { error: 'DESCONOCIDO' };
    } catch (e) { console.error('No se pudo borrar la reparación:', e); return { error: 'DESCONOCIDO' }; }
  },

  // ── Devolución de repuestos al cancelar una reparación ──────────────
  // Tres estados en `reparacion_repuestos.devolucion_estado`:
  //   'pendiente'  hay que devolverlo, y está CONFIRMADO que no se devolvió
  //   'incierto'   se intentó y no se sabe si se escribió -> NUNCA se reintenta solo
  //   'devuelto'   devolución confirmada
  //   NULL         sin devolución pendiente (reparación activa, o dato histórico)

  // Marca 'pendiente' los repuestos de stock de una orden que se empieza a
  // cancelar. Es el único lugar que pone 'pendiente'. Solo toca los que están
  // en NULL: no pisa un 'incierto' ni un 'devuelto' de un intento anterior.
  async marcarRepuestosPendientes(reparacionId) {
    const { error } = await supa.from('reparacion_repuestos')
      .update({ devolucion_estado: 'pendiente' })
      .eq('reparacion_id', reparacionId).eq('de_stock', true).is('devolucion_estado', null);
    if (error) { console.error('No se pudo marcar los repuestos como pendientes:', error); return false; }
    return true;
  },

  // RECLAMO: pasa 'pendiente' -> 'incierto' ANTES de tocar el stock. Solo quien
  // confirme que modificó la fila llama a la RPC. Cierra la ventana en la que,
  // si se corta entre reponer y anotarlo, el próximo intento devolvía dos veces.
  async reclamarDevolucionRepuesto(repuestoId) {
    const { data, error } = await supa.from('reparacion_repuestos')
      .update({ devolucion_estado: 'incierto' })
      .eq('id', repuestoId).eq('devolucion_estado', 'pendiente').select('id');
    if (error) { console.error('No se pudo reclamar la devolución:', error); return false; }
    return Array.isArray(data) && data.length === 1;
  },

  async marcarDevolucionRepuesto(repuestoId, estado) {
    const { data, error } = await supa.from('reparacion_repuestos')
      .update({ devolucion_estado: estado }).eq('id', repuestoId).select('id');
    if (error) { console.error('No se pudo marcar la devolución:', error); return false; }
    return Array.isArray(data) && data.length === 1;
  },

  async getSeguimientoComentarios(reparacionId) {
    const { data } = await supa.from('seguimiento_comentarios')
      .select('*').eq('reparacion_id', reparacionId).order('creado_en', { ascending: true });
    return data || [];
  },
  async addSeguimientoComentario(reparacionId, texto, autor, esTecnico) {
    await supa.from('seguimiento_comentarios').insert({
      reparacion_id: reparacionId, texto, autor, es_tecnico: esTecnico
    });
  },

  async crearGasto(g) {
    const { data, error } = await supa.from('gastos').insert({
      motivo: g.motivo, categoria_id: g.cat, responsable_id: this.personaId(g.responsable),
      persona_caja_id: this.personaId(g.persona), bolsillo: g.bolsillo, moneda: g.moneda,
      monto: g.monto, estado: g.estado,
      es_fijo: !!g.esFijo, mes_cierre: g.mesCierre || null,
      es_sueldo_socio: !!g.esSueldoSocio, socio_nombre: g.socioNombre || null,
      cotizacion_usada: g.moneda === 'ARS' ? (g.cotizacionUsada || State.refBlue) : null
    }).select().single();
    return data?.id;
  },

  async subirComprobanteGasto(gastoId, file) {
    const ext = file.name.split('.').pop();
    const path = `gastos/${gastoId}_${Date.now()}.${ext}`;
    const { error } = await supa.storage.from('comprobantes').upload(path, file, { upsert: true });
    if (error) throw error;
    await supa.from('gastos').update({ comprobante_url: path }).eq('id', gastoId);
    return path;
  },

  async getComprobanteUrl(path) {
    const { data } = await supa.storage.from('comprobantes').createSignedUrl(path, 3600);
    return data?.signedUrl || null;
  },

  async actualizarEstadoGasto(gastoId, estado) {
    await supa.from('gastos').update({ estado }).eq('id', gastoId);
  },

  async eliminarGasto(gastoId) {
    const { error } = await supa.from('gastos').delete().eq('id', gastoId);
    if (error) { console.error('No se pudo borrar de gastos:', error); return false; }
    return true;
  },

  // ===== GASTOS FIJOS (plantilla) =====
  async agregarGastoFijo(motivo, cat, montoSugerido, moneda) {
    const orden = (State.gastosFijosPlantilla?.length || 0) + 1;
    const { data } = await supa.from('gastos_fijos_plantilla').insert({
      motivo, categoria_id: cat || null, monto_sugerido: montoSugerido || 0, moneda: moneda || 'ARS', orden
    }).select().single();
    return data;
  },
  async editarGastoFijo(id, cambios) {
    const row = {};
    if (cambios.motivo !== undefined) row.motivo = cambios.motivo;
    if (cambios.montoSugerido !== undefined) row.monto_sugerido = cambios.montoSugerido;
    if (cambios.moneda !== undefined) row.moneda = cambios.moneda;
    if (cambios.activo !== undefined) row.activo = cambios.activo;
    await supa.from('gastos_fijos_plantilla').update(row).eq('id', id);
  },
  async borrarGastoFijo(id) {
    await supa.from('gastos_fijos_plantilla').delete().eq('id', id);
  },

  // ===== CIERRES MENSUALES =====
  async guardarCierreMensual(mes, totalIngresos, totalGastos, balance, reparto) {
    const { data, error } = await supa.from('cierres_mensuales')
      .upsert({ mes, total_ingresos: totalIngresos, total_gastos: totalGastos, balance, reparto, cerrado_por: Auth.usuario?.nombre || Auth.usuario?.email || '' }, { onConflict: 'mes' })
      .select().single();
    return { data, error };
  },

  // ===== PROVEEDORES =====

  async guardarProveedor(id, data) {
    if (id) {
      await supa.from('proveedores').update({ nombre: data.nombre, contacto: data.contacto, telefono: data.telefono, email: data.email, notas: data.notas }).eq('id', id);
      const p = State.proveedores.find(x => x.id === id);
      if (p) Object.assign(p, data);
    } else {
      const { data: row } = await supa.from('proveedores').insert({ nombre: data.nombre, contacto: data.contacto, telefono: data.telefono, email: data.email, notas: data.notas, activo: true }).select().single();
      if (row) State.proveedores.unshift({ id: row.id, activo: true, ...data });
    }
  },

  async borrarProveedorDB(id) {
    await supa.from('proveedores').update({ activo: false }).eq('id', id);
    const idx = State.proveedores.findIndex(p => p.id === id);
    if (idx >= 0) State.proveedores.splice(idx, 1);
  },

  async crearLote(lote, items) {
    const { data: row } = await supa.from('lotes_compra').insert({
      proveedor_id: lote.proveedorId, nombre: lote.nombre || '', fecha_orden: lote.fechaOrden,
      fecha_llegada_esperada: lote.fechaLlegadaEsperada || null, notas: lote.notas || '', estado: 'programado',
    }).select().single();
    const loteObj = { id: row.id, proveedorId: row.proveedor_id, nombre: row.nombre, fechaOrden: row.fecha_orden, fechaLlegadaEsperada: row.fecha_llegada_esperada || '', fechaRecepcion: '', estado: 'programado', notas: row.notas };
    State.lotesCompra.unshift(loteObj);
    if (items?.length) {
      const rows = items.map(i => ({
        lote_id: row.id, nombre: i.nombre, cat: i.cat || 'iphone',
        modelo: i.modelo || i.nombre || '', storage: i.storage || '', color: i.color || '',
        cantidad: i.cantidad || 1, precio_usd: i.precioUsd || 0, grado: i.grado || '',
        estado_producto: i.estadoProducto || 'Nuevo / Sellado',
      }));
      let { data: itemRows, error } = await supa.from('lote_items').insert(rows).select();
      if (error && this._esErrorDeColumnaFaltante(error)) {
        // La columna estado_producto es nueva (ver lote_items_estado_migration.sql).
        // Si todavía no se corrió la migración, el lote se crea igual sin ese dato.
        console.warn('lote_items sin columna estado_producto, se guarda sin ella:', error.message);
        const res2 = await supa.from('lote_items').insert(rows.map(({ estado_producto, ...r }) => r)).select();
        itemRows = res2.data; error = res2.error;
      }
      if (error) console.error('No se pudieron guardar los items del lote:', error);
      (itemRows || []).forEach(i => State.loteItems.push({ id: i.id, loteId: i.lote_id, nombre: i.nombre, cat: i.cat, modelo: i.modelo, storage: i.storage, color: i.color, cantidad: Number(i.cantidad), precioUsd: Number(i.precio_usd), grado: i.grado || '', estadoProducto: i.estado_producto || 'Nuevo / Sellado', notas: i.notas || '' }));
    }
    return loteObj;
  },

  // ¿Existen en la base las columnas de la conversión con sobrante (script 14)? true / false / null
  // (null = no se pudo saber: red, permisos). Solo se recuerda el true; un false se vuelve a mirar
  // (Franco puede correr el script sin recargar la página).
  async columnasConversionListas() {
    if (this._colsConversion === true) return true;
    try {
      const { error } = await supa.from('lote_pagos').select('usdt_lote,comision_lote_usd').limit(1);
      if (!error) { this._colsConversion = true; return true; }
      return this._esErrorDeColumnaFaltante(error) ? false : null;
    } catch (e) { return null; }
  },

  async guardarLotePago(loteId, p) {
    const conLote = p.usdtLote != null && p.comisionLoteUsd != null;   // las dos o ninguna (la base lo exige)
    const { data: row } = await supa.from('lote_pagos').insert({
      lote_id: loteId, tipo: p.tipo, monto_usd: p.montoUsd, monto_usdt: p.montoUsdt || 0,
      comision_pct: p.comisionPct || 0, comision_usd: p.comisionUsd || 0,
      ...(conLote ? { usdt_lote: p.usdtLote, comision_lote_usd: p.comisionLoteUsd } : {}),
      moneda: p.moneda || 'USD', persona: p.persona || '', bolsillo: p.bolsillo || '',
      persona_dest: p.personaDest || '', bolsillo_dest: p.bolsilloDestino || '',
      fecha: p.fecha || new Date().toISOString().slice(0, 10), notas: p.notas || '',
    }).select().single();
    if (!row) return false;
    State.lotePagos.push({ id: row.id, loteId, tipo: p.tipo, montoUsd: Number(p.montoUsd), montoUsdt: Number(p.montoUsdt || 0), comisionPct: Number(p.comisionPct || 0), comisionUsd: Number(p.comisionUsd || 0), usdtLote: conLote ? Number(p.usdtLote) : null, comisionLoteUsd: conLote ? Number(p.comisionLoteUsd) : null, moneda: p.moneda || 'USD', persona: p.persona || '', bolsillo: p.bolsillo || '', personaDest: p.personaDest || '', bolsilloDestino: p.bolsilloDestino || '', fecha: p.fecha || '', notas: p.notas || '' });
    return true;
  },

  async eliminarLotePago(pagoId) {
    const { error } = await supa.from('lote_pagos').delete().eq('id', pagoId);
    if (!error) State.lotePagos = State.lotePagos.filter(p => p.id !== pagoId);
    return !error;
  },

  async crearProveedorCredito(c) {
    const { data: row, error } = await supa.from('proveedor_creditos').insert({
      proveedor_id: c.proveedorId, tipo: c.tipo, monto_usd: c.montoUsd,
      lote_id: c.loteId || null, fecha: c.fecha || new Date().toISOString().slice(0, 10),
      notas: c.notas || '',
    }).select().single();
    if (error || !row) return null;
    const obj = { id: row.id, proveedorId: row.proveedor_id, tipo: row.tipo, montoUsd: Number(row.monto_usd), loteId: row.lote_id, fecha: row.fecha || '', notas: row.notas || '' };
    State.proveedorCreditos.push(obj);
    return obj;
  },

  async eliminarProveedorCredito(id) {
    const { error } = await supa.from('proveedor_creditos').delete().eq('id', id);
    if (!error) State.proveedorCreditos = State.proveedorCreditos.filter(c => c.id !== id);
    return !error;
  },

  async actualizarEstadoLote(loteId, estado, fechaRecepcion) {
    const upd = { estado };
    if (fechaRecepcion) upd.fecha_recepcion = fechaRecepcion;
    const { error } = await supa.from('lotes_compra').update(upd).eq('id', loteId);
    if (error) { console.error('No se pudo cambiar el estado del lote:', error); return false; }
    const l = State.lotesCompra.find(x => x.id === loteId);
    if (l) { l.estado = estado; if (fechaRecepcion) l.fechaRecepcion = fechaRecepcion; }
    return true;
  },

  async actualizarLogisticaItem(itemId, logisticaManual) {
    const val = logisticaManual == null ? null : Number(logisticaManual);
    await supa.from('lote_items').update({ logistica_manual: val }).eq('id', itemId);
    const item = State.loteItems.find(i => i.id === itemId);
    if (item) item.logisticaManual = val;
  },

  async actualizarUnidadesItem(itemId, unidades) {
    await supa.from('lote_items').update({ unidades: JSON.stringify(unidades) }).eq('id', itemId);
    const item = State.loteItems.find(i => i.id === itemId);
    if (item) item.unidades = unidades;
  },

  async actualizarLoteItem(itemId, cantidad, precioUsd) {
    const { error } = await supa.from('lote_items').update({ cantidad, precio_usd: precioUsd }).eq('id', itemId);
    if (!error) {
      const item = State.loteItems.find(i => i.id === itemId);
      if (item) { item.cantidad = cantidad; item.precioUsd = precioUsd; }
    }
    return !error;
  },

  async eliminarLoteItem(itemId) {
    const { error } = await supa.from('lote_items').delete().eq('id', itemId);
    if (!error) State.loteItems = State.loteItems.filter(i => i.id !== itemId);
    return !error;
  },

  async eliminarLote(loteId) {
    await supa.from('lote_pagos').delete().eq('lote_id', loteId);
    await supa.from('lote_items').delete().eq('lote_id', loteId);
    const { error } = await supa.from('lotes_compra').delete().eq('id', loteId);
    if (!error) {
      State.lotesCompra = State.lotesCompra.filter(l => l.id !== loteId);
      State.loteItems = State.loteItems.filter(i => i.loteId !== loteId);
      State.lotePagos = State.lotePagos.filter(p => p.loteId !== loteId);
    }
    return !error;
  },

  async crearCambio(c) {
    const row = {
      tipo: c.tipo, entrega: c.entrega, recibe: c.recibe, cotizacion: c.cotiz,
      origen_persona_id: this.personaId(c.origenP), origen_bolsillo: c.origenB,
      destino_persona_id: this.personaId(c.destinoP), destino_bolsillo: c.destinoB
    };
    if (c.cotizRef) row.cotiz_ref = c.cotizRef;
    if (c.vieneDeVenta) row.viene_de_venta = true;
    const { data } = await supa.from('cambios').insert(row).select().single();
    return data?.id;
  },

  async eliminarCambio(cambioId) {
    const { error } = await supa.from('cambios').delete().eq('id', cambioId);
    if (error) { console.error('No se pudo borrar de cambios:', error); return false; }
    return true;
  },

  async agregarPersona(nombre) {
    const { data } = await supa.from('personas').insert({ nombre }).select().single();
    if (data) {
      this.personasMap[nombre] = data.id;
      this.personasIdToNombre[data.id] = nombre;
      const bolsillos = ['ARS cash', 'ARS transferencia', 'USD cash', 'USD transferencia', 'USDT'];
      await supa.from('cajas').insert(bolsillos.map(b => ({ persona_id: data.id, bolsillo: b, saldo: 0 })));
    }
  },

  async renombrarPersona(nombreViejo, nombreNuevo) {
    const pid = this.personaId(nombreViejo);
    if (!pid) return { error: 'No se encontró la persona' };
    const { error } = await supa.from('personas').update({ nombre: nombreNuevo }).eq('id', pid);
    if (!error) {
      delete this.personasMap[nombreViejo];
      this.personasMap[nombreNuevo] = pid;
      this.personasIdToNombre[pid] = nombreNuevo;
    }
    return { error };
  },

  async borrarPersona(nombre) {
    const pid = this.personaId(nombre);
    if (!pid) return { error: 'No se encontró la persona' };

    // Borrar cajas explícitamente (por si no hay ON DELETE CASCADE)
    await supa.from('cajas').delete().eq('persona_id', pid);

    // Desvincular ventas, gastos, reparaciones y cambios que referencian esta persona
    await supa.from('ventas').update({ vendedor_id: null }).eq('vendedor_id', pid);
    await supa.from('gastos').update({ responsable_id: null }).eq('responsable_id', pid);
    await supa.from('gastos').update({ persona_caja_id: null }).eq('persona_caja_id', pid);
    await supa.from('reparaciones').update({ custodio_id: null }).eq('custodio_id', pid);
    await supa.from('cambios').update({ origen_persona_id: null }).eq('origen_persona_id', pid);
    await supa.from('cambios').update({ destino_persona_id: null }).eq('destino_persona_id', pid);

    const { error } = await supa.from('personas').delete().eq('id', pid);
    if (error) console.error('Error al borrar persona:', error);
    if (!error) {
      delete this.personasMap[nombre];
      delete this.personasIdToNombre[pid];
    }
    return { error };
  },

  async agregarGarantia(nombre, dias, color, tipo) {
    let { data, error } = await supa.from('garantias').insert({ nombre, dias, color, tipo: tipo || null }).select().single();
    if (error) {
      // Fallback si todavía no se corrió la migración que agrega `tipo`.
      console.warn('agregarGarantia con tipo falló, reintentando sin tipo:', error.message);
      ({ data } = await supa.from('garantias').insert({ nombre, dias, color }).select().single());
    }
    return data;
  },
  async editarGarantia(id, patch) {
    const { error } = await supa.from('garantias').update(patch).eq('id', id);
    if (error && 'tipo' in patch) {
      // Fallback si todavía no se corrió la migración que agrega `tipo`.
      const { tipo, ...sinTipo } = patch;
      console.warn('editarGarantia con tipo falló, reintentando sin tipo:', error.message);
      await supa.from('garantias').update(sinTipo).eq('id', id);
    }
  },
  async borrarGarantia(id) { await supa.from('garantias').delete().eq('id', id); },

  async agregarCategoriaGasto(nombre, color) {
    const { data } = await supa.from('categorias_gasto').insert({ nombre, color }).select().single();
    return data;
  },
  async editarCategoriaGasto(id, cambios) { await supa.from('categorias_gasto').update(cambios).eq('id', id); },
  async borrarCategoriaGasto(id) { await supa.from('categorias_gasto').delete().eq('id', id); },

  // ===== INVERSORES =====
  async crearInversor(data) {
    const { data: row } = await supa.from('inversores').insert({
      nombre: data.nombre, contacto: data.contacto || '', tipo: data.tipo,
      capital_inicial_usd: data.capitalInicialUSD, porcentaje: data.porcentaje || 0,
      cuota_mensual_usd: data.cuotaMensualUSD || 0, activo: data.activo, notas: data.notas || '',
    }).select().single();
    return row;
  },
  async actualizarInversor(id, data) {
    await supa.from('inversores').update({
      nombre: data.nombre, contacto: data.contacto || '', tipo: data.tipo,
      capital_inicial_usd: data.capitalInicialUSD, porcentaje: data.porcentaje || 0,
      cuota_mensual_usd: data.cuotaMensualUSD || 0, activo: data.activo, notas: data.notas || '',
    }).eq('id', id);
  },
  async crearPagoInversor(pago) {
    const { data: row } = await supa.from('inversor_pagos').insert({
      inversor_id: pago.inversorId, monto_usd: pago.montoUSD,
      fecha: pago.fecha, concepto: pago.concepto || '', mes_referencia: pago.mesReferencia || '',
    }).select().single();
    return row;
  },

  // ===== ACTIVOS FIJOS =====
  async crearActivoFijo(data) {
    const { data: row } = await supa.from('activos_fijos').insert({
      nombre: data.nombre, valor_usd: data.valorUSD, categoria: data.categoria || 'mobiliario',
      fecha_compra: data.fechaCompra || null, notas: data.notas || '',
    }).select().single();
    return row;
  },
  async actualizarActivoFijo(id, data) {
    await supa.from('activos_fijos').update({
      nombre: data.nombre, valor_usd: data.valorUSD, categoria: data.categoria || 'mobiliario',
      fecha_compra: data.fechaCompra || null, notas: data.notas || '',
    }).eq('id', id);
  },
  async eliminarActivoFijo(id) {
    const { error } = await supa.from('activos_fijos').delete().eq('id', id);
    if (error) { console.error('No se pudo borrar el activo fijo:', error); return false; }
    return true;
  },

  // ===== TURNOS =====
  async crearTurnoSlot(slot) {
    const { data } = await supa.from('turnos_slots').insert({
      fecha: slot.fecha, hora_inicio: slot.horaInicio, hora_fin: slot.horaFin,
      encargado: slot.encargado || '', disponible: true,
    }).select().single();
    if (data) State.turnosSlots.push({ id: data.id, fecha: data.fecha, horaInicio: data.hora_inicio, horaFin: data.hora_fin, encargado: data.encargado, disponible: data.disponible });
    return data;
  },

  async crearTurnoSlotsLote(slots) {
    const rows = slots.map(s => ({ fecha: s.fecha, hora_inicio: s.horaInicio, hora_fin: s.horaFin, encargado: s.encargado || '', disponible: true }));
    const { data } = await supa.from('turnos_slots').insert(rows).select();
    if (data) data.forEach(d => State.turnosSlots.push({ id: d.id, fecha: d.fecha, horaInicio: d.hora_inicio, horaFin: d.hora_fin, encargado: d.encargado, disponible: d.disponible }));
    return data;
  },

  async eliminarTurnoSlot(id) {
    await supa.from('turnos_slots').delete().eq('id', id);
    State.turnosSlots = State.turnosSlots.filter(s => s.id !== id);
  },

  async actualizarEstadoReserva(id, estado) {
    await supa.from('turnos_reservas').update({ estado }).eq('id', id);
    const r = State.turnosReservas.find(x => x.id === id);
    if (r) r.estado = estado;
  },

  async cancelarReserva(id) {
    const r = State.turnosReservas.find(x => x.id === id);
    await supa.from('turnos_reservas').update({ estado: 'cancelado' }).eq('id', id);
    if (r) {
      r.estado = 'cancelado';
      // Liberar el slot
      await supa.from('turnos_slots').update({ disponible: true }).eq('id', r.slotId);
      const s = State.turnosSlots.find(x => x.id === r.slotId);
      if (s) s.disponible = true;
    }
  },
};

// ============================================================
// AUTENTICACIÓN — login con Google y verificación de acceso
// ============================================================
const Auth = {
  usuario: null, // { email, nombre, avatarUrl }

  async iniciarSesionConGoogle() {
    const { error } = await supa.auth.signInWithOAuth({
      provider: 'google',
      // Vuelve a /login (el CRM), no al origin pelado: la raíz ahora es la
      // landing pública y la sesión se procesaría en la página equivocada.
      options: { redirectTo: window.location.origin + '/login' }
    });
    if (error) { console.error(error); alert('No se pudo iniciar el login con Google. Probá de nuevo.'); }
  },

  async cerrarSesion() {
    await supa.auth.signOut();
    // A la landing pública: cerrar sesión es salir del sistema, así que el
    // destino natural es la web de cara al cliente. Quedarse en /login deja
    // una pantalla de entrada sin contexto de que la sesión ya se cerró.
    window.location.href = '/';
  },

  async obtenerSesionActual() {
    const { data: { session } } = await supa.auth.getSession();
    return session;
  },

  async emailEstaAutorizado(email) {
    const { data, error } = await supa.from('usuarios_autorizados').select('*').eq('email', email).eq('activo', true).maybeSingle();
    if (error) { console.error(error); return null; }
    return data;
  },

  async listarUsuariosAutorizados() {
    const { data } = await supa.from('usuarios_autorizados').select('*').order('creado_en', { ascending: true });
    return data || [];
  },

  async agregarUsuarioAutorizado(email, nombre) {
    const { data, error } = await supa.from('usuarios_autorizados').insert({ email: email.toLowerCase().trim(), nombre }).select().single();
    return { data, error };
  },

  // La base (script 50) solo deja a un administrador, y nunca sobre sí mismo ni sobre otro administrador: si no lo
  // permite, no se afecta ninguna fila o vuelve un error. Las dos cosas se informan como error.
  async quitarUsuarioAutorizado(id) {
    const { data, error } = await supa.from('usuarios_autorizados').delete().eq('id', id).select('id');
    return { error: error || (!data || !data.length ? { message: 'NO_AUTORIZADO' } : null) };
  },

  async toggleUsuarioActivo(id, activo) {
    const { data, error } = await supa.from('usuarios_autorizados').update({ activo }).eq('id', id).select('id');
    return { error: error || (!data || !data.length ? { message: 'NO_AUTORIZADO' } : null) };
  },

  escucharCambiosDeSesion(callback) {
    supa.auth.onAuthStateChange((event, session) => callback(event, session));
  }
};

// ============================================================
// SINCRONIZACIÓN CON GOOGLE SHEETS — respaldo en tiempo real
// ============================================================
const SHEETS_URL = 'https://script.google.com/macros/s/AKfycbwT3jI6Jf81EAmRCgA9uRmDfyvYS6kVst9QaqcB6tdaVKCeqwlAnbnk-TBoeWGMLokG/exec';

const Sheets = {
  // Envía una fila a la pestaña indicada. No bloquea ni interrumpe la app
  // si falla — el respaldo es "best effort", la fuente de verdad sigue siendo Supabase.
  async enviar(pestana, fila) {
    const payload = JSON.stringify({ pestana, fila });
    try {
      const res = await fetch(SHEETS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: payload,
        redirect: 'follow'
      });
      const data = await res.json().catch(() => null);
      if (data && data.ok === true) return; // éxito confirmado
      console.warn('Sheets respondió sin confirmar éxito, reintentando en modo alternativo:', data);
    } catch (err) {
      console.warn('Primer intento de sincronizar con Sheets falló, reintentando en modo alternativo:', err);
    }
    // Reintento de respaldo: algunos navegadores bloquean la lectura de la respuesta
    // de Apps Script por la redirección a googleusercontent.com. Con no-cors el
    // envío igual llega al servidor aunque no podamos leer la confirmación.
    try {
      await fetch(SHEETS_URL, {
        method: 'POST', mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: payload
      });
    } catch (err2) {
      console.warn('No se pudo sincronizar con Google Sheets (no afecta el guardado real):', err2);
    }
  },

  venta(v, totalUSD, costoUSD) {
    this.enviar('Ventas', [
      v.fecha || 'Hoy', v.id, v.cliente, v.vendedor || '',
      (v.items && v.items[0] ? v.items[0].nombre : ''), totalUSD, costoUSD, v.estado
    ]);
  },
  stock(p) {
    this.enviar('Stock', [
      'Hoy', p.nombre, p.cat, p.proveedor || '', p.custodio || '',
      p.costoUSD, p.cotiz ? (p.precioARS / p.cotiz).toFixed(2) : '',
      p.imeis ? p.imeis.length : (p.cantidad || 0), p.notas || ''
    ]);
  },
  reparacion(o) {
    this.enviar('Reparaciones', [
      o.fechaIngreso || 'Hoy', o.id, o.cliente, o.equipo, o.falla || '',
      o.estado, o.tecnico || '', o.costoMO, o.precioFinal
    ]);
  },
  gasto(g, categoriaNombre) {
    this.enviar('Gastos', [
      g.fecha || 'Hoy', g.motivo, categoriaNombre || '', g.responsable, g.caja, g.moneda, g.monto, g.estado
    ]);
  },
  cambio(c) {
    this.enviar('Cueva', [
      'Hoy', c.tipo, c.entrega, c.recibe, c.cotiz, c.origenP, c.origenB, c.destinoP, c.destinoB
    ]);
  },
  caja(persona, bolsillo, nuevoSaldo) {
    this.enviar('Cajas', ['Hoy', persona, bolsillo, nuevoSaldo]);
  }
};


window.supa = supa;
window.DB = DB;
window.Auth = Auth;
window.SHEETS_URL = SHEETS_URL;
window.Sheets = Sheets;

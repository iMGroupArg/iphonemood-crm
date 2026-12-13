const Ventas = {
  step: 0,
  STEPS: ['Cliente', 'Trade-In', 'Ítems', 'Pagos', 'Confirm.'],
  draft: null,
  selectedStockIds: [],
  _selectedRegalo: {}, // id -> bool
  invMode: 'manual',
  manualCat: 'iphone',

  // Cuánto de un pago corresponde al precio de lista (sin el diferencial de tarjeta).
  // El diferencial es ganancia extra, no cubre el saldo de la venta en sí.
  montoSinDiferencial(p) {
    if (!p.esTarjeta) return p.monto;
    return Math.max(0, p.monto - (p.diferencialArs ? p.diferencialArs / (p.cotizacionDiferencial || State.refBlue) : 0));
  },

  periodoVentas: 'mes',
  periodoDesde: '', periodoHasta: '',
  periodoMes: '',
  // Mismo corte que movil.css (< 1024 px); sin movil.js cargado, el criterio de antes.
  isMobile() { return window.Movil ? Movil.activo() : window.innerWidth <= 768; },

  render() {
    const c = document.createElement('div');
    c.style.cssText = 'display:flex;flex-direction:column;flex:1;overflow:hidden;min-height:0';
    const mobile = this.isMobile();
    if (mobile) {
      // Misma estética que Inicio y Stock: chips de período, resumen azul, lista de tarjetas y botón "+".
      c.innerHTML = `
        <div class="m-chips m-vta-chips" id="ventas-periodo-tabs"></div>
        <div id="ventas-rango-libre" class="m-vta-rango" style="display:none">
          <input type="date" id="ventas-desde" aria-label="Desde"><span>a</span><input type="date" id="ventas-hasta" aria-label="Hasta">
          <button type="button" class="btn btn-primary" onclick="Ventas.aplicarRangoLibre()">Aplicar</button>
        </div>
        <div id="ventas-metricas" style="flex-shrink:0"></div>
        <div class="m-vta-lista" id="ventas-list-host"></div>
        <button type="button" class="m-fab" aria-label="Nueva venta" onclick="Ventas.openNew()"><i class="ti ti-plus"></i></button>
        <div id="venta-modal-host"></div>`;
      setTimeout(() => { this.renderPeriodoTabs(); this.renderMetricas(); this.renderList(); }, 0);
      return c;
    }
    c.className = 'e-pagina';
    c.innerHTML = `
      <div class="e-head">
        <h2><i class="ti ti-receipt"></i> Ventas</h2>
        <button class="btn btn-primary" onclick="Ventas.openNew()" title="Nueva venta (${Ventas.atajoNuevaVenta()})"><i class="ti ti-plus"></i> Nueva venta</button>
      </div>
      <div class="m-chips m-vta-chips" id="ventas-periodo-tabs"></div>
      <div id="ventas-rango-libre" class="m-vta-rango" style="display:none">
        <input type="date" id="ventas-desde" aria-label="Desde"><span>a</span><input type="date" id="ventas-hasta" aria-label="Hasta">
        <button type="button" class="btn btn-primary" onclick="Ventas.aplicarRangoLibre()">Aplicar</button>
      </div>
      <div id="ventas-metricas" style="flex-shrink:0"></div>
      <div class="e-tabla" id="ventas-list-host"></div>
      <div id="venta-modal-host"></div>
    `;
    setTimeout(() => { this.renderPeriodoTabs(); this.renderMetricas(); this.renderList(); }, 0);
    return c;
  },

  _nicho: '',   // filtro de rubro: la lista, las métricas y el export

  setNicho(n) { this._nicho = n; this.renderList(); this.renderMetricas(); },

  // Operaciones de cueva (ARS→USD) dentro del mismo período elegido en Ventas.
  // Se usa tanto en las métricas de pantalla como en el export, para que el
  // diferencial de tipo de cambio salga por el mismo criterio en los dos lados.
  // periodo interno -> descriptor que entiende State.cambiosEnPeriodo()
  _periodoParaCueva() {
    const map = { hoy: 'hoy', semana: 'semana', mes: 'mes', 'mes-especifico': 'mes-especifico', libre: 'libre' };
    return {
      tipo: map[this.periodoVentas] || 'todo',
      mes: this.periodoMes, desde: this.periodoDesde, hasta: this.periodoHasta,
    };
  },

  cambiosDelPeriodo() {
    return State.cambiosEnPeriodo(this._periodoParaCueva());
  },

  difCambioDelPeriodo() {
    return State.spreadCuevaDelPeriodo(this._periodoParaCueva()) / (State.refBlue || 1);
  },

  // Día (calendario LOCAL) de una venta como 'YYYY-MM-DD', o '' si no tiene fecha. Una sola definición para filtrar y ordenar:
  // antes «mes específico» miraba los 7 primeros caracteres de la fecha en UTC y una venta de las 21:00 del último día del mes caía
  // en el mes siguiente, mientras «este mes» usaba el día local.
  _diaLocal(v) {
    const f = v && v.fechaISO ? State.parseFecha(v.fechaISO) : null;
    if (!f) return '';
    return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
  },

  // Las ventas del período y rubro elegidos, ordenadas por FECHA (la más reciente primero) y, dentro del mismo día, por número.
  // Antes salían por número de venta: las de Mercado Libre se numeran cuando se procesan, no cuando se vendieron, y quedaban
  // desordenadas (#258 del 2/11 arriba de #256 del 3/11).
  ventasDelPeriodo() {
    const hoy = new Date(); hoy.setHours(0,0,0,0);
    const nicho = this._nicho || '';
    const enNicho = i => typeof Reportes !== 'undefined' && Reportes.nichoDe ? Reportes.nichoDe(i) === nicho : true;
    return State.ventas.filter(v => {
      // Rubro: la venta se muestra si tiene algún ítem de ese rubro (antes el selector no filtraba nada en pantalla).
      if (nicho && !(v.items || []).some(enNicho)) return false;
      if (!v.fechaISO) return true;
      const f = State.parseFecha(v.fechaISO) || new Date(0); f.setHours(0,0,0,0);
      if (this.periodoVentas === 'hoy') return f.getTime() === hoy.getTime();
      // «Esta semana» = hoy y los 6 días anteriores (7 días), el mismo criterio que usa Cueva para el mismo período.
      if (this.periodoVentas === 'semana') { const d=new Date(hoy); d.setDate(d.getDate()-6); return f>=d; }
      if (this.periodoVentas === 'mes') return f.getFullYear()===hoy.getFullYear()&&f.getMonth()===hoy.getMonth();
      if (this.periodoVentas === 'mes-especifico') return this._diaLocal(v).slice(0,7) === this.periodoMes;
      if (this.periodoVentas === 'libre') {
        // Las fechas del rango se leen como DÍAS locales: `new Date('2026-11-05')` es medianoche UTC y dejaba afuera el último día.
        const desde=this.periodoDesde?State.parseFecha(this.periodoDesde):null;
        const hasta=this.periodoHasta?State.parseFecha(this.periodoHasta):null;
        if (desde&&f<desde) return false;
        if (hasta&&f>hasta) return false;
        return true;
      }
      return true;
    }).sort((x, y) => {
      const dx = this._diaLocal(x), dy = this._diaLocal(y);
      return dx === dy ? (y.id - x.id) : (dx < dy ? 1 : -1);   // sin fecha ('') al final
    });
  },

  // Con un rubro elegido, una venta MIXTA (un perfume + un iPhone) cuenta solo con los ítems de ese rubro: los pagos, el trade-in
  // y el costo del canal se prorratean según el precio de lo que queda. Sin rubro (o si todos los ítems son del rubro) devuelve la
  // misma venta. Es una vista de solo lectura para sumar métricas y el export: no toca la venta.
  _vistaRubro(v) {
    const nicho = this._nicho || '';
    if (!nicho || typeof Reportes === 'undefined' || !Reportes.nichoDe) return v;
    const todos = v.items || [];
    const sel = todos.filter(i => Reportes.nichoDe(i) === nicho);
    if (!sel.length) return v;
    const peso = i => Math.max(0, Number(i.precio) || 0);
    const W = todos.reduce((a, i) => a + peso(i), 0), Ws = sel.reduce((a, i) => a + peso(i), 0);
    // Una venta de un solo rubro con todo el precio repartido es la venta misma. Con total en cero se aplica la regla de
    // Reportes.calcular (peso 0: sin precios no hay con qué repartir), también si todos los ítems son del rubro.
    if (sel.length === todos.length && W > 0) return v;
    const parte = W > 0 ? Ws / W : 0;
    return { ...v, items: sel, pagos: (v.pagos || []).map(p => ({ ...p, monto: p.monto * parte, comisionUsd: (Number(p.comisionUsd) || 0) * parte })),
      tradeIn: v.tradeIn ? { ...v.tradeIn, valor: (v.tradeIn.valor || 0) * parte } : v.tradeIn,
      costoCanal: this.resultadoVenta(v).costoCanal * parte, meliCotizacion: null, parteRubro: parte };
  },

  // El RESULTADO (ganancia, quebranto, canal…) de una venta para el rubro elegido. En una venta mixta no se recalcula con los
  // pagos prorrateados (el redondeo inventaba faltantes de fracciones de centavo): se reparte el resultado COMPLETO de la venta con
  // la misma proporción de precio que usa Reportes.calcular, así la ganancia de los rubros SUMA exactamente la de la venta.
  // Sin rubro, o con una venta de un solo rubro, es resultadoVenta(v) tal cual.
  _resultadoRubro(v) {
    const full = this.resultadoVenta(v);
    const vr = this._vistaRubro(v);
    if (vr === v) return full;
    const p = vr.parteRubro;
    const total = vr.items.reduce((a, i) => a + i.precio, 0), costo = vr.items.reduce((a, i) => a + (i.costo || 0), 0);
    const margenBruto = total - costo, canal = full.costoCanal * p, quebranto = full.quebranto * p, diferencial = full.diferencial * p;
    const comisionColegio = (full.comisionColegio || 0) * p;
    const margenComercial = margenBruto - canal - quebranto - comisionColegio;
    return { ...full, total, costo, cobrado: full.cobrado * p, margenBruto, diferencial, quebranto, pendiente: full.pendiente * p, comisionColegio,
      costoCanal: canal, costoCanalReal: full.costoCanalReal * p, canalEstimado: full.canalEstimado === null ? null : full.canalEstimado * p,
      margenComercial, margenReal: margenComercial + diferencial };
  },

  _mesesDisponibles() {
    const meses = new Set();
    State.ventas.forEach(v => { if (v.fechaISO) meses.add(v.fechaISO.slice(0, 7)); });
    // Agregar también los últimos 6 meses aunque no haya ventas
    const hoy = new Date();
    for (let i = 0; i < 6; i++) {
      const d = new Date(hoy.getFullYear(), hoy.getMonth() - i, 1);
      meses.add(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`);
    }
    return Array.from(meses).sort().reverse();
  },

  renderPeriodoTabs() {
    const tabs=[['hoy','Hoy'],['semana','Esta semana'],['mes','Este mes'],['libre','Rango libre']];
    const el=document.getElementById('ventas-periodo-tabs');
    if (!el) return;
    const mesesOpts = this._mesesDisponibles().map(m => {
      const [y, mo] = m.split('-');
      const label = new Date(Number(y), Number(mo)-1, 1).toLocaleDateString('es-AR', { month: 'short', year: '2-digit' });
      return `<option value="${m}" ${this.periodoMes===m?'selected':''}>${label}</option>`;
    }).join('');
    if (window.Movil) {
      const sel = (id, on, cambio, vacio, opts) => `<select id="${id}" class="m-chip-sel${on ? ' activo' : ''}" onchange="${cambio}" aria-label="${vacio}"><option value="">${vacio}</option>${opts}</select>`;
      el.innerHTML = tabs.map(([k, l]) => `<button type="button" class="m-chip${this.periodoVentas === k ? ' activo' : ''}" onclick="Ventas.setPeriodo('${k}')">${l}</button>`).join('')
        + sel('ventas-mes-selector', this.periodoVentas === 'mes-especifico', 'Ventas.setPeriodoMes(this.value)', 'Mes…', mesesOpts)
        + sel('ventas-nicho', !!this._nicho, 'Ventas.setNicho(this.value)', 'Todos los rubros', Reportes.NICHOS.map(n => `<option value="${n.id}" ${this._nicho === n.id ? 'selected' : ''}>${n.emoji} ${n.label}</option>`).join(''))
        + `<button type="button" class="m-chip" aria-label="Exportar a Excel" onclick="Ventas.exportarDetalleExcel()"><i class="ti ti-file-spreadsheet"></i></button>`;
      const rg = document.getElementById('ventas-rango-libre');
      if (rg) rg.style.display = this.periodoVentas === 'libre' ? 'flex' : 'none';
      return;
    }
    el.innerHTML = tabs.map(([k,l])=>`<button class="btn btn-sm ${this.periodoVentas===k&&k!=='mes-especifico'?'btn-primary':''}" onclick="Ventas.setPeriodo('${k}')">${l}</button>`).join('')
      + `<select id="ventas-mes-selector" onchange="Ventas.setPeriodoMes(this.value)" style="font-size:12px;padding:4px 8px;border:1px solid var(--border-strong);border-radius:8px;margin-left:4px;background:var(--bg-secondary);color:var(--text);${this.periodoVentas==='mes-especifico'?'border-color:var(--blue);outline:none':''}">
          <option value="">Mes específico…</option>
          ${mesesOpts}
        </select>`;
    const rangoEl=document.getElementById('ventas-rango-libre');
    if (rangoEl) rangoEl.style.display=this.periodoVentas==='libre'?'flex':'none';
  },

  setPeriodo(p) { this.periodoVentas=p; this.periodoMes=''; this.renderPeriodoTabs(); this.renderMetricas(); this.renderList(); },
  setPeriodoMes(mes) {
    if (!mes) return;
    this.periodoVentas='mes-especifico'; this.periodoMes=mes;
    this.renderPeriodoTabs(); this.renderMetricas(); this.renderList();
  },

  aplicarRangoLibre() {
    this.periodoDesde=document.getElementById('ventas-desde')?.value||'';
    this.periodoHasta=document.getElementById('ventas-hasta')?.value||'';
    this.renderMetricas(); this.renderList();
  },

  // Resultado económico de una venta, con un criterio único para todo el CRM.
  //
  //   margenBruto : precio pactado − costo (la ganancia comercial, se cuenta
  //                 aunque la venta esté financiada)
  //   diferencial : cobraste MÁS que el precio (recargo de tarjeta) → suma
  //   quebranto   : cobraste MENOS y la venta ya está CERRADA → resta.
  //                 Es plata que no vas a ver: descuento, comisión del posnet
  //                 o redondeo. Antes se ignoraba y la ganancia salía inflada.
  //   pendiente   : cobraste menos pero la venta sigue ABIERTA → no toca la
  //                 ganancia, es algo por cobrar.
  resultadoVenta(v) {
    const total   = (v.items || []).reduce((a, i) => a + i.precio, 0);
    const costo   = (v.items || []).reduce((a, i) => a + (i.costo || 0), 0);
    const cobrado = (v.pagos || []).reduce((a, p) => a + p.monto, 0) + (v.tradeIn?.valor || 0);
    const margenBruto = total - costo;
    const diferencial = Math.max(0, cobrado - total);
    // Costo del canal (comisión + envío de Mercado Libre): lo que el canal se queda
    // entre el total de la venta y lo que de verdad llegó. Es un concepto EXPLÍCITO,
    // distinto del quebranto (plata que el cliente no pagó): cuenta como "cubierto" al
    // calcular el faltante —no es deuda de nadie— y resta del margen comercial.
    // Mientras la orden NO se acreditó, el costo real todavía no está guardado: se usa lo estimado con los importes que informó
    // Mercado Libre (retenido en pesos ÷ cotización congelada), para que el profit de TODA pantalla (lista, métricas, reportes y
    // export) sea el real y no el de antes de la comisión. Al acreditar manda el costo real.
    const esMeli      = v.tipoVenta === 'mercadolibre' || v.meliOrdenId != null;
    const costoCanalReal = Math.max(0, Number(v.costoCanal) || 0);
    const canalEstimado  = (esMeli && !(costoCanalReal > 0)) ? this._canalEstimado(v) : null;   // número | null (null = sin importes confirmados)
    const costoCanal  = costoCanalReal > 0 ? costoCanalReal : (canalEstimado || 0);
    const faltante    = Math.max(0, total - cobrado - costoCanal);
    const cerrada     = v.estado === 'cerrada';
    // Una venta de Mercado Libre abierta no es plata que un cliente deba: ya la cobró
    // Mercado Libre y viene en camino ("pendiente de liberar", que se ve aparte). Por eso
    // NO cuenta como "por cobrar".
    const quebranto   = cerrada ? faltante : 0;
    const pendiente   = (cerrada || esMeli) ? 0 : faltante;
    // margenComercial = lo que deja la venta en sí (sin recargos de tarjeta). TODOS los
    // que antes calculaban `margenBruto − quebranto` por su cuenta usan este.
    // Comisión del Colegio de Ingenieros (USD): la absorbe Franco. El bruto ya cuenta como
    // cobrado (la deuda del cliente baja por lo que transfirió), pero la comisión es plata
    // que nunca llega a la caja → resta de la ganancia de la venta.
    const comisionColegio = (v.pagos || []).reduce((a, p) => a + (p.esColegio ? (Number(p.comisionUsd) || 0) : 0), 0);
    const margenComercial = margenBruto - costoCanal - quebranto - comisionColegio;
    return {
      total, costo, cobrado, margenBruto, diferencial, quebranto, pendiente, costoCanal, costoCanalReal, canalEstimado, margenComercial, esMeli, comisionColegio,
      margenReal: margenComercial + diferencial,
    };
  },

  // Nombre legible del período activo, para el archivo exportado
  _nombrePeriodo() {
    const p = this.periodoVentas;
    if (p === 'hoy')    return 'hoy';
    if (p === 'semana') return 'ultimos-7-dias';
    if (p === 'mes')    return 'mes-actual';
    if (p === 'mes-especifico') return this.periodoMes || 'mes';
    if (p === 'libre')  return `${this.periodoDesde || 'inicio'}_a_${this.periodoHasta || 'hoy'}`;
    return 'todo';
  },

  // Exporta el detalle completo de las ventas del filtro activo:
  // una hoja resumen + dispositivos + accesorios + pagos.
  exportarDetalleExcel() {
    if (typeof XLSX === 'undefined') { toast('No se pudo cargar el módulo de exportación. Revisá tu conexión.'); return; }
    const nicho = this._nicho || '';
    const enNicho = i => !nicho || Reportes.nichoDe(i) === nicho;
    const ventas = this.ventasDelPeriodo()
      .filter(v => !nicho || v.items.some(enNicho));
    if (!ventas.length) {
      toast(nicho ? 'No hay ventas de ese rubro en el período.' : 'No hay ventas en el período seleccionado.');
      return;
    }

    const DISP = ['iphone','android','mac','ipad','watch'];
    const esDisp = i => { const p = State.stock.find(s => s.id === i.stockId); return p ? DISP.includes(p.cat) : false; };
    const n = x => Number(Number(x || 0).toFixed(2));

    const hojaVentas = [], hojaDisp = [], hojaAcc = [], hojaPagos = [];
    const nombreNicho = id => Reportes.NICHOS.find(x => x.id === id)?.label || id;

    ventas.forEach(v => {
      const rFull = this.resultadoVenta(v);
      const vr = this._vistaRubro(v);                           // con un rubro elegido, solo lo de ese rubro (ventas mixtas)
      const r = this._resultadoRubro(v);
      const items = v.items.filter(enNicho);
      // Comisión de Mercado Libre de cada ítem (real o estimada), repartida según su precio con la MISMA proporción continua que usa
      // el resumen por rubro y Reportes: las filas de ítems suman exactamente la comisión del resumen (los importes por fila van con 6
      // decimales: redondearlos a centavos —o a 4— acumulaba diferencias en ventas con muchos ítems). El detalle en pantalla, en cambio, reparte en
      // centavos enteros porque ahí hay que mostrar una suma exacta.
      const comV = this._comisionPorItem(v, rFull);
      const Wv = (v.items || []).reduce((a, i) => a + Math.max(0, Number(i.precio) || 0), 0);
      const parteCom = it => (comV && Wv > 0 ? comV.total * Math.max(0, Number(it.precio) || 0) / Wv : 0);
      const n6 = x => Number(Number(x || 0).toFixed(6));
      const disp = items.filter(esDisp);
      const acc  = items.filter(i => !esDisp(i));
      const subDisp = disp.reduce((a, i) => a + i.precio, 0);
      const subAcc  = acc.reduce((a, i) => a + i.precio, 0);
      const totalPagos = (vr.pagos || []).reduce((a, p) => a + p.monto, 0);   // del rubro elegido (prorrateado en ventas mixtas)
      // Con filtro de rubro, los subtotales y el costo son solo de ese rubro
      const subtotal  = nicho ? subDisp + subAcc : r.total;
      const costoFila = nicho ? items.reduce((a, i) => a + (i.costo || 0), 0) : r.costo;
      // Rubros presentes en esta venta (puede mezclar más de uno, ej. un
      // iPhone + un perfume en la misma operación).
      const nichosVenta = [...new Set(items.map(i => Reportes.nichoDe(i)))].map(nombreNicho).join(', ');

      hojaVentas.push({
        'Venta': v.id, 'Orden ML': this._numeroMeli(v), 'Fecha': v.fecha, 'Cliente': v.cliente, 'Vendedor': v.vendedor || '',
        'Nicho': nichosVenta,
        'Tipo': v.tipoVenta || 'minorista', 'Estado': v.estado === 'cerrada' ? 'Cerrada' : 'Abierta',
        'Subtotal dispositivos': n(subDisp), 'Subtotal accesorios': n(subAcc), 'SUBTOTAL': n(subtotal),
        'Trade-in': n(vr.tradeIn?.valor || 0), 'Total pagos': n(totalPagos),
        'Total cobrado': n(r.cobrado), 'Saldo': n(r.esMeli ? r.pendiente + r.quebranto : r.total - r.cobrado - r.costoCanal),
        'Costo': n(costoFila), 'Ganancia bruta': n(subtotal - costoFila),
        'Diferencial tarjeta': n(r.diferencial), 'Costo del canal': n(r.costoCanal),
        'Canal': rFull.costoCanalReal > 0 ? 'Real' : (rFull.canalEstimado !== null ? 'Estimado' : ''), 'Sin cobrar': n(r.quebranto),
        'Comisión Colegio': n(r.comisionColegio), 'Pendiente': n(r.pendiente), 'Ganancia real': n(r.margenReal),
      });

      disp.forEach(i => {
        const p = State.stock.find(s => s.id === i.stockId);
        const com = parteCom(i);
        hojaDisp.push({
          'Venta': v.id, 'Orden ML': this._numeroMeli(v), 'Fecha': v.fecha, 'Cliente': v.cliente,
          'Nicho': nombreNicho(Reportes.nichoDe(i)),
          'Dispositivo': i.nombre, 'Condición': p?.estadoProducto || '',
          'IMEI': i.imei || '', 'Regalo': i.regalo ? 'Sí' : '',
          'Precio compra': n(i.costo), 'Precio venta': n(i.precio),
          'Comisión canal': n6(com), 'Profit': n6(i.precio - (i.costo || 0) - com),
        });
      });

      acc.forEach(i => {
        const com = parteCom(i);
        hojaAcc.push({
          'Venta': v.id, 'Orden ML': this._numeroMeli(v), 'Fecha': v.fecha, 'Cliente': v.cliente,
          'Nicho': nombreNicho(Reportes.nichoDe(i)),
          'Accesorio': i.nombre, 'Cantidad': i.cantidad || 1, 'Regalo': i.regalo ? 'Sí' : '',
          'Costo': n(i.costo), 'Precio total': n(i.precio),
          'Comisión canal': n6(com), 'Profit': n6(i.precio - (i.costo || 0) - com),
        });
      });

      (v.pagos || []).forEach(p => {
        const esARS = p.bolsillo?.startsWith('ARS');
        const cotiz = p.cotizacionDiferencial || null;
        hojaPagos.push({
          'Venta': v.id, 'Fecha': v.fecha, 'Cliente': v.cliente,
          'Caja': p.persona || '', 'Bolsillo': p.bolsillo || '',
          'Monto USD': n(p.monto),
          // En un cobro por el Colegio, a la caja entró el NETO (sin la comisión)
          'Monto en caja': p.esColegio && p.netoCaja != null ? n(p.netoCaja) : (esARS && cotiz ? n(p.monto * cotiz) : n(p.monto)),
          'Cotización': esARS ? (cotiz || '') : '',
          'Tarjeta': p.esTarjeta ? 'Sí' : '',
          'Colegio de Ingenieros': p.esColegio ? `Sí · comisión ${String(p.comisionPct).replace('.', ',')}%` : '',
          'Diferencial ARS': n(p.diferencialArs || 0),
        });
      });
    });

    // Fila de totales al pie del resumen
    const tot = (campo) => n(hojaVentas.reduce((a, x) => a + (Number(x[campo]) || 0), 0));
    hojaVentas.push({
      'Venta': '', 'Orden ML': '', 'Fecha': '', 'Cliente': 'TOTALES', 'Vendedor': '', 'Tipo': '', 'Estado': '',
      'Subtotal dispositivos': tot('Subtotal dispositivos'), 'Subtotal accesorios': tot('Subtotal accesorios'),
      'SUBTOTAL': tot('SUBTOTAL'), 'Trade-in': tot('Trade-in'), 'Total pagos': tot('Total pagos'),
      'Total cobrado': tot('Total cobrado'), 'Saldo': tot('Saldo'), 'Costo': tot('Costo'),
      'Ganancia bruta': tot('Ganancia bruta'), 'Diferencial tarjeta': tot('Diferencial tarjeta'),
      'Costo del canal': tot('Costo del canal'), 'Canal': '', 'Sin cobrar': tot('Sin cobrar'), 'Comisión Colegio': tot('Comisión Colegio'), 'Pendiente': tot('Pendiente'), 'Ganancia real': tot('Ganancia real'),
    });

    // ── Diferencial de tipo de cambio del mismo período (operaciones de cueva)
    // No sale de las ventas, pero suma a la ganancia final del período.
    const cambios = this.cambiosDelPeriodo();
    const difCambio = this.difCambioDelPeriodo();
    const hojaCambio = cambios.map(c => {
      const spreadARS = State.calcSpreadARS(c);
      return {
        'Fecha': c.fecha, 'Operación': 'ARS → USD',
        'Sale de': `${c.origenP} · ${c.origenB}`, 'Entrega (ARS)': n(c.entrega),
        'Entra a': `${c.destinoP} · ${c.destinoB}`, 'Recibe (USD)': n(c.recibe),
        'Cotización': n(c.cotiz),
        'Spread (ARS)': n(spreadARS), 'Spread (USD)': n(spreadARS / (State.refBlue || 1)),
      };
    });

    // ── Resumen del período: es donde cierra la ganancia final
    // Ojo: hojaVentas ya trae la fila TOTALES al pie, así que se excluye
    const t = (campo) => n(hojaVentas
      .filter(x => x.Cliente !== 'TOTALES')
      .reduce((a, x) => a + (Number(x[campo]) || 0), 0));
    const gananciaBruta = t('Ganancia bruta');
    const difTarjeta    = t('Diferencial tarjeta');
    const sinCobrar     = t('Sin cobrar');
    const costoCanal    = t('Costo del canal');
    const pendiente     = t('Pendiente');
    const gananciaFinal = n(gananciaBruta + difTarjeta + difCambio - sinCobrar - costoCanal);
    const hojaResumen = [
      { 'Concepto': 'Período',                        'Detalle': this._nombrePeriodo() + (nicho ? ` · ${nicho}` : ''), 'USD': '' },
      { 'Concepto': 'Ventas',                         'Detalle': `${ventas.length} operación(es)`,                     'USD': '' },
      { 'Concepto': 'Volumen vendido',                'Detalle': 'Suma de los subtotales',                             'USD': t('SUBTOTAL') },
      { 'Concepto': 'Costo',                          'Detalle': 'Costo de lo vendido',                                'USD': t('Costo') },
      { 'Concepto': 'Ganancia bruta',                 'Detalle': 'Precio − costo',                                     'USD': gananciaBruta },
      { 'Concepto': 'Diferencial con tarjeta',        'Detalle': 'Cobrado por encima del precio (recargo posnet)',     'USD': difTarjeta },
      { 'Concepto': 'Diferencial por tipo de cambio', 'Detalle': `Spread de ${cambios.length} operación(es) de cueva`, 'USD': n(difCambio) },
      { 'Concepto': 'Costo del canal (Mercado Libre)','Detalle': 'Comisión + envío que se queda el canal — resta',     'USD': -costoCanal },
      { 'Concepto': 'Sin cobrar (ventas cerradas)',   'Detalle': 'Descuentos y comisiones — resta',                    'USD': -sinCobrar },
      { 'Concepto': 'GANANCIA FINAL',                 'Detalle': 'Bruta + tarjeta + tipo de cambio − canal − sin cobrar','USD': gananciaFinal },
      { 'Concepto': 'Por cobrar (ventas abiertas)',   'Detalle': 'No descontado — plata que te deben',                 'USD': pendiente },
    ];

    const wb = XLSX.utils.book_new();
    const agregar = (datos, nombre, anchos) => {
      if (!datos.length) return;
      const ws = XLSX.utils.json_to_sheet(datos);
      ws['!cols'] = anchos.map(w => ({ wch: w }));
      XLSX.utils.book_append_sheet(wb, ws, nombre);
    };
    agregar(hojaResumen, 'Resumen',     [32,52,14]);
    agregar(hojaVentas, 'Ventas',       [8,10,24,16,18,12,10,20,18,12,10,12,13,10,10,14,17,13,11,11,13]);
    agregar(hojaDisp,   'Dispositivos', [8,10,24,18,32,16,18,8,13,12,11]);
    agregar(hojaAcc,    'Accesorios',   [8,10,24,18,30,9,8,11,12,11]);
    agregar(hojaPagos,  'Pagos',        [8,10,24,18,18,12,14,12,9,15]);
    agregar(hojaCambio, 'Tipo de cambio',[10,12,24,15,24,14,12,14,14]);

    const sufN = nicho ? `-${nicho}` : '';
    XLSX.writeFile(wb, `iPhoneMood-Ventas-${this._nombrePeriodo()}${sufN}.xlsx`);
    toast(`${ventas.length} venta(s) exportadas.`);
  },

  renderMetricas() {
    const el=document.getElementById('ventas-metricas');
    if (!el) return;
    const base=this.ventasDelPeriodo();
    const ventas=base.map(v => this._vistaRubro(v));   // con rubro elegido, solo los ítems de ese rubro

    const volumen = ventas.reduce((s,v) => s + v.items.reduce((a,i) => a + i.precio, 0), 0);
    // "Unidades vendidas" es lo que generó ingreso: los ítems regalo tienen
    // precio 0 (ver addStockItems) y antes igual sumaban a la cuenta, así
    // que una venta con 1 iPhone + 3 accesorios de regalo mostraba "4
    // unidades vendidas" cuando en realidad se vendió 1.
    const unidades = ventas.reduce((s,v) => s + v.items.filter(i => !i.regalo).reduce((a,i) => a + (i.cantidad||1), 0), 0);
    // Cuánto costó lo que se regaló en el período (no lo que valía de lista:
    // precio ya es 0 para estos ítems, lo relevante es el costo real).
    const itemsRegalo = ventas.flatMap(v => v.items.filter(i => i.regalo));
    const valorRegalado = itemsRegalo.reduce((s,i) => s + (i.costo || 0), 0);
    // Un solo criterio para todo: ver resultadoVenta()
    const res = base.map(v => this._resultadoRubro(v));
    const margenBruto  = res.reduce((s,r) => s + r.margenBruto, 0);
    const diferencial  = res.reduce((s,r) => s + r.diferencial, 0);
    const quebranto    = res.reduce((s,r) => s + r.quebranto, 0);
    const porCobrar    = res.reduce((s,r) => s + r.pendiente, 0);
    // Margen real = lo comercial menos lo que quedó sin cobrar en ventas cerradas
    const costoCanal   = res.reduce((s,r) => s + r.costoCanal, 0);
    const comisionColegio = res.reduce((s,r) => s + (r.comisionColegio || 0), 0);
    const margenReal   = margenBruto - quebranto - costoCanal - comisionColegio;
    const margenXEquipo = ventas.length ? margenReal / ventas.length : 0;
    const rentabilidad = volumen > 0 ? (margenReal / volumen * 100) : 0;
    const ticketProm = ventas.length ? volumen / ventas.length : 0;

    // Diferencial de tipo de cambio (ARS→USD) del período — spread Cueva
    const cambiosPeriodo = this.cambiosDelPeriodo();
    const difCambio = this.difCambioDelPeriodo();
    const margenTotal = margenReal + diferencial + difCambio;  // diferencial no está dentro de margenReal: no se duplica

    if (this.isMobile()) {
      el.style.cssText = '';
      el.innerHTML = `
        <div class="m-vta-res">
          <div class="m-vta-res-t">Volumen vendido</div>
          <div class="m-vta-res-v">${State.fmtUSD(volumen)}</div>
          <div class="m-vta-res-s">${ventas.length} venta${ventas.length === 1 ? '' : 's'} · ${unidades} unidad${unidades === 1 ? '' : 'es'}</div>
          <div class="m-vta-res-chips">
            <span>Margen <b style="color:${margenTotal >= 0 ? '#9BF0B8' : '#FFB4B4'}">${State.fmtUSD(margenTotal)}</b></span>
            <span>Rentab. <b>${rentabilidad.toFixed(1)}%</b></span>
            <span>Ticket <b>${State.fmtUSD(ticketProm)}</b></span>
            ${diferencial > 0 ? `<span>Tarjeta <b>+${State.fmtUSD(diferencial)}</b></span>` : ''}
            ${porCobrar > 0 ? `<span>Por cobrar <b>${State.fmtUSD(porCobrar)}</b></span>` : ''}
          </div>
        </div>`;
      return;
    }

    // Escritorio: resumen azul (volumen, margen total, rentabilidad, ticket) y, al lado, el resto de los indicadores.
    const kpis = [
      { label:'Unidades vendidas',         val:String(unidades),            sub:`${ventas.length} transacciones`,                   color:'var(--blue)' },
      { label:'Regalado en el período',    val:State.fmtUSD(valorRegalado), sub:itemsRegalo.length ? `${itemsRegalo.length} ítem(s) regalado(s)` : 'Sin regalos en el período', color:valorRegalado>0?'var(--purple)':'var(--text-secondary)' },
      { label:'Margen por venta',          val:State.fmtUSD(margenXEquipo), sub:'Margen real ÷ cantidad de ventas',                color:margenXEquipo>=0?'var(--green)':'var(--red)' },
      { label:'Margen real (ventas)',       val:State.fmtUSD(margenReal),    sub:(quebranto>0||comisionColegio>0)?`Precio − costo${quebranto>0?` − ${State.fmtUSD(quebranto)} sin cobrar`:''}${comisionColegio>0?` − ${State.fmtUSD(comisionColegio)} comisión Colegio`:''}`:'Precio venta − costo', color:margenReal>=0?'var(--green)':'var(--red)' },
      { label:'Diferencial tarjeta',        val:State.fmtUSD(diferencial),  sub:'Ganancia por recargo posnet',                     color:'var(--purple)' },
      { label:'Sin cobrar (cerradas)',      val:State.fmtUSD(quebranto),    sub:'Ya descontado del margen real',                   color:quebranto>0?'var(--red)':'var(--text-secondary)' },
      { label:'Por cobrar (abiertas)',      val:State.fmtUSD(porCobrar),    sub:'Financiado — todavía no descontado',              color:porCobrar>0?'var(--amber)':'var(--text-secondary)' },
      { label:'Dif. tipo de cambio',        val:State.fmtUSD(difCambio),    sub:`${cambiosPeriodo.length} op. ARS→USD en el período`, color:difCambio>=0?'var(--green)':'var(--red)' },
    ];
    el.style.cssText = '';
    el.innerHTML = `
      <div class="e-resumen">
        <div class="m-vta-res">
          <div class="m-vta-res-t">Volumen vendido</div>
          <div class="m-vta-res-v">${State.fmtUSD(volumen)}</div>
          <div class="m-vta-res-s">${ventas.length} venta${ventas.length === 1 ? '' : 's'} en el período</div>
          <div class="m-vta-res-chips">
            <span>Margen total <b style="color:${margenTotal >= 0 ? '#9BF0B8' : '#FFB4B4'}">${State.fmtUSD(margenTotal)}</b></span>
            <span>Rentabilidad <b>${rentabilidad.toFixed(1)}%</b></span>
            <span>Ticket <b>${State.fmtUSD(ticketProm)}</b></span>
          </div>
        </div>
        <div class="m-kpis">${kpis.map((k) => `<div class="m-kpi"><label>${k.label}</label><div class="v" style="color:${k.color}">${k.val}</div><div class="s">${k.sub}</div></div>`).join('')}</div>
      </div>`;
  },

  renderList() {
    const host=document.getElementById('ventas-list-host');
    if (!host) return;
    const ventas=this.ventasDelPeriodo();
    const TIPO={minorista:'Minorista',mayorista:'Mayorista',revendedor:'Revendedor',mercadolibre:'Mercado Libre'};
    if (!ventas.length) {
      host.innerHTML=this.isMobile() ? `<div class="m-vacio"><i class="ti ti-receipt-off" style="font-size:28px;display:block;margin-bottom:6px"></i>Sin ventas en este período</div>` : `<div class="empty-state"><i class="ti ti-receipt-off"></i>Sin ventas en este período</div>`;
      return;
    }
    if (this.isMobile()) {
      const esc = (x) => State.esc(String(x ?? ''));
      host.innerHTML = `<div class="m-list">` + ventas.map(v => {
        const total = v.items.reduce((s, i) => s + i.precio, 0);
        const pagado = v.pagos.reduce((s, p) => s + p.monto, 0) + (v.tradeIn?.valor || 0);
        const cobroV = this._cobroVisible(v, total, pagado);
        const saldo = -cobroV.dif;
        const cerrada = v.estado === 'cerrada';
        const primero = v.items[0]?.nombre || 'Sin productos';
        const resumen = esc(primero.substring(0, 38)) + (v.items.length > 1 ? ` +${v.items.length - 1}` : '');
        let sub = cerrada ? 'Cobrada' : 'Abierta', color = '';
        if (saldo > 0.5) { sub = 'Pendiente ' + State.fmtUSD(saldo); color = 'var(--red)'; }
        else if (cobroV.aLiberar) { sub = 'A liberar por ML'; color = 'var(--amber)'; }
        return `<button type="button" class="m-item" onclick="Ventas.viewSale(${v.id})">
          <span class="m-item-ico ${cerrada ? 'verde' : 'ambar'}"><i class="ti ti-receipt"></i></span>
          <span class="m-item-cuerpo"><span class="m-item-t">${esc(v.cliente)}</span>
            <span class="m-item-s" style="display:block">${resumen}</span>
            <span class="m-item-s" style="display:block">${esc(v.fecha)} · ${esc(TIPO[v.tipoVenta] || 'Minorista')} · #${v.id}</span>
            ${this._numeroMeli(v) ? `<span class="m-item-s" style="display:block">Orden ML ${esc(this._numeroMeli(v))}</span>` : ''}</span>
          <span class="m-item-der"><span class="m-item-precio" style="display:block">${State.fmtUSD(total)}</span>
            <span class="m-item-sub" ${color ? `style="color:${color};font-weight:600"` : ''}>${sub}</span></span>
        </button>`;
      }).join('') + `</div>`;
      return;
    }
    host.innerHTML = `<div class="e-tabla-card">
      <table class="e-table"><thead><tr>
        <th>#</th><th>Fecha</th><th>Cliente</th><th>Tipo</th><th>Ítems</th><th>Total</th><th>Pagos</th><th>Estado</th><th></th>
      </tr></thead><tbody>` +
      ventas.map(v=>{
        const total=v.items.reduce((s,i)=>s+i.precio,0);
        const cerrada=v.estado==='cerrada';
        const pagosHtml=v.pagos.length
          ? v.pagos.map(p=>`<div style="font-size:10.5px;color:var(--text-secondary);white-space:nowrap">${p.persona} · ${(p.bolsillo||'').replace('transferencia','transf.')}${p.esTarjeta?' <span class="badge b-purple" style="font-size:8px">Tarjeta</span>':''} — <b>${State.fmtUSD(p.monto)}</b></div>`).join('')
          : `<span style="font-size:10.5px;color:var(--text-secondary)">Sin pagos</span>`;
        return `<tr>
          <td style="font-weight:600">#${v.id}${this._numeroMeli(v) ? `<div style="font-size:10px;font-weight:400;color:var(--text-secondary);user-select:all" title="Número de orden en Mercado Libre">ML ${State.esc(this._numeroMeli(v))}</div>` : ''}</td>
          <td style="font-size:11.5px">${v.fecha}</td>
          <td>${State.esc(v.cliente)}${v.clienteTel?`<div style="font-size:10px;color:var(--text-secondary)">${State.esc(v.clienteTel)}</div>`:''}</td>
          <td><span class="badge b-blue" style="font-size:10px">${TIPO[v.tipoVenta]||'Minorista'}</span></td>
          <td style="font-size:11px;max-width:200px">${v.items.map(i=>`<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${i.nombre}${i.imei?`<span style="font-family:monospace;color:var(--text-secondary);font-size:10px"> · ${i.imei}</span>`:''}</div>`).join('')}</td>
          <td><b>${State.fmtUSD(total)}</b></td>
          <td style="min-width:160px">${pagosHtml}</td>
          <td>${this.estadoToggle(cerrada)}${(this._esMeli(v) && !cerrada && !v.pagos.length) ? '<div style="font-size:10px;color:var(--amber);font-weight:600;margin-top:3px">A liberar por Mercado Libre</div>' : ''}</td>
          <td><button class="btn btn-sm" onclick="Ventas.viewSale(${v.id})">👁️ Ver</button></td>
        </tr>`;
      }).join('') + `</tbody></table></div>`;
  },

  // Toggle visual de estado, como el de CocosCRM: dos píldoras, una resaltada según el estado actual.
  // Es informativo (no clickeable para cambiar estado directo) — el cambio de estado real
  // ocurre por el flujo normal de pagos/anulación, no tocando el toggle.
  estadoToggle(cerrada) {
    return `
      <span class="badge ${cerrada?'b-gray':'b-amber'}" style="opacity:${cerrada?'0.45':'1'}">Abierta</span>
      <span class="badge ${cerrada?'b-green':'b-gray'}" style="opacity:${cerrada?'1':'0.45'}">Cerrada</span>
    `;
  },

  DRAFT_KEY: 'iphonemood_venta_draft',

  // Guarda el borrador actual en localStorage — sobrevive a recargas de página,
  // a diferencia de la memoria de JavaScript que se pierde si el navegador
  // descarga la pestaña por inactividad.
  guardarBorrador() {
    if (!this.draft) return;
    try {
      localStorage.setItem(this.DRAFT_KEY, JSON.stringify({ draft: this.draft, step: this.step, guardadoEn: Date.now() }));
    } catch (e) { /* si falla el guardado local, no interrumpimos el flujo de venta */ }
  },
  borrarBorrador() {
    try { localStorage.removeItem(this.DRAFT_KEY); } catch (e) {}
  },
  hayBorradorPendiente() {
    try {
      const raw = localStorage.getItem(this.DRAFT_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      // Ignoramos borradores de más de 24hs, para no resucitar algo muy viejo por error
      if (Date.now() - (data.guardadoEn || 0) > 24 * 60 * 60 * 1000) { this.borrarBorrador(); return null; }
      return data;
    } catch (e) { return null; }
  },

  // El atajo se escribe con las teclas del sistema de quien mira: en Mac los
  // símbolos, en Windows/Linux los nombres.
  atajoNuevaVenta() {
    const esMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
    return esMac ? '⌘⇧V' : 'Ctrl+Shift+V';
  },

  // ── VINCULAR UN ITEM MANUAL CON EL EQUIPO REAL ───────────────────
  //
  // Caso: se cobró una seña de un equipo que todavía estaba en el proveedor,
  // así que la venta se cargó con "Carga manual" y el item quedó sin `stockId`.
  // Cuando el equipo llega y entra al stock, hay que unir las dos puntas.
  //
  // Sin esto, la unidad recién ingresada figura libre: se publica en la web y
  // se puede volver a vender desde el CRM, y el descuadre recién se nota
  // cuando el cliente viene a buscar el equipo.
  //
  // Si la venta sigue ABIERTA la unidad queda 'reservado' y NO se descuenta:
  // todavía no se entregó. Si ya está cerrada se descuenta y queda 'vendido',
  // que es lo que habría pasado si el equipo hubiera estado en stock al vender.
  async asignarStockReal(ventaId, itemIdx, stockId) {
    const v = State.ventas.find(x => String(x.id) === String(ventaId));
    if (!v) { toast('No se encontró la venta.'); return { ok: false, parcial: false }; }
    const it = v.items?.[itemIdx];
    if (!it) { toast('No se encontró el producto dentro de la venta.'); return { ok: false, parcial: false }; }
    if (it.stockId) { toast('Ese producto ya está vinculado a una unidad del stock.'); return { ok: false, parcial: false }; }

    const p = State.stock.find(x => String(x.id) === String(stockId));
    if (!p) { toast('No se encontró el equipo en el stock.'); return { ok: false, parcial: false }; }
    if (State.getStock(p) <= 0) { toast(`"${p.nombre}" no tiene unidades disponibles.`); return { ok: false, parcial: false }; }
    if ((p.estadoInventario || 'disponible') === 'vendido') { toast(`"${p.nombre}" ya figura como vendido.`); return { ok: false, parcial: false }; }

    // Una unidad reservada por OTRA venta no se puede volver a vincular: sería
    // prometerle el mismo frasco a dos clientes que ya pagaron la seña. Es el
    // caso que las otras guardas dejaban pasar — 'reservado' tiene stock > 0 y
    // no es 'vendido', así que entraba sin chistar.
    const reservadaPor = State.ventas.find(o =>
      String(o.id) !== String(ventaId) &&
      (o.items || []).some(i => String(i.stockId || '') === String(p.id)));
    if (reservadaPor && (p.estadoInventario || 'disponible') === 'reservado') {
      toast(`"${p.nombre}" ya está reservado para la venta #${reservadaPor.id}.`);
      return { ok: false, parcial: false };
    }

    // Un solo IMEI por unidad: si la fila tiene varios, se toma el primero
    // libre. Lo normal es que cada equipo sea su propia fila.
    const imei = (p.imeis || [])[0] || null;
    const cerrada = v.estado === 'cerrada';

    const ok = await DB.vincularItemVentaAStock(it.id, {
      stockId: p.id, imei, costoUSD: p.costoUSD, nombre: p.nombre,
    });
    if (!ok) { toast('No se pudo vincular. Revisá la conexión e intentá de nuevo.'); return { ok: false, parcial: false }; }

    it.stockId = p.id;
    it.imei = imei;
    it.costo = p.costoUSD;
    it.nombre = p.nombre;

    const nota = cerrada
      ? `Vendido — Venta #${v.id}`
      : `Reservado — Venta #${v.id}, seña ya cobrada`;

    if (cerrada) {
      // La venta ya se cobró entera: la unidad sale del inventario. El descuento
      // va POR DELTA en la base, no escribiendo el total calculado acá: así una
      // venta de Mercado Libre en el medio no se borra.
      const r = await DB.ajustarStock({
        stockId: p.id, delta: -1, imei,
        tipo: 'baja_venta', detalle: `${nota}${imei ? ` — IMEI ${imei}` : ''}`,
      });
      if (!r.ok) {
        // El vínculo YA quedó hecho y confirmado. No se compensa ni se revierte:
        // ante un fallo SIN CONFIRMAR, reponer podría duplicar la unidad. Se
        // corta acá — sin nota ni mensaje de éxito — y queda un estado VISIBLE:
        // el producto figura vinculado en la venta y el stock sin descontar.
        toast(r.definitivo
          ? `Se vinculó, pero NO se descontó del stock: ${r.mensaje}`
          : `Se vinculó, pero no se pudo confirmar el descuento. ⚠️ Verificá el stock de "${p.nombre}" antes de tocar nada.`);
        return { ok: false, parcial: true, confirmado: !!r.definitivo, mensaje: r.mensaje };
      }
      // El movimiento del historial lo escribe la RPC dentro de su transacción:
      // registrarlo también acá lo duplicaría.
      State.aplicarRespuestaStock(p.id, r);
    } else {
      const guardado = await DB.actualizarEstadoInventario(p.id, 'reservado');
      if (!guardado) {
        toast(`Se vinculó, pero NO se pudo reservar "${p.nombre}". Revisalo antes de publicarlo.`);
        return { ok: false, parcial: true, confirmado: false, mensaje: 'No se pudo reservar' };
      }
      p.estadoInventario = 'reservado';
      await DB.registrarMovimientoStock(p.id, 'edicion',
        `${nota}${imei ? ` — IMEI ${imei}` : ''}`, State.getStock(p), State.getStock(p));
    }

    // Nota cruzada en las dos puntas, para que se pueda reconstruir después
    // mirando cualquiera de los dos lados. Solo si todo salió bien.
    p.notas = [p.notas, nota].filter(Boolean).join(' | ');
    await DB.actualizarNotasStock(p.id, p.notas);

    toast(cerrada
      ? `Vinculado: "${p.nombre}" salió del stock como vendido.`
      : `Vinculado: "${p.nombre}" quedó reservado para la venta #${v.id}.`);
    return { ok: true };
  },

  // Selector de qué unidad del stock corresponde a este item manual.
  abrirAsignarStock(ventaId, itemIdx) {
    const v = State.ventas.find(x => String(x.id) === String(ventaId));
    const it = v?.items?.[itemIdx];
    if (!it) return;
    const cands = this.candidatosStockPara(it.nombre);
    const esc = t => State.esc(t);
    const cerrada = v.estado === 'cerrada';

    const div = document.createElement('div');
    div.id = 'asignar-stock-overlay';
    div.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;z-index:700;padding:20px';
    div.innerHTML = `
      <div style="background:var(--bg-elevated);border:1px solid var(--border-strong);border-radius:var(--radius-xl);width:min(540px,96vw);max-height:88dvh;display:flex;flex-direction:column;overflow:hidden" onclick="event.stopPropagation()">
        <div style="padding:14px 18px;border-bottom:1px solid var(--border)">
          <div style="font-size:14px;font-weight:700">Vincular con el equipo real</div>
          <div style="font-size:11.5px;color:var(--text-secondary);margin-top:2px">Venta #${v.id} · cargado a mano como "${esc(it.nombre)}"</div>
        </div>
        <div style="padding:10px 18px;background:${cerrada ? 'var(--amber-light, rgba(255,214,10,.12))' : 'var(--blue-light)'};font-size:11.5px;color:${cerrada ? 'var(--amber)' : 'var(--blue)'}">
          ${cerrada
            ? 'La venta está <b>cerrada</b>: la unidad que elijas <b>sale del inventario</b> como vendida.'
            : 'La venta está <b>abierta</b>: la unidad queda <b>Reservada</b> y no se descuenta hasta que se cobre el saldo.'}
        </div>
        <div style="padding:10px 18px 0">
          <input type="text" id="asig-buscar" placeholder="Buscar en el stock…" oninput="Ventas._filtrarCandidatos()" style="width:100%;font-size:12px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px;background:var(--bg-secondary);color:var(--text)">
        </div>
        <div id="asig-lista" style="padding:10px 18px;overflow-y:auto;flex:1">
          ${cands.length ? cands.map(p => `
            <div class="asig-fila" data-nombre="${esc(p.nombre.toLowerCase())}" style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid var(--border)">
              <div style="min-width:0">
                <div style="font-size:12.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.nombre)}</div>
                <div style="font-size:10.5px;color:var(--text-secondary)">
                  ${State.getStock(p)} und · costo ${State.fmtUSD(p.costoUSD)}${(p.imeis || [])[0] ? ` · IMEI ${esc(p.imeis[0])}` : ' · sin IMEI'}
                  ${(p.estadoInventario || 'disponible') !== 'disponible' ? ` · ${esc(window.Stock?.ESTADO_INV_LABEL[p.estadoInventario] || p.estadoInventario)}` : ''}
                </div>
              </div>
              <button class="btn btn-sm btn-primary" style="flex-shrink:0" onclick="Ventas._confirmarAsignar(${v.id}, ${itemIdx}, '${esc(String(p.id))}')">Elegir</button>
            </div>`).join('')
            : '<div style="padding:20px 0;text-align:center;color:var(--text-secondary);font-size:12px">No hay unidades disponibles en el stock.<br>Primero recibí el lote desde Proveedores.</div>'}
        </div>
        <div style="padding:12px 18px;border-top:1px solid var(--border);display:flex;justify-content:flex-end">
          <button class="btn" onclick="document.getElementById('asignar-stock-overlay').remove()">Cancelar</button>
        </div>
      </div>`;
    div.addEventListener('click', e => { if (e.target === div) div.remove(); });
    document.body.appendChild(div);
    setTimeout(() => document.getElementById('asig-buscar')?.focus(), 60);
  },

  _filtrarCandidatos() {
    const q = (document.getElementById('asig-buscar')?.value || '').toLowerCase().trim();
    document.querySelectorAll('#asig-lista .asig-fila').forEach(el => {
      el.style.display = !q || (el.dataset.nombre || '').includes(q) ? '' : 'none';
    });
  },

  async _confirmarAsignar(ventaId, itemIdx, stockId) {
    const r = await this.asignarStockReal(ventaId, itemIdx, stockId);
    // OJO: `asignarStockReal` devuelve un OBJETO. Un `if (!r)` nunca sería
    // verdadero —todo objeto es truthy— y un fallo seguiría como si fuera éxito.
    // Si no se hizo nada, el modal queda abierto para corregir y reintentar.
    if (!r.ok && !r.parcial) return;
    // Con `parcial` el vínculo SÍ quedó hecho: hay que cerrar y refrescar para
    // que se vea, aunque el descuento o la reserva hayan fallado.
    document.getElementById('asignar-stock-overlay')?.remove();
    this.viewSale(ventaId);
  },

  // Unidades del stock que se pueden vincular a un item manual: con unidades,
  // no vendidas, y priorizando las que se parecen al nombre que se escribió.
  candidatosStockPara(nombreItem) {
    const norm = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const palabras = norm(nombreItem).split(' ').filter(w => w.length > 2);
    return State.stock
      .filter(p => State.getStock(p) > 0 && (p.estadoInventario || 'disponible') !== 'vendido')
      .map(p => {
        const n = norm(p.nombre);
        return { p, puntaje: palabras.filter(w => n.includes(w)).length };
      })
      .sort((a, b) => b.puntaje - a.puntaje || a.p.nombre.localeCompare(b.p.nombre, 'es'))
      .map(x => x.p);
  },

  openNew() {
    const pendiente = this.hayBorradorPendiente();
    if (pendiente && pendiente.draft && (pendiente.draft.items?.length || pendiente.draft.cliente)) {
      this.mostrarRecuperarBorrador(pendiente);
      return;
    }
    this.draft = { cliente: '', clienteTel: '', clienteDni: '', clienteEmail: '', tipoVenta: 'minorista', vendedor: '', fechaVenta: new Date().toISOString().slice(0,10), tradeIn: null, deudaVenta: null, items: [], pagos: [], comisionVendedor: 0 };
    this.step = 0;
    this.selectedStockIds = []; this._selectedRegalo = {};
    this.invMode = 'manual';
    this._manualEsRegalo = false;
    this.showModal();
  },

  mostrarRecuperarBorrador(pendiente) {
    const host = document.getElementById('venta-modal-host');
    const minsAtras = Math.round((Date.now() - pendiente.guardadoEn) / 60000);
    host.innerHTML = `
      <div style="position:fixed;inset:0;background:rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;z-index:200" onclick="if(event.target===this)Ventas.closeModal()">
        <div style="width:380px;max-width:92vw;background:var(--bg-elevated);border-radius:14px;padding:20px" onclick="event.stopPropagation()">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px">
            <h3 style="font-size:15px;font-weight:600">⚠️ Venta sin terminar</h3>
            <button onclick="Ventas.closeModal()" style="background:none;border:none;cursor:pointer;font-size:20px;color:var(--red);line-height:1;padding:0 2px">✕</button>
          </div>
          <p style="font-size:12.5px;color:var(--text-secondary);margin-bottom:14px">
            Había una venta en progreso para <b>${pendiente.draft.cliente || 'un cliente'}</b>
            (${pendiente.draft.items?.length || 0} ítem(s)), hace ${minsAtras < 1 ? 'menos de un minuto' : minsAtras + ' min'}.
            ¿Querés continuarla o empezar de cero?
          </p>
          <div style="display:flex;gap:8px;justify-content:flex-end">
            <button class="btn" onclick="Ventas.descartarBorradorYEmpezarNueva()">Empezar de cero</button>
            <button class="btn btn-primary" onclick="Ventas.recuperarBorrador()">▶ Continuar</button>
          </div>
        </div>
      </div>
    `;
  },
  recuperarBorrador() {
    const pendiente = this.hayBorradorPendiente();
    if (!pendiente) { this.openNew(); return; }
    this.draft = pendiente.draft;
    this.step = pendiente.step || 0;
    this.selectedStockIds = []; this._selectedRegalo = {};
    this.invMode = 'manual';
    this._manualEsRegalo = false;
    this.showModal();
    toast('Venta recuperada. Revisá los datos antes de continuar.');
  },
  descartarBorradorYEmpezarNueva() {
    this.borrarBorrador();
    this.draft = { cliente: '', clienteTel: '', clienteDni: '', clienteEmail: '', tipoVenta: 'minorista', vendedor: '', fechaVenta: new Date().toISOString().slice(0,10), tradeIn: null, deudaVenta: null, items: [], pagos: [], comisionVendedor: 0 };
    this.step = 0;
    this.selectedStockIds = []; this._selectedRegalo = {};
    this.invMode = 'manual';
    this._manualEsRegalo = false;
    this.showModal();
  },

  showModal() {
    const host = document.getElementById('venta-modal-host');
    const mobile = this.isMobile();
    const overlay = mobile
      ? 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:200;display:flex;flex-direction:column;justify-content:flex-end'
      : 'position:fixed;inset:0;background:rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;z-index:200';
    const card = mobile
      ? 'display:flex;flex-direction:column;max-height:96dvh;background:var(--bg-elevated);border-radius:18px 18px 0 0;overflow:hidden'
      : 'width:600px;max-width:94vw;max-height:88vh;background:var(--bg-elevated);border-radius:14px;display:flex;flex-direction:column;overflow:hidden';
    host.innerHTML = `
      <div style="${overlay}" onkeydown="if(event.key==='Enter'){event.preventDefault();}">
        <div style="${card}">
          <div style="padding:${mobile?'10px 14px':'14px 20px'};border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;flex-shrink:0">
            <h3 style="font-size:${mobile?'14px':'15px'};font-weight:600">Nueva venta</h3>
            <button onclick="Ventas.closeModal()" style="background:none;border:none;cursor:pointer;color:var(--red);font-size:22px;line-height:1;padding:2px 6px;border-radius:6px;transition:background .15s" onmouseover="this.style.background='rgba(239,68,68,.12)'" onmouseout="this.style.background='none'">✕</button>
          </div>
          <div style="padding:${mobile?'10px 14px':'14px 20px'};border-bottom:1px solid var(--border);display:flex;gap:${mobile?'2px':'4px'};flex-shrink:0" id="venta-stepper"></div>
          <div style="flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:${mobile?'14px':'18px 20px'}" id="venta-step-body"></div>
          <div style="padding:${mobile?'10px 14px':'13px 20px'};border-top:1px solid var(--border);display:flex;justify-content:space-between;flex-shrink:0">
            <button class="btn" id="venta-btn-prev" onclick="Ventas.prevStep()">Anterior</button>
            <button class="btn btn-primary" id="venta-btn-next" onclick="Ventas.nextStep()">Siguiente</button>
          </div>
        </div>
      </div>
    `;
    this.renderStep();
  },
  closeModal() {
    document.getElementById('venta-modal-host').innerHTML = '';
    this.borrarBorrador();
  },

  renderStep() {
    const mobile = this.isMobile();
    document.getElementById('venta-stepper').innerHTML = this.STEPS.map((s, i) => {
      const done = i < this.step, active = i === this.step;
      return `<div style="flex:1;text-align:center">
        <div style="width:${mobile?'22px':'24px'};height:${mobile?'22px':'24px'};border-radius:50%;background:${done||active?'var(--blue)':'var(--bg-secondary)'};color:${done||active?'#fff':'var(--text-secondary)'};display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:600">${done?'✓':i+1}</div>
        ${mobile?`<div style="font-size:8px;color:${active?'var(--blue)':'var(--text-secondary)'};margin-top:1px;font-weight:${active?'600':'400'}">${s}</div>` : `<div style="font-size:9.5px;color:${active?'var(--blue)':'var(--text-secondary)'};margin-top:2px;font-weight:${active?'600':'400'}">${s}</div>`}
      </div>`;
    }).join('');
    document.getElementById('venta-btn-prev').style.opacity = this.step === 0 ? '0.4' : '1';
    document.getElementById('venta-btn-next').textContent = this.step === 4 ? 'Confirmar venta' : 'Siguiente';

    const body = document.getElementById('venta-step-body');
    if (this.step === 0) body.innerHTML = this.stepCliente();
    else if (this.step === 1) body.innerHTML = this.stepTradeIn();
    else if (this.step === 2) body.innerHTML = this.stepItems();
    else if (this.step === 3) body.innerHTML = this.stepPagos();
    else body.innerHTML = this.stepConfirm();
  },

  _formRow(cols) {
    const mobile = this.isMobile();
    return `<div style="display:grid;grid-template-columns:${mobile?'1fr':cols};gap:10px;margin-bottom:10px">`;
  },
  _lbl(text) { return `<label style="font-size:11px;color:var(--text-secondary);font-weight:600;display:block;margin-bottom:4px">${text}</label>`; },
  _inp(style='') { return `width:100%;font-size:${this.isMobile()?'14px':'12px'};padding:${this.isMobile()?'9px 10px':'7px 10px'};border:1px solid var(--border-strong);border-radius:8px;${style}`; },
  _sel(style='') { return `width:100%;font-size:${this.isMobile()?'14px':'12px'};padding:${this.isMobile()?'9px 10px':'7px 10px'};border:1px solid var(--border-strong);border-radius:8px;background:var(--bg-secondary);color:var(--text);${style}`; },

  _clientesGuardados() {
    const mapa = {};
    [...State.ventas].sort((a,b) => (b.id||0)-(a.id||0)).forEach(v => {
      const nombre = (v.cliente||'').trim();
      if (!nombre || nombre === 'Consumidor final') return;
      if (!mapa[nombre.toLowerCase()]) mapa[nombre.toLowerCase()] = { nombre, tel: v.clienteTel||'', dni: v.clienteDni||'', email: v.clienteEmail||'' };
    });
    return Object.values(mapa);
  },

  stepCliente() {
    const d = this.draft;
    return `
      <style>
        #vf-cliente-wrap { position:relative; }
        #vf-cliente-suggestions { position:absolute; top:100%; left:0; right:0; background:var(--card-bg,#1e1e1e); border:1px solid var(--border,#333); border-radius:8px; z-index:999; max-height:200px; overflow-y:auto; display:none; box-shadow:0 4px 16px rgba(0,0,0,.4); }
        #vf-cliente-suggestions div { padding:10px 14px; cursor:pointer; font-size:13px; border-bottom:1px solid var(--border,#2a2a2a); }
        #vf-cliente-suggestions div:last-child { border-bottom:none; }
        #vf-cliente-suggestions div:hover { background:var(--blue,.2); background-color:rgba(59,130,246,.15); }
        #vf-cliente-suggestions .sug-sub { font-size:11px; color:var(--text-secondary,#999); margin-top:2px; }
      </style>
      ${this._formRow('1fr 1fr')}
        <div>${this._lbl('Nombre del cliente')}<div id="vf-cliente-wrap"><input type="text" id="vf-cliente" value="${d.cliente||''}" placeholder="Consumidor final" style="${this._inp()}" autocomplete="off" oninput="Ventas._filtrarClientes(this.value)"><div id="vf-cliente-suggestions"></div></div></div>
        <div>${this._lbl('Teléfono')}<input type="text" id="vf-cliente-tel" value="${d.clienteTel||''}" placeholder="ej: 3413686909" style="${this._inp()}" inputmode="tel"></div>
      </div>
      ${this._formRow('1fr 1fr')}
        <div>${this._lbl('DNI')}<input type="text" id="vf-cliente-dni" value="${d.clienteDni||''}" placeholder="ej: 34139974" style="${this._inp()}" inputmode="numeric"></div>
        <div>${this._lbl('Email <span style="font-weight:400;color:var(--text-secondary)">(opcional)</span>')}<input type="email" id="vf-cliente-email" value="${d.clienteEmail||''}" placeholder="ej: cliente@gmail.com" style="${this._inp()}" inputmode="email"></div>
      </div>
      ${this._formRow('1fr 1fr 1fr')}
        <div>${this._lbl('Tipo de venta')}<select id="vf-tipo-venta" style="${this._sel()}">
          <option value="minorista" ${(d.tipoVenta||'minorista')==='minorista'?'selected':''}>Minorista</option>
          <option value="mayorista" ${d.tipoVenta==='mayorista'?'selected':''}>Mayorista</option>
          <option value="revendedor" ${d.tipoVenta==='revendedor'?'selected':''}>Revendedor</option>
        </select></div>
        <div>${this._lbl('Vendedor')}<select id="vf-vendedor" style="${this._sel()}">
          <option value="">Seleccionar</option>
          ${State.personas.map(p=>`<option ${d.vendedor===p?'selected':''}>${p}</option>`).join('')}
        </select></div>
        <div>${this._lbl('Fecha de venta')}<input type="date" id="vf-fecha-venta" value="${d.fechaVenta||new Date().toISOString().slice(0,10)}" max="${new Date().toISOString().slice(0,10)}" style="${this._inp()}"></div>
      </div>
    `;
  },

  _filtrarClientes(query) {
    const box = document.getElementById('vf-cliente-suggestions');
    if (!box) return;
    const q = query.trim().toLowerCase();
    if (!q) { box.style.display = 'none'; return; }
    const matches = this._clientesGuardados().filter(c => c.nombre.toLowerCase().includes(q)).slice(0, 8);
    if (!matches.length) { box.style.display = 'none'; return; }
    box.innerHTML = matches.map(c => `
      <div onclick="Ventas._seleccionarCliente(${JSON.stringify(c).replace(/"/g,'&quot;')})">
        ${c.nombre}
        ${c.tel || c.dni ? `<div class="sug-sub">${[c.tel, c.dni ? 'DNI: '+c.dni : ''].filter(Boolean).join(' · ')}</div>` : ''}
      </div>`).join('');
    box.style.display = 'block';
    // Cerrar al hacer click fuera
    const cerrar = (e) => { if (!box.contains(e.target) && e.target.id !== 'vf-cliente') { box.style.display='none'; document.removeEventListener('click', cerrar); } };
    document.addEventListener('click', cerrar);
  },

  _seleccionarCliente(c) {
    const inp = document.getElementById('vf-cliente');
    const tel = document.getElementById('vf-cliente-tel');
    const dni = document.getElementById('vf-cliente-dni');
    const email = document.getElementById('vf-cliente-email');
    if (inp) inp.value = c.nombre;
    if (tel && c.tel) tel.value = c.tel;
    if (dni && c.dni) dni.value = c.dni;
    if (email && c.email) email.value = c.email;
    const box = document.getElementById('vf-cliente-suggestions');
    if (box) box.style.display = 'none';
  },

  _TI_CATS: [
    { k:'iphone', label:'iPhone', icon:'ti-device-mobile' },
    { k:'android', label:'Android', icon:'ti-device-mobile' },
    { k:'mac', label:'Mac', icon:'ti-device-laptop' },
    { k:'ipad', label:'iPad', icon:'ti-device-ipad' },
    { k:'watch', label:'Apple Watch', icon:'ti-device-watch' },
    { k:'audio', label:'Audio', icon:'ti-headphones' },
    { k:'otro', label:'Personalizado', icon:'ti-box' },
  ],
  _tiCat: 'iphone',

  stepTradeIn() {
    const d = this.draft;
    const active = !!d.tradeIn;
    const cat = d.tradeIn?.cat || this._tiCat || 'iphone';
    const STORAGE = ['32GB','64GB','128GB','256GB','512GB','1TB','2TB'];
    const COLORES = ['Negro','Blanco','Azul','Verde','Rosa','Rojo','Titanio Natural','Titanio Azul','Titanio Negro','Plata','Dorado','Gris Espacial','Otro'];
    const ESTADO = ['Nuevo / Sellado','Excelente','Muy bueno','Bueno','Con detalles'];
    const GRADO = ['Sin grado','A+','A','B','C'];
    const modelos = Stock.MODELOS_POR_CAT[cat] || [];
    const hasSpecs = ['iphone','android','mac','ipad'].includes(cat);
    const hasBat = ['iphone','android','ipad'].includes(cat);
    const ti = d.tradeIn || {};

    const INPUT = 'width:100%;font-size:12px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px;background:var(--bg-secondary);color:var(--text)';
    const LABEL = 'font-size:11px;color:var(--text-secondary);font-weight:600;display:block;margin-bottom:4px';

    return `
      <!-- Checkbox principal -->
      <label style="display:flex;align-items:flex-start;gap:10px;font-size:13px;cursor:pointer;background:var(--bg-secondary);border:1px solid var(--border);border-radius:10px;padding:12px 14px;margin-bottom:14px">
        <input type="checkbox" id="vf-ti-active" ${active?'checked':''} onchange="Ventas.toggleTI()" style="margin-top:2px;width:15px;height:15px;flex-shrink:0">
        <span><b>El cliente entrega un producto como parte de pago</b><br><span style="font-size:11px;color:var(--text-secondary)">Se descuenta del total y el equipo se suma al stock automáticamente.</span></span>
      </label>

      <div id="vf-ti-form" style="display:${active?'flex':'none'};flex-direction:column;gap:14px">

        <!-- Revisar antes de vender -->
        <div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:10px;padding:12px 14px">
          <label style="display:flex;align-items:flex-start;gap:10px;cursor:pointer;font-size:12.5px">
            <input type="checkbox" id="vf-ti-revisar" ${ti.revisar?'checked':''} style="margin-top:2px;width:14px;height:14px;flex-shrink:0">
            <span><b>Mandar a revisar en servicio técnico antes de ponerlo a la venta</b><br>
            <span style="font-size:11px;color:var(--blue)">El equipo entra como "En revisión": no se puede vender ni aparece en el catálogo, y queda en Servicio técnico → A revisar hasta que lo marques disponible.</span></span>
          </label>
        </div>

        <!-- Categoría -->
        <div>
          <label style="${LABEL}">Categoría de Producto *</label>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px" id="ti-cat-grid">
            ${this._TI_CATS.map(c => `
              <div onclick="Ventas.tiSelectCat('${c.k}')" data-ticat="${c.k}"
                style="border:1.5px solid ${cat===c.k?'var(--blue)':'var(--border)'};background:${cat===c.k?'var(--blue-light)':'var(--bg)'};border-radius:8px;padding:8px 4px;text-align:center;cursor:pointer">
                <i class="ti ${c.icon}" style="font-size:18px;color:${cat===c.k?'var(--blue)':'var(--text-secondary)'};display:block;margin-bottom:3px"></i>
                <span style="font-size:9.5px;color:${cat===c.k?'var(--blue)':'var(--text-secondary)'};font-weight:${cat===c.k?'600':'400'}">${c.label}</span>
              </div>`).join('')}
          </div>
        </div>

        <div id="ti-detalle">
          ${this._tiDetalleHTML(cat, ti)}
        </div>

      </div>`;
  },

  // Capacidades y colores que corresponden al modelo del equipo recibido. Sin
  // modelo elegido, o con uno escrito a mano que el catálogo no conoce, no hay
  // nada que acotar y se ofrece la lista general. La fuente es la misma que usa
  // el formulario de Stock, para que las dos pantallas nunca discrepen.
  _tiSpecs(modelo) {
    const S = window.Stock;
    if (!modelo || !S) return { s: S?.STORAGE_OPCIONES || [], c: S?.COLOR_OPCIONES || [] };
    return S.specsParaModelo(modelo);
  },

  // Modelo que tiene elegido el formulario: el del desplegable o, con "Otro
  // (escribir)", el que se escribió. Así un modelo cargado a mano también
  // recibe sus propios colores y no la lista de todos.
  _tiModeloActual() {
    const sel = document.getElementById('vf-ti-modelo')?.value || '';
    return sel === '__otro__'
      ? (document.getElementById('vf-ti-modelo-otro')?.value || '').trim()
      : sel;
  },

  // <option>s de un desplegable. Si lo que ya estaba elegido no está en la lista
  // se conserva igual (marcado), así abrir un canje cargado antes no lo borra
  // en silencio. "Otro" queda siempre, una sola vez.
  _tiOpciones(lista, actual, conOtro) {
    const vals = (lista || []).filter(v => v.toLowerCase() !== 'otro');
    const a = String(actual || '');
    const igual = v => v.toLowerCase() === a.toLowerCase();
    const esOtro = a.toLowerCase() === 'otro';
    if (a && !esOtro && !vals.some(igual)) vals.push(a);
    if (conOtro) vals.push('Otro');
    return vals.map(v => `<option ${a && igual(v) ? 'selected' : ''}>${State.esc(v)}</option>`).join('');
  },

  // Al cambiar el modelo se rehacen capacidad y color. Si el valor que había
  // existe también en el modelo nuevo se respeta; si no, queda vacío y hay que
  // elegir (mismo criterio que el canje de Presupuestos).
  // "Otro" en el color abre un campo para escribirlo (si no, se guardaba la
  // palabra "Otro"). Vacío conserva "Otro", como antes.
  // `enfocar` sólo lo pasa el desplegable al elegir "Otro"; refrescar las
  // listas al escribir el modelo no debe robarle el foco.
  tiColorToggle(enfocar = false) {
    const sel = document.getElementById('vf-ti-color');
    const otro = document.getElementById('vf-ti-color-otro');
    if (!sel || !otro) return;
    const abrir = sel.value === 'Otro';
    otro.style.display = abrir ? 'block' : 'none';
    if (abrir) { if (enfocar && !otro.value) otro.focus(); } else otro.value = '';
  },

  tiRefrescarSpecs() {
    const selM = document.getElementById('vf-ti-modelo');
    if (!selM) return;
    const specs = this._tiSpecs(this._tiModeloActual());
    const poner = (id, lista, conOtro) => {
      const el = document.getElementById(id);
      if (!el) return;
      const antes = el.value;
      const vals = (lista || []).filter(v => v.toLowerCase() !== 'otro');
      if (conOtro) vals.push('Otro');
      el.innerHTML = '<option value="">Seleccionar</option>' + vals.map(v => `<option>${State.esc(v)}</option>`).join('');
      if (antes && vals.some(v => v.toLowerCase() === antes.toLowerCase())) el.value = vals.find(v => v.toLowerCase() === antes.toLowerCase());
    };
    poner('vf-ti-storage', specs.s, false);
    poner('vf-ti-color', specs.c, true);
    this.tiColorToggle();
  },

  _tiDetalleHTML(cat, ti={}) {
    const _specsTI = this._tiSpecs(ti.modelo || '');
    const _colorOtro = String(ti.color || '').toLowerCase() === 'otro';
    const ESTADO = ['Nuevo / Sellado','Excelente','Muy bueno','Bueno','Con detalles'];
    const GRADO = ['Sin grado','A+','A','B','C'];
    const modelos = Stock.MODELOS_POR_CAT[cat] || [];
    const hasSpecs = ['iphone','android','mac','ipad'].includes(cat);
    const hasBat = ['iphone','android','ipad'].includes(cat);
    const LABEL_ST = 'font-size:11px;color:var(--text-secondary);font-weight:600;display:block;margin-bottom:4px';
    const INPUT_ST = 'width:100%;font-size:12px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px;background:var(--bg-secondary);color:var(--text)';
    const catLabel = this._TI_CATS.find(c=>c.k===cat)?.label || cat;

    return `
      <div style="font-size:13px;font-weight:700;margin-bottom:10px">Detalles del ${catLabel}</div>

      ${cat !== 'otro' ? `
      <!-- IMEI + Modelo -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px">
        <div>
          <label style="${LABEL_ST}">IMEI <span style="font-weight:400">(Opcional)</span></label>
          <input type="text" id="vf-ti-imei" value="${ti.imei||''}" placeholder="123456789012345" style="${INPUT_ST};font-family:monospace">
          <div style="font-size:10px;color:var(--text-secondary);margin-top:3px">Podés dejarlo vacío. Se permite vender sin IMEI.</div>
        </div>
        <div>
          <label style="${LABEL_ST}">Modelo *</label>
          <select id="vf-ti-modelo" onchange="Ventas.tiToggleModeloOtro()" style="${INPUT_ST}">
            <option value="">Seleccionar modelo</option>
            ${modelos.map(m=>`<option ${ti.modelo===m?'selected':''}>${m}</option>`).join('')}
            <option value="__otro__" ${ti.modelo && !modelos.includes(ti.modelo)?'selected':''}>Otro (escribir)</option>
          </select>
          <input type="text" id="vf-ti-modelo-otro" oninput="Ventas.tiRefrescarSpecs()" value="${ti.modelo && !modelos.includes(ti.modelo)?ti.modelo:''}" placeholder="Escribí el modelo" style="${INPUT_ST};margin-top:6px;display:${ti.modelo && !modelos.includes(ti.modelo)?'block':'none'}">
        </div>
      </div>` : `
      <!-- Nombre libre -->
      <div style="margin-bottom:12px">
        <label style="${LABEL_ST}">Nombre del producto *</label>
        <input type="text" id="vf-ti-nombre-libre" value="${ti.modelo||''}" placeholder="ej: Auriculares Sony WH-1000XM5" style="${INPUT_ST}">
      </div>`}

      ${hasSpecs ? `
      <!-- Storage + Color -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px">
        <div>
          <label style="${LABEL_ST}">Storage *</label>
          <select id="vf-ti-storage" style="${INPUT_ST}">
            <option value="">Seleccionar almacenamiento</option>
            ${this._tiOpciones(_specsTI.s, ti.storage, false)}
          </select>
        </div>
        <div>
          <label style="${LABEL_ST}">Color *</label>
          <select id="vf-ti-color" onchange="Ventas.tiColorToggle(true)" style="${INPUT_ST}">
            <option value="">Seleccionar color</option>
            ${this._tiOpciones(_specsTI.c, ti.color, true)}
          </select>
          <input type="text" id="vf-ti-color-otro" placeholder="Escribí el color" style="${INPUT_ST};margin-top:6px;display:${_colorOtro ? 'block' : 'none'}">
        </div>
      </div>` : ''}

      ${hasBat ? `
      <!-- Batería + Estado -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px">
        <div>
          <label style="${LABEL_ST}">Batería %</label>
          <input type="number" id="vf-ti-bateria" value="${ti.bateriaPct||''}" placeholder="85" min="0" max="100" style="${INPUT_ST}">
        </div>
        <div>
          <label style="${LABEL_ST}">Estado del Producto</label>
          <select id="vf-ti-estado" style="${INPUT_ST}">
            <option value="">Seleccionar</option>
            ${ESTADO.map(e=>`<option ${ti.estadoProducto===e?'selected':''}>${e}</option>`).join('')}
          </select>
        </div>
      </div>
      ${cat === 'iphone' ? `
      <!-- 0.3.0 (decisión 2.4): el iPhone usado del canje entra con su estado funcional. -->
      <div style="margin-bottom:12px">
        <label style="${LABEL_ST}">Estado funcional (obligatorio en un iPhone usado)</label>
        <select id="vf-ti-funcional" style="${INPUT_ST}">
          <option value="">Seleccionar</option>
          ${State.ESTADO_FUNCIONAL_OPCIONES.map(e=>`<option ${ti.estadoFuncional===e?'selected':''}>${e}</option>`).join('')}
        </select>
      </div>` : ''}` : ''}

      <!-- Grado -->
      <div style="margin-bottom:12px">
        <label style="${LABEL_ST}">Grado estético</label>
        <select id="vf-ti-grado" style="${INPUT_ST}">
          ${GRADO.map(g=>`<option ${(ti.grado||'Sin grado')===g?'selected':''}>${g}</option>`).join('')}
        </select>
        <div style="font-size:10px;color:var(--text-secondary);margin-top:3px">Opcional. Califica el estado estético del equipo recibido (A+ excelente — C con marcas visibles).</div>
      </div>

      <!-- Valor tomado -->
      <div style="margin-bottom:12px">
        <label style="${LABEL_ST}">Valor en que se toma el producto *</label>
        <input type="number" id="vf-ti-valor" value="${ti.valor||''}" placeholder="ej: 500" style="${INPUT_ST}">
        <div style="font-size:10px;color:var(--text-secondary);margin-top:3px">Este valor se restará automáticamente del total de la venta</div>
      </div>

      <!-- Notas -->
      <div style="margin-bottom:12px">
        <label style="${LABEL_ST}">Notas del Producto</label>
        <textarea id="vf-ti-notas" placeholder="Describe el estado del producto, rayones, golpes, etc..." maxlength="200"
          style="${INPUT_ST};resize:vertical;min-height:70px">${ti.notas||''}</textarea>
        <div style="font-size:10px;color:var(--text-secondary);margin-top:3px">Máximo 200 caracteres</div>
      </div>

      <!-- Depósito -->
      <div>
        <label style="${LABEL_ST}"><i class="ti ti-building-warehouse" style="font-size:11px"></i> Depósito</label>
        <select id="vf-ti-custodio" style="${INPUT_ST}">
          ${State.personas.map(p=>`<option ${ti.custodio===p?'selected':''}>${p}</option>`).join('')}
        </select>
      </div>
    `;
  },

  tiSelectCat(cat) {
    this._tiCat = cat;
    // Actualizar grilla visual
    document.querySelectorAll('[data-ticat]').forEach(el => {
      const active = el.dataset.ticat === cat;
      el.style.borderColor = active ? 'var(--blue)' : 'var(--border)';
      el.style.background = active ? 'var(--blue-light)' : 'var(--bg)';
      el.querySelector('i').style.color = active ? 'var(--blue)' : 'var(--text-secondary)';
      el.querySelector('span').style.color = active ? 'var(--blue)' : 'var(--text-secondary)';
      el.querySelector('span').style.fontWeight = active ? '600' : '400';
    });
    // Re-render solo la sección de detalles
    document.getElementById('ti-detalle').innerHTML = this._tiDetalleHTML(cat, this.draft.tradeIn || {});
  },

  tiToggleModeloOtro() {
    const val = document.getElementById('vf-ti-modelo')?.value;
    const otro = document.getElementById('vf-ti-modelo-otro');
    if (otro) otro.style.display = val === '__otro__' ? 'block' : 'none';
    this.tiRefrescarSpecs();
  },

  toggleTI() {
    const active = document.getElementById('vf-ti-active').checked;
    document.getElementById('vf-ti-form').style.display = active ? 'flex' : 'none';
  },

  _leerTradeIn() {
    const active = document.getElementById('vf-ti-active')?.checked;
    if (!active) return null;
    const cat = this._tiCat || 'iphone';
    let modelo = '';
    if (cat === 'otro') {
      modelo = document.getElementById('vf-ti-nombre-libre')?.value.trim() || '';
    } else {
      const sel = document.getElementById('vf-ti-modelo')?.value;
      modelo = sel === '__otro__' ? (document.getElementById('vf-ti-modelo-otro')?.value.trim() || '') : (sel || '');
    }
    return {
      cat,
      modelo,
      imei: document.getElementById('vf-ti-imei')?.value.trim() || '',
      storage: document.getElementById('vf-ti-storage')?.value || '',
      color: (() => {
        const v = document.getElementById('vf-ti-color')?.value || '';
        return v === 'Otro' ? ((document.getElementById('vf-ti-color-otro')?.value || '').trim() || 'Otro') : v;
      })(),
      bateriaPct: State.bateriaDeTexto(document.getElementById('vf-ti-bateria')?.value),
      estadoProducto: document.getElementById('vf-ti-estado')?.value || '',
      estadoFuncional: cat === 'iphone' ? (document.getElementById('vf-ti-funcional')?.value || null) : null,
      grado: document.getElementById('vf-ti-grado')?.value || 'Sin grado',
      valor: parseFloat(document.getElementById('vf-ti-valor')?.value) || 0,
      notas: document.getElementById('vf-ti-notas')?.value.trim() || '',
      custodio: document.getElementById('vf-ti-custodio')?.value || '',
      revisar: document.getElementById('vf-ti-revisar')?.checked || false,
    };
  },

  stepItems() {
    const d = this.draft;
    const total = d.items.reduce((s, i) => s + i.precio, 0) - (d.tradeIn?.valor || 0);
    return `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <b>Ítems agregados</b><span style="font-size:14px;font-weight:600;color:var(--blue)">${State.fmtUSD(Math.max(0,total))}</span>
      </div>
      ${d.items.map((it, idx) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:7px 10px;background:var(--bg-secondary);border-radius:8px;margin-bottom:5px;font-size:12px;gap:8px">
        <div style="flex:1;min-width:0">
          <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${it.nombre}${it.regalo?` <span style="font-size:10px;color:var(--green)">🎁 regalo</span>`:''}</div>
          ${it.imei?`<div style="font-size:10px;color:var(--text-secondary);font-family:monospace">IMEI: ${it.imei}</div>`:''}
          ${it.regalo?`<div style="font-size:10px;color:var(--text-secondary)">Costo: USD ${it.costo||0} (impacta en margen)</div>`:''}
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
          ${it.regalo ? `<span style="font-size:12px;font-weight:600;color:var(--green)">Gratis</span>` : `<span style="font-size:10px;color:var(--text-secondary)">USD</span>
          <input type="number" value="${it.precio}" min="0" step="0.01"
            onchange="Ventas.editItemPrecio(${idx},this.value)"
            style="width:72px;font-size:12px;font-weight:600;padding:3px 6px;border:1px solid var(--border-strong);border-radius:6px;background:var(--bg);color:var(--text);text-align:right">`}
          <button onclick="Ventas.removeItem(${idx})" title="Quitar" style="background:none;border:none;cursor:pointer;font-size:17px;padding:2px 4px;border-radius:5px;opacity:0.75;line-height:1" onmouseover="this.style.opacity=1" onmouseout="this.style.opacity=0.75">🗑️</button>
        </div>
      </div>`).join('')}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0">
        <button class="btn ${this.invMode==='manual'?'btn-primary':''}" onclick="Ventas.setInvMode('manual')">Carga manual</button>
        <button class="btn ${this.invMode==='inventario'?'btn-primary':''}" onclick="Ventas.setInvMode('inventario')">Desde inventario</button>
      </div>
      <div id="vf-item-form">${this.invMode === 'manual' ? this.manualItemForm() : this.inventoryForm()}</div>
    `;
  },
  setInvMode(m) { this.invMode = m; this._invFiltro = ''; this._manualEsRegalo = false; document.getElementById('venta-step-body').innerHTML = this.stepItems(); },

  _manualEsRegalo: false,
  manualItemForm() {
    const mobile = this.isMobile();
    const inp = `width:100%;font-size:${mobile?'16px':'12px'};padding:${mobile?'10px 12px':'7px 10px'};border:1px solid var(--border-strong);border-radius:8px;box-sizing:border-box`;
    const esRegalo = this._manualEsRegalo;
    return `
      <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:8px">
        <input type="text" id="vf-m-nombre" placeholder="Nombre del producto *" style="${inp}">
        <label style="display:flex;align-items:center;gap:6px;font-size:11.5px;cursor:pointer;padding:5px 9px;border-radius:6px;border:1px solid ${esRegalo?'var(--green)':'var(--border)'};background:${esRegalo?'rgba(34,197,94,.1)':'var(--bg-secondary)'};width:fit-content">
          <input type="checkbox" id="vf-m-regalo" ${esRegalo?'checked':''} onchange="Ventas._toggleRegaloManual(this.checked)" style="accent-color:var(--green);cursor:pointer">
          <span>🎁 Es un regalo (sin cargo)</span>
        </label>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <div>
            <div style="font-size:10px;color:var(--text-secondary);margin-bottom:3px">Precio venta (USD)${esRegalo?'':' *'}</div>
            <input type="number" id="vf-m-precio" placeholder="0" value="${esRegalo?'0':''}" ${esRegalo?'disabled':''} style="${inp};opacity:${esRegalo?'0.5':'1'}" inputmode="decimal">
          </div>
          <div>
            <div style="font-size:10px;color:var(--text-secondary);margin-bottom:3px">Costo (USD)${esRegalo?' — impacta en margen':''}</div>
            <input type="number" id="vf-m-costo" placeholder="0" style="${inp}" inputmode="decimal">
          </div>
        </div>
      </div>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="Ventas.addManualItem()"><i class="ti ti-plus"></i> Agregar ítem</button>
    `;
  },
  // Igual que Ventas._toggleRegalo (inventario), pero para la carga manual:
  // un ítem manual regalo no tiene costoUSD de stock del que tirar, así que
  // acá el campo Costo lo sigue completando la persona a mano.
  _toggleRegaloManual(checked) {
    this._manualEsRegalo = checked;
    document.getElementById('venta-step-body').innerHTML = this.stepItems();
  },
  addManualItem() {
    const nombre = document.getElementById('vf-m-nombre').value.trim();
    const esRegalo = this._manualEsRegalo;
    const precio = esRegalo ? 0 : (parseFloat(document.getElementById('vf-m-precio').value) || 0);
    const costo = parseFloat(document.getElementById('vf-m-costo').value) || 0;
    // Un regalo vale $0 a propósito — antes la validación lo rechazaba igual
    // que a un ítem sin cargar, así que no había forma de sumar manualmente
    // algo que no viene de Stock (ej. "Bolsa") como regalo.
    if (!nombre || (!esRegalo && !precio)) { toast('Completá nombre y precio.'); return; }
    this.draft.items.push({ nombre, precio, costo, stockId: null, imei: null, regalo: esRegalo || undefined });
    this._manualEsRegalo = false;
    document.getElementById('venta-step-body').innerHTML = this.stepItems();
    this.guardarBorrador();
  },

  _invFiltro: '',
  _invCatFiltro: 'todos',
  _invCondicion: 'todos', // 'todos' | 'nuevo' | 'usado'

  _CATS_ACCESORIO: ['accesorio', 'audio', 'repuesto', 'herramienta', 'perfumeria', 'decant', 'otro'],
  _CATS_DISPOSITIVO: ['iphone', 'android', 'mac', 'ipad', 'watch'],

  _INV_CHIPS: [
    { key:'todos',       label:'Todos' },
    { key:'iphone',      label:'🍎 iPhone' },
    { key:'android',     label:'🤖 Android' },
    { key:'mac',         label:'💻 Mac' },
    { key:'ipad',        label:'📱 iPad' },
    { key:'watch',       label:'⌚ Watch' },
    { key:'audio',       label:'🎧 Audio' },
    { key:'accesorio',   label:'🔌 Accesorios' },
    { key:'repuesto',    label:'🔧 Repuestos' },
    { key:'herramienta', label:'🛠 Herramientas' },
    { key:'perfumeria',  label:'🌸 Perfumería' },
    { key:'decant',      label:'🧪 Decants' },
    { key:'otro',        label:'📦 Otro' },
  ],

  _CONDICIONES: [
    { k: 'todos', l: 'Todos' },
    { k: 'nuevo', l: '✨ Nuevo' },
    { k: 'usado', l: '🔄 Usado' },
  ],

  // Las dos filas de botones se dibujan juntas y en su propio contenedor.
  // Antes la fila de Nuevo/Usado se dibujaba una sola vez y después se
  // parcheaban a mano los estilos de la fila de rubros nada más: el filtro de
  // condición sí filtraba, pero el botón nunca se pintaba de azul, así que
  // parecía que no hacía nada. Redibujando el bloque entero no hay dos formas
  // de pintar lo mismo, y no se puede volver a desincronizar.
  _invChipsHTML() {
    const pill = (activo, chico) =>
      `padding:${chico ? '4px 10px' : '5px 12px'};border-radius:20px;` +
      `border:1px solid ${activo ? 'var(--blue)' : 'var(--border)'};` +
      `background:${activo ? 'var(--blue)' : 'var(--bg-secondary)'};` +
      `color:${activo ? '#fff' : 'var(--text)'};font-size:${chico ? '11px' : '12px'};` +
      `cursor:pointer;white-space:nowrap;flex-shrink:0`;
    return `
      <div style="display:flex;gap:6px;margin-bottom:6px;overflow-x:auto;-webkit-overflow-scrolling:touch;padding-bottom:2px;scrollbar-width:none">
        ${this._INV_CHIPS.map(c => `<button onclick="Ventas._invCatFiltro='${c.key}';Ventas._renderInvLista()"
          style="${pill(this._invCatFiltro === c.key, false)}">${c.label}</button>`).join('')}
      </div>
      <div style="display:flex;gap:6px;margin-bottom:8px">
        ${this._CONDICIONES.map(c => `<button onclick="Ventas._invCondicion='${c.k}';Ventas._renderInvLista()"
          style="${pill(this._invCondicion === c.k, true)}">${c.l}</button>`).join('')}
      </div>`;
  },

  inventoryForm() {
    return `
      <div id="inv-chips">${this._invChipsHTML()}</div>
      <input id="inv-buscar" type="search" placeholder="Buscar producto..." value="${this._invFiltro || ''}"
        oninput="Ventas._invFiltro=this.value;Ventas._renderInvLista()"
        style="width:100%;padding:9px 12px;border:1px solid var(--border-strong);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px;box-sizing:border-box;margin-bottom:8px;font-family:var(--font)">
      <div id="inv-lista">${this._invListaHTML()}</div>
    `;
  },
  _renderInvLista() {
    // El buscador queda afuera del redibujado a propósito: si se rehiciera
    // también, el cursor saltaría al final con cada letra que se escribe.
    const chips = document.getElementById('inv-chips');
    if (chips) chips.innerHTML = this._invChipsHTML();
    const el = document.getElementById('inv-lista');
    if (el) el.innerHTML = this._invListaHTML();
  },
  _invListaHTML() {
    const q = (this._invFiltro || '').toLowerCase().trim();
    const cat = this._invCatFiltro || 'todos';
    const disponibles = State.stock.filter(s => {
      if (State.getStock(s) <= 0) return false;
      const estado = s.estadoInventario || 'disponible';
      if (estado === 'vendido' || estado === 'eliminado') return false;
      if (q && !s.nombre.toLowerCase().includes(q) && !(s.imeis||[]).some(im=>im.includes(q))) return false;
      if (cat !== 'todos') return s.cat === cat;
      return true;
    }).filter(s => {
      if (this._invCondicion === 'nuevo') return (s.estadoProducto || '') === 'Nuevo / Sellado';
      if (this._invCondicion === 'usado') return (s.estadoProducto || '') !== 'Nuevo / Sellado';
      return true;
    });

    // Expandir: productos con IMEIs → una fila por IMEI; sin IMEIs → una fila por producto
    // Deduplicar por IMEI global para evitar mostrar duplicados de BD
    const filas = [];
    const imeisVistos = new Set();
    disponibles.forEach(s => {
      const precioUSD = s.precioARS && s.cotiz ? +(s.precioARS / s.cotiz).toFixed(2) : 0;
      if (s.imeis && s.imeis.length > 0) {
        s.imeis.forEach(imei => {
          if (!imeisVistos.has(imei)) {
            imeisVistos.add(imei);
            filas.push({ s, imei, key: `${s.id}:${imei}`, precioUSD });
          }
        });
      } else {
        filas.push({ s, imei: null, key: String(s.id), precioUSD });
      }
    });

    return `
      <div style="font-size:11px;color:var(--text-secondary);margin-bottom:8px">${filas.length} unidad${filas.length!==1?'es':''} disponible${filas.length!==1?'s':''}</div>
      <div style="display:flex;flex-direction:column;gap:8px;max-height:240px;overflow-y:auto">
        ${filas.map(({ s, imei, key, precioUSD }) => {
          const sel = this.selectedStockIds.includes(key);
          const esAccesorio = this._CATS_ACCESORIO.includes(s.cat);
          const esRegalo = !!this._selectedRegalo[key];
          return `<div style="border:${sel?'2px solid var(--blue)':'1px solid var(--border)'};background:${sel?'var(--blue-light)':'var(--bg)'};border-radius:8px;padding:9px 11px;font-size:11.5px">
            <div onclick="Ventas.toggleStockSel('${key}')" style="cursor:pointer;margin-bottom:${sel?'8px':'0'}">
              <b style="font-size:12px">${s.nombre}</b><br>
              <span style="color:var(--text-secondary)">Costo: USD ${s.costoUSD}${precioUSD ? ' · Precio sugerido: USD ' + precioUSD : ''}</span>
              ${imei ? `<br><span style="font-family:monospace;font-size:10px;color:var(--blue)">IMEI: ${imei}</span>` : ''}
            </div>
            ${sel ? `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:4px">
              ${esAccesorio ? `<label style="display:flex;align-items:center;gap:5px;font-size:11px;cursor:pointer;padding:3px 8px;border-radius:6px;border:1px solid ${esRegalo?'var(--green)':'var(--border)'};background:${esRegalo?'rgba(34,197,94,.1)':'var(--bg-secondary)'}" onclick="event.stopPropagation()">
                <input type="checkbox" id="inv-regalo-${key}" ${esRegalo?'checked':''} onchange="Ventas._toggleRegalo('${key}',this.checked)" style="accent-color:var(--green);cursor:pointer">
                <span>🎁 Regalo (gratis)</span>
              </label>` : ''}
              <label style="font-size:10px;color:var(--text-secondary);white-space:nowrap">Precio (USD):</label>
              <input type="number" id="inv-precio-${key}" value="${esRegalo ? 0 : (precioUSD || '')}" min="0" step="0.01" placeholder="0"
                ${esRegalo ? 'disabled' : ''}
                style="font-size:13px;font-weight:700;padding:4px 8px;border:1px solid var(--border-strong);border-radius:6px;width:100px;color:var(--text);background:var(--bg-secondary);opacity:${esRegalo?'0.4':'1'}"
                onclick="event.stopPropagation()">
            </div>` : ''}
          </div>`;
        }).join('')}
      </div>
      ${this.selectedStockIds.length ? `<button class="btn btn-green" style="width:100%;justify-content:center;margin-top:10px" onclick="Ventas.addStockItems()">✓ Agregar ${this.selectedStockIds.length} seleccionado(s)</button>` : ''}
    `;
  },
  _toggleRegalo(id, isRegalo) {
    this._selectedRegalo[id] = isRegalo;
    const precioInput = document.getElementById(`inv-precio-${id}`);
    if (precioInput) {
      precioInput.value = isRegalo ? '0' : '';
      precioInput.disabled = isRegalo;
      precioInput.style.opacity = isRegalo ? '0.4' : '1';
    }
  },
  toggleStockSel(id) {
    const i = this.selectedStockIds.indexOf(id);
    if (i >= 0) this.selectedStockIds.splice(i, 1); else this.selectedStockIds.push(id);
    this._renderInvLista();
  },
  addStockItems() {
    this.selectedStockIds.forEach(key => {
      // key puede ser "stockId" o "stockId:imei"
      const colonIdx = key.indexOf(':');
      const stockId = colonIdx >= 0 ? key.slice(0, colonIdx) : key;
      const imei = colonIdx >= 0 ? key.slice(colonIdx + 1) : null;
      const s = State.stock.find(x => String(x.id) === String(stockId));
      if (!s) return;
      const esRegalo = !!this._selectedRegalo[key];
      const precioIngresado = parseFloat(document.getElementById(`inv-precio-${key}`)?.value);
      const precioUSD = esRegalo ? 0 : ((!isNaN(precioIngresado) && precioIngresado >= 0) ? precioIngresado : (s.precioARS && s.cotiz ? +(s.precioARS / s.cotiz).toFixed(2) : 0));
      this.draft.items.push({ nombre: s.nombre, precio: precioUSD, costo: s.costoUSD, stockId: s.id, imei, regalo: esRegalo || undefined });
    });
    this.selectedStockIds = []; this._selectedRegalo = {};
    document.getElementById('venta-step-body').innerHTML = this.stepItems();
    this.guardarBorrador();
  },
  editItemPrecio(idx, val) {
    const precio = parseFloat(val);
    if (isNaN(precio) || precio < 0) return;
    this.draft.items[idx].precio = precio;
    // Actualizar solo el total visible sin re-render completo
    const totalEl = document.querySelector('#venta-step-body b + span');
    const total = this.draft.items.reduce((s, i) => s + i.precio, 0);
    const totDiv = document.getElementById('venta-step-body').querySelector('span[style*="blue"]');
    if (totDiv) totDiv.textContent = State.fmtUSD(Math.max(0, total));
    this.guardarBorrador();
  },
  removeItem(idx) { this.draft.items.splice(idx, 1); document.getElementById('venta-step-body').innerHTML = this.stepItems(); this.guardarBorrador(); },

  stepPagos() {
    const d = this.draft;
    const total = d.items.reduce((s, i) => s + i.precio, 0);
    const pagado = d.pagos.reduce((s, p) => s + Ventas.montoSinDiferencial(p), 0) + (d.tradeIn?.valor || 0);
    const saldo = total - pagado;
    const vuelto = saldo < -0.005;
    return `
      <div style="display:flex;gap:16px;padding:10px 0;border-bottom:1px solid var(--border);margin-bottom:12px">
        <div><div style="font-size:11px;color:var(--text-secondary)">Total venta</div><div style="font-size:16px;font-weight:600">${State.fmtUSD(total)}</div></div>
        <div><div style="font-size:11px;color:var(--text-secondary)">${vuelto ? 'Vuelto a dar' : 'Saldo restante'}</div><div style="font-size:16px;font-weight:600;color:${vuelto ? 'var(--amber)' : saldo > 0 ? 'var(--red)' : 'var(--green)'}">${State.fmtUSD(Math.abs(saldo))}</div></div>
      </div>
      ${d.tradeIn?.valor > 0 ? `<div style="display:flex;justify-content:space-between;align-items:center;padding:7px 10px;background:var(--bg-secondary);border:1px solid var(--green);border-radius:8px;margin-bottom:5px;font-size:12px">
        <span style="color:var(--green)">🔄 Trade-In: ${d.tradeIn.modelo||'Equipo'}</span>
        <span style="color:var(--green);font-weight:600">${State.fmtUSD(d.tradeIn.valor)}</span>
      </div>` : ''}
      ${d.pagos.map((p, idx) => {
        const esVuelto = p.esVuelto || p.monto < 0;
        const montoAbs = Math.abs(p.monto);
        const cotiz = p.cotizacionDiferencial || State.refBlue || 1;
        const esARS = p.bolsillo?.startsWith('ARS');
        const textoMonto = esARS
          ? `$${Math.round(montoAbs * cotiz).toLocaleString('es-AR')} ARS <span style="color:var(--text-secondary);font-size:10px">(≈ ${State.fmtUSD(montoAbs)} · cotiz $${cotiz.toLocaleString('es-AR')})</span>`
          : State.fmtUSD(montoAbs);
        const bg = esVuelto ? 'rgba(255,149,0,0.08)' : 'var(--bg-secondary)';
        const prefijo = esVuelto ? `<span style="color:var(--amber);font-weight:700;margin-right:4px">↩ Vuelto</span>` : '';
        return `<div style="display:flex;justify-content:space-between;align-items:center;padding:7px 10px;background:${bg};border-radius:8px;margin-bottom:5px;font-size:12px${esVuelto?';border:1px dashed var(--amber)':''}">
          <span>${prefijo}${p.persona} — ${p.bolsillo} — ${textoMonto}${p.esTarjeta?` <span class="badge b-purple" style="font-size:9px">Tarjeta +$${(p.diferencialArs||0).toLocaleString('es-AR')}</span>`:''}${p.esColegio ? ` <span class="badge b-blue" style="font-size:9px">Colegio · comisión ${String(p.comisionPct).replace('.', ',')}% · te llegan ${esARS ? State.fmtARS(p.netoCaja) : State.fmtUSD(p.netoCaja)}</span>` : ''}</span>
          <button onclick="Ventas.removePago(${idx})" title="Quitar" style="background:none;border:none;cursor:pointer;font-size:17px;padding:2px 4px;border-radius:5px;opacity:0.75;flex-shrink:0;line-height:1" onmouseover="this.style.opacity=1" onmouseout="this.style.opacity=0.75">🗑️</button>
        </div>`;
      }).join('')}
      ${d.deudaVenta ? `<div style="display:flex;justify-content:space-between;align-items:center;padding:7px 10px;background:rgba(255,149,0,0.08);border:1px solid var(--amber);border-radius:8px;margin-bottom:5px;font-size:12px">
        <span style="color:var(--amber)">📋 Deuda a plazos — ${d.deudaVenta.descripcion}</span>
        <div style="display:flex;align-items:center;gap:8px">
          <span style="color:var(--amber);font-weight:600">${State.fmtUSD(d.deudaVenta.monto)}</span>
          <button onclick="Ventas.quitarDeudaVenta()" title="Quitar" style="background:none;border:none;cursor:pointer;font-size:17px;padding:2px 4px;border-radius:5px;opacity:0.75;line-height:1" onmouseover="this.style.opacity=1" onmouseout="this.style.opacity=0.75">🗑️</button>
        </div>
      </div>` : (saldo > 0.5 ? `<button class="btn" onclick="Ventas.abrirModalDeuda()" style="width:100%;margin-top:4px;border:1px dashed var(--amber);color:var(--amber);background:rgba(255,149,0,0.06)">📋 Registrar saldo (${State.fmtUSD(saldo)}) como deuda a plazos</button>` : '')}
      <div style="display:grid;grid-template-columns:${this.isMobile()?'1fr':'1fr 1fr'};gap:8px;margin:10px 0">
        <select id="vf-pago-persona" style="${this._sel()}">
          ${State.personas.map(p=>`<option>${p}</option>`).join('')}
        </select>
        <select id="vf-pago-bolsillo" onchange="Ventas.toggleTarjetaWrap();Ventas.actualizarLabelMonto()" style="${this._sel()}">
          <option>ARS cash</option><option>ARS transferencia</option><option>USD cash</option><option>USD transferencia</option><option>USDT</option>
          <option value="__colegio_ars">Colegio de Ingenieros — pesos</option><option value="__colegio_usd">Colegio de Ingenieros — dólares</option>
        </select>
      </div>
      <div style="margin-bottom:4px">
        <label id="vf-pago-monto-label" style="font-size:11px;color:var(--text-secondary);font-weight:600">Monto en ARS</label>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:4px">
        <input type="number" id="vf-pago-monto" value="" placeholder="0" oninput="Ventas.actualizarLabelMonto()" style="flex:1;${this._inp()}" inputmode="decimal">
        <button class="btn btn-primary" onclick="Ventas.addPago()"><i class="ti ti-plus"></i> Agregar pago</button>
      </div>
      <div id="vf-cotiz-ars-wrap" style="display:none;margin-bottom:4px">
        <label style="font-size:11px;color:var(--text-secondary);font-weight:600;display:block;margin-bottom:3px">Cotización a usar <span style="font-weight:400">(blue actual: $${State.refBlue.toLocaleString('es-AR')})</span></label>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:4px">
          <button class="btn btn-sm" onclick="Ventas.setCotizPago(${State.refBlue})">Blue $${State.refBlue.toLocaleString('es-AR')}</button>
          ${State.refOficial ? `<button class="btn btn-sm" onclick="Ventas.setCotizPago(${State.refOficial})">Oficial $${State.refOficial.toLocaleString('es-AR')}</button>` : ''}
          <button class="btn btn-sm" onclick="Ventas.setCotizPago(${Math.round(State.refBlue*0.9)})">-10% $${Math.round(State.refBlue*0.9).toLocaleString('es-AR')}</button>
        </div>
        <input type="number" id="vf-cotiz-ars" value="${State.refBlue}" oninput="Ventas.actualizarLabelMonto()" style="width:100%;font-size:13px;font-weight:600;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px" inputmode="decimal">
      </div>
      <div id="vf-pago-equiv" style="font-size:11px;color:var(--text-secondary);margin-bottom:4px;min-height:16px"></div>
      <div id="vf-colegio-preview" style="display:none;background:var(--bg-secondary);border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:8px;font-size:14px;line-height:1.8"></div>
      <div id="vf-pago-vuelto" style="display:none;background:rgba(255,149,0,0.07);border:1px dashed var(--amber);border-radius:10px;padding:10px 12px;margin-bottom:8px;font-size:12px">
        <div style="display:flex;align-items:center;gap:8px;color:var(--amber);margin-bottom:0" id="vf-vuelto-info"></div>
        <div id="vf-vuelto-panel" style="display:none;margin-top:10px;padding-top:10px;border-top:1px dashed rgba(255,149,0,0.3);display:none">
          <div style="font-size:11px;color:var(--text-secondary);margin-bottom:6px;font-weight:600">Dar vuelto desde:</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <select id="vf-vuelto-persona" style="flex:1;font-size:12px;padding:6px 8px;background:var(--bg-secondary);border:1px solid var(--border-strong);border-radius:8px;color:var(--text);min-width:120px">
              ${(State.personas||[]).map(p=>`<option>${p}</option>`).join('')}
            </select>
            <select id="vf-vuelto-bolsillo" style="flex:1;font-size:12px;padding:6px 8px;background:var(--bg-secondary);border:1px solid var(--border-strong);border-radius:8px;color:var(--text);min-width:120px" onchange="Ventas._actualizarBolsillosVuelto()">
              ${Ventas._bolsillosVueltoOpts()}
            </select>
          </div>
          <div style="display:flex;gap:8px;align-items:center;margin-top:8px">
            <div style="flex:1">
              <div style="font-size:11px;color:var(--text-secondary);margin-bottom:4px">Monto a devolver</div>
              <input id="vf-vuelto-monto" type="number" placeholder="0" style="width:100%;font-size:13px;padding:7px 10px;background:var(--bg-secondary);border:1px solid var(--border-strong);border-radius:8px;color:var(--text);box-sizing:border-box" oninput="Ventas._actualizarVueltoEquiv()">
            </div>
            <div id="vf-vuelto-equiv" style="font-size:11px;color:var(--text-secondary);flex-shrink:0;padding-top:18px"></div>
          </div>
        </div>
      </div>
      <label style="display:flex;align-items:center;gap:7px;font-size:12.5px;cursor:pointer;margin-bottom:8px" id="vf-tarjeta-check-wrap">
        <input type="checkbox" id="vf-es-tarjeta" onchange="Ventas.toggleDiferencialWrap()"> Pago con tarjeta de crédito (posnet)
      </label>
      <div id="vf-diferencial-wrap" style="display:none;background:var(--purple-light);border-radius:8px;padding:10px 12px;margin-bottom:8px">
        <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--purple);margin-bottom:8px">
          <span>Precio de lista (a cubrir)</span><b>${State.fmtUSD(total)}</b>
        </div>
        <div style="display:grid;grid-template-columns:${this.isMobile()?'1fr':'1fr 1fr'};gap:8px;margin-bottom:8px">
          <div>
            <label style="font-size:11px;color:var(--purple);font-weight:600;display:block;margin-bottom:4px">Monto cargado en posnet (ARS)</label>
            <input type="number" id="vf-monto-posnet" placeholder="ej: 1420000" oninput="Ventas.actualizarDiferencialPreview()" style="width:100%;font-size:13px;font-weight:600;padding:8px 10px;border:1px solid var(--border-strong);border-radius:8px" inputmode="decimal">
          </div>
          <div>
            <label style="font-size:11px;color:var(--purple);font-weight:600;display:block;margin-bottom:4px">Comisión banco (coef.)</label>
            <input type="number" id="vf-coef-comision" placeholder="ej: 0.29" step="0.01" oninput="Ventas.actualizarDiferencialPreview()" style="width:100%;font-size:13px;font-weight:600;padding:8px 10px;border:1px solid var(--border-strong);border-radius:8px" inputmode="decimal">
          </div>
        </div>
        <div>
          <label style="font-size:11px;color:var(--purple);font-weight:600;display:block;margin-bottom:4px">Cotización del momento</label>
          <input type="number" id="vf-cotiz-tarjeta" value="${State.refBlue}" oninput="Ventas.actualizarDiferencialPreview()" style="width:100%;font-size:13px;font-weight:600;padding:8px 10px;border:1px solid var(--border-strong);border-radius:8px">
        </div>
        <div id="vf-diferencial-preview" style="margin-top:10px;padding-top:10px;border-top:1px solid #C9C5B855"></div>
      </div>
    `;
  },
  setCotizPago(val) {
    const inp = document.getElementById('vf-cotiz-ars');
    if (inp) { inp.value = val; this.actualizarLabelMonto(); }
  },
  // «Colegio de Ingenieros» vive como dos opciones más del selector de caja: sus valores empiezan con __colegio_. La caja real a la que entra la define State.COLEGIO_CAJAS.
  _colegioSel(valor) {
    const v = String(valor || '');
    if (v !== '__colegio_ars' && v !== '__colegio_usd') return null;
    const esARS = v === '__colegio_ars';
    return { esARS, ...State.COLEGIO_CAJAS[esARS ? 'ars' : 'usd'] };
  },
  toggleTarjetaWrap() {
    const crudo = document.getElementById('vf-pago-bolsillo')?.value || '';
    const colegio = this._colegioSel(crudo);
    const bolsillo = colegio ? colegio.bolsillo : crudo;
    const wrap = document.getElementById('vf-tarjeta-check-wrap');
    const cotizWrap = document.getElementById('vf-cotiz-ars-wrap');
    const esARS = bolsillo.startsWith('ARS');
    const esTransferencia = bolsillo.includes('transferencia') && !colegio;      // el cobro por el Colegio no es con tarjeta
    if (cotizWrap) cotizWrap.style.display = esARS ? 'block' : 'none';
    const personaSel = document.getElementById('vf-pago-persona');
    if (personaSel) personaSel.style.display = colegio ? 'none' : '';              // la persona la define el Colegio (Franco en pesos, la caja del Colegio en dólares)
    if (!wrap) return;
    wrap.style.display = esTransferencia ? 'flex' : 'none';
    if (!esTransferencia) {
      const chk = document.getElementById('vf-es-tarjeta');
      if (chk) chk.checked = false;
      this.toggleDiferencialWrap();
    }
  },
  toggleDiferencialWrap() {
    const chk = document.getElementById('vf-es-tarjeta');
    const wrap = document.getElementById('vf-diferencial-wrap');
    if (wrap) wrap.style.display = chk?.checked ? 'block' : 'none';
    if (chk?.checked) this.actualizarDiferencialPreview();
  },
  // Calcula: Neto ARS = Monto posnet − (Monto posnet × coeficiente) → Precio venta real USD = Neto ARS / Cotización
  calcularVentaTarjeta() {
    const total = Math.max(0, this.draft.items.reduce((s, i) => s + i.precio, 0) - (this.draft.tradeIn?.valor || 0));
    const montoPosnet = parseFloat(document.getElementById('vf-monto-posnet')?.value) || 0;
    const coef = parseFloat(document.getElementById('vf-coef-comision')?.value) || 0;
    const cotiz = parseFloat(document.getElementById('vf-cotiz-tarjeta')?.value) || State.refBlue;
    const netoArs = montoPosnet - (montoPosnet * coef);
    const precioVentaRealUSD = cotiz ? netoArs / cotiz : 0;
    const diferencialUSD = precioVentaRealUSD - total;
    return { total, montoPosnet, coef, cotiz, netoArs, precioVentaRealUSD, diferencialUSD };
  },
  actualizarDiferencialPreview() {
    const { total, montoPosnet, netoArs, precioVentaRealUSD, diferencialUSD } = this.calcularVentaTarjeta();
    const preview = document.getElementById('vf-diferencial-preview');
    if (!preview) return;
    if (!montoPosnet) {
      preview.innerHTML = `<span style="font-size:10.5px;color:var(--purple)">Completá el monto del posnet para calcular el precio de venta real.</span>`;
      return;
    }
    const filas = `
      <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--purple);padding:2px 0"><span>Neto después de comisión</span><b>${State.fmtARS(netoArs)}</b></div>
      <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--purple);padding:2px 0"><span>Precio de venta real</span><b>${State.fmtUSD(precioVentaRealUSD)}</b></div>
    `;
    if (diferencialUSD > 0.005) {
      preview.innerHTML = filas + `<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--green);font-weight:600;padding-top:4px">Diferencial ganado<span>+${State.fmtUSD(diferencialUSD)}</span></div>`;
    } else if (diferencialUSD < -0.005) {
      preview.innerHTML = filas + `<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--red);font-weight:600;padding-top:4px"><span><i class="ti ti-alert-triangle"></i> Falta cubrir</span><span>${State.fmtUSD(diferencialUSD)}</span></div>`;
    } else {
      preview.innerHTML = filas + `<div style="font-size:11px;color:var(--purple);padding-top:4px">Cubre exacto el precio de lista, sin diferencial.</div>`;
    }
  },
  // Recuadro «Cliente paga X · te llegan Y · comisión Z» del cobro por el Colegio (se ve ANTES de agregar el pago).
  _colegioPreviewHTML(ingresado, esARS, cotiz) {
    const fmt = (x) => esARS ? State.fmtARS(x) : State.fmtUSD(x);
    const c = State.COLEGIO_CAJAS[esARS ? 'ars' : 'usd'];
    const pct = State.colegioPct(esARS);
    const r = State.pagoColegio({ ingresado, esARS, cotiz, pct });
    const pctTxt = String(pct).replace('.', ',');
    return `
      <div style="display:flex;justify-content:space-between"><span style="color:var(--text-secondary)">Cliente paga</span><b>${fmt(r.brutoEnBolsillo)}</b></div>
      <div style="display:flex;justify-content:space-between"><span style="color:var(--text-secondary)">Comisión del Colegio (${pctTxt}%)</span><span>− ${fmt(r.comisionEnBolsillo)}</span></div>
      <div style="display:flex;justify-content:space-between;border-top:1px solid var(--border);margin-top:4px;padding-top:4px"><b>Te llegan</b><b>${fmt(r.netoCaja)}</b></div>
      <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;line-height:1.4">Entran a ${State.esc(c.persona)} · ${State.esc(c.bolsillo)}. La comisión la absorbés vos: la deuda del cliente baja por ${fmt(r.brutoEnBolsillo)}${esARS ? ` (${State.fmtUSD(r.monto)})` : ''}.</div>`;
  },
  actualizarLabelMonto() {
    const crudo    = document.getElementById('vf-pago-bolsillo')?.value || '';
    const colegio  = this._colegioSel(crudo);
    const bolsillo = colegio ? colegio.bolsillo : crudo;
    const label    = document.getElementById('vf-pago-monto-label');
    const equiv    = document.getElementById('vf-pago-equiv');
    const input    = document.getElementById('vf-pago-monto');
    const vueltoEl = document.getElementById('vf-pago-vuelto');
    const esARS    = bolsillo.startsWith('ARS');
    const cotiz    = parseFloat(document.getElementById('vf-cotiz-ars')?.value) || State.refBlue;
    if (label) label.textContent = colegio ? `Lo que transfirió el cliente (${esARS ? 'ARS' : 'USD'})` : (esARS ? `Monto en ARS` : 'Monto en USD');
    const val = parseFloat(input?.value) || 0;
    const prev = document.getElementById('vf-colegio-preview');
    if (prev) {
      prev.style.display = colegio && val > 0 ? 'block' : 'none';
      prev.innerHTML = colegio && val > 0 ? this._colegioPreviewHTML(val, esARS, cotiz) : '';
    }
    if (equiv && input) {
      equiv.textContent = esARS && val > 0 ? `≈ USD ${(val / cotiz).toFixed(2)} (cotiz: $${cotiz.toLocaleString('es-AR')})` : '';
    }
    if (vueltoEl && val > 0) {
      const d = this.draft;
      const total = d.items.reduce((s, i) => s + i.precio, 0);
      const pagado = d.pagos.reduce((s, p) => s + this.montoSinDiferencial(p), 0) + (d.tradeIn?.valor || 0);
      const saldo = Math.max(0, total - pagado);
      const montoUSD = esARS ? val / (cotiz || 1) : val;
      const exceso = montoUSD - saldo;
      if (saldo > 0.005 && exceso > 0.005) {
        const vueltoARS = esARS ? (exceso * cotiz) : null;
        const textoARS = vueltoARS ? ` = $${Math.round(vueltoARS).toLocaleString('es-AR')} ARS` : '';
        const infoEl = document.getElementById('vf-vuelto-info');
        if (infoEl) infoEl.innerHTML = `<label style="display:flex;align-items:center;gap:7px;cursor:pointer;color:var(--amber);font-weight:600;width:100%"><input type="checkbox" id="vf-vuelto-check" onchange="Ventas._toggleVueltoPanel(${exceso.toFixed(4)}, ${vueltoARS || 0})"> Dar vuelto de <b>USD ${exceso.toFixed(2)}${textoARS}</b></label>`;
        vueltoEl.style.display = 'block';
        // Si el check ya estaba activo, mantener panel abierto
        if (!document.getElementById('vf-vuelto-check')?.checked) {
          const panel = document.getElementById('vf-vuelto-panel');
          if (panel) panel.style.display = 'none';
        }
      } else {
        vueltoEl.style.display = 'none';
      }
    } else if (vueltoEl) {
      vueltoEl.style.display = 'none';
    }
  },

  _bolsillosVueltoOpts() {
    const persona = document.getElementById('vf-vuelto-persona')?.value || (State.personas||[])[0] || '';
    const cajas = State.cajas?.[persona] || {};
    return Object.keys(cajas).map(b => `<option value="${b}">${b} (${State.fmtUSD ? '' : ''}${typeof cajas[b] === 'number' ? (b.startsWith('ARS') ? State.fmtPesos(cajas[b]) : cajas[b].toFixed(0)) : ''})</option>`).join('') || '<option value="">Sin cajas</option>';
  },

  _toggleVueltoPanel(exceso, vueltoARS) {
    const check = document.getElementById('vf-vuelto-check');
    const panel = document.getElementById('vf-vuelto-panel');
    if (!panel) return;
    if (check?.checked) {
      panel.style.display = 'block';
      // Pre-llenar monto
      const bolsillo = document.getElementById('vf-vuelto-bolsillo')?.value || '';
      const esARS = bolsillo.startsWith('ARS');
      const montoInput = document.getElementById('vf-vuelto-monto');
      if (montoInput && !montoInput.value) montoInput.value = esARS ? Math.round(vueltoARS) : exceso.toFixed(2);
      this._actualizarVueltoEquiv();
    } else {
      panel.style.display = 'none';
    }
  },

  _actualizarBolsillosVuelto() {
    this._actualizarVueltoEquiv();
  },

  _actualizarVueltoEquiv() {
    const bolsillo = document.getElementById('vf-vuelto-bolsillo')?.value || '';
    const monto = parseFloat(document.getElementById('vf-vuelto-monto')?.value) || 0;
    const cotiz = parseFloat(document.getElementById('vf-cotiz-ars')?.value) || State.refBlue;
    const esARS = bolsillo.startsWith('ARS');
    const equiv = document.getElementById('vf-vuelto-equiv');
    if (equiv && monto > 0) {
      equiv.textContent = esARS ? `≈ USD ${(monto / cotiz).toFixed(2)}` : `= $${Math.round(monto * cotiz).toLocaleString('es-AR')} ARS`;
    } else if (equiv) equiv.textContent = '';
  },

  // Lee el recuadro «Dar vuelto» del formulario de pagos. null = sin vuelto; { error } = datos incompletos; si no, el movimiento del vuelto.
  _leerVueltoForm() {
    if (!document.getElementById('vf-vuelto-check')?.checked) return null;
    const vPersona   = document.getElementById('vf-vuelto-persona')?.value;
    const vBolsillo  = document.getElementById('vf-vuelto-bolsillo')?.value;
    const vMontoRaw  = parseFloat(document.getElementById('vf-vuelto-monto')?.value) || 0;
    const vEsARS     = vBolsillo?.startsWith('ARS');
    const vCotiz     = parseFloat(document.getElementById('vf-cotiz-ars')?.value) || State.refBlue;
    const vMontoUSD  = vEsARS ? vMontoRaw / (vCotiz || 1) : vMontoRaw;
    if (!vPersona || !vBolsillo || !vMontoRaw) return { error: true };
    return { persona: vPersona, bolsillo: vBolsillo, monto: -vMontoUSD, esVuelto: true, diferencialArs: 0, cotizacionDiferencial: vEsARS ? vCotiz : null };
  },

  addPago() {
    // Cobro vía Colegio de Ingenieros: el pago cuenta por el BRUTO y la caja recibe el NETO (ver State.pagoColegio).
    const colegio = this._colegioSel(document.getElementById('vf-pago-bolsillo').value);
    if (colegio) {
      const ingresado = parseFloat(document.getElementById('vf-pago-monto').value) || 0;
      const cotizC = parseFloat(document.getElementById('vf-cotiz-ars')?.value) || State.refBlue;
      if (!(ingresado > 0)) { toast('Ingresá lo que transfirió el cliente.'); return; }
      if (colegio.esARS && !(cotizC > 0)) { toast('Ingresá una cotización válida.'); return; }
      if (!(State.personas || []).includes(colegio.persona)) { toast(`No existe la caja «${colegio.persona}»: creala en Cajas antes de cobrar por el Colegio.`); return; }
      // Si el cliente transfirió de más y se marcó «Dar vuelto», el vuelto se registra igual que en cualquier otro cobro.
      const vueltoC = this._leerVueltoForm();
      if (vueltoC && vueltoC.error) { toast('Completá los datos del vuelto.', 'error'); return; }
      this.draft.pagos.push(State.pagoColegio({ ingresado, esARS: colegio.esARS, cotiz: cotizC }));
      if (vueltoC) this.draft.pagos.push(vueltoC);
      document.getElementById('venta-step-body').innerHTML = this.stepPagos();
      this.guardarBorrador();
      return;
    }
    const persona = document.getElementById('vf-pago-persona').value;
    const bolsillo = document.getElementById('vf-pago-bolsillo').value;
    const esTarjeta = document.getElementById('vf-es-tarjeta')?.checked || false;
    const esARS = bolsillo.startsWith('ARS');
    const cotizARS = parseFloat(document.getElementById('vf-cotiz-ars')?.value) || State.refBlue;
    let montoIngresado = parseFloat(document.getElementById('vf-pago-monto').value) || 0;
    // Convertir siempre a USD para almacenar, usando la cotización elegida
    let monto = esARS ? montoIngresado / (cotizARS || 1) : montoIngresado;
    let diferencialArs = 0;
    let cotizacionDiferencial = esARS ? cotizARS : null;

    if (esTarjeta) {
      const { montoPosnet, netoArs, precioVentaRealUSD, diferencialUSD, cotiz } = this.calcularVentaTarjeta();
      if (!montoPosnet) { toast('Ingresá el monto cargado en el posnet.'); return; }
      monto = precioVentaRealUSD;
      diferencialArs = diferencialUSD > 0 ? diferencialUSD * cotiz : 0;
      cotizacionDiferencial = cotiz;
    }

    if (!monto) { toast('Ingresá un monto.'); return; }

    // Verificar si hay vuelto a registrar
    const vueltoExtra = this._leerVueltoForm();
    if (vueltoExtra && vueltoExtra.error) { toast('Completá los datos del vuelto.', 'error'); return; }

    this.draft.pagos.push({ persona, bolsillo, monto, esTarjeta, diferencialArs, cotizacionDiferencial });
    if (vueltoExtra) this.draft.pagos.push(vueltoExtra);
    document.getElementById('venta-step-body').innerHTML = this.stepPagos();
    this.guardarBorrador();
  },
  removePago(idx) { this.draft.pagos.splice(idx, 1); document.getElementById('venta-step-body').innerHTML = this.stepPagos(); this.guardarBorrador(); },

  abrirModalDeuda() {
    const d = this.draft;
    const total = d.items.reduce((s, i) => s + i.precio, 0);
    const pagado = d.pagos.reduce((s, p) => s + Ventas.montoSinDiferencial(p), 0) + (d.tradeIn?.valor || 0);
    const saldo = Math.max(0, total - pagado);
    const descDefault = d.items.map(i => i.nombre).join(', ');

    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:500;display:flex;align-items:center;justify-content:center';
    overlay.innerHTML = `
      <div style="background:var(--bg-elevated);border-radius:14px;padding:20px;width:min(420px,90vw)">
        <div style="font-size:16px;font-weight:700;margin-bottom:14px">📋 Registrar deuda a plazos</div>
        <div style="font-size:12px;color:var(--text-secondary);margin-bottom:12px">El saldo pendiente se registrará en Cuenta Corriente y podrás ir cobrando las cuotas desde ahí.</div>
        <label style="font-size:11px;font-weight:600;color:var(--text-secondary);display:block;margin-bottom:4px">Monto de la deuda (USD)</label>
        <input type="number" id="deuda-monto" value="${saldo.toFixed(2)}" min="0" step="0.01" style="width:100%;font-size:15px;font-weight:600;padding:8px 10px;border:1px solid var(--border-strong);border-radius:8px;background:var(--bg);color:var(--text);margin-bottom:10px" inputmode="decimal">
        <label style="font-size:11px;font-weight:600;color:var(--text-secondary);display:block;margin-bottom:4px">Descripción</label>
        <input type="text" id="deuda-desc" value="${descDefault}" style="width:100%;font-size:13px;padding:8px 10px;border:1px solid var(--border-strong);border-radius:8px;background:var(--bg);color:var(--text);margin-bottom:14px">
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button class="btn" onclick="this.closest('[style*=fixed]').remove()">Cancelar</button>
          <button class="btn btn-primary" onclick="Ventas.confirmarDeudaVenta(this)">Registrar deuda</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  },

  confirmarDeudaVenta(btn) {
    const overlay = btn.closest('[style*=fixed]');
    const monto = parseFloat(document.getElementById('deuda-monto').value) || 0;
    const descripcion = document.getElementById('deuda-desc').value.trim() || 'Venta a plazos';
    if (!monto) { toast('Ingresá un monto.'); return; }
    this.draft.deudaVenta = { monto, descripcion };
    overlay?.remove();
    document.getElementById('venta-step-body').innerHTML = this.stepPagos();
    this.guardarBorrador();
  },

  quitarDeudaVenta() {
    this.draft.deudaVenta = null;
    document.getElementById('venta-step-body').innerHTML = this.stepPagos();
    this.guardarBorrador();
  },

  stepConfirm() {
    const d = this.draft;
    const total = d.items.reduce((s, i) => s + i.precio, 0);
    const pagado = d.pagos.reduce((s, p) => s + Ventas.montoSinDiferencial(p), 0) + (d.tradeIn?.valor || 0);
    const saldo = Math.max(0, total - pagado);
    const pagosTarjeta = d.pagos.filter(p => p.esTarjeta);
    const totalDiferencialArs = pagosTarjeta.reduce((s, p) => s + (p.diferencialArs || 0), 0);
    return `
      <div style="margin-bottom:14px"><b>Cliente:</b> ${d.cliente || 'Consumidor final'} ${d.vendedor?`· Vendedor: ${d.vendedor}`:''}</div>
      <div style="margin-bottom:14px"><b>Ítems (${d.items.length})</b>
        ${d.items.map(i=>`<div style="display:flex;justify-content:space-between;font-size:12px;padding:3px 0"><span>${i.nombre}${i.imei?`<br><span style="font-size:10px;color:var(--text-secondary);font-family:monospace">IMEI: ${i.imei}</span>`:''}</span><span>${State.fmtUSD(i.precio)}</span></div>`).join('')}
      </div>
      <div style="margin-bottom:14px"><b>Pagos</b>
        ${d.tradeIn?.valor > 0 ? `<div style="display:flex;justify-content:space-between;font-size:12px;padding:3px 0;color:var(--green)">🔄 Trade-In: ${d.tradeIn.modelo||'Equipo'}<span style="font-weight:600">${State.fmtUSD(d.tradeIn.valor)}</span></div>` : ''}
        ${d.pagos.map(p=>`<div style="display:flex;justify-content:space-between;font-size:12px;padding:3px 0">${p.persona} — ${p.bolsillo}${p.esTarjeta?' <span class="badge b-purple" style="font-size:9px">Tarjeta</span>':''}${p.esColegio?` <span class="badge b-blue" style="font-size:9px">Colegio · comisión ${String(p.comisionPct).replace('.', ',')}%</span>`:''}<span>${State.fmtUSD(p.monto)}</span></div>`).join('')}
        ${d.deudaVenta ? `<div style="display:flex;justify-content:space-between;font-size:12px;padding:3px 0;color:var(--amber)">📋 Deuda a plazos (${d.deudaVenta.descripcion})<span style="font-weight:600">${State.fmtUSD(d.deudaVenta.monto)}</span></div>` : ''}
      </div>
      ${(()=>{
        const totalPagado = d.pagos.reduce((s,p) => s + p.monto, 0) + (d.tradeIn?.valor||0);
        const costoRegalos = d.items.filter(i=>i.regalo).reduce((s,i) => s+(i.costo||0), 0);
        const diferencial = totalPagado - total;
        const diferencialReal = diferencial - costoRegalos;
        return pagosTarjeta.length ? `
        <div style="background:var(--purple-light);border-radius:8px;padding:10px 12px;margin-bottom:14px">
          <div style="font-size:11px;color:var(--purple);font-weight:600;margin-bottom:8px">💳 Detalle del diferencial</div>
          <div style="font-size:11px;color:var(--purple);padding:2px 0;display:flex;justify-content:space-between"><span>Precio pactado de venta</span><b>${State.fmtUSD(total)}</b></div>
          <div style="font-size:11px;color:var(--purple);padding:2px 0;display:flex;justify-content:space-between"><span>Total cobrado</span><b>${State.fmtUSD(totalPagado)}</b></div>
          ${costoRegalos > 0 ? `<div style="font-size:11px;color:var(--text-secondary);padding:2px 0;display:flex;justify-content:space-between"><span>Costo regalos incluidos</span><span>−${State.fmtUSD(costoRegalos)}</span></div>` : ''}
          <div style="height:1px;background:rgba(139,92,246,.3);margin:6px 0"></div>
          <div style="font-size:12px;color:${diferencialReal>=0?'var(--green)':'var(--red)'};font-weight:600;display:flex;justify-content:space-between"><span>Diferencial ganado</span><span>${diferencialReal>=0?'+':''}${State.fmtUSD(diferencialReal)}</span></div>
        </div>` : '';
      })()}
      <div style="margin-bottom:12px">
        <label style="font-size:11px;color:var(--text-secondary);font-weight:600;display:block;margin-bottom:4px">Comisión del vendedor (USD) <span style="font-weight:400">— opcional</span></label>
        <input type="number" id="vf-comision-vendedor" value="${d.comisionVendedor||''}" placeholder="0" oninput="Ventas.draft.comisionVendedor=parseFloat(this.value)||0" style="width:100%;font-size:12px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px">
      </div>
      <div style="display:flex;justify-content:space-between;padding:8px 0;border-top:1px solid var(--border);font-weight:600">Total<span>${State.fmtUSD(total)}</span></div>
      <div style="display:flex;justify-content:space-between;padding:4px 0;font-size:12px;color:${saldo>0?'var(--red)':'var(--green)'}">Saldo<span>${State.fmtUSD(saldo)}</span></div>
      ${totalDiferencialArs > 0 ? `<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:12px;color:var(--purple)">Diferencial de tarjeta<span>+$${totalDiferencialArs.toLocaleString('es-AR')}</span></div>` : ''}
      <div style="background:var(--blue-light);border-radius:8px;padding:10px 12px;margin-top:12px;font-size:12px;color:var(--blue)">
        La venta se guardará como: <b>${saldo > 0 ? 'Abierta' : 'Cerrada'}</b>
      </div>
    `;
  },

  nextStep() {
    try {
      if (this.step === 1 && document.getElementById('vf-ti-active')) {
        this.draft.tradeIn = this._leerTradeIn();
        if (this.draft.tradeIn) this._tiCat = this.draft.tradeIn.cat;
        // 0.3.0 (decisión 2.4): el iPhone del canje entra al stock: sin su estado completo no se sigue.
        if (this.draft.tradeIn && State.bateriaInvalida(this.draft.tradeIn.bateriaPct)) { toast('La batería del equipo que entrega el cliente va de 1 a 100 %, sin decimales.'); return; }
        const faltaTI = this.draft.tradeIn ? State.faltaEstadoUsado(this.draft.tradeIn) : '';
        if (faltaTI) { toast(`Del equipo que entrega el cliente falta ${faltaTI}.`); return; }
      }
      if (this.step === 0) {
        this.draft.cliente = document.getElementById('vf-cliente').value.trim() || 'Consumidor final';
        this.draft.clienteTel = document.getElementById('vf-cliente-tel')?.value.trim() || '';
        this.draft.clienteDni = document.getElementById('vf-cliente-dni')?.value.trim() || '';
        this.draft.clienteEmail = document.getElementById('vf-cliente-email')?.value.trim() || '';
        this.draft.tipoVenta = document.getElementById('vf-tipo-venta')?.value || 'minorista';
        this.draft.vendedor = document.getElementById('vf-vendedor').value;
        this.draft.fechaVenta = document.getElementById('vf-fecha-venta')?.value || new Date().toISOString().slice(0,10);
      }
      if (this.step === 2 && this.draft.items.length === 0) { toast('Agregá al menos un ítem.'); return; }
      if (this.step === 4) { this.confirmSale(); return; }
      this.step++;
      this.renderStep();
      this.guardarBorrador();
    } catch (err) {
      console.error('Error al avanzar de paso en el formulario de venta:', err);
      toast('Hubo un problema al avanzar. Revisá la consola (F12) para más detalle, o avisame el error.');
    }
  },
  prevStep() { if (this.step > 0) { this.step--; this.renderStep(); } },

  async confirmSale() {
    // Candado anti doble clic: guardar la venta tarda varios segundos y el
    // botón seguía activo. Un segundo clic ejecutaba todo de nuevo con el
    // mismo borrador: venta duplicada, stock descontado dos veces y caja
    // acreditada dos veces.
    if (this._guardandoVenta) return;
    this._guardandoVenta = true;
    const btnConfirmar = document.getElementById('venta-btn-next');
    if (btnConfirmar) {
      btnConfirmar.disabled = true;
      btnConfirmar.textContent = 'Guardando…';
    }
    try {
      await this._confirmSale();
    } finally {
      this._guardandoVenta = false;
      if (btnConfirmar && document.body.contains(btnConfirmar)) {
        btnConfirmar.disabled = false;
        btnConfirmar.textContent = 'Confirmar venta';
      }
    }
  },

  async _confirmSale() {
    const d = this.draft;
    const total = d.items.reduce((s, i) => s + i.precio, 0);
    const pagado = d.pagos.reduce((s, p) => s + Ventas.montoSinDiferencial(p), 0) + (d.tradeIn?.valor || 0);
    // La venta cierra solo cuando está 100% pagada en caja (la deuda a plazos NO cuenta como pago)
    const estado = (total - pagado) <= 0.5 ? 'cerrada' : 'abierta';

    toast('Guardando venta...');

    // Descontar stock de los ítems que vinieron de inventario (memoria + base de datos)
    const stockMovs = [];
    const stockSinGuardar = [];   // descontados en pantalla pero que la base no aceptó
    const noDescontados = [];
    for (const it of d.items) {
      if (it.stockId) {
        // POR DELTA en la base (stock_ajustar): resta sobre el valor REAL de la fila,
        // no sobre la copia de esta pantalla, así no pisa lo que haya descontado
        // otra pestaña o Mercado Libre. La pantalla se refresca con la respuesta.
        const res = await this._ajustarStock(it.stockId, -1, it.imei, 'baja_venta',
          `Venta a ${d.cliente}`);
        if (res.ok) {
          stockMovs.push({ stockId: it.stockId, imei: it.imei || null });
        } else if (res.definitivo) {
          // La base lo rechazó y no escribió nada (sin stock, falta elegir el IMEI…).
          // Igual que antes: la venta sigue y se avisa.
          noDescontados.push(`${it.nombre}${it.imei ? ` (IMEI ${it.imei})` : ''} — ${this._motivoStock(res)}`);
        } else {
          // No se sabe si se descontó. NO se reintenta (descontaría dos veces).
          stockSinGuardar.push(it.nombre);
        }

        // Garantía automática según la condición del producto (nuevo/usado),
        // usando el catálogo de Panel → Garantías. Antes este campo no se
        // completaba en NINGÚN punto del flujo de venta — ni acá ni al
        // agregar el ítem — así que el resumen de garantías de toda venta
        // daba 0 sin importar qué se vendiera. Se asigna acá (no al agregar
        // el ítem al carrito) para usar la fecha real de la venta, no la
        // fecha en que se armó el borrador.
        const stockDeItem = State.stock.find(s => s.id === it.stockId || s.id == it.stockId);
        if (stockDeItem) {
          const condicion = Stock.condicionDe(stockDeItem); // 'nuevo' | 'usado'
          const gar = (State.garantias || []).find(g => g.tipo === condicion);
          if (gar) {
            it.garantiaId = gar.id;
            it.garantiaDias = gar.dias;
            it.garantiaInicio = d.fechaVenta;
            const fin = new Date(d.fechaVenta);
            fin.setDate(fin.getDate() + gar.dias);
            it.garantiaFin = fin.toISOString().slice(0, 10);
          }
        }
      }
    }
    if (stockSinGuardar.length) {
      toast(`⚠️ No se pudo CONFIRMAR el descuento de stock de: ${stockSinGuardar.join(', ')} (se cortó la conexión: puede haberse descontado o no). Revisá la cantidad en Stock antes de volver a vender.`);
    }
    if (noDescontados.length) {
      toast(`⚠️ No se pudo descontar del stock: ${noDescontados.join(', ')}. Revisalo a mano en Stock.`);
      console.warn('Ítems vendidos que no se descontaron del stock:', noDescontados);
    }

    // Ingresar el equipo del Trade-In al stock
    let savedTradeInId = null;
    let avisoTradeIn = '';
    if (d.tradeIn?.modelo && d.tradeIn?.valor > 0) {
      const alta = await this._altaTradeIn(d.tradeIn, d.cliente);
      if (alta.id) {
        State.stock.push(alta.obj);
        savedTradeInId = alta.id;
        avisoTradeIn = alta.aviso;
      } else {
        // Antes este error se descartaba en silencio. Se guarda para avisarlo cuando la
        // venta ya esté guardada (acá todavía no lo está) y con el MOTIVO REAL de la base.
        console.error('No se pudo dar de alta el equipo del trade-in:', alta.error);
        avisoTradeIn = `El equipo del trade-in "${alta.nombre}" NO entró al stock (${alta.error?.message || 'error desconocido'}). Ingresalo desde el detalle de la venta con «Ingresar al stock».`;
      }
    }

    // Acreditar pagos en las cajas correspondientes. Todo o nada: si un cobro
    // no entra a su caja, los demás se deshacen solos. Antes el resultado se
    // descartaba: un cobro rechazado se "revertía" después igual, y la caja
    // perdía una plata que nunca había recibido.
    // Un solo criterio de "cuánto entró a la caja" (el mismo que usa el reverso al anular):
    // _montoCajaDePago. En un pago del Colegio de Ingenieros es el NETO (sin comisión).
    let cobrosCaja;
    try {
      cobrosCaja = d.pagos.map(p => {
        let montoEnBolsillo = p.monto;
        if (p.esColegio) montoEnBolsillo = this._montoCajaDePago(p);
        else if (p.bolsillo.startsWith('ARS')) montoEnBolsillo = p.monto * (p.cotizacionDiferencial || State.refBlue);
        // A centavos UNA vez: el cobro y su reverso (si la venta no se guarda) usan el
        // mismo valor, así el reverso devuelve exactamente lo que entró.
        return { persona: p.persona, bolsillo: p.bolsillo, delta: State.cent(montoEnBolsillo),
                 ref: { tipo: 'venta', descripcion: `Cobro de venta a ${d.cliente}` } };
      });
    } catch (e) { toast('⚠️ ' + e.message); return; }
    const cajaOk = await State.moverVarias(cobrosCaja);

    // Guardar la venta en Supabase (solo si la plata ya está en las cajas)
    const ventaId = cajaOk ? await DB.crearVenta(d, estado) : null;
    if (!cajaOk || !ventaId) {
      // Sacar el equipo del trade-in que ya se había dado de alta: si la venta
      // no se guardó, ese teléfono no entró. Antes quedaba colgado en el stock.
      const avisosRollback = [];
      if (savedTradeInId) {
        if ((await DB.darDeBajaProductoStock(savedTradeInId, 'Baja: la venta no se llegó a guardar')) !== false) {
          State.stock = State.stock.filter(s => s.id !== savedTradeInId);
        } else {
          avisosRollback.push('el equipo del trade-in sigue en el stock (no se pudo dar de baja: borralo a mano)');
        }
      }
      // Revertir stock descontado
      for (const mov of stockMovs) {
        const r = await this._ajustarStock(mov.stockId, +1, mov.imei, 'venta_anulada',
          'La venta no se llegó a guardar');
        if (!r.ok) {
          const it0 = State.stock.find(x => x.id === mov.stockId || x.id == mov.stockId);
          avisosRollback.push(`el stock de "${it0?.nombre || mov.stockId}" no se pudo devolver (${this._motivoStock(r)}): revisalo a mano`);
        }
      }
      if (stockSinGuardar.length) avisosRollback.push(`no se pudo confirmar el descuento de stock de ${stockSinGuardar.join(', ')}: revisalo a mano`);
      // Revertir los cobros — SOLO si llegaron a entrar (si la caja los rechazó,
      // moverVarias ya los dejó como estaban y no hay nada que sacar).
      let cobrosDeshechos = true;
      if (cajaOk) {
        cobrosDeshechos = await State.moverVarias(cobrosCaja.map(c => ({
          ...c, delta: -c.delta,
          ref: { tipo: 'venta_fallida', descripcion: 'Reverso: la venta no se pudo guardar' } })),
          { atomico: false });
      }
      toast(cajaOk
        ? (cobrosDeshechos
            ? 'Hubo un problema guardando la venta. Probá de nuevo.'
            : '⚠️ ATENCIÓN: la venta NO se guardó pero parte de la plata cobrada TODAVÍA está en las cajas (no se pudo sacar). Revisá y corregí los saldos desde Cajas antes de reintentar.')
        : 'La venta NO se guardó: no se pudo confirmar el cobro en caja (mirá el aviso anterior). Revisá los saldos antes de reintentar.');
      if (avisosRollback.length) toast('⚠️ ' + avisosRollback.join(' · '));
      return;
    }

    if (savedTradeInId && d.tradeIn) {
      const ti = d.tradeIn;
      // Dejar el número de venta en las notas del equipo recibido: es lo que
      // permite encontrarlo y darlo de baja si después se anula la venta,
      // incluso tras recargar la página.
      const notasConVenta = [ti.notas, `Trade-in de venta #${ventaId} — ${d.cliente}`]
        .filter(Boolean).join(' | ');
      await DB.actualizarNotasStock(savedTradeInId, notasConVenta);
      const enMemoria = State.stock.find(s => s.id === savedTradeInId);
      if (enMemoria) enMemoria.notas = notasConVenta;

      DB.registrarMovimientoStock(
        savedTradeInId, 'trade_in',
        `Recibido como trade-in de ${d.cliente} en venta #${ventaId}`,
        0, ti.imei ? 0 : 1,
        { ventaId, cliente: d.cliente, valor: ti.valor }
      );
    }

    const venta = {
      id: ventaId, fecha: 'Hoy', cliente: d.cliente, vendedor: d.vendedor,
      items: d.items, pagos: d.pagos.map(p => ({ id: p.id || null, caja: `${p.persona}-${p.bolsillo}`, monto: p.monto, persona: p.persona, bolsillo: p.bolsillo, esTarjeta: !!p.esTarjeta, diferencialArs: p.diferencialArs || 0, cotizacionDiferencial: p.cotizacionDiferencial || null,
        ...(p.esColegio ? { esColegio: true, comisionPct: p.comisionPct, comisionUsd: p.comisionUsd, netoCaja: p.netoCaja } : {}) })),
      estado, tradeIn: d.tradeIn, stockMovs, tradeInStockId: savedTradeInId
    };
    State.ventas.unshift(venta);
    if (avisoTradeIn) toast('⚠️ ' + State.esc(avisoTradeIn));

    // Registrar deuda a plazos si fue indicada
    if (d.deudaVenta && d.deudaVenta.monto > 0) {
      try {
        const { createClient } = supabase;
        const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.__APP_CONFIG__;
        const supa2 = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
        const { data: deudaData } = await supa2.from('deudas_manuales').insert({
          cliente: d.cliente || 'Consumidor final',
          cliente_tel: d.clienteTel || null,
          descripcion: `${d.deudaVenta.descripcion} (Venta #${ventaId})`,
          moneda: 'USD', monto: d.deudaVenta.monto,
          concepto: String(ventaId),  // vínculo con la venta
          notas: `Generada automáticamente desde venta #${ventaId}`, estado: 'activa'
        }).select().single();
        if (deudaData) {
          State.deudas = State.deudas || [];
          State.deudas.unshift({
            id: deudaData.id, cliente: d.cliente || 'Consumidor final', clienteTel: d.clienteTel || '',
            descripcion: deudaData.descripcion, concepto: String(ventaId), moneda: 'USD',
            monto: d.deudaVenta.monto, montoPagado: 0, estado: 'activa', notas: deudaData.notas || '', creadoEn: deudaData.creado_en
          });
        }
      } catch (e) {
        console.warn('No se pudo guardar la deuda a plazos:', e);
      }
    }

    // Respaldo en Google Sheets (no bloquea, falla en silencio si hay un problema)
    const costoTotal = d.items.reduce((s, i) => s + (i.costo || 0), 0);
    Sheets.venta(venta, total, costoTotal);

    this.closeModal();
    this.renderList();
    const msgDeuda = d.deudaVenta ? ` Deuda de ${State.fmtUSD(d.deudaVenta.monto)} registrada en Cuenta Corriente.` : '';
    toast(`Venta #${venta.id} confirmada y guardada.${msgDeuda}`);
    if (d.clienteTel) this._sugerirWhatsappVenta(venta);
  },

  async editarImeiItem(ventaId, nombreItem, event) {
    event?.stopPropagation();
    const imei = prompt(`Ingresá el IMEI para "${nombreItem}":`);
    if (!imei || !imei.trim()) return;
    const imeiVal = imei.trim();
    const v = State.ventas.find(x => x.id === ventaId);
    if (!v) return;
    const item = v.items.find(i => i.nombre === nombreItem && !i.imei);
    if (!item) return;

    try {
      const { createClient } = supabase;
      const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.__APP_CONFIG__;
      const supa2 = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
      const { error } = await supa2.from('venta_items')
        .update({ imei: imeiVal })
        .eq('venta_id', ventaId)
        .eq('nombre', nombreItem)
        .is('imei', null);
      if (error) { toast('Error al guardar el IMEI.'); return; }
      item.imei = imeiVal;
      this.viewSale(ventaId);
      toast('IMEI guardado.');
    } catch(e) {
      toast('Error al guardar el IMEI.');
    }
  },

  viewSale(id) {
    const v = State.ventas.find(x => x.id === id);
    if (!v) return;
    App.closeSidebar();
    const total = v.items.reduce((s, i) => s + i.precio, 0);
    const pagado = v.pagos.reduce((s, p) => s + p.monto, 0) + (v.tradeIn?.valor || 0);
    const cobroV = this._cobroVisible(v, total, pagado);
    const saldo = cobroV.dif;
    const cerrada = v.estado === 'cerrada';
    const TIPO_LABEL = { minorista: 'Minorista', mayorista: 'Mayorista', revendedor: 'Revendedor', mercadolibre: 'Mercado Libre' };

    // Separar ítems en dispositivos y accesorios
    const dispositivosCats = ['iphone','android','mac','ipad','watch'];
    const itemsDispositivos = v.items.filter(i => {
      const p = State.stock.find(s => s.id === i.stockId);
      return p ? dispositivosCats.includes(p.cat) : false;
    });
    const itemsAccesorios = v.items.filter(i => {
      const p = State.stock.find(s => s.id === i.stockId);
      return !p || !dispositivosCats.includes(p.cat);
    });
    // Comisión de Mercado Libre por ítem, en dólares (null si no es una venta de Mercado Libre).
    const comMeli = Ventas._comisionPorItem(v, Ventas.resultadoVenta(v));
    // La comisión de cada fila de una tabla (alineada con la lista): se cuenta por POSICIÓN en la venta, así un mismo objeto
    // repetido (dos unidades iguales) no cobra dos veces la parte del primero.
    const comLista = lista => {
      const vistos = new Map();
      return lista.map(it => {
        const n = vistos.get(it) || 0; vistos.set(it, n + 1);
        let pos = -1, c = 0;
        for (let k = 0; k < v.items.length; k++) if (v.items[k] === it && c++ === n) { pos = k; break; }
        return comMeli ? (comMeli.porItem[pos] || 0) : 0;
      });
    };
    const comDisp = comLista(itemsDispositivos), comAcc = comLista(itemsAccesorios);
    const comTxt = c => (comMeli ? (comMeli.conocida ? `${comMeli.estimada ? '≈ ' : ''}${State.fmtUSD(c)}` : '<span title="Todavía no hay importes confirmados de Mercado Libre">—</span>') : null);
    const notaMeli = false ? `<div style="font-size:10.5px;color:var(--text-secondary);margin-top:6px">Comisión de Mercado Libre (cargos + envío) en dólares, repartida según el precio de cada producto${comMeli.estimada ? ' · <b>estimada hasta que se acredite</b>' : comMeli.conocida ? '' : ' · todavía sin importes confirmados'}. El profit de cada fila ya la descuenta.</div>` : '';

    const host = document.getElementById('venta-modal-host');
    host.innerHTML = `
      <div style="position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:${this.isMobile()?'flex-end':'center'};justify-content:center;z-index:200" onclick="if(event.target===this) Ventas.closeModal()">
        <div style="width:820px;max-width:${this.isMobile()?'100vw':'96vw'};max-height:${this.isMobile()?'95dvh':'92vh'};background:var(--bg-elevated);border-radius:${this.isMobile()?'18px 18px 0 0':'14px'};display:flex;flex-direction:column;overflow:hidden" onclick="event.stopPropagation()">

          <!-- HEADER -->
          <div style="padding:16px 20px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;flex-shrink:0">
            <div>
              <h2 style="font-size:20px;font-weight:700">Venta #${v.id}</h2>
              <p style="font-size:12px;color:var(--text-secondary);margin-top:2px">${v.fecha}${v.tipoVenta ? ` · ${TIPO_LABEL[v.tipoVenta]||v.tipoVenta}` : ''}${Ventas._numeroMeli(v) ? ` · Orden <b style="user-select:all;color:var(--text)">${State.esc(Ventas._numeroMeli(v))}</b>` : ''}</p>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              ${this.estadoToggle(cerrada)}
              <span style="font-size:20px;font-weight:700">${State.fmtUSD(total)}</span>
              <button class="btn btn-sm btn-primary" onclick="Ventas.generarRecibo(${id})"><i class="ti ti-download"></i> Recibo</button>
              <button class="btn btn-sm" onclick="Ventas.generarDetallePDF(${id})"><i class="ti ti-download"></i> Detalle PDF</button>
              <button onclick="Ventas.closeModal()" style="background:none;border:none;cursor:pointer;color:var(--red);font-size:22px;line-height:1;padding:2px 6px;border-radius:6px;transition:background .15s" onmouseover="this.style.background='rgba(239,68,68,.12)'" onmouseout="this.style.background='none'">✕</button>
            </div>
          </div>

          <!-- CUERPO SCROLLEABLE -->
          <div style="flex:1;overflow-y:auto;padding:18px 20px">

            <!-- RESUMEN GARANTÍAS -->
            ${(()=>{
              const garantiasActivas = v.items.filter(i => i.garantiaFin && new Date(i.garantiaFin) > new Date()).length;
              const vencenPronto = v.items.filter(i => { if (!i.garantiaFin) return false; const dias = (new Date(i.garantiaFin)-new Date())/86400000; return dias > 0 && dias <= 30; }).length;
              return `
              <div class="card" style="margin-bottom:14px">
                <div class="card-title"><i class="ti ti-shield"></i> Resumen de Garantías</div>
                <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">
                  <div style="background:var(--bg-secondary);border-radius:8px;padding:12px;display:flex;justify-content:space-between;align-items:center"><div><div style="font-size:11px;color:var(--text-secondary)">Total con Garantía</div><div style="font-size:22px;font-weight:700">${v.items.filter(i=>i.garantiaFin).length}</div></div><i class="ti ti-shield" style="font-size:24px;color:var(--blue);opacity:.4"></i></div>
                  <div style="background:var(--bg-secondary);border-radius:8px;padding:12px;display:flex;justify-content:space-between;align-items:center"><div><div style="font-size:11px;color:var(--text-secondary)">Garantías Activas</div><div style="font-size:22px;font-weight:700;color:var(--green)">${garantiasActivas}</div></div><i class="ti ti-shield-check" style="font-size:24px;color:var(--green);opacity:.4"></i></div>
                  <div style="background:var(--bg-secondary);border-radius:8px;padding:12px;display:flex;justify-content:space-between;align-items:center"><div><div style="font-size:11px;color:var(--text-secondary)">Vencen Pronto</div><div style="font-size:22px;font-weight:700;color:${vencenPronto>0?'var(--amber)':'var(--text)'}">${vencenPronto}</div></div><i class="ti ti-shield-exclamation" style="font-size:24px;color:${vencenPronto>0?'var(--amber)':'var(--text-secondary)'};opacity:.4"></i></div>
                </div>
              </div>`;
            })()}

            <!-- INFO CLIENTE -->
            <div class="card" style="margin-bottom:14px">
              <div class="card-title"><i class="ti ti-user"></i> Información del Cliente</div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
                <div><label style="font-size:11px;color:var(--text-secondary)">Nombre</label><div style="font-size:13px;font-weight:500">${State.esc(v.cliente)}</div></div>
                ${v.clienteTel ? `<div><label style="font-size:11px;color:var(--text-secondary)">Teléfono</label><div style="font-size:13px">${State.esc(v.clienteTel)}</div></div>` : ''}
                ${v.clienteDni ? `<div><label style="font-size:11px;color:var(--text-secondary)">DNI</label><div style="font-size:13px">${State.esc(v.clienteDni)}</div></div>` : ''}
                ${v.clienteEmail ? `<div><label style="font-size:11px;color:var(--text-secondary)">Email</label><div style="font-size:13px"><a href="mailto:${State.esc(v.clienteEmail)}" style="color:var(--blue)">${State.esc(v.clienteEmail)}</a></div></div>` : ''}
                ${v.vendedor ? `<div><label style="font-size:11px;color:var(--text-secondary)">Vendedor</label>
                  <div style="font-size:13px;font-weight:600">${State.esc(v.vendedor)}</div>
                  ${(v.comisionVendedor || 0) > 0 ? `<div style="font-size:11px;color:var(--green)">Comisión: ${State.fmtUSD(v.comisionVendedor)}</div>` : ''}
                </div>` : ''}
              </div>
            </div>

            <!-- DISPOSITIVOS VENDIDOS -->
            ${itemsDispositivos.length ? `
            <div class="card" style="margin-bottom:14px">
              <div class="card-title"><i class="ti ti-device-mobile"></i> Dispositivos Vendidos</div>
              <table><thead><tr><th>Dispositivo</th><th>Condición</th><th>Identificador</th><th>Garantía</th><th>Precio Compra</th><th>Precio Venta</th><th>Profit</th><th>Comisión</th></tr></thead>
              <tbody>${itemsDispositivos.map((i, k) => {
                const p = State.stock.find(s => s.id === i.stockId);
                const profit = i.precio - (i.costo||0) - comDisp[k];
                const diasRestantes = i.garantiaFin ? Math.max(0, Math.round((new Date(i.garantiaFin)-new Date())/86400000)) : null;
                const progreso = i.garantiaInicio && i.garantiaFin ? Math.min(100, Math.round((new Date()-new Date(i.garantiaInicio))/(new Date(i.garantiaFin)-new Date(i.garantiaInicio))*100)) : 0;
                return `<tr>
                  <td><b>${i.nombre}</b>${p?.notas?`<div style="font-size:10px;color:var(--text-secondary);font-style:italic">${p.notas}</div>`:''}</td>
                  <td><span class="badge b-amber">${p?.estadoProducto||'Usado'}</span></td>
                  <td style="font-family:monospace;font-size:11px">${i.imei ? i.imei : `<button onclick="Ventas.editarImeiItem(${v.id},'${i.nombre.replace(/'/g,"\\'")}',event)" style="font-size:10px;padding:2px 7px;border:1px dashed var(--border-strong);border-radius:5px;background:none;color:var(--text-secondary);cursor:pointer">+ IMEI</button>`}</td>
                  <td>${diasRestantes !== null ? `
                    <div style="font-size:11px;color:var(--green);font-weight:600">Garantía activa</div>
                    <div style="font-size:10px;color:var(--text-secondary)">${diasRestantes} días restantes</div>
                    <div style="height:4px;background:var(--border);border-radius:2px;margin-top:4px;width:80px"><div style="height:4px;background:var(--green);border-radius:2px;width:${100-progreso}%"></div></div>
                  ` : '—'}</td>
                  <td>${State.fmtUSD(i.costo||0)}</td>
                  <td><b>${State.fmtUSD(i.precio)}</b></td>
                  <td style="color:${profit>=0?'var(--green)':'var(--red)'}"><b>${profit>=0?'+':''}${State.fmtUSD(profit)}</b></td>
                  <td>${comTxt(comDisp[k]) ?? State.fmtUSD(v.comisionVendedor||0)}</td>
                </tr>`;
              }).join('')}</tbody></table>${notaMeli}
            </div>` : ''}

            <!-- ACCESORIOS VENDIDOS -->
            ${itemsAccesorios.length ? `
            <div class="card" style="margin-bottom:14px">
              <div class="card-title"><i class="ti ti-box"></i> Accesorios Vendidos</div>
              <table><thead><tr><th>Accesorio</th><th>SKU</th><th>Cantidad</th><th>Costo</th><th>Comisión plataforma</th><th>Precio venta</th><th>Profit</th></tr></thead>
              <tbody>${itemsAccesorios.map((i, k) => {
                const p = State.stock.find(s => s.id === i.stockId);
                const profit = i.precio - (i.costo||0) - comAcc[k];
                return `<tr>
                  <td>${i.nombre}${i.regalo?` <span style="font-size:10px;color:var(--green)">🎁 regalo</span>`:''}</td>
                  <td style="font-size:11px;color:var(--text-secondary)">${p?.storage||p?.notas||'N/A'}</td>
                  <td>1</td>
                  <td>${State.fmtUSD(i.costo||0)}</td>
                  <td>${comTxt(comAcc[k]) ?? State.fmtUSD(0)}</td>
                  <td>${i.regalo?`<span style="color:var(--green)">Gratis</span>`:State.fmtUSD(i.precio)}</td>
                  <td style="color:${profit>=0?'var(--green)':'var(--red)'}">${profit>=0?'+':''}${State.fmtUSD(profit)}</td>
                </tr>`;
              }).join('')}</tbody></table>${notaMeli}
            </div>` : ''}

            <!-- TRADE-IN RECIBIDO -->
            ${v.tradeIn?.valor > 0 ? `
            <div class="card" style="margin-bottom:14px;border-left:3px solid var(--green)">
              <div class="card-title"><i class="ti ti-arrows-exchange"></i> Equipo Recibido como Trade-In</div>
              <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">
                <div><label style="font-size:11px;color:var(--text-secondary)">Modelo</label><div style="font-size:13px;font-weight:600">${v.tradeIn.modelo||'—'}</div></div>
                <div><label style="font-size:11px;color:var(--text-secondary)">Color</label><div style="font-size:13px">${v.tradeIn.color||'—'}</div></div>
                <div><label style="font-size:11px;color:var(--text-secondary)">Storage</label><div style="font-size:13px">${v.tradeIn.storage||'—'}</div></div>
                <div><label style="font-size:11px;color:var(--text-secondary)">IMEI</label><div style="font-size:12px;font-family:monospace">${v.tradeIn.imei||'—'}</div></div>
                <div><label style="font-size:11px;color:var(--text-secondary)">Batería</label><div style="font-size:13px;color:var(--green)">${v.tradeIn.bateriaPct!=null?v.tradeIn.bateriaPct+'%':'—'}</div></div>
                <div><label style="font-size:11px;color:var(--text-secondary)">Estado</label><div style="font-size:13px">${v.tradeIn.estadoProducto||'—'}</div></div>
                <div><label style="font-size:11px;color:var(--text-secondary)">Grado</label><div style="font-size:13px">${v.tradeIn.grado||'—'}</div></div>
                <div><label style="font-size:11px;color:var(--text-secondary)">Valor tomado</label><div style="font-size:15px;font-weight:700;color:var(--green)">− ${State.fmtUSD(v.tradeIn.valor)}</div></div>
                ${v.tradeIn.notas?`<div style="grid-column:1/-1"><label style="font-size:11px;color:var(--text-secondary)">Notas</label><div style="font-size:12px;color:var(--text-secondary)">${v.tradeIn.notas}</div></div>`:''}
              </div>
            </div>` : ''}

            <!-- SUBTOTAL -->
            <div style="display:flex;justify-content:flex-end;margin-bottom:14px;gap:20px;flex-wrap:wrap">
              ${(()=>{
                const r = Ventas.resultadoVenta(v);
                const m = Ventas._detalleMeli(v, r);
                if (m) return Ventas._resumenMeliHtml(v, r, m);
                const c = r.margenReal>=0?'var(--green)':'var(--red)';
                let extra = '';
                if (r.quebranto > 0.005) extra = `<div style="font-size:10.5px;color:var(--red)">− ${State.fmtUSD(r.quebranto)} que no se cobraron</div>`;
                else if (r.diferencial > 0.005) extra = `<div style="font-size:10.5px;color:var(--purple)">incluye +${State.fmtUSD(r.diferencial)} de recargo</div>`;
                else if (r.pendiente > 0.005) extra = `<div style="font-size:10.5px;color:var(--amber)">${State.fmtUSD(r.pendiente)} pendiente de cobro</div>`;
                return `<div style="text-align:right">
                  <div style="font-size:12px;color:var(--text-secondary)">Subtotal Dispositivos: ${State.fmtUSD(itemsDispositivos.reduce((s,i)=>s+i.precio,0))}</div>
                  <div style="font-size:12px;color:var(--text-secondary)">Subtotal Accesorios: ${State.fmtUSD(itemsAccesorios.reduce((s,i)=>s+i.precio,0))}</div>
                  <div style="font-size:16px;font-weight:700;margin-top:6px">Subtotal: ${State.fmtUSD(total)}</div>
                  <div style="font-size:12px;color:${c}">Profit: ${r.margenReal>=0?'+':''}${State.fmtUSD(r.margenReal)}</div>${extra}</div>`;
              })()}
            </div>

            <!-- PAGOS -->
            <div class="card" style="margin-bottom:14px">
              <div class="card-title"><i class="ti ti-credit-card"></i> Pagos</div>
              ${(()=>{ const dif = pagado - total; return dif > 0.01 ? `<div style="display:flex;justify-content:space-between;align-items:center;background:rgba(139,92,246,0.08);border:1px solid var(--purple);border-radius:8px;padding:7px 12px;margin-bottom:10px;font-size:12px"><span style="color:var(--purple);font-weight:600"><i class="ti ti-credit-card"></i> Diferencial cobrado</span><span style="color:var(--purple);font-weight:700">+${State.fmtUSD(dif)}</span></div>` : ''; })()}
              <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px">
                <div><label style="font-size:11px;color:var(--text-secondary)">Total Venta</label><div style="font-size:17px;font-weight:700">${State.fmtUSD(total)}</div></div>
                <div><label style="font-size:11px;color:var(--text-secondary)">Total Pagos</label><div style="font-size:17px;font-weight:700">${State.fmtUSD(pagado)}</div></div>
                <div><label style="font-size:11px;color:var(--text-secondary)">Saldo</label><div style="font-size:17px;font-weight:700;color:${cobroV.aLiberar?'var(--amber)':saldo>=0?'var(--green)':'var(--red)'}">${cobroV.aLiberar?'A liberar por Mercado Libre':saldo>=0?'✓ Pagado':State.fmtUSD(-saldo)+' pendiente'}</div></div>
              </div>
              ${v.tradeIn?.valor > 0 ? `
                <div style="display:flex;justify-content:space-between;align-items:center;background:var(--bg-secondary);border:1px solid var(--green);border-radius:8px;padding:10px 12px;margin-bottom:6px">
                  <div style="display:flex;align-items:center;gap:10px">
                    <i class="ti ti-arrows-exchange" style="font-size:20px;color:var(--green)"></i>
                    <div>
                      <div style="font-size:12.5px;font-weight:600;color:var(--green)">Trade-In: ${v.tradeIn.modelo||'Equipo'}</div>
                      <div style="font-size:11px;color:var(--text-secondary)">${v.tradeIn.color||''} ${v.tradeIn.storage||''} ${v.tradeIn.bateriaPct!=null?'· '+v.tradeIn.bateriaPct+'%':''}</div>
                      ${(!this._tradeInEnStock(v) && v.tradeIn.modelo) ? `<button class="btn btn-sm" style="margin-top:6px;color:var(--amber);border-color:var(--amber)" onclick="Ventas.ingresarTradeInAlStock(${v.id})"><i class="ti ti-package-import"></i> Ingresar al stock</button><div style="font-size:10px;color:var(--amber);margin-top:3px">No figura en el stock</div>` : ''}
                    </div>
                  </div>
                  <div style="font-size:13px;font-weight:600;color:var(--green)">${State.fmtUSD(v.tradeIn.valor)}</div>
                </div>` : ''}
              ${v.pagos.map(p => `
                <div style="display:flex;justify-content:space-between;align-items:center;background:var(--bg-secondary);border-radius:8px;padding:10px 12px;margin-bottom:6px">
                  <div style="display:flex;align-items:center;gap:10px">
                    <i class="ti ti-${p.bolsillo?.includes('USD')||p.bolsillo?.includes('USDT')?'currency-dollar':'building-bank'}" style="font-size:20px;color:var(--text-secondary)"></i>
                    <div>
                      <div style="font-size:12.5px;font-weight:600">${p.persona} — ${p.bolsillo}${p.esTarjeta?` <span class="badge b-purple" style="font-size:9px">Tarjeta</span>`:''}</div>
                      <div style="font-size:11px;color:var(--text-secondary)">${v.fecha}</div>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:10px">
                    <div style="text-align:right">
                      <div style="font-size:13px;font-weight:600">${State.fmtUSD(p.monto)}</div>
                      ${p.bolsillo?.startsWith('ARS') ? `<div style="font-size:10px;color:var(--text-secondary)">$${Math.round(p.monto*(p.cotizacionDiferencial||State.refBlue)).toLocaleString('es-AR')} ARS @ $${(p.cotizacionDiferencial||State.refBlue).toLocaleString('es-AR')}</div>` : ''}
                    </div>
                    ${p.id ? `<button onclick="Ventas.eliminarPago(${id},${p.id})" title="Eliminar pago" style="background:none;border:none;cursor:pointer;font-size:17px;padding:4px;opacity:0.6;line-height:1" onmouseover="this.style.opacity=1" onmouseout="this.style.opacity=0.6">🗑️</button>` : ''}
                  </div>
                </div>
              `).join('')}
            </div>

            <!-- NOTAS -->
            <div class="card" style="margin-bottom:14px">
              <div class="card-title"><i class="ti ti-notes"></i> Notas internas</div>
              <div id="venta-notas-list" style="margin-bottom:10px"></div>
              <div style="display:flex;gap:8px">
                <input type="text" id="venta-nota-input" placeholder="Escribir una nota..." style="flex:1;font-size:12px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px">
                <button class="btn btn-sm btn-primary" onclick="Ventas.agregarNota(${id})"><i class="ti ti-send"></i></button>
              </div>
            </div>

          </div>

          <!-- FOOTER -->
          <div style="padding:12px 20px;border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;flex-shrink:0;flex-wrap:wrap;gap:8px">
            <button class="btn btn-sm" style="color:var(--red)" onclick="Ventas.anular(${id})">🗑️ Anular</button>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${v.clienteTel ? `<button class="btn btn-sm" onclick="Ventas._whatsappVenta(${id})" style="color:#25D366;border-color:#25D366"><i class="ti ti-brand-whatsapp"></i> WhatsApp</button>` : ''}
              ${!cerrada ? `<button class="btn btn-sm btn-primary" onclick="Ventas.abrirCobro(${id})"><i class="ti ti-cash"></i> Registrar cobro</button>` : ''}
              ${!cerrada ? `<button class="btn btn-sm" onclick="Ventas.cerrarVentaManual(${id})" style="color:var(--green);border-color:var(--green)"><i class="ti ti-lock"></i> Cerrar venta</button>` : ''}
              <button class="btn btn-sm" onclick="Ventas.closeModal()">Cerrar</button>
            </div>
          </div>
        </div>
      </div>
    `;
    this.cargarNotasVenta(id);
  },

  async cargarNotasVenta(ventaId) {
    const notas = await DB.cargarNotasVenta(ventaId);
    const list = document.getElementById('venta-notas-list');
    if (!list) return;
    if (!notas.length) { list.innerHTML = `<div style="font-size:11.5px;color:var(--text-secondary)">Sin notas todavía</div>`; return; }
    list.innerHTML = notas.map(n => `
      <div style="background:var(--bg-secondary);border-radius:8px;padding:8px 10px;margin-bottom:6px;font-size:12px">
        <div style="color:var(--text-secondary);font-size:10px;margin-bottom:3px">${n.usuario_nombre||''} · ${new Date(n.creado_en).toLocaleDateString('es-AR')}</div>
        ${n.texto}
      </div>
    `).join('');
    const v = State.ventas.find(x => x.id === ventaId);
    if (v) v.notas = notas;
  },

  async agregarNota(ventaId) {
    const input = document.getElementById('venta-nota-input');
    if (!input || !input.value.trim()) return;
    await DB.agregarNotaVenta(ventaId, input.value.trim());
    input.value = '';
    this.cargarNotasVenta(ventaId);
  },

  _abrirVentanaPDF(htmlContent, titulo) {
    const win = window.open('', '_blank', 'width=900,height=700');
    win.document.write(htmlContent);
    win.document.close();
    win.focus();
    setTimeout(() => { win.print(); }, 600);
  },

  generarRecibo(id) {
    const v = State.ventas.find(x => x.id === id);
    if (!v) return;
    const total = v.items.reduce((s, i) => s + i.precio, 0);
    const pagado = v.pagos.reduce((s, p) => s + p.monto, 0) + (v.tradeIn?.valor || 0);
    const cobroV = this._cobroVisible(v, total, pagado);
    const saldo = cobroV.dif;
    const dispositivosCats = ['iphone','android','mac','ipad','watch'];
    const itemsDisp = v.items.filter(i => { const p = State.stock.find(s => s.id === i.stockId); return p ? dispositivosCats.includes(p.cat) : false; });
    const itemsAcc = v.items.filter(i => { const p = State.stock.find(s => s.id === i.stockId); return !p || !dispositivosCats.includes(p.cat); });

    const garantiasHTML = v.items.filter(i => i.garantiaFin).map(i =>
      `<li>${i.nombre} - Válida desde ${i.garantiaInicio||v.fecha} hasta ${i.garantiaFin}</li>`
    ).join('');

    const logoB64 = localStorage.getItem('im_logo_b64');
    const fuenteId = localStorage.getItem('im_fuente') || 'system';
    const fuenteObj = (Panel?.FUENTES || []).find(f => f.id === fuenteId);
    const fuenteStack = fuenteObj?.stack || 'Helvetica Neue, Arial, sans-serif';
    const gfontUrl = fuenteObj?.google ? `https://fonts.googleapis.com/css2?family=${fuenteObj.google}&display=swap` : null;
    const LOGO_HTML = logoB64
      ? `<img src="${logoB64}" style="width:54px;height:54px;object-fit:contain">`
      : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 245" width="44" height="54"><path d="M100,18 C86,4 64,7 61,22 C58,37 71,48 83,43 C76,56 60,60 48,82 C33,108 34,140 50,162 C62,180 80,190 96,190 C108,190 116,184 124,184 C132,184 140,190 154,190 C171,190 189,176 199,154 C173,141 173,105 199,93 C189,65 168,55 150,59 C140,61 132,69 124,69 C116,69 108,61 96,59 C87,57 79,48 83,35 C87,22 100,18 100,18 Z" fill="#1a1a1a"/><path d="M104,4 C104,4 117,-1 128,10 C139,21 131,40 118,38 C109,36 99,20 104,4 Z" fill="#1a1a1a"/></svg>`;
    const LOGO_FOOTER = logoB64
      ? `<img src="${logoB64}" style="width:22px;height:22px;object-fit:contain;opacity:0.3">`
      : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 245" width="22" height="27"><path d="M100,18 C86,4 64,7 61,22 C58,37 71,48 83,43 C76,56 60,60 48,82 C33,108 34,140 50,162 C62,180 80,190 96,190 C108,190 116,184 124,184 C132,184 140,190 154,190 C171,190 189,176 199,154 C173,141 173,105 199,93 C189,65 168,55 150,59 C140,61 132,69 124,69 C116,69 108,61 96,59 C87,57 79,48 83,35 C87,22 100,18 100,18 Z" fill="#1a1a1a"/><path d="M104,4 C104,4 117,-1 128,10 C139,21 131,40 118,38 C109,36 99,20 104,4 Z" fill="#1a1a1a"/></svg>`;

    const fmtFecha = (iso) => {
      if (!iso) return '—';
      const d = State.parseFecha(iso);
      if (!d || isNaN(d)) return iso;
      return d.toLocaleDateString('es-AR', { day:'2-digit', month:'2-digit', year:'numeric' });
    };
    const fechaVentaFmt = v.fecha === 'Hoy' ? fmtFecha(new Date().toISOString()) : fmtFecha(v.fecha);
    const calcVencimiento = (fechaVenta, dias) => {
      if (!dias) return null;
      const base = fechaVenta && fechaVenta !== 'Hoy' ? new Date(fechaVenta) : new Date();
      base.setDate(base.getDate() + dias);
      return base;
    };
    const condiciones = State.condicionesGarantia || '';

    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Recibo #${v.id}</title>
    ${gfontUrl ? `<link rel="stylesheet" href="${gfontUrl}">` : ''}
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      body { font-family: ${fuenteStack},'Helvetica Neue',Arial,sans-serif; font-size: 12px; color: #1a1a1a; background: #fff; }
      .page { max-width: 760px; margin: 0 auto; padding: 32px 36px; }

      /* ── HEADER ── */
      .header { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 20px; margin-bottom: 20px; border-bottom: 3px solid #1a1a1a; }
      .brand { display: flex; align-items: center; gap: 14px; }
      .brand-text { }
      .brand-name { font-size: 22px; font-weight: 800; letter-spacing: -0.5px; line-height: 1; }
      .brand-addr { font-size: 10px; color: #666; margin-top: 5px; line-height: 1.5; }
      .header-right { display: flex; align-items: center; gap: 16px; }
      .numero-recibo { border: 1.5px solid #ccc; border-radius: 6px; padding: 10px 16px; font-size: 11px; color: #666; min-width: 150px; }
      .numero-recibo .num { font-size: 28px; font-weight: 800; color: #1a1a1a; line-height: 1.1; margin: 2px 0; }
      .recibo-badge { font-size: 30px; font-weight: 900; color: #c8c8c8; letter-spacing: 2px; }

      /* ── ACENTO ── */
      .accent-bar { background: #1a1a1a; color: #fff; padding: 8px 16px; display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; border-radius: 6px; }
      .accent-bar span { font-size: 11px; font-weight: 600; letter-spacing: 0.5px; text-transform: uppercase; }

      /* ── CLIENTE ── */
      .cliente-box { margin-bottom: 20px; padding: 14px 16px; background: #f7f7f7; border-radius: 8px; border-left: 4px solid #1a1a1a; }
      .cliente-box .label { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #888; margin-bottom: 6px; }
      .cliente-box .nombre { font-size: 16px; font-weight: 700; }
      .cliente-box .datos { font-size: 11px; color: #555; margin-top: 4px; display: flex; gap: 18px; flex-wrap: wrap; }

      /* ── TABLA ── */
      .section-title { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #888; margin-bottom: 8px; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
      thead th { background: #1a1a1a; color: #fff; padding: 7px 10px; text-align: left; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; }
      thead th:last-child { text-align: right; }
      td { padding: 9px 10px; border-bottom: 1px solid #ebebeb; font-size: 11.5px; vertical-align: top; }
      td:last-child { text-align: right; font-weight: 700; }
      .garantia-chip { display: inline-block; background: #e8f5e9; color: #2e7d32; border-radius: 20px; padding: 2px 8px; font-size: 10px; font-weight: 600; margin-top: 3px; }
      .garantia-chip.vencida { background: #fce4e4; color: #b71c1c; }
      .imei-label { font-family: monospace; font-size: 10px; color: #888; margin-top: 2px; }

      /* ── TOTALES ── */
      .totales-wrap { display: flex; justify-content: flex-end; margin-bottom: 20px; }
      .totales-box { width: 280px; }
      .totales-row { display: flex; justify-content: space-between; padding: 4px 0; font-size: 11.5px; color: #555; }
      .totales-row.grand { font-size: 16px; font-weight: 800; color: #1a1a1a; border-top: 2px solid #1a1a1a; margin-top: 6px; padding-top: 8px; }

      /* ── PAGOS ── */
      .pagos-box { margin-bottom: 20px; }
      .pago-row { display: flex; justify-content: space-between; padding: 6px 0; border-bottom: 1px solid #ebebeb; font-size: 11.5px; }
      .pago-row:last-child { border-bottom: none; }
      .pagos-resumen { display: flex; justify-content: flex-end; align-items: center; gap: 24px; margin-top: 10px; }
      .pagos-nums { text-align: right; font-size: 11.5px; }
      .estado-badge { padding: 7px 18px; font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; border-radius: 5px; }
      .estado-badge.pagado { background: #1a1a1a; color: #fff; }
      .estado-badge.pendiente { background: #ff9800; color: #fff; }

      /* ── GARANTIAS ── */
      .garantias-block { margin-bottom: 20px; padding: 14px 16px; background: #f0f7ff; border-radius: 8px; border-left: 4px solid #1565c0; }
      .garantias-block .gtitle { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #1565c0; margin-bottom: 10px; }
      .garantia-item { display: flex; justify-content: space-between; align-items: center; padding: 6px 0; border-bottom: 1px solid #dce8f5; font-size: 11.5px; }
      .garantia-item:last-child { border-bottom: none; }
      .garantia-dates { text-align: right; font-size: 10.5px; color: #444; }
      .garantia-dates .vence { font-weight: 700; color: #1565c0; font-size: 12px; }

      /* ── TYC ── */
      .tyc-block { margin-bottom: 20px; padding: 14px 16px; background: #fafafa; border: 1px solid #e0e0e0; border-radius: 8px; }
      .tyc-block .tyc-title { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #888; margin-bottom: 8px; }
      .tyc-block p { font-size: 10.5px; color: #555; line-height: 1.6; }

      /* ── FIRMA ── */
      .firma-section { display: flex; gap: 30px; margin-bottom: 20px; margin-top: 24px; }
      .firma-box { flex: 1; padding-top: 36px; border-top: 1.5px solid #1a1a1a; text-align: center; font-size: 10px; color: #888; }

      /* ── FOOTER ── */
      .footer { text-align: center; font-size: 9px; color: #aaa; padding-top: 12px; border-top: 1px solid #e0e0e0; display: flex; flex-direction: column; align-items: center; gap: 3px; }
      .footer svg { margin-bottom: 4px; opacity: 0.25; }

      @media print { .page { padding: 16px 20px; } body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
    </style></head><body><div class="page">

    <!-- HEADER -->
    <div class="header">
      <div class="brand">
        ${LOGO_HTML}
        <div class="brand-text">
          <div class="brand-name">iPhoneMood</div>
          <div class="brand-addr">Julio Argentino Roca 700, Granadero Baigorria, Santa Fe<br>Tel: +54 9 3413 66-2150 · iphonemood.ar@gmail.com</div>
        </div>
      </div>
      <div class="header-right">
        <div class="numero-recibo">
          <div>N° Recibo:</div>
          <div class="num">${v.id}</div>
          <div style="margin-top:6px">Fecha:</div>
          <div style="font-weight:700;color:#1a1a1a">${fechaVentaFmt}</div>
        </div>
        <div class="recibo-badge">RECIBO</div>
      </div>
    </div>

    <!-- BARRA ACENTO -->
    <div class="accent-bar">
      <span>Comprobante de venta — iPhoneMood Rosario</span>
      <span>Venta #${v.id} · ${v.estado === 'cerrada' ? 'Cerrada' : 'Abierta'}</span>
    </div>

    <!-- CLIENTE -->
    <div class="cliente-box">
      <div class="label">Recibido por</div>
      <div class="nombre">${State.esc(v.cliente)}</div>
      <div class="datos">
        ${v.clienteTel ? `<span>📞 ${State.esc(v.clienteTel)}</span>` : ''}
        ${v.clienteDni ? `<span>DNI: ${v.clienteDni}</span>` : ''}
        ${v.vendedor ? `<span>Vendedor: ${v.vendedor}</span>` : ''}
      </div>
    </div>

    <!-- ITEMS -->
    <div class="section-title">Detalle de Productos y Servicios</div>
    <table>
      <thead><tr>
        <th style="width:40px">Cant.</th>
        <th>Descripción</th>
        <th style="width:120px">Garantía</th>
        <th style="width:100px;text-align:right">Precio</th>
      </tr></thead>
      <tbody>
      ${v.items.map((i, idx) => {
        const stockItem = State.stock.find(s => s.id === i.stockId);
        const diasGar = i.garantiaDias || (i.garantiaFin ? Math.max(0, Math.round((new Date(i.garantiaFin)-new Date())/86400000)) : null);
        const hoy = new Date();
        const vence = i.garantiaFin ? new Date(i.garantiaFin) : (diasGar ? calcVencimiento(v.fecha, diasGar) : null);
        const activa = vence && vence >= hoy;
        return `<tr>
          <td style="text-align:center">1</td>
          <td>
            <div style="font-weight:600">${i.nombre}</div>
            ${i.imei ? `<div class="imei-label">IMEI: ${i.imei}</div>` : ''}
            ${stockItem?.estadoProducto ? `<div style="font-size:10px;color:#888">${stockItem.estadoProducto}</div>` : ''}
            ${!i.stockId && !i.regalo ? `<button class="btn btn-sm" style="margin-top:5px;font-size:10.5px" onclick="event.stopPropagation();Ventas.abrirAsignarStock(${v.id}, ${idx})" title="Este producto se cargó a mano y no está unido a ninguna unidad del inventario">🔗 Vincular equipo del stock</button>` : ''}
          </td>
          <td>
            ${vence ? `<span class="garantia-chip ${activa?'':'vencida'}">${activa ? 'Activa' : 'Vencida'}</span>` : '<span style="color:#bbb;font-size:11px">Sin garantía</span>'}
          </td>
          <td>USD ${i.precio.toFixed(2)}</td>
        </tr>`;
      }).join('')}
      ${v.tradeIn?.modelo ? `<tr>
        <td style="text-align:center">1</td>
        <td><div style="font-weight:600">Trade-In: ${v.tradeIn.modelo}</div><div style="font-size:10px;color:#888">Entregado como parte de pago</div></td>
        <td><span style="color:#bbb;font-size:11px">—</span></td>
        <td style="color:#b00000">- USD ${(v.tradeIn.valor||0).toFixed(2)}</td>
      </tr>` : ''}
      </tbody>
    </table>

    <!-- TOTALES -->
    <div class="totales-wrap">
      <div class="totales-box">
        <div class="totales-row"><span>Subtotal Dispositivos</span><span>USD ${itemsDisp.reduce((s,i)=>s+i.precio,0).toFixed(2)}</span></div>
        <div class="totales-row"><span>Subtotal Accesorios</span><span>USD ${itemsAcc.reduce((s,i)=>s+i.precio,0).toFixed(2)}</span></div>
        ${v.tradeIn?.valor ? `<div class="totales-row" style="color:#b00000"><span>Trade-In (descuento)</span><span>- USD ${v.tradeIn.valor.toFixed(2)}</span></div>` : ''}
        <div class="totales-row grand"><span>TOTAL</span><span>USD ${Math.max(0,total-(v.tradeIn?.valor||0)).toFixed(2)}</span></div>
      </div>
    </div>

    <!-- PAGOS -->
    <div class="pagos-box">
      <div class="section-title">Pagos Realizados</div>
      ${v.pagos.map(p => `
        <div class="pago-row">
          <span>${fechaVentaFmt} · ${p.bolsillo}</span>
          <span>${p.bolsillo?.startsWith('ARS') ? `$ ${(p.monto*(p.cotizacionDiferencial||State.refBlue)).toLocaleString('es-AR')} ARS (USD ${p.monto} @ $${(p.cotizacionDiferencial||State.refBlue).toLocaleString('es-AR')})` : `USD ${p.monto.toFixed(2)}`}</span>
        </div>`).join('')}
      <div class="pagos-resumen">
        <div class="pagos-nums">
          <div>Total pagado: <b>USD ${pagado.toFixed(2)}</b></div>
          ${saldo < -0.01 ? `<div style="color:#b00000">Saldo: <b>USD ${saldo.toFixed(2)}</b></div>` : ''}
        </div>
        <div class="estado-badge ${saldo <= 0.01 ? 'pagado' : 'pendiente'}">${saldo <= 0.01 ? 'PAGADO' : 'SALDO PENDIENTE'}</div>
      </div>
    </div>

    <!-- GARANTÍAS CON FECHAS -->
    ${v.items.some(i => i.garantiaDias || i.garantiaFin) ? `
    <div class="garantias-block">
      <div class="gtitle">🛡 Garantía incluida</div>
      ${v.items.filter(i => i.garantiaDias || i.garantiaFin).map(i => {
        const hoy = new Date();
        const vence = i.garantiaFin ? new Date(i.garantiaFin) : calcVencimiento(v.fecha, i.garantiaDias);
        const activa = vence && vence >= hoy;
        const diasRest = vence ? Math.max(0, Math.round((vence - hoy) / 86400000)) : 0;
        return `<div class="garantia-item">
          <span><b>${i.nombre}</b>${i.imei ? ` · IMEI ${i.imei}` : ''}</span>
          <div class="garantia-dates">
            <div>Desde: ${fechaVentaFmt}</div>
            <div class="vence">Vence: ${vence ? fmtFecha(vence.toISOString()) : '—'}</div>
            <div style="font-size:9.5px;color:${activa?'#388e3c':'#b71c1c'}">${activa ? `${diasRest} días restantes` : 'Garantía vencida'}</div>
          </div>
        </div>`;
      }).join('')}
    </div>` : ''}

    <!-- CONDICIONES DE GARANTIA -->
    ${condiciones ? `
    <div class="tyc-block">
      <div class="tyc-title">Términos y condiciones de garantía</div>
      <p>${condiciones.replace(/\n/g,'<br>')}</p>
    </div>` : ''}

    <!-- FIRMA -->
    <div class="firma-section">
      <div class="firma-box">Firma</div>
      <div class="firma-box">Aclaración</div>
      <div class="firma-box">DNI</div>
    </div>

    <!-- FOOTER -->
    <div class="footer">
      ${LOGO_FOOTER}
      <span>DOCUMENTO NO VÁLIDO COMO FACTURA</span>
      <span>Generado el ${new Date().toLocaleDateString('es-AR')} a las ${new Date().toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit'})}</span>
      <span>Recibo N° ${v.id} · iPhoneMood · Granadero Baigorria, Santa Fe</span>
    </div>

    </div></body></html>`;
    this._abrirVentanaPDF(html, `Recibo_${v.id}`);
  },

  generarDetallePDF(id) {
    const v = State.ventas.find(x => x.id === id);
    if (!v) return;
    const total = v.items.reduce((s, i) => s + i.precio, 0);
    // El equipo entregado en parte de pago (canje) cuenta como pagado: igual que en la ficha, el cobro y el recibo.
    const pagado = v.pagos.reduce((s, p) => s + p.monto, 0) + (v.tradeIn?.valor || 0);
    const cobroV = this._cobroVisible(v, total, pagado);
    const saldo = cobroV.dif;
    const profitTotal = v.items.reduce((s,i)=>s+(i.precio-(i.costo||0)),0);
    const dispositivosCats = ['iphone','android','mac','ipad','watch'];
    const itemsDisp = v.items.filter(i => { const p = State.stock.find(s => s.id === i.stockId); return p ? dispositivosCats.includes(p.cat) : false; });
    const itemsAcc = v.items.filter(i => { const p = State.stock.find(s => s.id === i.stockId); return !p || !dispositivosCats.includes(p.cat); });

    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Venta #${v.id}</title>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      body { font-family: Arial, sans-serif; font-size: 12px; color: #1a1a1a; padding: 20px; }
      .header { margin-bottom: 16px; }
      .header h1 { font-size: 22px; margin-bottom: 2px; }
      .header .sub { font-size: 11px; color: #666; }
      .section { margin-bottom: 16px; }
      .section h3 { font-size: 13px; border-bottom: 1px solid #ccc; padding-bottom: 4px; margin-bottom: 8px; }
      .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 20px; margin-bottom: 12px; }
      .info-grid div { font-size: 11px; }
      .info-grid span { color: #666; display: block; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 11px; }
      th { background: #1a1a1a; color: #fff; padding: 5px 7px; text-align: left; }
      td { padding: 5px 7px; border-bottom: 1px solid #e0e0e0; vertical-align: top; }
      .resumen { text-align: right; border-top: 1px solid #ccc; padding-top: 8px; }
      .resumen div { margin-bottom: 2px; }
      .footer { text-align: center; font-size: 9px; color: #aaa; margin-top: 20px; border-top: 1px solid #e0e0e0; padding-top: 8px; }
      @media print { body { padding: 10px; } }
    </style></head><body>
    <div class="header">
      <div style="font-size:16px;font-weight:bold">IPhoneMood</div>
      <h1>DETALLE DE VENTA</h1>
      <div class="sub">Venta #${v.id} · Fecha: ${v.fecha} · Estado: ${v.estado==='cerrada'?'Cerrada':'Abierta'}</div>
    </div>

    <div class="section">
      <h3>INFORMACIÓN DEL CLIENTE</h3>
      <div class="info-grid">
        <div><span>Cliente</span>${State.esc(v.cliente)}</div>
        ${v.clienteTel?`<div><span>Teléfono</span>${State.esc(v.clienteTel)}</div>`:''}
        ${v.clienteDni?`<div><span>DNI</span>${v.clienteDni}</div>`:''}
        <div><span>Vendedor</span>${v.vendedor||'—'}</div>
      </div>
    </div>

    ${itemsDisp.length ? `
    <div class="section">
      <h3>DISPOSITIVOS VENDIDOS</h3>
      <table><thead><tr><th>Dispositivo</th><th>Condición</th><th>Identificador</th><th>Garantía</th><th>P.Compra</th><th>P.Venta</th><th>Profit</th><th>Comisión</th></tr></thead>
      <tbody>${itemsDisp.map(i=>{
        const p=State.stock.find(s=>s.id===i.stockId);
        const dias=i.garantiaFin?Math.max(0,Math.round((new Date(i.garantiaFin)-new Date())/86400000)):null;
        const profit=i.precio-(i.costo||0);
        return `<tr><td><b>${i.nombre}</b>${p?.notas?`<br><small style="color:#666;font-style:italic">${p.notas}</small>`:''}</td><td>${p?.estadoProducto||'Usado'}</td><td style="font-family:monospace;font-size:10px">${i.imei||'—'}</td><td>${dias!==null?`${dias} días restantes`:'—'}</td><td>$${(i.costo||0).toFixed(2)}</td><td>$${i.precio}</td><td style="color:${profit>=0?'green':'red'}">${profit>=0?'+':''}$${profit.toFixed(2)}</td><td>$${(v.comisionVendedor||0).toFixed(2)}</td></tr>`;
      }).join('')}</tbody></table>
    </div>` : ''}

    ${itemsAcc.length ? `
    <div class="section">
      <h3>ACCESORIOS VENDIDOS</h3>
      <table><thead><tr><th>Accesorio</th><th>SKU</th><th>Cant.</th><th>P.Compra</th><th>P.Venta</th><th>Profit</th><th>Comisión</th></tr></thead>
      <tbody>${itemsAcc.map(i=>{
        const p=State.stock.find(s=>s.id===i.stockId);
        const profit=i.precio-(i.costo||0);
        return `<tr><td>${i.nombre}</td><td style="font-size:10px">${p?.storage||p?.notas||'N/A'}</td><td>1</td><td>$${(i.costo||0).toFixed(2)}</td><td>$${i.precio}</td><td style="color:${profit>=0?'green':'red'}">${profit>=0?'+':''}$${profit.toFixed(2)}</td><td>$0</td></tr>`;
      }).join('')}</tbody></table>
    </div>` : ''}

    <div class="section">
      <h3>PAGOS REGISTRADOS</h3>
      <table><thead><tr><th>Fecha</th><th>Método</th><th>Monto</th></tr></thead>
      <tbody>${v.pagos.map(p=>`<tr><td>${v.fecha}</td><td>${p.bolsillo}${p.esTarjeta?' (Tarjeta)':''}</td><td>${p.bolsillo?.startsWith('ARS')?`$ ${(p.monto*(p.cotizacionDiferencial||State.refBlue)).toLocaleString('es-AR')} ARS (USD ${p.monto} @ $${(p.cotizacionDiferencial||State.refBlue).toLocaleString('es-AR')})`:State.fmtUSD(p.monto)}</td></tr>`).join('')}${v.tradeIn?.valor > 0 ? `<tr><td>${v.fecha}</td><td>Canje: ${State.esc(v.tradeIn.modelo || 'equipo entregado')}</td><td>${State.fmtUSD(v.tradeIn.valor)}</td></tr>` : ''}</tbody>
      </table>
    </div>

    <div class="resumen">
      <div>Total Venta: <b>$${total.toFixed(2)} USD</b></div>
      <div style="color:${profitTotal>=0?'green':'red'}">Profit Total: ${profitTotal>=0?'+':''}$${profitTotal.toFixed(2)} USD</div>
      <div>Total Pagado: <b>$${pagado.toFixed(2)} USD</b></div>
      <div>Saldo: <b>$${saldo.toFixed(2)} USD</b></div>
      <div style="font-weight:bold;margin-top:4px">Ganancia bruta: ${profitTotal>=0?'+':''}$${profitTotal.toFixed(2)} USD</div>
    </div>

    <div class="footer">
      Generado el ${new Date().toLocaleDateString('es-AR')} a las ${new Date().toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit'})}
    </div>
    </body></html>`;
    this._abrirVentanaPDF(html, `Venta_${v.id}`);
  },

  _sugerirWhatsappVenta(v) {
    const banner = document.createElement('div');
    banner.style.cssText = 'position:fixed;bottom:80px;right:20px;background:var(--bg-elevated);border:1px solid #25D366;border-radius:var(--radius-lg);padding:12px 16px;z-index:9000;box-shadow:var(--shadow-md);max-width:300px';
    banner.innerHTML = `
      <div style="font-size:12px;font-weight:600;color:#25D366;margin-bottom:6px"><i class="ti ti-brand-whatsapp"></i> ¿Enviar recibo por WhatsApp?</div>
      <div style="font-size:11px;color:var(--text-secondary);margin-bottom:10px">Venta #${v.id} para <b>${State.esc(v.cliente)}</b></div>
      <div style="display:flex;gap:6px">
        <button onclick="this.closest('div[style]').remove()" style="flex:1;font-size:11px;padding:5px;border:1px solid var(--border);border-radius:6px;background:transparent;color:var(--text-secondary);cursor:pointer">No</button>
        <button onclick="Ventas._whatsappVenta(${v.id});this.closest('div[style]').remove()" style="flex:2;font-size:11px;padding:5px;border:none;border-radius:6px;background:#25D366;color:#fff;cursor:pointer;font-weight:600"><i class="ti ti-brand-whatsapp"></i> Enviar</button>
      </div>`;
    document.body.appendChild(banner);
    setTimeout(() => banner.remove(), 12000);
  },

  _whatsappVenta(id) {
    const v = State.ventas.find(x => x.id === id);
    if (!v) return;
    const total = v.items.reduce((s, i) => s + i.precio, 0);
    const items = v.items.map(i => `• ${i.nombre}${i.imei ? ` (IMEI: ${i.imei})` : ''} — USD ${i.precio.toFixed(0)}`).join('\n');
    const estado = v.estado === 'cerrada' ? '✅ Pagado' : '⏳ Saldo pendiente';
    const msg = `¡Hola ${v.cliente}! 🙌\n\nAcá va el resumen de tu compra en *iPhoneMood*:\n\n${items}\n\n💰 *Total: USD ${total.toFixed(0)}*\n${estado}\n\n¡Muchas gracias por elegirnos! 😊\n_iPhoneMood — Rosario_`;
    const tel = (v.clienteTel || '').replace(/\D/g, '');
    window.open(`https://wa.me/${tel ? '549' + tel : ''}?text=${encodeURIComponent(msg)}`, '_blank');
  },

  // ── Registrar cobro en ventas abiertas ────────────────
  // Las ventas de Mercado Libre las mueven SOLO las funciones de la base (procesar,
  // acreditar, revertir): cobrar, cerrar, borrar un pago o anular desde acá rompería
  // la cuenta de lo acreditado.
  // El equipo que entra como trade-in, listo para guardarse en el stock.
  _productoDeTradeIn(ti, cliente) {
    const imeis = ti.imei ? [ti.imei] : [];
    const nombre = [ti.modelo, ti.storage, ti.color].filter(Boolean).join(' ') || ti.modelo;
    return {
      nombre,
      obj: {
        cat: ti.cat || 'iphone', nombre, costoUSD: ti.valor,
        // La columna precio_ars es obligatoria en la base: con null el alta fallaba
        // siempre y el equipo nunca entraba al stock. Entra en 0 (sin tasar): así
        // queda fuera de la web pública (precios.html solo lista precio_ars > 0)
        // hasta que se le ponga precio a mano.
        cantidad: imeis.length > 0 ? imeis.length : 1, imeis, cotiz: State.refBlue, precioARS: 0,
        proveedor: 'Trade-In', custodio: ti.custodio || '',
        notas: [ti.notas, `Trade-in de venta a ${cliente}`].filter(Boolean).join(' | '),
        estadoInventario: ti.revisar ? 'en_reparacion' : 'disponible', grado: ti.grado || 'Sin grado',
        modelo: ti.modelo, storage: ti.storage || '', color: ti.color || '',
        bateriaPct: ti.bateriaPct || null, estadoProducto: ti.estadoProducto || '',
        estadoFuncional: (ti.cat || 'iphone') === 'iphone' ? (ti.estadoFuncional || null) : null,
      },
    };
  },
  // Da de alta el equipo del trade-in. Si la base lo rechaza porque el IMEI YA figura en
  // otro producto del stock (típico: un equipo que la casa vendió antes y vuelve), el
  // equipo físico existe igual: entra SIN IMEI, con el IMEI anotado en las notas, y se
  // avisa para revisarlo. Cualquier otro error se devuelve tal cual, con su motivo.
  //   → { id, obj, nombre, error, aviso }
  async _altaTradeIn(ti, cliente) {
    const { obj, nombre } = this._productoDeTradeIn(ti, cliente);
    let r = await DB.guardarProductoStock(obj, null);
    let aviso = '';
    if ((r.error || !r.id) && obj.imeis.length && /imei/i.test(String(r.error?.message || ''))) {
      const imei = obj.imeis[0];
      obj.imeis = []; obj.cantidad = 1;
      obj.notas = [obj.notas, `IMEI ${imei} (ya figuraba en otro producto del stock: revisar)`].filter(Boolean).join(' | ');
      const r2 = await DB.guardarProductoStock(obj, null);
      if (!r2.error && r2.id) {
        r = r2;
        aviso = `El equipo "${nombre}" entró al stock SIN IMEI porque el IMEI ${imei} ya estaba cargado en otro producto. Revisalo en Stock.`;
      }
    }
    if (!r.error && r.id) obj.id = r.id;
    return { id: r.error ? null : r.id, obj, nombre, error: r.error, aviso };
  },
  // ¿El equipo de este trade-in ya está en el stock? (la nota «Trade-in de venta #N» lo ata)
  _tradeInEnStock(v) {
    if (v.tradeInStockId) return true;
    return (State.stock || []).some(s => s.proveedor === 'Trade-In' && String(s.notas || '').includes(`Trade-in de venta #${v.id}`));
  },
  // Un canje de una venta anterior a 0.3.0 puede no tener el estado funcional ni la batería: se le piden a quien lo
  // ingresa (con el equipo a la vista). Cancelar no ingresa nada. Devuelve una COPIA completa o null.
  async _completarTradeInViejo(ti) {
    const d = { ...ti };
    if ((d.cat || 'iphone') !== 'iphone') return d;   // los otros rubros entran como siempre
    if (!State.ESTADO_ESTETICO_OPCIONES.includes(String(d.estadoProducto || '').trim())) {
      const ops = State.ESTADO_ESTETICO_OPCIONES;
      const r = prompt(`Al canje (${d.modelo}) le falta el estado del producto. Mirando el equipo, escribí el número:\n${ops.map((o, i) => `${i + 1} = ${o}`).join('\n')}`);
      if (r === null) return null;
      const op = ops[Number(String(r).trim()) - 1];
      if (!op || !/^[0-9]+$/.test(String(r).trim())) { toast('Ese número no está en la lista: no se ingresó.'); return null; }
      d.estadoProducto = op;
    }
    if (!State.esUsadoControlado({ cat: 'iphone', ...d })) return d;
    if (!State.ESTADO_FUNCIONAL_OPCIONES.includes(d.estadoFuncional)) {
      const r = prompt(`Al canje (${d.modelo}) le falta el estado funcional. Mirando el equipo, escribí 1 o 2:\n1 = Funciona todo\n2 = Con fallas`);
      if (r === null) return null;
      const op = { 1: 'Funciona todo', 2: 'Con fallas' }[String(r).trim()];
      if (!op) { toast('Escribí 1 o 2: no se ingresó.'); return null; }
      d.estadoFuncional = op;
    }
    if (!(Number.isInteger(d.bateriaPct) && d.bateriaPct >= 1 && d.bateriaPct <= 100)) {
      const r = prompt(`Al canje (${d.modelo}) le falta la batería. Mirando el equipo, escribila (de 1 a 100, sin decimales):`);
      if (r === null) return null;
      const b = State.bateriaDeTexto(r);
      if (b === null || State.bateriaInvalida(b)) { toast('La batería va de 1 a 100 %, sin decimales: no se ingresó.'); return null; }
      d.bateriaPct = b;
    }
    return d;
  },
  // Recuperación manual: la venta se guardó pero el equipo no llegó al stock.
  async ingresarTradeInAlStock(id) {
    const v = State.ventas.find(x => x.id === id);
    if (!v?.tradeIn?.modelo || !(v.tradeIn.valor > 0)) { toast('Esta venta no tiene un trade-in para ingresar.'); return; }
    if (this._tradeInEnStock(v)) { toast('El equipo de este trade-in ya figura en el stock.'); return; }
    // Una venta anterior a 0.3.0 puede tener el canje sin estado funcional: no se inventa (decisión 2.4).
    const datosTI = await this._completarTradeInViejo(v.tradeIn);
    if (!datosTI) return;
    const faltaTI = State.faltaEstadoUsado({ cat: 'iphone', ...datosTI });
    if (faltaTI) { toast(`Del equipo de este trade-in falta ${faltaTI}: no se ingresó.`); return; }
    if (!confirm(`¿Ingresar al stock el equipo del trade-in de la venta #${id} (${v.tradeIn.modelo})?\n\nSe crea un equipo NUEVO. Antes mirá en Stock que no esté ya cargado.`)) return;
    const alta = await this._altaTradeIn(datosTI, v.cliente);
    if (!alta.id) {
      toast(`⚠️ No se pudo ingresar: ${State.esc(alta.error?.message || 'error desconocido')}`);
      return;
    }
    const notas = [alta.obj.notas, `Trade-in de venta #${id} — ${v.cliente}`].filter(Boolean).join(' | ');
    alta.obj.notas = notas;
    await DB.actualizarNotasStock(alta.id, notas);
    State.stock.push(alta.obj);
    v.tradeInStockId = alta.id;
    DB.registrarMovimientoStock(alta.id, 'trade_in', `Recibido como trade-in de ${v.cliente} en venta #${id} (ingresado después)`,
      0, v.tradeIn.imei ? 0 : 1, { ventaId: id, cliente: v.cliente, valor: v.tradeIn.valor });
    toast(alta.aviso ? '⚠️ ' + State.esc(alta.aviso) : 'Equipo del trade-in ingresado al stock.');
    this.viewSale(id);
  },

  _esMeli(v) { return v?.tipoVenta === 'mercadolibre' || v?.meliOrdenId != null; },
  // Datos de Mercado Libre para el detalle de una venta: la cotización congelada y, si la orden todavía no se acreditó y
  // sus importes están confirmados, lo que se va a quedar Mercado Libre (retenido en pesos ÷ cotización).
  //   → null si no es de Mercado Libre; { cot, estimado: número | null, profitDespues }
  // Reparte `totalC` centavos (entero) entre ítems en proporción a `pesos` (enteros), SIN perder ni inventar centavos:
  // método del mayor resto (los restos iguales, al primero). Con pesos todos en cero se reparte en partes iguales.
  //   → arreglo de enteros que SUMA exactamente totalC.
  _repartirCentavos(totalC, pesos) {
    const n = pesos.length;
    if (!n) return [];
    // BigInt: el producto total × peso puede salirse de los enteros seguros de JavaScript y ahí se pierden o inventan centavos.
    const entero = x => (Number.isFinite(Number(x)) && Number(x) > 0 ? BigInt(Math.round(Number(x))) : 0n);
    const T = entero(totalC), P = pesos.map(entero);
    const W = P.reduce((a, b) => a + b, 0n);
    const N = BigInt(n);
    const base = P.map(w => (W > 0n ? (T * w) / W : T / N));
    let resto = T - base.reduce((a, b) => a + b, 0n);
    const orden = P.map((w, i) => ({ i, f: W > 0n ? (T * w) % W : 0n })).sort((a, b) => (b.f > a.f ? 1 : b.f < a.f ? -1 : a.i - b.i));
    for (let k = 0; resto > 0n; k++, resto--) base[orden[k % n].i] += 1n;
    return base.map(Number);
  },
  // Comisión de Mercado Libre (cargos + envío) en DÓLARES, repartida por ítem según su precio. Real cuando la orden ya se
  // acreditó (costo del canal guardado en la venta); estimada antes (retenido en pesos ÷ cotización); desconocida si no hay
  // importes confirmados (nunca se inventa). Devuelve null si la venta no es de Mercado Libre.
  //   → { total, porItem[] (alineado con v.items), estimada, conocida }
  _comisionPorItem(v, r) {
    if (!this._esMeli(v)) return null;
    const real = r.costoCanalReal > 0;
    const conocida = real || r.canalEstimado !== null;
    const totalC = conocida ? Math.round((real ? r.costoCanalReal : r.canalEstimado) * 100) : 0;
    const items = v.items || [];
    const pesos = items.map(i => (i.regalo || !Number.isFinite(Number(i.precio)) ? 0 : Math.max(0, Math.round(Number(i.precio) * 100))));
    const parte = this._repartirCentavos(totalC, pesos);
    return { total: totalC / 100, porItem: parte.map(c => c / 100), estimada: conocida && !real, conocida };
  },
  // La orden de Mercado Libre de una venta (o null). Búsqueda directa, sin caché: siempre refleja el estado actual, incluso si una
  // orden se reemplaza dentro de la misma lista.
  _ordenDeVenta(vid) {
    return (State.meliOrdenes || []).find(o => o && o.ventaId === vid) || null;
  },
  // Número de la orden en Mercado Libre (el que se ve en su panel), para identificar la venta. '' si no se conoce.
  _numeroMeli(v) {
    if (!this._esMeli(v)) return '';
    const o = this._ordenDeVenta(v.id);
    return o && o.orderId ? String(o.orderId) : '';
  },
  // Comisión (cargos + envío) estimada de una venta de Mercado Libre aún sin acreditar: lo que retiene (bruto − neto, en pesos)
  // a la cotización congelada. null si no hay importes confirmados: nunca se inventa.
  _canalEstimado(v) {
    const cot = Number(v.meliCotizacion);
    if (!(cot > 0)) return null;
    const o = this._ordenDeVenta(v.id);
    if (!o || o.acreditado || o.revertidaEn || !o.financieraCompleta || !Number.isFinite(o.bruto) || !Number.isFinite(o.neto) || o.bruto < o.neto) return null;
    return State.cent((o.bruto - o.neto) / cot);
  },
  _detalleMeli(v, r) {
    if (!this._esMeli(v)) return null;
    const cot = Number(v.meliCotizacion);
    if (!(cot > 0)) return null;
    const o = this._ordenDeVenta(v.id);
    // Precio que pagó el comprador en Mercado Libre, en pesos (de donde sale el total en dólares de la venta).
    const ars = o && Number.isFinite(o.bruto) ? o.bruto : null;
    // `margenReal` ya descuenta la comisión (real o estimada): es el profit después de Mercado Libre.
    return { cot, ars, estimado: r.canalEstimado, profitDespues: r.canalEstimado === null ? null : r.margenReal, orden: o && o.orderId ? String(o.orderId) : '' };
  },
  // Resumen claro de una venta de Mercado Libre (reemplaza a varias líneas sueltas): lo que se vendió, lo que se queda
  // Mercado Libre y el profit, en una tablita.
  _resumenMeliHtml(v, r, m) {
    const fila = (t, val, estilo = '') => `<tr><td style="padding:2px 16px 2px 0;color:var(--text-secondary)">${t}</td><td style="padding:2px 0;text-align:right;${estilo}">${val}</td></tr>`;
    const conocida = r.costoCanalReal > 0 || r.canalEstimado !== null;
    const etiqueta = r.costoCanalReal > 0 ? '' : (r.canalEstimado !== null ? ' <span style="font-size:10.5px;color:var(--amber)">estimada</span>' : '');
    const ganancia = r.margenReal;
    return `<table style="font-size:12.5px;border-collapse:collapse;margin-left:auto">
      ${m.ars !== null ? fila('Precio en Mercado Libre', State.fmtARS(m.ars)) : ''}
      ${fila('Cotización', '$' + m.cot.toLocaleString('es-AR'))}
      ${fila('Total en dólares', State.fmtUSD(r.total), 'font-weight:600')}
      ${fila('Costo', State.fmtUSD(r.costo))}
      ${fila('Comisión Mercado Libre' + etiqueta, conocida ? State.fmtUSD(r.costoCanal) : '—')}
      ${fila('Profit' + (r.canalEstimado !== null ? ' <span style="font-size:10.5px;color:var(--amber)">provisorio</span>' : ''), `${ganancia >= 0 ? '+' : ''}${State.fmtUSD(ganancia)}`, `font-weight:700;font-size:14px;color:${ganancia >= 0 ? 'var(--green)' : 'var(--red)'}`)}
    </table>`;
  },
  // Para MOSTRAR el saldo de una venta: { dif: pagado − total (≥ 0 = pagada), aLiberar }.
  // En una venta de Mercado Libre, lo que se quedó el canal (comisión + envío) cuenta
  // como cubierto, y mientras no se acreditó no hay saldo de ningún cliente: está "a liberar".
  _cobroVisible(v, total, pagado) {
    if (!this._esMeli(v)) return { dif: pagado - total, aLiberar: false };
    if (v.estado !== 'cerrada' && !(v.pagos || []).length) return { dif: 0, aLiberar: true };
    return { dif: pagado + (Number(v.costoCanal) || 0) - total, aLiberar: false };
  },
  _bloquearMeli(v) {
    if (!this._esMeli(v)) return false;
    toast('Esta venta viene de Mercado Libre: su cobro, su cierre y su reverso se manejan desde la pantalla de Mercado Libre, no desde acá.');
    return true;
  },

  abrirCobro(id) {
    const v = State.ventas.find(x => x.id === id);
    if (!v) return;
    if (this._bloquearMeli(v)) return;
    const total = v.items.reduce((s, i) => s + i.precio, 0);
    // El trade-in cuenta como parte de pago: sin sumarlo, el saldo pendiente
    // salía inflado y se cobraba de más.
    const pagado = v.pagos.reduce((s, p) => s + p.monto, 0) + (v.tradeIn?.valor || 0);
    const saldo = Math.max(0, total - pagado);
    const personaOpts = State.personas.map(p => `<option>${p}</option>`).join('');
    const overlay = document.createElement('div');
    overlay.id = 'cobro-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);backdrop-filter:blur(6px);z-index:900;display:flex;align-items:center;justify-content:center;padding:20px';
    overlay.innerHTML = `
      <div style="background:var(--bg-elevated);border:1px solid var(--border-strong);border-radius:var(--radius-xl);width:min(400px,96vw);overflow:hidden">
        <div style="padding:14px 18px;border-bottom:1px solid var(--border)">
          <div style="font-size:14px;font-weight:700">Registrar cobro — Venta #${v.id}</div>
          <div style="font-size:11px;color:var(--text-secondary)">${State.esc(v.cliente)} · Saldo pendiente: <b style="color:var(--amber)">USD ${saldo.toFixed(2)}</b></div>
        </div>
        <div style="padding:18px;display:flex;flex-direction:column;gap:12px">
          <!-- 1) Dónde entra la plata: define la moneda del monto -->
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <div>
              <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px">Caja</label>
              <select id="cobro-persona" style="width:100%;font-size:13px;padding:8px 10px;background:var(--bg-secondary);border:1px solid var(--border-strong);border-radius:8px;color:var(--text)">${personaOpts}</select>
            </div>
            <div>
              <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px">Forma de pago</label>
              <select id="cobro-bolsillo" onchange="Ventas._cobroRefrescar()" style="width:100%;font-size:13px;padding:8px 10px;background:var(--bg-secondary);border:1px solid var(--border-strong);border-radius:8px;color:var(--text)">
                <option>ARS cash</option><option>ARS transferencia</option><option>USD cash</option><option>USD transferencia</option><option>USDT</option>
                <option value="__colegio_ars">Colegio de Ingenieros · pesos</option><option value="__colegio_usd">Colegio de Ingenieros · dólares</option>
              </select>
            </div>
          </div>

          <!-- 2) Cotización, solo si la caja es en pesos -->
          <div id="cobro-cotiz-wrap">
            <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px">
              Cotización usada <span style="font-weight:400">(blue de hoy: $${State.refBlue.toLocaleString('es-AR')})</span>
            </label>
            <div style="display:flex;gap:6px;margin-bottom:5px;flex-wrap:wrap">
              <button class="btn btn-sm" onclick="Ventas._cobroSetCotiz(${State.refBlue})">Blue $${State.refBlue.toLocaleString('es-AR')}</button>
              ${State.refOficial ? `<button class="btn btn-sm" onclick="Ventas._cobroSetCotiz(${State.refOficial})">Oficial $${State.refOficial.toLocaleString('es-AR')}</button>` : ''}
            </div>
            <input type="number" id="cobro-cotiz" value="${State.refBlue}" min="1" step="1" oninput="Ventas._cobroRefrescar()"
              style="width:100%;font-size:13px;font-weight:600;padding:8px 10px;background:var(--bg-secondary);border:1px solid var(--border-strong);border-radius:8px;color:var(--text)">
          </div>

          <!-- 3) El monto, en la moneda de la caja elegida -->
          <div>
            <label id="cobro-monto-label" style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px">Monto</label>
            <input type="number" id="cobro-monto" value="" min="0" step="0.01" placeholder="0" oninput="Ventas._cobroRefrescar()"
              style="width:100%;font-size:17px;font-weight:700;padding:10px 12px;background:var(--bg-secondary);border:1px solid var(--border-strong);border-radius:8px;color:var(--text)">
            <button class="btn btn-sm" id="cobro-btn-saldo" onclick="Ventas._cobroCompletarSaldo()" style="margin-top:6px">Completar el saldo</button>
          </div>

          <div id="cobro-equiv" style="font-size:12px;color:var(--text-secondary);background:var(--bg-secondary);border-radius:8px;padding:9px 11px;min-height:38px"></div>
        </div>
        <div style="padding:12px 18px;border-top:1px solid var(--border);display:flex;justify-content:flex-end;gap:8px">
          <button class="btn" onclick="document.getElementById('cobro-overlay').remove()">Cancelar</button>
          <button class="btn btn-primary" onclick="Ventas.submitCobro(${id})"><i class="ti ti-cash"></i> Registrar cobro</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    this._cobroSaldoUSD = saldo;
    this._cobroRefrescar();
    setTimeout(() => document.getElementById('cobro-monto')?.focus(), 60);
  },

  // El monto se carga en la moneda de la caja elegida: pesos si es una caja en
  // ARS, dólares si no. Antes solo aceptaba dólares y no se podía registrar una
  // transferencia en pesos sin hacer la cuenta a mano.
  _cobroDatos() {
    const crudo = document.getElementById('cobro-bolsillo')?.value || '';
    const colegio = this._colegioSel(crudo);          // «Colegio de Ingenieros»: la caja la define State.COLEGIO_CAJAS
    const bolsillo = colegio ? colegio.bolsillo : crudo;
    const esARS = bolsillo.startsWith('ARS');
    const cotiz = parseFloat(document.getElementById('cobro-cotiz')?.value) || State.refBlue;
    const ingresado = parseFloat(document.getElementById('cobro-monto')?.value) || 0;
    const montoUSD = esARS ? (cotiz > 0 ? ingresado / cotiz : 0) : ingresado;
    return { bolsillo, esARS, cotiz, ingresado, montoUSD, colegio };
  },

  _cobroSetCotiz(v) {
    const el = document.getElementById('cobro-cotiz');
    if (el) { el.value = v; this._cobroRefrescar(); }
  },

  _cobroCompletarSaldo() {
    const { esARS, cotiz } = this._cobroDatos();
    const el = document.getElementById('cobro-monto');
    if (!el) return;
    const saldo = this._cobroSaldoUSD || 0;
    el.value = esARS ? Math.round(saldo * cotiz) : +saldo.toFixed(2);
    this._cobroRefrescar();
  },

  _cobroRefrescar() {
    const { esARS, cotiz, ingresado, montoUSD, colegio } = this._cobroDatos();
    const wrap = document.getElementById('cobro-cotiz-wrap');
    if (wrap) wrap.style.display = esARS ? 'block' : 'none';
    const perSel = document.getElementById('cobro-persona');
    if (perSel) perSel.disabled = !!colegio;     // la caja la define el Colegio
    const lbl = document.getElementById('cobro-monto-label');
    if (lbl) lbl.textContent = colegio ? `Lo que transfirió el cliente (${esARS ? 'ARS' : 'USD'})` : (esARS ? 'Monto en PESOS que entra a la caja' : 'Monto en USD');
    const btn = document.getElementById('cobro-btn-saldo');
    const saldo = this._cobroSaldoUSD || 0;
    if (btn) btn.textContent = esARS
      ? `Completar el saldo ($${Math.round(saldo * cotiz).toLocaleString('es-AR')})`
      : `Completar el saldo (${State.fmtUSD(saldo)})`;

    const eq = document.getElementById('cobro-equiv');
    if (!eq) return;
    if (!ingresado) { eq.textContent = esARS
      ? 'Ingresá los pesos que recibís. Se convierten a dólares con la cotización de arriba.'
      : 'Ingresá el monto en dólares.'; return; }
    const restante = saldo - montoUSD;
    const detalle = colegio
      ? this._colegioPreviewHTML(ingresado, esARS, cotiz)
      : esARS
      ? `Entran <b>${State.fmtARS(ingresado)}</b> = <b>${State.fmtUSD(montoUSD)}</b> a cuenta de la venta.`
      : `Entran <b>${State.fmtUSD(montoUSD)}</b> a la caja.`;
    const cierre = restante <= 0.005
      ? `<span style="color:var(--green)">Cubre el saldo — la venta queda cerrada.</span>`
      : `<span style="color:var(--amber)">Quedan ${State.fmtUSD(restante)} pendientes.</span>`;
    eq.innerHTML = `${detalle}<br>${cierre}`;
  },

  async submitCobro(id) {
    if (this._bloquearMeli(State.ventas.find(x => x.id === id))) return;
    const { esARS, cotiz, ingresado, montoUSD, colegio } = this._cobroDatos();
    if (!ingresado) { toast('Ingresá un monto.'); return; }
    if (esARS && cotiz <= 0) { toast('Ingresá una cotización válida.'); return; }
    const monto = +montoUSD.toFixed(2);   // en la venta los pagos van en USD
    if (!monto) { toast('El monto convertido da cero. Revisá la cotización.'); return; }
    const v = State.ventas.find(x => x.id === id);
    if (!v) { toast('Error: venta no encontrada.'); return; }
    let persona  = document.getElementById('cobro-persona')?.value;
    let bolsillo = document.getElementById('cobro-bolsillo')?.value;
    let pago;
    if (colegio) {
      // Cobro vía Colegio de Ingenieros: el bruto baja la deuda, a la caja entra el neto.
      pago = State.pagoColegio({ ingresado, esARS, cotiz, pct: State.colegioPct(esARS) });
      persona = pago.persona; bolsillo = pago.bolsillo;
      pago.monto = monto;                          // en USD, a centavos, igual que el resto de los cobros
      pago.caja = `${persona}-${bolsillo}`;
    } else {
      // Guardar la cotización usada: es lo que permite revertir el cobro por el
      // mismo importe aunque el blue haya cambiado.
      pago = {
        persona, bolsillo, monto, caja: `${persona}-${bolsillo}`,
        esTarjeta: false, diferencialArs: 0,
        cotizacionDiferencial: esARS ? cotiz : null,
      };
    }
    document.getElementById('cobro-overlay')?.remove();
    // A la caja en pesos entra exactamente lo que se tipeó, sin re-redondeos.
    // Primero la plata y SOLO si entró se registra el pago: antes el pago se
    // anotaba (y la venta podía cerrarse) sin esperar a que la caja lo aceptara.
    const montoEnBolsillo = colegio ? State.cent(pago.netoCaja) : State.cent(esARS ? ingresado : monto);
    const entro = await State.acreditarCaja(persona, bolsillo, montoEnBolsillo,
      { tipo: 'venta', referencia: id, descripcion: `Cobro adicional de la venta #${id}` });
    if (!entro) return;   // State ya avisó; el cobro NO se registró
    // Guardar el id que devuelve la base para poder eliminar este pago sin recargar.
    pago.id = await DB.agregarPagoVenta(id, pago);
    if (!pago.id) {
      // La plata entró pero el pago no quedó anotado: se saca de la caja para no
      // dejar plata sin venta que la respalde.
      const deshecho = await State.debitarCaja(persona, bolsillo, montoEnBolsillo,
        { tipo: 'pago_eliminado', referencia: id, descripcion: `Se deshizo un cobro de la venta #${id} que no se pudo guardar` });
      toast(deshecho
        ? 'No se pudo guardar el cobro en la venta; se deshizo el movimiento de caja. Probá de nuevo.'
        : `⚠️ ATENCIÓN: el cobro NO se guardó en la venta pero la plata TODAVÍA está en la caja de ${persona} (no se pudo sacar). Sacala a mano desde Cajas.`);
      return;
    }
    v.pagos.push(pago);
    const total = v.items.reduce((s, i) => s + i.precio, 0);
    const pagado = v.pagos.reduce((s, p) => s + p.monto, 0) + (v.tradeIn?.valor || 0);
    if (pagado >= total) {
      v.estado = 'cerrada';
      await DB.actualizarEstadoVenta(id, 'cerrada');
      toast(`Cobro registrado. Venta #${id} cerrada ✓`);
    } else {
      toast(esARS
        ? `Cobro de ${State.fmtARS(ingresado)} (${State.fmtUSD(monto)}) registrado en caja de ${persona}.`
        : `Cobro de ${State.fmtUSD(monto)} registrado en caja de ${persona}.`);
    }
    this.renderList();
    this.viewSale(id);
  },

  async cerrarVentaManual(id) {
    const v = State.ventas.find(x => x.id === id);
    if (!v) return;
    if (this._bloquearMeli(v)) return;
    if (!confirm(`¿Marcar la venta #${id} como cerrada/pagada?`)) return;
    v.estado = 'cerrada';
    await DB.actualizarEstadoVenta(id, 'cerrada');
    toast(`Venta #${id} marcada como cerrada ✓`);
    this.renderList();
    this.viewSale(id);
  },

  // Ajuste de stock POR DELTA en la base (stock_ajustar) + refresco de la copia en
  // pantalla con lo que respondió la base. Nunca reintenta. Ver DB.ajustarStock.
  async _ajustarStock(stockId, delta, imei, tipo, detalle, estadoDestino = null) {
    const res = await DB.ajustarStock({ stockId, delta, tipo, detalle, imei, estadoDestino });
    if (res.ok) State.aplicarRespuestaStock(stockId, res);
    return res;
  },
  _motivoStock(res) {
    const m = {
      STOCK_INSUFICIENTE: 'no alcanza el stock', IMEI_REQUERIDO: 'el producto tiene IMEIs: hay que elegir cuál se vende',
      IMEI_NO_ESTA: 'ese IMEI no está en el producto', STOCK_INEXISTENTE: 'el producto ya no existe',
      RPC_AUSENTE: 'falta correr stock_ajustar en Supabase', SIN_CONFIRMAR: 'sin confirmar',
    };
    return m[res.codigo] || res.mensaje || res.codigo || 'error';
  },

  // Importe que un pago movió (o debe devolver) en SU caja. Es la única fuente para
  // los tres caminos de reverso (eliminar pago, anular venta y Cajas): como
  // comparten la clave eliminar-pago-<id>, tienen que pedir exactamente lo mismo.
  _montoCajaDePago(p) {
    // Cobro vía Colegio de Ingenieros: a la caja entró el NETO (lo que pagó el cliente menos la comisión), que se guarda tal cual en el pago:
    // anular o eliminar devuelve exactamente eso. Un pago del Colegio sin su neto no se puede revertir a ciegas con el bruto.
    if (p.esColegio) {
      if (p.netoCaja == null || !Number.isFinite(Number(p.netoCaja))) throw new Error('Un pago del Colegio de Ingenieros no tiene guardado lo que entró a la caja (neto): no se puede devolver. Revisalo desde Cajas.');
      return State.cent(p.netoCaja);
    }
    const base = p.bolsillo?.startsWith('ARS') ? p.monto * (p.cotizacionDiferencial || State.refBlue) : p.monto;
    return State.cent(base);
  },

  async eliminarPago(ventaId, pagoId) {
    if (this._bloquearMeli(State.ventas.find(x => x.id === ventaId))) return;
    if (!confirm('¿Eliminar este pago? El saldo de la venta se actualizará y el monto se debitará de la caja.')) return;
    const v = State.ventas.find(x => x.id === ventaId);
    const pago = v?.pagos.find(p => p.id === pagoId);
    // Primero se SACA la plata de la caja y recién después se borra el registro:
    // si la caja no la devuelve, el pago se queda donde está (borrarlo antes
    // dejaba la plata en la caja sin ningún pago que la explique).
    let montoEnBolsillo = 0;
    if (pago) {
      try { montoEnBolsillo = this._montoCajaDePago(pago); } catch (e) { toast('⚠️ ' + e.message); return; }
      // Clave ESTABLE: si después falla el borrado del registro y se repite la
      // acción (incluso tras recargar), la base reconoce el débito ya hecho y no
      // saca la plata dos veces. Por eso acá NO se compensa: se reintenta.
      const sacado = await State.debitarCaja(pago.persona, pago.bolsillo, montoEnBolsillo,
        { clave: `eliminar-pago-${pagoId}`, tipo: 'pago_eliminado', referencia: ventaId, descripcion: `Se eliminó un pago de la venta #${ventaId}` });
      if (!sacado) return;   // el pago NO se elimina
    }
    const ok = await DB.eliminarPagoVenta(pagoId);
    if (!ok) {
      toast(pago
        ? '⚠️ La plata de ese pago ya salió de la caja, pero el pago no se pudo borrar de la venta. Volvé a tocar «Eliminar pago»: no se descuenta dos veces.'
        : 'Error al eliminar el pago.');
      return;
    }
    if (v) {
      v.pagos = v.pagos.filter(p => p.id !== pagoId);
      const total = v.items.reduce((s, i) => s + i.precio, 0);
      const pagado = v.pagos.reduce((s, p) => s + p.monto, 0) + (v.tradeIn?.valor || 0);
      const nuevoEstado = (total - pagado) <= 0.5 ? 'cerrada' : 'abierta';
      if (nuevoEstado !== v.estado) {
        v.estado = nuevoEstado;
        await DB.actualizarEstadoVenta(ventaId, nuevoEstado);
      }
    }
    toast('Pago eliminado ✓');
    this.renderList();
    this.viewSale(ventaId);
  },

  async anular(id) {
    const v = State.ventas.find(x => x.id === id);
    if (!v) return;
    if (this._bloquearMeli(v)) return;
    if (!confirm(`¿Anular la venta #${v.id}? Esto revertirá el stock y los pagos en las cajas correspondientes.`)) return;
    // Revertir cajas usando la cotización original del pago, no la actual.
    // Va ANTES que el stock: si una caja no devuelve la plata la venta sigue
    // viva (con su stock vendido) y se puede repetir. Se intentan todas las
    // cajas aunque una falle; lo que ya se devolvió no se repite (claves).
    // Cada reverso lleva una clave ESTABLE (venta + posición del pago): si la
    // anulación se corta a la mitad y se repite —incluso después de recargar— la
    // base reconoce los reversos ya hechos y no devuelve la plata dos veces.
    // La clave es la MISMA que usa «Eliminar pago» para ese pago (eliminar-pago-<id>):
    // si un pago ya se había sacado de la caja por ese camino, anular la venta no lo
    // saca otra vez. Todos los pagos tienen id (crearVenta y agregarPagoVenta lo asignan).
    if (v.pagos.some(p => !p.id)) {
      toast('Esta venta tiene un pago sin identificar (recién cargado): recargá la página y volvé a anularla.');
      return;
    }
    let reversos;
    try {
      reversos = v.pagos.map(p => {
        return { persona: p.persona, bolsillo: p.bolsillo, delta: -this._montoCajaDePago(p),
                 ref: { clave: `eliminar-pago-${p.id}`, tipo: 'venta_anulada', referencia: id, descripcion: `Se anuló la venta #${id}` } };
      });
    } catch (e) { toast('⚠️ ' + e.message); return; }
    const okCajas = await State.moverVarias(reversos, { atomico: false });
    if (!okCajas) { toast('La venta NO se anuló del todo: no se pudo devolver la plata de alguna caja. Volvé a tocar «Anular»: lo que ya se devolvió no se repite.'); return; }
    // PUNTO SIN RETORNO: con la plata ya devuelta se borra la venta enseguida,
    // antes de tocar el stock (que sí se repetiría si hubiera que volver a
    // anular). Así, si algo falla después, nunca queda una venta viva con la
    // plata ya devuelta.
    const borrada = await DB.anularVenta(id);
    if (!borrada) {
      toast(`⚠️ La plata de la venta #${id} ya volvió a las cajas, pero la venta no se pudo borrar de la base. Volvé a tocar «Anular»: la plata no se devuelve dos veces.`);
      return;
    }
    // 'ya_borrada': otra pestaña la anuló antes y es la que repone el stock;
    // reponerlo acá también lo sumaría dos veces.
    const yaAnulada = borrada === 'ya_borrada';
    // Revertir stock — si stockMovs no existe (ventas cargadas de DB), usar los items con stockId
    const movsARestaurar = (v.stockMovs && v.stockMovs.length)
      ? v.stockMovs
      : v.items.filter(i => i.stockId).map(i => ({ stockId: i.stockId, imei: i.imei || null }));
    const avisos = [];
    // Si la base ya no tenía la venta, NO se repone solo: cero filas borradas no
    // prueba quién repuso el stock (otra pestaña, o esta misma anulación que quedó
    // a medias con la respuesta perdida). Se avisa para conciliarlo a mano.
    if (yaAnulada && movsARestaurar.length) {
      const nombres = movsARestaurar.map(m => State.stock.find(x => x.id === m.stockId || x.id == m.stockId)?.nombre || m.stockId);
      avisos.push(`la venta ya no estaba en la base (otra pestaña u otra anulación que quedó a medias): el stock de ${nombres.join(', ')} NO se tocó, revisá que se haya repuesto una vez`);
    }
    for (const m of (yaAnulada ? [] : movsARestaurar)) {
      // Una unidad que estaba 'reservado' para esta venta se libera al reponer
      // (antes lo hacía el cambio a 'disponible'). Solo si ninguna otra venta
      // tiene ese mismo producto: la reserva no puede ser de otra.
      const fila = State.stock.find(x => x.id === m.stockId || x.id == m.stockId);
      const deOtra = (State.ventas || []).some(o => o.id !== id && (o.items || []).some(i => i.stockId === m.stockId || i.stockId == m.stockId));
      const liberar = fila?.estadoInventario === 'reservado' && !deOtra ? 'disponible' : null;
      const r = await this._ajustarStock(m.stockId, +1, m.imei, 'venta_anulada',
        `Se anuló la venta #${id}`, liberar);
      if (!r.ok) {
        const it0 = State.stock.find(x => x.id === m.stockId || x.id == m.stockId);
        avisos.push(`no se pudo devolver al stock "${it0?.nombre || m.stockId}" (${this._motivoStock(r)}), revisalo a mano`);
      }
    }
    // Dar de baja el equipo que había entrado como trade-in: la venta deja de
    // existir, así que ese teléfono ya no es tuyo. Antes quedaba en el stock.
    let idsTradeIn = v.tradeInStockId ? [v.tradeInStockId] : [];
    if (!idsTradeIn.length && v.tradeIn?.valor > 0) {
      // Venta cargada de la base (o tras recargar): buscarlo por la nota.
      try { idsTradeIn = await DB.buscarStockTradeInDeVenta(id); } catch (e) { console.error(e); }
    }
    for (const tiId of idsTradeIn) {
      const item = State.stock.find(s => s.id === tiId || s.id == tiId);
      // Si ya se vendió o se movió, no lo tocamos: avisamos para revisarlo.
      if (item && item.estadoInventario && item.estadoInventario !== 'disponible') {
        avisos.push(`el equipo del trade-in ya no estaba disponible (${item.nombre})`);
        continue;
      }
      let baja = false;
      try { baja = (await DB.darDeBajaProductoStock(tiId, `Baja: se anuló la venta #${id}`)) !== false; } catch (e) { console.error(e); }
      if (!baja) { avisos.push(`no se pudo dar de baja el equipo del trade-in (${item?.nombre || tiId}), revisalo a mano`); continue; }
      if (item) {
        item.estadoInventario = 'eliminado';
        item.cantidad = 0;
        // getStock() lee cantidadDeclarada, no cantidad: si no se pone en 0
        // el equipo sigue contando como una unidad en pantalla.
        item.cantidadDeclarada = 0;
        if (item.imeis) item.imeis = [];
      }
    }
    if (!idsTradeIn.length && v.tradeIn?.valor > 0) {
      avisos.push('no se encontró el equipo del trade-in en el stock, revisalo a mano');
    }

    // Cancelar la deuda a plazos que la venta hubiera generado.
    let deudasBorradas = [];
    let deudasRes = null;
    try { deudasRes = await DB.cancelarDeudaDeVenta(id); } catch (e) { console.error(e); }
    if (deudasRes === null) avisos.push('no se pudo cancelar la deuda a plazos de esta venta: sigue cobrable, cancelala a mano desde Cuenta Corriente');
    else deudasBorradas = deudasRes;
    if (deudasBorradas.length) {
      State.deudas = (State.deudas || []).filter(x => !deudasBorradas.includes(x.id));
    }

    State.ventas = State.ventas.filter(x => x.id !== id);
    this.closeModal();
    this.renderList();

    const extra = [
      idsTradeIn.length ? 'equipo del trade-in dado de baja' : '',
      deudasBorradas.length ? 'deuda cancelada' : '',
    ].filter(Boolean).join(', ');
    toast(`Venta #${id} anulada. Pagos revertidos${avisos.length ? '' : ' y stock restaurado'}${extra ? ', ' + extra : ''}.`);
    if (avisos.length) toast('⚠️ ' + avisos.join(' · '));
  }
};

window.Ventas = Ventas;

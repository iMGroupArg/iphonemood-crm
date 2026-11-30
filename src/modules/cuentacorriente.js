// ============================================================
// CUENTA CORRIENTE — deudas y cobros
// ============================================================

const CuentaCorriente = {
  _vista: 'lista',      // 'lista' | 'detalle'
  _clienteActual: null, // { key, nombre, tel, ventasAbiertas, deudasManuales }

  isMobile() { return window.innerWidth <= 768; },

  // ── Helpers de cálculo ───────────────────────────────────────────────────────

  // Lo que cubre un pago: su monto, igual que en las pantallas de Ventas para una venta ya guardada (lista, ficha y cobro). El diferencial de tarjeta no se descuenta acá
  // porque Ventas tampoco lo descuenta en lo guardado: así las dos pantallas muestran el MISMO saldo.
  pagoCubre(p) { return Number(p.monto) || 0; },
  // El equipo que el cliente entregó como parte de pago (canje / trade-in) cuenta como pagado, igual que en Ventas.
  canjeVenta(v) { return Number(v.tradeIn?.valor) || 0; },
  pagadoVenta(v) { return (v.pagos || []).reduce((s, p) => s + this.pagoCubre(p), 0) + this.canjeVenta(v); },

  // Fila del historial con el equipo entregado. El modelo es un texto libre cargado a mano: se escapa.
  _filaCanje(v) {
    return `<div style="display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--border);font-size:13px">
          <div><span style="color:var(--text-secondary)">Venta #${State.esc(v.id)}</span> · Canje: ${State.esc(v.tradeIn?.modelo || 'equipo entregado')}</div>
          <div style="font-weight:600;color:var(--green)">+USD ${this.canjeVenta(v).toFixed(2)}</div>
        </div>`;
  },

  saldoVenta(v) {
    const total  = v.items.reduce((s, i) => s + i.precio, 0);
    return Math.max(0, total - this.pagadoVenta(v));
  },

  saldoDeuda(d) { return Math.max(0, d.monto - d.montoPagado); },

  toUSD(monto, moneda) {
    if (moneda === 'ARS') return monto / (State.refBlue || 1);
    return monto; // USD o USDT ya están en USD
  },

  totalSaldoCliente(c) {
    return c.ventasAbiertas.reduce((s, v) => s + this.saldoVenta(v), 0)
         + c.deudasManuales.filter(d => d.estado === 'activa')
             .reduce((s, d) => s + this.toUSD(this.saldoDeuda(d), d.moneda), 0);
  },

  antiguedadDias(v) {
    const d = State.parseFecha(v.fechaISO || v.fecha) || new Date();
    return Math.floor((Date.now() - d) / 86400000);
  },

  // Agrupa ventas abiertas + deudas manuales por cliente (key = tel || nombre)
  getClientesConDeuda() {
    const map = {};

    const key = (nombre, tel) => tel ? `tel:${tel}` : `nom:${nombre}`;

    // Ventas con saldo pendiente
    (State.ventas || []).forEach(v => {
      if (v.estado === 'cerrada') return;
      // Una venta de Mercado Libre abierta NO es deuda de un cliente: ya cobró en
      // Mercado Libre y la plata viene en camino ("pendiente de liberar", se ve aparte).
      if (v.tipoVenta === 'mercadolibre') return;
      const saldo = this.saldoVenta(v);
      if (saldo <= 0) return;
      const k = key(v.cliente, v.clienteTel);
      if (!map[k]) map[k] = { key: k, nombre: v.cliente, tel: v.clienteTel, ventasAbiertas: [], deudasManuales: [] };
      map[k].ventasAbiertas.push(v);
    });

    // Deudas manuales activas
    (State.deudas || []).forEach(d => {
      if (d.estado !== 'activa') return;
      if (this.saldoDeuda(d) <= 0) return;
      const k = key(d.cliente, d.clienteTel);
      if (!map[k]) map[k] = { key: k, nombre: d.cliente, tel: d.clienteTel, ventasAbiertas: [], deudasManuales: [] };
      map[k].deudasManuales.push(d);
    });

    return Object.values(map).sort((a, b) => this.totalSaldoCliente(b) - this.totalSaldoCliente(a));
  },

  totalCuentasPorCobrar() {
    return this.getClientesConDeuda().reduce((s, c) => s + this.totalSaldoCliente(c), 0);
  },

  // ── Render principal ─────────────────────────────────────────────────────────

  render() {
    const host = document.createElement('div');
    host.id = 'cc-view-host';
    host.style.cssText = 'display:flex;flex-direction:column;flex:1;overflow:hidden;min-height:0';
    host.appendChild(this._vista === 'detalle' && this._clienteActual
      ? this._renderDetalle()
      : this._renderLista());
    return host;
  },

  // ── Vista lista ───────────────────────────────────────────────────────────────

  _renderLista() {
    const clientes = this.getClientesConDeuda();
    const totalCC  = clientes.reduce((s, c) => s + this.totalSaldoCliente(c), 0);
    const mob      = this.isMobile();

    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;flex:1;overflow:hidden;min-height:0';

    // Header
    const header = document.createElement('div');
    header.style.cssText = 'padding:16px 16px 0;display:flex;align-items:center;gap:10px;flex-shrink:0';
    const headerTxt = document.createElement('div');
    headerTxt.style.cssText = 'flex:1';
    headerTxt.innerHTML = `
      <h2 style="font-size:${mob?'18px':'20px'};font-weight:700;margin:0">Cuenta Corriente</h2>
      <div style="font-size:13px;color:var(--text-secondary);margin-top:2px">${clientes.length} cliente${clientes.length !== 1 ? 's' : ''} con saldo pendiente</div>`;
    const btnNuevaDeuda = document.createElement('button');
    btnNuevaDeuda.style.cssText = `display:flex;align-items:center;gap:6px;background:var(--blue);color:#fff;border:none;border-radius:var(--radius);padding:${mob?'8px 12px':'9px 16px'};font-size:14px;font-weight:600;cursor:pointer`;
    btnNuevaDeuda.innerHTML = `<i class="ti ti-plus"></i>${mob ? '' : ' Deuda manual'}`;
    btnNuevaDeuda.addEventListener('click', () => this.openNuevaDeuda());
    header.appendChild(headerTxt);
    header.appendChild(btnNuevaDeuda);
    wrap.appendChild(header);

    // KPIs
    const kpis = document.createElement('div');
    kpis.style.cssText = `display:flex;gap:${mob?'8px':'12px'};padding:12px 16px;flex-shrink:0`;
    kpis.innerHTML = `
      <div style="flex:1;background:var(--bg-elevated);border-radius:var(--radius);padding:${mob?'10px':'14px'};border:1px solid var(--border)">
        <div style="font-size:11px;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px">Total a cobrar</div>
        <div style="font-size:${mob?'18px':'22px'};font-weight:700;color:var(--amber)">USD ${totalCC.toFixed(2)}</div>
      </div>
      <div style="flex:1;background:var(--bg-elevated);border-radius:var(--radius);padding:${mob?'10px':'14px'};border:1px solid var(--border)">
        <div style="font-size:11px;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px">Clientes</div>
        <div style="font-size:${mob?'18px':'22px'};font-weight:700">${clientes.length}</div>
      </div>
      <div style="flex:1;background:var(--bg-elevated);border-radius:var(--radius);padding:${mob?'10px':'14px'};border:1px solid var(--border)">
        <div style="font-size:11px;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px">Ventas abiertas</div>
        <div style="font-size:${mob?'18px':'22px'};font-weight:700">${clientes.reduce((s,c)=>s+c.ventasAbiertas.length,0)}</div>
      </div>`;
    wrap.appendChild(kpis);

    // Contenido
    const body = document.createElement('div');
    body.style.cssText = 'flex:1;overflow-y:auto;min-height:0;padding:0 16px 24px';

    if (!clientes.length) {
      body.innerHTML = `<div style="text-align:center;padding:60px 20px;color:var(--text-secondary)">✅No hay deudas pendientes</div>`;
    } else if (mob) {
      clientes.forEach(c => body.appendChild(this._cardCliente(c)));
    } else {
      body.appendChild(this._tablaClientes(clientes));
    }
    wrap.appendChild(body);
    return wrap;
  },

  _cardCliente(c) {
    const saldo = this.totalSaldoCliente(c);
    const dias  = c.ventasAbiertas.length ? Math.max(...c.ventasAbiertas.map(v => this.antiguedadDias(v))) : 0;
    const color = dias > 30 ? 'var(--red)' : dias > 15 ? 'var(--amber)' : 'var(--text-secondary)';

    const el = document.createElement('div');
    el.style.cssText = 'background:var(--bg-elevated);border-radius:var(--radius);padding:14px;border:1px solid var(--border);margin-bottom:8px';
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start">
        <div style="min-width:0;flex:1">
          <div style="font-weight:600;font-size:15px;display:flex;align-items:center;gap:6px">
            <span>${c.nombre}</span>
            <button class="cc-card-edit" style="background:none;border:none;cursor:pointer;color:var(--text-secondary);font-size:14px;padding:2px;display:flex;align-items:center;flex-shrink:0">✏️</button>
          </div>
          ${c.tel ? `<div style="font-size:12px;color:var(--text-secondary)">${c.tel}</div>` : ''}
        </div>
        <div style="text-align:right;flex-shrink:0;margin-left:8px">
          <div style="font-weight:700;font-size:16px;color:var(--amber)">USD ${saldo.toFixed(2)}</div>
          ${dias > 0 ? `<div style="font-size:11px;color:${color}">${dias}d atraso</div>` : ''}
        </div>
      </div>
      <div style="margin-top:10px;display:flex;gap:6px;font-size:12px;align-items:center">
        ${c.ventasAbiertas.length ? `<span style="background:var(--bg);border:1px solid var(--border);border-radius:20px;padding:2px 8px">${c.ventasAbiertas.length} venta${c.ventasAbiertas.length>1?'s':''}</span>` : ''}
        ${c.deudasManuales.length ? `<span style="background:var(--bg);border:1px solid var(--border);border-radius:20px;padding:2px 8px">${c.deudasManuales.length} deuda${c.deudasManuales.length>1?'s':''}</span>` : ''}
        <button class="cc-card-ver" style="margin-left:auto;background:var(--blue);color:#fff;border:none;border-radius:var(--radius-sm);padding:5px 14px;font-size:12px;font-weight:600;cursor:pointer">Ver detalle</button>
      </div>`;

    el.querySelector('.cc-card-edit').addEventListener('click', e => { e.stopPropagation(); this.openEditarCliente(c); });
    el.querySelector('.cc-card-ver').addEventListener('click', e => { e.stopPropagation(); this.verDetalle(c); });
    el.addEventListener('click', () => this.verDetalle(c));
    return el;
  },

  _tablaClientes(clientes) {
    const table = document.createElement('table');
    table.style.cssText = 'width:100%;border-collapse:collapse;font-size:14px';
    table.innerHTML = `<thead>
      <tr style="border-bottom:1px solid var(--border)">
        <th style="padding:10px 8px;text-align:left;font-size:12px;color:var(--text-secondary);font-weight:600">CLIENTE</th>
        <th style="padding:10px 8px;text-align:left;font-size:12px;color:var(--text-secondary);font-weight:600">CONTACTO</th>
        <th style="padding:10px 8px;text-align:center;font-size:12px;color:var(--text-secondary);font-weight:600">VENTAS</th>
        <th style="padding:10px 8px;text-align:right;font-size:12px;color:var(--text-secondary);font-weight:600">SALDO USD</th>
        <th style="padding:10px 8px;text-align:center;font-size:12px;color:var(--text-secondary);font-weight:600">ANTIGÜEDAD</th>
        <th style="padding:10px 8px;text-align:right;font-size:12px;color:var(--text-secondary);font-weight:600"></th>
      </tr>
    </thead><tbody id="cc-tbody"></tbody>`;

    const tbody = table.querySelector('#cc-tbody');
    clientes.forEach((c, i) => {
      const saldo = this.totalSaldoCliente(c);
      const dias  = c.ventasAbiertas.length ? Math.max(...c.ventasAbiertas.map(v => this.antiguedadDias(v))) : 0;
      const dcolor = dias > 30 ? 'var(--red)' : dias > 15 ? 'var(--amber)' : 'var(--text-secondary)';
      const tr = document.createElement('tr');
      tr.style.cssText = 'border-bottom:1px solid var(--border);cursor:pointer;transition:background .1s';
      tr.onmouseover = () => tr.style.background = 'var(--bg-elevated)';
      tr.onmouseout  = () => tr.style.background = '';
      tr.innerHTML = `
        <td style="padding:12px 8px;font-weight:600">
          ${c.nombre}
          <button data-edit="${i}" title="Editar" style="background:var(--bg-elevated);border:1px solid var(--border);border-radius:4px;cursor:pointer;color:var(--text);font-size:11px;padding:2px 6px;margin-left:8px;vertical-align:middle;line-height:1">✏️</button>
        </td>
        <td style="padding:12px 8px;color:var(--text-secondary)">${c.tel || '—'}</td>
        <td style="padding:12px 8px;text-align:center">${c.ventasAbiertas.length + c.deudasManuales.length}</td>
        <td style="padding:12px 8px;text-align:right;font-weight:700;color:var(--amber)">USD ${saldo.toFixed(2)}</td>
        <td style="padding:12px 8px;text-align:center;color:${dcolor}">${dias > 0 ? `${dias}d` : '—'}</td>
        <td style="padding:12px 8px;text-align:right">
          <button data-ver="${i}" style="background:var(--blue);color:#fff;border:none;border-radius:var(--radius-sm);padding:5px 14px;font-size:12px;font-weight:600;cursor:pointer">Ver</button>
        </td>`;
      tr.querySelector(`[data-edit="${i}"]`).addEventListener('click', e => { e.stopPropagation(); this.openEditarCliente(c); });
      tr.querySelector(`[data-ver="${i}"]`).addEventListener('click',  e => { e.stopPropagation(); this.verDetalle(c); });
      tr.addEventListener('click', () => this.verDetalle(c));
      tbody.appendChild(tr);
    });

    return table;
  },

  // ── Vista detalle ────────────────────────────────────────────────────────────

  verDetalle(c) {
    this._clienteActual = c;
    this._vista = 'detalle';
    this._rerender();
  },

  _renderDetalle() {
    const c   = this._clienteActual;
    const mob = this.isMobile();
    const saldoTotal = this.totalSaldoCliente(c);

    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;flex:1;overflow:hidden;min-height:0';

    // Header
    const header = document.createElement('div');
    header.style.cssText = 'padding:16px;display:flex;align-items:center;gap:12px;flex-shrink:0;border-bottom:1px solid var(--border)';

    const btnBack = document.createElement('button');
    btnBack.style.cssText = 'background:var(--bg-elevated);border:1px solid var(--border);border-radius:var(--radius);cursor:pointer;color:var(--text);font-size:14px;padding:6px 12px;display:flex;align-items:center;gap:6px;font-family:var(--font);flex-shrink:0';
    btnBack.innerHTML = '<i class="ti ti-arrow-left"></i> Volver';
    btnBack.addEventListener('click', () => {
      this._vista = 'lista';
      this._clienteActual = null;
      this._rerender();
    });
    header.appendChild(btnBack);

    const headerInfo = document.createElement('div');
    headerInfo.style.cssText = 'flex:1;min-width:0;display:flex;align-items:center;gap:8px';
    const headerTexts = document.createElement('div');
    headerTexts.style.cssText = 'min-width:0';
    headerTexts.innerHTML = `
      <div style="font-weight:700;font-size:${mob?'16px':'18px'};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${c.nombre}</div>
      ${c.tel ? `<div style="font-size:12px;color:var(--text-secondary)">${c.tel}</div>` : ''}`;
    const btnEditar = document.createElement('button');
    btnEditar.title = 'Editar nombre';
    btnEditar.style.cssText = 'background:none;border:none;cursor:pointer;color:var(--text-secondary);font-size:16px;padding:4px;display:flex;align-items:center;flex-shrink:0';
    btnEditar.innerHTML = '✏️';
    btnEditar.addEventListener('click', () => this.openEditarCliente(c));
    headerInfo.appendChild(headerTexts);
    headerInfo.appendChild(btnEditar);
    header.appendChild(headerInfo);

    const headerSaldo = document.createElement('div');
    headerSaldo.style.cssText = 'text-align:right;flex-shrink:0';
    headerSaldo.innerHTML = `
      <div style="font-size:${mob?'18px':'20px'};font-weight:700;color:var(--amber)">USD ${saldoTotal.toFixed(2)}</div>
      <div style="font-size:11px;color:var(--text-secondary)">saldo total</div>`;
    header.appendChild(headerSaldo);
    wrap.appendChild(header);

    // Acciones
    const acciones = document.createElement('div');
    acciones.style.cssText = 'padding:12px 16px;display:flex;gap:8px;flex-shrink:0;flex-wrap:wrap;border-bottom:1px solid var(--border)';

    const btnPago = document.createElement('button');
    btnPago.style.cssText = 'display:flex;align-items:center;gap:6px;background:var(--green);color:#000;border:none;border-radius:var(--radius);padding:8px 14px;font-size:13px;font-weight:600;cursor:pointer';
    btnPago.innerHTML = '<i class="ti ti-cash"></i> Registrar pago';
    btnPago.addEventListener('click', () => this.openRegistrarPago(c));
    acciones.appendChild(btnPago);

    const btnDeuda = document.createElement('button');
    btnDeuda.style.cssText = 'display:flex;align-items:center;gap:6px;background:var(--bg-elevated);border:1px solid var(--border);border-radius:var(--radius);padding:8px 14px;font-size:13px;font-weight:600;cursor:pointer';
    btnDeuda.innerHTML = '<i class="ti ti-plus"></i> Deuda manual';
    btnDeuda.addEventListener('click', () => this.openNuevaDeuda(c));
    acciones.appendChild(btnDeuda);

    if (c.tel) {
      const btnWapp = document.createElement('button');
      btnWapp.style.cssText = 'display:flex;align-items:center;gap:6px;background:#25d366;color:#fff;border:none;border-radius:var(--radius);padding:8px 14px;font-size:13px;font-weight:600;cursor:pointer';
      btnWapp.innerHTML = `<i class="ti ti-brand-whatsapp"></i>${mob ? '' : ' WhatsApp'}`;
      btnWapp.addEventListener('click', () => this._enviarWhatsapp(c, saldoTotal));
      acciones.appendChild(btnWapp);
    }
    wrap.appendChild(acciones);

    // Cuerpo scrolleable
    const body = document.createElement('div');
    body.style.cssText = 'flex:1;overflow-y:auto;min-height:0;padding:0 16px 24px';

    // Ventas abiertas
    if (c.ventasAbiertas.length) {
      body.appendChild(this._seccion('Ventas abiertas', c.ventasAbiertas.map(v => this._cardVenta(v)).join('')));
    }

    // Deudas manuales
    if (c.deudasManuales.length) {
      body.appendChild(this._seccion('Deudas manuales', c.deudasManuales.map(d => this._cardDeudaManual(d))));
    }

    // Historial de pagos en deudas manuales
    const pagosDeudas = (State.deudaPagos || []).filter(p =>
      c.deudasManuales.some(d => d.id === p.deudaId)
    );
    const pagosVentas = c.ventasAbiertas.flatMap(v => v.pagos.map(p => ({ ...p, ventaId: v.id, fecha: v.fecha })));

    if (pagosDeudas.length + pagosVentas.length + c.ventasAbiertas.filter(v => this.canjeVenta(v) > 0).length > 0) {
      const pagoDeudaHTML = p => {
        const esARS = p.bolsillo?.startsWith('ARS');
        const montoDisplay = `+USD ${p.monto.toFixed(2)}${esARS ? ` (~$${Math.round(p.monto * State.refBlue).toLocaleString('es-AR')} ARS)` : ''}`;
        return `<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);font-size:13px">
          <div>
            <span style="color:var(--text-secondary)">${p.fecha}</span> · ${p.persona || ''} · ${p.bolsillo || ''}
          </div>
          <div style="display:flex;align-items:center;gap:10px">
            <span style="font-weight:600;color:var(--green)">${montoDisplay}</span>
            ${p.id ? `<button onclick="CuentaCorriente.borrarPagoDeuda('${p.id}','${p.deudaId}',${p.monto})" style="background:none;border:none;cursor:pointer;color:var(--red);font-size:16px;padding:2px;line-height:1" title="Borrar pago">🗑️</button>` : ''}
          </div>
        </div>`;
      };
      const items = [
        ...pagosVentas.map(p => `<div style="display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--border);font-size:13px">
          <div><span style="color:var(--text-secondary)">Venta #${p.ventaId}</span> · ${p.persona} · ${p.bolsillo}</div>
          <div style="font-weight:600;color:var(--green)">+USD ${p.monto.toFixed(2)}</div>
        </div>`),
        ...c.ventasAbiertas.filter(v => this.canjeVenta(v) > 0).map(v => this._filaCanje(v)),
        ...pagosDeudas.map(p => pagoDeudaHTML(p))
      ];
      body.appendChild(this._seccion('Historial de pagos', items.join('')));
    }

    // Botones de comprobante en ventas (eventos directos sin setTimeout)
    wrap.querySelectorAll('[data-comprobante]').forEach(btn => {
      btn.addEventListener('click', () => {
        const v = c.ventasAbiertas.find(x => x.id === Number(btn.dataset.comprobante));
        if (v) this.generarComprobante(v, c);
      });
    });

    wrap.appendChild(body);
    return wrap;
  },

  _seccion(titulo, contenido) {
    const el = document.createElement('div');
    el.style.cssText = 'margin-top:16px';
    const label = document.createElement('div');
    label.style.cssText = 'font-size:12px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px';
    label.textContent = titulo;
    el.appendChild(label);
    if (typeof contenido === 'string') {
      el.insertAdjacentHTML('beforeend', contenido);
    } else if (Array.isArray(contenido)) {
      contenido.forEach(c => typeof c === 'string' ? el.insertAdjacentHTML('beforeend', c) : el.appendChild(c));
    } else {
      el.appendChild(contenido);
    }
    return el;
  },

  _cardVenta(v) {
    const total  = v.items.reduce((s, i) => s + i.precio, 0);
    const pagado = this.pagadoVenta(v);
    const saldo  = this.saldoVenta(v);
    const dias   = this.antiguedadDias(v);
    const color  = dias > 30 ? 'var(--red)' : dias > 15 ? 'var(--amber)' : 'var(--text-secondary)';
    return `
      <div style="background:var(--bg-elevated);border-radius:var(--radius);padding:12px;border:1px solid var(--border);margin-bottom:8px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start">
          <div>
            <div style="font-weight:600;font-size:14px">Venta #${v.id}</div>
            <div style="font-size:12px;color:var(--text-secondary)">${v.fecha} · ${v.items.map(i=>i.nombre).join(', ')}</div>
          </div>
          <div style="text-align:right">
            <div style="font-weight:700;color:var(--amber)">USD ${saldo.toFixed(2)}</div>
            <div style="font-size:11px;color:${color}">${dias}d</div>
          </div>
        </div>
        <div style="margin-top:8px;display:flex;gap:6px;font-size:12px;justify-content:space-between;align-items:center">
          <span style="color:var(--text-secondary)">Total: USD ${total.toFixed(2)} · Pagado: USD ${pagado.toFixed(2)}${this.canjeVenta(v) > 0 ? ` (incluye canje USD ${this.canjeVenta(v).toFixed(2)})` : ''}</span>
          <button data-comprobante="${v.id}" style="background:var(--bg);border:1px solid var(--border);border-radius:var(--radius-sm);padding:4px 10px;font-size:11px;cursor:pointer;display:flex;align-items:center;gap:4px"><i class="ti ti-file-text" style="font-size:13px"></i>Comprobante</button>
        </div>
      </div>`;
  },

  _cardDeudaManual(d) {
    const saldo    = this.saldoDeuda(d);
    const saldoUSD = this.toUSD(saldo, d.moneda);
    const esARS    = d.moneda === 'ARS';
    const el = document.createElement('div');
    el.style.cssText = 'background:var(--bg-elevated);border-radius:var(--radius);padding:12px;border:1px solid var(--border);margin-bottom:8px';
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <div style="min-width:0;flex:1">
          <div style="font-weight:600;font-size:14px;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span>${d.descripcion}</span>
            <button data-editdeuda style="background:var(--bg);border:1px solid var(--border);border-radius:4px;cursor:pointer;color:var(--text);font-size:11px;padding:2px 7px;line-height:1.4">✏️ Editar</button>
            <button data-deldeuda style="background:var(--bg);border:1px solid var(--border);border-radius:4px;cursor:pointer;color:var(--red);font-size:11px;padding:2px 7px;line-height:1.4">🗑️</button>
          </div>
          ${d.concepto ? `<div style="font-size:12px;color:var(--text-secondary);margin-top:2px">${d.concepto}</div>` : ''}
          ${d.notas ? `<div style="margin-top:4px;font-size:12px;color:var(--text-secondary)">${d.notas}</div>` : ''}
        </div>
        <div style="text-align:right;flex-shrink:0">
          <div style="font-weight:700;color:var(--amber)">${d.moneda} ${d.moneda === 'ARS' ? State.fmtPesos(saldo) : saldo.toLocaleString('es-AR', {maximumFractionDigits:2})}</div>
          ${esARS ? `<div style="font-size:11px;color:var(--text-secondary)">≈ USD ${saldoUSD.toFixed(2)}</div>` : ''}
          <div style="font-size:11px;color:var(--text-secondary)">${d.moneda} ${d.moneda === 'ARS' ? State.fmtPesos(d.monto) : d.monto.toLocaleString('es-AR', {maximumFractionDigits:2})} total</div>
        </div>
      </div>`;
    el.querySelector('[data-editdeuda]').addEventListener('click', e => { e.stopPropagation(); this.openEditarDeuda(d); });
    el.querySelector('[data-deldeuda]').addEventListener('click', e => { e.stopPropagation(); this.confirmarBorrarDeuda(d); });
    return el;
  },

  _enviarWhatsapp(c, saldoTotal) {
    const lineas = [];

    // Ventas abiertas con saldo
    c.ventasAbiertas.forEach(v => {
      const saldo = this.saldoVenta(v);
      if (saldo <= 0) return;
      const productos = v.items.map(i => i.nombre + (i.imei ? ` (IMEI: ${i.imei})` : '')).join(', ');
      lineas.push(`• Venta #${v.id} — ${productos}: USD ${saldo.toFixed(2)} pendiente`);
    });

    // Deudas manuales activas
    c.deudasManuales.forEach(d => {
      const saldo = this.saldoDeuda(d);
      if (saldo <= 0) return;
      lineas.push(`• ${d.descripcion}: ${d.moneda} ${saldo.toFixed(2)} pendiente`);
    });

    const detalle = lineas.length ? `\n\n📋 Detalle:\n${lineas.join('\n')}` : '';
    const msg = encodeURIComponent(
      `Hola ${c.nombre}! 👋 Te enviamos el estado de cuenta actualizado desde iPhoneMood.\n\n💰 Saldo total pendiente: USD ${saldoTotal.toFixed(2)}${detalle}\n\nCualquier consulta estamos a disposición. ¡Gracias! 🙏`
    );
    window.open(`https://wa.me/${(c.tel || '').replace(/\D/g, '')}?text=${msg}`, '_blank');
  },

  // ── Modal: Editar nombre/teléfono del cliente ────────────────────────────────

  openEditarCliente(c) {
    const mob = this.isMobile();
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:400;display:flex;align-items:center;justify-content:center';

    const box = document.createElement('div');
    box.style.cssText = mob
      ? 'background:var(--bg-elevated);border-radius:16px;width:calc(100% - 32px);padding:24px'
      : 'background:var(--bg-elevated);border-radius:var(--radius-lg);width:400px;padding:24px;box-shadow:0 20px 60px rgba(0,0,0,.4)';

    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px">
        <h3 style="margin:0;font-size:17px;font-weight:700">Editar cliente</h3>
        <button id="cc-edit-close" style="background:none;border:none;cursor:pointer;font-size:22px;color:var(--text-secondary);display:flex;align-items:center">✕</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:14px">
        <div>
          <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Nombre *</label>
          <input id="cc-edit-nombre" value="${c.nombre}" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:15px;box-sizing:border-box;font-family:var(--font)">
        </div>
        <div>
          <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Teléfono</label>
          <input id="cc-edit-tel" value="${c.tel || ''}" inputmode="tel" placeholder="Ej: 3413001234" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:15px;box-sizing:border-box;font-family:var(--font)">
        </div>
        <div id="cc-edit-error" style="display:none;color:var(--red);font-size:13px"></div>
        <button id="cc-edit-guardar" style="background:var(--blue);color:#fff;border:none;border-radius:var(--radius);padding:12px;font-size:15px;font-weight:700;cursor:pointer">Guardar cambios</button>
      </div>`;

    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const close = () => overlay.remove();
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    box.querySelector('#cc-edit-close').addEventListener('click', close);

    box.querySelector('#cc-edit-guardar').addEventListener('click', async () => {
      const nuevoNombre = box.querySelector('#cc-edit-nombre').value.trim();
      const nuevoTel    = box.querySelector('#cc-edit-tel').value.trim();
      const errEl       = box.querySelector('#cc-edit-error');

      if (!nuevoNombre) { errEl.textContent = 'El nombre no puede estar vacío'; errEl.style.display = 'block'; return; }
      errEl.style.display = 'none';

      const btn = box.querySelector('#cc-edit-guardar');
      btn.disabled = true;
      btn.textContent = 'Guardando...';

      try {
        await this._actualizarNombreCliente(c, nuevoNombre, nuevoTel);
        close();
        // Reconstruir la referencia del cliente con los nuevos datos
        const clientes = this.getClientesConDeuda();
        const nuevaKey = nuevoTel ? `tel:${nuevoTel}` : `nom:${nuevoNombre}`;
        this._clienteActual = clientes.find(x => x.key === nuevaKey) || null;
        if (!this._clienteActual) this._vista = 'lista';
        this._rerender();
        State.showToast?.('Cliente actualizado');
      } catch (e) {
        errEl.textContent = 'Error: ' + e.message;
        errEl.style.display = 'block';
        btn.disabled = false;
        btn.textContent = 'Guardar cambios';
      }
    });

    // Foco automático en nombre
    setTimeout(() => box.querySelector('#cc-edit-nombre').focus(), 50);
  },

  // ── Borrar deuda manual ───────────────────────────────────────────────────────

  confirmarBorrarDeuda(d) {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:400;display:flex;align-items:center;justify-content:center';

    const box = document.createElement('div');
    box.style.cssText = 'background:var(--bg-elevated);border-radius:var(--radius-lg);width:340px;padding:24px;box-shadow:0 20px 60px rgba(0,0,0,.5)';
    box.innerHTML = `
      <div style="font-size:22px;margin-bottom:8px">🗑️</div>
      <div style="font-weight:700;font-size:16px;margin-bottom:6px">Borrar deuda</div>
      <div style="font-size:14px;color:var(--text-secondary);margin-bottom:20px">¿Seguro que querés borrar "<b style="color:var(--text)">${d.descripcion}</b>"? Esta acción no se puede deshacer.</div>
      <div style="display:flex;gap:8px">
        <button id="cc-del-cancel" style="flex:1;padding:10px;background:var(--bg);border:1px solid var(--border);border-radius:var(--radius);cursor:pointer;font-size:14px;font-weight:600;font-family:var(--font)">Cancelar</button>
        <button id="cc-del-confirm" style="flex:1;padding:10px;background:var(--red);color:#fff;border:none;border-radius:var(--radius);cursor:pointer;font-size:14px;font-weight:700;font-family:var(--font)">Borrar</button>
      </div>
      <div id="cc-del-error" style="display:none;color:var(--red);font-size:13px;margin-top:10px"></div>`;

    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const close = () => overlay.remove();
    box.querySelector('#cc-del-cancel').addEventListener('click', close);

    box.querySelector('#cc-del-confirm').addEventListener('click', async () => {
      const btn = box.querySelector('#cc-del-confirm');
      const errEl = box.querySelector('#cc-del-error');
      btn.disabled = true; btn.textContent = 'Borrando...';

      try {
        const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.__APP_CONFIG__;
        const supa2 = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
        const { error } = await supa2.from('deudas_manuales').delete().eq('id', d.id);
        if (error) throw error;

        // Eliminar en memoria
        State.deudas = (State.deudas || []).filter(x => x.id !== d.id);

        close();
        // Si el cliente ya no tiene deudas ni ventas abiertas, volver a lista
        const clientes = this.getClientesConDeuda();
        const key = this._clienteActual?.key;
        this._clienteActual = clientes.find(c => c.key === key) || null;
        if (!this._clienteActual) this._vista = 'lista';
        this._rerender();
        State.showToast?.('Deuda eliminada');
      } catch (e) {
        errEl.textContent = 'Error: ' + e.message;
        errEl.style.display = 'block';
        btn.disabled = false; btn.textContent = 'Borrar';
      }
    });
  },

  // ── Modal: Editar deuda manual ────────────────────────────────────────────────

  openEditarDeuda(d) {
    const mob = this.isMobile();
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:400;display:flex;align-items:center;justify-content:center';

    const box = document.createElement('div');
    box.style.cssText = mob
      ? 'background:var(--bg-elevated);border-radius:16px;width:calc(100% - 32px);padding:24px;max-height:90vh;overflow-y:auto'
      : 'background:var(--bg-elevated);border-radius:var(--radius-lg);width:440px;padding:24px;box-shadow:0 20px 60px rgba(0,0,0,.4)';

    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px">
        <h3 style="margin:0;font-size:17px;font-weight:700">Editar deuda</h3>
        <button id="cc-ed-close" style="background:none;border:none;cursor:pointer;font-size:22px;color:var(--text-secondary);display:flex;align-items:center">✕</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:14px">
        <div>
          <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Descripción *</label>
          <input id="cc-ed-desc" value="${d.descripcion}" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px;box-sizing:border-box;font-family:var(--font)">
        </div>
        <div style="display:grid;grid-template-columns:1fr 2fr;gap:10px">
          <div>
            <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Moneda</label>
            <select id="cc-ed-moneda" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px">
              <option value="USD" ${d.moneda==='USD'?'selected':''}>USD</option>
              <option value="ARS" ${d.moneda==='ARS'?'selected':''}>ARS</option>
            </select>
          </div>
          <div>
            <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Monto total *</label>
            <input id="cc-ed-monto" type="number" value="${d.monto}" inputmode="decimal" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px;box-sizing:border-box">
          </div>
        </div>
        <div>
          <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Notas</label>
          <textarea id="cc-ed-notas" rows="2" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px;resize:vertical;box-sizing:border-box;font-family:var(--font)">${d.notas || ''}</textarea>
        </div>
        <div id="cc-ed-error" style="display:none;color:var(--red);font-size:13px"></div>
        <button id="cc-ed-guardar" style="background:var(--blue);color:#fff;border:none;border-radius:var(--radius);padding:12px;font-size:15px;font-weight:700;cursor:pointer">Guardar cambios</button>
      </div>`;

    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const close = () => overlay.remove();
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    box.querySelector('#cc-ed-close').addEventListener('click', close);

    box.querySelector('#cc-ed-guardar').addEventListener('click', async () => {
      const desc   = box.querySelector('#cc-ed-desc').value.trim();
      const moneda = box.querySelector('#cc-ed-moneda').value;
      const monto  = parseFloat(box.querySelector('#cc-ed-monto').value);
      const notas  = box.querySelector('#cc-ed-notas').value.trim();
      const errEl  = box.querySelector('#cc-ed-error');

      if (!desc)          { errEl.textContent = 'La descripción no puede estar vacía'; errEl.style.display = 'block'; return; }
      if (!monto || monto <= 0) { errEl.textContent = 'Ingresá un monto válido'; errEl.style.display = 'block'; return; }
      errEl.style.display = 'none';

      const btn = box.querySelector('#cc-ed-guardar');
      btn.disabled = true; btn.textContent = 'Guardando...';

      try {
        const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.__APP_CONFIG__;
        const supa2 = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
        const { error } = await supa2.from('deudas_manuales')
          .update({ descripcion: desc, moneda, monto, notas: notas || null })
          .eq('id', d.id);
        if (error) throw error;

        // Actualizar en memoria
        d.descripcion = desc; d.moneda = moneda; d.monto = monto; d.notas = notas;
        const dm = (State.deudas || []).find(x => x.id === d.id);
        if (dm) { dm.descripcion = desc; dm.moneda = moneda; dm.monto = monto; dm.notas = notas; }

        close();
        this._rerender();
        State.showToast?.('Deuda actualizada');
      } catch (e) {
        errEl.textContent = 'Error: ' + e.message;
        errEl.style.display = 'block';
        btn.disabled = false; btn.textContent = 'Guardar cambios';
      }
    });

    setTimeout(() => box.querySelector('#cc-ed-desc').focus(), 50);
  },

  async _actualizarNombreCliente(c, nuevoNombre, nuevoTel) {
    const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.__APP_CONFIG__;
    const supa2 = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

    // Obtener IDs de las deudas manuales de este cliente
    const ids = c.deudasManuales.map(d => d.id);
    if (ids.length) {
      const { error } = await supa2.from('deudas_manuales')
        .update({ cliente: nuevoNombre, cliente_tel: nuevoTel || null })
        .in('id', ids);
      if (error) throw error;
    }

    // Actualizar en memoria
    c.deudasManuales.forEach(d => {
      const dm = (State.deudas || []).find(x => x.id === d.id);
      if (dm) { dm.cliente = nuevoNombre; dm.clienteTel = nuevoTel || ''; }
      d.cliente = nuevoNombre;
      d.clienteTel = nuevoTel || '';
    });
    c.nombre = nuevoNombre;
    c.tel    = nuevoTel || '';
  },

  // ── Modal: Nueva deuda manual ────────────────────────────────────────────────

  openNuevaDeuda(clientePrefill = null) {
    const mob = this.isMobile();
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:400;display:flex;align-items:flex-end;justify-content:center';

    const box = document.createElement('div');
    box.style.cssText = mob
      ? 'background:var(--bg-elevated);border-radius:16px 16px 0 0;width:100%;max-height:90vh;overflow-y:auto;padding:20px 16px 32px'
      : 'background:var(--bg-elevated);border-radius:var(--radius-lg);width:480px;padding:24px;max-height:85vh;overflow-y:auto;align-self:center;box-shadow:0 20px 60px rgba(0,0,0,.4)';

    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px">
        <h3 style="margin:0;font-size:17px;font-weight:700">Nueva deuda manual</h3>
        <button id="cc-close-modal" style="background:none;border:none;cursor:pointer;font-size:22px;color:var(--text-secondary);display:flex;align-items:center">✕</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:14px">
        <div>
          <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Cliente *</label>
          <input id="cc-nd-cliente" placeholder="Nombre del cliente" value="${clientePrefill?.nombre || ''}" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px;box-sizing:border-box">
        </div>
        <div>
          <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Teléfono</label>
          <input id="cc-nd-tel" placeholder="Ej: 3413001234" value="${clientePrefill?.tel || ''}" inputmode="tel" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px;box-sizing:border-box">
        </div>
        <div>
          <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Descripción *</label>
          <input id="cc-nd-desc" placeholder="Ej: Seña iPhone 15 Pro" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px;box-sizing:border-box">
        </div>
        <div style="display:grid;grid-template-columns:1fr 2fr;gap:10px">
          <div>
            <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Moneda</label>
            <select id="cc-nd-moneda" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px">
              <option value="USD">USD</option>
              <option value="ARS">ARS</option>
            </select>
          </div>
          <div>
            <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Monto *</label>
            <input id="cc-nd-monto" type="number" placeholder="0" inputmode="decimal" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px;box-sizing:border-box">
          </div>
        </div>
        <div>
          <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Notas</label>
          <textarea id="cc-nd-notas" placeholder="Detalles adicionales..." rows="2" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px;resize:vertical;box-sizing:border-box;font-family:var(--font)"></textarea>
        </div>
        <div id="cc-nd-error" style="display:none;color:var(--red);font-size:13px;margin-top:-4px"></div>
        <button id="cc-nd-guardar" style="background:var(--blue);color:#fff;border:none;border-radius:var(--radius);padding:12px;font-size:15px;font-weight:700;cursor:pointer;margin-top:4px">Guardar deuda</button>
      </div>`;

    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const close = () => overlay.remove();
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    document.getElementById('cc-close-modal').addEventListener('click', close);

    document.getElementById('cc-nd-guardar').addEventListener('click', async () => {
      const nombre = document.getElementById('cc-nd-cliente').value.trim();
      const tel    = document.getElementById('cc-nd-tel').value.trim();
      const desc   = document.getElementById('cc-nd-desc').value.trim();
      const moneda = document.getElementById('cc-nd-moneda').value;
      const monto  = parseFloat(document.getElementById('cc-nd-monto').value);
      const notas  = document.getElementById('cc-nd-notas').value.trim();
      const errEl  = document.getElementById('cc-nd-error');

      if (!nombre) { errEl.textContent = 'Ingresá el nombre del cliente'; errEl.style.display = 'block'; return; }
      if (!desc)   { errEl.textContent = 'Ingresá una descripción'; errEl.style.display = 'block'; return; }
      if (!monto || monto <= 0) { errEl.textContent = 'Ingresá un monto válido'; errEl.style.display = 'block'; return; }
      errEl.style.display = 'none';

      const btn = document.getElementById('cc-nd-guardar');
      btn.disabled = true;
      btn.textContent = 'Guardando...';

      try {
        await this._guardarDeudaManual({ nombre, tel, desc, moneda, monto, notas });
        close();
        // Si hay detalle abierto, actualizar la referencia del cliente
        if (this._clienteActual) {
          const key = tel ? `tel:${tel}` : `nom:${nombre}`;
          const clientes = this.getClientesConDeuda();
          this._clienteActual = clientes.find(c => c.key === key) || null;
          if (!this._clienteActual) this._vista = 'lista';
        }
        this._rerender();
        State.showToast?.('Deuda guardada correctamente');
      } catch (e) {
        errEl.textContent = 'Error al guardar: ' + e.message;
        errEl.style.display = 'block';
        btn.disabled = false;
        btn.textContent = 'Guardar deuda';
      }
    });
  },

  async _guardarDeudaManual({ nombre, tel, desc, moneda, monto, notas }) {
    const { createClient } = supabase;
    const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.__APP_CONFIG__;
    const supa2 = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

    const { data, error } = await supa2.from('deudas_manuales').insert({
      cliente: nombre, cliente_tel: tel || null, descripcion: desc,
      moneda, monto, notas: notas || null, estado: 'activa'
    }).select().single();
    if (error) throw error;

    State.deudas = State.deudas || [];
    State.deudas.unshift({
      id: data.id, cliente: nombre, clienteTel: tel || '',
      descripcion: desc, concepto: null, moneda, monto,
      montoPagado: 0, estado: 'activa', notas: notas || '', creadoEn: data.creado_en
    });
  },

  // ── Modal: Registrar pago ────────────────────────────────────────────────────

  openRegistrarPago(c) {
    const mob = this.isMobile();

    // Opciones de a qué aplicar el pago
    const opciones = [
      ...c.ventasAbiertas.map(v => ({
        tipo: 'venta', id: v.id,
        label: `Venta #${v.id} — ${v.items.map(i=>i.nombre).join(', ')} — USD ${this.saldoVenta(v).toFixed(2)} pendiente`
      })),
      ...c.deudasManuales.filter(d => d.estado === 'activa').map(d => ({
        tipo: 'deuda', id: d.id,
        label: `Deuda: ${d.descripcion} — ${d.moneda} ${this.saldoDeuda(d).toFixed(2)} pendiente`
      }))
    ];

    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:400;display:flex;align-items:flex-end;justify-content:center';

    const box = document.createElement('div');
    box.style.cssText = mob
      ? 'background:var(--bg-elevated);border-radius:16px 16px 0 0;width:100%;max-height:90vh;overflow-y:auto;padding:20px 16px 32px'
      : 'background:var(--bg-elevated);border-radius:var(--radius-lg);width:480px;padding:24px;max-height:85vh;overflow-y:auto;align-self:center;box-shadow:0 20px 60px rgba(0,0,0,.4)';

    const personasOpts = (State.personas || []).map(p => `<option value="${p}">${p}</option>`).join('');
    const bolsillosOpts = this._bolsillosOpts((State.personas || [])[0]);
    const aplicarOpts = opciones.map((o, i) => `<option value="${i}">${o.label}</option>`).join('');

    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px">
        <h3 style="margin:0;font-size:17px;font-weight:700">Registrar pago — ${c.nombre}</h3>
        <button id="cc-close-pago" style="background:none;border:none;cursor:pointer;font-size:22px;color:var(--text-secondary);display:flex;align-items:center">✕</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:14px">
        <div>
          <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Aplicar a</label>
          <select id="cc-p-aplicar" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px">${aplicarOpts}</select>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <div>
            <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Persona (caja)</label>
            <select id="cc-p-persona" onchange="(function(){const s=document.getElementById('cc-p-bolsillo');const a=s.value;s.innerHTML=CuentaCorriente._bolsillosOpts(document.getElementById('cc-p-persona').value);if([...s.options].some(o=>o.value===a))s.value=a;s.dispatchEvent(new Event('change'))})()" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px">${personasOpts}</select>
          </div>
          <div>
            <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Bolsillo</label>
            <select id="cc-p-bolsillo" onchange="CuentaCorriente._cambioBolsillo()" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px">${bolsillosOpts}</select>
          </div>
        </div>
        <div>
          <label id="cc-p-monto-label" style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Monto en ARS</label>
          <input id="cc-p-monto" type="number" placeholder="0" inputmode="decimal"
            oninput="CuentaCorriente._refrescarMonto()"
            style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px;box-sizing:border-box">
          <div id="cc-p-equiv" style="font-size:11px;color:var(--text-secondary);margin-top:4px;min-height:16px"></div>
          <div id="cc-p-colegio" style="display:none;font-size:13px;line-height:1.7;background:var(--bg-secondary);border-radius:8px;padding:10px 12px;margin-top:6px"></div>
        </div>
        <div id="cc-cotiz-wrap" style="display:none">
          <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Cotización a usar</label>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">
            <button type="button" onclick="document.getElementById('cc-p-cotiz').value=${State.refBlue};document.getElementById('cc-p-monto').dispatchEvent(new Event('input'))" style="padding:4px 10px;border:1px solid var(--border);border-radius:6px;background:var(--bg-secondary);color:var(--text);font-size:11px;cursor:pointer">Blue $${State.refBlue.toLocaleString('es-AR')}</button>
            <button type="button" onclick="document.getElementById('cc-p-cotiz').value=${Math.round(State.refBlue*0.9)};document.getElementById('cc-p-monto').dispatchEvent(new Event('input'))" style="padding:4px 10px;border:1px solid var(--border);border-radius:6px;background:var(--bg-secondary);color:var(--text);font-size:11px;cursor:pointer">-10% $${Math.round(State.refBlue*0.9).toLocaleString('es-AR')}</button>
          </div>
          <input id="cc-p-cotiz" type="number" value="${State.refBlue}" oninput="document.getElementById('cc-p-monto').dispatchEvent(new Event('input'))" style="width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:13px;font-weight:600;box-sizing:border-box">
        </div>
        <div>
          <label style="font-size:12px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:6px">Notas</label>
          <input id="cc-p-notas" placeholder="Opcional" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--text);font-size:14px;box-sizing:border-box">
        </div>
        <div id="cc-p-error" style="display:none;color:var(--red);font-size:13px"></div>
        <button id="cc-p-guardar" style="background:var(--green);color:#000;border:none;border-radius:var(--radius);padding:12px;font-size:15px;font-weight:700;cursor:pointer">Confirmar pago</button>
      </div>`;

    overlay.appendChild(box);
    document.body.appendChild(overlay);
    // La caja elegida al abrir puede no ser en pesos (si la primera persona no tiene cajas ARS): se ajustan rótulo y cotización ya.
    document.getElementById('cc-p-bolsillo')?.dispatchEvent(new Event('change'));

    const close = () => overlay.remove();
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    document.getElementById('cc-close-pago').addEventListener('click', close);

    document.getElementById('cc-p-guardar').addEventListener('click', async () => {
      const idx      = parseInt(document.getElementById('cc-p-aplicar').value);
      const bolsilloSel = document.getElementById('cc-p-bolsillo').value;
      // «Colegio de Ingenieros»: la caja la define State.COLEGIO_CAJAS; el cliente paga el bruto, a la caja entra el neto.
      const colegioSel = this._colegioSel(bolsilloSel);
      const bolsilloBase = colegioSel ? colegioSel.bolsillo : bolsilloSel;
      const notas    = document.getElementById('cc-p-notas').value.trim();
      const montoRaw = parseFloat(document.getElementById('cc-p-monto').value);
      const esARS    = bolsilloBase.startsWith('ARS');
      const moneda   = esARS ? 'ARS' : 'USD';
      const cotizUsada = esARS ? (parseFloat(document.getElementById('cc-p-cotiz')?.value) || State.refBlue) : 1;
      const pagoColegio = colegioSel && montoRaw > 0 ? State.pagoColegio({ ingresado: montoRaw, esARS, cotiz: cotizUsada, pct: State.colegioPct(esARS) }) : null;
      const bolsillo = pagoColegio ? pagoColegio.bolsillo : bolsilloSel;
      const persona  = pagoColegio ? pagoColegio.persona : document.getElementById('cc-p-persona').value;
      // Convertir siempre a USD para almacenar usando la cotización elegida
      const monto    = pagoColegio ? +pagoColegio.monto.toFixed(2) : (esARS ? montoRaw / cotizUsada : montoRaw);
      const errEl    = document.getElementById('cc-p-error');

      if (!montoRaw || montoRaw <= 0) { errEl.textContent = 'Ingresá un monto válido'; errEl.style.display = 'block'; return; }
      if (pagoColegio && !(monto > 0)) { errEl.textContent = 'El monto convertido a dólares da cero: revisá el monto y la cotización.'; errEl.style.display = 'block'; return; }
      if (colegioSel && opciones[idx]?.tipo !== 'venta') { errEl.textContent = 'El cobro por el Colegio de Ingenieros se aplica sólo a una venta. Para una deuda usá otra forma de pago.'; errEl.style.display = 'block'; return; }
      errEl.style.display = 'none';

      const btn = document.getElementById('cc-p-guardar');
      btn.disabled = true;
      btn.textContent = 'Guardando...';

      try {
        const opcion = opciones[idx];
        // La plata entra a la caja ANTES de dar el cobro por registrado. Antes el
        // cobro se anotaba (y la venta podía cerrarse) y la caja se acreditaba
        // después sin esperarla ni mirar si había entrado.
        // A la caja va lo que se tipeó, en la moneda del bolsillo: antes entraba
        // el equivalente en dólares aun a un bolsillo en pesos (100.000 ARS
        // quedaban como $93).
        const montoCaja = pagoColegio ? State.cent(pagoColegio.netoCaja) : (esARS ? montoRaw : monto);
        const entro = await State.acreditarCaja(persona, bolsillo, montoCaja,
          { tipo: 'cuenta_corriente', descripcion: 'Cobro de deuda en cuenta corriente' });
        if (!entro) throw new Error('No se pudo acreditar la plata en la caja (mirá el aviso anterior). El cobro NO se registró.');
        let resultadoPago;
        try {
          if (opcion.tipo === 'deuda') {
            resultadoPago = await this._pagarDeudaManual(opcion.id, monto, moneda, persona, bolsillo, notas, cotizUsada);
          } else {
            resultadoPago = await this._pagarVenta(opcion.id, monto, moneda, persona, bolsillo, pagoColegio ? { ...pagoColegio, monto } : null);
          }
        } catch (errRegistro) {
          // La plata ya había entrado pero el cobro no quedó anotado: se saca.
          const sacado = await State.debitarCaja(persona, bolsillo, montoCaja,
            { tipo: 'cuenta_corriente', descripcion: 'Reverso: no se pudo registrar el cobro de cuenta corriente' });
          throw new Error(sacado
            ? `${errRegistro.message}. El cobro NO se registró y la plata se sacó de la caja.`
            : `${errRegistro.message}. ATENCIÓN: el cobro NO se registró pero la plata TODAVÍA está en la caja de ${persona}: sacala a mano.`);
        }

        close();
        // Refrescar cliente actual
        const clientes = this.getClientesConDeuda();
        const key = c.tel ? `tel:${c.tel}` : `nom:${c.nombre}`;
        this._clienteActual = clientes.find(x => x.key === key) || null;
        if (!this._clienteActual) this._vista = 'lista';
        this._rerender();
        State.showToast?.('Pago registrado correctamente');
        // Si la venta quedó cubierta pero la base no confirmó el cierre: aviso que no se pierde entre toasts y sin pedir repetir el cobro.
        if (resultadoPago && resultadoPago.aviso) alert(resultadoPago.aviso);
      } catch (e) {
        errEl.textContent = 'Error: ' + e.message;
        errEl.style.display = 'block';
        btn.disabled = false;
        btn.textContent = 'Confirmar pago';
      }
    });
  },

  async _pagarDeudaManual(deudaId, montoUSD, moneda, persona, bolsillo, notas, cotizUsada = 1) {
    // montoUSD ya viene convertido a USD desde el llamador; moneda indica el bolsillo de origen
    const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.__APP_CONFIG__;
    const supa2 = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

    // Insertar pago — siempre guardamos en USD
    const { data: pagoData, error: e1 } = await supa2.from('deuda_pagos').insert({
      deuda_id: deudaId, monto: montoUSD, moneda: 'USD', persona, bolsillo, notas: notas || null
    }).select().single();
    if (e1) throw e1;

    // Actualizar monto_pagado en la deuda
    const deuda = (State.deudas || []).find(d => d.id === deudaId);
    if (!deuda) return;
    // Convertir el pago a la moneda de la deuda para acumular montoPagado correctamente
    const montoEnMonedaDeuda = deuda.moneda === 'ARS'
      ? montoUSD * (cotizUsada || State.refBlue || 1)
      : montoUSD;
    const nuevoPagado = (deuda.montoPagado || 0) + montoEnMonedaDeuda;
    const deudaPagada = nuevoPagado >= deuda.monto - 0.5;
    const { error: e2 } = await supa2.from('deudas_manuales').update({
      monto_pagado: nuevoPagado,
      estado: deudaPagada ? 'pagada' : 'activa'
    }).eq('id', deudaId);
    if (e2) {
      // El pago ya estaba insertado pero la deuda no se actualizó: se borra el
      // pago para no dejar un cobro registrado sin su ingreso de caja (quien
      // llama devuelve la plata de la caja). Sin esto, reintentar lo duplicaba.
      if (pagoData?.id) {
        const { error: eLimpieza } = await supa2.from('deuda_pagos').delete().eq('id', pagoData.id);
        if (eLimpieza) {
          console.error('No se pudo limpiar el pago huérfano de deuda_pagos:', eLimpieza);
          throw new Error(`${e2.message || 'No se pudo actualizar la deuda'} y quedó un registro de pago suelto (deuda_pagos #${pagoData.id}) que no se pudo borrar: borralo a mano`);
        }
      }
      throw e2;
    }

    // Actualizar en memoria
    deuda.montoPagado = nuevoPagado;
    if (deudaPagada) deuda.estado = 'pagada';

    State.deudaPagos = State.deudaPagos || [];
    State.deudaPagos.push({ id: pagoData?.id, deudaId, monto: montoUSD, moneda: 'USD', persona, bolsillo, fecha: new Date().toLocaleDateString('es-AR') });

    // Si la deuda está vinculada a una venta (concepto = ventaId), sincronizar venta_pagos
    const ventaId = deuda.concepto ? parseInt(deuda.concepto) : null;
    let aviso = null;
    if (ventaId) {
      const personaId = DB.personaId(persona);
      if (personaId) {
        const { error: eVP } = await supa2.from('venta_pagos').insert({
          venta_id: ventaId, persona_id: personaId, bolsillo,
          monto: montoUSD, es_tarjeta: false
        });
        if (eVP) {
          console.error('No se pudo reflejar el cobro en la venta:', eVP);
          if (typeof toast === 'function') toast(`⚠️ El cobro quedó registrado en la deuda y en la caja, pero no se pudo reflejar en los pagos de la venta #${ventaId}. Cargalo a mano en esa venta si hace falta.`);
        }
      }
      // Actualizar en memoria y cerrar venta si saldo cubierto
      const v = (State.ventas || []).find(x => x.id === ventaId);
      if (v) {
        v.pagos.push({ persona, bolsillo, monto: montoUSD, esTarjeta: false, diferencialArs: 0, caja: `${persona}-${bolsillo}` });
        const total = v.items.reduce((s, i) => s + i.precio, 0);
        const pagado = this.pagadoVenta(v);
        if ((total - pagado) <= 0.5) {
          if (await this._cambiarEstadoVenta(supa2, ventaId, 'cerrada')) v.estado = 'cerrada';
          else aviso = this._avisoCierreFallido(ventaId);
        }
      }
    }
    return aviso ? { aviso } : undefined;
  },

  async borrarPagoDeuda(pagoId, deudaId, monto) {
    if (!confirm('¿Borrar este pago? Se revertirá el saldo de la deuda.')) return;
    try {
      const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.__APP_CONFIG__;
      const supa2 = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

      // 1. Obtener el monto real del pago desde DB (evitar problemas de formato)
      const { data: pagoRow } = await supa2.from('deuda_pagos').select('monto').eq('id', pagoId).single();
      const montoReal = pagoRow ? Number(pagoRow.monto) : Number(monto);

      // 2. Borrar el pago
      const { error } = await supa2.from('deuda_pagos').delete().eq('id', pagoId);
      if (error) throw error;

      // 3. Recalcular monto_pagado desde DB sumando los pagos que quedan
      const { data: pagosRestantes } = await supa2.from('deuda_pagos').select('monto').eq('deuda_id', deudaId);
      const nuevoPagado = (pagosRestantes || []).reduce((s, p) => s + Number(p.monto), 0);

      let avisoReabrir = null;
      // 4. Actualizar deuda en DB y en memoria
      await supa2.from('deudas_manuales').update({ monto_pagado: nuevoPagado, estado: 'activa' }).eq('id', deudaId);

      const deuda = (State.deudas || []).find(d => d.id === deudaId);
      if (deuda) {
        deuda.montoPagado = nuevoPagado;
        deuda.estado = 'activa';

        // Si está vinculada a una venta, reabrirla
        const ventaId = deuda.concepto ? parseInt(deuda.concepto) : null;
        if (ventaId) {
          const v = (State.ventas || []).find(x => x.id === ventaId);
          if (v && v.estado === 'cerrada') {
            // Solo se reabre en pantalla si la base lo confirmó; si no, se avisa al final (un toast no se pisa con el de «Pago eliminado»).
            if (await this._cambiarEstadoVenta(supa2, ventaId, 'abierta')) v.estado = 'abierta';
            else avisoReabrir = `El pago se borró, pero la venta #${ventaId} quedó CERRADA y ya tiene saldo pendiente: no se pudo reabrir. Avisá para corregirla.`;
          }
        }
      }

      State.deudaPagos = (State.deudaPagos || []).filter(p => p.id !== pagoId);
      State.showToast?.('Pago eliminado');
      toast?.('Pago eliminado');
      if (avisoReabrir) alert(avisoReabrir);
      // Re-renderizar
      const clientes = this.getClientesConDeuda();
      const key = this._clienteActual?.key;
      this._clienteActual = clientes.find(x => x.key === key) || null;
      if (!this._clienteActual) this._vista = 'lista';
      this._rerender();
    } catch(e) {
      alert('Error al borrar el pago: ' + e.message);
    }
  },

  // Cambia el estado de una venta y confirma que la base LO HIZO (sin error y exactamente una fila): un update que no toca ninguna fila (p. ej. por permisos) no da error y no se puede dar por hecho.
  async _cambiarEstadoVenta(supa2, ventaId, estado) {
    const { data, error } = await supa2.from('ventas').update({ estado }).eq('id', ventaId).select('id');
    if (error) { console.error('No se pudo cambiar el estado de la venta:', error); return false; }
    return Array.isArray(data) && data.length === 1;
  },
  _avisoCierreFallido(ventaId) {
    return `La venta #${ventaId} quedó cubierta pero NO se pudo marcar como cerrada. El cobro SÍ quedó registrado: no lo repitas. Avisá para cerrarla a mano.`;
  },

  // Opciones de bolsillo del modal de pago: las cajas de la persona + el cobro vía Colegio de Ingenieros.
  _bolsillosOpts(persona) {
    return State.opcionesBolsillo(null, persona)
      + '<option value="__colegio_ars">Colegio de Ingenieros · pesos</option><option value="__colegio_usd">Colegio de Ingenieros · dólares</option>';
  },
  // Mismo criterio que Ventas._colegioSel: las dos opciones «Colegio de Ingenieros» del selector valen __colegio_ars / __colegio_usd.
  _colegioSel(valor) {
    const v = String(valor || '');
    if (v !== '__colegio_ars' && v !== '__colegio_usd') return null;
    const esARS = v === '__colegio_ars';
    return { esARS, ...State.COLEGIO_CAJAS[esARS ? 'ars' : 'usd'] };
  },
  _infoBolsillo() {
    const crudo = document.getElementById('cc-p-bolsillo')?.value || '';
    const colegio = this._colegioSel(crudo);
    const base = colegio ? colegio.bolsillo : crudo;
    return { colegio, esARS: base.startsWith('ARS') };
  },
  _cambioBolsillo() {
    const { colegio, esARS } = this._infoBolsillo();
    const lbl = document.getElementById('cc-p-monto-label');
    if (lbl) lbl.textContent = colegio ? `Lo que transfirió el cliente (${esARS ? 'ARS' : 'USD'})` : (esARS ? 'Monto en ARS' : 'Monto en USD');
    const cw = document.getElementById('cc-cotiz-wrap');
    if (cw) cw.style.display = esARS ? 'block' : 'none';
    const per = document.getElementById('cc-p-persona');
    if (per) per.disabled = !!colegio;      // la caja la define el Colegio
    this._refrescarMonto();
  },
  _refrescarMonto() {
    const { colegio, esARS } = this._infoBolsillo();
    const cotiz = parseFloat(document.getElementById('cc-p-cotiz')?.value) || State.refBlue;
    const v = parseFloat(document.getElementById('cc-p-monto')?.value) || 0;
    const eq = document.getElementById('cc-p-equiv');
    if (eq) eq.textContent = esARS && v > 0 ? '≈ USD ' + (v / cotiz).toFixed(2) + ' (cotiz $' + Math.round(cotiz).toLocaleString('es-AR') + ')' : '';
    const box = document.getElementById('cc-p-colegio');
    if (box) {
      box.style.display = colegio && v > 0 ? 'block' : 'none';
      box.innerHTML = colegio && v > 0 ? Ventas._colegioPreviewHTML(v, esARS, cotiz) : '';
    }
  },

  async _pagarVenta(ventaId, montoUSD, moneda, persona, bolsillo, colegio = null) {
    // montoUSD ya viene convertido a USD desde el llamador
    const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.__APP_CONFIG__;
    const supa2 = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

    const personaId = DB.personaId(persona);
    if (!personaId) throw new Error('Persona no encontrada');

    const { data: pagoData, error } = await supa2.from('venta_pagos').insert({
      venta_id: ventaId, persona_id: personaId, bolsillo,
      monto: montoUSD, es_tarjeta: false,
      ...(colegio ? DB._camposColegio(colegio) : {})
    }).select().single();
    if (error) throw error;

    // Actualizar en memoria: agregar pago a la venta
    const v = (State.ventas || []).find(x => x.id === ventaId);
    if (v) {
      v.pagos.push({
        id: pagoData?.id || null,
        persona, bolsillo, monto: montoUSD,
        esTarjeta: false, diferencialArs: 0,
        caja: `${persona}-${bolsillo}`,
        ...(colegio ? { esColegio: true, comisionPct: colegio.comisionPct, comisionUsd: colegio.comisionUsd, netoCaja: colegio.netoCaja } : {})
      });
      // Cerrar venta si el total queda cubierto (incluye trade-in)
      const total = v.items.reduce((s, i) => s + i.precio, 0);
      const pagado = this.pagadoVenta(v);
      if ((total - pagado) <= 0.5) {
        // Solo se marca cerrada en pantalla si la base lo confirmó: si no, la venta sigue abierta y se avisa sin pedir repetir el cobro.
        if (await this._cambiarEstadoVenta(supa2, ventaId, 'cerrada')) v.estado = 'cerrada';
        else return { aviso: this._avisoCierreFallido(ventaId) };
      }
    }
  },

  // ── Comprobante PDF (impresión) ───────────────────────────────────────────────

  generarComprobante(v, c) {
    const total  = v.items.reduce((s, i) => s + i.precio, 0);
    const saldo  = this.saldoVenta(v);
    const fecha  = new Date().toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const num    = String(v.id).padStart(4, '0');

    const win = window.open('', '_blank', 'width=600,height=700');
    win.document.write(`<!DOCTYPE html><html lang="es"><head>
<meta charset="UTF-8">
<title>Comprobante de seña — ${c.nombre}</title>
<style>
* { margin:0; padding:0; box-sizing:border-box; }
body { font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif; padding:40px; color:#111; background:#fff; font-size:14px; }
.logo-row { display:flex; align-items:center; gap:14px; margin-bottom:8px; }
.logo-box { width:48px; height:48px; background:#0a84ff; border-radius:12px; display:flex; align-items:center; justify-content:center; font-weight:800; font-size:20px; color:#fff; flex-shrink:0; }
.shop-name { font-size:20px; font-weight:700; }
.shop-sub  { font-size:12px; color:#666; }
.divider   { border:none; border-top:1px solid #e0e0e0; margin:16px 0; }
.header-meta { display:flex; justify-content:space-between; margin-bottom:16px; }
.meta-label { font-size:11px; color:#888; text-transform:uppercase; letter-spacing:.4px; }
.meta-val   { font-size:15px; font-weight:600; margin-top:2px; }
table { width:100%; border-collapse:collapse; margin:12px 0; }
th { font-size:11px; color:#888; text-transform:uppercase; letter-spacing:.4px; text-align:left; padding:8px 0; border-bottom:1px solid #e0e0e0; }
td { padding:10px 0; border-bottom:1px solid #f0f0f0; font-size:13px; }
.right { text-align:right; }
.total-row td { font-weight:700; font-size:15px; border-top:2px solid #111; border-bottom:none; padding-top:12px; }
.saldo-box { background:#fff8e1; border:1px solid #ffe082; border-radius:8px; padding:14px 16px; margin-top:20px; display:flex; justify-content:space-between; align-items:center; }
.saldo-label { font-size:13px; color:#666; }
.saldo-val   { font-size:20px; font-weight:800; color:#f59e0b; }
.footer { margin-top:32px; font-size:11px; color:#aaa; text-align:center; }
@media print { body { padding:20px; } }
</style>
</head><body>
<div class="logo-row">
  <div class="logo-box">iM</div>
  <div><div class="shop-name">iPhoneMood</div><div class="shop-sub">Rosario, Argentina</div></div>
</div>
<h2 style="font-size:18px;font-weight:700;margin-bottom:16px">Comprobante de seña</h2>
<hr class="divider">
<div class="header-meta">
  <div><div class="meta-label">Comprobante N°</div><div class="meta-val">#${num}</div></div>
  <div><div class="meta-label">Fecha</div><div class="meta-val">${fecha}</div></div>
</div>
<div style="margin-bottom:16px">
  <div class="meta-label">Cliente</div>
  <div class="meta-val">${c.nombre}</div>
  ${c.tel ? `<div style="font-size:12px;color:#666;margin-top:2px">${c.tel}</div>` : ''}
</div>
<hr class="divider">
<table>
  <thead><tr><th>Producto</th><th class="right">Precio USD</th></tr></thead>
  <tbody>
    ${v.items.map(i => `<tr><td>${i.nombre}</td><td class="right">USD ${i.precio.toFixed(2)}</td></tr>`).join('')}
  </tbody>
  <tfoot>
    <tr class="total-row"><td>Total</td><td class="right">USD ${total.toFixed(2)}</td></tr>
  </tfoot>
</table>
${v.pagos.length || this.canjeVenta(v) > 0 ? `
<div style="margin-top:16px">
  <div class="meta-label" style="margin-bottom:8px">Pagos recibidos</div>
  ${v.pagos.map(p => `<div style="display:flex;justify-content:space-between;font-size:13px;padding:4px 0">
    <span style="color:#555">${p.persona} · ${p.bolsillo}</span>
    <span style="font-weight:600">USD ${this.pagoCubre(p).toFixed(2)}</span>
  </div>`).join('')}
  ${this.canjeVenta(v) > 0 ? `<div style="display:flex;justify-content:space-between;font-size:13px;padding:4px 0">
    <span style="color:#555">Canje: ${State.esc(v.tradeIn?.modelo || 'equipo entregado')}</span>
    <span style="font-weight:600">USD ${this.canjeVenta(v).toFixed(2)}</span>
  </div>` : ''}
</div>` : ''}
<div class="saldo-box">
  <div><div class="saldo-label">Saldo pendiente</div><div style="font-size:12px;color:#aaa;margin-top:2px">A abonar al retirar</div></div>
  <div class="saldo-val">USD ${saldo.toFixed(2)}</div>
</div>
<div class="footer">Este comprobante acredita el pago parcial de los productos detallados.<br>iPhoneMood no se responsabiliza por pérdida o daño de este documento.</div>
<script>window.onload = () => { window.print(); }<\/script>
</body></html>`);
    win.document.close();
  },

  // ── Re-render ────────────────────────────────────────────────────────────────

  _rerender() {
    const host = document.getElementById('cc-view-host');
    if (!host) return;
    host.innerHTML = '';
    host.appendChild(this.render());
  },
};

// ── Registro en App ──────────────────────────────────────────────────────────

window.CuentaCorriente = CuentaCorriente;

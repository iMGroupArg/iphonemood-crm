// Panel → Mood Manager (0.3.0): lo que los admins comerciales configuran para Mood Manager desde el CRM web.
//   · Rubros: de qué marca es cada rubro del stock y si se puede presupuestar (en 0.3.0, solo iphone).
//   · Costos de cada operación: comisión del vendedor, bancaria, de tarjeta, financiación y gastos directos (rentabilidad estimada).
//   · Plan Canje (script 45/47): umbral y antigüedad de la referencia, con su historial; pedidos de autorización para aprobar o rechazar.
// La base controla quién puede: estas funciones rechazan a cualquiera que no sea admin comercial (script 46). Esta pantalla
// no calcula nada: solo muestra y manda lo que se carga.
const PanelMM = {
  marca: 'im',
  _pedidoCanje: 0,   // igual que _pedidoCostos, para el Plan Canje
  _cfgCanje: null,   // la configuración que se ve en pantalla (su versión viaja al guardar: si otro la cambió, no se pisa)
  _pedidoCostos: 0, // solo vale la respuesta del último pedido (revisión de Codex: una respuesta tardía no vuelve a pintar otra marca)
  CONCEPTOS: {
    comision_vendedor: 'Comisión del vendedor', comision_bancaria: 'Comisión bancaria', comision_tarjeta: 'Comisión de la tarjeta',
    costo_financiacion: 'Costo de financiación', gastos_directos: 'Gastos directos',
  },
  METODOS: { contado: 'Contado', bancarizada: 'Tarjeta bancarizada', macro: 'Promo Macro' },
  MARCAS: { im: 'iPhone Mood', parfum: 'IM Parfum' },

  _e(v) { return State.esc(v == null ? '' : String(v)); },
  _motivo(error) {
    const m = String(error?.message || error || '');
    if (/NO_AUTORIZADO/.test(m)) return 'Solo un admin comercial (con su cuenta vinculada) puede ver y cambiar esto.';
    if (/RUBRO_CAMBIADO/.test(m)) return 'Otro admin cambió ese rubro recién. Volvé a intentar.';
    if (/rubros_marca_0_3_0_ck/.test(m)) return 'En esta versión solo se puede presupuestar el rubro iphone.';
    if (/rubros_marca_iphone_im_ck/.test(m)) return 'El rubro iphone es de iPhone Mood: en esta versión no se puede pasar a otra marca.';
    if (/herramienta/.test(m)) return 'Las herramientas del taller son de uso interno: nunca se presupuestan.';
    if (/mm_costos_valor_ck/.test(m)) return 'Revisá el valor: un porcentaje va de 0 a 100 y un fijo, de 0 a 100.000 USD.';
    if (/mm_costos_contado_ck/.test(m)) return 'Contado no lleva cantidad de cuotas.';
    if (/mm_costos_incluye_ck/.test(m)) return 'Un concepto no se puede incluir a sí mismo.';
    if (/YA_RESUELTA/.test(m)) return 'Otro admin ya resolvió ese pedido.';
    if (/AUTORIZACION_DESACTUALIZADA/.test(m)) return 'El canje o la configuración cambiaron después del pedido: no se resolvió nada.';
    if (/CONFIGURACION_CAMBIADA/.test(m)) return 'Otro admin cambió la configuración recién. Revisala y volvé a guardar.';
    if (/DATOS_INVALIDOS/.test(m)) return 'Revisá los datos: el umbral va de 1 a 100 % y la antigüedad, de 1 a 3650 días.';
    if (/RUBRO_NO_HABILITADO/.test(m)) return 'El Plan Canje es solo de iPhone Mood.';
    if (/function .* does not exist|PGRST202/i.test(m)) return 'Falta correr los scripts 46 y 47 en la base.';
    return 'No se pudo completar. Probá de nuevo.';
  },

  view() {
    const sel = (id, opciones, valor) => `<select id="${id}" style="font-size:12px;padding:6px 8px;border:1px solid var(--border-strong);border-radius:8px">${Object.entries(opciones).map(([k, l]) => `<option value="${k}" ${k === valor ? 'selected' : ''}>${this._e(l)}</option>`).join('')}</select>`;
    return `
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px">Mood Manager</h3>
      <div style="background:var(--blue-light);border-radius:8px;padding:10px 12px;margin-bottom:14px;font-size:11.5px;color:var(--blue)">
        <i class="ti ti-info-circle"></i> Solo para admins comerciales. Lo que se guarda acá lo usa Mood Manager para presupuestar y estimar la rentabilidad. Los costos nunca se le muestran al cliente.
      </div>
      <div class="card" style="margin-bottom:14px">
        <div class="card-title" style="margin-bottom:10px"><i class="ti ti-category"></i> Rubros y marcas</div>
        <div id="mm-rubros"><div class="empty-state"><i class="ti ti-loader-2"></i>Cargando…</div></div>
      </div>
      <div class="card">
        <div class="card-title" style="margin-bottom:10px;display:flex;align-items:center;gap:10px"><i class="ti ti-receipt-2"></i> Costos de cada operación ${sel('mm-costos-marca', this.MARCAS, this.marca).replace('<select', '<select onchange="PanelMM.cambiarMarca(this.value)"')}</div>
        <div id="mm-costos" style="margin-bottom:12px"><div class="empty-state"><i class="ti ti-loader-2"></i>Cargando…</div></div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:8px">
          <label style="font-size:11px;color:var(--text-secondary);font-weight:600">Concepto<br>${sel('mm-c-concepto', this.CONCEPTOS, 'comision_vendedor')}</label>
          <label style="font-size:11px;color:var(--text-secondary);font-weight:600">Forma de pago<br>${sel('mm-c-metodo', this.METODOS, 'contado')}</label>
          <label style="font-size:11px;color:var(--text-secondary);font-weight:600">Cuotas<br>${sel('mm-c-cuotas', { '': 'Cualquier cantidad', 3: '3', 6: '6', 9: '9', 12: '12' }, '')}</label>
          <label style="font-size:11px;color:var(--text-secondary);font-weight:600">Tipo<br>${sel('mm-c-tipo', { porcentaje: '% del total que paga el cliente', fijo_usd: 'Fijo en USD por equipo', no_corresponde: 'No corresponde' }, 'porcentaje')}</label>
          <label style="font-size:11px;color:var(--text-secondary);font-weight:600">Valor<br><input id="mm-c-valor" type="number" step="0.01" min="0" style="width:100%;font-size:12px;padding:6px 8px;border:1px solid var(--border-strong);border-radius:8px"></label>
          <label style="font-size:11px;color:var(--text-secondary);font-weight:600">Detalle<br><input id="mm-c-detalle" type="text" maxlength="300" placeholder="ej: transferencia" style="width:100%;font-size:12px;padding:6px 8px;border:1px solid var(--border-strong);border-radius:8px"></label>
        </div>
        <div style="font-size:11px;color:var(--text-secondary);font-weight:600;margin-bottom:4px">Ya incluye (para no contarlo dos veces)</div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:10px">${Object.entries(this.CONCEPTOS).map(([k, l]) => `<label style="font-size:12px"><input type="checkbox" class="mm-c-incluye" value="${k}"> ${this._e(l)}</label>`).join('')}</div>
        <button class="btn btn-primary" onclick="PanelMM.guardarCosto()"><i class="ti ti-device-floppy"></i> Guardar concepto</button>
      </div>
      <div class="card" style="margin-top:14px">
        <div class="card-title" style="margin-bottom:10px"><i class="ti ti-arrows-exchange"></i> Plan Canje de iPhone Mood</div>
        <div id="mm-canje-cfg"><div class="empty-state"><i class="ti ti-loader-2"></i>Cargando…</div></div>
      </div>
      <div class="card" style="margin-top:14px">
        <div class="card-title" style="margin-bottom:10px"><i class="ti ti-shield-check"></i> Pedidos de autorización (canjes sobre el umbral)</div>
        <div id="mm-autorizaciones"><div class="empty-state"><i class="ti ti-loader-2"></i>Cargando…</div></div>
      </div>`;
  },

  async cargar() { await Promise.all([this.cargarRubros(), this.cargarCostos(), this.cargarCanje()]); },

  // ---- Plan Canje: configuración y autorizaciones (solo iPhone Mood en 0.3.0) ----
  async cargarCanje() {
    const cfgHost = document.getElementById('mm-canje-cfg'), autHost = document.getElementById('mm-autorizaciones');
    if (!cfgHost || !autHost) return;
    const n = ++this._pedidoCanje;
    const [cfg, aut] = await Promise.all([supa.rpc('canje_configuracion_leer_web', { p_marca: 'im' }), supa.rpc('autorizaciones_listar_web', { p_marca: 'im', p_estado: 'pedida' })]);
    if (n !== this._pedidoCanje) return;
    if (cfg.error) { this._cfgCanje = null; cfgHost.innerHTML = `<div class="empty-state"><i class="ti ti-lock"></i>${this._e(this._motivo(cfg.error))}</div>`; }
    else {
      const c = this._cfgCanje = cfg.data;
      const fecha = (iso) => (iso ? new Date(iso).toLocaleString('es-AR') : '');
      cfgHost.innerHTML = `
        <div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:8px">Un canje que supera el umbral (respecto de la venta del mismo modelo, capacidad, estado y batería dentro de la antigüedad) queda esperando autorización. Cambiar esto anula los pedidos y autorizaciones de canjes todavía no usados.</div>
        <div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;margin-bottom:8px">
          <label style="font-size:11px;color:var(--text-secondary);font-weight:600">Umbral (%)<br><input id="mm-k-umbral" type="number" min="1" max="100" step="1" value="${this._e(c.umbralPorcentaje)}" style="width:90px;font-size:12px;padding:6px 8px;border:1px solid var(--border-strong);border-radius:8px"></label>
          <label style="font-size:11px;color:var(--text-secondary);font-weight:600">Antigüedad máxima (días)<br><input id="mm-k-dias" type="number" min="1" max="3650" step="1" value="${this._e(c.diasReferencia)}" style="width:90px;font-size:12px;padding:6px 8px;border:1px solid var(--border-strong);border-radius:8px"></label>
          <button class="btn btn-primary" onclick="PanelMM.guardarCanje()"><i class="ti ti-device-floppy"></i> Guardar</button>
          <span style="font-size:11px;color:var(--text-secondary)">Versión ${this._e(c.version)} · ${this._e(fecha(c.actualizadaEn))} ${c.actualizadaPor ? '· ' + this._e(c.actualizadaPor) : ''}</span>
        </div>
        ${(c.historial || []).length ? `<details><summary style="font-size:11.5px;cursor:pointer">Historial</summary><table style="width:100%;font-size:12px;border-collapse:collapse;margin-top:6px">
          <tr style="text-align:left;color:var(--text-secondary)"><th>Versión</th><th>Umbral</th><th>Días</th><th>Por</th><th>Cuándo</th></tr>
          ${c.historial.map((h) => `<tr style="border-top:1px solid var(--border)"><td style="padding:4px 0">${this._e(h.version)}</td><td>${this._e(h.umbral)} %</td><td>${this._e(h.dias)}</td><td>${this._e(h.por)}</td><td>${this._e(fecha(h.en))}</td></tr>`).join('')}
        </table></details>` : ''}`;
    }
    if (aut.error) { autHost.innerHTML = `<div class="empty-state"><i class="ti ti-lock"></i>${this._e(this._motivo(aut.error))}</div>`; return; }
    this._autorizaciones = Array.isArray(aut.data?.autorizaciones) ? aut.data.autorizaciones : [];
    this._siguiente = aut.data?.siguiente || null;
    this.pintarAutorizaciones();
  },

  // "Ver más": la página siguiente (de la más nueva a la más vieja) se suma a la lista.
  async masAutorizaciones() {
    const s = this._siguiente, n = this._pedidoCanje;
    if (!s || this._cargandoMas) return;   // un doble clic no pide (ni suma) la misma página dos veces
    this._cargandoMas = true;
    let r;
    try { r = await supa.rpc('autorizaciones_listar_web', { p_marca: 'im', p_estado: 'pedida', p_antes_en: s.antesEn, p_antes_id: s.antesId }); }
    finally { this._cargandoMas = false; }
    const { data, error } = r;
    if (n !== this._pedidoCanje || this._siguiente !== s) return;   // se recargó la lista o ya se avanzó: esta respuesta no va
    if (error) { toast(`⚠ ${this._motivo(error)}`); return; }
    this._autorizaciones = [...(this._autorizaciones || []), ...(data?.autorizaciones || [])];
    this._siguiente = data?.siguiente || null;
    this.pintarAutorizaciones();
  },

  pintarAutorizaciones() {
    const autHost = document.getElementById('mm-autorizaciones');
    if (!autHost) return;
    const lista = this._autorizaciones || [];
    if (!lista.length) { autHost.innerHTML = '<div class="empty-state"><i class="ti ti-circle-check"></i>No hay pedidos esperando.</div>'; return; }
    const eq = (e) => (e ? `${e.modelo} ${e.capacidad} · ${e.estadoEstetico} · ${e.estadoFuncional} · batería ${e.bateria} %` : '');
    autHost.innerHTML = `<table style="width:100%;font-size:12px;border-collapse:collapse">
      <tr style="text-align:left;color:var(--text-secondary)"><th>Pedido</th><th>Equipo</th><th>Valor</th><th>Referencia</th><th>%</th><th>Pidió</th><th></th></tr>
      ${lista.map((a, i) => { const k = a.condiciones || {}; return `<tr style="border-top:1px solid var(--border)">
        <td style="padding:6px 0;white-space:nowrap" title="Pedido ${this._e(a.id)} · canje ${this._e(a.objeto?.id)} v${this._e(a.objeto?.version)}">#${this._e(String(a.id).slice(0, 8))}<br><span style="color:var(--text-secondary)">${this._e(this._fecha(a.pedidaEn))}</span></td>
        <td>${this._e(eq(k.equipo))}</td><td>${this._e(k.moneda)} ${this._e(k.valor)}</td>
        <td>${k.referencia ? `USD ${this._e(k.referencia.valor)} (${this._e(k.referencia.fecha)})` : '—'}</td>
        <td>${this._e(k.porcentaje)} % (umbral ${this._e(k.umbral)} %)</td><td>${this._e(a.pedidaPor)}</td>
        <td style="text-align:right;white-space:nowrap"><button class="btn btn-sm btn-primary" onclick="PanelMM.resolver(${i},'aprobar')">Aprobar</button>
          <button class="btn btn-sm" style="color:var(--red)" onclick="PanelMM.resolver(${i},'rechazar')">Rechazar</button></td>
      </tr>`; }).join('')}</table>
      ${this._siguiente ? '<div style="text-align:center;margin-top:8px"><button class="btn btn-sm" onclick="PanelMM.masAutorizaciones()">Ver más</button></div>' : ''}`;
  },

  _fecha(iso) { return iso ? new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''; },

  async guardarCanje() {
    const c = this._cfgCanje;
    if (!c) return;
    const umbral = Number(document.getElementById('mm-k-umbral')?.value), dias = Number(document.getElementById('mm-k-dias')?.value);
    if (!Number.isInteger(umbral) || umbral < 1 || umbral > 100 || !Number.isInteger(dias) || dias < 1 || dias > 3650) { toast('⚠ El umbral va de 1 a 100 % y la antigüedad, de 1 a 3650 días (números enteros).'); return; }
    if (umbral === c.umbralPorcentaje && dias === c.diasReferencia) { toast('No hay cambios.'); return; }
    if (!confirm(`¿Cambiar el Plan Canje a ${umbral} % y ${dias} días? Los pedidos y autorizaciones de canjes todavía no usados se anulan y hay que volver a guardar esos canjes.`)) return;
    const { error } = await supa.rpc('canje_configuracion_cambiar', { p_marca: 'im', p_umbral: umbral, p_dias: dias, p_version_base: c.version });
    if (error) toast(`⚠ No se guardó: ${this._motivo(error)}`); else toast('Plan Canje actualizado. Queda en el historial.');
    this.cargarCanje();
  },

  async resolver(i, decision) {
    const a = (this._autorizaciones || [])[i];
    if (!a || !['aprobar', 'rechazar'].includes(decision)) return;
    // Se manda la versión y la huella de lo que se ve: si el canje o la configuración cambiaron, la base no resuelve nada.
    let nota = null;
    const quien = `pedido #${String(a.id).slice(0, 8)} de ${a.pedidaPor || '—'} (${this._fecha(a.pedidaEn)})`;
    if (decision === 'rechazar') { nota = prompt(`Rechazar el ${quien}. Motivo (opcional). Cancelar no rechaza nada:`, ''); if (nota === null) return; }
    else if (!confirm(`¿Aprobar el ${quien} con estas condiciones?`)) return;
    const { data, error: errRpc } = await supa.rpc('autorizacion_resolver_web', { p_autorizacion_id: a.id, p_objeto_version: a.objeto?.version, p_huella: a.huella, p_decision: decision, p_nota: nota ? String(nota).slice(0, 500) : null });
    // Un pedido que quedó anulado (presupuesto vencido) vuelve como dato { ok:false, codigo }, no como excepción.
    const error = errRpc || (data && data.ok === false ? { message: String(data.codigo || '') } : null);
    if (error) toast(`⚠ No se resolvió: ${this._motivo(error)}`); else toast(decision === 'aprobar' ? 'Canje aprobado.' : 'Canje rechazado.');
    this.cargarCanje();
  },

  async cargarRubros() {
    const host = document.getElementById('mm-rubros');
    if (!host) return;
    const { data, error } = await supa.rpc('rubros_marca_listar');
    if (error) { host.innerHTML = `<div class="empty-state"><i class="ti ti-lock"></i>${this._e(this._motivo(error))}</div>`; return; }
    host.innerHTML = `<table style="width:100%;font-size:12px;border-collapse:collapse">
      <tr style="text-align:left;color:var(--text-secondary)"><th>Rubro</th><th>Marca</th><th>Presupuestable</th><th></th></tr>
      ${(data || []).map((r) => `<tr style="border-top:1px solid var(--border)">
        <td style="padding:6px 0">${this._e(r.rubro)}${r.rubro === 'herramienta' ? ' <span class="badge b-gray">uso interno</span>' : ''}</td>
        <td><select id="mm-r-marca-${this._e(r.rubro)}" style="font-size:12px">${[['', 'Sin marca'], ['im', 'iPhone Mood'], ['parfum', 'IM Parfum']].map(([k, l]) => `<option value="${k}" ${(r.marca || '') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
        <td><input type="checkbox" id="mm-r-pres-${this._e(r.rubro)}" ${r.presupuestable ? 'checked' : ''} ${r.rubro === 'iphone' ? '' : 'disabled title="En 0.3.0 solo se presupuesta iphone"'}></td>
        <td style="text-align:right"><button class="btn btn-sm" onclick="PanelMM.guardarRubro('${this._e(r.rubro)}')">Guardar</button></td>
      </tr>`).join('')}</table>`;
  },

  async guardarRubro(rubro) {
    const marca = document.getElementById(`mm-r-marca-${rubro}`)?.value || null;
    const pres = !!document.getElementById(`mm-r-pres-${rubro}`)?.checked;
    const { error } = await supa.rpc('rubro_marca_guardar', { p_rubro: rubro, p_marca: marca, p_presupuestable: pres, p_vendible: false });
    if (error) { toast(`⚠ No se guardó el rubro: ${this._motivo(error)}`); }
    else toast(`Rubro ${rubro} guardado.`);
    this.cargarRubros();
  },

  cambiarMarca(marca) {
    if (!this.MARCAS[marca]) return;
    this.marca = marca;
    // La tabla de la marca anterior se saca YA: mientras carga la nueva no queda ningún botón que actúe sobre la otra.
    const host = document.getElementById('mm-costos');
    if (host) host.innerHTML = '<div class="empty-state"><i class="ti ti-loader-2"></i>Cargando…</div>';
    this.cargarCostos();
  },

  async cargarCostos() {
    const host = document.getElementById('mm-costos');
    if (!host) return;
    const marca = this.marca, n = ++this._pedidoCostos;
    const { data, error } = await supa.rpc('mm_costos_conceptos_listar', { p_marca: marca });
    if (n !== this._pedidoCostos || marca !== this.marca) return;   // llegó tarde: ya se pidió otra cosa
    if (error) { host.innerHTML = `<div class="empty-state"><i class="ti ti-lock"></i>${this._e(this._motivo(error))}</div>`; return; }
    if (!data || !data.length) { host.innerHTML = '<div class="empty-state"><i class="ti ti-receipt-off"></i>Todavía no hay costos cargados: la rentabilidad sale incompleta (nunca se inventan).</div>'; return; }
    const valor = (c) => (c.tipo === 'porcentaje' ? `${c.valor} %` : c.tipo === 'fijo_usd' ? `USD ${c.valor}` : 'No corresponde');
    host.innerHTML = `<table style="width:100%;font-size:12px;border-collapse:collapse">
      <tr style="text-align:left;color:var(--text-secondary)"><th>Concepto</th><th>Forma de pago</th><th>Cuotas</th><th>Valor</th><th>Incluye</th><th>Cargado por</th><th></th></tr>
      ${data.map((c) => `<tr style="border-top:1px solid var(--border)">
        <td style="padding:6px 0">${this._e(this.CONCEPTOS[c.concepto] || c.concepto)}</td><td>${this._e(this.METODOS[c.metodo] || c.metodo)}</td>
        <td>${c.cuotas == null ? 'Cualquiera' : this._e(c.cuotas)}</td><td>${this._e(valor(c))}</td>
        <td>${this._e((c.incluye || []).map((k) => this.CONCEPTOS[k] || k).join(', ') || '—')}</td>
        <td>${this._e(c.actualizadoPor)}</td>
        <td style="text-align:right"><button class="btn btn-sm" style="color:var(--red)" onclick="PanelMM.borrarCosto('${this._e(marca)}','${this._e(c.concepto)}','${this._e(c.metodo)}',${c.cuotas == null ? 'null' : Number(c.cuotas)})">Quitar</button></td>
      </tr>`).join('')}</table>`;
  },

  async guardarCosto() {
    const val = (id) => document.getElementById(id)?.value;
    const tipo = val('mm-c-tipo');
    const texto = String(val('mm-c-valor') ?? '').trim();
    const valor = tipo === 'no_corresponde' ? null : (texto === '' ? NaN : Number(texto));
    if (tipo !== 'no_corresponde' && !Number.isFinite(valor)) { toast('⚠ Falta el valor (un porcentaje o un monto en USD).'); return; }
    const cuotas = val('mm-c-cuotas') ? Number(val('mm-c-cuotas')) : null;
    const incluye = [...document.querySelectorAll('.mm-c-incluye:checked')].map((x) => x.value);
    const { error } = await supa.rpc('mm_costo_concepto_guardar', {
      p_marca: this.marca, p_concepto: val('mm-c-concepto'), p_metodo: val('mm-c-metodo'), p_cuotas: cuotas,
      p_tipo: tipo, p_valor: valor, p_incluye: incluye, p_detalle: String(val('mm-c-detalle') || '').slice(0, 300),
    });
    if (error) { toast(`⚠ No se guardó el concepto: ${this._motivo(error)}`); return; }
    toast('Concepto guardado. Queda en el historial.');
    this.cargarCostos();
  },

  async borrarCosto(marca, concepto, metodo, cuotas) {
    // La marca viaja con la fila (revisión de Codex): nunca se toma la que esté elegida en ese momento.
    if (!this.MARCAS[marca]) return;
    if (!confirm('¿Quitar este concepto? La rentabilidad lo va a mostrar como "falta" hasta que se cargue de nuevo. Queda en el historial.')) return;
    const { error } = await supa.rpc('mm_costo_concepto_guardar', {
      p_marca: marca, p_concepto: concepto, p_metodo: metodo, p_cuotas: cuotas, p_tipo: null, p_valor: null, p_incluye: [], p_detalle: '',
    });
    if (error) { toast(`⚠ No se quitó: ${this._motivo(error)}`); return; }
    this.cargarCostos();
  },
};

window.PanelMM = PanelMM;

// Pantalla «Tiendanube» (pestaña de Mercado Libre): lista los productos de la tienda (imparfum.com) y los vincula con el stock del CRM.
// FASE 1 · SOLO LECTURA: no escribe nada en Tiendanube. Móvil primero: lista de una columna, campos de 16 px y botones de 44 px.
//
//  · Los productos de Tiendanube se LEEN con el servidor (/api/tiendanube/sincronizar, con el token de la tienda que nunca llega acá) y se
//    guardan en tn_publicaciones (script 42). Esta pantalla lee esa tabla (RLS) y vincula/desvincula con las funciones de la base.
//  · Nunca se vincula solo: las sugerencias (mismo nombre y mismos ml) se muestran, la persona elige y confirma.
//  · Un producto «a pedido» SÍ se puede vincular (en Tiendanube se publica sin límite); uno con IMEI (celulares…) no.
//  · Todo texto que viene de Tiendanube o del stock se escapa antes de pintarse.
//  · Reutiliza de MeliVincular solo las ayudas de texto (normalizar, ml, palabras); si no están, simplemente no hay sugerencias.

const Tiendanube = {
  _pubs: [], _stock: [], _combos: {}, _sinCombos: false, _tienda: null, _sondaRes: null,
  _cargado: false, _cargando: false, _ocupado: false, _error: null, _msg: null, _progreso: null,
  _reanudar: null,       // página desde la que sigue una sincronización que quedó incompleta
  _desactualizado: false, // la última recarga falló: lo que se ve puede estar viejo (no se deja vincular hasta recargar bien)
  _sel: null,            // variante_id en edición (se identifica por id, NUNCA por posición)
  _elegido: null,        // id del stock elegido en el panel
  _modo: 'simple',       // 'simple' (vincular a un producto) o 'combo' (armar la lista de componentes)
  _borrador: [],         // combo en armado: [{stock_id, cantidad}]
  _busca: '', _buscaLista: '', _rubro: 'perfumeria', _soloSin: false, _limite: 60,
  _timeoutMs: 30000,

  RUBROS: [['perfumeria', 'Perfumes'], ['decant', 'Decants'], ['combo', 'Combos'], ['otros', 'Otros rubros'], ['todos', 'Todos']],
  CATS_IMEI: ['iphone', 'android', 'mac', 'ipad'],
  ERRORES: {
    SIN_CONFIG: 'Falta configurar Tiendanube en el servidor (TN_ACCESS_TOKEN y TN_STORE_ID en Vercel).',
    SIN_PERMISO: 'Tiendanube no dejó leer los productos: revisá los permisos de la aplicación (Productos: lectura).',
    RESPUESTA_INESPERADA: 'Tiendanube respondió con un formato que no se reconoce. Avisá a quien mantiene el sistema.',
    RED: 'No se pudo hablar con Tiendanube. Probá de nuevo en un rato.', TIMEOUT: 'Tiendanube tardó demasiado. Probá de nuevo.',
    SIN_TIEMPO: 'Se agotó el tiempo de esta lectura. Tocá «Sincronizar productos» otra vez para seguir.',
    NO_AUTORIZADO: 'Tu sesión venció. Volvé a entrar al CRM.',
    VINCULO_CAMBIO_CONCURRENTE: 'Alguien cambió este vínculo mientras tanto. Se actualizó la lista: revisá y probá de nuevo.',
    VARIANTE_INEXISTENTE: 'Ese producto ya no figura en la lista. Sincronizá de nuevo.',
    STOCK_CON_IMEI: 'Ese producto lleva IMEI (celulares, tablets…): no se vincula a Tiendanube.',
    STOCK_INEXISTENTE: 'Ese producto ya no está disponible en el stock.',
    ES_COMBO: 'Ese producto es un combo: quitá el combo primero si querés vincularlo a un solo producto.',
    COMPONENTES_INVALIDOS: 'El combo tiene que tener entre 1 y 20 productos.',
    COMPONENTE_INVALIDO: 'Revisá las cantidades del combo (de 1 a 100 por producto).',
    COMPONENTE_REPETIDO: 'Un mismo producto no puede estar dos veces en el combo.',
  },

  _e(s) { return State.esc(s == null ? '' : String(s)); },
  _esVendible(s) {
    if (!s || s.estado_inventario === 'eliminado') return false;
    if (this.CATS_IMEI.includes(String(s.categoria || '').toLowerCase())) return false;
    return !(Array.isArray(s.imeis) && s.imeis.length > 0);
  },
  _enRubro(s, rubro) {
    const c = String(s.categoria || '').toLowerCase();
    if (rubro === 'todos') return true;
    if (rubro === 'otros') return !['perfumeria', 'decant', 'combo'].includes(c);
    return c === rubro;
  },
  _stockPorId(id) { return this._stock.find((s) => s.id === id) || null; },
  _pubPorVariante(v) { return this._pubs.find((p) => String(p.variante_id) === String(v)) || null; },
  _msgError(x) {
    const t = String((x && (x.codigo || x.message || x.error)) || x || '');
    const k = Object.keys(this.ERRORES).find((c) => t.includes(c));
    if (/tn_combo/i.test(t) && /42P01|PGRST205|PGRST202|does not exist|Could not find/i.test(t)) return 'Falta correr el script 43 (combos) en Supabase.';
    if (/42P01|PGRST205|does not exist|Could not find the table/i.test(t)) return 'Falta correr el script 42 de Tiendanube en Supabase.';
    if (/42501|no autorizado/i.test(t)) return this.ERRORES.NO_AUTORIZADO;
    return k ? this.ERRORES[k] : 'No se pudo completar. Probá de nuevo.';
  },

  // ── Ayudas de texto (de MeliVincular) ───────────────────────────────────────
  _normalizar(t) { return window.MeliVincular ? MeliVincular._normalizar(t) : String(t || '').toLowerCase(); },
  _sugerencias(texto) {
    const H = window.MeliVincular; if (!H) return [];
    const mlTn = H._ml(texto), pal = H._palabras(texto);
    if (pal.size === 0) return [];
    return this._stock.filter((s) => this._esVendible(s)).map((s) => {
      const mlS = H._ml(s.nombre);
      if (mlTn !== null && mlS !== mlTn) return null;                 // si Tiendanube trae tamaño, el producto TIENE que traer el mismo
      let puntos = 0; for (const w of H._palabras(s.nombre)) if (pal.has(w)) puntos++;
      if (mlTn !== null) puntos += 1;
      return puntos >= 2 ? { s, puntos } : null;
    }).filter(Boolean).sort((a, b) => b.puntos - a.puntos || String(a.s.nombre).localeCompare(String(b.s.nombre), 'es')).slice(0, 3).map((x) => x.s);
  },
  _rubroInicial(texto) {
    const t = this._normalizar(texto), H = window.MeliVincular;
    if (/\b(combo|set|kit|pack)\b/.test(t)) return 'combo';
    const ml = H ? H._ml(texto) : null;
    return (ml !== null && ml <= 20) ? 'decant' : 'perfumeria';
  },

  // ── Servidor y base ─────────────────────────────────────────────────────────
  async _token() { try { const { data } = await supa.auth.getSession(); return data?.session?.access_token || ''; } catch { return ''; } },
  async _api(accion, cuerpo) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const reloj = ctl ? setTimeout(() => ctl.abort(), this._timeoutMs) : null;
    try {
      const r = await fetch('/api/tiendanube/' + accion, { method: 'POST', headers: { 'x-crm-token': await this._token(), 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo || {}), ...(ctl ? { signal: ctl.signal } : {}) });
      let json = null; try { json = await r.json(); } catch { /* sin cuerpo */ }
      return { ok: r.ok, status: r.status, json };
    } catch { return { ok: false, status: 0, json: { codigo: 'RED' } }; } finally { if (reloj) clearTimeout(reloj); }
  },
  async _leerTodo(armar, tope = 5000) {
    const filas = []; let truncado = false;
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await armar().range(desde, desde + 999);
      if (error) throw error;
      filas.push(...(data || []));
      if (!data || data.length < 1000) break;
      if (filas.length >= tope) { truncado = true; break; }
    }
    return { filas, truncado };
  },

  async entrar() { if (!this._cargado) await this.cargar(); else this.pintar(); },
  async cargar() {
    if (this._cargando) { this._recargar = true; return this._promesaCarga; }   // se pidió otra mientras cargaba: se repite al terminar
    this._promesaCarga = (async () => { do { this._recargar = false; await this._cargarUna(); } while (this._recargar); })();
    return this._promesaCarga;
  },
  async _cargarUna() {
    this._cargando = true; this._error = null; this.pintar();
    try {
      // Se lee TODO a variables sueltas y recién si todo salió bien se reemplaza junto: nunca queda una mezcla de datos nuevos y viejos.
      const t = await supa.from('tn_tiendas').select('store_id,nombre,activa,ultimo_ok,ultimo_error').order('store_id').limit(5);
      if (t.error) throw t.error;
      const pubs = (await this._leerTodo(() => supa.from('tn_publicaciones').select('id,store_id,producto_id,variante_id,sku,titulo,titulo_variante,cantidad_tn,precio_tn,publicado,stock_id,version,leido_en').order('titulo').order('id'))).filas;
      const stock = (await this._leerTodo(() => supa.from('stock').select('id,nombre,categoria,cantidad,estado_inventario,a_pedido,imeis').neq('estado_inventario', 'eliminado').order('id'))).filas;
      // Combos (script 43). Si todavía no se corrió, la pantalla sigue funcionando sin combos (no se rompe).
      let combos = {}, sinCombos = false;
      try {
        const c = await this._leerTodo(() => supa.from('tn_combo_componentes').select('id,store_id,variante_id,stock_id,cantidad').order('id'));
        for (const f of c.filas) (combos[String(f.variante_id)] = combos[String(f.variante_id)] || []).push({ stock_id: f.stock_id, cantidad: Number(f.cantidad) });
      } catch (ec) { if (/42P01|PGRST205|does not exist|Could not find the table/i.test(String((ec && (ec.code || ec.message)) || ec))) sinCombos = true; else throw ec; }
      this._tienda = (t.data || [])[0] || null; this._pubs = pubs; this._stock = stock; this._combos = combos; this._sinCombos = sinCombos; this._cargado = true; this._desactualizado = false;
    } catch (e) { this._error = this._msgError(e); if (this._cargado) this._desactualizado = true; } finally { this._cargando = false; this.pintar(); }
  },

  // ── Acciones ────────────────────────────────────────────────────────────────
  async sondear() {
    if (this._ocupado) return;
    this._ocupado = true; this._msg = null; this._sondaRes = null; this.pintar();
    try {
      const r = await this._api('sonda');
      const valida = r.ok && r.json && r.json.permisos && typeof r.json.permisos === 'object' && Array.isArray(r.json.pasos) && r.json.pasos.every((x) => x && typeof x === 'object' && typeof x.paso === 'string');
      if (valida) this._sondaRes = r.json; else this._msg = { ok: false, texto: this._msgError(r.status === 401 ? { codigo: 'NO_AUTORIZADO' } : (r.ok ? { codigo: 'RESPUESTA_INESPERADA' } : (r.json || { codigo: 'RED' }))) };
    } catch { this._msg = { ok: false, texto: this.ERRORES.RED }; } finally { this._ocupado = false; this.pintar(); }
  },
  async sincronizar() {
    if (this._ocupado) return;
    this._ocupado = true; this._msg = null; this._progreso = 'Leyendo productos de Tiendanube…'; this.pintar();
    let pagina = this._reanudar || 1, total = 0, completo = false, fallo = null, sinAvance = 0;   // si la vez anterior quedó incompleta, sigue desde esa página
    try {
      for (let vuelta = 0; vuelta < 60 && !completo; vuelta++) {
        const r = await this._api('sincronizar', { pagina });
        if (!r.ok || !r.json || r.json.ok !== true) { fallo = this._msgError(r.status === 401 ? { codigo: 'NO_AUTORIZADO' } : (r.json || { codigo: 'RED' })); break; }
        total += r.json.variantes_leidas || 0; completo = r.json.completo === true;
        this._progreso = `Leídos ${total} productos…`; this.pintar();
        // La página siguiente se VALIDA una sola vez: tiene que ser un número entero que AVANCE respecto de la de esta vuelta. Todo lo demás (menor, igual,
        // texto, decimal, ausente) cuenta como «sin avance» y NUNCA se usa ni para pedir la próxima página ni para guardar dónde reanudar.
        const sig = Number.isInteger(r.json.siguiente_pagina) && r.json.siguiente_pagina > pagina ? r.json.siguiente_pagina : null;
        if (completo) { this._reanudar = null; break; }
        if (sig !== null && sig > (this._reanudar || 0)) this._reanudar = sig;
        if (sig === null && !r.json.corte) { fallo = this.ERRORES.RESPUESTA_INESPERADA; break; }
        sinAvance = sig !== null ? 0 : sinAvance + 1;
        if (sinAvance >= 3) break;                                                            // el servidor repite el corte sin avanzar: se frena
        if (r.json.corte === 'limite') await new Promise((ok) => setTimeout(ok, 4000));   // Tiendanube pidió frenar: se espera y se sigue
        if (sig !== null) pagina = sig;
      }
    } catch { fallo = this.ERRORES.RED; } finally { this._progreso = null; }
    if (fallo) this._reanudar = null;     // ante un ERROR (sesión vencida, red, respuesta rara) se reinicia desde la página 1: solo una lectura INCOMPLETA sin error conserva dónde seguir
    // Solo se dice «Listo» si la lectura llegó hasta la última página; si no, se avisa que quedó incompleta y se puede seguir.
    this._msg = fallo ? { ok: false, texto: fallo + (total ? ` (se alcanzaron a leer ${total}).` : '') }
      : (completo ? { ok: true, texto: `Listo: se leyeron ${total} productos de Tiendanube.` }
        : { ok: false, texto: `La lectura quedó INCOMPLETA (se leyeron ${total} productos). Tocá «Sincronizar productos» otra vez: sigue desde la página ${this._reanudar || pagina}.` });
    try { await this.cargar(); } finally { this._ocupado = false; this.pintar(); }       // recién con los datos nuevos cargados se vuelve a permitir actuar
  },
  _bloqueaViejo() { if (!this._desactualizado) return false; this._msg = { ok: false, texto: 'No se pudieron actualizar los datos: lo que ves puede estar viejo. Tocá «Reintentar» antes de vincular.' }; this.pintar(); return true; },
  vincular(variante) {
    if (this._ocupado || this._bloqueaViejo()) return;
    const p = this._pubPorVariante(variante); if (!p) return;
    this._sel = String(variante); this._modo = 'simple'; this._borrador = []; this._elegido = null; this._busca = ''; this._rubro = this._rubroInicial(`${p.titulo || ''} ${p.titulo_variante || ''}`); this.pintar();
  },
  cancelar() { if (this._ocupado) return; this._sel = null; this._elegido = null; this._borrador = []; this._modo = 'simple'; this.pintar(); },
  elegir(id) {
    if (this._ocupado || !this._sel) return;
    if (this._modo === 'combo') { if (!this._borrador.some((c) => c.stock_id === id)) this._borrador.push({ stock_id: id, cantidad: 1 }); this._pintarPanel(); return; }   // en un combo, tocar un producto lo AGREGA (una sola vez)
    this._elegido = id; this._pintarPanel();
  },
  // ── Combos ──
  _componentes(variante) { return this._combos[String(variante)] || []; },
  _alcanza(comps) {   // cuántos combos se pueden armar con el stock de hoy (null = sin límite: todos los componentes son «a pedido»)
    let min = null;
    for (const c of comps) { const st = this._stockPorId(c.stock_id); if (st && st.a_pedido) continue; const n = st ? Math.floor((Number(st.cantidad) || 0) / c.cantidad) : 0; min = min === null ? n : Math.min(min, n); }
    return min;
  },
  armarCombo(variante) {
    if (this._ocupado || this._bloqueaViejo() || this._sinCombos) return;
    const p = this._pubPorVariante(variante); if (!p) return;
    this._sel = String(variante); this._modo = 'combo'; this._elegido = null; this._busca = ''; this._rubro = 'decant';
    this._borrador = this._componentes(variante).map((c) => ({ stock_id: c.stock_id, cantidad: c.cantidad })); this.pintar();
  },
  quitarDelBorrador(id) { if (this._ocupado) return; this._borrador = this._borrador.filter((c) => c.stock_id !== id); this._pintarPanel(); },
  cantidadBorrador(id, v) {
    const c = this._borrador.find((x) => x.stock_id === id); if (!c) return;
    const n = parseInt(String(v).replace(/[^0-9]/g, ''), 10);
    c.cantidad = Number.isInteger(n) ? Math.max(1, Math.min(100, n)) : 1; this._pintarPanel();
  },
  async guardarCombo() {
    if (this._ocupado || !this._sel || this._modo !== 'combo' || this._bloqueaViejo()) return;
    const p = this._pubPorVariante(this._sel); if (!p || !this._borrador.length) return;
    this._ocupado = true; this.pintar();
    try {
      const { error } = await supa.rpc('tn_combo_guardar', { p_store_id: Number(p.store_id), p_variante_id: Number(p.variante_id), p_componentes: this._borrador.map((c) => ({ stock_id: c.stock_id, cantidad: c.cantidad })), p_version_esperada: p.version });
      if (error) this._msg = { ok: false, texto: this._msgError(error) };
      else { this._msg = { ok: true, texto: `Combo guardado: «${p.titulo || 'producto'}» con ${this._borrador.length} producto${this._borrador.length === 1 ? '' : 's'}.` }; this._sel = null; this._borrador = []; this._modo = 'simple'; }
    } catch (e) { this._msg = { ok: false, texto: this._msgError(e) }; }
    try { await this.cargar(); } finally { this._ocupado = false; this.pintar(); }
  },
  async quitarCombo(variante) {
    if (this._ocupado || this._bloqueaViejo()) return;
    const p = this._pubPorVariante(variante); if (!p || !this._componentes(variante).length) return;
    if (!confirm(`¿Quitar el combo «${p.titulo || 'producto'}»? Las ventas de ese producto en Tiendanube no van a descontar stock hasta que lo vincules o armes de nuevo.`)) return;
    this._ocupado = true; this.pintar();
    try {
      const { error } = await supa.rpc('tn_combo_quitar', { p_store_id: Number(p.store_id), p_variante_id: Number(p.variante_id), p_version_esperada: p.version });
      this._msg = error ? { ok: false, texto: this._msgError(error) } : { ok: true, texto: 'Combo quitado.' };
    } catch (e) { this._msg = { ok: false, texto: this._msgError(e) }; }
    try { await this.cargar(); } finally { this._ocupado = false; this.pintar(); }
  },
  buscar(v) { this._busca = String(v || '').slice(0, 80); this._pintarPanel(); },
  rubro(r) { if (!this.RUBROS.some((x) => x[0] === r)) return; this._rubro = r; this._pintarPanel(); },
  buscarLista(v) { this._buscaLista = String(v || '').slice(0, 80); this._limite = 60; this.pintar(); const i = document.getElementById('tn-buscar'); if (i) { i.focus(); try { i.setSelectionRange(i.value.length, i.value.length); } catch { /* sin cursor */ } } },
  soloSin(v) { this._soloSin = !!v; this._limite = 60; this.pintar(); },
  verMas() { this._limite += 60; this.pintar(); },
  async confirmar() {
    if (this._ocupado || !this._sel || !this._elegido || this._bloqueaViejo()) return;
    const p = this._pubPorVariante(this._sel); if (!p) return;
    this._ocupado = true; this.pintar();
    try {
      const { error } = await supa.rpc('tn_publicacion_vincular', { p_store_id: Number(p.store_id), p_variante_id: Number(p.variante_id), p_stock_id: this._elegido, p_version_esperada: p.version });
      if (error) this._msg = { ok: false, texto: this._msgError(error) };
      else { const s = this._stockPorId(this._elegido); this._msg = { ok: true, texto: `Vinculado: «${p.titulo || 'producto'}» → ${s ? s.nombre : 'producto del stock'}.` }; this._sel = null; this._elegido = null; }
    } catch (e) { this._msg = { ok: false, texto: this._msgError(e) }; }
    try { await this.cargar(); } finally { this._ocupado = false; this.pintar(); }
  },
  async desvincular(variante) {
    if (this._ocupado || this._bloqueaViejo()) return;
    const p = this._pubPorVariante(variante); if (!p || !p.stock_id) return;
    if (!confirm(`¿Desvincular «${p.titulo || 'producto'}» del stock? Las ventas de ese producto en Tiendanube no van a descontar stock hasta que lo vincules de nuevo.`)) return;
    this._ocupado = true; this.pintar();
    try {
      const { error } = await supa.rpc('tn_publicacion_desvincular', { p_store_id: Number(p.store_id), p_variante_id: Number(p.variante_id), p_version_esperada: p.version });
      this._msg = error ? { ok: false, texto: this._msgError(error) } : { ok: true, texto: 'Producto desvinculado.' };
    } catch (e) { this._msg = { ok: false, texto: this._msgError(e) }; }
    try { await this.cargar(); } finally { this._ocupado = false; this.pintar(); }
  },

  // ── Pantalla ────────────────────────────────────────────────────────────────
  _candidatos() {
    const q = this._normalizar(this._busca).trim();
    return this._stock.filter((s) => this._esVendible(s) && this._enRubro(s, this._rubro)).filter((s) => !q || this._normalizar(s.nombre).includes(q))
      .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es')).slice(0, 40);
  },
  _opcionStock(s) {
    const e = (x) => this._e(x), marcado = this._modo === 'combo' ? this._borrador.some((c) => c.stock_id === s.id) : this._elegido === s.id, cant = Number(s.cantidad) || 0;
    const etiq = s.a_pedido ? '<span class="badge b-blue" style="margin-left:6px">a pedido</span>' : (cant <= 0 ? '<span class="badge b-amber" style="margin-left:6px">sin stock</span>' : `<span style="color:var(--text-secondary);margin-left:6px">${cant} u.</span>`);
    const otras = this._pubs.filter((p) => p.stock_id === s.id).length;
    const aviso = otras ? `<span class="badge b-blue" style="margin-left:6px" title="Ya está vinculado a otro producto de Tiendanube">en ${otras} de Tiendanube</span>` : '';
    return `<button type="button" class="btn" aria-pressed="${marcado}" data-stock="${e(s.id)}" onclick="Tiendanube.elegir(this.dataset.stock)"
      style="display:block;width:100%;text-align:left;padding:10px 12px;min-height:44px;border:1px solid ${marcado ? 'var(--accent, #0a84ff)' : 'var(--border)'};border-radius:8px;margin-bottom:6px;cursor:pointer;font-size:14px;white-space:normal">
      <b>${e(s.nombre)}</b> <span style="color:var(--text-secondary)">· ${e(s.categoria || '')}</span>${etiq}${aviso}</button>`;
  },
  _pintarPanel() {
    const el = document.getElementById('tn-candidatos'); if (!el || !this._sel) return;
    const p = this._pubPorVariante(this._sel);
    const sug = (p ? this._sugerencias(`${p.titulo || ''} ${p.titulo_variante || ''}`) : []).filter((x) => this._enRubro(x, this._rubro));
    const lista = this._candidatos();
    const filtros = document.getElementById('tn-filtros');
    if (filtros) {
      const q = this._normalizar(this._busca).trim();
      const base = this._stock.filter((x) => this._esVendible(x) && (!q || this._normalizar(x.nombre).includes(q)));
      filtros.innerHTML = this.RUBROS.map(([k, etq]) => { const on = this._rubro === k; return `<button type="button" class="btn btn-sm${on ? ' btn-primary' : ''}" style="min-height:44px" aria-pressed="${on}" onclick="Tiendanube.rubro('${k}')">${this._e(etq)} <span style="opacity:.7">${base.filter((x) => this._enRubro(x, k)).length}</span></button>`; }).join('');
    }
    el.innerHTML = `${sug.length ? `<div style="font-size:12px;color:var(--text-secondary);margin:6px 0 4px">Sugeridos (revisá antes de elegir)</div>${sug.map((s) => this._opcionStock(s)).join('')}` : ''}
      <div style="font-size:12px;color:var(--text-secondary);margin:8px 0 4px">${lista.length ? `Productos (${lista.length}${lista.length === 40 ? ', mostrando los primeros 40: escribí para acotar' : ''})` : 'No hay productos con ese filtro.'}</div>
      ${lista.map((s) => this._opcionStock(s)).join('')}`;
    const bor = document.getElementById('tn-borrador');
    if (bor) {
      const filas = this._borrador.map((c) => { const st = this._stockPorId(c.stock_id); return `<div style="display:flex;gap:8px;align-items:center;margin-bottom:6px"><div style="flex:1;font-size:14px"><b>${this._e(st ? st.nombre : 'producto que ya no está')}</b>${st && st.a_pedido ? ' <span class="badge b-blue">a pedido</span>' : (st ? ` <span style="color:var(--text-secondary)">· hay ${Number(st.cantidad) || 0}</span>` : '')}</div>
        <input type="text" inputmode="numeric" pattern="[0-9]*" value="${c.cantidad}" aria-label="Unidades por combo" data-stock="${this._e(c.stock_id)}" onchange="Tiendanube.cantidadBorrador(this.dataset.stock, this.value)" style="width:64px;font-size:16px;padding:8px;min-height:44px;text-align:center;border:1px solid var(--border);border-radius:8px">
        <button type="button" class="btn" style="min-height:44px" aria-label="Sacar del combo" data-stock="${this._e(c.stock_id)}" onclick="Tiendanube.quitarDelBorrador(this.dataset.stock)">✕</button></div>`; }).join('');
      const alc = this._alcanza(this._borrador), ok = this._borrador.every((c) => this._stockPorId(c.stock_id));
      bor.innerHTML = `<div style="font-size:12px;color:var(--text-secondary);margin:2px 0 6px">Productos del combo (tocá uno de abajo para agregarlo; el número son las unidades que lleva cada combo)</div>${filas || '<div style="font-size:13px;color:var(--text-secondary);margin-bottom:6px">Todavía no agregaste ninguno.</div>'}
        ${this._borrador.length ? `<div style="font-size:13px;margin-top:4px">${ok ? (alc === null ? 'Todos son «a pedido»: sin límite de stock.' : (alc > 0 ? `Con el stock de hoy alcanza para <b>${alc}</b> combo${alc === 1 ? '' : 's'}.` : '<span style="color:var(--red)">Con el stock de hoy no alcanza para ningún combo.</span>')) : '<span style="color:var(--red)">Hay un producto que ya no está en el stock: sacalo.</span>'}</div>` : ''}`;
    }
    const acc = document.getElementById('tn-accion'); const s = this._elegido ? this._stockPorId(this._elegido) : null;
    if (acc && this._modo === 'combo') { acc.innerHTML = this._borrador.length ? `<button class="btn btn-primary" style="min-height:44px" onclick="Tiendanube.guardarCombo()">Guardar combo (${this._borrador.length})</button>` : '<span style="font-size:13px;color:var(--text-secondary)">Agregá al menos un producto.</span>'; }
    else if (acc) acc.innerHTML = s ? `<button class="btn btn-primary" style="min-height:44px" onclick="Tiendanube.confirmar()">Vincular con «${this._e(s.nombre)}»</button>` : '<span style="font-size:13px;color:var(--text-secondary)">Elegí un producto de la lista.</span>';
  },
  pintar() {
    const root = document.getElementById('meli-tiendanube-root'); if (!root) return;
    root.innerHTML = this._vista(); this._pintarPanel();
  },
  _fmt(iso) { try { return new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }); } catch { return '—'; } },
  _vista() {
    const e = (x) => this._e(x);
    const titulo = '<h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:10px">Tiendanube · vincular productos con el stock</h3>';
    if (this._cargando && !this._cargado) return titulo + '<div class="card" style="font-size:14px">Cargando…</div>';
    if (this._error && !this._cargado) return titulo + `<div class="card" style="font-size:14px;color:var(--red)">${e(this._error)}</div><button class="btn" style="min-height:44px;margin-top:8px" onclick="Tiendanube.cargar()">Reintentar</button>`;
    const errRecarga = this._error ? `<div class="card" style="margin-bottom:10px;border-left:3px solid var(--red);font-size:14px;color:var(--red)">${e(this._error)} Los datos de abajo pueden estar desactualizados. <button class="btn" style="min-height:44px;margin-left:6px" onclick="Tiendanube.cargar()">Reintentar</button></div>` : '';
    const t = this._tienda;
    const estadoTienda = t ? `Tienda ${e(t.store_id)} · ${t.ultimo_ok ? 'última lectura ' + e(this._fmt(t.ultimo_ok)) : 'todavía sin leer'}${t.ultimo_error ? ` · <span style="color:var(--red)">último error: ${e(t.ultimo_error)}</span>` : ''}` : 'Todavía no se leyeron productos: tocá «Sincronizar productos».';
    const s = this._sondaRes;
    const marca = (b) => b ? '✅' : '❌';
    const sonda = s ? `<div style="font-size:13px;margin-top:8px;line-height:1.7">${marca(s.permisos.token_valido)} Conexión válida · ${marca((s.pasos.find((x) => x.paso === 'tienda') || {}).tienda_coincide)} Es la tienda correcta · ${marca(s.permisos.productos_lectura)} Productos (lectura) · ${marca(s.permisos.ordenes_lectura)} Órdenes (lectura) · ${marca(s.permisos.webhooks_lectura)} Avisos (webhooks)</div>` : '';
    const msg = this._msg ? `<div class="card" style="margin:10px 0;border-left:3px solid ${this._msg.ok ? 'var(--green)' : 'var(--red)'};font-size:14px">${e(this._msg.texto)}</div>` : '';
    const prog = this._progreso ? `<div style="font-size:13px;color:var(--text-secondary);margin-top:8px">${e(this._progreso)}</div>` : '';
    const cab = `<div class="card" style="margin-bottom:10px"><div style="font-size:13px;color:var(--text-secondary)">${estadoTienda}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <button class="btn btn-primary" style="min-height:44px" ${this._ocupado ? 'disabled' : ''} onclick="Tiendanube.sincronizar()"><i class="ti ti-refresh"></i> Sincronizar productos</button>
        <button class="btn" style="min-height:44px" ${this._ocupado ? 'disabled' : ''} onclick="Tiendanube.sondear()"><i class="ti ti-plug-connected"></i> Probar conexión</button></div>${prog}${sonda}</div>`;

    const q = this._normalizar(this._buscaLista).trim();
    const todas = this._pubs;
    const sinVincular = todas.filter((p) => !p.stock_id && !this._componentes(p.variante_id).length).length;
    const lista = todas.filter((p) => (!this._soloSin || (!p.stock_id && !this._componentes(p.variante_id).length)) && (!q || this._normalizar(`${p.titulo || ''} ${p.titulo_variante || ''} ${p.sku || ''}`).includes(q)));
    const visibles = lista.slice(0, this._limite);
    const barra = `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
      <input type="search" id="tn-buscar" value="${e(this._buscaLista)}" placeholder="Buscar producto o código" autocomplete="off" oninput="Tiendanube.buscarLista(this.value)"
        style="flex:1;min-width:200px;font-size:16px;padding:10px 12px;min-height:44px;border:1px solid var(--border-strong);border-radius:8px">
      <label style="font-size:14px;display:flex;align-items:center;gap:6px;min-height:44px"><input type="checkbox" ${this._soloSin ? 'checked' : ''} onchange="Tiendanube.soloSin(this.checked)"> Solo sin vincular (${sinVincular})</label></div>`;
    const tarjetas = visibles.map((p) => {
      const st = p.stock_id ? this._stockPorId(p.stock_id) : null;
      const comps = this._componentes(p.variante_id), esCombo = comps.length > 0;
      const alc = esCombo ? this._alcanza(comps) : null;
      const detCombo = esCombo ? `<div style="font-size:13px;margin-top:6px;color:var(--text-secondary)">${comps.map((c) => { const x = this._stockPorId(c.stock_id); return `${c.cantidad} × ${e(x ? x.nombre : 'producto que ya no está')}`; }).join(' · ')}<br>${alc === null ? 'Sin límite de stock (todos «a pedido»).' : (alc > 0 ? `Alcanza para ${alc} combo${alc === 1 ? '' : 's'}.` : '<span style="color:var(--red)">No alcanza para ningún combo con el stock de hoy.</span>')}</div>` : '';
      const estado = esCombo ? '<span class="badge b-green">Combo</span>' : p.stock_id ? `<span class="badge b-green">Vinculado</span> <span style="font-size:13px">→ ${st ? e(st.nombre) : 'producto (no figura en la lista)'}</span>` : '<span class="badge b-amber">Sin vincular</span>';
      const oculto = p.publicado === false ? ' <span class="badge b-gray">oculto</span>' : '';
      const cant = p.cantidad_tn === null ? 'sin control de stock' : `${p.cantidad_tn} u. en Tiendanube`;
      const dat = `data-v="${e(p.variante_id)}"`;
      const dat0 = `data-v="${e(p.variante_id)}"`;
      const botones = esCombo
        ? `<button class="btn" style="min-height:44px" ${dat0} onclick="Tiendanube.armarCombo(this.dataset.v)">Editar combo</button><button class="btn" style="min-height:44px" ${dat0} onclick="Tiendanube.quitarCombo(this.dataset.v)">Quitar combo</button>`
        : p.stock_id
        ? `<button class="btn" style="min-height:44px" ${dat} onclick="Tiendanube.vincular(this.dataset.v)">Cambiar</button><button class="btn" style="min-height:44px" ${dat} onclick="Tiendanube.desvincular(this.dataset.v)">Desvincular</button>`
        : `<button class="btn btn-primary" style="min-height:44px" ${dat} onclick="Tiendanube.vincular(this.dataset.v)">Vincular</button>${this._sinCombos ? '' : `<button class="btn" style="min-height:44px" ${dat} onclick="Tiendanube.armarCombo(this.dataset.v)">Armar combo</button>`}`;
      const panel = this._sel === String(p.variante_id) ? `<div style="margin-top:10px;padding:12px;border:1px solid var(--border-strong, var(--border));border-radius:10px">
          <div style="font-size:14px;font-weight:600;margin-bottom:6px">${this._modo === 'combo' ? 'Armá el combo' : 'Elegí el producto del stock para'} «${e(p.titulo || '')}»${p.titulo_variante ? ' · ' + e(p.titulo_variante) : ''}</div>
          ${this._modo === 'combo' ? '<div id="tn-borrador" style="margin-bottom:10px;padding:10px;border:1px dashed var(--border-strong, var(--border));border-radius:8px"></div>' : ''}
          <input type="search" placeholder="Buscar por nombre…" value="${e(this._busca)}" oninput="Tiendanube.buscar(this.value)" style="width:100%;font-size:16px;padding:10px 12px;min-height:44px;border:1px solid var(--border);border-radius:8px">
          <div id="tn-filtros" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px"></div>
          <div id="tn-candidatos" style="max-height:300px;overflow-y:auto;margin-top:8px"></div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px"><span id="tn-accion"></span><button class="btn" style="min-height:44px" onclick="Tiendanube.cancelar()">Cancelar</button></div></div>` : '';
      return `<div class="card" style="margin-bottom:8px"><div style="font-size:15px;font-weight:600">${e(p.titulo || '(sin nombre)')}${p.titulo_variante ? ` <span style="font-weight:400;color:var(--text-secondary)">· ${e(p.titulo_variante)}</span>` : ''}${oculto}</div>
        <div style="font-size:12.5px;color:var(--text-secondary)">${p.sku ? 'Código ' + e(p.sku) + ' · ' : ''}${p.precio_tn !== null && p.precio_tn !== undefined ? '$' + e(p.precio_tn) + ' · ' : ''}${e(cant)}</div>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px"><div style="flex:1;min-width:200px">${estado}</div>${botones}</div>${detCombo}${panel}</div>`;
    }).join('');
    const vacio = !tarjetas ? `<div class="card" style="font-size:14px;color:var(--text-secondary)">${todas.length ? 'No hay productos con ese filtro.' : 'Todavía no hay productos. Tocá «Sincronizar productos».'}</div>` : '';
    const mas = lista.length > visibles.length ? `<button class="btn" style="min-height:44px" onclick="Tiendanube.verMas()">Ver más (${lista.length - visibles.length} más)</button>` : '';
    return titulo + errRecarga + cab + msg + barra + `<div style="${this._ocupado ? 'opacity:.6;pointer-events:none' : ''}">${tarjetas || vacio}</div>` + mas;
  },

  destroy() { /* nada que limpiar */ },
};

window.Tiendanube = Tiendanube;

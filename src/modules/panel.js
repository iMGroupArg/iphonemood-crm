const Panel = {
  activeTab: 'garantias',

  render() {
    const c = document.createElement('div');
    c.className = 'panel-shell';
    c.style.display = 'flex';
    c.style.flex = '1';
    c.style.overflow = 'hidden';
    c.innerHTML = `
      <div class="panel-nav-side" id="panel-nav" style="width:200px;min-width:200px;border-right:1px solid var(--border);background:var(--bg-secondary);padding:8px 0;flex-shrink:0"></div>
      <div style="flex:1;overflow-y:auto;padding:18px 22px;min-width:0;background:var(--bg-elevated)" id="panel-body"></div>
    `;
    setTimeout(() => { this.renderNav(); this.renderBody(); }, 0);
    return c;
  },

  renderNav() {
    const items = [
      ['cotizaciones', 'ti ti-currency-dollar', 'Cotizaciones'],
      ['formas-pago', 'ti ti-credit-card', 'Formas de pago'],
      ['garantias', 'ti ti-shield', 'Garantías'],
      ['categorias-gasto', 'ti ti-tag', 'Categorías gasto'],
      ['personas', 'ti ti-users', 'Cajas y personas'],
      ['usuarios', 'ti ti-lock', 'Usuarios y accesos'],
      ['landing', 'ti ti-world', 'Landing pública'],
      ['banner', 'ti ti-photo', 'Banner de ofertas'],
      ['ingresando', 'ti ti-truck-delivery', 'Ingresando'],
      ['financiacion', 'ti ti-percentage', 'Financiación'],
      ['mood-manager', 'ti ti-device-mobile', 'Mood Manager'],
      ['negocio', 'ti ti-building-store', 'Datos del negocio'],
      ['marca', 'ti ti-palette', 'Logo y tipografía'],
      ['exportar', 'ti ti-file-spreadsheet', 'Exportar todo'],
    ];
    document.getElementById('panel-nav').innerHTML = items.map(([k, ic, l]) =>
      `<div class="panel-nav-item" onclick="Panel.setTab('${k}')" style="display:flex;align-items:center;gap:9px;padding:8px 16px;cursor:pointer;font-size:12.5px;white-space:nowrap;color:${this.activeTab===k?'var(--blue)':'var(--text-secondary)'};border-left:2px solid ${this.activeTab===k?'var(--blue)':'transparent'};background:${this.activeTab===k?'var(--bg)':'transparent'};font-weight:${this.activeTab===k?'600':'400'}"><i class="${ic}"></i> ${l}</div>`
    ).join('');
  },
  setTab(t) { this.activeTab = t; this.renderNav(); this.renderBody(); },

  renderBody() {
    const body = document.getElementById('panel-body');
    if (this.activeTab === 'cotizaciones') body.innerHTML = this.cotizacionesView();
    else if (this.activeTab === 'formas-pago') { body.innerHTML = this.formasPagoView(); this.renderFormasPagoList(); }
    else if (this.activeTab === 'garantias') body.innerHTML = this.garantiasView();
    else if (this.activeTab === 'categorias-gasto') body.innerHTML = this.categoriasGastoView();
    else if (this.activeTab === 'personas') body.innerHTML = this.personasView();
    else if (this.activeTab === 'usuarios') { body.innerHTML = this.usuariosView(); this.cargarUsuarios(); }
    else if (this.activeTab === 'marca') { body.innerHTML = this.marcaView(); this._initMarcaPreview(); }
    else if (this.activeTab === 'landing') { body.innerHTML = this.landingView(); this.cargarLanding(); }
    else if (this.activeTab === 'financiacion') { body.innerHTML = this.financiacionView(); this.cargarFinanciacion(); }
    else if (this.activeTab === 'banner') { body.innerHTML = this.bannerView(); this.cargarBanner(); }
    else if (this.activeTab === 'ingresando') { body.innerHTML = this.ingresandoView(); this.cargarIngresando(); }
    else if (this.activeTab === 'exportar') body.innerHTML = this.exportarView();
    else if (this.activeTab === 'mood-manager' && window.PanelMM) { body.innerHTML = PanelMM.view(); PanelMM.cargar(); }
    else body.innerHTML = this.negocioView();
  },

/* ─── INGRESANDO ────────────────────────────────────────────────
     Equipos que todavía no están en stock pero ya vienen. Salen en su propia
     sección de la web, sin precio y con un botón para reservar.

     Cada entrada desaparece SOLA de la web en cuanto ese modelo aparece en el
     stock. Por eso el campo Modelo importa más que el nombre: es el que se
     compara. Si se dejara vacío, el aviso quedaría publicado para siempre y el
     día que llega el equipo la web estaría anunciando como "en camino" algo
     que ya se está vendiendo.
  ─────────────────────────────────────────────────────────────── */
  RUBROS_INGRESO: [['iphone','iPhone'],['mac','Mac'],['ipad','iPad'],['watch','Watch'],
                   ['android','Android'],['audio','Audio'],['accesorio','Accesorio'],['otro','Otro']],

  ingresandoView() {
    return `
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px">Equipos ingresando — landing pública</h3>
      <div style="background:var(--blue-light);border-radius:8px;padding:10px 12px;margin-bottom:14px;font-size:11.5px;color:var(--blue);line-height:1.5">
        <i class="ti ti-info-circle"></i> Aparecen en el catálogo como un producto más: con su <b>precio, su ficha y sus cuotas</b>,
        pero con la cinta <b>“Ingresando”</b> y un aviso de que todavía no llegó. El cliente los encuentra filtrando por Estado → Ingresando.
        <b>Cada uno se saca solo</b> cuando cargás ese modelo en el stock, así que no hay que acordarse de borrarlo.
        Para que eso funcione, el campo <b>Modelo</b> tiene que escribirse igual que en el stock (por ejemplo <i>iPhone 17 Pro</i>).
        Se saca solo cuando coincide <b>modelo + estado</b> (y la capacidad, si la cargaste): tener el mismo modelo usado
        <b>no</b> tapa el aviso del sellado que viene.
        Sin precio no se publica.
      </div>
      <div id="ing-body"></div>`;
  },

  async cargarIngresando() {
    this._ingresando = await DB.leerIngresando();
    this.renderIngresando();
  },

  _ingImgUrl(archivo) {
    const { SUPABASE_URL } = window.__APP_CONFIG__;
    return `${SUPABASE_URL}/storage/v1/render/image/public/products/${encodeURIComponent(archivo)}?width=240&resize=contain&quality=70`;
  },

  renderIngresando() {
    const cont = document.getElementById('ing-body');
    if (!cont) return;
    const lista = this._ingresando || [];
    const inp = 'width:100%;font-size:12px;padding:6px 9px;border:1px solid var(--border-strong);border-radius:7px';
    const lbl = 'font-size:10.5px;color:var(--text-secondary);font-weight:600;display:block;margin-bottom:3px';

    // Aviso en vivo: si ese mismo equipo ya está en el stock, en la web no se
    // muestra. Tiene que coincidir modelo, condición Y capacidad (si el aviso
    // la declara). Comparar solo el modelo estaba mal: tener un iPhone 16
    // usado tapaba el aviso del sellado que está por llegar, que es otro
    // producto y con otro precio.
    const norm = v => String(v || '').toLowerCase().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
    const condDe = est => {
      const t = String(est || '').toLowerCase();
      if (t.includes('sellado') || t.includes('sealed')) return 'sellado';
      if (t.includes('nuevo')) return 'nuevo';
      return 'usado';
    };
    const yaEnStock = (e) => {
      const clave = norm(e.modelo || e.nombre);
      if (!clave) return false;
      const c = condDe(e.estado_producto || 'Nuevo / Sellado');
      const sto = norm(e.storage);
      return (State.stock || []).some(p => {
        if ((p.estadoInventario || 'disponible') !== 'disponible' || State.getStock(p) <= 0) return false;
        const mismoModelo = norm(p.modelo) === clave || (!p.modelo && norm(p.nombre) === clave);
        if (!mismoModelo) return false;
        if (condDe(p.estadoProducto) !== c) return false;
        if (sto && norm(p.storage) !== sto) return false;
        return true;
      });
    };

    const filas = lista.map((e, i) => {
      const oculto = yaEnStock(e);
      return `
      <div class="card" style="margin-bottom:10px;display:flex;gap:12px;align-items:flex-start;${e.activo === false ? 'opacity:.5' : ''}">
        <div style="flex-shrink:0;width:110px">
          ${e.imagen
            ? `<img src="${this._ingImgUrl(e.imagen)}" alt="" style="width:100%;object-fit:contain;border-radius:8px;background:var(--bg-secondary);display:block">
               <div style="font-size:10px;text-align:center;margin-top:3px"><a href="#" onclick="Panel.quitarFotoIngreso(${i});return false" style="color:var(--red)">quitar foto</a></div>`
            : `<label class="btn" style="width:100%;justify-content:center;cursor:pointer;font-size:10.5px;padding:5px">
                 <input type="file" accept="image/*" style="display:none" onchange="Panel.subirFotoIngreso(this,${i})">
                 + Foto
               </label>
               <div style="font-size:9.5px;color:var(--text-secondary);text-align:center;margin-top:4px;line-height:1.3">Sin foto usa la del bucket por nombre</div>`}
        </div>
        <div style="flex:1;min-width:0">
          ${oculto ? `<div style="background:var(--green-light);color:var(--green);border-radius:7px;padding:6px 9px;margin-bottom:8px;font-size:11px;font-weight:600">
            ✓ Ya tenés este equipo en stock (mismo modelo, estado${e.storage ? ' y capacidad' : ''}) — en la web no se muestra.</div>` : ''}
          <div style="display:grid;grid-template-columns:1.4fr 1fr;gap:8px;margin-bottom:8px">
            <div><label style="${lbl}">Nombre que se ve *</label>
              <input type="text" value="${State.esc(e.nombre || '')}" placeholder="ej: iPhone 17 Pro 256GB"
                onchange="Panel._ingresando[${i}].nombre=this.value.trim();Panel.renderIngresando()" style="${inp}"></div>
            <div><label style="${lbl}">Modelo (igual que en stock) *</label>
              <input type="text" value="${State.esc(e.modelo || '')}" placeholder="iPhone 17 Pro"
                onchange="Panel._ingresando[${i}].modelo=this.value.trim();Panel.renderIngresando()" style="${inp}"></div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:8px;margin-bottom:8px">
            <div><label style="${lbl}">Precio U$D *</label>
              <input type="number" min="0" value="${e.precio_usd || ''}" placeholder="1360"
                onchange="Panel._ingresando[${i}].precio_usd=parseFloat(this.value)||0;Panel.renderIngresando()"
                style="${inp};font-weight:700"></div>
            <div><label style="${lbl}">Capacidad</label>
              <input type="text" value="${State.esc(e.storage || '')}" placeholder="256GB"
                onchange="Panel._ingresando[${i}].storage=this.value.trim();Panel.renderIngresando()" style="${inp}"></div>
            <div><label style="${lbl}">Color</label>
              <input type="text" value="${State.esc(e.color || '')}" placeholder="Titanio"
                onchange="Panel._ingresando[${i}].color=this.value.trim()" style="${inp}"></div>
            <div><label style="${lbl}">Rubro</label>
              <select onchange="Panel._ingresando[${i}].categoria=this.value" style="${inp}">
                ${this.RUBROS_INGRESO.map(r => `<option value="${r[0]}"${(e.categoria || 'iphone') === r[0] ? ' selected' : ''}>${r[1]}</option>`).join('')}
              </select></div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1.4fr;gap:8px;margin-bottom:8px">
            <div><label style="${lbl}">Estado</label>
              <select onchange="Panel._ingresando[${i}].estado_producto=this.value;Panel.renderIngresando()" style="${inp}">
                ${['Nuevo / Sellado','Excelente','Muy bueno','Bueno','Con detalles'].map(x =>
                  `<option${(e.estado_producto || 'Nuevo / Sellado') === x ? ' selected' : ''}>${x}</option>`).join('')}
              </select></div>
            <div><label style="${lbl}">Aclaración (opcional)</label>
              <input type="text" value="${State.esc(e.nota || '')}" placeholder="Llega esta semana"
                onchange="Panel._ingresando[${i}].nota=this.value.trim()" style="${inp}"></div>
          </div>
          ${!(Number(e.precio_usd) > 0) ? `<div style="background:var(--amber-light);color:var(--amber);border-radius:7px;padding:6px 9px;margin-bottom:8px;font-size:11px;font-weight:600">
            Sin precio en dólares este equipo NO se publica.</div>` : ''}
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <label style="display:flex;align-items:center;gap:5px;font-size:11.5px;cursor:pointer">
              <input type="checkbox" ${e.activo !== false ? 'checked' : ''}
                onchange="Panel._ingresando[${i}].activo=this.checked;Panel.renderIngresando()"> Visible
            </label>
            <button class="btn" style="font-size:11px;padding:4px 9px" onclick="Panel.moverIngreso(${i},-1)" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button class="btn" style="font-size:11px;padding:4px 9px" onclick="Panel.moverIngreso(${i},1)" ${i === lista.length - 1 ? 'disabled' : ''}>↓</button>
            <button class="btn" style="font-size:11px;padding:4px 9px;color:var(--red);margin-left:auto" onclick="Panel.quitarIngreso(${i})">Quitar</button>
          </div>
        </div>
      </div>`;
    }).join('');

    cont.innerHTML = `
      ${filas || `<div style="text-align:center;padding:30px;color:var(--text-secondary);font-size:13px">Todavía no cargaste ningún equipo en camino.</div>`}
      <button class="btn" style="width:100%;justify-content:center;margin-bottom:10px" onclick="Panel.agregarIngreso()">+ Agregar equipo</button>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="Panel.guardarIngresando()">✓ Guardar</button>`;
  },

  agregarIngreso() {
    this._ingresando = this._ingresando || [];
    this._ingresando.push({ nombre: '', modelo: '', storage: '', color: '', nota: '',
                           categoria: 'iphone', estado_producto: 'Nuevo / Sellado',
                           precio_usd: 0, imagen: null, activo: true });
    this.renderIngresando();
  },

  quitarIngreso(i) {
    if (!confirm('¿Quitar este equipo de la lista?')) return;
    this._ingresando.splice(i, 1);
    this.renderIngresando();
  },

  moverIngreso(i, d) {
    const j = i + d;
    if (j < 0 || j >= this._ingresando.length) return;
    [this._ingresando[i], this._ingresando[j]] = [this._ingresando[j], this._ingresando[i]];
    this.renderIngresando();
  },

  async subirFotoIngreso(input, i) {
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { toast('La imagen pesa más de 4 MB. Exportala más liviana.'); input.value = ''; return; }
    toast('Subiendo imagen…');
    const { nombre, error } = await DB.subirImagenIngreso(file);
    if (error) { toast('No se pudo subir la imagen.'); console.error(error); return; }
    this._ingresando[i].imagen = nombre;
    this.renderIngresando();
    toast('Imagen cargada. Acordate de guardar.');
  },

  quitarFotoIngreso(i) {
    this._ingresando[i].imagen = null;
    this.renderIngresando();
  },

  async guardarIngresando() {
    const lista = (this._ingresando || []).filter(e => (e.nombre || '').trim());
    const sinPrecio = lista.filter(e => !(Number(e.precio_usd) > 0));
    if (sinPrecio.length && !confirm(
      `${sinPrecio.length} equipo(s) no tienen precio en dólares. Esos NO se van a publicar. ¿Guardar igual?`)) return;
    const sinModelo = lista.filter(e => !(e.modelo || '').trim());
    if (sinModelo.length && !confirm(
      `${sinModelo.length} equipo(s) no tienen Modelo cargado. Sin eso NO van a desaparecer solos cuando entre el stock y vas a tener que borrarlos a mano. ¿Guardar igual?`)) return;
    const { error } = await DB.guardarIngresando(lista);
    if (error) { toast('No se pudo guardar.'); console.error(error); return; }
    this._ingresando = lista;
    this.renderIngresando();
    toast('Guardado. Ya se ve en la web.');
  },

  /* ─── BANNER DE OFERTAS ─────────────────────────────────────────
     Carrusel de imágenes arriba de la landing. Cada una puede llevar a algún
     lado: a un filtro del catálogo (?linea=17), a una ficha (?p=…) o a un
     link externo. Se guarda en configuracion.banner.
  ─────────────────────────────────────────────────────────────── */
  bannerView() {
    return `
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px">Banner de ofertas — landing pública</h3>
      <div style="background:var(--blue-light);border-radius:8px;padding:10px 12px;margin-bottom:14px;font-size:11.5px;color:var(--blue);line-height:1.5">
        <i class="ti ti-info-circle"></i> Las imágenes rotan solas arriba de la web. Para escritorio, <b>1600×600</b>.
        Para celular conviene subir una <b>versión aparte más cuadrada</b> (por ejemplo 1000×800): una imagen apaisada en un teléfono
        se ve diminuta, y ninguna medida arregla eso. Subila como JPG o PNG, <b>no SVG</b>.
        Sin ninguna imagen cargada, el banner no aparece y la web queda como está hoy.
      </div>
      <div id="banner-body"></div>`;
  },

  async cargarBanner() {
    this._banner = await DB.leerBanner();
    this.renderBanner();
  },

  _bannerImgUrl(archivo) {
    const { SUPABASE_URL } = window.__APP_CONFIG__;
    return `${SUPABASE_URL}/storage/v1/render/image/public/products/${encodeURIComponent(archivo)}?width=480&resize=contain&quality=70`;
  },

  renderBanner() {
    const cont = document.getElementById('banner-body');
    if (!cont) return;
    const lista = this._banner || [];
    const inp = 'width:100%;font-size:12px;padding:6px 9px;border:1px solid var(--border-strong);border-radius:7px';
    const lbl = 'font-size:10.5px;color:var(--text-secondary);font-weight:600;display:block;margin-bottom:3px';

    const filas = lista.map((sl, i) => `
      <div class="card" style="margin-bottom:10px;display:flex;gap:12px;align-items:flex-start;${sl.activo === false ? 'opacity:.5' : ''}">
        <div style="flex-shrink:0;width:150px">
          <img src="${this._bannerImgUrl(sl.archivo)}" alt=""
               style="width:100%;object-fit:contain;border-radius:8px;background:var(--bg-secondary);display:block">
          <div style="font-size:10px;color:var(--text-secondary);text-align:center;margin-top:3px">Escritorio</div>
          ${sl.archivo_movil ? `
            <img src="${this._bannerImgUrl(sl.archivo_movil)}" alt=""
                 style="width:100%;object-fit:contain;border-radius:8px;background:var(--bg-secondary);display:block;margin-top:6px">
            <div style="font-size:10px;color:var(--text-secondary);text-align:center;margin-top:3px">
              Celular · <a href="#" onclick="Panel.quitarBannerMovil(${i});return false" style="color:var(--red)">quitar</a>
            </div>` : `
            <label class="btn" style="width:100%;justify-content:center;cursor:pointer;font-size:10.5px;padding:5px;margin-top:6px">
              <input type="file" accept="image/*" style="display:none" onchange="Panel.subirBannerMovil(this,${i})">
              + Versión celular
            </label>`}
        </div>
        <div style="flex:1;min-width:0">
          ${/\.svg$/i.test(sl.archivo) ? `
            <div style="background:#FFF6E5;border:1px solid #F0D9A8;border-radius:8px;padding:8px 10px;margin-bottom:8px;font-size:11px;color:#7A5A12;line-height:1.45">
              <b>⚠ Es un SVG y se baja completo.</b> El achicado automático no funciona con SVG, así que el cliente descarga el archivo entero.
              Exportalo como <b>JPG o PNG</b> y volvé a subirlo: suele quedar 30 veces más liviano.
            </div>` : ''}
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">
            <div><label style="${lbl}">A dónde lleva (opcional)</label>
              <input type="text" value="${State.esc(sl.link || '')}" placeholder="?linea=17  ·  https://…"
                onchange="Panel._banner[${i}].link=this.value.trim();Panel.renderBanner()" style="${inp}"></div>
            <div><label style="${lbl}">Descripción (para lectores de pantalla)</label>
              <input type="text" value="${State.esc(sl.alt || '')}" placeholder="ej: 40% off en línea 17"
                onchange="Panel._banner[${i}].alt=this.value.trim()" style="${inp}"></div>
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <label style="display:flex;align-items:center;gap:5px;font-size:11.5px;cursor:pointer">
              <input type="checkbox" ${sl.activo !== false ? 'checked' : ''}
                onchange="Panel._banner[${i}].activo=this.checked;Panel.renderBanner()"> Visible
            </label>
            <button class="btn" style="font-size:11px;padding:4px 9px" onclick="Panel.moverBanner(${i},-1)" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button class="btn" style="font-size:11px;padding:4px 9px" onclick="Panel.moverBanner(${i},1)" ${i === lista.length - 1 ? 'disabled' : ''}>↓</button>
            <button class="btn" style="font-size:11px;padding:4px 9px;color:var(--red);margin-left:auto" onclick="Panel.quitarBanner(${i})">Quitar</button>
          </div>
          <div style="font-size:10px;color:var(--text-secondary);margin-top:6px">${State.esc(sl.archivo)}</div>
        </div>
      </div>`).join('');

    cont.innerHTML = `
      ${filas || `<div style="text-align:center;padding:30px;color:var(--text-secondary);font-size:13px">Todavía no cargaste ninguna imagen.</div>`}
      <label class="btn" style="width:100%;justify-content:center;cursor:pointer;margin-bottom:10px">
        <input type="file" accept="image/*" style="display:none" onchange="Panel.subirBanner(this)">
        + Agregar imagen
      </label>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="Panel.guardarBanner()">✓ Guardar banner</button>
      <div style="font-size:11px;color:var(--text-secondary);margin-top:10px;line-height:1.5">
        <b>A dónde lleva:</b> dejalo vacío y la imagen no será clickeable.
        Para llevar a una parte del catálogo usá el link que te queda arriba en el navegador cuando filtrás
        (por ejemplo <code>?linea=17</code>). También sirve un link externo completo.
      </div>`;
  },

  async subirBanner(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    // 4 MB es de sobra para un banner bien exportado y evita que una foto
    // sacada del celular sin comprimir haga lenta la portada.
    if (file.size > 4 * 1024 * 1024) { toast('La imagen pesa más de 4 MB. Exportala más liviana.'); input.value = ''; return; }
    toast('Subiendo imagen…');
    const { nombre, error } = await DB.subirImagenBanner(file);
    input.value = '';
    if (error) { toast('No se pudo subir la imagen.'); console.error(error); return; }
    this._banner = [...(this._banner || []), { archivo: nombre, link: '', alt: '', activo: true }];
    this.renderBanner();
    toast('Imagen agregada. Acordate de guardar.');
  },

  async subirBannerMovil(input, i) {
    const file = input.files && input.files[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { toast('La imagen pesa más de 4 MB. Exportala más liviana.'); input.value = ''; return; }
    toast('Subiendo imagen…');
    const { nombre, error } = await DB.subirImagenBanner(file);
    input.value = '';
    if (error) { toast('No se pudo subir la imagen.'); console.error(error); return; }
    this._banner[i].archivo_movil = nombre;
    this.renderBanner();
    toast('Versión celular agregada. Acordate de guardar.');
  },

  quitarBannerMovil(i) {
    delete this._banner[i].archivo_movil;
    this.renderBanner();
  },

  moverBanner(i, d) {
    const l = this._banner;
    const j = i + d;
    if (j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j], l[i]];
    this.renderBanner();
  },

  quitarBanner(i) {
    // Solo se saca de la lista. El archivo queda en el bucket a propósito:
    // borrarlo sería irreversible y con un clic de más se perdería la imagen.
    this._banner.splice(i, 1);
    this.renderBanner();
  },

  async guardarBanner() {
    const { error } = await DB.guardarBanner(this._banner || []);
    if (error) { toast('No se pudo guardar.'); console.error(error); return; }
    toast('Banner guardado. La landing lo toma al recargar.');
  },

  garantiasView() {
    const TIPO_LABEL = { nuevo: 'Equipos nuevos', usado: 'Equipos usados' };
    return `
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px">Categorías de garantía</h3>
      <p style="font-size:11px;color:var(--text-secondary);margin-bottom:12px">
        Marcá una categoría como "Equipos nuevos" o "Equipos usados" para que la garantía se asigne sola al vender, según la condición del producto en Stock. Una categoría sin tipo queda solo de referencia — no se asigna automático.
      </p>
      <div id="garantias-list">${State.garantias.map(g => `
        <div style="display:flex;align-items:center;gap:10px;background:var(--bg-elevated);border:1px solid var(--border);border-radius:10px;padding:12px 14px;margin-bottom:8px">
          <span style="width:12px;height:12px;border-radius:50%;background:${g.color}"></span>
          <div style="flex:1">
            <b style="font-size:13px">${g.nombre}</b>
            ${g.tipo ? `<span class="badge b-blue" style="margin-left:8px;font-size:10px">${TIPO_LABEL[g.tipo] || g.tipo}</span>` : ''}
          </div>
          <div style="font-size:18px;font-weight:600;color:var(--blue)">${g.dias}<span style="font-size:10px;color:var(--text-secondary);display:block;font-weight:400">días</span></div>
          <button class="btn btn-sm" onclick="Panel.editGarantia('${g.id}')">✏️</button>
          <button class="btn btn-sm" onclick="Panel.delGarantia('${g.id}')" style="color:var(--red)">🗑️</button>
        </div>`).join('')}</div>
      <button class="btn btn-primary" onclick="Panel.addGarantia()"><i class="ti ti-plus"></i> Nueva categoría</button>

      <!-- Condiciones de garantía para el recibo -->
      <div style="margin-top:24px;border-top:1px solid var(--border);padding-top:18px">
        <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:6px">Condiciones de garantía en el recibo</h3>
        <p style="font-size:11px;color:var(--text-secondary);margin-bottom:10px">Este texto aparece en la sección "Términos y condiciones" de cada recibo generado. Usalo para agregar tu descargo de responsabilidad como marca.</p>
        <textarea id="panel-condiciones-garantia" rows="6" style="width:100%;font-size:12.5px;padding:10px 12px;border:1px solid var(--border-strong);border-radius:10px;color:var(--text);background:var(--bg-secondary);resize:vertical;font-family:inherit">${State.condicionesGarantia}</textarea>
        <div style="display:flex;justify-content:flex-end;margin-top:8px">
          <button class="btn btn-primary" onclick="Panel.guardarCondicionesGarantia()"><i class="ti ti-device-floppy"></i> Guardar condiciones</button>
        </div>
      </div>
    `;
  },
  guardarCondicionesGarantia() {
    const txt = document.getElementById('panel-condiciones-garantia')?.value || '';
    State.condicionesGarantia = txt;
    localStorage.setItem('im_condiciones_garantia', txt);
    toast('Condiciones de garantía guardadas.');
  },
  addGarantia() { this._modalGarantia(null); },
  editGarantia(id) { this._modalGarantia(id); },

  _modalGarantia(id) {
    const g = id ? State.garantias.find(x => x.id === id) : null;
    const overlay = document.createElement('div');
    overlay.id = 'garantia-modal-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);backdrop-filter:blur(4px);z-index:800;display:flex;align-items:center;justify-content:center;padding:20px';
    overlay.innerHTML = `
      <div style="background:var(--bg-elevated);border:1px solid var(--border-strong);border-radius:var(--radius-xl);width:min(420px,96vw);overflow:hidden" onclick="event.stopPropagation()">
        <div style="padding:14px 18px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center">
          <div style="font-size:15px;font-weight:700">${g ? 'Editar categoría' : 'Nueva categoría de garantía'}</div>
          <button onclick="document.getElementById('garantia-modal-overlay').remove()" style="background:none;border:none;cursor:pointer;color:var(--text-secondary);font-size:18px">✕</button>
        </div>
        <div style="padding:18px;display:flex;flex-direction:column;gap:12px">
          <div>
            <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px">NOMBRE</label>
            <input id="gm-nombre" type="text" value="${g?.nombre || ''}" placeholder="Ej: Garantía oficial" style="width:100%;font-size:13px;padding:8px 10px;background:var(--bg-secondary);border:1px solid var(--border-strong);border-radius:8px;color:var(--text)">
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px">DÍAS DE GARANTÍA</label>
            <input id="gm-dias" type="number" min="1" value="${g?.dias ?? 30}" style="width:100%;font-size:13px;padding:8px 10px;background:var(--bg-secondary);border:1px solid var(--border-strong);border-radius:8px;color:var(--text)">
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px">SE ASIGNA SOLA A</label>
            <select id="gm-tipo" style="width:100%;font-size:13px;padding:8px 10px;background:var(--bg-secondary);border:1px solid var(--border-strong);border-radius:8px;color:var(--text)">
              <option value="" ${!g?.tipo ? 'selected' : ''}>Ninguno (solo de referencia)</option>
              <option value="nuevo" ${g?.tipo === 'nuevo' ? 'selected' : ''}>Equipos nuevos</option>
              <option value="usado" ${g?.tipo === 'usado' ? 'selected' : ''}>Equipos usados</option>
            </select>
            <div style="font-size:10px;color:var(--text-secondary);margin-top:4px">La condición sale del campo "Estado del producto" en Stock. Si ya hay otra categoría con el mismo tipo, esta la reemplaza.</div>
          </div>
        </div>
        <div style="padding:12px 18px;border-top:1px solid var(--border);display:flex;justify-content:flex-end;gap:8px">
          <button class="btn" onclick="document.getElementById('garantia-modal-overlay').remove()">Cancelar</button>
          <button class="btn btn-primary" onclick="Panel._guardarGarantia(${g ? `'${id}'` : 'null'})">✓ Guardar</button>
        </div>
      </div>`;
    overlay.onclick = () => overlay.remove();
    document.body.appendChild(overlay);
  },

  async _guardarGarantia(id) {
    const nombre = document.getElementById('gm-nombre')?.value.trim();
    const dias = parseInt(document.getElementById('gm-dias')?.value);
    const tipo = document.getElementById('gm-tipo')?.value || null;
    if (!nombre || !dias) { toast('Completá el nombre y los días.'); return; }

    const otraConMismoTipo = tipo && State.garantias.find(x => x.tipo === tipo && x.id !== id);
    if (otraConMismoTipo) {
      otraConMismoTipo.tipo = null;
      await DB.editarGarantia(otraConMismoTipo.id, { tipo: null });
    }

    if (id) {
      const g = State.garantias.find(x => x.id === id);
      g.nombre = nombre; g.dias = dias; g.tipo = tipo;
      await DB.editarGarantia(id, { nombre, dias, tipo });
    } else {
      const color = '#185FA5';
      const nueva = await DB.agregarGarantia(nombre, dias, color, tipo);
      State.garantias.push({ id: nueva?.id || Date.now(), nombre, dias, color, tipo });
    }
    document.getElementById('garantia-modal-overlay')?.remove();
    toast(otraConMismoTipo ? `Guardado. "${otraConMismoTipo.nombre}" quedó sin tipo asignado, no puede haber dos.` : 'Categoría guardada.');
    this.renderBody();
  },
  async delGarantia(id) {
    if (!confirm('¿Eliminar esta categoría?')) return;
    await DB.borrarGarantia(id);
    State.garantias = State.garantias.filter(x => x.id !== id);
    this.renderBody();
  },

  categoriasGastoView() {
    const cats = State.categoriasGasto || [];
    const COLORS = ['#FF453A','#FF9F0A','#FFD60A','#30D158','#0A84FF','#5E5CE6','#BF5AF2','#6C6C70'];
    return `
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px">Categorías de gasto</h3>
      <div id="cats-gasto-list">
        ${cats.map(c => {
          const enUso = (State.gastos||[]).some(g => g.cat === c.id);
          return `<div style="display:flex;align-items:center;gap:10px;background:var(--bg-elevated);border:1px solid var(--border);border-radius:10px;padding:12px 14px;margin-bottom:8px">
            <span style="width:12px;height:12px;border-radius:50%;background:${c.color};flex-shrink:0"></span>
            <div style="flex:1;font-size:13px;font-weight:600">${c.nombre}</div>
            ${enUso ? `<span class="badge b-gray" style="font-size:10px">En uso (${(State.gastos||[]).filter(g=>g.cat===c.id).length})</span>` : ''}
            <button class="btn btn-sm" onclick="Panel.editCatGasto('${c.id}')">✏️</button>
            <button class="btn btn-sm" style="color:${enUso?'var(--text-secondary)':'var(--red)'}" ${enUso?'disabled title="Tiene gastos asociados, no se puede eliminar"':''} onclick="Panel.delCatGasto('${c.id}')">🗑️</button>
          </div>`;
        }).join('')}
      </div>
      <div style="background:var(--bg-elevated);border:1px solid var(--border);border-radius:10px;padding:14px;margin-top:14px">
        <div style="font-size:12px;font-weight:600;margin-bottom:10px">Nueva categoría</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
          <div style="flex:1;min-width:160px">
            <label style="font-size:10px;color:var(--text-secondary);display:block;margin-bottom:4px">Nombre *</label>
            <input id="nueva-cat-nombre" type="text" placeholder="ej: Servicios, Insumos…"
              style="width:100%;font-size:13px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px;color:var(--text);background:var(--bg-secondary)">
          </div>
          <div>
            <label style="font-size:10px;color:var(--text-secondary);display:block;margin-bottom:4px">Color</label>
            <div style="display:flex;gap:5px;flex-wrap:wrap">
              ${COLORS.map((col,i) => `<span onclick="Panel._selColorCat('${col}')" id="cc-${col.replace('#','')}" style="width:22px;height:22px;border-radius:50%;background:${col};cursor:pointer;border:2px solid transparent;transition:border .12s"></span>`).join('')}
            </div>
            <input type="hidden" id="nueva-cat-color" value="${COLORS[0]}">
          </div>
          <button class="btn btn-primary" onclick="Panel.addCatGasto()"><i class="ti ti-plus"></i> Agregar</button>
        </div>
      </div>
    `;
  },
  _selColorCat(col) {
    document.querySelectorAll('[id^="cc-"]').forEach(el => el.style.borderColor = 'transparent');
    const el = document.getElementById('cc-' + col.replace('#',''));
    if (el) el.style.borderColor = '#fff';
    const inp = document.getElementById('nueva-cat-color');
    if (inp) inp.value = col;
  },
  async addCatGasto() {
    const nombre = document.getElementById('nueva-cat-nombre')?.value.trim();
    const color = document.getElementById('nueva-cat-color')?.value || '#0A84FF';
    if (!nombre) { toast('Escribí un nombre para la categoría.'); return; }
    if ((State.categoriasGasto||[]).some(c => c.nombre.toLowerCase() === nombre.toLowerCase())) {
      toast('Ya existe una categoría con ese nombre.'); return;
    }
    const nueva = await DB.agregarCategoriaGasto(nombre, color);
    if (nueva) { if (!State.categoriasGasto) State.categoriasGasto = []; State.categoriasGasto.push({ id: nueva.id, nombre, color }); }
    toast(`Categoría "${nombre}" creada.`);
    this.renderBody();
  },
  async editCatGasto(id) {
    const c = (State.categoriasGasto||[]).find(x => x.id === id);
    if (!c) return;
    const nombre = prompt(`Nuevo nombre para "${c.nombre}":`, c.nombre);
    if (!nombre || nombre === c.nombre) return;
    await DB.editarCategoriaGasto(id, { nombre });
    c.nombre = nombre;
    this.renderBody();
    toast('Categoría actualizada.');
  },
  async delCatGasto(id) {
    const enUso = (State.gastos||[]).some(g => g.cat === id);
    if (enUso) { toast('No se puede eliminar: tiene gastos asociados.'); return; }
    if (!confirm('¿Eliminar esta categoría?')) return;
    await DB.borrarCategoriaGasto(id);
    State.categoriasGasto = (State.categoriasGasto||[]).filter(x => x.id !== id);
    this.renderBody();
    toast('Categoría eliminada.');
  },

  personasView() {
    const TIPO_BADGE = { socio: 'b-blue', empleado: 'b-green', proveedor: 'b-amber' };
    const TIPO_LABEL = { socio: 'Socio', empleado: 'Empleado', proveedor: 'Proveedor' };
    return `
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px">Personas y sus cajas</h3>
      <div style="background:var(--blue-light);border-radius:8px;padding:9px 12px;margin-bottom:14px;font-size:11.5px;color:var(--blue)">
        <i class="ti ti-info-circle"></i> Cada persona tiene sus propias cajas (ARS cash, ARS transferencia, USD cash, USD transferencia, USDT). Las cajas de proveedores representan plata que te tienen temporalmente.
      </div>
      ${State.personas.map(p => {
        const saldoTotal = this.saldoTotalPersona(p);
        const tipo = (State.personasTipo && State.personasTipo[p]) || 'socio';
        return `
        <div style="background:var(--bg-elevated);border:1px solid var(--border);border-radius:10px;padding:12px 14px;margin-bottom:8px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <div style="display:flex;align-items:center;gap:8px">
              <div class="av" style="width:32px;height:32px;font-size:11px">${p.substring(0,2).toUpperCase()}</div>
              <div>
                <div style="display:flex;align-items:center;gap:6px">
                  <b style="font-size:13px">${p}</b>
                  <span class="badge ${TIPO_BADGE[tipo]}">${TIPO_LABEL[tipo]}</span>
                </div>
                <div style="font-size:11px;color:var(--text-secondary);margin-top:1px">Equiv. en caja: <b>${State.fmtARS(saldoTotal)}</b></div>
              </div>
            </div>
            <div style="display:flex;gap:6px">
              <button class="btn btn-sm" onclick="Panel.renombrarPersonaModal('${p}')">✏️</button>
              <button class="btn btn-sm" style="color:var(--red)" onclick="Panel.eliminarPersona('${p}')">🗑️</button>
            </div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:10px">
            ${Object.entries(State.cajas[p] || {}).map(([b, saldo]) => `
              <span class="badge b-blue" style="cursor:pointer" onclick="Cajas.abrirModal('${p}','${b}')" title="Tocar para editar el saldo">${b}: ${b==='USDT' ? saldo.toLocaleString('es-AR')+' USDT' : (b.startsWith('ARS')?State.fmtARS(saldo):State.fmtUSD(saldo))}</span>
            `).join('')}
          </div>
        </div>`;
      }).join('')}
      <button class="btn btn-primary" onclick="Panel.abrirModalPersona()"><i class="ti ti-plus"></i> Agregar persona</button>
    `;
  },

  abrirModalPersona(editar) {
    const overlay = document.createElement('div');
    overlay.id = 'persona-modal-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);backdrop-filter:blur(6px);z-index:900;display:flex;align-items:center;justify-content:center;padding:20px';
    overlay.innerHTML = `
      <div style="background:var(--bg-elevated);border:1px solid var(--border-strong);border-radius:var(--radius-xl);width:min(380px,96vw);overflow:hidden">
        <div style="padding:14px 18px;border-bottom:1px solid var(--border)">
          <div style="font-size:14px;font-weight:700">${editar ? 'Renombrar persona' : 'Nueva persona'}</div>
        </div>
        <div style="padding:18px;display:flex;flex-direction:column;gap:12px">
          <div>
            <label style="font-size:11px;color:var(--text-secondary);font-weight:600;display:block;margin-bottom:4px">Nombre</label>
            <input type="text" id="persona-modal-nombre" value="${editar || ''}" placeholder="Ej: Franco" autofocus
              style="width:100%;font-size:15px;padding:9px 12px;border:1px solid var(--border-strong);border-radius:8px;color:var(--text)">
          </div>
          ${!editar ? `<div>
            <label style="font-size:11px;color:var(--text-secondary);font-weight:600;display:block;margin-bottom:6px">Tipo</label>
            <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px" id="persona-tipo-selector">
              ${[['socio','Socio','ti-user-check'],['empleado','Empleado','ti-briefcase'],['proveedor','Proveedor','ti-truck']].map(([v,l,ic]) =>
                `<label style="display:flex;flex-direction:column;align-items:center;gap:4px;padding:9px 6px;border:1px solid var(--border-strong);border-radius:8px;cursor:pointer;font-size:11px;text-align:center;transition:all .12s" onclick="Panel._selectTipo(this,'${v}')">
                  <input type="radio" name="persona-tipo" value="${v}" ${v==='socio'?'checked':''} style="display:none">
                  <i class="ti ${ic}" style="font-size:18px;color:var(--text-secondary)"></i>${l}
                </label>`
              ).join('')}
            </div>
          </div>` : ''}
        </div>
        <div style="padding:12px 18px;border-top:1px solid var(--border);display:flex;justify-content:flex-end;gap:8px">
          <button class="btn" onclick="document.getElementById('persona-modal-overlay').remove()">Cancelar</button>
          <button class="btn btn-primary" onclick="Panel.${editar ? `confirmarRenombrar('${editar}')` : 'confirmarAddPersona()'}">✓ ${editar ? 'Renombrar' : 'Agregar'}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
    const input = document.getElementById('persona-modal-nombre');
    setTimeout(() => { input?.focus(); input?.select(); }, 60);
  },

  _selectTipo(el, val) {
    document.querySelectorAll('#persona-tipo-selector label').forEach(l => {
      l.style.borderColor = 'var(--border-strong)';
      l.style.background = 'transparent';
      l.querySelector('i').style.color = 'var(--text-secondary)';
    });
    el.style.borderColor = 'var(--blue)';
    el.style.background = 'var(--blue-light)';
    el.querySelector('i').style.color = 'var(--blue)';
    el.querySelector('input').checked = true;
  },

  async confirmarAddPersona() {
    const nombre = document.getElementById('persona-modal-nombre')?.value.trim();
    if (!nombre) { toast('Ingresá un nombre.'); return; }
    if (State.personas.includes(nombre)) { toast('Ya existe una persona con ese nombre.'); return; }
    const tipoInput = document.querySelector('input[name="persona-tipo"]:checked');
    const tipo = tipoInput?.value || 'socio';
    document.getElementById('persona-modal-overlay')?.remove();
    await DB.agregarPersona(nombre);
    State.personas.push(nombre);
    State.cajas[nombre] = { 'ARS cash': 0, 'ARS transferencia': 0, 'USD cash': 0, 'USD transferencia': 0, 'USDT': 0 };
    if (!State.personasTipo) State.personasTipo = {};
    State.personasTipo[nombre] = tipo;
    this.renderBody();
    toast(`${nombre} (${tipo}) agregado correctamente.`);
  },

  renombrarPersonaModal(nombreViejo) {
    this.abrirModalPersona(nombreViejo);
  },

  async confirmarRenombrar(nombreViejo) {
    const nombreNuevo = document.getElementById('persona-modal-nombre')?.value.trim();
    if (!nombreNuevo || nombreNuevo === nombreViejo) { document.getElementById('persona-modal-overlay')?.remove(); return; }
    if (State.personas.includes(nombreNuevo)) { toast('Ya existe una persona con ese nombre.'); return; }
    const { error } = await DB.renombrarPersona(nombreViejo, nombreNuevo);
    if (error) { toast('Error al renombrar. Intentá de nuevo.'); console.error(error); return; }
    document.getElementById('persona-modal-overlay')?.remove();
    State.personas = State.personas.map(p => p === nombreViejo ? nombreNuevo : p);
    State.cajas[nombreNuevo] = State.cajas[nombreViejo];
    delete State.cajas[nombreViejo];
    if (State.personasTipo) { State.personasTipo[nombreNuevo] = State.personasTipo[nombreViejo]; delete State.personasTipo[nombreViejo]; }
    this.renderBody();
    toast(`"${nombreViejo}" ahora se llama "${nombreNuevo}".`);
  },

  saldoTotalPersona(p) {
    const c = State.cajas[p] || {};
    const sm = State.saldosPorMoneda(c);
    return sm.ARS + sm.USD*State.refBlue + sm.USDT*State.refUsdt;
  },


  async eliminarPersona(nombre) {
    const saldo = this.saldoTotalPersona(nombre);
    if (saldo !== 0) {
      alert(`No se puede eliminar a "${nombre}" porque todavía tiene saldo en sus cajas (equivalente a ${State.fmtARS(saldo)}). Mové ese saldo a otra persona antes de eliminarla, usando el módulo de Cueva / cambio o ajustando el saldo manualmente.`);
      return;
    }
    if (!confirm(`¿Eliminar a "${nombre}"? Sus cajas (en $0) se van a borrar. Las ventas, reparaciones y gastos donde haya participado se conservan en el historial, solo se desvincula su nombre de la persona.`)) return;

    const { error } = await DB.borrarPersona(nombre);
    if (error) { alert('Hubo un problema eliminando. Probá de nuevo.'); console.error(error); return; }

    State.personas = State.personas.filter(p => p !== nombre);
    delete State.cajas[nombre];
    this.renderBody();
  },


  // ─── LANDING PÚBLICA — qué rubros se publican en precios.html ───
  // La lista vive en configuracion.landing_categorias (un array JSON) y la lee
  // la landing al cargar. Acá solo se prende y apaga.
  LANDING_CATS: [
    ['iphone',     '📱', 'iPhone'],
    ['perfumeria', '🧴', 'Perfumería (incluye decants y combos)'],
    ['accesorio',  '🔌', 'Accesorios'],
    ['audio',      '🎧', 'AirPods / Audio'],
    ['gaming',     '🎮', 'Gaming'],
    ['mac',        '💻', 'Mac'],
    ['ipad',       '🖥️', 'iPad'],
    ['watch',      '⌚', 'Apple Watch'],
    ['android',    '🤖', 'Android'],
    ['cargador',   '⚡', 'Cargadores'],
    ['herramienta','🛠️', 'Herramientas'],
    ['otro',       '📦', 'Otros'],
    ['repuesto',   '🔧', 'Repuestos'],
  ],
  _landingSel: null,

  landingView() {
    return `
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px">Landing pública — rubros visibles</h3>
      <div style="background:var(--blue-light);border-radius:8px;padding:10px 12px;margin-bottom:14px;font-size:11.5px;color:var(--blue)">
        <i class="ti ti-info-circle"></i> Elegí qué rubros se muestran en <strong>precios.html</strong>, la página que ven tus clientes. Los que estén apagados no se publican, aunque tengan stock disponible. El cambio se ve al recargar la landing, sin necesidad de deploy.
      </div>
      <div class="card">
        <div id="landing-cats-list" style="display:flex;flex-direction:column;gap:2px">
          <div style="color:var(--text-secondary);font-size:12px;padding:10px">Cargando…</div>
        </div>
        <button class="btn btn-primary" style="width:100%;justify-content:center;margin-top:14px" onclick="Panel.guardarLanding()">✓ Guardar rubros visibles</button>
      </div>
    `;
  },

  async cargarLanding() {
    const guardadas = await DB.leerLandingCategorias();
    this._landingSel = new Set(guardadas && guardadas.length ? guardadas : ['iphone']);
    this.renderLandingList();
  },

  renderLandingList() {
    const cont = document.getElementById('landing-cats-list');
    if (!cont) return;
    // Cantidad de artículos disponibles por rubro, para que se vea qué
    // se está publicando o dejando afuera en cada caso.
    const conteo = {};
    (State.stock || []).forEach(p => {
      const disp = (p.estadoInventario || 'disponible') === 'disponible';
      if (disp) conteo[p.cat] = (conteo[p.cat] || 0) + 1;
    });
    cont.innerHTML = this.LANDING_CATS.map(([id, emoji, label]) => {
      const on = this._landingSel.has(id);
      const n = conteo[id] || 0;
      const interno = id === 'repuesto';
      return `<div onclick="Panel.toggleLandingCat('${id}')" style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:8px;cursor:pointer;background:${on?'var(--blue-light)':'transparent'};border:1px solid ${on?'var(--blue)':'var(--border)'}">
        <span style="font-size:16px">${emoji}</span>
        <div style="flex:1;min-width:0">
          <div style="font-size:12.5px;font-weight:600;color:var(--text)">${label}</div>
          <div style="font-size:10.5px;color:var(--text-secondary)">${n} ${n===1?'artículo':'artículos'} en stock${interno?' · uso interno del taller':''}</div>
        </div>
        <div style="width:38px;height:22px;border-radius:20px;background:${on?'var(--blue)':'var(--border-strong)'};position:relative;flex-shrink:0;transition:background .15s">
          <div style="position:absolute;top:2px;left:${on?'18px':'2px'};width:18px;height:18px;border-radius:50%;background:#fff;transition:left .15s"></div>
        </div>
      </div>`;
    }).join('');
  },

  toggleLandingCat(id) {
    if (this._landingSel.has(id)) this._landingSel.delete(id);
    else this._landingSel.add(id);
    this.renderLandingList();
  },

  async guardarLanding() {
    const lista = this.LANDING_CATS.map(([id]) => id).filter(id => this._landingSel.has(id));
    if (!lista.length) { toast('Tenés que dejar al menos un rubro visible.'); return; }
    await DB.guardarLandingCategorias(lista);
    toast(`Landing actualizada: se publican ${lista.length} ${lista.length===1?'rubro':'rubros'}.`);
  },

  // ─── FINANCIACIÓN — coeficientes de tarjeta de la landing ───
  // El coeficiente es el multiplicador del TOTAL sobre el precio de lista:
  // 0.86 = 14% off · 1 = sin interés · 1.10 = 10% de interés.
  // Guardado en configuracion.pagos_config; la landing lo lee al cargar.
  _pagos: null,

  financiacionView() {
    return `
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px">Financiación con tarjeta — landing pública</h3>
      <div style="background:var(--blue-light);border-radius:8px;padding:10px 12px;margin-bottom:14px;font-size:11.5px;color:var(--blue)">
        <i class="ti ti-info-circle"></i> El <strong>coeficiente</strong> multiplica el precio de lista para dar el <strong>total financiado</strong>: 0,86 = 15% OFF · 1 = sin interés · 1,10 = 10% de interés. La cuota mensual es ese total dividido la cantidad de cuotas. Los cambios se ven al recargar la landing, sin deploy.
      </div>
      <div id="fin-body"><div style="color:var(--text-secondary);font-size:12px;padding:10px">Cargando…</div></div>
    `;
  },

  async cargarFinanciacion() {
    const cfg = await DB.leerPagosConfig() || {};
    // Si todavía está el formato viejo (coef por cuota), se convierte para mostrar.
    const conv = arr => (arr || []).map(c => ({ n: c.n, mostrar: c.mostrar !== false, coef: c.coef != null ? +(c.coef < 0.5 ? c.coef * c.n : c.coef).toFixed(4) : null }));
    const base = ns => ns.map(n => ({ n, mostrar: false, coef: null }));
    const mezclar = (guardadas, ns) => ns.map(n => (guardadas || []).find(c => c.n === n) || { n, mostrar: false, coef: null });
    const promoSrc = cfg.promo?.cuotas || conv((cfg.promos || [])[0]?.cuotas) || [];
    const otrosSrc = cfg.otros?.cuotas || conv(cfg.cuotas_fijas) || [];
    const r = cfg.reserva || {};
    this._pagos = {
      reserva: {
        monto_usd: r.monto_usd ?? 50,
        link_pago: r.link_pago || '',
        nota: r.nota || 'La reserva se devuelve completa si no confirmás la compra. Sirve para que el equipo quede apartado a tu nombre.',
        ars: { banco: r.ars?.banco || '', titular: r.ars?.titular || '', alias: r.ars?.alias || '', cbu: r.ars?.cbu || '' },
        usd: { banco: r.usd?.banco || '', titular: r.usd?.titular || '', alias: r.usd?.alias || '', cbu: r.usd?.cbu || '' },
      },
      lista_factor: cfg.lista_factor ?? 1.45,
      promo: { titulo: cfg.promo?.titulo || (cfg.promos || [])[0]?.titulo || '🏦 Promo Banco Macro', vigencia: cfg.promo?.vigencia || 'Agosto · jueves a sábado', cuotas: mezclar(promoSrc, [3,6,9,12]) },
      otros: { titulo: cfg.otros?.titulo || 'Otras tarjetas de crédito', cuotas: mezclar(otrosSrc, [3,6,9,12]) },
    };
    this.renderFinanciacion();
  },

  _finEtiqueta(coef) {
    if (coef == null || !(coef > 0)) return '—';
    if (Math.abs(coef - 1) < 0.005) return 'SIN INTERÉS';
    if (coef < 1) return `${Math.round((1 - coef) * 100)}% OFF`;
    return `+${Math.round((coef - 1) * 100)}% de interés`;
  },

  renderFinanciacion() {
    const d = this._pagos;
    const cont = document.getElementById('fin-body');
    if (!cont || !d) return;
    // Ejemplo vivo con un precio redondo, para ver el efecto de cada número.
    const ejemploUSD = 1000;
    const listaARS = Math.round(ejemploUSD * State.refBlue * d.lista_factor);
    const bloque = (clave, b) => `
      <div class="card" style="margin-bottom:14px">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
          <input type="text" value="${State.esc(b.titulo)}" onchange="Panel._pagos.${clave}.titulo=this.value" style="flex:1;font-size:13px;font-weight:700;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px">
          ${clave === 'promo' ? `<input type="text" value="${State.esc(b.vigencia || '')}" placeholder="Vigencia (ej: Agosto · jueves a sábado)" onchange="Panel._pagos.promo.vigencia=this.value" style="flex:1;font-size:12px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px">` : ''}
        </div>
        ${b.cuotas.map((c, i) => `
          <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--border)">
            <div style="width:70px;font-size:12.5px;font-weight:600">${c.n} cuotas</div>
            <label style="display:flex;align-items:center;gap:5px;font-size:11px;color:var(--text-secondary);cursor:pointer">
              <input type="checkbox" ${c.mostrar ? 'checked' : ''} onchange="Panel._pagos.${clave}.cuotas[${i}].mostrar=this.checked;Panel.renderFinanciacion()"> mostrar
            </label>
            <input type="number" step="0.01" min="0.1" value="${c.coef ?? ''}" placeholder="coef" onchange="Panel._pagos.${clave}.cuotas[${i}].coef=parseFloat(this.value)||null;Panel.renderFinanciacion()" style="width:80px;font-size:12.5px;font-weight:600;padding:6px 8px;border:1px solid var(--border-strong);border-radius:8px;text-align:center">
            <div style="flex:1;font-size:11px;color:${c.mostrar && c.coef ? 'var(--text)' : 'var(--text-secondary)'}">
              ${c.mostrar && c.coef ? `${this._finEtiqueta(c.coef)} · cuota ${State.fmtARS(Math.round(listaARS * c.coef / c.n))} · total ${State.fmtARS(Math.round(listaARS * c.coef))}` : 'no se publica'}
            </div>
          </div>`).join('')}
      </div>`;
    cont.innerHTML = `
      <div class="card" style="margin-bottom:14px;display:flex;align-items:center;gap:12px">
        <div style="font-size:12.5px;font-weight:600">Precio de lista = efectivo ×</div>
        <input type="number" step="0.01" min="1" value="${d.lista_factor}" onchange="Panel._pagos.lista_factor=parseFloat(this.value)||1.45;Panel.renderFinanciacion()" style="width:90px;font-size:14px;font-weight:700;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px;text-align:center">
        <div style="font-size:11px;color:var(--text-secondary)">Ejemplo: un equipo de USD ${ejemploUSD} lista a ${State.fmtARS(listaARS)} (blue $${State.refBlue.toLocaleString('es-AR')})</div>
      </div>
      ${bloque('promo', d.promo)}
      ${bloque('otros', d.otros)}
      ${this._bloqueReserva(d.reserva)}
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="Panel.guardarFinanciacion()">✓ Guardar financiación</button>
    `;
  },

// Datos de la reserva que la landing muestra al cliente. Los campos vacíos
  // NO se publican: mientras no cargues un CBU, ese medio de pago no aparece.
  // Es a propósito — nada de esto debería salir a la web sin que lo decidas.
  // Completa el https:// si falta. Sin él el navegador lo toma como una ruta
  // del propio sitio y el cliente cae en un 404 de iphonemood.com.
  _normUrl(v) {
    const t = String(v || '').trim();
    if (!t) return '';
    return /^https?:\/\//i.test(t) ? t : 'https://' + t.replace(/^\/+/, '');
  },

  _bloqueReserva(r) {
    const inp = 'width:100%;font-size:12.5px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px';
    const lbl = 'font-size:10.5px;color:var(--text-secondary);font-weight:600;display:block;margin-bottom:3px';
    const campo = (moneda, clave, etiqueta, ph) => `
      <div><label style="${lbl}">${etiqueta}</label>
        <input type="text" value="${State.esc(r[moneda][clave])}" placeholder="${ph}"
          onchange="Panel._pagos.reserva.${moneda}.${clave}=this.value.trim();Panel.renderFinanciacion()" style="${inp}"></div>`;
    const cuenta = (moneda, titulo) => `
      <div style="border:1px solid var(--border);border-radius:10px;padding:10px 12px">
        <div style="font-size:12px;font-weight:700;margin-bottom:8px">${titulo}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          ${campo(moneda, 'banco', 'Banco / billetera', 'ej: Banco Macro')}
          ${campo(moneda, 'titular', 'Titular', 'ej: Franco Velas')}
          ${campo(moneda, 'alias', 'Alias', 'ej: iphone.mood.mp')}
          ${campo(moneda, 'cbu', 'CBU / CVU', '22 dígitos')}
        </div>
        <div style="font-size:10.5px;color:var(--text-secondary);margin-top:6px">
          ${r[moneda].alias || r[moneda].cbu ? '● Se publica en la web' : '○ Vacío: no se publica'}
        </div>
      </div>`;
    const montoARS = Math.round((r.monto_usd || 0) * State.refBlue);
    return `
      <div class="card" style="margin-bottom:14px">
        <div style="font-size:13px;font-weight:700;margin-bottom:4px">Reserva del equipo</div>
        <div style="font-size:11px;color:var(--text-secondary);margin-bottom:12px">
          Aparece como una opción más en la ficha de producto. Los datos que dejes vacíos no se muestran.
        </div>
        <div style="display:grid;grid-template-columns:auto 1fr;gap:12px;align-items:end;margin-bottom:12px">
          <div><label style="${lbl}">Monto (U$D)</label>
            <input type="number" min="0" value="${r.monto_usd}"
              onchange="Panel._pagos.reserva.monto_usd=parseFloat(this.value)||0;Panel.renderFinanciacion()"
              style="${inp};width:110px;font-size:15px;font-weight:700"></div>
          <div style="font-size:11.5px;color:var(--text-secondary);padding-bottom:8px">
            ≈ ${State.fmtARS(montoARS)} al blue de hoy. En la web el monto en pesos se recalcula solo con la cotización del día.
          </div>
        </div>
        <div style="margin-bottom:12px">
          <label style="${lbl}">Link de pago en pesos (Mercado Pago u otro) — opcional</label>
          <input type="text" value="${State.esc(r.link_pago)}" placeholder="link.mercadopago.com.ar/tualias"
            onchange="Panel._pagos.reserva.link_pago=Panel._normUrl(this.value);Panel.renderFinanciacion()" style="${inp}">
          <div style="font-size:10.5px;color:var(--text-secondary);margin-top:4px">
            ${r.link_pago ? 'Se abrirá así: ' + State.esc(r.link_pago) : 'Podés pegarlo sin https://, se completa solo.'}
          </div>
        </div>
        <div style="display:grid;gap:10px;margin-bottom:12px">
          ${cuenta('ars', '🇦🇷 Transferencia en pesos')}
          ${cuenta('usd', '💵 Transferencia en dólares')}
        </div>
        <div>
          <label style="${lbl}">Qué se le aclara al cliente</label>
          <textarea rows="2" onchange="Panel._pagos.reserva.nota=this.value.trim()"
            style="${inp};resize:vertical">${State.esc(r.nota)}</textarea>
        </div>
      </div>`;
  },

  async guardarFinanciacion() {
    const d = this._pagos;
    const visibles = [...d.promo.cuotas, ...d.otros.cuotas].filter(c => c.mostrar);
    if (visibles.some(c => !(c.coef > 0))) { toast('Hay cuotas marcadas para mostrar sin coeficiente cargado.'); return; }
    const fallo = await DB.guardarPagosConfig({ lista_factor: d.lista_factor, promo: d.promo, otros: d.otros, reserva: d.reserva });
    if (fallo) { toast(`⚠ No se guardó la financiación: ${fallo}`); return; }
    toast('Financiación guardada. La landing la toma al recargar.');
  },

  cotizacionesView() {
    return `
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px">Cotizaciones del día</h3>
      <div style="background:var(--blue-light);border-radius:8px;padding:10px 12px;margin-bottom:14px;font-size:11.5px;color:var(--blue)">
        <i class="ti ti-info-circle"></i> Estos valores se usan en toda la app: precios de venta, conversiones de gastos, cierres de mes, etc. Actualizalos al empezar el día.
      </div>
      <div class="card">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
          <div>
            <label style="font-size:11px;color:var(--text-secondary);font-weight:600;display:block;margin-bottom:4px">Dólar Blue</label>
            <input type="number" id="cf-blue" value="${State.refBlue}" style="width:100%;font-size:16px;font-weight:600;padding:9px 12px;border:1px solid var(--border-strong);border-radius:8px">
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-secondary);font-weight:600;display:block;margin-bottom:4px">USDT</label>
            <input type="number" id="cf-usdt" value="${State.refUsdt}" style="width:100%;font-size:16px;font-weight:600;padding:9px 12px;border:1px solid var(--border-strong);border-radius:8px">
          </div>
        </div>
        <button class="btn btn-primary" style="width:100%;justify-content:center;margin-top:14px" onclick="Panel.guardarCotizaciones()">✓ Actualizar cotizaciones</button>
      </div>
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin:22px 0 12px;border-bottom:1px solid var(--border);padding-bottom:8px">Comisión del Colegio de Ingenieros</h3>
      <div class="card">
        <div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:12px;line-height:1.45">Porcentaje que se queda el Colegio cuando un cliente te paga por ahí. La comisión la absorbés vos: se resta de la ganancia de la venta. Un cambio vale para los cobros nuevos; los ya cargados guardan el porcentaje con el que se hicieron.</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
          <div>
            <label style="font-size:11px;color:var(--text-secondary);font-weight:600;display:block;margin-bottom:4px">En pesos (%)</label>
            <input type="number" id="cf-colegio-ars" value="${State.colegioComision.ars}" min="0" max="99" step="0.01" inputmode="decimal" style="width:100%;font-size:16px;font-weight:600;padding:9px 12px;border:1px solid var(--border-strong);border-radius:8px">
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-secondary);font-weight:600;display:block;margin-bottom:4px">En dólares (%)</label>
            <input type="number" id="cf-colegio-usd" value="${State.colegioComision.usd}" min="0" max="99" step="0.01" inputmode="decimal" style="width:100%;font-size:16px;font-weight:600;padding:9px 12px;border:1px solid var(--border-strong);border-radius:8px">
          </div>
        </div>
        <button class="btn btn-primary" style="width:100%;justify-content:center;margin-top:14px" onclick="Panel.guardarColegioComision()">✓ Guardar comisión del Colegio</button>
      </div>
    `;
  },

  async guardarColegioComision() {
    const ars = parseFloat(document.getElementById('cf-colegio-ars')?.value);
    const usd = parseFloat(document.getElementById('cf-colegio-usd')?.value);
    const ok = x => Number.isFinite(x) && x >= 0 && x < 100;
    if (!ok(ars) || !ok(usd)) { toast('Los porcentajes tienen que ser números entre 0 y 99,99.'); return; }
    const guardado = await DB.guardarColegioComision(ars, usd);
    toast(guardado
      ? `Comisión del Colegio guardada: ${String(ars).replace('.', ',')}% en pesos · ${String(usd).replace('.', ',')}% en dólares.`
      : '⚠️ No se pudo guardar la comisión. Probá de nuevo.');
  },

  async guardarCotizaciones() {
    // Un campo vacío, cero o con texto NO se reemplaza por el valor anterior: guardarlo así sería "confirmar" un dólar viejo con
    // fecha nueva en el historial (revisión de Codex, bloque B). Se avisa y no se guarda nada.
    const leer = (id) => { const t = String(document.getElementById(id)?.value ?? '').trim().replace(',', '.'); return /^[0-9]{1,9}(\.[0-9]{1,8})?$/.test(t) ? Number(t) : NaN; };
    const blue = leer('cf-blue');
    const usdt = leer('cf-usdt');
    if (!(blue >= 1) || !(usdt > 0)) { toast('⚠ Revisá los valores: el dólar blue tiene que ser un número mayor o igual a 1 y el USDT, mayor que 0. No se guardó nada.'); return; }
    const fallo = await DB.guardarCotizacionesDB(blue, usdt);
    if (fallo) {
      // La pantalla vuelve a mostrar lo que está guardado (no el valor rechazado).
      const b = document.getElementById('cf-blue'), u = document.getElementById('cf-usdt');
      if (b) b.value = State.refBlue;
      if (u) u.value = State.refUsdt;
      toast(`⚠ No se guardaron las cotizaciones: ${fallo}`);
      return;
    }
    State.refBlue = blue;
    State.refUsdt = usdt;
    const topbarBlue = document.getElementById('topbar-blue');
    const topbarUsdt = document.getElementById('topbar-usdt');
    if (topbarBlue) topbarBlue.textContent = blue.toLocaleString('es-AR');
    if (topbarUsdt) topbarUsdt.textContent = usdt.toLocaleString('es-AR');
    toast(`Cotizaciones actualizadas y guardadas: Blue $${blue.toLocaleString('es-AR')} · USDT $${usdt.toLocaleString('es-AR')}.`);
  },

  formasPagoView() {
    if (!State.formasPago) State.formasPago = ['Efectivo', 'Transferencia', 'Tarjeta de crédito', 'Tarjeta de débito', 'USDT'];
    return `
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px">Formas de pago</h3>
      <p style="font-size:11.5px;color:var(--text-secondary);margin-bottom:14px">Lista de referencia de los medios de cobro que usás. El pago con tarjeta se carga desde Ventas marcando la opción correspondiente sobre una transferencia, e incluye el diferencial cobrado.</p>
      <div id="formas-pago-list"></div>
      <button class="btn btn-primary" style="margin-top:8px" onclick="Panel.addFormaPago()"><i class="ti ti-plus"></i> Agregar forma de pago</button>
    `;
  },
  renderFormasPagoList() {
    document.getElementById('formas-pago-list').innerHTML = State.formasPago.map((f, i) => `
      <div style="display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid var(--border)">
        <i class="ti ti-grip-vertical" style="color:var(--text-secondary)"></i>
        <input type="text" value="${f}" onchange="Panel.editFormaPago(${i}, this.value)" style="flex:1;font-size:12.5px;padding:6px 10px;border:1px solid var(--border-strong);border-radius:8px">
        <button onclick="Panel.delFormaPago(${i})" style="background:none;border:none;cursor:pointer;color:var(--red)">🗑️</button>
      </div>
    `).join('');
  },
  editFormaPago(i, val) { State.formasPago[i] = val; },
  addFormaPago() {
    const nombre = prompt('Nueva forma de pago:');
    if (!nombre) return;
    State.formasPago.push(nombre);
    this.renderFormasPagoList();
  },
  delFormaPago(i) {
    if (!confirm('¿Eliminar esta forma de pago de la lista?')) return;
    State.formasPago.splice(i, 1);
    this.renderFormasPagoList();
  },

  exportarView() {
    return `
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px">Exportar todo a Excel</h3>
      <p style="font-size:11.5px;color:var(--text-secondary);margin-bottom:14px">Descargá un archivo Excel con una pestaña por cada módulo: Ventas, Stock, Reparaciones, Gastos y Cueva. Útil para análisis externos o respaldos puntuales.</p>
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)"><span style="font-size:12.5px"><i class="ti ti-receipt"></i> Ventas</span><span style="font-size:11px;color:var(--text-secondary)">${State.ventas.length} registros</span></div>
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)"><span style="font-size:12.5px"><i class="ti ti-box"></i> Stock</span><span style="font-size:11px;color:var(--text-secondary)">${State.stock.length} registros</span></div>
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)"><span style="font-size:12.5px"><i class="ti ti-tool"></i> Reparaciones</span><span style="font-size:11px;color:var(--text-secondary)">${State.reparaciones.length} registros</span></div>
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)"><span style="font-size:12.5px"><i class="ti ti-arrow-down-circle"></i> Gastos</span><span style="font-size:11px;color:var(--text-secondary)">${State.gastos.length} registros</span></div>
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0"><span style="font-size:12.5px"><i class="ti ti-arrows-exchange"></i> Cueva / cambio</span><span style="font-size:11px;color:var(--text-secondary)">${State.cambios.length} registros</span></div>
        <button class="btn btn-primary" style="width:100%;justify-content:center;margin-top:14px" onclick="Panel.exportarTodoExcel()"><i class="ti ti-file-spreadsheet"></i> Descargar Excel completo</button>
      </div>
    `;
  },

  exportarTodoExcel() {
    if (typeof XLSX === 'undefined') { toast('No se pudo cargar el módulo de exportación. Revisá tu conexión a internet.'); return; }
    const wb = XLSX.utils.book_new();

    const wsVentas = XLSX.utils.json_to_sheet(State.ventas.map(v => ({
      'ID': v.id, 'Fecha': v.fecha, 'Cliente': v.cliente, 'Vendedor': v.vendedor || '',
      'Ítems': v.items.map(i=>i.nombre).join(', '), 'Total USD': v.items.reduce((s,i)=>s+i.precio,0),
      'Estado': v.estado, 'Diferencial tarjeta ARS': (v.pagos||[]).filter(p=>p.esTarjeta).reduce((s,p)=>s+(p.diferencialArs||0),0)
    })));
    XLSX.utils.book_append_sheet(wb, wsVentas, 'Ventas');

    const wsStock = XLSX.utils.json_to_sheet(State.stock.map(p => ({
      'Producto': p.nombre, 'Rubro': Stock.CAT_LABELS[p.cat]||p.cat, 'Stock': State.getStock(p),
      'Costo USD': p.costoUSD, 'Precio USD': p.cotiz ? +(p.precioARS/p.cotiz).toFixed(2) : 0,
      'Proveedor': p.proveedor||'', 'Custodio': p.custodio||'', 'Estado': p.estadoInventario||'disponible'
    })));
    XLSX.utils.book_append_sheet(wb, wsStock, 'Stock');

    const wsRep = XLSX.utils.json_to_sheet(State.reparaciones.map(r => ({
      'ID': r.id, 'Fecha': r.fechaIngreso, 'Cliente': r.cliente, 'Equipo': r.equipo,
      'Estado': Reparaciones.ESTADO_LABEL[r.estado]||r.estado, 'Técnico': r.tecnico||'',
      'Costo MO': r.costoMO||0, 'Precio final': r.precioFinal||0
    })));
    XLSX.utils.book_append_sheet(wb, wsRep, 'Reparaciones');

    const wsGastos = XLSX.utils.json_to_sheet(State.gastos.map(g => ({
      'Fecha': g.fecha, 'Motivo': g.motivo, 'Categoría': Gastos.catObj(g.cat).nombre,
      'Responsable': g.responsable, 'Moneda': g.moneda, 'Monto': g.monto, 'Estado': g.estado,
      'Mes cierre': g.mesCierre||'', 'Es sueldo socio': g.esSueldoSocio?'Sí':'No'
    })));
    XLSX.utils.book_append_sheet(wb, wsGastos, 'Gastos');

    const wsCueva = XLSX.utils.json_to_sheet(State.cambios.map(c => ({
      'Fecha': c.fecha, 'Tipo': Cueva.typeObj(c.tipo)?.label||c.tipo,
      'Origen': `${c.origenP} (${c.origenB})`, 'Entrega': c.entrega,
      'Destino': `${c.destinoP} (${c.destinoB})`, 'Recibe': c.recibe, 'Cotización': c.cotiz
    })));
    XLSX.utils.book_append_sheet(wb, wsCueva, 'Cueva');

    const fecha = new Date().toISOString().split('T')[0];
    XLSX.writeFile(wb, `iPhoneMood-Completo-${fecha}.xlsx`);
    toast('Excel completo descargado.');
  },

  negocioView() {
    return `
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px">Datos del negocio</h3>
      <div class="card">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
          <div><label style="font-size:11px;color:var(--text-secondary);font-weight:600">Nombre</label><input type="text" value="iPhoneMood" style="width:100%;font-size:12px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px;margin-top:4px"></div>
          <div><label style="font-size:11px;color:var(--text-secondary);font-weight:600">Email</label><input type="text" value="iphonemood.ar@gmail.com" style="width:100%;font-size:12px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px;margin-top:4px"></div>
        </div>
        <div><label style="font-size:11px;color:var(--text-secondary);font-weight:600">Dirección</label><input type="text" value="Julio Argentino Roca 700, Granadero Baigorria, Santa Fe" style="width:100%;font-size:12px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px;margin-top:4px"></div>
      </div>
    `;
  },

  usuariosView() {
    const esAdmin = !!(window.Auth && Auth.usuario && Auth.usuario.esAdmin);
    return `
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px">Usuarios y accesos</h3>
      <div style="background:var(--blue-light);border-radius:8px;padding:10px 12px;margin-bottom:14px;font-size:11.5px;color:var(--blue)">
        <i class="ti ti-info-circle"></i> Solo las cuentas de Gmail listadas acá pueden iniciar sesión en la app. Si alguien intenta entrar con un email que no está en esta lista, va a ver un mensaje de acceso denegado.
      </div>
      <div id="usuarios-list" style="margin-bottom:14px"><div class="empty-state"><i class="ti ti-loader-2"></i>Cargando usuarios...</div></div>
      ${esAdmin ? '' : `<div style="background:var(--bg-elevated);border:1px solid var(--border);border-radius:8px;padding:10px 12px;font-size:11.5px;color:var(--text-secondary)">
        <i class="ti ti-lock"></i> Solo los administradores (Angel y Franco) pueden dar, modificar o quitar accesos.</div>`}
      <div class="card" style="${esAdmin ? '' : 'display:none'}">
        <div class="card-title" style="margin-bottom:10px"><i class="ti ti-user-plus"></i> Agregar acceso</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
          <div><label style="font-size:11px;color:var(--text-secondary);font-weight:600">Email de Gmail</label><input type="email" id="new-user-email" placeholder="persona@gmail.com" style="width:100%;font-size:12px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px;margin-top:4px"></div>
          <div><label style="font-size:11px;color:var(--text-secondary);font-weight:600">Nombre (opcional)</label><input type="text" id="new-user-nombre" placeholder="ej: Valen" style="width:100%;font-size:12px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px;margin-top:4px"></div>
        </div>
        <button class="btn btn-primary" onclick="Panel.agregarUsuario()"><i class="ti ti-plus"></i> Dar acceso</button>
      </div>
    `;
  },

  async cargarUsuarios() {
    const usuarios = await Auth.listarUsuariosAutorizados();
    const host = document.getElementById('usuarios-list');
    if (!host) return;
    if (!usuarios.length) { host.innerHTML = `<div class="empty-state"><i class="ti ti-user-off"></i>Todavía no hay usuarios autorizados cargados</div>`; return; }
    // Solo un administrador ve los controles, y nunca sobre sí mismo ni sobre otro administrador (la base lo exige igual).
    const yo = String((Auth.usuario && Auth.usuario.email) || '').toLowerCase();
    const puede = (u) => !!(Auth.usuario && Auth.usuario.esAdmin) && !u.es_admin && String(u.email || '').toLowerCase() !== yo
      && /^[0-9A-Za-z-]{1,64}$/.test(String(u.id));   // el id va dentro de un onclick: solo letras, números y guiones
    const esc = State.esc;
    host.innerHTML = usuarios.map(u => `
      <div style="display:flex;align-items:center;gap:10px;background:var(--bg-elevated);border:1px solid var(--border);border-radius:10px;padding:10px 14px;margin-bottom:8px">
        <div class="av">${esc((u.nombre || u.email || '').substring(0,2).toUpperCase())}</div>
        <div style="flex:1;min-width:0">
          <div style="font-size:12.5px;font-weight:600">${esc(u.nombre || '(sin nombre)')}${u.es_admin ? ' <span class="badge b-blue">Admin</span>' : ''}</div>
          <div style="font-size:11px;color:var(--text-secondary);word-break:break-all">${esc(u.email)}</div>
        </div>
        ${puede(u)
          ? `<span class="badge ${u.activo ? 'b-green' : 'b-gray'}" style="cursor:pointer" onclick="Panel.toggleUsuario('${esc(u.id)}', ${!u.activo})">${u.activo ? 'Activo' : 'Inactivo'}</span>
             <button class="btn btn-sm" style="color:var(--red)" onclick="Panel.quitarUsuario('${esc(u.id)}')">🗑️</button>`
          : `<span class="badge ${u.activo ? 'b-green' : 'b-gray'}">${u.activo ? 'Activo' : 'Inactivo'}</span>`}
      </div>
    `).join('');
  },

  async agregarUsuario() {
    const emailInput = document.getElementById('new-user-email');
    const nombreInput = document.getElementById('new-user-nombre');
    const email = emailInput.value.trim().toLowerCase();
    const nombre = nombreInput.value.trim();
    if (!email || !email.includes('@')) { alert('Ingresá un email válido.'); return; }

    const { error } = await Auth.agregarUsuarioAutorizado(email, nombre);
    if (error) {
      if (error.code === '23505') alert('Ese email ya tiene acceso autorizado.');
      else if (error.code === '42501' || /row-level security/i.test(error.message || '')) alert('Solo los administradores pueden dar acceso.');
      else { alert('Hubo un problema agregando el usuario.'); console.error(error); }
      return;
    }
    emailInput.value = '';
    nombreInput.value = '';
    this.cargarUsuarios();
    toast(`${email} ya puede iniciar sesión en la app con su cuenta de Google.`);
  },

  mensajeUsuarios(error) {
    const m = String((error && error.message) || '');
    if (/USUARIOS_PROPIO/.test(m)) return 'No podés modificarte ni quitarte el acceso a vos mismo.';
    if (/USUARIOS_OTRO_ADMIN/.test(m)) return 'Un administrador no se modifica ni se quita desde acá.';
    if (/USUARIOS_ADMIN_SOLO_SQL/.test(m)) return 'Los administradores se nombran desde la base, no desde acá.';
    return 'Solo los administradores pueden modificar o quitar accesos.';
  },

  async toggleUsuario(id, nuevoEstado) {
    const { error } = await Auth.toggleUsuarioActivo(id, nuevoEstado);
    if (error) alert(this.mensajeUsuarios(error));
    this.cargarUsuarios();
  },

  async quitarUsuario(id) {
    if (!confirm('¿Quitar este acceso? Esa persona ya no va a poder iniciar sesión.')) return;
    const { error } = await Auth.quitarUsuarioAutorizado(id);
    if (error) alert(this.mensajeUsuarios(error));
    this.cargarUsuarios();
  },

  // ── LOGO Y TIPOGRAFÍA ─────────────────────────────────────────────────────

  FUENTES: [
    { id: 'system',       label: 'Sistema (SF Pro / Helvetica)', stack: '-apple-system,"SF Pro Display","Helvetica Neue",sans-serif', google: null },
    { id: 'inter',        label: 'Inter',        stack: '"Inter",sans-serif',        google: 'Inter:wght@400;500;600;700;800' },
    { id: 'poppins',      label: 'Poppins',      stack: '"Poppins",sans-serif',      google: 'Poppins:wght@400;500;600;700;800' },
    { id: 'nunito',       label: 'Nunito',       stack: '"Nunito",sans-serif',       google: 'Nunito:wght@400;500;600;700;800' },
    { id: 'montserrat',   label: 'Montserrat',   stack: '"Montserrat",sans-serif',   google: 'Montserrat:wght@400;500;600;700;800' },
    { id: 'raleway',      label: 'Raleway',      stack: '"Raleway",sans-serif',      google: 'Raleway:wght@400;500;600;700;800' },
    { id: 'dm-sans',      label: 'DM Sans',      stack: '"DM Sans",sans-serif',      google: 'DM+Sans:wght@400;500;600;700;800' },
    { id: 'plus-jakarta', label: 'Plus Jakarta Sans', stack: '"Plus Jakarta Sans",sans-serif', google: 'Plus+Jakarta+Sans:wght@400;500;600;700;800' },
    { id: 'geist',        label: 'Geist',        stack: '"Geist",sans-serif',        google: 'Geist:wght@400;500;600;700;800' },
    { id: 'lato',         label: 'Lato',         stack: '"Lato",sans-serif',         google: 'Lato:wght@400;700' },
    { id: 'roboto',       label: 'Roboto',       stack: '"Roboto",sans-serif',       google: 'Roboto:wght@400;500;700' },
  ],

  marcaView() {
    const logoActual = localStorage.getItem('im_logo_b64') || '';
    const fuenteActual = localStorage.getItem('im_fuente') || 'system';
    const fuente = this.FUENTES.find(f => f.id === fuenteActual) || this.FUENTES[0];

    return `
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:18px;border-bottom:1px solid var(--border);padding-bottom:8px">Logo y tipografía</h3>

      <!-- LOGO -->
      <div style="margin-bottom:28px">
        <div style="font-size:13px;font-weight:700;margin-bottom:4px">Logo de la marca</div>
        <div style="font-size:11px;color:var(--text-secondary);margin-bottom:14px">Se usa en el sidebar y en todos los recibos generados. Formatos: PNG, JPG, SVG. Recomendado: fondo transparente.</div>

        <div style="display:flex;align-items:flex-start;gap:20px;flex-wrap:wrap">
          <!-- Preview actual -->
          <div style="display:flex;flex-direction:column;align-items:center;gap:8px">
            <div style="width:80px;height:80px;border-radius:16px;background:#1a1a1a;display:flex;align-items:center;justify-content:center;overflow:hidden;border:1px solid var(--border)" id="marca-logo-preview">
              ${logoActual
                ? `<img src="${logoActual}" style="width:60px;height:60px;object-fit:contain">`
                : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 245" width="44" height="54"><path d="M100,18 C86,4 64,7 61,22 C58,37 71,48 83,43 C76,56 60,60 48,82 C33,108 34,140 50,162 C62,180 80,190 96,190 C108,190 116,184 124,184 C132,184 140,190 154,190 C171,190 189,176 199,154 C173,141 173,105 199,93 C189,65 168,55 150,59 C140,61 132,69 124,69 C116,69 108,61 96,59 C87,57 79,48 83,35 C87,22 100,18 100,18 Z" fill="#fff"/><path d="M104,4 C104,4 117,-1 128,10 C139,21 131,40 118,38 C109,36 99,20 104,4 Z" fill="#fff"/></svg>`}
            </div>
            <div style="font-size:10px;color:var(--text-secondary)">Vista previa</div>
          </div>

          <!-- Acciones -->
          <div style="display:flex;flex-direction:column;gap:8px">
            <label class="btn btn-primary" style="cursor:pointer">
              <i class="ti ti-upload"></i> Subir logo
              <input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" style="display:none" onchange="Panel._subirLogo(this)">
            </label>
            ${logoActual ? `<button class="btn" style="color:var(--red)" onclick="Panel._quitarLogo()">🗑️ Quitar logo</button>` : ''}
            <div style="font-size:10px;color:var(--text-secondary);max-width:220px">Máx. 2MB. Para mejores resultados usá un logo cuadrado con fondo transparente (PNG).</div>
          </div>
        </div>

        <!-- Preview sidebar simulado -->
        <div style="margin-top:16px;background:var(--bg-secondary);border:1px solid var(--border);border-radius:10px;padding:14px;display:inline-flex;align-items:center;gap:10px">
          <div style="width:36px;height:36px;border-radius:9px;background:#1a1a1a;display:flex;align-items:center;justify-content:center;overflow:hidden;flex-shrink:0" id="marca-sidebar-preview">
            ${logoActual
              ? `<img src="${logoActual}" style="width:26px;height:26px;object-fit:contain">`
              : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 245" width="22" height="26"><path d="M100,18 C86,4 64,7 61,22 C58,37 71,48 83,43 C76,56 60,60 48,82 C33,108 34,140 50,162 C62,180 80,190 96,190 C108,190 116,184 124,184 C132,184 140,190 154,190 C171,190 189,176 199,154 C173,141 173,105 199,93 C189,65 168,55 150,59 C140,61 132,69 124,69 C116,69 108,61 96,59 C87,57 79,48 83,35 C87,22 100,18 100,18 Z" fill="#fff"/><path d="M104,4 C104,4 117,-1 128,10 C139,21 131,40 118,38 C109,36 99,20 104,4 Z" fill="#fff"/></svg>`}
          </div>
          <div>
            <div style="font-size:13px;font-weight:600">iPhoneMood</div>
            <div style="font-size:11px;color:var(--text-secondary)">Rosario · CRM</div>
          </div>
          <div style="font-size:10px;color:var(--text-tertiary);margin-left:8px">← así se ve en el sidebar</div>
        </div>
      </div>

      <!-- TIPOGRAFÍA -->
      <div>
        <div style="font-size:13px;font-weight:700;margin-bottom:4px">Tipografía</div>
        <div style="font-size:11px;color:var(--text-secondary);margin-bottom:14px">Afecta toda la plataforma y los recibos generados. La fuente se carga desde Google Fonts.</div>

        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;margin-bottom:16px">
          ${this.FUENTES.map(f => `
            <div onclick="Panel._previewFuente('${f.id}')" id="fuente-card-${f.id}"
              style="border:2px solid ${fuenteActual===f.id?'var(--blue)':'var(--border)'};background:${fuenteActual===f.id?'var(--blue-light)':'var(--bg)'};border-radius:10px;padding:12px 14px;cursor:pointer;transition:border .1s">
              <div style="font-size:15px;font-weight:700;font-family:${f.stack};color:${fuenteActual===f.id?'var(--blue)':'var(--text)'};margin-bottom:3px">${f.label}</div>
              <div style="font-size:11px;font-family:${f.stack};color:var(--text-secondary)">Aa Bb Cc 0123</div>
            </div>`).join('')}
        </div>

        <!-- Preview texto con fuente seleccionada -->
        <div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:10px;padding:16px;margin-bottom:14px">
          <div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px">Vista previa</div>
          <div id="fuente-preview-text" style="font-family:${fuente.stack}">
            <div style="font-size:20px;font-weight:700;margin-bottom:4px">iPhoneMood CRM</div>
            <div style="font-size:13px;margin-bottom:2px">Ventas · Stock · Cajas · Reparaciones</div>
            <div style="font-size:11px;color:var(--text-secondary)">Total venta: USD 820 · Pagado · Recibo N° 9</div>
          </div>
        </div>

        <button class="btn btn-primary" onclick="Panel._guardarFuente()"><i class="ti ti-device-floppy"></i> Aplicar tipografía</button>
        <div style="font-size:10px;color:var(--text-secondary);margin-top:6px">El cambio se aplica al instante y se guarda para todas las sesiones.</div>
      </div>
    `;
  },

  _initMarcaPreview() {
    // Pre-carga las fuentes de Google para que se vean en el preview antes de aplicar
    this.FUENTES.filter(f => f.google).forEach(f => {
      const id = `gfont-preview-${f.id}`;
      if (!document.getElementById(id)) {
        const link = document.createElement('link');
        link.id = id;
        link.rel = 'stylesheet';
        link.href = `https://fonts.googleapis.com/css2?family=${f.google}&display=swap`;
        document.head.appendChild(link);
      }
    });
  },

  _subirLogo(input) {
    const file = input.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast('El archivo es muy grande. Máximo 2MB.'); return; }
    const reader = new FileReader();
    reader.onload = (e) => {
      const b64 = e.target.result;
      localStorage.setItem('im_logo_b64', b64);
      // Actualizar sidebar en vivo
      Panel._aplicarLogoSidebar(b64);
      // Refrescar el panel
      Panel.renderBody();
      toast('Logo actualizado.');
    };
    reader.readAsDataURL(file);
  },

  _quitarLogo() {
    if (!confirm('¿Quitar el logo personalizado y volver al logo por defecto?')) return;
    localStorage.removeItem('im_logo_b64');
    Panel._aplicarLogoSidebar(null);
    Panel.renderBody();
    toast('Logo eliminado. Se usa el logo por defecto.');
  },

  _aplicarLogoSidebar(b64) {
    const sbLogo = document.querySelector('.sb-logo');
    if (!sbLogo) return;
    if (b64) {
      sbLogo.innerHTML = `<img src="${b64}" style="width:26px;height:26px;object-fit:contain">`;
    } else {
      sbLogo.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 245" width="26" height="26"><path d="M100,18 C86,4 64,7 61,22 C58,37 71,48 83,43 C76,56 60,60 48,82 C33,108 34,140 50,162 C62,180 80,190 96,190 C108,190 116,184 124,184 C132,184 140,190 154,190 C171,190 189,176 199,154 C173,141 173,105 199,93 C189,65 168,55 150,59 C140,61 132,69 124,69 C116,69 108,61 96,59 C87,57 79,48 83,35 C87,22 100,18 100,18 Z" fill="#fff"/><path d="M104,4 C104,4 117,-1 128,10 C139,21 131,40 118,38 C109,36 99,20 104,4 Z" fill="#fff"/></svg>`;
    }
  },

  _previewFuente(id) {
    const fuente = this.FUENTES.find(f => f.id === id);
    if (!fuente) return;
    // Resaltar card seleccionada
    this.FUENTES.forEach(f => {
      const card = document.getElementById(`fuente-card-${f.id}`);
      if (!card) return;
      const sel = f.id === id;
      card.style.borderColor = sel ? 'var(--blue)' : 'var(--border)';
      card.style.background = sel ? 'var(--blue-light)' : 'var(--bg)';
      card.querySelector('div').style.color = sel ? 'var(--blue)' : 'var(--text)';
    });
    // Actualizar preview
    const prev = document.getElementById('fuente-preview-text');
    if (prev) prev.style.fontFamily = fuente.stack;
    // Guardar selección temporal
    this._fuenteSelTemp = id;
  },

  _guardarFuente() {
    const id = this._fuenteSelTemp || localStorage.getItem('im_fuente') || 'system';
    const fuente = this.FUENTES.find(f => f.id === id);
    if (!fuente) return;
    localStorage.setItem('im_fuente', id);
    Panel.aplicarFuente(id);
    toast(`Tipografía "${fuente.label}" aplicada.`);
  },

  aplicarFuente(id) {
    const fuente = this.FUENTES.find(f => f.id === (id || localStorage.getItem('im_fuente') || 'system'));
    if (!fuente) return;
    // Cargar Google Font si hace falta
    if (fuente.google) {
      const linkId = 'gfont-active';
      let link = document.getElementById(linkId);
      if (!link) { link = document.createElement('link'); link.id = linkId; link.rel = 'stylesheet'; document.head.appendChild(link); }
      link.href = `https://fonts.googleapis.com/css2?family=${fuente.google}&display=swap`;
    }
    // Aplicar al :root
    document.documentElement.style.setProperty('--font', fuente.stack);
  },

  cargarMarcaAlInicio() {
    // Logo
    const logo = localStorage.getItem('im_logo_b64');
    if (logo) this._aplicarLogoSidebar(logo);
    // Fuente
    this.aplicarFuente(localStorage.getItem('im_fuente') || 'system');
  },
};


window.Panel = Panel;

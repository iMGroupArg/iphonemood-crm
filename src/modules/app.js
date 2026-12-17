import './supabase-config.js';
import './state.js';
import './portapapeles.js';
import './movil.js';
import './avisos.js';
import './avisos-clientes.js';
import './dashboard.js';
import './stock.js';
import './ventas.js';
import './reparaciones.js';
import './gastos.js';
import './cueva.js';
import './cajas.js';
import './cashflow.js';
import './panel.js';
import './mm-panel.js';
import './capital.js';
import './clientes.js';
import './proveedores.js';
import './turnos.js';
import './cuentacorriente.js';
import './adelantos.js';
import './reportes.js';
import './presupuestos.js';
import './blog.js';
import './meli.js';
import './meli-vincular.js';
import './meli-ordenes.js';
import './meli-adelantos.js';
import './meli-facturas.js';
import './meli-emitidas.js';
import './meli-comparar.js';
import './tiendanube.js';
import './meli-pdf.js';
import './liberaciones.js';
import './actividades.js';
import './agentes.js';
import Bandeja from './bandeja.js';

const App = {
  PAGES: {
    dashboard: { title: 'Panel general', module: Dashboard },
    ventas: { title: 'Ventas', module: Ventas },
    stock: { title: 'Stock', module: Stock },
    reparaciones: { title: 'Reparaciones', module: Reparaciones },
    gastos: { title: 'Gastos', module: Gastos },
    cueva: { title: 'Cueva / cambio de divisas', module: Cueva },
    cajas: { title: 'Cajas', module: Cajas },
    cashflow: { title: 'Cash flow', module: CashFlow },
    capital: { title: 'Capital & Inversiones', module: Capital },
    clientes: { title: 'Clientes', module: Clientes },
    proveedores: { title: 'Proveedores', module: Proveedores },
    turnos: { title: 'Turnos', module: Turnos },
    cuentacorriente: { title: 'Cuenta Corriente', module: CuentaCorriente },
    adelantos: { title: 'Adelantos de socios', module: Adelantos },
    bandeja: { title: 'Bandeja WhatsApp', module: Bandeja },
    presupuestos: { title: 'Presupuestos', module: Presupuestos },
    reportes: { title: 'Reportes', module: Reportes },
    blog: { title: 'Blog', module: Blog },
    meli: { title: 'Mercado Libre', module: Meli },
    actividades: { title: 'Actividades', module: Actividades },
    avisos: { title: 'Avisos a clientes', module: AvisosClientes },
    agentes: { title: 'Agentes', module: Agentes },
    panel: { title: 'Panel de control', module: Panel },
  },

  async init() {
    const session = await Auth.obtenerSesionActual();
    if (!session) {
      this.mostrarLogin();
      return;
    }
    await this.validarYArrancar(session);

    // SIGNED_IN puede dispararse al volver a la pestaña (token refresh). Solo arrancar si no hay sesión activa.
    Auth.escucharCambiosDeSesion(async (event, session) => {
      if (event === 'SIGNED_IN' && session && !Auth.usuario) {
        await this.validarYArrancar(session);
      }
      if (event === 'SIGNED_OUT') {
        window.location.reload();
      }
    });
  },

  mostrarLogin(mensaje) {
    document.getElementById('login-screen').style.display = 'flex';
    document.getElementById('app-shell').style.display = 'none';
    if (mensaje) document.getElementById('login-status').textContent = mensaje;
  },

  async validarYArrancar(session) {
    const email = session.user.email;
    const statusEl = document.getElementById('login-status');
    if (statusEl) statusEl.textContent = 'Verificando acceso...';

    const autorizado = await Auth.emailEstaAutorizado(email);
    if (!autorizado) {
      this.mostrarLogin(`El usuario ${email} no tiene acceso autorizado a iPhoneMood. Pedile al administrador que lo agregue desde el Panel de control.`);
      document.getElementById('login-google-btn').innerHTML = `<i class="ti ti-logout"></i> Probar con otra cuenta`;
      document.getElementById('login-google-btn').onclick = () => Auth.cerrarSesion();
      return;
    }

    Auth.usuario = {
      email,
      nombre: autorizado.nombre || session.user.user_metadata?.full_name || email.split('@')[0],
      avatarUrl: session.user.user_metadata?.avatar_url || '',
      // Administrador del CRM (script 50): solo ellos administran usuarios. La base lo exige igual; esto solo ordena la pantalla.
      esAdmin: autorizado.es_admin === true
    };

    document.getElementById('login-screen').style.display = 'none';
    document.getElementById('app-shell').style.display = 'flex';
    document.getElementById('user-avatar').textContent = Auth.usuario.nombre.substring(0, 2).toUpperCase();
    document.getElementById('user-name').textContent = Auth.usuario.nombre;
    document.getElementById('user-email-full').textContent = Auth.usuario.email;

    document.querySelectorAll('.nav-item').forEach(item => {
      item.addEventListener('click', () => this.goTo(item.dataset.page));
    });
    window.Movil?.iniciar();   // barra inferior del celular (en escritorio no dibuja nada)

    const container = document.getElementById('pages');
    container.innerHTML = `<div class="empty-state" style="margin:auto"><i class="ti ti-loader-2" style="font-size:32px"></i><div style="margin-top:8px">Cargando datos desde la base...</div></div>`;
    container.style.display = 'flex';
    container.style.alignItems = 'center';
    container.style.justifyContent = 'center';
    container.style.flex = '1';

    // Cotización blue en tiempo real (bluelytics — misma fuente que dolarito.ar)
    this.actualizarCotizacion();
    setInterval(() => this.actualizarCotizacion(), 5 * 60 * 1000); // refresca cada 5 min

    try {
      await DB.cargarTodo();
    } catch (err) {
      console.error('Error cargando datos de Supabase', err);
      container.innerHTML = `<div class="empty-state" style="margin:auto"><i class="ti ti-alert-triangle"></i>No se pudo conectar con la base de datos. Revisá tu conexión a internet y recargá la página.</div>`;
      return;
    }

    State.iniciarVigilanciaCaja();   // cierra dudas de red de movimientos de caja que quedaron sin confirmar

    document.getElementById('topbar-blue').textContent = State.refBlue.toLocaleString('es-AR');
    document.getElementById('topbar-usdt').textContent = State.refUsdt.toLocaleString('es-AR');
    Panel.cargarMarcaAlInicio();
    this.goTo('dashboard');
    Promise.resolve(window.Agentes?.cargar?.()).catch(() => {}).then(() => window.Agentes?.actualizarBadge?.());
    // Las actividades se leen primero: el aviso de apertura las incluye («tenés N transferencias pendientes»).
    Promise.resolve(window.Actividades?.cargar?.()).catch(() => {}).then(() => {
      window.Actividades?.actualizarBadge?.();
      window.Liberaciones?.avisoAlAbrir?.();
    });

    // Si la página se recargó sola mientras había una venta a medio cargar
    // (por ejemplo, el navegador descargó la pestaña por inactividad), avisamos
    // con un banner FIJO (no un toast que desaparece solo) para que no se pierda
    // aunque el usuario tarde en volver a mirar la pantalla.
    this.chequearBorradorVentaPendiente();
  },

  async actualizarCotizacion() {
    // Muestra cotizaciones de mercado en tiempo real (dolarapi.com = misma fuente que dolarito.ar).
    // NO pisa State.refBlue / State.refUsdt — esos los controla el usuario desde Panel.
    const elBlue = document.getElementById('topbar-blue');
    const elUsdt = document.getElementById('topbar-usdt');
    // Mientras carga: muestra los valores manuales guardados
    if (elBlue) elBlue.textContent = `$ ${State.refBlue.toLocaleString('es-AR')}`;
    if (elUsdt) elUsdt.textContent = `$ ${State.refUsdt.toLocaleString('es-AR')}`;
    try {
      const [blueRes, criptoRes] = await Promise.all([
        fetch('https://dolarapi.com/v1/dolares/blue'),
        fetch('https://dolarapi.com/v1/dolares/cripto'),
      ]);
      if (!blueRes.ok) State.mercadoBlue = null;   // respuesta fallida: no se conserva el valor anterior
      if (blueRes.ok) {
        const blue = await blueRes.json();
        const compra = Math.round(blue.compra);
        const venta  = Math.round(blue.venta);
        // Para el cuadro «Procesar» de Mercado Libre: solo un valor válido y con su hora.
        State.mercadoBlue = (Number.isFinite(venta) && venta > 0) ? { valor: venta, en: Date.now() } : null;
        if (elBlue) {
          elBlue.textContent = `$ ${venta.toLocaleString('es-AR')}`;
          elBlue.title = `Comprá $${compra.toLocaleString('es-AR')} · Vendé $${venta.toLocaleString('es-AR')} · Tu ref: $${State.refBlue.toLocaleString('es-AR')}`;
        }
      }
      if (criptoRes.ok) {
        const cripto = await criptoRes.json();
        const compra = Math.round(cripto.compra);
        const venta  = Math.round(cripto.venta);
        if (!State._refUsdtCustomizado) State.refUsdt = venta;
        if (elUsdt) {
          elUsdt.textContent = `$ ${venta.toLocaleString('es-AR')}`;
          elUsdt.title = `Comprá $${compra.toLocaleString('es-AR')} · Vendé $${venta.toLocaleString('es-AR')} · Tu ref: $${State.refUsdt.toLocaleString('es-AR')}`;
        }
      }
    } catch (e) {
      // silencioso — queda con los valores manuales
      State.mercadoBlue = null;   // sin dato fiable, el atajo «Blue de mercado hoy» no se ofrece
    }
  },

  chequearBorradorVentaPendiente() {
    const borradorPendiente = Ventas.hayBorradorPendiente();
    const tieneAlgo = borradorPendiente && borradorPendiente.draft && (borradorPendiente.draft.items?.length || borradorPendiente.draft.cliente);
    const existing = document.getElementById('borrador-venta-banner');
    if (existing) existing.remove();
    if (!tieneAlgo) return;

    const banner = document.createElement('div');
    banner.id = 'borrador-venta-banner';
    banner.style.cssText = 'background:var(--amber-light);border-bottom:2px solid var(--amber);padding:10px 20px;display:flex;align-items:center;justify-content:center;gap:14px;flex-wrap:wrap;font-size:12.5px;color:var(--amber-dark);flex-shrink:0';
    const items = borradorPendiente.draft.items?.length || 0;
    banner.innerHTML = `
      <span><i class="ti ti-alert-triangle"></i> Tenés una venta sin terminar para <b>${borradorPendiente.draft.cliente || 'un cliente'}</b> (${items} ítem(s)). La página se reinició antes de que la confirmaras.</span>
      <button class="btn btn-sm btn-primary" onclick="App.continuarVentaPendiente()">Continuar venta</button>
      <button class="btn btn-sm" onclick="App.descartarVentaPendiente()">Descartar</button>
    `;
    // Lo insertamos como primer hijo de .main (la columna vertical: topbar + contenido),
    // antes de la topbar — así empuja todo hacia abajo en vez de romper el layout horizontal.
    const main = document.querySelector('.main');
    if (main) main.insertBefore(banner, main.firstChild);
  },

  continuarVentaPendiente() {
    document.getElementById('borrador-venta-banner')?.remove();
    this.goTo('ventas');
    setTimeout(() => Ventas.openNew(), 100);
  },

  descartarVentaPendiente() {
    Ventas.borrarBorrador();
    document.getElementById('borrador-venta-banner')?.remove();
  },

  toggleUserMenu() {
    const dd = document.getElementById('user-menu-dropdown');
    dd.style.display = dd.style.display === 'none' ? 'block' : 'none';
  },

  toggleSidebar() {
    document.getElementById('sidebar').classList.toggle('open');
    document.getElementById('sidebar-overlay').classList.toggle('show');
  },
  closeSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebar-overlay').classList.remove('show');
  },

  goTo(pageKey) {
    const page = this.PAGES[pageKey];
    if (!page) return;
    // limpiar módulo actual si tiene destroy (ej. timers de Bandeja)
    if (this._currentPage && this.PAGES[this._currentPage]?.module?.destroy) {
      this.PAGES[this._currentPage].module.destroy();
    }
    this._currentPage = pageKey;
    document.getElementById('page-title').textContent = page.title;
    document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.page === pageKey));
    const container = document.getElementById('pages');
    container.innerHTML = '';
    container.className = '';
    const pageEl = document.createElement('div');
    pageEl.style.flex = '1';
    pageEl.style.display = 'flex';
    pageEl.style.flexDirection = 'column';
    pageEl.style.overflow = 'hidden';
    pageEl.style.width = '100%';
    pageEl.appendChild(page.module.render());
    container.appendChild(pageEl);
    container.style.display = 'flex';
    container.style.flex = '1';
    container.style.flexDirection = 'column';
    container.style.overflow = 'hidden';
    container.style.alignItems = 'stretch';
    container.style.justifyContent = 'flex-start';
    this.closeSidebar();
    document.getElementById('user-menu-dropdown').style.display = 'none';
    window.Movil?.sincronizar(pageKey);
    document.body.dataset.pagina = pageKey;   // permite darle a cada pantalla su estilo de escritorio (movil.css)
    this.actualizarBadges();
  },

  actualizarBadges() {
    const repListas = (State.reparaciones || []).filter(r => r.estado === 'listo').length;
    const badge = document.getElementById('badge-reparaciones');
    if (badge) {
      if (repListas > 0) {
        badge.textContent = repListas;
        badge.style.display = 'inline-flex';
      } else {
        badge.style.display = 'none';
      }
    }
    const ventasAbiertas = (State.ventas || []).filter(v => v.estado === 'abierta' && v.tipoVenta !== 'mercadolibre').length;   // las de Mercado Libre abiertas no son cobros que perseguir
    const badgeVentas = document.getElementById('badge-ventas');
    if (badgeVentas) {
      if (ventasAbiertas > 0) {
        badgeVentas.textContent = ventasAbiertas;
        badgeVentas.style.display = 'inline-flex';
      } else {
        badgeVentas.style.display = 'none';
      }
    }
    const badgeCC = document.getElementById('badge-cc');
    if (badgeCC && typeof CuentaCorriente !== 'undefined') {
      const con = CuentaCorriente.getClientesConDeuda().length;
      if (con > 0) { badgeCC.textContent = con; badgeCC.style.display = 'inline-flex'; }
      else { badgeCC.style.display = 'none'; }
    }
    const badgeAd = document.getElementById('badge-adelantos');
    if (badgeAd) {
      const pend = (State.adelantos || []).filter(a => a.estado === 'pendiente').length;
      if (pend > 0) { badgeAd.textContent = pend; badgeAd.style.display = 'inline-flex'; }
      else { badgeAd.style.display = 'none'; }
    }
    window.Liberaciones?.actualizarBadge?.();
    window.Actividades?.actualizarBadge?.();
    window.Agentes?.actualizarBadge?.();
  }
};

document.addEventListener('click', (e) => {
  const menu = document.getElementById('user-menu');
  const dd = document.getElementById('user-menu-dropdown');
  if (menu && dd && !menu.contains(e.target)) dd.style.display = 'none';
});

document.addEventListener('DOMContentLoaded', () => App.init());

// ── Búsqueda global ───────────────────────────────────────
const Search = {
  // Guardamos los resultados para event delegation (evita bugs con IDs string como R020)
  _results: [],

  open() {
    document.getElementById('search-overlay').classList.add('open');
    const input = document.getElementById('search-input');
    input.value = '';
    document.getElementById('search-results').innerHTML = '';
    this._results = [];
    setTimeout(() => input.focus(), 60);
    document.addEventListener('keydown', Search._onKeydown);
  },

  close() {
    document.getElementById('search-overlay').classList.remove('open');
    document.removeEventListener('keydown', Search._onKeydown);
  },

  _onKeydown(e) {
    if (e.key === 'Escape') Search.close();
  },

  handleOverlayClick(e) {
    if (e.target === document.getElementById('search-overlay')) Search.close();
  },

  onInput(q) {
    const container = document.getElementById('search-results');
    q = q.trim();
    if (q.length < 2) { container.innerHTML = ''; this._results = []; return; }
    const lower = q.toLowerCase();

    const ventas = (State.ventas || []).filter(v =>
      v.cliente?.toLowerCase().includes(lower) || String(v.id).includes(lower)
    ).slice(0, 5);

    const stock = (State.stock || []).filter(p =>
      p.nombre?.toLowerCase().includes(lower) ||
      (p.imeis || []).some(i => i.toLowerCase().includes(lower))
    ).slice(0, 5);

    const reps = (State.reparaciones || []).filter(r =>
      r.cliente?.toLowerCase().includes(lower) ||
      r.equipo?.toLowerCase().includes(lower) ||
      String(r.id).includes(lower)
    ).slice(0, 5);

    // Guardamos los resultados indexados para event delegation
    this._results = [
      ...ventas.map(v => ({ type: 'venta', id: v.id })),
      ...stock.map(p => ({ type: 'stock', id: p.id })),
      ...reps.map(r => ({ type: 'rep', id: r.id })),
    ];

    if (!ventas.length && !stock.length && !reps.length) {
      container.innerHTML = `<div class="search-empty">Sin resultados para <b>"${q}"</b></div>`;
      return;
    }

    let html = '';
    let idx = 0;

    if (ventas.length) {
      html += `<div class="search-section-label">Ventas</div>`;
      ventas.forEach(v => {
        const total = (v.items || []).reduce((s, i) => s + i.precio, 0);
        html += `<div class="search-item" data-idx="${idx++}">
          <div class="search-item-icon ic-ventas"><i class="ti ti-receipt"></i></div>
          <div class="search-item-text">
            <div class="search-item-title">${v.cliente || '—'}</div>
            <div class="search-item-sub">#${v.id} · ${v.fecha} · USD ${total.toFixed(0)} · ${v.estado}</div>
          </div>
          <i class="ti ti-chevron-right search-arrow"></i>
        </div>`;
      });
    }

    if (stock.length) {
      if (ventas.length) html += `<div class="search-divider"></div>`;
      html += `<div class="search-section-label">Stock</div>`;
      stock.forEach(p => {
        const imeiMatch = (p.imeis || []).find(i => i.toLowerCase().includes(lower));
        const sub = imeiMatch
          ? `IMEI: ${imeiMatch}`
          : `${p.cat?.toUpperCase() || ''} · ${State.getStock(p)} uds · USD ${p.costoUSD}`;
        html += `<div class="search-item" data-idx="${idx++}">
          <div class="search-item-icon ic-stock"><i class="ti ti-box"></i></div>
          <div class="search-item-text">
            <div class="search-item-title">${p.nombre}</div>
            <div class="search-item-sub">${sub}</div>
          </div>
          <i class="ti ti-chevron-right search-arrow"></i>
        </div>`;
      });
    }

    if (reps.length) {
      if (ventas.length || stock.length) html += `<div class="search-divider"></div>`;
      html += `<div class="search-section-label">Reparaciones</div>`;
      reps.forEach(r => {
        html += `<div class="search-item" data-idx="${idx++}">
          <div class="search-item-icon ic-reparaciones"><i class="ti ti-tool"></i></div>
          <div class="search-item-text">
            <div class="search-item-title">${r.cliente} — ${r.equipo}</div>
            <div class="search-item-sub">#${r.id} · ${r.fechaIngreso} · ${r.estado}</div>
          </div>
          <i class="ti ti-chevron-right search-arrow"></i>
        </div>`;
      });
    }

    container.innerHTML = html;

    // Event delegation: un solo listener en el contenedor
    container.querySelectorAll('.search-item').forEach(el => {
      el.addEventListener('click', () => {
        const item = this._results[Number(el.dataset.idx)];
        if (!item) return;
        if (item.type === 'venta')  this._goVenta(item.id);
        if (item.type === 'stock')  this._goStock(item.id);
        if (item.type === 'rep')    this._goReparacion(item.id);
      });
    });
  },

  _goVenta(id) {
    this.close();
    App.goTo('ventas');
    setTimeout(() => Ventas.viewSale(id), 150);
  },

  _goStock(id) {
    this.close();
    App.goTo('stock');
    setTimeout(() => Stock.openDrawer('edit', id), 150);
  },

  _goReparacion(id) {
    this.close();
    App.goTo('reparaciones');
    setTimeout(() => Reparaciones.select(id), 150);
  },
};

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
    e.preventDefault();
    Search.open();
  }

  // Nueva venta: Cmd/Ctrl + Shift + V.
  //
  // Antes era Cmd+N y NO funcionaba: "nueva ventana" es un atajo nativo del
  // navegador, se lo queda antes de que el JS lo vea y preventDefault() no
  // alcanza. Cmd+Shift+N tampoco sirve (ventana de incógnito). Cmd+Shift+V es
  // "pegar sin formato", que solo hace algo dentro de un campo de texto — y de
  // esos ya nos salimos abajo.
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'v' || e.key === 'V')) {
    const el = document.activeElement;
    const tag = el?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
    e.preventDefault();
    App.goTo('ventas');
    setTimeout(() => Ventas.openNew(), 120);
  }
});

window.App = App;
window.Search = Search;

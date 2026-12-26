/*
 * Aplicación principal: mapa, panel de ajustes, orquestación del Web Worker y descarga del DXF.
 */
(function () {
  'use strict';

  const { DEFAULT_SETTINGS, LAYERS, ROAD_CLASSES, ROAD_ORDER, OTHER_TOGGLES, OVERPASS_ENDPOINTS } = window.CMConfig;
  const Geo = window.CMGeo;
  const STORE_KEY = 'cadmapper-libre:settings:v1';
  const VIEW_KEY = 'cadmapper-libre:view:v1';
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));

  // ------------------------------------------------------------------ ajustes
  function deepMerge(base, over) {
    const out = JSON.parse(JSON.stringify(base));
    if (!over || typeof over !== 'object') return out;
    for (const k of Object.keys(out)) {
      if (!(k in over)) continue;
      if (out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) out[k] = deepMerge(out[k], over[k]);
      else if (typeof over[k] === typeof out[k]) out[k] = over[k];
    }
    return out;
  }

  function loadSettings() {
    try { return deepMerge(DEFAULT_SETTINGS, JSON.parse(localStorage.getItem(STORE_KEY))); }
    catch (e) { return deepMerge(DEFAULT_SETTINGS, null); }
  }

  let settings = loadSettings();
  let worker = null;
  let running = false;
  let lastResult = null;
  const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch (e) { /* noop */ } };

  const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
  const setPath = (o, p, v) => {
    const ks = p.split('.');
    let t = o;
    for (let i = 0; i < ks.length - 1; i++) t = t[ks[i]];
    t[ks[ks.length - 1]] = v;
  };

  // ------------------------------------------------------------------ UI: construir listas
  function toggleRow(key, layerName, label, desc) {
    const L = LAYERS[layerName];
    const row = document.createElement('label');
    row.className = 'toggle-row';
    row.innerHTML =
      '<span class="swatch" style="--c:' + L.hex + '"></span>' +
      '<span class="t-text"><span class="t-label">' + label + '</span><span class="t-desc">' + desc + '</span>' +
      '<span class="t-layer">' + layerName + '</span></span>' +
      '<span class="switch"><input type="checkbox" data-key="' + key + '"><span class="slider"></span></span>';
    return row;
  }

  function buildLists() {
    const roads = $('#layers-roads');
    ROAD_ORDER.forEach(k => {
      const rc = ROAD_CLASSES[k];
      roads.appendChild(toggleRow('roads.' + k, rc.layer, rc.label, rc.desc));
    });
    const other = $('#layers-other');
    OTHER_TOGGLES.forEach(t => other.appendChild(toggleRow(t.key, t.layer, t.label, t.desc)));

    const widths = $('#widths');
    ROAD_ORDER.forEach(k => {
      const rc = ROAD_CLASSES[k];
      const f = document.createElement('label');
      f.className = 'width-field';
      f.innerHTML = '<span class="w-label"><i class="swatch" style="--c:' + LAYERS[rc.layer].hex + '"></i>' + rc.label + '</span>' +
        '<span class="unit-input"><input type="number" min="0.5" max="200" step="0.5" data-key="widths.' + k + '"><span>m</span></span>';
      widths.appendChild(f);
    });

    const ep = $('#endpoint');
    ep.innerHTML = '<option value="auto">Automático (rotación entre servidores)</option>' +
      OVERPASS_ENDPOINTS.map(u => '<option value="' + u + '">' + new URL(u).host + '</option>').join('');
  }

  function syncInputs() {
    $$('[data-key]').forEach(el => {
      const v = getPath(settings, el.dataset.key);
      if (el.type === 'checkbox') el.checked = !!v;
      else if (el.type === 'radio') el.checked = el.value === v;
      else el.value = v;
    });
    updateDependent();
  }

  function bindInputs() {
    $$('[data-key]').forEach(el => {
      el.addEventListener('change', () => {
        let v;
        if (el.type === 'checkbox') v = el.checked;
        else if (el.type === 'radio') { if (!el.checked) return; v = el.value; }
        else if (el.type === 'number') {
          v = parseFloat(el.value);
          const min = parseFloat(el.min), max = parseFloat(el.max);
          if (!isFinite(v)) v = getPath(DEFAULT_SETTINGS, el.dataset.key);
          if (isFinite(min)) v = Math.max(min, v);
          if (isFinite(max)) v = Math.min(max, v);
          el.value = v;
        } else v = el.value;
        setPath(settings, el.dataset.key, v);
        save();
        updateDependent();
      });
    });
  }

  function updateDependent() {
    const outline = settings.roadMode === 'outline';
    $('#widths-wrap').classList.toggle('collapsed', !outline);
    $('#roadmode-hint').textContent = outline
      ? 'Cada vía se convierte en un polígono con el ancho indicado; las intersecciones se unen automáticamente.'
      : 'Cada vía se exporta como una polilínea por su eje, en la capa de su categoría.';
    $$('.toggle-row').forEach(r => {
      const inp = r.querySelector('input');
      r.classList.toggle('off', !inp.checked);
    });
    updateArea();
  }

  // ------------------------------------------------------------------ toast / log
  let toastTimer = null;
  function toast(msg, type) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show ' + (type || '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = 'toast'; }, 4200);
  }

  function log(msg, level) {
    const li = document.createElement('li');
    li.className = level || 'info';
    const time = new Date().toLocaleTimeString('es', { hour12: false });
    li.innerHTML = '<time>' + time + '</time>';
    li.appendChild(document.createTextNode(msg));
    const ol = $('#log');
    ol.appendChild(li);
    while (ol.children.length > 300) ol.removeChild(ol.firstChild);
    ol.scrollTop = ol.scrollHeight;
    if (level === 'warn' || level === 'error') $('#log-wrap').open = true;
  }

  // ------------------------------------------------------------------ mapa
  let lastView = null;
  try { lastView = JSON.parse(localStorage.getItem(VIEW_KEY)); } catch (e) { /* noop */ }
  const map = L.map('map', { zoomControl: false, worldCopyJump: true })
    .setView(lastView ? [lastView.lat, lastView.lng] : [14.0723, -87.1921], lastView ? lastView.z : 14);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  });
  const positron = L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
    maxZoom: 20, subdomains: 'abcd', attribution: '&copy; OpenStreetMap &copy; <a href="https://carto.com/attributions">CARTO</a>'
  });
  const dark = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    maxZoom: 20, subdomains: 'abcd', attribution: '&copy; OpenStreetMap &copy; <a href="https://carto.com/attributions">CARTO</a>'
  });
  const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19, attribution: 'Imágenes &copy; Esri, Maxar, Earthstar Geographics'
  });
  osm.addTo(map);
  L.control.layers({ 'OpenStreetMap': osm, 'Claro (CARTO)': positron, 'Oscuro (CARTO)': dark, 'Satélite (Esri)': sat }, null, { position: 'bottomright' }).addTo(map);
  map.on('moveend', () => {
    const c = map.getCenter();
    try { localStorage.setItem(VIEW_KEY, JSON.stringify({ lat: c.lat, lng: c.lng, z: map.getZoom() })); } catch (e) { /* noop */ }
  });

  // ------------------------------------------------------------------ selección
  const selection = new window.CMSelection(map, (bounds, info) => {
    if (info && 'drawing' in info) {
      $('#draw-hint').hidden = !info.drawing;
      $$('[data-action="draw"]').forEach(b => b.classList.toggle('active', !!info.drawing));
    }
    updateArea(info && info.live);
  });

  function updateArea(live) {
    const bb = selection.getBBox();
    const warn = $('#area-warning');
    const gen = $('#btn-generate');
    if (!bb) {
      $('#area-value').textContent = '—';
      $('#area-dims').textContent = 'Dibuja un rectángulo sobre el mapa';
      $('#proj-zone').textContent = '—';
      warn.hidden = true;
      gen.disabled = true;
      $('#area-box').classList.remove('has');
      return;
    }
    const area = Geo.bboxAreaKm2(bb);
    const d = Geo.bboxDimsKm(bb);
    $('#area-box').classList.add('has');
    $('#area-value').textContent = Geo.formatKm2(area);
    $('#area-dims').textContent = Geo.formatLen(d[0]) + ' × ' + Geo.formatLen(d[1]) + ' · centro ' +
      ((bb.s + bb.n) / 2).toFixed(5) + ', ' + ((bb.w + bb.e) / 2).toFixed(5);
    const p = Geo.projectorFor(bb);
    $('#proj-zone').textContent = p.label.replace(' · WGS84', '') + ' · EPSG:' + p.epsg;
    if (!live) {
      $('#c-n').value = bb.n.toFixed(6); $('#c-s').value = bb.s.toFixed(6);
      $('#c-w').value = bb.w.toFixed(6); $('#c-e').value = bb.e.toFixed(6);
    }
    let msg = '';
    const dense = settings.buildings || settings.landuse;
    if (area > 400) msg = 'Área muy grande (' + Geo.formatKm2(area) + ' km²). Se descargará por bloques; puede tardar bastante y generar un DXF de cientos de MB. Considera desactivar edificaciones.';
    else if (area > 50 && dense) msg = 'Área extensa con edificaciones: la descarga puede tomar varios minutos.';
    warn.textContent = msg;
    warn.hidden = !msg;
    gen.disabled = running;
  }

  $$('[data-action="draw"]').forEach(b => b.addEventListener('click', () => {
    if (selection.drawing) selection.cancelDraw(); else selection.startDraw();
    closeSidebarMobile();
  }));
  $$('[data-action="view"]').forEach(b => b.addEventListener('click', () => {
    const vb = map.getBounds();
    const pad = 0.12;
    const dLat = (vb.getNorth() - vb.getSouth()) * pad, dLng = (vb.getEast() - vb.getWest()) * pad;
    selection.setBounds([[vb.getSouth() + dLat, vb.getWest() + dLng], [vb.getNorth() - dLat, vb.getEast() - dLng]]);
  }));
  $$('[data-action="clear"]').forEach(b => b.addEventListener('click', () => selection.clear()));

  $('#c-apply').addEventListener('click', () => {
    const n = parseFloat($('#c-n').value), s = parseFloat($('#c-s').value);
    const w = parseFloat($('#c-w').value), e = parseFloat($('#c-e').value);
    if (![n, s, w, e].every(isFinite) || n <= s || e <= w || Math.abs(n) > 85 || Math.abs(s) > 85 || Math.abs(w) > 180 || Math.abs(e) > 180) {
      toast('Coordenadas no válidas: verifica que Norte > Sur y Este > Oeste.', 'error');
      return;
    }
    selection.setBounds([[s, w], [n, e]], { fit: true });
  });

  document.addEventListener('keydown', e => {
    if (e.target.matches('input, select, textarea')) return;
    if (e.key === 'Escape') selection.cancelDraw();
    if (e.key === 'd' || e.key === 'D') selection.startDraw();
  });

  // ------------------------------------------------------------------ búsqueda
  window.CMSearch.init({
    map, form: $('#search-form'), input: $('#search-input'), list: $('#search-results'), toast,
    onPick: () => closeSidebarMobile()
  });

  // ------------------------------------------------------------------ generación

  function setRunning(on) {
    running = on;
    $('#btn-generate').disabled = on || !selection.getBBox();
    $('#btn-generate').classList.toggle('loading', on);
    $('#btn-cancel').hidden = !on;
    $('#progress').hidden = !on && !$('#progress').classList.contains('done');
    document.body.classList.toggle('is-running', on);
  }

  function setProgress(pct, msg) {
    $('#progress').hidden = false;
    $('#progress-bar').style.width = Math.max(0, Math.min(100, pct)).toFixed(1) + '%';
    $('#progress-pct').textContent = Math.floor(pct) + '%';
    if (msg) $('#progress-msg').textContent = msg;
  }

  function anyLayer() {
    return ROAD_ORDER.some(k => settings.roads[k]) || OTHER_TOGGLES.some(t => t.key !== 'frame' && settings[t.key]);
  }

  function fileName(bb) {
    const c = ((bb.s + bb.n) / 2).toFixed(4) + '_' + ((bb.w + bb.e) / 2).toFixed(4);
    const d = new Date().toISOString().slice(0, 10);
    return 'cadmapper-libre_' + c.replace(/-/g, 'm') + '_' + d + '.dxf';
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function fmtBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }

  function showResult(res, name) {
    const m = res.meta, st = res.stats;
    const rows = Object.keys(st.layers).sort().map(k =>
      '<tr><td><i class="swatch" style="--c:' + (LAYERS[k] ? LAYERS[k].hex : '#888') + '"></i>' + k + '</td><td>' + st.layers[k].toLocaleString('es') + '</td></tr>').join('');
    const origin = m.local
      ? '<p class="small">Origen (0,0) = <b>E ' + m.origin.x.toFixed(3) + ' · N ' + m.origin.y.toFixed(3) + '</b> en ' + m.projLabel +
        '. Para georreferenciar, desplaza el dibujo esa distancia.</p>'
      : '<p class="small">Coordenadas UTM reales (' + m.projLabel + ', EPSG:' + m.epsg + ').</p>';
    $('#result-body').innerHTML =
      '<div class="result-meta"><div><small>Archivo</small><b title="' + name + '">' + name + '</b></div>' +
      '<div><small>Tamaño</small><b>' + fmtBytes(st.bytes) + '</b></div>' +
      '<div><small>Entidades</small><b>' + st.entities.toLocaleString('es') + '</b></div>' +
      '<div><small>Extensión</small><b>' + Math.round(m.width) + ' × ' + Math.round(m.height) + ' m</b></div></div>' +
      origin +
      '<table class="layer-table"><thead><tr><th>Capa</th><th>Entidades</th></tr></thead><tbody>' + (rows || '<tr><td colspan="2">Sin entidades</td></tr>') + '</tbody></table>';
    $('#result').hidden = false;
    $('#result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function stopWorker() {
    if (worker) { worker.terminate(); worker = null; }
  }

  function generate() {
    const bb = selection.getBBox();
    if (!bb) { toast('Primero selecciona un área en el mapa.', 'error'); return; }
    if (!anyLayer()) { toast('Activa al menos una capa.', 'error'); return; }
    const area = Geo.bboxAreaKm2(bb);
    if (area > 1500 && !confirm('El área seleccionada es de ' + Geo.formatKm2(area) + ' km². La descarga puede tardar mucho y consumir mucha memoria. ¿Continuar?')) return;
    if (location.protocol === 'file:') {
      toast('Abre la app desde un servidor web (ver README): los navegadores bloquean Web Workers en file://', 'error');
      return;
    }

    stopWorker();
    $('#result').hidden = true;
    $('#progress').classList.remove('done', 'error');
    $('#log').innerHTML = '';
    setRunning(true);
    setProgress(0, 'Iniciando…');
    log('Inicio: área de ' + Geo.formatKm2(area) + ' km² (' + bb.s.toFixed(5) + ', ' + bb.w.toFixed(5) + ' → ' + bb.n.toFixed(5) + ', ' + bb.e.toFixed(5) + ').');

    const name = fileName(bb);
    try {
      worker = new Worker('js/worker/worker.js');
    } catch (e) {
      setRunning(false);
      toast('No se pudo iniciar el Web Worker: ' + e.message, 'error');
      return;
    }
    worker.onmessage = ev => {
      const m = ev.data;
      if (m.type === 'progress') setProgress(m.pct, m.msg);
      else if (m.type === 'log') log(m.msg, m.level);
      else if (m.type === 'done') {
        stopWorker();
        lastResult = { blob: m.blob, name };
        setProgress(100, 'Listo · ' + fmtBytes(m.stats.bytes));
        $('#progress').classList.add('done');
        setRunning(false);
        if (!m.stats.entities || m.stats.entities <= (settings.frame ? 1 : 0)) {
          toast('No se encontraron datos OSM para las capas elegidas en esta área.', 'error');
        } else {
          download(m.blob, name);
          toast('DXF descargado: ' + fmtBytes(m.stats.bytes), 'ok');
        }
        showResult(m, name);
      } else if (m.type === 'error') {
        stopWorker();
        log(m.msg, 'error');
        $('#progress').classList.add('error');
        setProgress(100, 'Error: ' + m.msg);
        setRunning(false);
        $('#progress').hidden = false;
        toast('Error: ' + m.msg, 'error');
      }
    };
    worker.onerror = e => {
      e.preventDefault();
      stopWorker();
      log('Error interno del worker: ' + (e.message || 'desconocido'), 'error');
      $('#progress').classList.add('error');
      setProgress(100, 'Error interno');
      setRunning(false);
      $('#progress').hidden = false;
    };
    worker.postMessage({ type: 'start', bbox: bb, settings: JSON.parse(JSON.stringify(settings)) });
  }

  $('#btn-generate').addEventListener('click', generate);
  $('#btn-cancel').addEventListener('click', () => {
    stopWorker();
    log('Proceso cancelado por el usuario.', 'warn');
    setProgress(0, 'Cancelado');
    setRunning(false);
    $('#progress').hidden = true;
  });
  $('#btn-redownload').addEventListener('click', () => { if (lastResult) download(lastResult.blob, lastResult.name); });
  $('#reset-settings').addEventListener('click', () => {
    settings = deepMerge(DEFAULT_SETTINGS, null);
    save();
    syncInputs();
    toast('Ajustes restablecidos.', 'ok');
  });

  // ------------------------------------------------------------------ panel móvil
  function closeSidebarMobile() { document.body.classList.remove('sb-open'); }
  $('#sb-open').addEventListener('click', () => document.body.classList.add('sb-open'));
  $('#sb-close').addEventListener('click', closeSidebarMobile);

  // ------------------------------------------------------------------ pestañas (Mapa 2D / Tablas / Conversor UTM)
  const tabBtns = $$('.sb-tab');
  const mapToolbar = $('.map-toolbar');
  let converterUI = null;

  function switchTab(name) {
    tabBtns.forEach(b => {
      const on = b.dataset.tab === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('#tab-map').hidden = name !== 'map';
    $('#tab-tables').hidden = name !== 'tables';
    $('#tab-converter').hidden = name !== 'converter';
    if (mapToolbar) mapToolbar.hidden = name !== 'map';
    if (name !== 'map') selection.cancelDraw();
    if (converterUI) converterUI.setActive(name === 'converter');
    if (name !== 'converter') map.invalidateSize();
  }
  tabBtns.forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  // Inicializar módulos independientes (Tablas de postes y Conversor UTM)
  if (window.CMTablesUI) window.CMTablesUI.init({ map, toast });
  if (window.CMConverterUI) converterUI = window.CMConverterUI.init({ map, toast, onCloseSidebar: closeSidebarMobile });

  // ------------------------------------------------------------------ init
  buildLists();
  syncInputs();
  bindInputs();
  updateArea();
  if (location.protocol === 'file:') {
    toast('Abre la app con un servidor web local (ver README) para poder generar DXF.', 'error');
  }
  window.addEventListener('beforeunload', e => { if (running) { e.preventDefault(); e.returnValue = ''; } });
})();

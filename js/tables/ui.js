/*
 * Módulo de Tablas de Postes — Interfaz y vista previa en mapa.
 * Completamente desacoplado de la extracción de mapas (solo recibe `map` y `toast`).
 * Se expone como `window.CMTablesUI`.
 */
(function (g) {
  'use strict';

  const STORE_KEY = 'cadmapper-libre:tables:v1';
  const Parser = g.CMTableParser;
  const DxfGen = g.CMTableDxf;

  function fmtBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function loadOpts() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY));
      return Object.assign({}, DxfGen.DEFAULT_TABLE_OPTS, saved || {});
    } catch (e) {
      return Object.assign({}, DxfGen.DEFAULT_TABLE_OPTS);
    }
  }

  function init(ctx) {
    const map = ctx.map;
    const toast = ctx.toast || function () {};
    const root = document.getElementById('tab-tables');
    if (!root) return;

    const $ = sel => root.querySelector(sel);
    const $$ = sel => Array.from(root.querySelectorAll(sel));

    let opts = loadOpts();
    let rawTable = null;     // { headers, rows, guess }
    let mapping = { id: -1, lat: -1, lon: -1 };
    let poles = [];
    let skipped = 0;
    let sourceName = 'postes';
    let mapLayer = null;
    let showOnMap = true;

    const saveOpts = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(opts)); } catch (e) { /* noop */ } };

    // ------------------------------------------------------------------ sincronización de opciones
    function syncOptInputs() {
      $$('[data-tkey]').forEach(el => {
        const k = el.dataset.tkey;
        const v = opts[k];
        if (el.type === 'checkbox') el.checked = !!v;
        else if (el.type === 'radio') el.checked = el.value === v;
        else el.value = v;
      });
      updateSplitUI();
    }

    function updateSplitUI() {
      const bySheets = opts.splitMode === 'sheets';
      $('#t-cols-wrap').hidden = bySheets;
      $('#t-sheets-wrap').hidden = !bySheets;
      const fitWrap = $('#t-fitbox-wrap');
      if (fitWrap) fitWrap.hidden = !opts.fitToBox;
    }

    $$('[data-tkey]').forEach(el => {
      el.addEventListener('change', () => {
        const k = el.dataset.tkey;
        let v;
        if (el.type === 'checkbox') v = el.checked;
        else if (el.type === 'radio') { if (!el.checked) return; v = el.value; }
        else if (el.type === 'number') {
          v = parseFloat(el.value);
          const min = parseFloat(el.min), max = parseFloat(el.max);
          if (!isFinite(v)) v = DxfGen.DEFAULT_TABLE_OPTS[k];
          if (isFinite(min)) v = Math.max(min, v);
          if (isFinite(max)) v = Math.min(max, v);
          el.value = v;
        } else v = el.value;
        opts[k] = v;
        saveOpts();
        updateSplitUI();
        refreshPreview();
      });
    });

    // ------------------------------------------------------------------ carga de datos
    function loadText(text, name, isKML) {
      const parsed = isKML ? Parser.parseKML(text) : Parser.parseDelimited(text);
      if (!parsed.rows.length) {
        toast('No se encontraron filas válidas en los datos.', 'error');
        return;
      }
      rawTable = parsed;
      mapping = Object.assign({}, parsed.guess);
      sourceName = (name || 'postes').replace(/\.[^.]+$/, '').replace(/[^\w\-]+/g, '_');
      populateColumnSelects();
      recomputePoles(true);
    }

    function populateColumnSelects() {
      const cols = rawTable.headers;
      const optHtml = '<option value="-1">(Autogenerar / Ninguna)</option>' +
        cols.map((h, i) => '<option value="' + i + '">' + (i + 1) + '. ' + escapeHtml(h) + '</option>').join('');
      const coordHtml = '<option value="-1">— Seleccionar —</option>' +
        cols.map((h, i) => '<option value="' + i + '">' + (i + 1) + '. ' + escapeHtml(h) + '</option>').join('');

      $('#t-col-id').innerHTML = optHtml;
      $('#t-col-lat').innerHTML = coordHtml;
      $('#t-col-lon').innerHTML = coordHtml;
      $('#t-col-id').value = String(mapping.id);
      $('#t-col-lat').value = String(mapping.lat);
      $('#t-col-lon').value = String(mapping.lon);
      $('#t-mapping-card').hidden = false;
    }

    function recomputePoles(fitMap) {
      if (!rawTable) {
        poles = []; skipped = 0;
        clearMapLayer();
        refreshPreview();
        return;
      }
      const res = Parser.extractPoles(rawTable.rows, mapping, {
        forceRenumber: $('#t-renumber').checked,
        prefix: $('#t-prefix').value,
        pad: parseInt($('#t-pad').value, 10) || 4
      });
      poles = res.poles;
      skipped = res.skipped;
      updateMapLayer(fitMap);
      refreshPreview();
    }

    function clearAll() {
      rawTable = null;
      poles = [];
      skipped = 0;
      $('#t-file').value = '';
      $('#t-paste').value = '';
      $('#t-mapping-card').hidden = true;
      $('#t-result').hidden = true;
      clearMapLayer();
      refreshPreview();
    }

    // ------------------------------------------------------------------ vista previa en mapa
    function clearMapLayer() {
      if (mapLayer) { mapLayer.remove(); mapLayer = null; }
    }

    function updateMapLayer(fit) {
      clearMapLayer();
      if (!showOnMap || !poles.length || !map) return;
      const canvasRenderer = L.canvas({ padding: 0.5 });
      const group = L.layerGroup();
      const latlngs = [];
      for (let i = 0; i < poles.length; i++) {
        const p = poles[i];
        const ll = [p.lat, p.lon];
        latlngs.push(ll);
        const m = L.circleMarker(ll, {
          renderer: canvasRenderer,
          radius: 4,
          color: '#ff4d4f',
          weight: 1.5,
          fillColor: '#ffffff',
          fillOpacity: 0.9
        });
        m.bindTooltip(p.id + ' (' + p.lat.toFixed(5) + ', ' + p.lon.toFixed(5) + ')', { direction: 'top' });
        group.addLayer(m);
      }
      mapLayer = group.addTo(map);
      if (fit && latlngs.length) {
        map.fitBounds(L.latLngBounds(latlngs), { padding: [40, 40], maxZoom: 17 });
      }
    }

    // ------------------------------------------------------------------ vista previa de paginación
    function refreshPreview() {
      const has = poles.length > 0;
      $('#btn-gen-tables-lsp').disabled = !has;
      $('#btn-gen-tables').disabled = !has;
      $('#btn-gen-poles-utm').disabled = !has;
      $('#t-clear').hidden = !rawTable;

      const summary = $('#t-poles-summary');
      if (!rawTable) {
        summary.textContent = 'Sube un archivo CSV / KML o pega tus postes desde Excel.';
      } else if (!has) {
        summary.textContent = '0 postes válidos. Revisa que las columnas Latitud y Longitud estén bien asignadas.';
      } else {
        summary.textContent = poles.length.toLocaleString('es') + ' postes válidos' +
          (skipped ? ' (' + skipped + ' filas ignoradas)' : '') +
          ' · ' + poles[0].id + ' → ' + poles[poles.length - 1].id;
      }

      const planBox = $('#t-plan-preview');
      if (!has) {
        planBox.innerHTML = '<div class="muted-note">Aquí verás cómo se reparten las tablas en tus planos.</div>';
        return;
      }

      const plan = DxfGen.paginate(poles, opts);
      const metrics = DxfGen.computeMetrics(poles, plan, opts);
      const maxW = metrics.maxSheetW.toFixed(1);
      const maxH = metrics.maxSheetH.toFixed(1);

      const items = plan.sheets.map(sh =>
        '<li><b>' + escapeHtml((opts.sheetPrefix || 'PLANO ') + sh.index) + '</b>' +
        '<span>' + escapeHtml(sh.firstId) + ' – ' + escapeHtml(sh.lastId) + '</span>' +
        '<small>' + sh.count + ' postes · ' + sh.columns.length + ' col</small></li>'
      ).join('');

      planBox.innerHTML =
        '<div class="plan-stats">' +
        '<div><small>Planos</small><strong>' + plan.sheets.length + '</strong></div>' +
        '<div><small>Bloques máx.</small><strong>' + plan.maxCols + ' × ' + plan.rowsPerCol + '</strong></div>' +
        '<div><small>Tamaño tabla</small><strong>' + maxW + ' × ' + maxH + ' u</strong></div>' +
        '</div>' +
        '<ul class="plan-list">' + items + '</ul>';
    }

    // ------------------------------------------------------------------ eventos
    const drop = $('#t-drop');
    const fileInput = $('#t-file');

    function handleFile(file) {
      if (!file) return;
      const isKML = /\.kml$/i.test(file.name);
      const reader = new FileReader();
      reader.onload = () => loadText(String(reader.result || ''), file.name, isKML);
      reader.onerror = () => toast('No se pudo leer el archivo.', 'error');
      reader.readAsText(file);
    }

    fileInput.addEventListener('change', () => handleFile(fileInput.files[0]));
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', e => {
      e.preventDefault();
      drop.classList.remove('over');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
    });

    $('#t-load-paste').addEventListener('click', () => {
      const txt = $('#t-paste').value.trim();
      if (!txt) { toast('Pega primero las columnas desde Excel o un CSV.', 'error'); return; }
      const isKML = txt.startsWith('<?xml') || txt.includes('<kml');
      loadText(txt, 'postes_pegados', isKML);
    });

    $('#t-load-sample').addEventListener('click', () => {
      loadText(Parser.sampleCSV(180), 'ejemplo_180_postes', false);
      toast('Ejemplo de 180 postes cargado.', 'ok');
    });

    $('#t-clear').addEventListener('click', clearAll);

    $('#t-col-id').addEventListener('change', e => { mapping.id = parseInt(e.target.value, 10); recomputePoles(false); });
    $('#t-col-lat').addEventListener('change', e => { mapping.lat = parseInt(e.target.value, 10); recomputePoles(true); });
    $('#t-col-lon').addEventListener('change', e => { mapping.lon = parseInt(e.target.value, 10); recomputePoles(true); });
    $('#t-renumber').addEventListener('change', () => {
      $('#t-renumber-opts').hidden = !$('#t-renumber').checked;
      recomputePoles(false);
    });
    $('#t-prefix').addEventListener('input', () => recomputePoles(false));
    $('#t-pad').addEventListener('change', () => recomputePoles(false));

    $('#t-show-map').addEventListener('change', e => {
      showOnMap = e.target.checked;
      updateMapLayer(false);
    });
    $('#t-fit-map').addEventListener('click', () => {
      if (!poles.length) return;
      map.fitBounds(L.latLngBounds(poles.map(p => [p.lat, p.lon])), { padding: [40, 40], maxZoom: 17 });
    });

    $('#t-reset-opts').addEventListener('click', () => {
      opts = Object.assign({}, DxfGen.DEFAULT_TABLE_OPTS);
      saveOpts();
      syncOptInputs();
      refreshPreview();
      toast('Dimensiones de tabla restablecidas.', 'ok');
    });

    // Descargar Tabla Nativa de AutoCAD (.lsp) — 2 clics en el Layout, nunca se achata el texto
    $('#btn-gen-tables-lsp').addEventListener('click', () => {
      if (!poles.length) return;
      const res = DxfGen.buildTablesLISP(poles, opts);
      const date = new Date().toISOString().slice(0, 10);
      const fname = 'tablas_nativas_' + sourceName + '_' + res.stats.sheets + 'planos_' + date + '.lsp';
      downloadBlob(res.blob, fname);
      toast('Script AutoCAD (.lsp) descargado (' + fmtBytes(res.stats.bytes) + ')', 'ok');
      const cmdHint = res.stats.sheets > 1 ? '<code>TABLASPOSTES</code> (o <code>TABLA1</code>…<code>TABLA' + res.stats.sheets + '</code>)' : '<code>TABLA1</code>';
      $('#t-result-body').innerHTML =
        '<div class="result-meta">' +
        '<div><small>Archivo</small><b title="' + escapeHtml(fname) + '">' + escapeHtml(fname) + '</b></div>' +
        '<div><small>Tamaño</small><b>' + fmtBytes(res.stats.bytes) + '</b></div>' +
        '<div><small>Tablas nativas</small><b>' + res.stats.sheets + ' planos</b></div>' +
        '<div><small>Postes</small><b>' + res.stats.poles.toLocaleString('es') + '</b></div>' +
        '</div>' +
        '<p class="small"><b>Cómo usar en AutoCAD:</b> 1) Arrastra el <code>.lsp</code> dentro de AutoCAD (o usa <code>APPLOAD</code>). 2) Entra a tu <b>Layout</b>, escribe ' + cmdHint + ' y haz clic en la <b>esquina superior izquierda</b> y la <b>esquina inferior derecha</b> del espacio libre. Crea una <b>Tabla Nativa (ACAD_TABLE)</b> encajada al milímetro y sin achatar el texto.</p>';
      $('#t-result').hidden = false;
      $('#t-result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });

    // Descargar DXF de tablas
    $('#btn-gen-tables').addEventListener('click', () => {
      if (!poles.length) return;
      const res = DxfGen.buildTablesDXF(poles, opts);
      const date = new Date().toISOString().slice(0, 10);
      const fname = 'tablas_' + sourceName + '_' + res.stats.sheets + 'planos_' + date + '.dxf';
      downloadBlob(res.blob, fname);
      toast('DXF de tablas descargado (' + fmtBytes(res.stats.bytes) + ')', 'ok');
      const tipHtml = res.stats.asBlock
        ? '<p class="small">Cada tabla es un <b>Bloque CAD único</b> (<code>' + escapeHtml((res.stats.blocks && res.stats.blocks[0]) || 'TABLA_PLANO_1') + '</code>…): haz <b>1 solo clic</b> para copiar/pegar en tu Layout sin soltar líneas. Para encajarla al milímetro usa <code>ALIGN</code>, <code>SCALE</code> o ajusta <b>Escala X / Y</b> en Propiedades (<code>Ctrl+1</code>).</p>'
        : '<p class="small">Cada bloque está etiquetado en la capa <code>TABLA_TITULO_PLANO</code>. Copia cada tabla y pégala en su Layout (<code>PLANO 1</code>, <code>PLANO 2</code>…).</p>';
      $('#t-result-body').innerHTML =
        '<div class="result-meta">' +
        '<div><small>Archivo</small><b title="' + escapeHtml(fname) + '">' + escapeHtml(fname) + '</b></div>' +
        '<div><small>Tamaño</small><b>' + fmtBytes(res.stats.bytes) + '</b></div>' +
        '<div><small>Planos generados</small><b>' + res.stats.sheets + (res.stats.asBlock ? ' bloques' : ' tablas') + '</b></div>' +
        '<div><small>Tamaño tabla</small><b>' + res.stats.sheetWidth.toFixed(1) + ' × ' + res.stats.sheetHeight.toFixed(1) + ' u</b></div>' +
        '</div>' +
        tipHtml;
      $('#t-result').hidden = false;
      $('#t-result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });

    // Descargar DXF de postes georreferenciados en UTM
    $('#btn-gen-poles-utm').addEventListener('click', () => {
      if (!poles.length) return;
      const res = DxfGen.buildPolesUTMDXF(poles, {});
      const date = new Date().toISOString().slice(0, 10);
      const fname = 'postes_utm_' + sourceName + '_' + date + '.dxf';
      downloadBlob(res.blob, fname);
      toast('DXF de postes en ' + res.proj.label + ' descargado (' + fmtBytes(res.stats.bytes) + ')', 'ok');
    });

    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    syncOptInputs();
    refreshPreview();

    return { clearMapLayer, updateMapLayer };
  }

  g.CMTablesUI = { init };
})(window);

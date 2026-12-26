/*
 * Módulo de Conversor de Coordenadas (Decimales <-> UTM) — Interfaz, vista previa CAD 2D y mapa.
 * Completamente desacoplado de la extracción de mapas (solo recibe `map`, `toast` y `onCloseSidebar`).
 * Usa `window.UTMEngine` (series de Krüger de 6º orden, Karney 2011) y se expone como `window.CMConverterUI`.
 */
(function (g) {
  'use strict';

  const STORE_KEY = 'cadmapper-libre:converter:v1';
  const MAX_INITIAL_ROWS = 400;

  function init(ctx) {
    const UTM = g.UTMEngine;
    const map = ctx && ctx.map;
    const toast = (ctx && ctx.toast) || function () {};
    const onCloseSidebar = (ctx && ctx.onCloseSidebar) || function () {};

    const sidebarRoot = document.getElementById('tab-converter');
    const stageRoot = document.getElementById('converter-stage');
    if (!UTM || !sidebarRoot || !stageRoot) return null;

    const $ = (id) => document.getElementById(id);

    // Application State
    const state = {
      active: false,
      mode: 'dec2utm',       // 'dec2utm' | 'utm2dec'
      activeTab: 'table',    // 'table' | 'plot' | 'map' | 'single'
      filterMode: 'all',     // 'all' | 'issues'
      showAllRows: false,
      singleMode: 'dec2utm',
      lastBatch: null
    };

    let mapLayer = null;

    const el = {
      modeDec2Utm: $('c-modeDec2Utm'),
      modeUtm2Dec: $('c-modeUtm2Dec'),
      btnSwap: $('c-btnSwap'),
      grpDecOrder: $('c-grpDecOrder'),
      grpUtmOrder: $('c-grpUtmOrder'),
      decOrder: $('c-decOrder'),
      utmOrder: $('c-utmOrder'),
      grpForcedZoneMode: $('c-grpForcedZoneMode'),
      zoneMode: $('c-zoneMode'),
      grpZoneNumber: $('c-grpZoneNumber'),
      lblZoneNumber: $('c-lblZoneNumber'),
      zoneNumber: $('c-zoneNumber'),
      grpHemisphere: $('c-grpHemisphere'),
      lblHemisphere: $('c-lblHemisphere'),
      hemisphere: $('c-hemisphere'),
      hasIdColumn: $('c-hasIdColumn'),
      datum: $('c-datum'),
      inputArea: $('c-inputArea'),
      dropZone: $('c-dropZone'),
      lineCountBadge: $('c-lineCountBadge'),
      btnPaste: $('c-btnPaste'),
      btnSample: $('c-btnSample'),
      fileInput: $('c-fileInput'),
      btnClear: $('c-btnClear'),
      btnConvert: $('c-btnConvert'),
      summaryStats: $('c-summaryStats'),
      btnCopyExcel: $('c-btnCopyExcel'),
      btnCopyCad: $('c-btnCopyCad'),
      btnDownloadCsv: $('c-btnDownloadCsv'),
      btnOpenScrModal: $('c-btnOpenScrModal'),
      btnDownloadKml: $('c-btnDownloadKml'),
      outDecSep: $('c-outDecSep'),
      utmDecimals: $('c-utmDecimals'),
      degDecimals: $('c-degDecimals'),
      optHeaders: $('c-optHeaders'),
      optOnlyConverted: $('c-optOnlyConverted'),
      tableFilters: $('c-tableFilters'),
      filterAll: $('c-filterAll'),
      filterIssues: $('c-filterIssues'),
      tabTable: $('c-tabTable'),
      tabPlot: $('c-tabPlot'),
      tabMapBar: $('c-tabMapBar'),
      tabSingle: $('c-tabSingle'),
      tableWrap: $('c-tableWrap'),
      tableFooter: $('c-tableFooter'),
      tableFooterInfo: $('c-tableFooterInfo'),
      btnShowAllRows: $('c-btnShowAllRows'),
      plotConnect: $('c-plotConnect'),
      plotLabels: $('c-plotLabels'),
      plotMeta: $('c-plotMeta'),
      cadPlotSvg: $('c-cadPlotSvg'),
      plotTooltip: $('c-plotTooltip'),
      mapFitBtn: $('c-mapFitBtn'),
      mapConnect: $('c-mapConnect'),
      mapMeta: $('c-mapMeta'),
      singleModeDec: $('c-singleModeDec'),
      singleModeUtm: $('c-singleModeUtm'),
      singleInputsDec: $('c-singleInputsDec'),
      singleInputsUtm: $('c-singleInputsUtm'),
      sLat: $('c-sLat'),
      sLon: $('c-sLon'),
      sForceZone: $('c-sForceZone'),
      sEast: $('c-sEast'),
      sNorth: $('c-sNorth'),
      sZone: $('c-sZone'),
      sHemi: $('c-sHemi'),
      singleResultBox: $('c-singleResultBox'),
      scrModal: $('c-scrModal'),
      btnCloseScrModal: $('c-btnCloseScrModal'),
      btnCancelScr: $('c-btnCancelScr'),
      btnDownloadScrConfirm: $('c-btnDownloadScrConfirm'),
      scrDrawType: $('c-scrDrawType'),
      scrTextHeight: $('c-scrTextHeight'),
      scrLabels: $('c-scrLabels')
    };

    // Populate UTM Zones 1..60
    for (let z = 1; z <= 60; z++) {
      const lonMin = (z - 1) * 6 - 180;
      const lonMax = lonMin + 6;
      const opt = document.createElement('option');
      opt.value = String(z);
      opt.textContent = `Zona ${z} (${lonMin}° a ${lonMax}°)`;
      el.zoneNumber.appendChild(opt);
    }
    el.zoneNumber.value = '19';

    function notify(msg, type) {
      toast(msg, type === 'err' ? 'error' : (type || ''));
    }

    function escHtml(str) {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    // Save & Load Preferences
    function savePrefs() {
      try {
        const prefs = {
          mode: state.mode,
          decOrder: el.decOrder.value,
          utmOrder: el.utmOrder.value,
          zoneMode: el.zoneMode.value,
          zoneNumber: el.zoneNumber.value,
          hemisphere: el.hemisphere.value,
          hasIdColumn: el.hasIdColumn.value,
          datum: el.datum.value,
          outDecSep: el.outDecSep.value,
          utmDecimals: el.utmDecimals.value,
          degDecimals: el.degDecimals.value,
          optHeaders: el.optHeaders.checked,
          optOnlyConverted: el.optOnlyConverted.checked
        };
        localStorage.setItem(STORE_KEY, JSON.stringify(prefs));
      } catch (_) {
        // Ignore storage restrictions
      }
    }

    function loadPrefs() {
      try {
        const raw = localStorage.getItem(STORE_KEY);
        if (!raw) return;
        const p = JSON.parse(raw);
        if (p.mode === 'dec2utm' || p.mode === 'utm2dec') state.mode = p.mode;
        if (p.decOrder) el.decOrder.value = p.decOrder;
        if (p.utmOrder) el.utmOrder.value = p.utmOrder;
        if (p.zoneMode) el.zoneMode.value = p.zoneMode;
        if (p.zoneNumber) el.zoneNumber.value = p.zoneNumber;
        if (p.hemisphere) el.hemisphere.value = p.hemisphere;
        if (p.hasIdColumn) el.hasIdColumn.value = p.hasIdColumn;
        if (p.datum) el.datum.value = p.datum;
        if (p.outDecSep) el.outDecSep.value = p.outDecSep;
        if (p.utmDecimals) el.utmDecimals.value = p.utmDecimals;
        if (p.degDecimals) el.degDecimals.value = p.degDecimals;
        if (typeof p.optHeaders === 'boolean') el.optHeaders.checked = p.optHeaders;
        if (typeof p.optOnlyConverted === 'boolean') el.optOnlyConverted.checked = p.optOnlyConverted;
      } catch (_) {
        // Ignore invalid stored prefs
      }
    }

    // Sync UI controls based on mode
    function syncModeUi() {
      const isDec = state.mode === 'dec2utm';
      el.modeDec2Utm.classList.toggle('active', isDec);
      el.modeUtm2Dec.classList.toggle('active', !isDec);

      el.grpDecOrder.hidden = !isDec;
      el.grpUtmOrder.hidden = isDec;
      el.grpForcedZoneMode.hidden = !isDec;

      const showZoneInputs = !isDec || el.zoneMode.value === 'fixed';
      el.grpZoneNumber.hidden = !showZoneInputs;
      el.grpHemisphere.hidden = !showZoneInputs;

      if (isDec) {
        el.lblZoneNumber.textContent = 'Zona fija destino';
        el.lblHemisphere.textContent = 'Hemisferio destino';
        if (!el.hemisphere.querySelector('option[value="auto"]')) {
          const autoOpt = document.createElement('option');
          autoOpt.value = 'auto';
          autoOpt.textContent = 'Auto (según signo de Latitud)';
          el.hemisphere.insertBefore(autoOpt, el.hemisphere.firstChild);
          el.hemisphere.value = 'auto';
        }
        el.inputArea.placeholder =
          'Copia tus celdas en Excel (Ctrl+C) y pégalas aquí (Ctrl+V)...\n\n' +
          'Punto\tLatitud\tLongitud\tCota\n' +
          'BM-01\t-12,046374\t-77,042793\t154,2\n' +
          'BM-02\t-12.047120\t-77.041950\t155.8\n' +
          'BM-03\t12°02\'52.8"S\t77°02\'35.1"W\t152.0';
      } else {
        el.lblZoneNumber.textContent = 'Zona UTM por defecto';
        el.lblHemisphere.textContent = 'Hemisferio por defecto';
        const autoOpt = el.hemisphere.querySelector('option[value="auto"]');
        if (autoOpt) {
          if (el.hemisphere.value === 'auto') el.hemisphere.value = 'S';
          autoOpt.remove();
        }
        el.inputArea.placeholder =
          'Copia tus coordenadas UTM desde Excel (Ctrl+C) y pégalas aquí (Ctrl+V)...\n\n' +
          'Punto\tEste\tNorte\tZona\tCota\n' +
          'BM-01\t277618,194\t8667490,779\t18S\t154,2\n' +
          'BM-02\t277710.500\t8667408.850\t18S\t155.8\n' +
          'BM-03\t277586.021\t8667310.715\t18S\t152.0';
      }
    }

    function updateLineCount() {
      const text = el.inputArea.value;
      const count = text.trim()
        ? text.replace(/\r\n/g, '\n').split('\n').filter(l => l.trim() !== '').length
        : 0;
      el.lineCountBadge.textContent = `${count.toLocaleString('es')} ${count === 1 ? 'fila' : 'filas'}`;
    }

    // Leaflet map layer sync for converted coordinates
    function clearMapLayer() {
      if (mapLayer) {
        mapLayer.remove();
        mapLayer = null;
      }
    }

    function updateMapLayer(fit) {
      clearMapLayer();
      if (!state.active || state.activeTab !== 'map' || !map) return;

      const batch = state.lastBatch;
      if (!batch) {
        el.mapMeta.textContent = 'Sin puntos para mostrar en el mapa';
        return;
      }

      const valid = batch.rows.filter(r => r.status !== 'error');
      if (valid.length === 0) {
        el.mapMeta.textContent = 'Sin puntos válidos para mostrar en el mapa';
        return;
      }

      const canvasRenderer = L.canvas({ padding: 0.5 });
      const group = L.layerGroup();
      const latlngs = [];

      for (let i = 0; i < valid.length; i++) {
        const r = valid[i];
        const lat = batch.mode === 'dec2utm' ? r.input.lat : r.output.lat;
        const lon = batch.mode === 'dec2utm' ? r.input.lon : r.output.lon;
        const e = batch.mode === 'dec2utm' ? r.output.easting : r.input.easting;
        const n = batch.mode === 'dec2utm' ? r.output.northing : r.input.northing;
        const zone = batch.mode === 'dec2utm' ? r.output.zoneLabel : `${r.input.zone}${r.input.hemisphere}`;
        const label = r.id || `P${r.index}`;

        latlngs.push([lat, lon]);
        const isFirst = i === 0;
        const isLast = i === valid.length - 1 && valid.length > 1;
        const marker = L.circleMarker([lat, lon], {
          renderer: canvasRenderer,
          radius: valid.length > 400 ? 3.5 : 5,
          color: isFirst ? '#48d597' : (isLast ? '#ff6b6b' : '#4fd1c5'),
          weight: 2,
          fillColor: '#0f1620',
          fillOpacity: 0.9
        });
        marker.bindTooltip(
          `<b>${escHtml(label)}</b> (${escHtml(zone)})<br>` +
          `E: ${e.toFixed(3)} · N: ${n.toFixed(3)}<br>` +
          `Lat: ${lat.toFixed(6)} · Lon: ${lon.toFixed(6)}`,
          { direction: 'top' }
        );
        group.addLayer(marker);
      }

      if (el.mapConnect.checked && latlngs.length >= 2) {
        L.polyline(latlngs, {
          renderer: canvasRenderer,
          color: '#4fd1c5',
          weight: 2,
          opacity: 0.85
        }).addTo(group);
      }

      mapLayer = group.addTo(map);
      el.mapMeta.textContent = `${valid.length.toLocaleString('es')} puntos georreferenciados en el mapa`;

      if (fit && latlngs.length) {
        map.invalidateSize();
        const topEl = stageRoot.querySelector('.conv-stage-top');
        const topPad = (topEl ? topEl.offsetHeight : 180) + 36;
        if (latlngs.length === 1) {
          map.setView(latlngs[0], 17);
        } else {
          map.fitBounds(L.latLngBounds(latlngs), {
            paddingTopLeft: [40, topPad],
            paddingBottomRight: [40, 40],
            maxZoom: 18
          });
        }
      }
    }

    // Run conversion
    function runConversion() {
      updateLineCount();
      const raw = el.inputArea.value;
      state.showAllRows = false;

      if (!raw.trim()) {
        state.lastBatch = null;
        renderEmpty();
        clearMapLayer();
        return;
      }

      const hasIdVal = el.hasIdColumn.value === 'auto' ? 'auto' : el.hasIdColumn.value === 'true';
      const config = {
        mode: state.mode,
        decOrder: el.decOrder.value,
        utmOrder: el.utmOrder.value,
        forcedZone: (state.mode === 'dec2utm' && el.zoneMode.value === 'fixed') ? Number(el.zoneNumber.value) : null,
        forcedHemisphere: (state.mode === 'dec2utm' && el.zoneMode.value === 'fixed' && el.hemisphere.value !== 'auto') ? el.hemisphere.value : null,
        defaultZone: Number(el.zoneNumber.value) || 19,
        defaultHemisphere: el.hemisphere.value === 'N' ? 'N' : 'S',
        datum: el.datum.value,
        hasIdColumn: hasIdVal
      };

      const t0 = performance.now();
      const batch = UTM.convertBatch(raw, config);
      const elapsedMs = performance.now() - t0;
      batch.elapsedMs = elapsedMs;
      state.lastBatch = batch;

      renderSummary(batch);
      renderTable(batch);
      if (state.activeTab === 'plot') {
        renderPlot(batch);
      } else if (state.activeTab === 'map') {
        updateMapLayer(true);
      }
      setExportButtonsEnabled(batch.summary.ok + batch.summary.warn > 0);
    }

    function setExportButtonsEnabled(enabled) {
      el.btnCopyExcel.disabled = !enabled;
      el.btnCopyCad.disabled = !enabled;
      el.btnDownloadCsv.disabled = !enabled;
      el.btnOpenScrModal.disabled = !enabled;
      el.btnDownloadKml.disabled = !enabled;
    }

    function renderEmpty() {
      setExportButtonsEnabled(false);
      el.summaryStats.innerHTML = '<span class="conv-pill">Esperando datos…</span>';
      el.tableWrap.innerHTML =
        '<div class="conv-empty">' +
        '<strong>Pega tus coordenadas en el panel izquierdo</strong>' +
        'La conversión es automática y verifica cada punto con control de precisión ida y vuelta (&lt; 0.001 mm).<br>' +
        'Soporta miles de filas copiadas directamente desde Microsoft Excel o archivos CSV / TXT.' +
        '</div>';
      el.tableFooter.hidden = true;
      el.cadPlotSvg.innerHTML = '';
      el.plotMeta.textContent = 'Sin datos para graficar';
      el.mapMeta.textContent = 'Sin puntos para mostrar en el mapa';
      el.filterIssues.textContent = 'Solo alertas/errores';
    }

    function renderSummary(batch) {
      const s = batch.summary;
      const valid = s.ok + s.warn;
      const zones = new Set();
      const epsgs = new Set();
      for (const r of batch.rows) {
        if (r.status !== 'error' && r.output) {
          zones.add(r.output.zoneLabel);
          if (r.output.epsg) epsgs.add(r.output.epsg);
        }
      }

      const parts = [];
      parts.push(`<span class="conv-pill ok">✓ ${valid.toLocaleString('es')} válidos</span>`);
      if (s.warn > 0) {
        parts.push(`<span class="conv-pill warn">⚠ ${s.warn.toLocaleString('es')} alertas</span>`);
      }
      if (s.error > 0) {
        parts.push(`<span class="conv-pill err">✕ ${s.error.toLocaleString('es')} errores</span>`);
      }
      if (zones.size > 0) {
        const zText = zones.size <= 3 ? Array.from(zones).join(', ') : `${zones.size} zonas`;
        const epsgHint = epsgs.size === 1 ? ` (${Array.from(epsgs)[0]})` : '';
        parts.push(`<span class="conv-pill accent">Zona: ${escHtml(zText)}${escHtml(epsgHint)}</span>`);
      }
      if (valid > 0) {
        const errTxt = s.maxRoundTripErrorMm < 0.0001 ? '< 0.0001 mm' : `${s.maxRoundTripErrorMm.toFixed(4)} mm`;
        parts.push(`<span class="conv-pill ok" title="Error máximo comprobado convirtiendo ida y vuelta todos los puntos">✓ Ida-vuelta ${errTxt}</span>`);
      }

      el.summaryStats.innerHTML = parts.join('');
      el.filterIssues.textContent = `Solo alertas/errores (${s.warn + s.error})`;
    }

    function renderTable(batch) {
      if (!batch || batch.rows.length === 0) {
        renderEmpty();
        return;
      }

      const decSep = el.outDecSep.value;
      const utmDec = Number(el.utmDecimals.value);
      const degDec = Number(el.degDecimals.value);

      const filtered = state.filterMode === 'issues'
        ? batch.rows.filter(r => r.status !== 'ok')
        : batch.rows;

      if (filtered.length === 0) {
        el.tableWrap.innerHTML =
          '<div class="conv-empty"><strong>✓ Sin alertas ni errores</strong>Todas las coordenadas se convirtieron correctamente.</div>';
        el.tableFooter.hidden = true;
        return;
      }

      const hasAnyId = batch.rows.some(r => r.id !== '');
      const hasAnyZ = batch.rows.some(r => r.z !== '');
      const limit = state.showAllRows ? filtered.length : Math.min(filtered.length, MAX_INITIAL_ROWS);
      const slice = filtered.slice(0, limit);

      let html = '<table class="conv-table"><thead><tr>';
      html += '<th>Est.</th><th>#</th>';
      if (hasAnyId) html += '<th>ID</th>';

      if (batch.mode === 'dec2utm') {
        html += '<th>Latitud</th><th>Longitud</th>';
        html += '<th>Este (X)</th><th>Norte (Y)</th><th>Zona</th><th>EPSG</th>';
      } else {
        html += '<th>Este (X)</th><th>Norte (Y)</th><th>Zona</th>';
        html += '<th>Latitud</th><th>Longitud</th><th>EPSG</th>';
      }
      if (hasAnyZ) html += '<th>Z / Extra</th>';
      html += '<th>Mapa</th><th>Detalle</th>';
      html += '</tr></thead><tbody>';

      for (const r of slice) {
        const rowCls = r.status === 'error' ? 'row-err' : (r.status === 'warn' ? 'row-warn' : '');
        html += `<tr class="${rowCls}">`;
        html += `<td><span class="conv-dot ${r.status}" title="${r.status === 'ok' ? 'Correcto' : escHtml(r.messages.join(' | '))}"></span></td>`;
        html += `<td class="num">${r.lineNum}</td>`;
        if (hasAnyId) html += `<td>${escHtml(r.id || '')}</td>`;

        if (r.status === 'error') {
          const colSpan = (hasAnyZ ? 9 : 8);
          html += `<td colspan="${colSpan}" class="conv-err-msg">Línea ${r.lineNum}: ${escHtml(r.messages.join(' | '))} <span class="conv-raw-snippet">(${escHtml(r.rawLine.slice(0, 60))})</span></td>`;
        } else if (batch.mode === 'dec2utm') {
          const lat = r.input.lat;
          const lon = r.input.lon;
          const mapUrl = `https://www.google.com/maps?q=${lat.toFixed(7)},${lon.toFixed(7)}`;
          html += `<td class="num">${UTM.formatNum(lat, degDec, decSep)}</td>`;
          html += `<td class="num">${UTM.formatNum(lon, degDec, decSep)}</td>`;
          html += `<td class="num highlight">${UTM.formatNum(r.output.easting, utmDec, decSep)}</td>`;
          html += `<td class="num highlight">${UTM.formatNum(r.output.northing, utmDec, decSep)}</td>`;
          html += `<td><strong>${escHtml(r.output.zoneLabel)}</strong> <span class="conv-band">(${escHtml(r.output.band)})</span></td>`;
          html += `<td class="num">${escHtml(r.output.epsg || r.output.datum)}</td>`;
          if (hasAnyZ) html += `<td class="num">${escHtml(r.z)}</td>`;
          html += `<td><a class="conv-map-link" href="${mapUrl}" target="_blank" rel="noopener" title="Verificar punto en Google Maps">📍</a></td>`;
          html += `<td class="conv-warn-msg">${r.messages.length ? escHtml(r.messages.join(' | ')) : 'OK'}</td>`;
        } else {
          const lat = r.output.lat;
          const lon = r.output.lon;
          const mapUrl = `https://www.google.com/maps?q=${lat.toFixed(7)},${lon.toFixed(7)}`;
          html += `<td class="num">${UTM.formatNum(r.input.easting, utmDec, decSep)}</td>`;
          html += `<td class="num">${UTM.formatNum(r.input.northing, utmDec, decSep)}</td>`;
          html += `<td>${escHtml(r.output.zoneLabel)}</td>`;
          html += `<td class="num highlight">${UTM.formatNum(lat, degDec, decSep)}</td>`;
          html += `<td class="num highlight">${UTM.formatNum(lon, degDec, decSep)}</td>`;
          html += `<td class="num">${escHtml(r.output.epsg || r.output.datum)}</td>`;
          if (hasAnyZ) html += `<td class="num">${escHtml(r.z)}</td>`;
          html += `<td><a class="conv-map-link" href="${mapUrl}" target="_blank" rel="noopener" title="Verificar punto en Google Maps">📍</a></td>`;
          html += `<td class="conv-warn-msg">${r.messages.length ? escHtml(r.messages.join(' | ')) : 'OK'}</td>`;
        }

        html += '</tr>';
      }

      html += '</tbody></table>';
      el.tableWrap.innerHTML = html;

      el.tableFooter.hidden = false;
      const hdrNote = batch.skippedHeader ? ' · Encabezado detectado y omitido' : '';
      el.tableFooterInfo.textContent =
        `Mostrando ${slice.length.toLocaleString('es')} de ${filtered.length.toLocaleString('es')} filas (${batch.elapsedMs.toFixed(1)} ms)${hdrNote}. Al copiar o exportar se incluyen siempre el 100% de los puntos válidos.`;

      if (filtered.length > limit) {
        el.btnShowAllRows.hidden = false;
        el.btnShowAllRows.textContent = `Mostrar todas (${filtered.length.toLocaleString('es')})`;
      } else {
        el.btnShowAllRows.hidden = true;
      }
    }

    // Offline 2D CAD SVG Plot (true aspect ratio Easting/Northing)
    function renderPlot(batch) {
      const svg = el.cadPlotSvg;
      svg.innerHTML = '';
      el.plotTooltip.hidden = true;

      if (!batch) {
        el.plotMeta.textContent = 'Sin datos para graficar';
        return;
      }

      const valid = batch.rows.filter(r => r.status !== 'error');
      if (valid.length === 0) {
        el.plotMeta.textContent = 'Sin puntos válidos para graficar';
        return;
      }

      const zones = new Set(valid.map(r => (batch.mode === 'dec2utm' ? r.output.zoneLabel : `${r.input.zone}${r.input.hemisphere}`)));
      const singleZone = zones.size === 1;

      const pts = valid.map(r => {
        const e = batch.mode === 'dec2utm' ? r.output.easting : r.input.easting;
        const n = batch.mode === 'dec2utm' ? r.output.northing : r.input.northing;
        const lat = batch.mode === 'dec2utm' ? r.input.lat : r.output.lat;
        const lon = batch.mode === 'dec2utm' ? r.input.lon : r.output.lon;
        return {
          label: r.id || `P${r.index}`,
          x: singleZone ? e : lon,
          y: singleZone ? n : lat,
          e, n, lat, lon,
          zone: batch.mode === 'dec2utm' ? r.output.zoneLabel : `${r.input.zone}${r.input.hemisphere}`
        };
      });

      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }

      const W = 900, H = 460, PAD = 48;
      const spanX = Math.max(maxX - minX, singleZone ? 1 : 0.0001);
      const spanY = Math.max(maxY - minY, singleZone ? 1 : 0.0001);
      const scale = Math.min((W - 2 * PAD) / spanX, (H - 2 * PAD) / spanY);

      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;

      const toSvgX = (x) => W / 2 + (x - cx) * scale;
      const toSvgY = (y) => H / 2 - (y - cy) * scale;

      const ns = 'http://www.w3.org/2000/svg';
      const addEl = (tag, attrs) => {
        const node = document.createElementNS(ns, tag);
        for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
        svg.appendChild(node);
        return node;
      };

      // Subtle CAD grid
      const gridSteps = 8;
      for (let i = 0; i <= gridSteps; i++) {
        const gx = PAD + ((W - 2 * PAD) * i) / gridSteps;
        const gy = PAD + ((H - 2 * PAD) * i) / gridSteps;
        addEl('line', { x1: gx, y1: PAD / 2, x2: gx, y2: H - PAD / 2, stroke: '#263547', 'stroke-width': 1, 'stroke-dasharray': '3,4' });
        addEl('line', { x1: PAD / 2, y1: gy, x2: W - PAD / 2, y2: gy, stroke: '#263547', 'stroke-width': 1, 'stroke-dasharray': '3,4' });
      }

      // North Arrow
      addEl('path', { d: `M ${W - 30} 52 L ${W - 30} 22 M ${W - 36} 30 L ${W - 30} 21 L ${W - 24} 30`, stroke: '#4fd1c5', 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round' });
      const nTxt = addEl('text', { x: W - 30, y: 66, 'text-anchor': 'middle', fill: '#4fd1c5', 'font-size': 12, 'font-weight': 700 });
      nTxt.textContent = 'N';

      const step = pts.length > 2500 ? Math.ceil(pts.length / 2500) : 1;

      if (el.plotConnect.checked && pts.length >= 2) {
        const polyPts = [];
        for (let i = 0; i < pts.length; i += step) {
          polyPts.push(`${toSvgX(pts[i].x).toFixed(1)},${toSvgY(pts[i].y).toFixed(1)}`);
        }
        addEl('polyline', {
          points: polyPts.join(' '),
          fill: 'none',
          stroke: '#4fd1c5',
          'stroke-width': 1.8,
          'stroke-opacity': 0.85
        });
      }

      const showLabels = el.plotLabels.checked && pts.length <= 120;
      for (let i = 0; i < pts.length; i += step) {
        const p = pts[i];
        const sx = toSvgX(p.x);
        const sy = toSvgY(p.y);
        const circle = addEl('circle', {
          cx: sx.toFixed(1),
          cy: sy.toFixed(1),
          r: pts.length > 300 ? 2.5 : 4.5,
          fill: i === 0 ? '#48d597' : (i === pts.length - 1 ? '#ff6b6b' : '#4fd1c5'),
          stroke: '#0f1620',
          'stroke-width': pts.length > 300 ? 0.6 : 1.4,
          style: 'cursor:pointer'
        });

        circle.addEventListener('mouseenter', () => {
          el.plotTooltip.textContent =
            `${p.label} (${p.zone})\n` +
            `E: ${p.e.toFixed(3)} m\n` +
            `N: ${p.n.toFixed(3)} m\n` +
            `Lat: ${p.lat.toFixed(6)}°\n` +
            `Lon: ${p.lon.toFixed(6)}°`;
          el.plotTooltip.hidden = false;
          const wrapRect = svg.parentElement.getBoundingClientRect();
          const cRect = circle.getBoundingClientRect();
          const left = Math.min(wrapRect.width - 205, Math.max(8, cRect.left - wrapRect.left + 12));
          const top = Math.max(8, cRect.top - wrapRect.top - 10);
          el.plotTooltip.style.left = `${left}px`;
          el.plotTooltip.style.top = `${top}px`;
        });
        circle.addEventListener('mouseleave', () => {
          el.plotTooltip.hidden = true;
        });

        if (showLabels) {
          const isClosedRepeat =
            i === pts.length - 1 &&
            pts.length > 1 &&
            Math.abs(p.x - pts[0].x) < 1e-6 &&
            Math.abs(p.y - pts[0].y) < 1e-6;
          const lbl = addEl('text', {
            x: (sx + 7).toFixed(1),
            y: (isClosedRepeat ? sy + 14 : sy - 6).toFixed(1),
            fill: '#e6edf5',
            'font-size': 11,
            'font-family': 'ui-monospace, Consolas, monospace'
          });
          lbl.textContent = p.label;
        }
      }

      if (singleZone) {
        const dx = maxX - minX;
        const dy = maxY - minY;
        const fmtDist = (m) => m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m.toFixed(2)} m`;
        el.plotMeta.textContent = `Zona ${Array.from(zones)[0]} · Ancho (ΔE): ${fmtDist(dx)} · Alto (ΔN): ${fmtDist(dy)} · Puntos: ${pts.length.toLocaleString('es')}`;
      } else {
        el.plotMeta.textContent = `Múltiples zonas (${Array.from(zones).join(', ')}) · Vista geográfica Lon/Lat · Puntos: ${pts.length.toLocaleString('es')}`;
      }
    }

    // Quick Single-Point Calculator
    function updateSingleCalc() {
      const decSep = el.outDecSep.value;
      const utmDec = Number(el.utmDecimals.value);
      const degDec = Number(el.degDecimals.value);
      const datum = el.datum.value;

      try {
        if (state.singleMode === 'dec2utm') {
          const lat = UTM.parseNumberOrDms(el.sLat.value);
          const lon = UTM.parseNumberOrDms(el.sLon.value);
          const fz = el.sForceZone.value.trim() ? Number(el.sForceZone.value.trim()) : null;
          const r = UTM.latLonToUtm(lat, lon, { forcedZone: fz, datum });
          const mapUrl = `https://www.google.com/maps?q=${lat.toFixed(7)},${lon.toFixed(7)}`;

          el.singleResultBox.innerHTML = `
            <div class="conv-qr-item"><span class="conv-qr-label">Este (X)</span><span class="conv-qr-value accent">${UTM.formatNum(r.easting, utmDec, decSep)} m</span></div>
            <div class="conv-qr-item"><span class="conv-qr-label">Norte (Y)</span><span class="conv-qr-value accent">${UTM.formatNum(r.northing, utmDec, decSep)} m</span></div>
            <div class="conv-qr-item"><span class="conv-qr-label">Zona / Hemisferio / Banda</span><span class="conv-qr-value">${r.zoneLabel} (Banda ${r.band})</span></div>
            <div class="conv-qr-item"><span class="conv-qr-label">Código EPSG</span><span class="conv-qr-value">${r.epsg || r.datum}</span></div>
            <div class="conv-qr-item"><span class="conv-qr-label">Formato AutoCAD (X,Y)</span><span class="conv-qr-value">${r.easting.toFixed(utmDec)},${r.northing.toFixed(utmDec)}</span></div>
            <div class="conv-qr-item"><span class="conv-qr-label">Grados Minutos Segundos</span><span class="conv-qr-value sm">${UTM.formatDms(lat, true)}<br>${UTM.formatDms(lon, false)}</span></div>
            <div class="conv-qr-item"><span class="conv-qr-label">Convergencia / Factor Escala</span><span class="conv-qr-value sm">${r.convergence.toFixed(5)}° · k = ${r.scale.toFixed(7)}</span></div>
            <div class="conv-qr-item"><span class="conv-qr-label">Verificar ubicación</span><span class="conv-qr-value"><a class="conv-map-link" href="${mapUrl}" target="_blank" rel="noopener">📍 Abrir en Google Maps</a></span></div>
          `;
        } else {
          const e = UTM.parseNumberOrDms(el.sEast.value);
          const n = UTM.parseNumberOrDms(el.sNorth.value);
          const z = Number(el.sZone.value);
          const h = el.sHemi.value;
          const r = UTM.utmToLatLon(e, n, z, h, { datum });
          const mapUrl = `https://www.google.com/maps?q=${r.lat.toFixed(7)},${r.lon.toFixed(7)}`;

          el.singleResultBox.innerHTML = `
            <div class="conv-qr-item"><span class="conv-qr-label">Latitud</span><span class="conv-qr-value accent">${UTM.formatNum(r.lat, degDec, decSep)}°</span></div>
            <div class="conv-qr-item"><span class="conv-qr-label">Longitud</span><span class="conv-qr-value accent">${UTM.formatNum(r.lon, degDec, decSep)}°</span></div>
            <div class="conv-qr-item"><span class="conv-qr-label">Grados Minutos Segundos</span><span class="conv-qr-value sm">${UTM.formatDms(r.lat, true)}<br>${UTM.formatDms(r.lon, false)}</span></div>
            <div class="conv-qr-item"><span class="conv-qr-label">Zona / Banda / EPSG</span><span class="conv-qr-value">${r.zoneLabel} (${r.band}) · ${r.epsg || r.datum}</span></div>
            <div class="conv-qr-item"><span class="conv-qr-label">Convergencia / Factor Escala</span><span class="conv-qr-value sm">${r.convergence.toFixed(5)}° · k = ${r.scale.toFixed(7)}</span></div>
            <div class="conv-qr-item"><span class="conv-qr-label">Verificar ubicación</span><span class="conv-qr-value"><a class="conv-map-link" href="${mapUrl}" target="_blank" rel="noopener">📍 Abrir en Google Maps</a></span></div>
          `;
        }
      } catch (err) {
        el.singleResultBox.innerHTML = `<div class="conv-err-msg">${escHtml(err.message)}</div>`;
      }
    }

    // Clipboard & file download helpers
    async function copyToClipboard(text) {
      if (navigator.clipboard && window.isSecureContext) {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch (_) {
          // Fallback below
        }
      }
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (_) {
        ok = false;
      }
      document.body.removeChild(ta);
      return ok;
    }

    function downloadFile(content, filename, mimeType) {
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    let debounceTimer = null;
    function scheduleConvert() {
      updateLineCount();
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(runConversion, 140);
    }

    // Subtab switcher
    function setSubtab(tabName) {
      state.activeTab = tabName;
      stageRoot.querySelectorAll('.conv-subtab').forEach(b => {
        b.classList.toggle('active', b.dataset.subtab === tabName);
      });
      el.tabTable.hidden = tabName !== 'table';
      el.tabPlot.hidden = tabName !== 'plot';
      el.tabMapBar.hidden = tabName !== 'map';
      el.tabSingle.hidden = tabName !== 'single';
      el.tableFilters.hidden = tabName !== 'table';

      stageRoot.classList.toggle('map-peek', tabName === 'map');

      if (tabName === 'plot' && state.lastBatch) {
        renderPlot(state.lastBatch);
      } else if (tabName === 'map') {
        updateMapLayer(true);
      } else {
        clearMapLayer();
        if (tabName === 'single') updateSingleCalc();
      }
    }

    // --- Event Listeners ---
    [el.modeDec2Utm, el.modeUtm2Dec].forEach(btn => {
      btn.addEventListener('click', () => {
        state.mode = btn.dataset.mode;
        syncModeUi();
        savePrefs();
        runConversion();
      });
    });

    el.btnSwap.addEventListener('click', () => {
      if (!state.lastBatch || state.lastBatch.summary.ok + state.lastBatch.summary.warn === 0) {
        notify('Primero convierte algunas coordenadas para poder invertir.', 'err');
        return;
      }
      const prevBatch = state.lastBatch;
      const valid = prevBatch.rows.filter(r => r.status !== 'error');
      const decSep = el.outDecSep.value;
      const utmDec = Number(el.utmDecimals.value);
      const degDec = Number(el.degDecimals.value);

      const lines = [];
      if (prevBatch.mode === 'dec2utm') {
        for (const r of valid) {
          const cols = [];
          if (r.id) cols.push(r.id);
          cols.push(
            UTM.formatNum(r.output.easting, utmDec, decSep),
            UTM.formatNum(r.output.northing, utmDec, decSep),
            r.output.zoneLabel
          );
          if (r.z) cols.push(r.z);
          lines.push(cols.join('\t'));
        }
        state.mode = 'utm2dec';
        el.utmOrder.value = 'en';
        if (valid[0]) {
          el.zoneNumber.value = String(valid[0].output.zone);
          el.hemisphere.value = valid[0].output.hemisphere;
        }
      } else {
        for (const r of valid) {
          const cols = [];
          if (r.id) cols.push(r.id);
          cols.push(
            UTM.formatNum(r.output.lat, degDec, decSep),
            UTM.formatNum(r.output.lon, degDec, decSep)
          );
          if (r.z) cols.push(r.z);
          lines.push(cols.join('\t'));
        }
        state.mode = 'dec2utm';
        el.decOrder.value = 'latlon';
      }

      syncModeUi();
      el.inputArea.value = lines.join('\n');
      savePrefs();
      runConversion();
      notify('⇄ Resultados pasados a entrada para comprobación ida y vuelta.', 'ok');
    });

    [el.decOrder, el.utmOrder, el.zoneMode, el.zoneNumber, el.hemisphere, el.hasIdColumn, el.datum].forEach(ctrl => {
      ctrl.addEventListener('change', () => {
        syncModeUi();
        savePrefs();
        runConversion();
        updateSingleCalc();
      });
    });

    [el.outDecSep, el.utmDecimals, el.degDecimals, el.optHeaders, el.optOnlyConverted].forEach(ctrl => {
      ctrl.addEventListener('change', () => {
        savePrefs();
        if (state.lastBatch) renderTable(state.lastBatch);
        updateSingleCalc();
      });
    });

    el.inputArea.addEventListener('input', scheduleConvert);
    el.btnConvert.addEventListener('click', () => {
      runConversion();
      onCloseSidebar();
    });

    el.btnPaste.addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          el.inputArea.value = text;
          runConversion();
          notify('✓ Coordenadas pegadas desde el portapapeles.', 'ok');
        } else {
          notify('El portapapeles está vacío.', 'err');
        }
      } catch (_) {
        el.inputArea.focus();
        notify('Usa Ctrl+V directamente dentro del cuadro de texto.', '');
      }
    });

    el.btnSample.addEventListener('click', () => {
      if (state.mode === 'dec2utm') {
        el.inputArea.value = [
          'Punto\tLatitud\tLongitud\tCota',
          'V-01\t-12,046374\t-77,042793\t154,20',
          'V-02\t-12,045912\t-77,041480\t155,10',
          'V-03\t-12,047105\t-77,040990\t156,05',
          'V-04\t-12,047650\t-77,042310\t153,80',
          'V-05\t-12,046374\t-77,042793\t154,20'
        ].join('\n');
      } else {
        el.zoneNumber.value = '18';
        el.hemisphere.value = 'S';
        el.inputArea.value = [
          'Punto\tEste\tNorte\tZona\tCota',
          'V-01\t277618,194\t8667490,779\t18S\t154,20',
          'V-02\t277760,722\t8667543,039\t18S\t155,10',
          'V-03\t277815,101\t8667411,452\t18S\t156,05',
          'V-04\t277671,867\t8667350,007\t18S\t153,80',
          'V-05\t277618,194\t8667490,779\t18S\t154,20'
        ].join('\n');
      }
      runConversion();
      notify('✨ Polígono de ejemplo cargado.', 'ok');
    });

    el.btnClear.addEventListener('click', () => {
      el.inputArea.value = '';
      runConversion();
      el.inputArea.focus();
    });

    // Drag & drop + File input
    el.fileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        el.inputArea.value = String(reader.result || '');
        runConversion();
        notify(`📂 Archivo "${file.name}" cargado.`, 'ok');
      };
      reader.readAsText(file, 'UTF-8');
      el.fileInput.value = '';
    });

    ['dragenter', 'dragover'].forEach(evt => {
      el.dropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        el.dropZone.classList.add('drag-over');
      });
    });
    ['dragleave', 'drop'].forEach(evt => {
      el.dropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        el.dropZone.classList.remove('drag-over');
      });
    });
    el.dropZone.addEventListener('drop', (e) => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        el.inputArea.value = String(reader.result || '');
        runConversion();
        notify(`📂 Archivo "${file.name}" cargado.`, 'ok');
      };
      reader.readAsText(file, 'UTF-8');
    });

    // Copy for Excel (TSV)
    el.btnCopyExcel.addEventListener('click', async () => {
      if (!state.lastBatch) return;
      const tsv = UTM.buildExcelTsv(state.lastBatch, {
        decSep: el.outDecSep.value,
        utmDecimals: Number(el.utmDecimals.value),
        degDecimals: Number(el.degDecimals.value),
        includeHeaders: el.optHeaders.checked,
        onlyConverted: el.optOnlyConverted.checked
      });
      const ok = await copyToClipboard(tsv);
      const validCount = state.lastBatch.summary.ok + state.lastBatch.summary.warn;
      if (ok) {
        notify(`✓ ${validCount.toLocaleString('es')} filas copiadas — pega en Excel con Ctrl+V`, 'ok');
      } else {
        notify('No se pudo acceder al portapapeles. Usa "CSV Excel".', 'err');
      }
    });

    // Copy X,Y for AutoCAD
    el.btnCopyCad.addEventListener('click', async () => {
      if (!state.lastBatch) return;
      const cad = UTM.buildAutoCadCoords(state.lastBatch, {
        utmDecimals: Number(el.utmDecimals.value),
        degDecimals: Number(el.degDecimals.value),
        includeZ: false
      });
      const ok = await copyToClipboard(cad);
      const validCount = state.lastBatch.summary.ok + state.lastBatch.summary.warn;
      if (ok) {
        notify(`📐 ${validCount.toLocaleString('es')} coordenadas X,Y copiadas para AutoCAD`, 'ok');
      } else {
        notify('No se pudo copiar al portapapeles.', 'err');
      }
    });

    // Download CSV for Excel
    el.btnDownloadCsv.addEventListener('click', () => {
      if (!state.lastBatch) return;
      const decSep = el.outDecSep.value;
      const colSep = decSep === ',' ? ';' : ',';
      const tsv = UTM.buildExcelTsv(state.lastBatch, {
        decSep,
        utmDecimals: Number(el.utmDecimals.value),
        degDecimals: Number(el.degDecimals.value),
        includeHeaders: el.optHeaders.checked,
        onlyConverted: el.optOnlyConverted.checked,
        includeEpsg: true
      });
      const csv = '\uFEFF' + tsv.replace(/\t/g, colSep);
      const suffix = state.lastBatch.mode === 'dec2utm' ? 'UTM' : 'Decimales';
      downloadFile(csv, `Coordenadas_${suffix}.csv`, 'text/csv;charset=utf-8;');
      notify(`⬇ Descargado Coordenadas_${suffix}.csv (listo para Excel)`, 'ok');
    });

    // AutoCAD .SCR Modal
    const closeModal = () => { el.scrModal.hidden = true; };
    el.btnOpenScrModal.addEventListener('click', () => { el.scrModal.hidden = false; });
    el.btnCloseScrModal.addEventListener('click', closeModal);
    el.btnCancelScr.addEventListener('click', closeModal);
    el.scrModal.addEventListener('click', (e) => {
      if (e.target === el.scrModal) closeModal();
    });
    el.btnDownloadScrConfirm.addEventListener('click', () => {
      if (!state.lastBatch) return;
      const scr = UTM.buildAutoCadScript(state.lastBatch, el.scrDrawType.value, {
        utmDecimals: Number(el.utmDecimals.value),
        textHeight: Number(el.scrTextHeight.value) || 2.5,
        includeLabels: el.scrLabels.checked
      });
      downloadFile(scr, 'Coordenadas_AutoCAD.scr', 'text/plain;charset=utf-8;');
      closeModal();
      notify('⚙ Script Coordenadas_AutoCAD.scr descargado — arrástralo dentro de AutoCAD.', 'ok');
    });

    // Download KML (Google Earth)
    el.btnDownloadKml.addEventListener('click', () => {
      if (!state.lastBatch) return;
      const kml = UTM.buildKml(state.lastBatch, {
        docName: 'Coordenadas CADMapper Libre',
        connectPath: el.plotConnect.checked
      });
      downloadFile(kml, 'Coordenadas_GoogleEarth.kml', 'application/vnd.google-earth.kml+xml;charset=utf-8;');
      notify('🌍 Descargado Coordenadas_GoogleEarth.kml', 'ok');
    });

    // Subtabs
    stageRoot.querySelectorAll('.conv-subtab').forEach(btn => {
      btn.addEventListener('click', () => setSubtab(btn.dataset.subtab));
    });

    // Table Filters & Show All
    el.filterAll.addEventListener('click', () => {
      state.filterMode = 'all';
      el.filterAll.classList.add('active');
      el.filterIssues.classList.remove('active');
      if (state.lastBatch) renderTable(state.lastBatch);
    });
    el.filterIssues.addEventListener('click', () => {
      state.filterMode = 'issues';
      el.filterIssues.classList.add('active');
      el.filterAll.classList.remove('active');
      if (state.lastBatch) renderTable(state.lastBatch);
    });
    el.btnShowAllRows.addEventListener('click', () => {
      state.showAllRows = true;
      if (state.lastBatch) renderTable(state.lastBatch);
    });

    // Plot & Map toggles
    [el.plotConnect, el.plotLabels].forEach(cb => {
      cb.addEventListener('change', () => {
        if (state.lastBatch) renderPlot(state.lastBatch);
      });
    });
    el.mapConnect.addEventListener('change', () => updateMapLayer(false));
    el.mapFitBtn.addEventListener('click', () => updateMapLayer(true));

    // Single-Point Calculator listeners
    el.singleModeDec.addEventListener('click', () => {
      state.singleMode = 'dec2utm';
      el.singleModeDec.classList.add('active');
      el.singleModeUtm.classList.remove('active');
      el.singleInputsDec.hidden = false;
      el.singleInputsUtm.hidden = true;
      updateSingleCalc();
    });
    el.singleModeUtm.addEventListener('click', () => {
      state.singleMode = 'utm2dec';
      el.singleModeUtm.classList.add('active');
      el.singleModeDec.classList.remove('active');
      el.singleInputsUtm.hidden = false;
      el.singleInputsDec.hidden = true;
      updateSingleCalc();
    });
    [el.sLat, el.sLon, el.sForceZone, el.sEast, el.sNorth, el.sZone, el.sHemi].forEach(inp => {
      inp.addEventListener('input', updateSingleCalc);
      inp.addEventListener('change', updateSingleCalc);
    });

    // Lifecycle hook called by main.js when switching top-level sidebar tabs
    function setActive(on) {
      state.active = !!on;
      stageRoot.hidden = !state.active;
      if (state.active) {
        if (state.activeTab === 'map') {
          updateMapLayer(true);
        } else if (state.activeTab === 'plot' && state.lastBatch) {
          renderPlot(state.lastBatch);
        }
      } else {
        clearMapLayer();
      }
    }

    // Initialize
    loadPrefs();
    syncModeUi();
    el.filterAll.classList.add('active');
    updateSingleCalc();
    renderEmpty();

    return { setActive, clearMapLayer };
  }

  g.CMConverterUI = { init };
})(window);

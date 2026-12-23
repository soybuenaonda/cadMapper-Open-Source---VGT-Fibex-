/*
 * Módulo de Tablas de Postes — Generador de DXF independiente.
 * Genera:
 *  1. DXF de tablas de coordenadas paginadas por plano (formato ITEMS | COORDENADAS: LATITUD | LONGITUD).
 *  2. DXF opcional de postes georreferenciados en UTM WGS84 (símbolo + etiqueta).
 * Reutiliza `self.CMDxf` y `self.CMGeo`, sin acoplarse a la extracción de mapas.
 * Se expone como `self.CMTableDxf`.
 */
(function (g) {
  'use strict';

  const TABLE_LAYERS = {
    TABLA_BORDES:       { color: 7 },  // blanco/negro
    TABLA_ENCABEZADOS:  { color: 2 },  // amarillo
    TABLA_TEXTOS:       { color: 7 },  // blanco/negro
    TABLA_TITULO_PLANO: { color: 4 },  // cian (guía de plano, fácil de apagar)
    POSTES_SIMBOLO:     { color: 1 },  // rojo (como en leyenda)
    POSTES_ETIQUETA:    { color: 7 }   // blanco/negro
  };

  const DEFAULT_TABLE_OPTS = {
    splitMode: 'capacity',   // 'capacity' (filas × columnas por plano) | 'sheets' (dividir en N planos)
    rowsPerCol: 60,          // filas de datos por bloque de columna (ej. P0001..P0060)
    colsPerSheet: 5,         // bloques de columna por plano (ej. 5 × 60 = 300 postes/plano)
    sheetCount: 7,           // usado cuando splitMode === 'sheets'
    decimals: 5,             // decimales fijos para lat/lon
    colIdW: 18,              // ancho columna ITEMS (unidades CAD / mm papel)
    colLatW: 24,             // ancho columna LATITUD
    colLonW: 24,             // ancho columna LONGITUD
    rowH: 3.2,               // alto de cada fila de datos
    headerH: 4.0,            // alto de cada una de las 2 filas de encabezado
    textH: 1.8,              // altura de texto de datos
    headerTextH: 2.0,        // altura de texto de encabezado
    sheetGap: 25,            // separación vertical entre tablas de distintos planos
    sheetPrefix: 'PLANO ',   // prefijo de etiqueta guía
    includeSheetLabel: true, // etiqueta guía "PLANO 1 · P0001–P0300" encima de cada tabla
    padEmptyRows: true       // completar filas vacías hasta rowsPerCol para mantener altura uniforme
  };

  /** Calcula cómo se dividen los postes entre planos y columnas. */
  function paginate(poles, opts) {
    const o = Object.assign({}, DEFAULT_TABLE_OPTS, opts);
    const rowsPerCol = Math.max(1, Math.floor(+o.rowsPerCol || 60));
    const sheets = [];
    if (!poles.length) return { sheets, rowsPerCol, maxCols: 0 };

    if (o.splitMode === 'sheets') {
      const nSheets = Math.max(1, Math.floor(+o.sheetCount || 1));
      const perSheet = Math.ceil(poles.length / nSheets);
      for (let s = 0; s < nSheets; s++) {
        const slice = poles.slice(s * perSheet, (s + 1) * perSheet);
        if (!slice.length) break;
        sheets.push(sliceToSheet(s + 1, slice, rowsPerCol));
      }
    } else {
      const colsPerSheet = Math.max(1, Math.floor(+o.colsPerSheet || 5));
      const perSheet = rowsPerCol * colsPerSheet;
      for (let i = 0, s = 1; i < poles.length; i += perSheet, s++) {
        sheets.push(sliceToSheet(s, poles.slice(i, i + perSheet), rowsPerCol));
      }
    }
    const maxCols = Math.max(0, ...sheets.map(sh => sh.columns.length));
    return { sheets, rowsPerCol, maxCols };
  }

  function sliceToSheet(index, slice, rowsPerCol) {
    const columns = [];
    for (let i = 0; i < slice.length; i += rowsPerCol) {
      columns.push(slice.slice(i, i + rowsPerCol));
    }
    return {
      index,
      count: slice.length,
      firstId: slice[0].id,
      lastId: slice[slice.length - 1].id,
      columns
    };
  }

  function fmtCoord(v, decimals) {
    const d = Math.max(1, Math.min(8, Math.floor(+decimals || 5)));
    return Number(v).toFixed(d);
  }

  /**
   * Genera un DXF con todas las tablas de coordenadas paginadas por plano,
   * apiladas verticalmente desde arriba hacia abajo para copiar/pegar en cada Layout.
   */
  function buildTablesDXF(poles, opts) {
    const o = Object.assign({}, DEFAULT_TABLE_OPTS, opts);
    const plan = paginate(poles, o);
    const W = new g.CMDxf.Writer({ ox: 0, oy: 0 });
    const lyBorder = W.addLayer('TABLA_BORDES', TABLE_LAYERS.TABLA_BORDES.color);
    const lyHead   = W.addLayer('TABLA_ENCABEZADOS', TABLE_LAYERS.TABLA_ENCABEZADOS.color);
    const lyText   = W.addLayer('TABLA_TEXTOS', TABLE_LAYERS.TABLA_TEXTOS.color);
    const lyTitle  = W.addLayer('TABLA_TITULO_PLANO', TABLE_LAYERS.TABLA_TITULO_PLANO.color);

    const wId = Math.max(2, +o.colIdW || 18);
    const wLat = Math.max(2, +o.colLatW || 24);
    const wLon = Math.max(2, +o.colLonW || 24);
    const blockW = wId + wLat + wLon;
    const rowH = Math.max(0.5, +o.rowH || 3.2);
    const headH = Math.max(0.5, +o.headerH || 4.0);
    const textH = Math.max(0.2, +o.textH || 1.8);
    const headTextH = Math.max(0.2, +o.headerTextH || 2.0);
    const gap = Math.max(5, +o.sheetGap || 25);
    const dec = o.decimals;

    let cursorY = 0; // bajamos en Y negativo para que PLANO 1 quede arriba

    for (const sheet of plan.sheets) {
      const nCols = sheet.columns.length;
      const nRows = o.padEmptyRows ? plan.rowsPerCol : Math.max(...sheet.columns.map(c => c.length));
      const totalW = nCols * blockW;
      const headerTotalH = headH * 2;
      const totalH = headerTotalH + nRows * rowH;

      const topY = cursorY;
      const botY = topY - totalH;
      const headMidY = topY - headH;
      const dataTopY = topY - headerTotalH;

      // Etiqueta guía del plano encima de la tabla
      if (o.includeSheetLabel) {
        const title = (o.sheetPrefix || 'PLANO ') + sheet.index + '  (' + sheet.firstId + ' - ' + sheet.lastId + ' · ' + sheet.count + ' postes)';
        W.text(lyTitle, totalW / 2, topY + headTextH * 1.4, headTextH * 1.35, 0, title);
      }

      // Marco exterior de la tabla completa
      W.polyline(lyBorder, [0, botY, totalW, botY, totalW, topY, 0, topY], true);

      // Línea inferior del encabezado (separa encabezados de datos)
      W.polyline(lyBorder, [0, dataTopY, totalW, dataTopY], false);

      // Líneas horizontales de las filas de datos (una sola línea de extremo a extremo por fila)
      for (let r = 1; r < nRows; r++) {
        const y = dataTopY - r * rowH;
        W.polyline(lyBorder, [0, y, totalW, y], false);
      }

      // Bloques de columnas
      for (let c = 0; c < nCols; c++) {
        const x0 = c * blockW;
        const x1 = x0 + wId;
        const x2 = x1 + wLat;
        const x3 = x2 + wLon;

        // Separador entre bloques de columnas
        if (c > 0) W.polyline(lyBorder, [x0, botY, x0, topY], false);

        // Línea vertical entre ITEMS y COORDENADAS (de arriba a abajo)
        W.polyline(lyBorder, [x1, botY, x1, topY], false);

        // Línea horizontal solo bajo COORDENADAS (divide COORDENADAS de LATITUD/LONGITUD)
        W.polyline(lyBorder, [x1, headMidY, x3, headMidY], false);

        // Línea vertical entre LATITUD y LONGITUD (desde headMidY hasta abajo)
        W.polyline(lyBorder, [x2, botY, x2, headMidY], false);

        // Textos de encabezado
        W.text(lyHead, x0 + wId / 2, topY - headerTotalH / 2, headTextH, 0, 'ITEMS');
        W.text(lyHead, x1 + (wLat + wLon) / 2, topY - headH / 2, headTextH, 0, 'COORDENADAS');
        W.text(lyHead, x1 + wLat / 2, headMidY - headH / 2, headTextH * 0.9, 0, 'LATITUD');
        W.text(lyHead, x2 + wLon / 2, headMidY - headH / 2, headTextH * 0.9, 0, 'LONGITUD');

        // Filas de datos
        const colPoles = sheet.columns[c];
        for (let r = 0; r < colPoles.length; r++) {
          const p = colPoles[r];
          const cy = dataTopY - (r + 0.5) * rowH;
          W.text(lyText, x0 + wId / 2, cy, textH, 0, p.id);
          W.text(lyText, x1 + wLat / 2, cy, textH, 0, fmtCoord(p.lat, dec));
          W.text(lyText, x2 + wLon / 2, cy, textH, 0, fmtCoord(p.lon, dec));
        }
      }

      cursorY = botY - gap - (o.includeSheetLabel ? headTextH * 3 : 0);
    }

    const blob = W.toBlob();
    const firstSheetCols = plan.sheets[0] ? plan.sheets[0].columns.length : 0;
    const sampleW = firstSheetCols * blockW;
    const sampleH = headH * 2 + plan.rowsPerCol * rowH;
    return {
      blob,
      plan,
      stats: {
        sheets: plan.sheets.length,
        poles: poles.length,
        entities: W.count,
        bytes: blob.size,
        sheetWidth: sampleW,
        sheetHeight: sampleH
      }
    };
  }

  /**
   * Genera un DXF con los postes georreferenciados en coordenadas UTM reales (WGS84),
   * listos para superponer sobre el plano de calles de CADMapper Libre.
   */
  function buildPolesUTMDXF(poles, opts) {
    opts = opts || {};
    const radius = Math.max(0.2, +opts.symbolRadius || 1.5);
    const labelH = Math.max(0.2, +opts.labelHeight || 2.0);
    const segs = 16;

    // Zona UTM a partir del centroide de todos los postes
    let sLat = 0, sLon = 0;
    for (const p of poles) { sLat += p.lat; sLon += p.lon; }
    const clat = sLat / poles.length, clon = sLon / poles.length;
    const proj = g.CMGeo.createUTM(g.CMGeo.utmZone(clat, clon), clat < 0);

    const W = new g.CMDxf.Writer({ ox: 0, oy: 0 });
    const lySym = W.addLayer('POSTES_SIMBOLO', TABLE_LAYERS.POSTES_SIMBOLO.color);
    const lyLbl = W.addLayer('POSTES_ETIQUETA', TABLE_LAYERS.POSTES_ETIQUETA.color);

    const unitRing = [];
    for (let i = 0; i < segs; i++) {
      const a = (2 * Math.PI * i) / segs;
      unitRing.push([Math.cos(a), Math.sin(a)]);
    }

    for (const p of poles) {
      const xy = proj.forward(p.lon, p.lat);
      const cx = xy[0], cy = xy[1];
      // Doble círculo concéntrico (símbolo clásico de poste eléctrico)
      for (const r of [radius, radius * 0.52]) {
        const c = new Array(segs * 2);
        for (let i = 0; i < segs; i++) {
          c[2 * i] = cx + unitRing[i][0] * r;
          c[2 * i + 1] = cy + unitRing[i][1] * r;
        }
        W.polyline(lySym, c, true);
      }
      W.text(lyLbl, cx + radius * 1.4 + labelH * p.id.length * 0.35, cy, labelH, 0, p.id);
    }

    const blob = W.toBlob();
    return {
      blob,
      proj,
      stats: { poles: poles.length, entities: W.count, bytes: blob.size }
    };
  }

  g.CMTableDxf = { DEFAULT_TABLE_OPTS, TABLE_LAYERS, paginate, buildTablesDXF, buildPolesUTMDXF };
})(self);

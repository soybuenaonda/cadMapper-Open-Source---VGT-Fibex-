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
    padEmptyRows: true,      // completar filas vacías hasta rowsPerCol para mantener altura uniforme
    asBlock: true,           // agrupar cada tabla en un único bloque CAD (INSERT) para mover/escalar sin soltar líneas
    fitToBox: false,         // ajustar automáticamente a un Ancho × Alto objetivo del Layout
    boxWidth: 180,           // ancho objetivo en unidades del Layout (cuando fitToBox === true)
    boxHeight: 95            // alto objetivo en unidades del Layout (cuando fitToBox === true)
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

  /** Calcula dimensiones efectivas de celda/texto (incluyendo ajuste automático a caja del Layout). */
  function computeMetrics(poles, plan, opts) {
    const o = Object.assign({}, DEFAULT_TABLE_OPTS, opts);
    let wId = Math.max(2, +o.colIdW || 18);
    let wLat = Math.max(2, +o.colLatW || 24);
    let wLon = Math.max(2, +o.colLonW || 24);
    let rowH = Math.max(0.5, +o.rowH || 3.2);
    let headH = Math.max(0.5, +o.headerH || 4.0);
    let textH = Math.max(0.2, +o.textH || 1.8);
    let headTextH = Math.max(0.2, +o.headerTextH || 2.0);
    const dec = o.decimals;

    const maxCols = Math.max(1, plan.maxCols || 1);
    const maxRows = o.padEmptyRows
      ? plan.rowsPerCol
      : Math.max(1, ...plan.sheets.map(sh => Math.max(1, ...sh.columns.map(c => c.length))));

    if (o.fitToBox) {
      const targetW = Math.max(10, +o.boxWidth || 180);
      const targetH = Math.max(10, +o.boxHeight || 95);
      const origW = maxCols * (wId + wLat + wLon);
      const origH = headH * 2 + maxRows * rowH;
      const kx = targetW / origW;
      const ky = targetH / origH;

      wId *= kx;
      wLat *= kx;
      wLon *= kx;
      rowH *= ky;
      headH *= ky;

      let maxIdChars = 5;
      let maxCoordChars = Math.max(8, (Math.floor(+dec || 5)) + 5);
      for (let i = 0; i < poles.length; i++) {
        const idLen = String(poles[i].id || '').length;
        if (idLen > maxIdChars) maxIdChars = idLen;
        const latLen = fmtCoord(poles[i].lat, dec).length;
        const lonLen = fmtCoord(poles[i].lon, dec).length;
        if (latLen > maxCoordChars) maxCoordChars = latLen;
        if (lonLen > maxCoordChars) maxCoordChars = lonLen;
      }

      const fitTextH = Math.min(
        rowH * 0.62,
        (wId * 0.86) / (maxIdChars * 0.78),
        (Math.min(wLat, wLon) * 0.86) / (maxCoordChars * 0.78)
      );
      const fitHeadTextH = Math.min(
        headH * 0.58,
        (wId * 0.86) / (5 * 0.82),
        (Math.min(wLat, wLon) * 0.86) / (8 * 0.82),
        ((wLat + wLon) * 0.88) / (11 * 0.82)
      );
      textH = Math.max(0.15, fitTextH);
      headTextH = Math.max(0.15, fitHeadTextH);
    }

    const blockW = wId + wLat + wLon;
    return {
      wId, wLat, wLon, blockW, rowH, headH, textH, headTextH,
      maxSheetW: maxCols * blockW,
      maxSheetH: headH * 2 + maxRows * rowH
    };
  }

  /**
   * Genera un DXF con todas las tablas de coordenadas paginadas por plano,
   * apiladas verticalmente desde arriba hacia abajo para copiar/pegar en cada Layout.
   * Si `asBlock` es true (por defecto), cada plano se agrupa como un único Bloque CAD (`INSERT`)
   * para poder moverlo, copiarlo y escalarlo en el Layout con 1 clic sin que se separen líneas.
   */
  function buildTablesDXF(poles, opts) {
    const o = Object.assign({}, DEFAULT_TABLE_OPTS, opts);
    const plan = paginate(poles, o);
    const W = new g.CMDxf.Writer({ ox: 0, oy: 0 });
    const lyBorder = W.addLayer('TABLA_BORDES', TABLE_LAYERS.TABLA_BORDES.color);
    const lyHead   = W.addLayer('TABLA_ENCABEZADOS', TABLE_LAYERS.TABLA_ENCABEZADOS.color);
    const lyText   = W.addLayer('TABLA_TEXTOS', TABLE_LAYERS.TABLA_TEXTOS.color);
    const lyTitle  = W.addLayer('TABLA_TITULO_PLANO', TABLE_LAYERS.TABLA_TITULO_PLANO.color);

    const M = computeMetrics(poles, plan, o);
    const { wId, wLat, wLon, blockW, rowH, headH, textH, headTextH } = M;
    const gap = Math.max(5, +o.sheetGap || 25);
    const dec = o.decimals;
    const useBlock = o.asBlock !== false;

    let cursorY = 0; // bajamos en Y negativo para que PLANO 1 quede arriba
    const blockNames = [];

    for (const sheet of plan.sheets) {
      const nCols = sheet.columns.length;
      const nRows = o.padEmptyRows ? plan.rowsPerCol : Math.max(...sheet.columns.map(c => c.length));
      const totalW = nCols * blockW;
      const headerTotalH = headH * 2;
      const totalH = headerTotalH + nRows * rowH;

      const worldTopY = cursorY;
      const worldBotY = worldTopY - totalH;

      // Etiqueta guía del plano encima de la tabla (en espacio modelo, fuera del bloque para copiar solo la tabla limpia)
      if (o.includeSheetLabel) {
        const title = (o.sheetPrefix || 'PLANO ') + sheet.index + '  (' + sheet.firstId + ' - ' + sheet.lastId + ' · ' + sheet.count + ' postes)';
        W.text(lyTitle, totalW / 2, worldTopY + headTextH * 1.4, headTextH * 1.35, 0, title);
      }

      // Coordenadas locales: si es bloque, esquina superior izquierda = (0, 0); si no, en worldTopY
      const topY = useBlock ? 0 : worldTopY;
      const botY = topY - totalH;
      const headMidY = topY - headH;
      const dataTopY = topY - headerTotalH;

      let blkName = null;
      if (useBlock) {
        const prefixClean = String(o.sheetPrefix || 'PLANO_').trim().replace(/[^A-Za-z0-9_]+/g, '_');
        blkName = W.beginBlock('TABLA_' + (prefixClean || 'PLANO') + '_' + sheet.index);
        blockNames.push(blkName);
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

      if (useBlock) {
        W.endBlock();
        W.insert(lyBorder, blkName, 0, worldTopY, 1, 1, 0);
      }

      cursorY = worldBotY - gap - (o.includeSheetLabel ? headTextH * 3 : 0);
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
        sheetHeight: sampleH,
        asBlock: useBlock,
        blocks: blockNames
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

  function escapeLispStr(s) {
    return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n\t]+/g, ' ');
  }

  /**
   * Genera un script AutoLISP (.lsp) que crea tablas NATIVAS de AutoCAD (ACAD_TABLE)
   * directamente en el Layout (o Espacio Modelo) haciendo clic en las 2 esquinas del espacio disponible.
   * Ventajas: 1 solo objeto nativo con pinzamientos azules en bordes/esquinas, texto 1:1 sin achatarse
   * y celdas editables directamente en AutoCAD / Civil 3D.
   */
  function buildTablesLISP(poles, opts) {
    const o = Object.assign({}, DEFAULT_TABLE_OPTS, opts);
    const plan = paginate(poles, o);
    const dec = o.decimals;
    const wId = Math.max(2, +o.colIdW || 18);
    const wLat = Math.max(2, +o.colLatW || 24);
    const wLon = Math.max(2, +o.colLonW || 24);
    const blockSum = wId + wLat + wLon;
    const rId = (wId / blockSum).toFixed(4);
    const rLat = (wLat / blockSum).toFixed(4);
    const rLon = (wLon / blockSum).toFixed(4);
    const maxDataRows = plan.rowsPerCol;

    const out = [];
    out.push(';;; ==========================================================================');
    out.push(';;; CADMapper Libre - Generador de Tablas Nativas de AutoCAD (ACAD_TABLE)');
    out.push(';;; Arrastra este archivo .lsp dentro de AutoCAD (o usa APPLOAD).');
    out.push(';;; Luego ve a tu Layout y escribe:  TABLASPOSTES   (o TABLA1, TABLA2, ...)');
    out.push(';;; Haz clic en la esquina superior izquierda y en la esquina inferior derecha');
    out.push(';;; de tu cuadro: la tabla encaja exacta y el texto NUNCA se achata.');
    out.push(';;; ==========================================================================');
    out.push('(vl-load-com)');
    out.push('');
    out.push('(defun _cm-draw-native-table (nBlkCols nDataRows dataRows / doc spc p1 p2 xMin yMax boxW boxH totalRows totalCols');
    out.push('                              blkW cWId cWLat cWLon headH rowH dataTextH headTextH tbl r c b colBase rowData idx)');
    out.push('  (setq p1 (getpoint "\\nEsquina superior izquierda donde colocar la tabla: "))');
    out.push('  (if (null p1)');
    out.push('    (princ "\\nCancelado.")');
    out.push('    (progn');
    out.push('      (setq p2 (getcorner p1 "\\nEsquina inferior derecha del espacio en tu Layout: "))');
    out.push('      (if (null p2)');
    out.push('        (princ "\\nCancelado.")');
    out.push('        (progn');
    out.push('          (setq xMin (min (car p1) (car p2))');
    out.push('                yMax (max (cadr p1) (cadr p2))');
    out.push('                boxW (abs (- (car p2) (car p1)))');
    out.push('                boxH (abs (- (cadr p2) (cadr p1))))');
    out.push('          (if (or (< boxW 1.0) (< boxH 1.0))');
    out.push('            (princ "\\nError: el rectangulo seleccionado es demasiado pequeno.")');
    out.push('            (progn');
    out.push('              (setq totalRows (+ 2 nDataRows)');
    out.push('                    totalCols (* nBlkCols 3)');
    out.push('                    blkW (/ boxW (float nBlkCols))');
    out.push('                    cWId (* blkW ' + rId + ')');
    out.push('                    cWLat (* blkW ' + rLat + ')');
    out.push('                    cWLon (* blkW ' + rLon + ')');
    out.push('                    ;; Altura de filas proporcional: encabezados 1.25x respecto a filas de datos');
    out.push('                    rowH (/ boxH (+ (float nDataRows) 2.5))');
    out.push('                    headH (* rowH 1.25)');
    out.push('                    dataTextH (max 0.15 (min (* rowH 0.58) (/ (* cWId 0.80) 4.5) (/ (* (min cWLat cWLon) 0.80) 7.8)))');
    out.push('                    headTextH (max 0.15 (min (* headH 0.55) (/ (* cWId 0.80) 4.8) (/ (* (min cWLat cWLon) 0.80) 7.0))))');
    out.push('              (setq doc (vla-get-ActiveDocument (vlax-get-acad-object))');
    out.push('                    spc (if (= (getvar "TILEMODE") 1) (vla-get-ModelSpace doc) (vla-get-PaperSpace doc)))');
    out.push('              (vla-StartUndoMark doc)');
    out.push('              (setq tbl (vla-AddTable spc (vlax-3d-point xMin yMax 0.0) totalRows totalCols rowH cWLat))');
    out.push('              (vla-put-RegenerateTableSuppressed tbl :vlax-true)');
    out.push('              ;; Margenes compactos para que AutoCAD respete exactamente el alto de tu cuadro');
    out.push('              (vl-catch-all-apply \'vla-put-VertCellMargin (list tbl (* dataTextH 0.10)))');
    out.push('              (vl-catch-all-apply \'vla-put-HorzCellMargin (list tbl (* dataTextH 0.16)))');
    out.push('              ;; Descombinar fila 0 por defecto del estilo Standard');
    out.push('              (vl-catch-all-apply \'vla-UnmergeCells (list tbl 0 0 0 (1- totalCols)))');
    out.push('              ;; Alineacion medio-centro (5) y alturas de texto por tipo de fila');
    out.push('              (vl-catch-all-apply \'vla-SetAlignment (list tbl 2 5))');
    out.push('              (vl-catch-all-apply \'vla-SetAlignment (list tbl 4 5))');
    out.push('              (vl-catch-all-apply \'vla-SetAlignment (list tbl 1 5))');
    out.push('              (vl-catch-all-apply \'vla-SetTextHeight (list tbl 2 headTextH))');
    out.push('              (vl-catch-all-apply \'vla-SetTextHeight (list tbl 4 (* headTextH 0.90)))');
    out.push('              (vl-catch-all-apply \'vla-SetTextHeight (list tbl 1 dataTextH))');
    out.push('              ;; Configurar anchos de columnas y encabezados combinados');
    out.push('              (setq b 0)');
    out.push('              (while (< b nBlkCols)');
    out.push('                (setq colBase (* b 3))');
    out.push('                (vla-SetColumnWidth tbl colBase cWId)');
    out.push('                (vla-SetColumnWidth tbl (+ colBase 1) cWLat)');
    out.push('                (vla-SetColumnWidth tbl (+ colBase 2) cWLon)');
    out.push('                (vla-MergeCells tbl 0 1 colBase colBase)');
    out.push('                (vla-MergeCells tbl 0 0 (+ colBase 1) (+ colBase 2))');
    out.push('                (vla-SetText tbl 0 colBase "{\\\\C2;ITEMS}")');
    out.push('                (vla-SetText tbl 0 (+ colBase 1) "{\\\\C2;COORDENADAS}")');
    out.push('                (vla-SetText tbl 1 (+ colBase 1) "{\\\\C2;LATITUD}")');
    out.push('                (vla-SetText tbl 1 (+ colBase 2) "{\\\\C2;LONGITUD}")');
    out.push('                (setq b (1+ b))');
    out.push('              )');
    out.push('              ;; Rellenar filas de datos');
    out.push('              (setq r 0)');
    out.push('              (foreach rowData dataRows');
    out.push('                (setq c 0)');
    out.push('                (foreach val rowData');
    out.push('                  (if (/= val "")');
    out.push('                    (vla-SetText tbl (+ r 2) c val)');
    out.push('                  )');
    out.push('                  (setq c (1+ c))');
    out.push('                )');
    out.push('                (setq r (1+ r))');
    out.push('              )');
    out.push('              ;; Fijar alturas exactas de cada fila');
    out.push('              (vla-SetRowHeight tbl 0 headH)');
    out.push('              (vla-SetRowHeight tbl 1 headH)');
    out.push('              (setq idx 2)');
    out.push('              (while (< idx totalRows)');
    out.push('                (vla-SetRowHeight tbl idx rowH)');
    out.push('                (setq idx (1+ idx))');
    out.push('              )');
    out.push('              (vla-put-RegenerateTableSuppressed tbl :vlax-false)');
    out.push('              (vla-Update tbl)');
    out.push('              (vla-EndUndoMark doc)');
    out.push('              (princ (strcat "\\nTabla nativa creada (" (rtos boxW 2 2) " x " (rtos boxH 2 2) "). Selecciona los bordes azules para ajustar sin deformar texto."))');
    out.push('            )');
    out.push('          )');
    out.push('        )');
    out.push('      )');
    out.push('    )');
    out.push('  )');
    out.push('  (princ)');
    out.push(')');
    out.push('');

    // Crear un comando directo C:TABLA1, C:TABLA2, ... por cada plano
    for (const sheet of plan.sheets) {
      const nCols = sheet.columns.length;
      const nRows = o.padEmptyRows ? maxDataRows : Math.max(...sheet.columns.map(c => c.length));
      out.push('(defun C:TABLA' + sheet.index + ' ()');
      out.push('  (princ "\\n--- ' + escapeLispStr((o.sheetPrefix || 'PLANO ') + sheet.index + ' (' + sheet.firstId + ' a ' + sheet.lastId + ', ' + sheet.count + ' postes)') + ' ---")');
      out.push('  (_cm-draw-native-table ' + nCols + ' ' + nRows + ' \'(');
      for (let r = 0; r < nRows; r++) {
        const cells = [];
        for (let c = 0; c < nCols; c++) {
          const p = sheet.columns[c][r];
          if (p) {
            cells.push('"' + escapeLispStr(p.id) + '"');
            cells.push('"' + escapeLispStr(fmtCoord(p.lat, dec)) + '"');
            cells.push('"' + escapeLispStr(fmtCoord(p.lon, dec)) + '"');
          } else {
            cells.push('""', '""', '""');
          }
        }
        out.push('    (' + cells.join(' ') + ')');
      }
      out.push('  ))');
      out.push(')');
      out.push('');
    }

    // Comando maestro C:TABLASPOSTES que pregunta qué plano insertar
    out.push('(defun C:TABLASPOSTES ( / n)');
    if (plan.sheets.length === 1) {
      out.push('  (C:TABLA1)');
    } else {
      out.push('  (initget 6)');
      out.push('  (setq n (getint "\\nNumero de plano a insertar (1 a ' + plan.sheets.length + ') <1>: "))');
      out.push('  (if (null n) (setq n 1))');
      out.push('  (cond');
      for (const sheet of plan.sheets) {
        out.push('    ((= n ' + sheet.index + ') (C:TABLA' + sheet.index + '))');
      }
      out.push('    (T (princ "\\nNumero fuera de rango (1 a ' + plan.sheets.length + ')."))');
      out.push('  )');
    }
    out.push('  (princ)');
    out.push(')');
    out.push('');
    out.push('(princ "\\n==================================================================")');
    out.push('(princ "\\nCADMapper Libre cargado (' + plan.sheets.length + ' ' + (plan.sheets.length === 1 ? 'tabla lista' : 'tablas listas') + ').")');
    out.push('(princ "\\nEscribe TABLASPOSTES (o TABLA1' + (plan.sheets.length > 1 ? ' .. TABLA' + plan.sheets.length : '') + ') en tu Layout y marca 2 esquinas.")');
    out.push('(princ "\\n==================================================================")');
    out.push('(princ)');

    const text = out.join('\r\n') + '\r\n';
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    return {
      blob,
      text,
      plan,
      stats: {
        sheets: plan.sheets.length,
        poles: poles.length,
        bytes: blob.size
      }
    };
  }

  g.CMTableDxf = { DEFAULT_TABLE_OPTS, TABLE_LAYERS, paginate, computeMetrics, buildTablesDXF, buildTablesLISP, buildPolesUTMDXF };
})(self);

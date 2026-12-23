/*
 * Módulo de Tablas de Postes — Parser independiente.
 * Lee archivos CSV, TSV, TXT, KML o texto pegado directamente desde Excel.
 * Se expone como `self.CMTableParser`.
 */
(function (g) {
  'use strict';

  const ID_HINTS = /^(id|item|items|poste|postes|codigo|code|name|nombre|num|numero|nro|n°|no|#)$/i;
  const LAT_HINTS = /^(lat|latitud|latitude|y|norte|north)$/i;
  const LON_HINTS = /^(lon|lng|long|longitud|longitude|x|este|east)$/i;

  function parseNumber(raw) {
    if (raw == null) return NaN;
    let s = String(raw).trim().replace(/^["']|["']$/g, '');
    if (!s) return NaN;
    // Si tiene coma decimal y no tiene punto (ej. "-69,8465"), convertir a punto.
    if (s.includes(',') && !s.includes('.')) s = s.replace(',', '.');
    // Quitar espacios internos o símbolo de grados
    s = s.replace(/[°\s]/g, '');
    const v = Number(s);
    return Number.isFinite(v) ? v : NaN;
  }

  /** Detecta el delimitador más probable en texto tabular (CSV/TSV/Excel). */
  function detectDelimiter(text) {
    const sample = text.split(/\r?\n/).filter(l => l.trim()).slice(0, 10);
    const candidates = ['\t', ';', ','];
    let best = ',', bestScore = -1;
    for (const d of candidates) {
      const counts = sample.map(l => splitLine(l, d).length);
      const min = Math.min(...counts), max = Math.max(...counts);
      if (min >= 2) {
        const score = min * 10 - (max - min) * 3;
        if (score > bestScore) { bestScore = score; best = d; }
      }
    }
    return best;
  }

  /** Divide una línea CSV respetando comillas dobles. */
  function splitLine(line, delim) {
    if (delim === '\t') return line.split('\t').map(c => c.trim());
    const out = [];
    let cur = '', inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if (ch === delim && !inQ) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  /** Parsea texto tabular (CSV, TSV o copiado de Excel) y devuelve filas + columnas detectadas. */
  function parseDelimited(text) {
    const clean = String(text || '').replace(/^\uFEFF/, '');
    const lines = clean.split(/\r?\n/).filter(l => l.trim() !== '');
    if (!lines.length) return { headers: [], rows: [], hasHeader: false, guess: { id: -1, lat: -1, lon: -1 } };

    const delim = detectDelimiter(clean);
    const matrix = lines.map(l => splitLine(l, delim));
    const maxCols = Math.max(...matrix.map(r => r.length));

    // Determinar si la primera fila es encabezado (no contiene >= 2 números válidos de coord)
    const first = matrix[0];
    const numericInFirst = first.filter(c => Number.isFinite(parseNumber(c))).length;
    const hasHeader = first.some(c => ID_HINTS.test(c) || LAT_HINTS.test(c) || LON_HINTS.test(c)) ||
      (matrix.length > 1 && numericInFirst < 2);

    const headers = hasHeader
      ? Array.from({ length: maxCols }, (_, i) => first[i] || ('Columna ' + (i + 1)))
      : Array.from({ length: maxCols }, (_, i) => 'Columna ' + (i + 1));
    const rows = hasHeader ? matrix.slice(1) : matrix;

    const guess = guessColumns(headers, rows);
    return { headers, rows, hasHeader, delim, guess };
  }

  /** Adivina índices de columnas ID, Latitud y Longitud por nombre y por rango de valores. */
  function guessColumns(headers, rows) {
    let id = -1, lat = -1, lon = -1;
    headers.forEach((h, i) => {
      const t = h.trim();
      if (id === -1 && ID_HINTS.test(t)) id = i;
      if (lat === -1 && LAT_HINTS.test(t)) lat = i;
      if (lon === -1 && LON_HINTS.test(t)) lon = i;
    });

    // Fallback por contenido si no hubo coincidencia por nombre
    const sample = rows.slice(0, 20);
    if (lat === -1 || lon === -1) {
      const numCols = [];
      for (let c = 0; c < headers.length; c++) {
        if (c === id) continue;
        let ok = 0, inLat = 0, inLon = 0;
        for (const r of sample) {
          const v = parseNumber(r[c]);
          if (Number.isFinite(v)) {
            ok++;
            if (Math.abs(v) <= 90) inLat++;
            if (Math.abs(v) <= 180) inLon++;
          }
        }
        if (ok >= Math.max(1, sample.length * 0.6)) numCols.push({ c, inLat, inLon });
      }
      if (lat === -1 && numCols.length >= 1) lat = numCols[0].c;
      if (lon === -1 && numCols.length >= 2) lon = numCols[1].c;
    }

    if (id === -1) {
      for (let c = 0; c < headers.length; c++) {
        if (c !== lat && c !== lon) { id = c; break; }
      }
    }
    return { id, lat, lon };
  }

  /** Extrae placemarks (puntos) de un archivo KML (Google Earth). */
  function parseKML(xmlText) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    const placemarks = Array.from(doc.getElementsByTagName('Placemark'));
    const rows = [];
    for (let i = 0; i < placemarks.length; i++) {
      const pm = placemarks[i];
      const pt = pm.getElementsByTagName('Point')[0];
      if (!pt) continue;
      const coordEl = pt.getElementsByTagName('coordinates')[0];
      if (!coordEl || !coordEl.textContent) continue;
      const parts = coordEl.textContent.trim().split(/[\s,]+/);
      if (parts.length < 2) continue;
      const lon = parseNumber(parts[0]), lat = parseNumber(parts[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const nameEl = pm.getElementsByTagName('name')[0];
      const name = nameEl ? nameEl.textContent.trim() : '';
      rows.push([name, String(lat), String(lon)]);
    }
    return {
      headers: ['ITEMS', 'LATITUD', 'LONGITUD'],
      rows,
      hasHeader: true,
      delim: 'kml',
      guess: { id: 0, lat: 1, lon: 2 }
    };
  }

  /**
   * Convierte filas crudas + mapeo de columnas en lista limpia de postes:
   * [{ id, lat, lon, rawLat, rawLon }]
   */
  function extractPoles(rows, mapping, opts) {
    opts = opts || {};
    const prefix = opts.prefix != null ? String(opts.prefix) : 'P';
    const pad = Number.isFinite(+opts.pad) ? Math.max(1, +opts.pad) : 4;
    const startNum = Number.isFinite(+opts.startNum) ? Math.max(1, Math.floor(+opts.startNum)) : 1;
    const forceRenumber = !!opts.forceRenumber;

    const poles = [];
    let skipped = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const rawLat = mapping.lat >= 0 ? r[mapping.lat] : '';
      const rawLon = mapping.lon >= 0 ? r[mapping.lon] : '';
      const lat = parseNumber(rawLat);
      const lon = parseNumber(rawLon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        skipped++;
        continue;
      }
      let id = (!forceRenumber && mapping.id >= 0 && r[mapping.id] != null) ? String(r[mapping.id]).trim() : '';
      if (!id) id = prefix + String(startNum + poles.length).padStart(pad, '0');
      poles.push({ id, lat, lon });
    }
    return { poles, skipped };
  }

  /** Genera un CSV de ejemplo para probar el módulo en un clic. */
  function sampleCSV(count) {
    const n = count || 180;
    const lines = ['ITEMS,LATITUD,LONGITUD'];
    for (let i = 1; i <= n; i++) {
      const lat = (18.53000 + (i % 30) * 0.00025 + Math.floor(i / 30) * 0.00012).toFixed(5);
      const lon = (-69.84650 + Math.floor(i / 15) * 0.00045 + (i % 15) * 0.00005).toFixed(5);
      lines.push('P' + String(i).padStart(4, '0') + ',' + lat + ',' + lon);
    }
    return lines.join('\n');
  }

  g.CMTableParser = { parseDelimited, parseKML, extractPoles, parseNumber, sampleCSV };
})(self);

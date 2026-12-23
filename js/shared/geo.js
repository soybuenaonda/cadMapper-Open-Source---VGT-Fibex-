/*
 * Utilidades geodésicas: proyección UTM (WGS84) directa e inversa, áreas y marco de trabajo.
 * Implementación propia (fórmulas de Snyder, USGS PP 1395) — sin dependencias.
 * Se expone como `self.CMGeo`.
 */
(function (g) {
  'use strict';

  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const k0 = 0.9996;
  const e4 = e2 * e2, e6 = e4 * e2;
  const M1 = 1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256;
  const M2 = 3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024;
  const M3 = 15 * e4 / 256 + 45 * e6 / 1024;
  const M4 = 35 * e6 / 3072;
  const sqe = Math.sqrt(1 - e2);
  const e1 = (1 - sqe) / (1 + sqe);
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const R_EARTH_KM = 6371.0088;

  /** Zona UTM para un punto (incluye excepciones de Noruega y Svalbard). */
  function utmZone(lat, lon) {
    let lon2 = ((lon + 180) % 360 + 360) % 360 - 180;
    let z = Math.floor((lon2 + 180) / 6) + 1;
    if (z > 60) z = 60;
    if (z < 1) z = 1;
    if (lat >= 56 && lat < 64 && lon2 >= 3 && lon2 < 12) z = 32;
    if (lat >= 72 && lat < 84) {
      if (lon2 >= 0 && lon2 < 9) z = 31;
      else if (lon2 >= 9 && lon2 < 21) z = 33;
      else if (lon2 >= 21 && lon2 < 33) z = 35;
      else if (lon2 >= 33 && lon2 < 42) z = 37;
    }
    return z;
  }

  /** Crea un proyector UTM para la zona y hemisferio dados. */
  function createUTM(zone, south) {
    const lon0 = ((zone - 1) * 6 - 180 + 3) * D2R;
    const fn = south ? 10000000 : 0;

    function forward(lon, lat) {
      const phi = lat * D2R;
      const s = Math.sin(phi), c = Math.cos(phi), t = Math.tan(phi);
      const N = a / Math.sqrt(1 - e2 * s * s);
      const T = t * t;
      const C = ep2 * c * c;
      let dl = lon * D2R - lon0;
      if (dl > Math.PI) dl -= 2 * Math.PI;
      if (dl < -Math.PI) dl += 2 * Math.PI;
      const A = c * dl;
      const M = a * (M1 * phi - M2 * Math.sin(2 * phi) + M3 * Math.sin(4 * phi) - M4 * Math.sin(6 * phi));
      const A2 = A * A, A3 = A2 * A, A4 = A3 * A, A5 = A4 * A, A6 = A5 * A;
      const x = k0 * N * (A + (1 - T + C) * A3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A5 / 120) + 500000;
      const y = k0 * (M + N * t * (A2 / 2 + (5 - T + 9 * C + 4 * C * C) * A4 / 24 +
        (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A6 / 720)) + fn;
      return [x, y];
    }

    function inverse(X, Y) {
      const x = X - 500000;
      const y = Y - fn;
      const M = y / k0;
      const mu = M / (a * M1);
      const phi1 = mu +
        (3 * e1 / 2 - 27 * e1 * e1 * e1 / 32) * Math.sin(2 * mu) +
        (21 * e1 * e1 / 16 - 55 * e1 * e1 * e1 * e1 / 32) * Math.sin(4 * mu) +
        (151 * e1 * e1 * e1 / 96) * Math.sin(6 * mu) +
        (1097 * e1 * e1 * e1 * e1 / 512) * Math.sin(8 * mu);
      const s1 = Math.sin(phi1), c1 = Math.cos(phi1), t1 = Math.tan(phi1);
      const N1 = a / Math.sqrt(1 - e2 * s1 * s1);
      const T1 = t1 * t1;
      const C1 = ep2 * c1 * c1;
      const R1 = a * (1 - e2) / Math.pow(1 - e2 * s1 * s1, 1.5);
      const D = x / (N1 * k0);
      const D2 = D * D, D3 = D2 * D, D4 = D3 * D, D5 = D4 * D, D6 = D5 * D;
      const lat = phi1 - (N1 * t1 / R1) * (D2 / 2 -
        (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D4 / 24 +
        (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D6 / 720);
      const lon = lon0 + (D - (1 + 2 * T1 + C1) * D3 / 6 +
        (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D5 / 120) / c1;
      return [lon * R2D, lat * R2D];
    }

    return {
      zone, south, forward, inverse,
      epsg: (south ? 32700 : 32600) + zone,
      label: 'UTM ' + zone + (south ? 'S' : 'N') + ' · WGS84'
    };
  }

  /** Proyector UTM adecuado para el centro de un bbox {s,w,n,e}. */
  function projectorFor(b) {
    const clat = (b.s + b.n) / 2, clon = (b.w + b.e) / 2;
    return createUTM(utmZone(clat, clon), clat < 0);
  }

  /** Área de un bbox geográfico en km² (esfera de radio medio). */
  function bboxAreaKm2(b) {
    return Math.abs(R_EARTH_KM * R_EARTH_KM * (b.e - b.w) * D2R *
      (Math.sin(b.n * D2R) - Math.sin(b.s * D2R)));
  }

  /** Dimensiones aproximadas [ancho, alto] en km. */
  function bboxDimsKm(b) {
    const clat = (b.s + b.n) / 2;
    return [
      R_EARTH_KM * Math.abs(b.e - b.w) * D2R * Math.cos(clat * D2R),
      R_EARTH_KM * Math.abs(b.n - b.s) * D2R
    ];
  }

  /**
   * Marco de trabajo: rectángulo alineado a la cuadrícula UTM centrado en la selección,
   * con el ancho/alto reales de la selección, y bbox geográfico (con margen) para descargar.
   */
  function computeFrame(b, padMeters) {
    const proj = projectorFor(b);
    const clat = (b.s + b.n) / 2, clon = (b.w + b.e) / 2;
    const c = proj.forward(clon, clat);
    const pw = proj.forward(b.w, clat), pe = proj.forward(b.e, clat);
    const ps = proj.forward(clon, b.s), pn = proj.forward(clon, b.n);
    const w = Math.hypot(pe[0] - pw[0], pe[1] - pw[1]);
    const h = Math.hypot(pn[0] - ps[0], pn[1] - ps[1]);
    const rect = { minx: c[0] - w / 2, miny: c[1] - h / 2, maxx: c[0] + w / 2, maxy: c[1] + h / 2 };

    const pad = padMeters || 0;
    const pts = [
      [rect.minx - pad, rect.miny - pad], [rect.maxx + pad, rect.miny - pad],
      [rect.maxx + pad, rect.maxy + pad], [rect.minx - pad, rect.maxy + pad],
      [c[0], rect.miny - pad], [c[0], rect.maxy + pad],
      [rect.minx - pad, c[1]], [rect.maxx + pad, c[1]]
    ].map(p => proj.inverse(p[0], p[1]));
    const fetchBox = { s: Infinity, w: Infinity, n: -Infinity, e: -Infinity };
    for (const [lon, lat] of pts) {
      if (lat < fetchBox.s) fetchBox.s = lat;
      if (lat > fetchBox.n) fetchBox.n = lat;
      if (lon < fetchBox.w) fetchBox.w = lon;
      if (lon > fetchBox.e) fetchBox.e = lon;
    }
    return { proj, rect, fetchBox, width: w, height: h };
  }

  function formatKm2(v) {
    if (!isFinite(v)) return '—';
    if (v < 0.01) return v.toFixed(4);
    if (v < 10) return v.toFixed(2);
    if (v < 1000) return v.toFixed(1);
    return Math.round(v).toLocaleString('es');
  }

  function formatLen(km) {
    return km < 1 ? Math.round(km * 1000) + ' m' : km.toFixed(2) + ' km';
  }

  g.CMGeo = { utmZone, createUTM, projectorFor, bboxAreaKm2, bboxDimsKm, computeFrame, formatKm2, formatLen };
})(self);

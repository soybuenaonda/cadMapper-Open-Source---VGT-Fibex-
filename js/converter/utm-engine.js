/**
 * Geodetic Coordinate Conversion Engine (Decimal Degrees <-> UTM)
 * Implements Charles F. F. Karney (2011) 6th-order Krüger series for
 * Transverse Mercator — the same algorithm used by PROJ, GDAL, GeographicLib,
 * and modern CAD/GIS software. Accuracy: < 5 nanometers within 3,900 km of the
 * central meridian.
 *
 * Works in both browsers (window.UTMEngine) and Node.js (module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.UTMEngine = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;
  const K0 = 0.9996;
  const FALSE_EASTING = 500000.0;
  const FALSE_NORTHING_SOUTH = 10000000.0;

  // Supported reference ellipsoids (WGS84 is standard for GPS, Google Earth, AutoCAD, GIS)
  const ELLIPSOIDS = {
    WGS84: {
      name: 'WGS 84 (GPS / Google Earth / Estándar)',
      a: 6378137.0,
      invF: 298.257223563
    },
    GRS80: {
      name: 'GRS 80 (SIRGAS / NAD83 / ETRS89)',
      a: 6378137.0,
      invF: 298.257222101
    },
    INTL24: {
      name: 'Internacional 1924 / Hayford (PSAD56 / ED50 elipsoide)',
      a: 6378388.0,
      invF: 297.0
    }
  };

  // Precompute Krüger 6th-order series parameters for an ellipsoid
  const ellipsoidCache = {};
  function getEllipsoidParams(datumKey) {
    const key = ELLIPSOIDS[datumKey] ? datumKey : 'WGS84';
    if (ellipsoidCache[key]) return ellipsoidCache[key];

    const { a, invF, name } = ELLIPSOIDS[key];
    const f = 1 / invF;
    const e2 = f * (2 - f);
    const e = Math.sqrt(e2);
    const n = f / (2 - f);
    const n2 = n * n;
    const n3 = n2 * n;
    const n4 = n3 * n;
    const n5 = n4 * n;
    const n6 = n5 * n;
    const n8 = n4 * n4;

    // Rectifying radius A (Karney 2011 eq. 14 / 29)
    const A = (a / (1 + n)) * (1 + n2 / 4 + n4 / 64 + n6 / 256 + (25 / 16384) * n8);

    // Forward Krüger coefficients alpha_1..alpha_6 (Karney 2011 eq. 35)
    const alpha = [
      0,
      (1 / 2) * n - (2 / 3) * n2 + (5 / 16) * n3 + (41 / 180) * n4 - (127 / 288) * n5 + (7891 / 37800) * n6,
      (13 / 48) * n2 - (3 / 5) * n3 + (557 / 1440) * n4 + (281 / 630) * n5 - (1983433 / 1935360) * n6,
      (61 / 240) * n3 - (103 / 140) * n4 + (15061 / 26880) * n5 + (167603 / 181440) * n6,
      (49561 / 161280) * n4 - (179 / 168) * n5 + (6601661 / 7257600) * n6,
      (34729 / 80640) * n5 - (3418889 / 1995840) * n6,
      (212378941 / 319334400) * n6
    ];

    // Inverse Krüger coefficients beta_1..beta_6 (Karney 2011 eq. 36)
    const beta = [
      0,
      (1 / 2) * n - (2 / 3) * n2 + (37 / 96) * n3 - (1 / 360) * n4 - (81 / 512) * n5 + (96199 / 604800) * n6,
      (1 / 48) * n2 + (1 / 15) * n3 - (437 / 1440) * n4 + (46 / 105) * n5 - (1118711 / 3870720) * n6,
      (17 / 480) * n3 - (37 / 840) * n4 - (209 / 4480) * n5 + (5569 / 90720) * n6,
      (4397 / 161280) * n4 - (11 / 504) * n5 - (830251 / 7257600) * n6,
      (4583 / 161280) * n5 - (108847 / 3991680) * n6,
      (20648693 / 638668800) * n6
    ];

    const params = { key, name, a, f, e, e2, n, A, alpha, beta };
    ellipsoidCache[key] = params;
    return params;
  }

  // MGRS Latitude Band letters (-80 to +84)
  const MGRS_BANDS = 'CDEFGHJKLMNPQRSTUVWX';

  function getMgrsBand(lat) {
    if (lat < -80 || lat > 84) return '';
    if (lat >= 72) return 'X'; // Band X spans 72°N to 84°N (12° tall)
    const idx = Math.floor((lat + 80) / 8);
    return MGRS_BANDS[Math.max(0, Math.min(MGRS_BANDS.length - 1, idx))];
  }

  /**
   * Determine standard UTM zone (1..60) from latitude and longitude,
   * including official Norway (32V) and Svalbard (31X/33X/35X/37X) exceptions.
   */
  function getUtmZone(lat, lon) {
    // Normalize lon to [-180, 180)
    let normLon = ((lon + 180) % 360 + 360) % 360 - 180;
    if (lon === 180) normLon = 180;

    let zone = Math.floor((normLon + 180) / 6) + 1;
    if (zone > 60) zone = 60;
    if (zone < 1) zone = 1;

    // Norway exception (zone 32V extended west to 3°E)
    if (lat >= 56.0 && lat < 64.0 && normLon >= 3.0 && normLon < 12.0) {
      zone = 32;
    }

    // Svalbard exceptions (zones 31X, 33X, 35X, 37X)
    if (lat >= 72.0 && lat < 84.0) {
      if (normLon >= 0.0 && normLon < 9.0) zone = 31;
      else if (normLon >= 9.0 && normLon < 21.0) zone = 33;
      else if (normLon >= 21.0 && normLon < 33.0) zone = 35;
      else if (normLon >= 33.0 && normLon < 42.0) zone = 37;
    }

    return zone;
  }

  function getEpsgCode(zone, hemisphere, datumKey) {
    if (datumKey && datumKey !== 'WGS84') return null;
    if (zone < 1 || zone > 60) return null;
    const base = hemisphere === 'S' ? 32700 : 32600;
    return `EPSG:${base + zone}`;
  }

  /**
   * Convert Geographic Decimal Degrees (lat, lon) to UTM (easting, northing, zone, hemisphere).
   *
   * @param {number} lat Latitude in decimal degrees (-80 to +84 standard UTM)
   * @param {number} lon Longitude in decimal degrees (-180 to +180)
   * @param {object} [options]
   * @param {number|null} [options.forcedZone] Force a specific UTM zone (1..60)
   * @param {'N'|'S'|null} [options.forcedHemisphere] Force hemisphere ('N' or 'S') — useful near Equator
   * @param {string} [options.datum='WGS84'] Ellipsoid key ('WGS84', 'GRS80', 'INTL24')
   */
  function latLonToUtm(lat, lon, options) {
    const opts = options || {};
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      throw new Error('Latitud o longitud no son números válidos.');
    }
    if (lat < -90 || lat > 90) {
      throw new Error(`Latitud fuera de rango válido (${lat}°). Debe estar entre -90° y +90°.`);
    }
    if (lon < -180 || lon > 180) {
      throw new Error(`Longitud fuera de rango válido (${lon}°). Debe estar entre -180° y +180°.`);
    }

    const warnings = [];
    if (lat < -80 || lat > 84) {
      warnings.push(`Latitud (${lat.toFixed(4)}°) fuera del dominio estándar UTM (-80° a +84°; zonas polares usan UPS).`);
    }

    const p = getEllipsoidParams(opts.datum || 'WGS84');
    const naturalZone = getUtmZone(lat, lon);
    let zone = naturalZone;

    if (opts.forcedZone !== null && opts.forcedZone !== undefined && opts.forcedZone !== '') {
      const fz = Number(opts.forcedZone);
      if (!Number.isInteger(fz) || fz < 1 || fz > 60) {
        throw new Error(`Zona UTM forzada inválida (${opts.forcedZone}). Debe ser un entero entre 1 y 60.`);
      }
      zone = fz;
      const zoneDiff = Math.min(Math.abs(zone - naturalZone), 60 - Math.abs(zone - naturalZone));
      if (zoneDiff > 1) {
        warnings.push(`Punto proyectado en zona forzada ${zone} (su zona natural es ${naturalZone}; a ${zoneDiff} zonas de distancia la distorsión de escala aumenta).`);
      }
    }

    const naturalHemi = lat >= 0 ? 'N' : 'S';
    let hemisphere = naturalHemi;
    if (opts.forcedHemisphere === 'N' || opts.forcedHemisphere === 'S') {
      hemisphere = opts.forcedHemisphere;
      if (hemisphere !== naturalHemi) {
        warnings.push(`Punto en hemisferio ${naturalHemi} proyectado con falso norte de hemisferio ${hemisphere}.`);
      }
    }

    const phi = lat * DEG2RAD;
    const lon0Deg = (zone - 1) * 6 - 180 + 3;
    let dLonDeg = lon - lon0Deg;
    // Wrap to [-180, 180]
    while (dLonDeg > 180) dLonDeg -= 360;
    while (dLonDeg < -180) dLonDeg += 360;
    const lam = dLonDeg * DEG2RAD;

    const cosLam = Math.cos(lam);
    const sinLam = Math.sin(lam);

    // Conformal latitude via tau = tan(phi)
    const tau = Math.tan(phi);
    const sigma = Math.sinh(p.e * Math.atanh((p.e * tau) / Math.hypot(1, tau)));
    const tauPrime = tau * Math.hypot(1, sigma) - sigma * Math.hypot(1, tau);

    // Gauss-Schreiber coordinates
    const xiPrime = Math.atan2(tauPrime, cosLam);
    const etaPrime = Math.asinh(sinLam / Math.hypot(tauPrime, cosLam));

    // Krüger 6th-order series + derivatives for convergence and scale
    let xi = xiPrime;
    let eta = etaPrime;
    let pPrime = 1;
    let qPrime = 0;

    for (let j = 1; j <= 6; j++) {
      const aj = p.alpha[j];
      const twoJ = 2 * j;
      const sin2jXi = Math.sin(twoJ * xiPrime);
      const cos2jXi = Math.cos(twoJ * xiPrime);
      const sinh2jEta = Math.sinh(twoJ * etaPrime);
      const cosh2jEta = Math.cosh(twoJ * etaPrime);

      xi += aj * sin2jXi * cosh2jEta;
      eta += aj * cos2jXi * sinh2jEta;

      pPrime += twoJ * aj * cos2jXi * cosh2jEta;
      qPrime += twoJ * aj * sin2jXi * sinh2jEta;
    }

    const easting = FALSE_EASTING + K0 * p.A * eta;
    const falseNorthing = hemisphere === 'S' ? FALSE_NORTHING_SOUTH : 0.0;
    const northing = falseNorthing + K0 * p.A * xi;

    // Meridian convergence (degrees)
    const gammaPrime = Math.atan((tauPrime / Math.hypot(1, tauPrime)) * Math.tan(lam));
    const gammaDoublePrime = Math.atan2(qPrime, pPrime);
    const convergence = (gammaPrime + gammaDoublePrime) * RAD2DEG;

    // Point scale factor k
    const sinPhi = Math.sin(phi);
    const kPrime = Math.sqrt(1 - p.e2 * sinPhi * sinPhi) * Math.hypot(1, tau) / Math.hypot(tauPrime, cosLam);
    const kDoublePrime = (p.A / p.a) * Math.hypot(pPrime, qPrime);
    const scale = K0 * kPrime * kDoublePrime;

    return {
      easting,
      northing,
      zone,
      hemisphere,
      band: getMgrsBand(lat),
      zoneLabel: `${zone}${hemisphere}`,
      epsg: getEpsgCode(zone, hemisphere, p.key),
      datum: p.key,
      convergence,
      scale,
      warnings
    };
  }

  /**
   * Convert UTM (easting, northing, zone, hemisphere) to Geographic Decimal Degrees (lat, lon).
   *
   * @param {number} easting Easting (X) in meters
   * @param {number} northing Northing (Y) in meters
   * @param {number} zone UTM zone (1..60)
   * @param {'N'|'S'} hemisphere Hemisphere ('N' or 'S')
   * @param {object} [options]
   * @param {string} [options.datum='WGS84'] Ellipsoid key ('WGS84', 'GRS80', 'INTL24')
   */
  function utmToLatLon(easting, northing, zone, hemisphere, options) {
    const opts = options || {};
    if (!Number.isFinite(easting) || !Number.isFinite(northing)) {
      throw new Error('Este o Norte no son números válidos.');
    }

    const z = Number(zone);
    if (!Number.isInteger(z) || z < 1 || z > 60) {
      throw new Error(`Zona UTM inválida (${zone}). Debe ser un entero entre 1 y 60.`);
    }

    const hemi = String(hemisphere || '').trim().toUpperCase();
    if (hemi !== 'N' && hemi !== 'S') {
      throw new Error(`Hemisferio inválido (${hemisphere}). Debe ser 'N' (Norte) o 'S' (Sur).`);
    }

    const warnings = [];
    if (easting < 100000 || easting > 900000) {
      if (easting > 1000000 && northing < 1000000) {
        warnings.push(`Este (${easting.toFixed(2)}) > 1,000,000 y Norte (${northing.toFixed(2)}) < 1,000,000 — ¿están invertidos Este y Norte?`);
      } else {
        warnings.push(`Este (${easting.toFixed(2)} m) está fuera del rango típico de una zona UTM (160,000–840,000 m).`);
      }
    }
    if (northing < 0 || northing > 10000000) {
      warnings.push(`Norte (${northing.toFixed(2)} m) fuera del rango típico UTM (0–10,000,000 m).`);
    }

    const p = getEllipsoidParams(opts.datum || 'WGS84');
    const falseNorthing = hemi === 'S' ? FALSE_NORTHING_SOUTH : 0.0;

    const x = easting - FALSE_EASTING;
    const y = northing - falseNorthing;

    const xi = y / (K0 * p.A);
    const eta = x / (K0 * p.A);

    let xiPrime = xi;
    let etaPrime = eta;
    let pPrime = 1;
    let qPrime = 0;

    for (let j = 1; j <= 6; j++) {
      const bj = p.beta[j];
      const twoJ = 2 * j;
      const sin2jXi = Math.sin(twoJ * xi);
      const cos2jXi = Math.cos(twoJ * xi);
      const sinh2jEta = Math.sinh(twoJ * eta);
      const cosh2jEta = Math.cosh(twoJ * eta);

      xiPrime -= bj * sin2jXi * cosh2jEta;
      etaPrime -= bj * cos2jXi * sinh2jEta;

      pPrime -= twoJ * bj * cos2jXi * cosh2jEta;
      qPrime += twoJ * bj * sin2jXi * sinh2jEta;
    }

    const sinhEtaPrime = Math.sinh(etaPrime);
    const sinXiPrime = Math.sin(xiPrime);
    const cosXiPrime = Math.cos(xiPrime);

    const tauPrime = sinXiPrime / Math.hypot(sinhEtaPrime, cosXiPrime);

    // Newton-Raphson inversion for tau = tan(phi) (Karney 2011 eq. 19-21)
    let tau = tauPrime;
    const oneMinusE2 = 1 - p.e2;
    for (let iter = 0; iter < 15; iter++) {
      const hypotTau = Math.hypot(1, tau);
      const sigma = Math.sinh(p.e * Math.atanh((p.e * tau) / hypotTau));
      const tauPrimeIter = tau * Math.hypot(1, sigma) - sigma * hypotTau;
      const deltaTau =
        ((tauPrime - tauPrimeIter) / Math.hypot(1, tauPrimeIter)) *
        ((1 + oneMinusE2 * tau * tau) / (oneMinusE2 * hypotTau));
      tau += deltaTau;
      if (Math.abs(deltaTau) < 1e-15) break;
    }

    const phi = Math.atan(tau);
    const lon0Deg = (z - 1) * 6 - 180 + 3;
    const dLam = Math.atan2(sinhEtaPrime, cosXiPrime);

    const lat = phi * RAD2DEG;
    let lon = lon0Deg + dLam * RAD2DEG;

    // Normalize longitude to [-180, 180]
    while (lon > 180) lon -= 360;
    while (lon < -180) lon += 360;

    if (lat < -80 || lat > 84) {
      warnings.push(`Latitud resultante (${lat.toFixed(4)}°) fuera del dominio estándar UTM (-80° a +84°).`);
    }

    // Meridian convergence and scale factor
    const gammaPrime = Math.atan(Math.tan(xiPrime) * Math.tanh(etaPrime));
    const gammaDoublePrime = Math.atan2(qPrime, pPrime);
    const convergence = (gammaPrime + gammaDoublePrime) * RAD2DEG;

    const sinPhi = Math.sin(phi);
    const kPrime = Math.sqrt(1 - p.e2 * sinPhi * sinPhi) * Math.hypot(1, tau) * Math.hypot(sinhEtaPrime, cosXiPrime);
    const kDoublePrime = (p.A / p.a) / Math.hypot(pPrime, qPrime);
    const scale = K0 * kPrime * kDoublePrime;

    return {
      lat,
      lon,
      zone: z,
      hemisphere: hemi,
      band: getMgrsBand(lat),
      zoneLabel: `${z}${hemi}`,
      epsg: getEpsgCode(z, hemi, p.key),
      datum: p.key,
      convergence,
      scale,
      warnings
    };
  }

  /**
   * Parse a flexible coordinate number string.
   * Handles:
   *  - Standard US/AutoCAD decimals: -12.046374, 277564.321
   *  - Spanish/European Excel decimals: -12,046374, 277564,321
   *  - Thousands separators (both styles): 277,564.321 and 277.564,321 and 8 667 543,18
   *  - DMS (Degrees Minutes Seconds): 12°02'46.95"S, 77° 2' 34.05" W, 12 02 46.95 S
   *  - Cardinal suffixes/prefixes: 12.046374 S, W 77.042793
   *  - Quotes, non-breaking spaces, Unicode minus signs (−)
   */
  function parseNumberOrDms(raw) {
    if (raw === null || raw === undefined) return NaN;
    let s = String(raw)
      .trim()
      .replace(/^["']+|["']+$/g, '')
      .replace(/[\u00A0\u202F]/g, ' ')
      .replace(/[\u2212\u2013\u2014]/g, '-') // Unicode minus / en-dash / em-dash
      .trim();

    if (!s) return NaN;

    // Check for DMS pattern (contains ° or º or ' or ")
    if (/[°º'"′″]/.test(s)) {
      const dmsVal = parseDmsString(s);
      if (Number.isFinite(dmsVal)) return dmsVal;
    }

    // Check for cardinal hemisphere letter at start or end (e.g. "12.046 S" or "W77.042")
    let sign = 1;
    let cardinal = null;
    const leadMatch = s.match(/^([NSEWO])\s*(.+)$/i);
    const trailMatch = s.match(/^(.+?)\s*([NSEWO])$/i);
    if (leadMatch && !/^[eE][+-]?\d/.test(s)) {
      cardinal = leadMatch[1].toUpperCase();
      s = leadMatch[2].trim();
    } else if (trailMatch && !/\d[eE]$/.test(trailMatch[1])) {
      cardinal = trailMatch[2].toUpperCase();
      s = trailMatch[1].trim();
    }
    if (cardinal === 'S' || cardinal === 'W' || cardinal === 'O') {
      sign = -1;
    }

    // Remove inner spaces (e.g. "8 667 543,18" or "- 12.04")
    s = s.replace(/\s+/g, '');

    // Strip trailing 'm' unit if someone pasted "277564.32m"
    if (/^\-?[\d.,]+m$/i.test(s)) {
      s = s.slice(0, -1);
    }

    // Must now look like a number with optional dots/commas and optional scientific notation
    if (!/^[+-]?[\d.,]+(?:[eE][+-]?\d+)?$/.test(s)) {
      return NaN;
    }

    const hasDot = s.includes('.');
    const hasComma = s.includes(',');

    let normalized = s;
    if (hasDot && hasComma) {
      // Both present: whichever appears last is the decimal separator
      const lastDot = s.lastIndexOf('.');
      const lastComma = s.lastIndexOf(',');
      if (lastComma > lastDot) {
        // European: 1.234.567,89
        normalized = s.replace(/\./g, '').replace(',', '.');
      } else {
        // US: 1,234,567.89
        normalized = s.replace(/,/g, '');
      }
    } else if (hasComma && !hasDot) {
      const parts = s.split(',');
      if (parts.length === 2) {
        // Could be "12,046" (decimal comma) OR "277,564" (US thousands without decimals?)
        // Wait: in Spanish/European Excel, "12,046" or "-77,042" or "277564,321" has 1 comma as decimal.
        // Exception: if the integer part has 1-3 digits and >0 and fractional part is EXACTLY 3 digits
        // AND integer part >= 100? Wait: lat/lon like "-77,042" or "-12,046" ALSO has 3 decimal digits!
        // In Latin America / Europe, a single comma is almost ALWAYS a decimal separator (never thousands for lat/lon).
        // For UTM like "8,667,543" there are TWO commas (parts.length > 2), handled below!
        normalized = s.replace(',', '.');
      } else {
        // Multiple commas: e.g. "8,667,543" -> thousands separators
        normalized = s.replace(/,/g, '');
      }
    } else if (hasDot && !hasComma) {
      const parts = s.split('.');
      if (parts.length > 2) {
        // Multiple dots: e.g. "8.667.543" -> European thousands separators
        normalized = s.replace(/\./g, '');
      }
    }

    const num = Number(normalized);
    if (!Number.isFinite(num)) return NaN;
    return cardinal ? Math.abs(num) * sign : num;
  }

  function parseDmsString(s) {
    let dir = null;
    const dirMatch = s.match(/([NSEWO])/i);
    if (dirMatch) {
      dir = dirMatch[1].toUpperCase();
    }
    const isNeg = s.trim().startsWith('-') || dir === 'S' || dir === 'W' || dir === 'O';

    // Extract numeric groups (supporting decimal comma or dot inside seconds/minutes)
    const nums = s.match(/\d+(?:[.,]\d+)?/g);
    if (!nums || nums.length === 0 || nums.length > 3) return NaN;

    const deg = Number(nums[0].replace(',', '.'));
    const min = nums.length >= 2 ? Number(nums[1].replace(',', '.')) : 0;
    const sec = nums.length >= 3 ? Number(nums[2].replace(',', '.')) : 0;

    if (!Number.isFinite(deg) || !Number.isFinite(min) || !Number.isFinite(sec)) return NaN;
    if (min >= 60 || sec >= 60) return NaN;

    const absVal = deg + min / 60 + sec / 3600;
    return isNeg ? -absVal : absVal;
  }

  /**
   * Parse a UTM zone / hemisphere token such as:
   *   "19S", "19 S", "19N", "19 Sur", "18 Norte", "18L", "19H", "30T", "19"
   * Returns { zone: number|null, hemisphere: 'N'|'S'|null, isMgrsBand: boolean, rawBand: string|null }
   */
  function parseZoneToken(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).trim().toUpperCase().replace(/^ZONA\s*/i, '').replace(/^Z\s*/i, '').trim();
    if (!s) return null;

    // Pure hemisphere token
    if (s === 'N' || s === 'NORTE' || s === 'NORTH') {
      return { zone: null, hemisphere: 'N', isMgrsBand: false, rawBand: null };
    }
    if (s === 'S' || s === 'SUR' || s === 'SOUTH') {
      return { zone: null, hemisphere: 'S', isMgrsBand: false, rawBand: null };
    }

    // Zone + optional hemisphere/band: e.g. "19S", "19 S", "19 SUR", "18L", "19"
    const m = s.match(/^(\d{1,2})\s*([A-Z]+)?$/);
    if (!m) return null;

    const zone = parseInt(m[1], 10);
    if (zone < 1 || zone > 60) return null;

    const suffix = m[2] || '';
    if (!suffix) {
      return { zone, hemisphere: null, isMgrsBand: false, rawBand: null };
    }
    if (suffix === 'N' || suffix === 'NORTE' || suffix === 'NORTH') {
      return { zone, hemisphere: 'N', isMgrsBand: false, rawBand: null };
    }
    if (suffix === 'S' || suffix === 'SUR' || suffix === 'SOUTH') {
      // Standard GIS/AutoCAD/Spanish convention: "19S" = Zone 19 South!
      return { zone, hemisphere: 'S', isMgrsBand: false, rawBand: null };
    }
    if (suffix.length === 1 && MGRS_BANDS.includes(suffix)) {
      const hemisphere = suffix < 'N' ? 'S' : 'N';
      return { zone, hemisphere, isMgrsBand: true, rawBand: suffix };
    }

    return null;
  }

  /**
   * Split a line pasted from Excel / CSV / TXT intelligently.
   */
  function splitInputLine(line) {
    // 1. Tab-separated (direct copy-paste from Excel / Google Sheets!)
    if (line.includes('\t')) {
      return line.split('\t').map(c => c.trim());
    }
    // 2. Semicolon-separated (Spanish/European Excel CSV)
    if (line.includes(';')) {
      return line.split(';').map(c => c.trim());
    }
    // 3. Comma-separated vs decimal commas separated by spaces
    if (line.includes(',')) {
      // If line contains spaces separating tokens that each look like decimal-comma numbers
      // e.g. "-12,046374 -77,042793" or "P1 277564,32 8667543,18"
      const spaceTokens = line.trim().split(/\s+/);
      const commaDecimalCount = spaceTokens.filter(t => /^[+-]?\d+,\d+$/.test(t)).length;
      if (commaDecimalCount >= 2) {
        return spaceTokens;
      }
      // Otherwise standard CSV comma delimiter (respecting quotes)
      return splitCsvLine(line);
    }
    // 4. Pipe-separated
    if (line.includes('|')) {
      return line.split('|').map(c => c.trim());
    }
    // 5. Whitespace-separated (avoid breaking DMS like "12° 02' 46\" S  77° 02' 34\" W")
    if (/[°º]/.test(line)) {
      // Split on 2+ spaces first, or between hemisphere letter and next number
      const byDoubleSpace = line.trim().split(/\s{2,}/);
      if (byDoubleSpace.length >= 2) return byDoubleSpace.map(c => c.trim());
      const byCardinal = line.trim().split(/(?<=[NSEWO"″])\s+(?=[+-]?\d|[NSEWO])/i);
      if (byCardinal.length >= 2) return byCardinal.map(c => c.trim());
    }
    return line.trim().split(/\s+/);
  }

  function splitCsvLine(line) {
    const result = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    result.push(current.trim());
    return result;
  }

  /**
   * Detect if a tokenized line is a header row (e.g. "ID\tLatitud\tLongitud" or "Este\tNorte\tZona").
   */
  function isHeaderRow(tokens) {
    if (!tokens || tokens.length === 0) return false;
    const numericCount = tokens.filter(t => Number.isFinite(parseNumberOrDms(t))).length;
    if (numericCount >= 2) return false;
    const joined = tokens.join(' ').toLowerCase();
    return /(lat|lon|lng|este|norte|east|north|utm|zona|zone|coord|punto|point|id|nombre|name|elev|cota|hemi|\bx\b|\by\b)/i.test(joined);
  }

  function isIdHeaderToken(tok) {
    return /^(id|pto|punto|point|pt|nro|n°|no\.?|num|número|numero|#|nombre|name|cod|código|codigo|vertice|vértice|estacion|estación|hito|bm|item|etiqueta|label)$/i.test(String(tok || '').trim());
  }

  function isZoneHeaderToken(tok) {
    return /^(zona|zone|huso|utm[\s_-]?zona|utm[\s_-]?zone)$/i.test(String(tok || '').trim());
  }

  /**
   * Batch-level auto-detection of whether column 0 is an ID/Point column.
   */
  function detectBatchHasIdColumn(sampleRows, headerTokens, hasIdSetting, mode) {
    if (hasIdSetting === true) return true;
    if (hasIdSetting === false) return false;

    // 1. Strongest signal: explicit header row
    if (headerTokens && headerTokens.length >= 3 && isIdHeaderToken(headerTokens[0])) {
      return true;
    }

    const multiColRows = sampleRows.filter(t => t.length >= 3);
    if (multiColRows.length === 0) return false;

    // 2. Non-numeric token[0] paired with numeric token[1] and token[2]
    for (const tokens of multiColRows) {
      const n0 = parseNumberOrDms(tokens[0]);
      const n1 = parseNumberOrDms(tokens[1]);
      const n2 = parseNumberOrDms(tokens[2]);
      if (!Number.isFinite(n0) && Number.isFinite(n1) && Number.isFinite(n2)) {
        return true;
      }
    }

    // 3. UTM mode: small integer in col 0 while col 1 and col 2 are UTM meter magnitudes (> 10,000)
    if (mode === 'utm2dec') {
      const utmIdHits = multiColRows.filter(tokens => {
        if (!/^\d+$/.test(tokens[0])) return false;
        const n0 = Number(tokens[0]);
        const n1 = parseNumberOrDms(tokens[1]);
        const n2 = parseNumberOrDms(tokens[2]);
        return n0 < 100000 && Number.isFinite(n1) && Number.isFinite(n2) && Math.abs(n1) > 10000 && Math.abs(n2) > 10000;
      }).length;
      if (utmIdHits >= Math.ceil(multiColRows.length * 0.5)) return true;
    }

    // 4. Decimal mode: integer IDs (1, 2, 3... or 001, 002...) in col 0 while cols 1 & 2 have decimal coordinates
    if (mode === 'dec2utm') {
      const decIdHits = multiColRows.filter(tokens => {
        if (!/^\d+$/.test(tokens[0])) return false;
        const n0 = Number(tokens[0]);
        const n1 = parseNumberOrDms(tokens[1]);
        const n2 = parseNumberOrDms(tokens[2]);
        if (!Number.isFinite(n1) || !Number.isFinite(n2)) return false;
        const t1HasDec = /[.,°]/.test(tokens[1]);
        const t2HasDec = /[.,°]/.test(tokens[2]);
        if (Math.abs(n0) > 90 || /^0\d+$/.test(tokens[0])) return true;
        return t1HasDec && t2HasDec && Math.abs(n1) <= 90 && Math.abs(n2) <= 180;
      }).length;

      if (decIdHits === multiColRows.length) {
        // If multiple rows, check if col 0 looks like sequential/unique integer IDs (not constant latitude)
        if (multiColRows.length >= 2) {
          const vals = multiColRows.map(t => Number(t[0]));
          const allStrictIncreasing = vals.every((v, idx) => idx === 0 || v > vals[idx - 1]);
          if (allStrictIncreasing) return true;
        }
        // Single row or non-monotonic: if col 2 looks like a high-precision longitude (e.g. negative or 4+ decimal digits)
        const looksLikeLonInCol2 = multiColRows.every(t => {
          const m = t[2].match(/[.,](\d+)/);
          return (m && m[1].length >= 4) || t[2].trim().startsWith('-');
        });
        if (looksLikeLonInCol2) return true;
      }
    }

    return false;
  }

  /**
   * Parse and convert an entire pasted text block (Excel / CSV / TXT).
   *
   * @param {string} rawText Pasted text
   * @param {object} config
   * @param {'dec2utm'|'utm2dec'} config.mode
   * @param {'latlon'|'lonlat'} [config.decOrder='latlon']
   * @param {'en'|'ne'} [config.utmOrder='en']
   * @param {number|null} [config.forcedZone=null] For dec2utm (null = auto)
   * @param {'N'|'S'|null} [config.forcedHemisphere=null] For dec2utm (null = auto)
   * @param {number} [config.defaultZone=19] For utm2dec when zone column is not present
   * @param {'N'|'S'} [config.defaultHemisphere='S'] For utm2dec when hemisphere is not present
   * @param {string} [config.datum='WGS84']
   * @param {boolean|'auto'} [config.hasIdColumn='auto'] 'auto' | true | false
   */
  function convertBatch(rawText, config) {
    const cfg = Object.assign({
      mode: 'dec2utm',
      decOrder: 'latlon',
      utmOrder: 'en',
      forcedZone: null,
      forcedHemisphere: null,
      defaultZone: 19,
      defaultHemisphere: 'S',
      datum: 'WGS84',
      hasIdColumn: 'auto'
    }, config);

    const rawLines = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const parsedLines = [];
    let skippedHeader = false;
    let headerTokens = null;

    for (let i = 0; i < rawLines.length; i++) {
      const lineNum = i + 1;
      const line = rawLines[i].trim();
      if (!line) continue;

      const tokens = splitInputLine(line);
      while (tokens.length > 0 && tokens[tokens.length - 1] === '') {
        tokens.pop();
      }
      if (tokens.length === 0) continue;

      if (parsedLines.length === 0 && !skippedHeader && isHeaderRow(tokens)) {
        skippedHeader = true;
        headerTokens = tokens;
        continue;
      }

      parsedLines.push({ lineNum, line, tokens });
    }

    const sampleTokens = parsedLines.slice(0, 25).map(p => p.tokens);
    const batchHasId = detectBatchHasIdColumn(sampleTokens, headerTokens, cfg.hasIdColumn, cfg.mode);
    const headerZoneColIdx = headerTokens ? headerTokens.findIndex(isZoneHeaderToken) : -1;

    const results = [];
    let okCount = 0;
    let warnCount = 0;
    let errorCount = 0;
    let maxRoundTripErrorMm = 0;
    let autoPointIndex = 0;

    for (const item of parsedLines) {
      autoPointIndex++;
      const row = {
        lineNum: item.lineNum,
        index: autoPointIndex,
        rawLine: item.line,
        id: '',
        z: '',
        status: 'ok', // 'ok' | 'warn' | 'error'
        messages: [],
        input: {},
        output: null,
        roundTripErrorMm: null
      };

      try {
        if (cfg.mode === 'dec2utm') {
          processDec2UtmRow(item.tokens, cfg, row, batchHasId);
        } else {
          processUtm2DecRow(item.tokens, cfg, row, batchHasId, headerZoneColIdx);
        }

        if (row.messages.length > 0 && row.status === 'ok') {
          row.status = 'warn';
        }
        if (row.status === 'ok') okCount++;
        else if (row.status === 'warn') warnCount++;
        else errorCount++;

        if (row.roundTripErrorMm !== null && row.roundTripErrorMm > maxRoundTripErrorMm) {
          maxRoundTripErrorMm = row.roundTripErrorMm;
        }
      } catch (err) {
        row.status = 'error';
        row.messages.push(err.message || String(err));
        errorCount++;
      }

      results.push(row);
    }

    return {
      mode: cfg.mode,
      datum: cfg.datum,
      skippedHeader,
      detectedHasId: batchHasId,
      rows: results,
      summary: {
        total: results.length,
        ok: okCount,
        warn: warnCount,
        error: errorCount,
        maxRoundTripErrorMm
      }
    };
  }

  function processDec2UtmRow(tokens, cfg, row, hasId) {
    let idx = 0;
    if (hasId) {
      row.id = tokens[0];
      idx = 1;
    }

    if (tokens.length - idx < 2) {
      throw new Error('Se necesitan al menos 2 columnas (Latitud y Longitud).');
    }

    const v1 = parseNumberOrDms(tokens[idx]);
    const v2 = parseNumberOrDms(tokens[idx + 1]);

    if (!Number.isFinite(v1) || !Number.isFinite(v2)) {
      throw new Error(`No se pudieron leer números válidos en "${tokens[idx]}" y "${tokens[idx + 1]}".`);
    }

    let lat, lon;
    if (cfg.decOrder === 'lonlat') {
      lon = v1;
      lat = v2;
    } else {
      lat = v1;
      lon = v2;
    }

    // Optional Z / elevation / extra column
    if (tokens.length > idx + 2) {
      const extra = tokens.slice(idx + 2).join(' ').trim();
      row.z = extra;
    }

    // Helpful hint if Lat/Lon appear swapped
    if (Math.abs(lat) > 90 && Math.abs(lon) <= 90) {
      throw new Error(`Latitud (${lat}°) supera ±90° mientras la otra columna (${lon}°) sí está en rango. ¿Están invertidos Latitud y Longitud? Cambia el orden de columnas arriba.`);
    }

    row.input = { lat, lon };

    const utm = latLonToUtm(lat, lon, {
      forcedZone: cfg.forcedZone,
      forcedHemisphere: cfg.forcedHemisphere,
      datum: cfg.datum
    });

    row.output = utm;
    if (utm.warnings.length > 0) {
      row.messages.push(...utm.warnings);
    }

    // Automatic silent round-trip verification (mm)
    const back = utmToLatLon(utm.easting, utm.northing, utm.zone, utm.hemisphere, { datum: cfg.datum });
    const dLatMeters = (back.lat - lat) * 111320;
    const dLonMeters = (back.lon - lon) * 111320 * Math.cos(lat * DEG2RAD);
    row.roundTripErrorMm = Math.hypot(dLatMeters, dLonMeters) * 1000;
  }

  function processUtm2DecRow(tokens, cfg, row, hasId, headerZoneColIdx) {
    let idx = 0;
    if (hasId) {
      row.id = tokens[0];
      idx = 1;
    }

    if (tokens.length - idx < 2) {
      throw new Error('Se necesitan al menos 2 columnas (Este y Norte).');
    }

    const v1 = parseNumberOrDms(tokens[idx]);
    const v2 = parseNumberOrDms(tokens[idx + 1]);

    if (!Number.isFinite(v1) || !Number.isFinite(v2)) {
      throw new Error(`No se pudieron leer coordenadas UTM válidas en "${tokens[idx]}" y "${tokens[idx + 1]}".`);
    }

    let easting, northing;
    if (cfg.utmOrder === 'ne') {
      northing = v1;
      easting = v2;
    } else {
      easting = v1;
      northing = v2;
    }

    // Look for optional Zone, Hemisphere, and Z in remaining columns
    let zone = cfg.defaultZone;
    let hemisphere = cfg.defaultHemisphere;
    let foundZoneInRow = false;
    let foundHemiInRow = false;
    const extraCols = [];

    for (let k = idx + 2; k < tokens.length; k++) {
      const tok = tokens[k];
      if (!tok) continue;
      const zInfo = parseZoneToken(tok);
      if (zInfo && (!foundZoneInRow || !foundHemiInRow)) {
        if (zInfo.zone !== null && !foundZoneInRow) {
          const nextTok = tokens[k + 1] ? parseZoneToken(tokens[k + 1]) : null;
          const nextIsPureHemi = nextTok && nextTok.zone === null && nextTok.hemisphere !== null;
          const isExplicitZoneHeader = (k === headerZoneColIdx);
          if (zInfo.hemisphere !== null || nextIsPureHemi || isExplicitZoneHeader || /^Z(ONA)?\s*\d/i.test(tok)) {
            zone = zInfo.zone;
            foundZoneInRow = true;
            if (zInfo.hemisphere) {
              hemisphere = zInfo.hemisphere;
              foundHemiInRow = true;
            }
            continue;
          }
        } else if (zInfo.zone === null && zInfo.hemisphere !== null && !foundHemiInRow) {
          hemisphere = zInfo.hemisphere;
          foundHemiInRow = true;
          continue;
        }
      }
      extraCols.push(tok);
    }

    if (extraCols.length > 0) {
      row.z = extraCols.join(' ');
    }

    row.input = { easting, northing, zone, hemisphere };

    const geo = utmToLatLon(easting, northing, zone, hemisphere, { datum: cfg.datum });
    row.output = geo;
    if (geo.warnings.length > 0) {
      row.messages.push(...geo.warnings);
    }

    // Automatic silent round-trip verification (mm)
    const back = latLonToUtm(geo.lat, geo.lon, {
      forcedZone: zone,
      forcedHemisphere: hemisphere,
      datum: cfg.datum
    });
    const dE = back.easting - easting;
    const dN = back.northing - northing;
    row.roundTripErrorMm = Math.hypot(dE, dN) * 1000;
  }

  /**
   * Format a number with fixed decimals and chosen decimal separator ('.' or ',').
   */
  function formatNum(val, decimals, decSep) {
    if (!Number.isFinite(val)) return '';
    const s = val.toFixed(decimals);
    return decSep === ',' ? s.replace('.', ',') : s;
  }

  /**
   * Format Decimal Degrees to DMS string (e.g. 12° 02' 46.95" S)
   */
  function formatDms(deg, isLat) {
    if (!Number.isFinite(deg)) return '';
    const hemi = isLat ? (deg >= 0 ? 'N' : 'S') : (deg >= 0 ? 'E' : 'W');
    const abs = Math.abs(deg);
    let d = Math.floor(abs);
    const minFloat = (abs - d) * 60;
    let m = Math.floor(minFloat);
    let s = (minFloat - m) * 60;
    if (s >= 59.9995) {
      s = 0;
      m += 1;
    }
    if (m >= 60) {
      m = 0;
      d += 1;
    }
    return `${d}° ${String(m).padStart(2, '0')}' ${s.toFixed(3).padStart(6, '0')}" ${hemi}`;
  }

  /**
   * Build TSV (Tab-Separated Values) ready to Ctrl+V straight into Excel.
   */
  function buildExcelTsv(batch, options) {
    const opts = Object.assign({
      decSep: '.',
      utmDecimals: 3,
      degDecimals: 7,
      includeHeaders: true,
      onlyConverted: false,
      includeId: true,
      includeZ: true,
      includeZone: true,
      includeEpsg: false
    }, options);

    const validRows = batch.rows.filter(r => r.status !== 'error');
    const hasAnyId = opts.includeId && validRows.some(r => r.id !== '');
    const hasAnyZ = opts.includeZ && validRows.some(r => r.z !== '');
    const lines = [];

    if (opts.includeHeaders) {
      const headers = [];
      if (hasAnyId) headers.push('ID');
      if (batch.mode === 'dec2utm') {
        if (!opts.onlyConverted) {
          headers.push('Latitud', 'Longitud');
        }
        headers.push('Este (X)', 'Norte (Y)');
        if (opts.includeZone) headers.push('Zona', 'Hemisferio');
        if (opts.includeEpsg) headers.push('EPSG');
      } else {
        if (!opts.onlyConverted) {
          headers.push('Este (X)', 'Norte (Y)', 'Zona');
        }
        headers.push('Latitud', 'Longitud');
        if (opts.includeEpsg) headers.push('EPSG');
      }
      if (hasAnyZ) headers.push('Z / Extra');
      lines.push(headers.join('\t'));
    }

    for (const r of validRows) {
      const cols = [];
      if (hasAnyId) cols.push(r.id || `P${r.index}`);
      if (batch.mode === 'dec2utm') {
        if (!opts.onlyConverted) {
          cols.push(
            formatNum(r.input.lat, opts.degDecimals, opts.decSep),
            formatNum(r.input.lon, opts.degDecimals, opts.decSep)
          );
        }
        cols.push(
          formatNum(r.output.easting, opts.utmDecimals, opts.decSep),
          formatNum(r.output.northing, opts.utmDecimals, opts.decSep)
        );
        if (opts.includeZone) {
          cols.push(String(r.output.zone), r.output.hemisphere);
        }
        if (opts.includeEpsg) {
          cols.push(r.output.epsg || r.output.datum);
        }
      } else {
        if (!opts.onlyConverted) {
          cols.push(
            formatNum(r.input.easting, opts.utmDecimals, opts.decSep),
            formatNum(r.input.northing, opts.utmDecimals, opts.decSep),
            `${r.input.zone}${r.input.hemisphere}`
          );
        }
        cols.push(
          formatNum(r.output.lat, opts.degDecimals, opts.decSep),
          formatNum(r.output.lon, opts.degDecimals, opts.decSep)
        );
        if (opts.includeEpsg) {
          cols.push(r.output.epsg || r.output.datum);
        }
      }
      if (hasAnyZ) cols.push(r.z);
      lines.push(cols.join('\t'));
    }

    return lines.join('\r\n');
  }

  /**
   * Build AutoCAD coordinate list (X,Y or X,Y,Z — ALWAYS dot decimal & comma coordinate separator).
   */
  function buildAutoCadCoords(batch, options) {
    const opts = Object.assign({ utmDecimals: 3, degDecimals: 7, includeZ: false }, options);
    const validRows = batch.rows.filter(r => r.status !== 'error');
    const lines = [];
    for (const r of validRows) {
      let x, y;
      if (batch.mode === 'dec2utm') {
        x = r.output.easting.toFixed(opts.utmDecimals);
        y = r.output.northing.toFixed(opts.utmDecimals);
      } else {
        // In AutoCAD geographic mode, X = Lon, Y = Lat
        x = r.output.lon.toFixed(opts.degDecimals);
        y = r.output.lat.toFixed(opts.degDecimals);
      }
      const zNum = opts.includeZ ? parseNumberOrDms(r.z) : NaN;
      if (opts.includeZ && Number.isFinite(zNum)) {
        lines.push(`${x},${y},${zNum.toFixed(opts.utmDecimals)}`);
      } else {
        lines.push(`${x},${y}`);
      }
    }
    return lines.join('\r\n');
  }

  /**
   * Build AutoCAD .SCR script (ready to drag-and-drop into AutoCAD!)
   * @param {'points'|'pline'|'polygon'} drawType
   */
  function buildAutoCadScript(batch, drawType, options) {
    const opts = Object.assign({ utmDecimals: 3, textHeight: 2.5, includeLabels: true }, options);
    const validRows = batch.rows.filter(r => r.status !== 'error');
    if (validRows.length === 0) return '';

    const getXY = (r) => {
      if (batch.mode === 'dec2utm') {
        return { x: r.output.easting.toFixed(opts.utmDecimals), y: r.output.northing.toFixed(opts.utmDecimals) };
      }
      return { x: r.input.easting.toFixed(opts.utmDecimals), y: r.input.northing.toFixed(opts.utmDecimals) };
    };

    const lines = [];
    // Turn off OSNAP temporarily so AutoCAD doesn't snap coordinates onto nearby geometry!
    lines.push('OSMODE 0');

    if (drawType === 'pline' || drawType === 'polygon') {
      lines.push('_PLINE');
      for (const r of validRows) {
        const { x, y } = getXY(r);
        lines.push(`${x},${y}`);
      }
      if (drawType === 'polygon' && validRows.length >= 3) {
        lines.push('C');
      } else {
        lines.push('');
      }
    } else {
      for (const r of validRows) {
        const { x, y } = getXY(r);
        lines.push(`_POINT ${x},${y}`);
      }
    }

    if (opts.includeLabels) {
      for (const r of validRows) {
        const { x, y } = getXY(r);
        const label = (r.id || `P${r.index}`).replace(/\s+/g, '_');
        lines.push(`_-TEXT ${x},${y} ${opts.textHeight} 0 ${label}`);
      }
    }

    lines.push('_ZOOM _E');
    lines.push('');
    return lines.join('\r\n');
  }

  /**
   * Build KML (Google Earth) file for instant visual georeferencing check.
   */
  function buildKml(batch, options) {
    const opts = Object.assign({ docName: 'Coordenadas Convertidas', connectPath: false }, options);
    const validRows = batch.rows.filter(r => r.status !== 'error');
    const escXml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    const placemarks = [];
    const pathCoords = [];

    for (const r of validRows) {
      const lat = batch.mode === 'dec2utm' ? r.input.lat : r.output.lat;
      const lon = batch.mode === 'dec2utm' ? r.input.lon : r.output.lon;
      const east = batch.mode === 'dec2utm' ? r.output.easting : r.input.easting;
      const north = batch.mode === 'dec2utm' ? r.output.northing : r.input.northing;
      const zLabel = batch.mode === 'dec2utm' ? r.output.zoneLabel : `${r.input.zone}${r.input.hemisphere}`;
      const name = r.id || `P${r.index}`;
      const desc = `UTM (${zLabel}): E=${east.toFixed(3)}, N=${north.toFixed(3)} | Dec: ${lat.toFixed(7)}, ${lon.toFixed(7)}${r.z ? ` | Z=${r.z}` : ''}`;

      pathCoords.push(`${lon.toFixed(8)},${lat.toFixed(8)},0`);
      placemarks.push(
        `    <Placemark>\n` +
        `      <name>${escXml(name)}</name>\n` +
        `      <description>${escXml(desc)}</description>\n` +
        `      <Point><coordinates>${lon.toFixed(8)},${lat.toFixed(8)},0</coordinates></Point>\n` +
        `    </Placemark>`
      );
    }

    let pathBlock = '';
    if (opts.connectPath && pathCoords.length >= 2) {
      pathBlock =
        `\n    <Placemark>\n` +
        `      <name>Polilínea</name>\n` +
        `      <Style><LineStyle><color>ff00aaff</color><width>2.5</width></LineStyle></Style>\n` +
        `      <LineString><tessellate>1</tessellate><coordinates>${pathCoords.join(' ')}</coordinates></LineString>\n` +
        `    </Placemark>`;
    }

    return (
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<kml xmlns="http://www.opengis.net/kml/2.2">\n` +
      `  <Document>\n` +
      `    <name>${escXml(opts.docName)}</name>\n` +
      placemarks.join('\n') +
      pathBlock +
      `\n  </Document>\n` +
      `</kml>\n`
    );
  }

  return {
    ELLIPSOIDS,
    getEllipsoidParams,
    getUtmZone,
    getMgrsBand,
    getEpsgCode,
    latLonToUtm,
    utmToLatLon,
    parseNumberOrDms,
    parseZoneToken,
    splitInputLine,
    convertBatch,
    formatNum,
    formatDms,
    buildExcelTsv,
    buildAutoCadCoords,
    buildAutoCadScript,
    buildKml
  };
}));

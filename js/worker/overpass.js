/*
 * Descarga de datos OSM vía Overpass API:
 *  - Construcción de la consulta según las capas elegidas.
 *  - División del área en bloques (tiles), concurrencia limitada, reintentos con espera exponencial,
 *    rotación de servidores y subdivisión automática de bloques demasiado pesados.
 *  - Ingesta incremental: cada respuesta se convierte de inmediato a geometría proyectada compacta
 *    (Float64Array) y se descarta el JSON para ahorrar memoria. Deduplicación por id OSM.
 * Se expone como `self.CMOverpass`.
 */
(function (g) {
  'use strict';

  const GREEN_LEISURE = /^(park|garden|playground|pitch|nature_reserve|golf_course|dog_park|common)$/;
  const GREEN_LANDUSE = /^(grass|forest|meadow|recreation_ground|village_green|cemetery|allotments|orchard)$/;
  const GREEN_NATURAL = /^(wood|scrub|grassland|heath)$/;
  const WATER_LINE = /^(river|stream|canal|drain|ditch)$/;
  const LANDUSE = /^(residential|commercial|industrial|retail|institutional|education)$/;
  const RAIL = /^(rail|light_rail|subway|tram|narrow_gauge|monorail|funicular)$/;
  const BLOCK = /^(city_block|block|plot)$/;

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  // ------------------------------------------------------------------ clasificación
  function buildHighwayLookup(s) {
    const { ROAD_CLASSES, ROAD_ORDER } = g.CMConfig;
    const map = {};
    for (const k of ROAD_ORDER) {
      const rc = ROAD_CLASSES[k];
      for (const t of rc.tags) map[t] = k;
      if (rc.serviceTags && s.includeService) for (const t of rc.serviceTags) map[t] = k;
    }
    return map;
  }

  /** Valores `highway` a solicitar. Si solo se piden nombres, se descargan vías principales y calles. */
  function requestedHighways(s) {
    const { ROAD_CLASSES, ROAD_ORDER } = g.CMConfig;
    const list = [];
    const add = k => {
      list.push(...ROAD_CLASSES[k].tags);
      if (ROAD_CLASSES[k].serviceTags && s.includeService) list.push(...ROAD_CLASSES[k].serviceTags);
    };
    for (const k of ROAD_ORDER) if (s.roads[k]) add(k);
    if (!list.length && s.names) { add('highway'); add('major'); add('minor'); }
    return list;
  }

  function classify(t, s, hwLookup) {
    const k = [];
    if (t.highway && t.area !== 'yes' && hwLookup[t.highway]) k.push('road');
    if (s.buildings && t.building && t.building !== 'no') k.push('building');
    if (s.water) {
      if (t.natural === 'water' || t.waterway === 'riverbank' || t.landuse === 'reservoir' || t.landuse === 'basin') k.push('waterArea');
      else if (WATER_LINE.test(t.waterway || '') || t.natural === 'coastline') k.push('waterLine');
    }
    if (s.green && (GREEN_LEISURE.test(t.leisure || '') || GREEN_LANDUSE.test(t.landuse || '') || GREEN_NATURAL.test(t.natural || ''))) k.push('green');
    if (s.blocks && BLOCK.test(t.place || '')) k.push('block');
    if (s.landuse && LANDUSE.test(t.landuse || '')) k.push('landuse');
    if (s.rail && RAIL.test(t.railway || '')) k.push('rail');
    if (s.boundaries && t.boundary === 'administrative') k.push('boundary');
    return k;
  }

  // ------------------------------------------------------------------ consulta
  function buildQuery(s, box, timeout) {
    const parts = [];
    const hw = requestedHighways(s);
    if (hw.length) parts.push('way["highway"~"^(' + hw.join('|') + ')$"]["area"!="yes"];');
    if (s.buildings) parts.push('way["building"];', 'relation["building"]["type"="multipolygon"];');
    if (s.water) parts.push(
      'way["natural"="water"];', 'relation["natural"="water"];',
      'way["waterway"~"^(riverbank|river|stream|canal|drain|ditch)$"];', 'relation["waterway"="riverbank"];',
      'way["landuse"~"^(reservoir|basin)$"];', 'way["natural"="coastline"];');
    if (s.green) {
      const L = GREEN_LEISURE.source, U = GREEN_LANDUSE.source, N = GREEN_NATURAL.source;
      parts.push(
        'way["leisure"~"' + L + '"];', 'relation["leisure"~"' + L + '"]["type"="multipolygon"];',
        'way["landuse"~"' + U + '"];', 'relation["landuse"~"' + U + '"]["type"="multipolygon"];',
        'way["natural"~"' + N + '"];', 'relation["natural"~"' + N + '"]["type"="multipolygon"];');
    }
    if (s.blocks) parts.push('way["place"~"' + BLOCK.source + '"];', 'relation["place"~"' + BLOCK.source + '"]["type"="multipolygon"];');
    if (s.landuse) parts.push('way["landuse"~"' + LANDUSE.source + '"];', 'relation["landuse"~"' + LANDUSE.source + '"]["type"="multipolygon"];');
    if (s.rail) parts.push('way["railway"~"' + RAIL.source + '"];');
    if (s.boundaries) parts.push('way["boundary"="administrative"]["admin_level"~"^([4-9]|10|11)$"];');
    if (!parts.length) return null;
    const bb = [box.s, box.w, box.n, box.e].map(v => v.toFixed(7)).join(',');
    return '[out:json][timeout:' + timeout + '][maxsize:536870912][bbox:' + bb + '];\n(\n' +
      parts.join('\n') + '\n);\nout geom qt;';
  }

  // ------------------------------------------------------------------ ingesta
  function projectGeom(geom, proj) {
    const out = new Float64Array(geom.length * 2);
    let j = 0;
    for (let i = 0; i < geom.length; i++) {
      const p = geom[i];
      if (!p) continue;
      const xy = proj.forward(p.lon, p.lat);
      out[j++] = xy[0];
      out[j++] = xy[1];
    }
    return j === out.length ? out : out.slice(0, j);
  }

  function ingest(data, proj, feats, s, hwLookup) {
    const els = data.elements || [];
    let added = 0;
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      if (el.type !== 'way' && el.type !== 'relation') continue;
      const key = (el.type === 'way' ? 'w' : 'r') + el.id;
      if (feats.has(key)) continue;
      const tags = el.tags || {};
      const kinds = classify(tags, s, hwLookup);
      if (!kinds.length) continue;
      const f = { kinds, cls: null, name: null, lines: null, rings: null };
      if (kinds.indexOf('road') !== -1) {
        f.cls = hwLookup[tags.highway];
        f.name = tags.name || tags.ref || null;
      }
      if (el.type === 'way') {
        if (!el.geometry || el.geometry.length < 2) continue;
        const c = projectGeom(el.geometry, proj);
        if (g.CMGeom.isClosed(c)) f.rings = [c]; else f.lines = [c];
      } else {
        const segs = [];
        for (const m of el.members || []) {
          if (m.type === 'way' && m.geometry && m.geometry.length >= 2) segs.push(projectGeom(m.geometry, proj));
        }
        if (!segs.length) continue;
        const asm = g.CMGeom.assembleRings(segs);
        if (asm.rings.length) f.rings = asm.rings;
        if (asm.open.length) f.lines = asm.open;
      }
      feats.set(key, f);
      added++;
    }
    return added;
  }

  // ------------------------------------------------------------------ red
  function host(url) { try { return new URL(url).host; } catch (e) { return url; } }

  function mkErr(msg, flags) { const e = new Error(msg); Object.assign(e, flags || {}); return e; }

  async function fetchTile(query, endpoints, state, cb) {
    const MAX = 6;
    let lastErr = null;
    for (let attempt = 0; attempt < MAX; attempt++) {
      if (state.aborted) throw mkErr('Cancelado', { fatal: true });
      const ep = endpoints[state.ep % endpoints.length];
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 240000);
      try {
        const res = await fetch(ep, {
          method: 'POST',
          body: 'data=' + encodeURIComponent(query),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
          signal: ctrl.signal
        });
        if (res.status === 400) {
          const txt = await res.text();
          throw mkErr('Consulta rechazada por Overpass (400): ' + txt.replace(/<[^>]+>/g, ' ').slice(0, 300), { fatal: true });
        }
        if (!res.ok) throw mkErr('HTTP ' + res.status + (res.status === 429 ? ' (demasiadas solicitudes)' : res.status === 504 ? ' (servidor saturado)' : ''));
        const txt = await res.text();
        let data;
        try { data = JSON.parse(txt); }
        catch (e) {
          if (/timeout|timed out|out of memory|runtime error/i.test(txt)) throw mkErr('Bloque demasiado pesado', { split: true });
          throw mkErr('Respuesta no válida del servidor');
        }
        if (data.remark && /runtime error|timed out|out of memory/i.test(data.remark)) {
          throw mkErr('Bloque demasiado pesado: ' + data.remark.slice(0, 120), { split: true });
        }
        return { data, size: txt.length };
      } catch (e) {
        if (e.fatal || e.split) throw e;
        lastErr = e.name === 'AbortError' ? mkErr('tiempo de espera agotado') : e;
        state.ep++;
        const wait = Math.min(30000, 2500 * Math.pow(2, attempt));
        cb.log('Servidor ' + host(ep) + ': ' + (lastErr.message || 'error de red') + '. Reintento ' +
          (attempt + 1) + '/' + (MAX - 1) + ' con ' + host(endpoints[state.ep % endpoints.length]) + ' en ' + Math.round(wait / 1000) + ' s…', 'warn');
        if (attempt < MAX - 1) await sleep(wait);
      } finally {
        clearTimeout(timer);
      }
    }
    throw mkErr('No se pudo descargar el bloque tras ' + MAX + ' intentos (' + (lastErr && lastErr.message) + ')', { split: true, exhausted: true });
  }

  function splitTile(t) {
    const ml = (t.s + t.n) / 2, mo = (t.w + t.e) / 2, d = t.depth + 1, w = t.weight / 4;
    return [
      { s: t.s, w: t.w, n: ml, e: mo, depth: d, weight: w },
      { s: t.s, w: mo, n: ml, e: t.e, depth: d, weight: w },
      { s: ml, w: t.w, n: t.n, e: mo, depth: d, weight: w },
      { s: ml, w: mo, n: t.n, e: t.e, depth: d, weight: w }
    ];
  }

  function tileDegrees(s) {
    if (s.tileSize === 'small') return 0.012;
    if (s.tileSize === 'large') return 0.08;
    return (s.buildings || s.landuse) ? 0.025 : 0.06;
  }

  /**
   * Descarga todos los bloques del bbox y los ingiere en `feats`.
   * cb: { progress(frac, msg), log(msg, level), isAborted() }
   */
  async function download(box, s, proj, feats, cb) {
    const cfg = g.CMConfig;
    const endpoints = s.endpoint && s.endpoint !== 'auto' ? [s.endpoint] : cfg.OVERPASS_ENDPOINTS;
    const hwLookup = buildHighwayLookup(s);
    const tLat = tileDegrees(s);
    const clat = (box.s + box.n) / 2;
    const tLon = tLat / Math.max(0.15, Math.cos(clat * Math.PI / 180));
    const rows = Math.max(1, Math.ceil((box.n - box.s) / tLat));
    const cols = Math.max(1, Math.ceil((box.e - box.w) / tLon));
    const dLat = (box.n - box.s) / rows, dLon = (box.e - box.w) / cols;
    const queue = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        queue.push({
          s: box.s + r * dLat, n: box.s + (r + 1) * dLat,
          w: box.w + c * dLon, e: box.w + (c + 1) * dLon,
          depth: 0, weight: 1 / (rows * cols)
        });
      }
    }
    let total = queue.length, done = 0, doneW = 0, bytes = 0, active = 0;
    const state = { ep: 0, aborted: false };
    cb.log('Área dividida en ' + total + ' bloque(s) de consulta (' + rows + '×' + cols + ').');
    cb.progress(0, 'Conectando con Overpass API…');

    const mb = n => (n / 1048576).toFixed(1) + ' MB';
    let failure = null;

    async function loop() {
      while (!failure) {
        if (cb.isAborted && cb.isAborted()) { state.aborted = true; return; }
        if (!queue.length) {
          if (active === 0) return;
          await sleep(150);
          continue;
        }
        const t = queue.shift();
        active++;
        try {
          const q = buildQuery(s, t, 180);
          const { data, size } = await fetchTile(q, endpoints, state, cb);
          bytes += size;
          ingest(data, proj, feats, s, hwLookup);
          done++;
          doneW += t.weight;
          cb.progress(Math.min(1, doneW), 'Descargando OSM · bloque ' + done + '/' + total + ' · ' + mb(bytes) +
            ' · ' + feats.size.toLocaleString('es') + ' elementos');
        } catch (e) {
          if (e.split && t.depth < cfg.MAX_SPLIT_DEPTH) {
            queue.unshift(...splitTile(t));
            total += 3;
            cb.log((e.exhausted ? 'Bloque fallido' : 'Bloque demasiado pesado') + ': se divide en 4 sub-bloques (nivel ' + (t.depth + 1) + ').', 'warn');
          } else {
            failure = e;
          }
        } finally {
          active--;
        }
      }
    }

    const n = Math.max(1, cfg.CONCURRENCY);
    await Promise.all(Array.from({ length: n }, loop));
    if (failure) { state.aborted = true; throw failure; }
    return { tiles: done, bytes };
  }

  g.CMOverpass = { download, buildQuery, classify, ingest, buildHighwayLookup };
})(self);

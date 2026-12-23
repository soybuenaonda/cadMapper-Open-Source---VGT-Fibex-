/*
 * Web Worker: descarga (Overpass) + proyección UTM + geometría + escritura DXF,
 * todo fuera del hilo principal para que la interfaz nunca se congele.
 *
 * Mensajes entrantes:  { type: 'start', bbox: {s,w,n,e}, settings }
 * Mensajes salientes:  progress | log | done | error
 */
importScripts(
  '../../vendor/clipper.js',
  '../shared/config.js',
  '../shared/geo.js',
  'dxf.js',
  'geometry.js',
  'overpass.js',
  'builder.js'
);

(function () {
  'use strict';
  let busy = false;

  const post = m => self.postMessage(m);
  const log = (msg, level) => post({ type: 'log', msg, level: level || 'info' });

  self.onmessage = async ev => {
    const m = ev.data || {};
    if (m.type !== 'start' || busy) return;
    busy = true;
    try {
      await run(m.bbox, m.settings);
    } catch (e) {
      post({ type: 'error', msg: (e && e.message) || String(e) });
    } finally {
      busy = false;
    }
  };

  async function run(bbox, s) {
    const t0 = Date.now();
    const maxW = Math.max(...Object.values(s.widths || { a: 20 }).map(Number));
    const frame = self.CMGeo.computeFrame(bbox, s.roadMode === 'outline' ? maxW + 30 : 30);
    log('Proyección: ' + frame.proj.label + ' (EPSG:' + frame.proj.epsg + '). Área: ' +
      (frame.width / 1000).toFixed(2) + ' × ' + (frame.height / 1000).toFixed(2) + ' km.');

    const feats = new Map();
    const dl = await self.CMOverpass.download(frame.fetchBox, s, frame.proj, feats, {
      progress: (f, msg) => post({ type: 'progress', pct: f * 80, msg }),
      log
    });
    log('Descarga completa: ' + dl.tiles + ' bloque(s), ' + (dl.bytes / 1048576).toFixed(1) + ' MB, ' +
      feats.size.toLocaleString('es') + ' elementos OSM.');

    const res = self.CMBuilder.build(feats, frame, s, {
      progress: (f, msg) => post({ type: 'progress', pct: 80 + f * 20, msg }),
      log
    });

    log('DXF generado en ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s: ' +
      res.stats.entities.toLocaleString('es') + ' entidades.');

    post({
      type: 'done',
      blob: res.blob,
      stats: res.stats,
      meta: {
        epsg: frame.proj.epsg,
        projLabel: frame.proj.label,
        zone: frame.proj.zone,
        south: frame.proj.south,
        width: frame.width,
        height: frame.height,
        rect: frame.rect,
        origin: res.origin,
        local: s.origin !== 'utm'
      }
    });
  }
})();

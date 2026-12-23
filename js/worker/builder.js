/*
 * Construcción del DXF a partir de las entidades OSM proyectadas.
 * Se expone como `self.CMBuilder`.
 */
(function (g) {
  'use strict';

  const AREA_LAYER = { building: 'EDIFICACIONES', waterArea: 'AGUA', green: 'AREAS_VERDES', block: 'MANZANAS', landuse: 'USO_SUELO' };
  const LINE_LAYER = { waterLine: 'AGUA_CAUCES', rail: 'FERROCARRIL', boundary: 'LIMITES' };

  /** Coloca nombres de calles orientados según la vía, evitando repeticiones cercanas. */
  function placeLabels(W, layer, labels, h) {
    const G = g.CMGeom;
    labels.sort((a, b) => b.len - a.len);
    const spacing = Math.max(150, h * 40);
    const placed = new Map();
    let count = 0;
    for (const L of labels) {
      const estW = L.name.length * h * 0.8;
      if (L.len < estW * 0.6) continue;
      const k = L.len > spacing * 1.5 ? Math.floor(L.len / spacing) : 1;
      for (let j = 0; j < k; j++) {
        const d = L.len * (j + 0.5) / k;
        const p = G.pointAt(L.p, d);
        let list = placed.get(L.name);
        if (list) {
          let near = false;
          for (let i = 0; i < list.length; i += 2) {
            if (Math.hypot(list[i] - p[0], list[i + 1] - p[1]) < spacing * 0.8) { near = true; break; }
          }
          if (near) continue;
        } else {
          list = [];
          placed.set(L.name, list);
        }
        // Dirección suavizada a lo largo del ancho estimado del texto.
        const half = Math.min(estW / 2, L.len / 2);
        const a = G.pointAt(L.p, Math.max(0, d - half));
        const b = G.pointAt(L.p, Math.min(L.len, d + half));
        let ang = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
        if (ang > 90) ang -= 180;
        else if (ang <= -90) ang += 180;
        W.text(layer, p[0], p[1], h, ang, L.name);
        list.push(p[0], p[1]);
        count++;
      }
    }
    return count;
  }

  function build(feats, frame, s, cb) {
    const { LAYERS, ROAD_CLASSES, ROAD_ORDER } = g.CMConfig;
    const G = g.CMGeom;
    const rect = frame.rect;
    const local = s.origin !== 'utm';
    const ox = local ? rect.minx : 0, oy = local ? rect.miny : 0;
    const W = new g.CMDxf.Writer({ ox, oy });
    const layer = name => W.addLayer(name, LAYERS[name].color);

    const outline = s.roadMode === 'outline';
    const widths = s.widths || {};
    const maxW = Math.max(1, ...ROAD_ORDER.map(k => +widths[k] || 0));
    const rectExp = { minx: rect.minx - maxW, miny: rect.miny - maxW, maxx: rect.maxx + maxW, maxy: rect.maxy + maxW };
    const outlineInput = { highway: [], major: [], minor: [], path: [] };
    const labels = [];

    const total = feats.size || 1;
    let i = 0;
    for (const f of feats.values()) {
      for (const k of f.kinds) {
        if (k === 'road') {
          const draw = !!s.roads[f.cls];
          const ly = draw && !outline ? layer(ROAD_CLASSES[f.cls].layer) : null;
          const lines = (f.lines || []).concat(f.rings || []);
          for (const c of lines) {
            const pcs = G.clipPolyline(c, rect);
            if (draw) {
              if (outline) { for (const p of G.clipPolyline(c, rectExp)) outlineInput[f.cls].push(p); }
              else for (const p of pcs) W.polyline(ly, p, false);
            }
            if (s.names && f.name) for (const p of pcs) labels.push({ name: f.name, p, len: G.polyLength(p) });
          }
        } else if (AREA_LAYER[k]) {
          const ly = layer(AREA_LAYER[k]);
          if (f.rings) for (const c of f.rings) for (const r of G.clipRing(c, rect)) W.polyline(ly, r, true);
          if (f.lines) for (const c of f.lines) for (const p of G.clipPolyline(c, rect)) W.polyline(ly, p, false);
        } else if (LINE_LAYER[k]) {
          const ly = layer(LINE_LAYER[k]);
          const lines = (f.lines || []).concat(f.rings || []);
          for (const c of lines) for (const p of G.clipPolyline(c, rect)) W.polyline(ly, p, false);
        }
      }
      if ((++i & 2047) === 0) cb.progress(0.6 * i / total, 'Procesando geometría · ' + i.toLocaleString('es') + '/' + total.toLocaleString('es'));
    }
    feats.clear(); // liberar memoria

    if (outline) {
      cb.progress(0.62, 'Calculando contornos de vías (búfer + unión)…');
      const active = ROAD_ORDER.filter(k => s.roads[k] && outlineInput[k].length);
      if (s.mergeOutlines) {
        const rings = G.roadOutlines(active.map(k => ({ lines: outlineInput[k], width: +widths[k] })), rect);
        const ly = layer('VIAS_CONTORNO');
        for (const r of rings) W.polyline(ly, r, true);
      } else {
        active.forEach((k, idx) => {
          cb.progress(0.62 + 0.25 * idx / active.length, 'Contornos: ' + ROAD_CLASSES[k].label + '…');
          const rings = G.roadOutlines([{ lines: outlineInput[k], width: +widths[k] }], rect);
          const ly = layer(ROAD_CLASSES[k].layer);
          for (const r of rings) W.polyline(ly, r, true);
        });
      }
    }

    let nLabels = 0;
    if (s.names && labels.length) {
      cb.progress(0.9, 'Colocando nombres de calles…');
      nLabels = placeLabels(W, layer('NOMBRES_CALLES'), labels, Math.max(0.1, +s.textHeight || 4));
    }

    if (s.frame) {
      W.polyline(layer('MARCO'), [rect.minx, rect.miny, rect.maxx, rect.miny, rect.maxx, rect.maxy, rect.minx, rect.maxy], true);
    }

    cb.progress(0.96, 'Escribiendo archivo DXF…');
    const blob = W.toBlob();
    return {
      blob,
      stats: { layers: W.counts, entities: W.count, labels: nLabels, bytes: blob.size },
      origin: { x: ox, y: oy }
    };
  }

  g.CMBuilder = { build };
})(self);

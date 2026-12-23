/*
 * Geometría en coordenadas proyectadas (metros): recorte contra rectángulo, ensamblaje de anillos
 * de multipolígonos, búferes/uniones de vías con Clipper y utilidades de polilíneas.
 * Coordenadas como arrays planos [x0,y0,x1,y1,...]. Se expone como `self.CMGeom`.
 */
(function (g) {
  'use strict';

  const SCALE = 100; // Clipper trabaja con enteros: 1 unidad = 1 cm

  function bboxOf(c) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < c.length; i += 2) {
      const x = c[i], y = c[i + 1];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    return [x0, y0, x1, y1];
  }

  function relation(c, r) {
    const b = bboxOf(c);
    if (b[2] < r.minx || b[0] > r.maxx || b[3] < r.miny || b[1] > r.maxy) return 0;   // fuera
    if (b[0] >= r.minx && b[2] <= r.maxx && b[1] >= r.miny && b[3] <= r.maxy) return 2; // dentro
    return 1;                                                                           // cruza
  }

  /** Recorta una polilínea contra un rectángulo (Liang–Barsky). Devuelve lista de trozos. */
  function clipPolyline(c, r) {
    const n = c.length >> 1;
    if (n < 2) return [];
    const rel = relation(c, r);
    if (rel === 0) return [];
    if (rel === 2) return [c];
    const out = [];
    let cur = null;
    const minx = r.minx, miny = r.miny, maxx = r.maxx, maxy = r.maxy;
    for (let i = 0; i < n - 1; i++) {
      const x0 = c[2 * i], y0 = c[2 * i + 1], x1 = c[2 * i + 2], y1 = c[2 * i + 3];
      const dx = x1 - x0, dy = y1 - y0;
      let t0 = 0, t1 = 1, ok = true;
      for (let k = 0; k < 4 && ok; k++) {
        let p, q;
        if (k === 0) { p = -dx; q = x0 - minx; }
        else if (k === 1) { p = dx; q = maxx - x0; }
        else if (k === 2) { p = -dy; q = y0 - miny; }
        else { p = dy; q = maxy - y0; }
        if (p === 0) { if (q < 0) ok = false; }
        else {
          const t = q / p;
          if (p < 0) { if (t > t1) ok = false; else if (t > t0) t0 = t; }
          else { if (t < t0) ok = false; else if (t < t1) t1 = t; }
        }
      }
      if (!ok) { if (cur) { out.push(cur); cur = null; } continue; }
      if (!cur || t0 > 0) {
        if (cur) out.push(cur);
        cur = [x0 + t0 * dx, y0 + t0 * dy];
      }
      cur.push(x0 + t1 * dx, y0 + t1 * dy);
      if (t1 < 1) { out.push(cur); cur = null; }
    }
    if (cur) out.push(cur);
    return out.filter(p => p.length >= 4 && !(p.length === 4 && p[0] === p[2] && p[1] === p[3]));
  }

  // ------------------------------------------------------------------ Clipper helpers
  function toPath(c, ox, oy) {
    const n = c.length >> 1, p = new Array(n);
    for (let i = 0; i < n; i++) {
      p[i] = { X: Math.round((c[2 * i] - ox) * SCALE), Y: Math.round((c[2 * i + 1] - oy) * SCALE) };
    }
    return p;
  }

  function fromPath(p, ox, oy) {
    const c = new Array(p.length * 2);
    for (let i = 0; i < p.length; i++) {
      c[2 * i] = p[i].X / SCALE + ox;
      c[2 * i + 1] = p[i].Y / SCALE + oy;
    }
    return c;
  }

  function rectPath(r, ox, oy) {
    const x0 = Math.round((r.minx - ox) * SCALE), y0 = Math.round((r.miny - oy) * SCALE);
    const x1 = Math.round((r.maxx - ox) * SCALE), y1 = Math.round((r.maxy - oy) * SCALE);
    return [{ X: x0, Y: y0 }, { X: x1, Y: y0 }, { X: x1, Y: y1 }, { X: x0, Y: y1 }];
  }

  /** Recorta un anillo cerrado contra el rectángulo. Devuelve lista de anillos. */
  function clipRing(c, r) {
    if ((c.length >> 1) < 3) return [];
    const rel = relation(c, r);
    if (rel === 0) return [];
    if (rel === 2) return [c];
    const C = g.ClipperLib;
    const ox = r.minx, oy = r.miny;
    try {
      const cl = new C.Clipper();
      cl.AddPath(toPath(c, ox, oy), C.PolyType.ptSubject, true);
      cl.AddPath(rectPath(r, ox, oy), C.PolyType.ptClip, true);
      const sol = new C.Paths();
      cl.Execute(C.ClipType.ctIntersection, sol, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
      return sol.filter(p => p.length >= 3).map(p => fromPath(p, ox, oy));
    } catch (e) {
      return [];
    }
  }

  /**
   * Contornos de vías: búfer de los ejes (ancho total en metros) + unión, recortado al rectángulo.
   * groups: [{ lines: [coords...], width }]. Devuelve lista de anillos cerrados.
   */
  function roadOutlines(groups, r) {
    const C = g.ClipperLib;
    const ox = r.minx, oy = r.miny;
    const cl = new C.Clipper();
    let any = false;
    for (const grp of groups) {
      if (!grp.lines.length || !(grp.width > 0)) continue;
      const co = new C.ClipperOffset(2, 0.05 * SCALE); // tolerancia de arco 5 cm
      const paths = [];
      for (const l of grp.lines) {
        const p = toPath(l, ox, oy);
        if (p.length >= 2) paths.push(p);
      }
      co.AddPaths(paths, C.JoinType.jtRound, C.EndType.etOpenRound);
      const sol = new C.Paths();
      co.Execute(sol, (grp.width / 2) * SCALE);
      if (sol.length) { cl.AddPaths(sol, C.PolyType.ptSubject, true); any = true; }
    }
    if (!any) return [];
    cl.AddPath(rectPath(r, ox, oy), C.PolyType.ptClip, true);
    let res = new C.Paths();
    cl.Execute(C.ClipType.ctIntersection, res, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
    res = C.Clipper.CleanPolygons(res, 2); // elimina vértices casi colineales (< 2 cm)
    return res.filter(p => p.length >= 3).map(p => fromPath(p, ox, oy));
  }

  // ------------------------------------------------------------------ anillos de multipolígonos
  function reversePts(c) {
    const n = c.length, out = new Array(n);
    for (let i = 0; i < n; i += 2) { out[n - 2 - i] = c[i]; out[n - 1 - i] = c[i + 1]; }
    return out;
  }

  function isClosed(c) {
    const n = c.length;
    return n >= 8 && c[0] === c[n - 2] && c[1] === c[n - 1];
  }

  /** Une segmentos (miembros de una relación) en anillos cerrados. */
  function assembleRings(segs) {
    const rings = [], open = [], pool = [];
    for (const s of segs) {
      if (!s || s.length < 4) continue;
      if (isClosed(s)) rings.push(s);
      else pool.push(Array.from(s));
    }
    while (pool.length) {
      let cur = pool.pop();
      let changed = true;
      while (changed && !isClosed(cur)) {
        changed = false;
        const ex = cur[cur.length - 2], ey = cur[cur.length - 1], sx = cur[0], sy = cur[1];
        for (let i = 0; i < pool.length; i++) {
          const s = pool[i], m = s.length;
          if (s[0] === ex && s[1] === ey) cur = cur.concat(s.slice(2));
          else if (s[m - 2] === ex && s[m - 1] === ey) cur = cur.concat(reversePts(s).slice(2));
          else if (s[m - 2] === sx && s[m - 1] === sy) cur = s.concat(cur.slice(2));
          else if (s[0] === sx && s[1] === sy) cur = reversePts(s).concat(cur.slice(2));
          else continue;
          pool.splice(i, 1);
          changed = true;
          break;
        }
      }
      (isClosed(cur) ? rings : open).push(cur);
    }
    return { rings, open };
  }

  // ------------------------------------------------------------------ medidas sobre polilíneas
  function polyLength(c) {
    let L = 0;
    for (let i = 2; i < c.length; i += 2) L += Math.hypot(c[i] - c[i - 2], c[i + 1] - c[i - 1]);
    return L;
  }

  /** Punto a una distancia `d` a lo largo de la polilínea. */
  function pointAt(c, d) {
    if (d <= 0) return [c[0], c[1]];
    let acc = 0;
    for (let i = 2; i < c.length; i += 2) {
      const sl = Math.hypot(c[i] - c[i - 2], c[i + 1] - c[i - 1]);
      if (acc + sl >= d) {
        const t = sl > 0 ? (d - acc) / sl : 0;
        return [c[i - 2] + t * (c[i] - c[i - 2]), c[i - 1] + t * (c[i + 1] - c[i - 1])];
      }
      acc += sl;
    }
    return [c[c.length - 2], c[c.length - 1]];
  }

  g.CMGeom = { bboxOf, clipPolyline, clipRing, roadOutlines, assembleRings, polyLength, pointAt, isClosed };
})(self);

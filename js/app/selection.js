/*
 * Herramienta de selección rectangular para Leaflet (sin plugins):
 *  - Dibujar arrastrando (ratón, lápiz o táctil, vía Pointer Events).
 *  - Redimensionar con las 4 esquinas y los 4 lados; mover con el asa central o arrastrando el rectángulo.
 *  - Etiqueta flotante con el área en km² y dimensiones.
 * Se expone como `window.CMSelection`.
 */
(function (g) {
  'use strict';

  const STYLE = { color: '#4fd1c5', weight: 2, fillColor: '#4fd1c5', fillOpacity: 0.12, dashArray: '6 4' };

  class Selection {
    constructor(map, onChange) {
      this.map = map;
      this.onChange = onChange || function () {};
      this.bounds = null;
      this.rect = null;
      this.handles = {};
      this.label = null;
      this.drawing = false;
      this._start = null;
      this._temp = null;
      this._bindDraw();
    }

    // ------------------------------------------------------------ dibujo
    startDraw() {
      if (this.drawing) return;
      this.drawing = true;
      this.map.dragging.disable();
      this.map.boxZoom.disable();
      this.map.getContainer().classList.add('is-drawing');
      this.onChange(this.bounds, { drawing: true });
    }

    cancelDraw() {
      if (!this.drawing) return;
      this.drawing = false;
      this._start = null;
      if (this._temp) { this._temp.remove(); this._temp = null; }
      this.map.dragging.enable();
      this.map.boxZoom.enable();
      this.map.getContainer().classList.remove('is-drawing');
      this.onChange(this.bounds, { drawing: false });
    }

    _bindDraw() {
      const el = this.map.getContainer();
      el.addEventListener('pointerdown', e => {
        if (!this.drawing || (e.pointerType === 'mouse' && e.button !== 0)) return;
        if (e.target.closest && e.target.closest('.leaflet-control')) return;
        e.preventDefault();
        e.stopPropagation();
        this._start = this.map.mouseEventToLatLng(e);
        this._pointerId = e.pointerId;
        try { el.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
      }, true);

      el.addEventListener('pointermove', e => {
        if (!this.drawing || !this._start || e.pointerId !== this._pointerId) return;
        e.preventDefault();
        e.stopPropagation();
        const b = L.latLngBounds(this._start, this.map.mouseEventToLatLng(e));
        if (!this._temp) this._temp = L.rectangle(b, Object.assign({}, STYLE, { interactive: false })).addTo(this.map);
        else this._temp.setBounds(b);
      }, true);

      const finish = e => {
        if (!this.drawing || !this._start || e.pointerId !== this._pointerId) return;
        e.preventDefault();
        e.stopPropagation();
        const end = this.map.mouseEventToLatLng(e);
        const p0 = this.map.latLngToContainerPoint(this._start), p1 = this.map.latLngToContainerPoint(end);
        const b = L.latLngBounds(this._start, end);
        this._start = null;
        try { el.releasePointerCapture(e.pointerId); } catch (_) { /* noop */ }
        this.cancelDraw();
        if (Math.abs(p0.x - p1.x) > 6 && Math.abs(p0.y - p1.y) > 6) this.setBounds(b);
      };
      el.addEventListener('pointerup', finish, true);
      el.addEventListener('pointercancel', () => this.cancelDraw(), true);
    }

    // ------------------------------------------------------------ estado
    setBounds(b, opts) {
      b = L.latLngBounds(b);
      // Normalizar y limitar a rangos válidos
      const s = Math.max(-85, Math.min(b.getSouth(), b.getNorth()));
      const n = Math.min(85, Math.max(b.getSouth(), b.getNorth()));
      const w = Math.max(-180, b.getWest()), e = Math.min(180, b.getEast());
      if (!(n > s) || !(e > w)) return;
      this.bounds = L.latLngBounds([s, w], [n, e]);
      if (!this.rect) {
        this.rect = L.rectangle(this.bounds, STYLE).addTo(this.map);
        this._bindRectDrag();
        this._createHandles();
      } else {
        this.rect.setBounds(this.bounds);
      }
      this._updateHandles();
      if (opts && opts.fit) this.map.fitBounds(this.bounds, { padding: [40, 40] });
      this.onChange(this.bounds, {});
    }

    clear() {
      this.cancelDraw();
      if (this.rect) { this.rect.remove(); this.rect = null; }
      Object.values(this.handles).forEach(h => h.remove());
      this.handles = {};
      if (this.label) { this.label.remove(); this.label = null; }
      this.bounds = null;
      this.onChange(null, {});
    }

    // ------------------------------------------------------------ asas
    _icon(cls) {
      return L.divIcon({ className: 'sel-handle ' + cls, iconSize: cls === 'move' ? [26, 26] : [14, 14] });
    }

    _createHandles() {
      const names = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
      for (const k of names) {
        const m = L.marker([0, 0], { icon: this._icon('h-' + k), draggable: true, keyboard: false, zIndexOffset: 1000 }).addTo(this.map);
        m.on('drag', () => this._onHandleDrag(k, m.getLatLng()));
        m.on('dragend', () => this.onChange(this.bounds, {}));
        this.handles[k] = m;
      }
      const mv = L.marker([0, 0], { icon: this._icon('move'), draggable: true, keyboard: false, zIndexOffset: 1100, title: 'Mover selección' }).addTo(this.map);
      mv.on('dragstart', () => { this._moveStart = { ll: mv.getLatLng(), b: this.bounds }; });
      mv.on('drag', () => this._onMove(mv.getLatLng()));
      mv.on('dragend', () => this.onChange(this.bounds, {}));
      this.handles.move = mv;
      this.label = L.marker([0, 0], { icon: L.divIcon({ className: 'sel-label', html: '', iconSize: null }), interactive: false, keyboard: false }).addTo(this.map);
    }

    _bindRectDrag() {
      // Arrastrar el propio rectángulo para moverlo.
      this.rect.on('mousedown', ev => {
        if (this.drawing) return;
        const map = this.map;
        const start = ev.latlng, b0 = this.bounds;
        map.dragging.disable();
        const move = e => {
          const dLat = e.latlng.lat - start.lat, dLng = e.latlng.lng - start.lng;
          this._applyShift(b0, dLat, dLng, false);
        };
        const up = () => {
          map.off('mousemove', move);
          map.off('mouseup', up);
          document.removeEventListener('mouseup', up);
          map.dragging.enable();
          this.onChange(this.bounds, {});
        };
        map.on('mousemove', move);
        map.on('mouseup', up);
        document.addEventListener('mouseup', up);
      });
    }

    _applyShift(b0, dLat, dLng, notify) {
      const s = b0.getSouth() + dLat, n = b0.getNorth() + dLat;
      const w = b0.getWest() + dLng, e = b0.getEast() + dLng;
      this.bounds = L.latLngBounds([s, w], [n, e]);
      this.rect.setBounds(this.bounds);
      this._updateHandles();
      this.onChange(this.bounds, { live: !notify });
    }

    _onMove(ll) {
      const st = this._moveStart;
      if (!st) return;
      this._applyShift(st.b, ll.lat - st.ll.lat, ll.lng - st.ll.lng, false);
    }

    _onHandleDrag(k, ll) {
      let s = this.bounds.getSouth(), n = this.bounds.getNorth(), w = this.bounds.getWest(), e = this.bounds.getEast();
      if (k.includes('n')) n = ll.lat;
      if (k.includes('s')) s = ll.lat;
      if (k.includes('w')) w = ll.lng;
      if (k.includes('e')) e = ll.lng;
      this.bounds = L.latLngBounds([Math.min(s, n), Math.min(w, e)], [Math.max(s, n), Math.max(w, e)]);
      this.rect.setBounds(this.bounds);
      this._updateHandles(k);
      this.onChange(this.bounds, { live: true });
    }

    _updateHandles(skip) {
      const b = this.bounds;
      if (!b) return;
      const s = b.getSouth(), n = b.getNorth(), w = b.getWest(), e = b.getEast();
      const cy = (s + n) / 2, cx = (w + e) / 2;
      const pos = { nw: [n, w], n: [n, cx], ne: [n, e], e: [cy, e], se: [s, e], s: [s, cx], sw: [s, w], w: [cy, w], move: [cy, cx] };
      for (const k in this.handles) if (k !== skip) this.handles[k].setLatLng(pos[k]);
      if (this.label) {
        this.label.setLatLng([n, cx]);
        const area = g.CMGeo.bboxAreaKm2({ s, w, n, e });
        const d = g.CMGeo.bboxDimsKm({ s, w, n, e });
        const el = this.label.getElement();
        if (el) el.innerHTML = '<span>' + g.CMGeo.formatKm2(area) + ' km² · ' + g.CMGeo.formatLen(d[0]) + ' × ' + g.CMGeo.formatLen(d[1]) + '</span>';
      }
    }

    getBBox() {
      if (!this.bounds) return null;
      return { s: this.bounds.getSouth(), w: this.bounds.getWest(), n: this.bounds.getNorth(), e: this.bounds.getEast() };
    }
  }

  g.CMSelection = Selection;
})(window);

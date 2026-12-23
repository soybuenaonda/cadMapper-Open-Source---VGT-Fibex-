/*
 * Búsqueda de lugares con Nominatim (OSM) y entrada directa de coordenadas.
 * Respeta la política de uso de Nominatim: solo busca al enviar (sin autocompletado).
 * Se expone como `window.CMSearch`.
 */
(function (g) {
  'use strict';

  const COORD_RE = /^\s*(-?\d{1,2}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)\s*$/;

  function parseCoords(q) {
    const m = q.match(COORD_RE);
    if (!m) return null;
    const lat = parseFloat(m[1].replace(',', '.')), lon = parseFloat(m[2].replace(',', '.'));
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return [lat, lon];
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function init(opts) {
    const { map, form, input, list, onPick, toast } = opts;
    let marker = null;
    let lastQuery = 0;

    function showMarker(latlng) {
      if (marker) marker.remove();
      marker = L.circleMarker(latlng, { radius: 7, color: '#fff', weight: 2, fillColor: '#ff5a5f', fillOpacity: 1 }).addTo(map);
    }

    function hideList() { list.hidden = true; list.innerHTML = ''; }

    function pick(r) {
      hideList();
      if (r.bbox) map.fitBounds(r.bbox, { maxZoom: 17 });
      else map.setView(r.latlng, 16);
      showMarker(r.latlng);
      if (onPick) onPick(r);
    }

    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      const c = parseCoords(q);
      if (c) { pick({ latlng: c, name: q }); return; }

      const now = Date.now();
      if (now - lastQuery < 1100) await new Promise(r => setTimeout(r, 1100 - (now - lastQuery)));
      lastQuery = Date.now();

      list.hidden = false;
      list.innerHTML = '<li class="muted">Buscando…</li>';
      try {
        const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=7&addressdetails=0&accept-language=es&q=' + encodeURIComponent(q);
        const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (!data.length) { list.innerHTML = '<li class="muted">Sin resultados para «' + escapeHtml(q) + '»</li>'; return; }
        list.innerHTML = '';
        data.forEach(d => {
          const li = document.createElement('li');
          const parts = d.display_name.split(',');
          li.innerHTML = '<strong>' + escapeHtml(parts[0]) + '</strong><small>' + escapeHtml(parts.slice(1).join(',').trim()) + '</small>';
          li.tabIndex = 0;
          const bb = d.boundingbox ? [[+d.boundingbox[0], +d.boundingbox[2]], [+d.boundingbox[1], +d.boundingbox[3]]] : null;
          const r = { latlng: [+d.lat, +d.lon], bbox: bb, name: d.display_name };
          li.addEventListener('click', () => pick(r));
          li.addEventListener('keydown', e => { if (e.key === 'Enter') pick(r); });
          list.appendChild(li);
        });
        if (data.length === 1) pick({ latlng: [+data[0].lat, +data[0].lon], bbox: data[0].boundingbox ? [[+data[0].boundingbox[0], +data[0].boundingbox[2]], [+data[0].boundingbox[1], +data[0].boundingbox[3]]] : null, name: data[0].display_name });
      } catch (e) {
        list.innerHTML = '<li class="muted">Error de búsqueda: ' + escapeHtml(e.message) + '</li>';
        if (toast) toast('No se pudo contactar con Nominatim.', 'error');
      }
    });

    input.addEventListener('keydown', e => { if (e.key === 'Escape') hideList(); });
    document.addEventListener('click', e => { if (!form.contains(e.target) && !list.contains(e.target)) hideList(); });
  }

  g.CMSearch = { init, parseCoords };
})(window);

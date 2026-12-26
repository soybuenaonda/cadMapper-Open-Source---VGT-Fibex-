/*
 * Escritor DXF propio (AutoCAD 2000 / AC1015) con LWPOLYLINE y TEXT.
 * Genera la estructura mínima completa (HEADER, CLASSES, TABLES, BLOCKS, ENTITIES, OBJECTS)
 * para que AutoCAD, BricsCAD, QCAD, LibreCAD, Illustrator, etc. lo abran sin "recuperar".
 * Las entidades se acumulan en trozos de texto y el resultado final es un Blob (bajo consumo de memoria).
 * Se expone como `self.CMDxf`.
 */
(function (g) {
  'use strict';

  const CHUNK = 1 << 20; // ~1M caracteres por trozo

  function num(v) {
    let s = v.toFixed(3);
    if (s.indexOf('.') !== -1) {
      let end = s.length;
      while (s.charCodeAt(end - 1) === 48) end--;        // '0'
      if (s.charCodeAt(end - 1) === 46) end--;           // '.'
      s = s.substring(0, end);
    }
    return s === '-0' ? '0' : s;
  }

  /** Codifica texto para DXF R2000 (ANSI_1252): caracteres no ASCII como \U+XXXX. */
  function encodeText(str) {
    let out = '';
    for (const ch of String(str)) {
      const cp = ch.codePointAt(0);
      if (cp === 10 || cp === 13 || cp === 9) { out += ' '; continue; }
      if (cp < 32) continue;
      if (cp === 94) { out += '^ '; continue; }          // '^' es carácter de control en DXF
      if (cp < 127) { out += ch; continue; }
      if (cp > 0xFFFF) { out += '?'; continue; }
      out += '\\U+' + cp.toString(16).toUpperCase().padStart(4, '0');
    }
    return out;
  }

  function sanitizeLayer(name) {
    return String(name).replace(/[<>\/\\":;?*|=,`]/g, '_').substring(0, 255);
  }

  class Writer {
    constructor(opt) {
      opt = opt || {};
      this.ox = opt.ox || 0;
      this.oy = opt.oy || 0;
      this._h = 0x20;
      // Identificadores estructurales (deben existir antes de escribir entidades).
      this.hBlockRecordTable = this.nh();
      this.hMS = this.nh();
      this.hPS = this.nh();
      this.hRootDict = this.nh();
      this.hGroupDict = this.nh();
      this.hPlotStyleDict = this.nh();
      this.hPlaceholder = this.nh();
      this.layers = new Map();
      this.addLayer('0', 7);
      this.blocks = [];
      this._activeBlock = null;
      this.chunks = [];
      this.buf = '';
      this.count = 0;
      this.counts = {};
      this.minX = Infinity; this.minY = Infinity; this.maxX = -Infinity; this.maxY = -Infinity;
    }

    nh() { return (this._h++).toString(16).toUpperCase(); }

    addLayer(name, color) {
      name = sanitizeLayer(name);
      if (!this.layers.has(name)) this.layers.set(name, { color: color || 7, handle: this.nh() });
      return name;
    }

    /** Inicia la definición de un bloque reutilizable (base en 0,0). */
    beginBlock(name) {
      let clean = sanitizeLayer(String(name || 'BLOCK').replace(/\s+/g, '_'));
      if (!clean) clean = 'BLOCK';
      let unique = clean;
      let idx = 2;
      while (this.blocks.some(b => b.name === unique)) { unique = clean + '_' + (idx++); }
      const blk = {
        name: unique,
        handleRecord: this.nh(),
        handleBegin: this.nh(),
        handleEnd: this.nh(),
        buf: '',
        minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity
      };
      this.blocks.push(blk);
      this._activeBlock = blk;
      return unique;
    }

    /** Cierra la definición del bloque activo y vuelve al espacio modelo. */
    endBlock() {
      this._activeBlock = null;
    }

    _push(s, layer) {
      if (this._activeBlock) {
        this._activeBlock.buf += s;
      } else {
        this.buf += s;
        if (this.buf.length > CHUNK) { this.chunks.push(this.buf); this.buf = ''; }
      }
      this.count++;
      this.counts[layer] = (this.counts[layer] || 0) + 1;
    }

    _ext(x, y) {
      const t = this._activeBlock || this;
      if (x < t.minX) t.minX = x;
      if (x > t.maxX) t.maxX = x;
      if (y < t.minY) t.minY = y;
      if (y > t.maxY) t.maxY = y;
    }

    /** Polilínea ligera. `c` = array plano [x0,y0,x1,y1,...] en coordenadas de mundo (o bloque). */
    polyline(layer, c, closed) {
      let n = c.length >> 1;
      if (closed && n > 2 && c[0] === c[2 * n - 2] && c[1] === c[2 * n - 1]) n--; // el flag cierra
      if (n < 2 || (closed && n < 3)) return;
      const inBlk = !!this._activeBlock;
      const ox = inBlk ? 0 : this.ox, oy = inBlk ? 0 : this.oy;
      const owner = inBlk ? this._activeBlock.handleRecord : this.hMS;
      let s = '0\nLWPOLYLINE\n5\n' + this.nh() + '\n330\n' + owner +
        '\n100\nAcDbEntity\n8\n' + layer + '\n100\nAcDbPolyline\n90\n' + n +
        '\n70\n' + (closed ? 1 : 0) + '\n';
      for (let i = 0; i < n; i++) {
        const x = c[2 * i] - ox, y = c[2 * i + 1] - oy;
        this._ext(x, y);
        s += '10\n' + num(x) + '\n20\n' + num(y) + '\n';
      }
      this._push(s, layer);
    }

    /** Texto de una línea, centrado (medio-centro) en (x,y), rotación en grados. */
    text(layer, x, y, height, rotation, value) {
      const inBlk = !!this._activeBlock;
      const ox = inBlk ? 0 : this.ox, oy = inBlk ? 0 : this.oy;
      const owner = inBlk ? this._activeBlock.handleRecord : this.hMS;
      const X = num(x - ox), Y = num(y - oy);
      this._ext(x - ox, y - oy);
      const s = '0\nTEXT\n5\n' + this.nh() + '\n330\n' + owner +
        '\n100\nAcDbEntity\n8\n' + layer + '\n100\nAcDbText\n10\n' + X + '\n20\n' + Y + '\n30\n0\n40\n' +
        num(height) + '\n1\n' + encodeText(value) + '\n50\n' + num(rotation) + '\n7\nStandard\n72\n1\n11\n' +
        X + '\n21\n' + Y + '\n31\n0\n100\nAcDbText\n73\n2\n';
      this._push(s, layer);
    }

    /** Inserta una instancia de un bloque definido previamente en (x, y). */
    insert(layer, blockName, x, y, sx, sy, rotation) {
      sx = (sx == null || !isFinite(sx)) ? 1 : sx;
      sy = (sy == null || !isFinite(sy)) ? 1 : sy;
      rotation = rotation || 0;
      const inBlk = !!this._activeBlock;
      const ox = inBlk ? 0 : this.ox, oy = inBlk ? 0 : this.oy;
      const owner = inBlk ? this._activeBlock.handleRecord : this.hMS;
      const ix = x - ox, iy = y - oy;
      const s = '0\nINSERT\n5\n' + this.nh() + '\n330\n' + owner +
        '\n100\nAcDbEntity\n8\n' + layer + '\n100\nAcDbBlockReference\n2\n' + blockName +
        '\n10\n' + num(ix) + '\n20\n' + num(iy) + '\n30\n0\n41\n' + num(sx) + '\n42\n' + num(sy) +
        '\n43\n1\n50\n' + num(rotation) + '\n';
      const ref = this.blocks.find(b => b.name === blockName);
      if (ref && isFinite(ref.minX)) {
        this._ext(ix + ref.minX * sx, iy + ref.minY * sy);
        this._ext(ix + ref.maxX * sx, iy + ref.maxY * sy);
      } else {
        this._ext(ix, iy);
      }
      this._push(s, layer);
    }

    // ----------------------------------------------------------------- secciones
    _table(name, handle, records, count, extra) {
      return '0\nTABLE\n2\n' + name + '\n5\n' + handle + '\n330\n0\n100\nAcDbSymbolTable\n70\n' + count + '\n' +
        (extra || '') + records + '0\nENDTAB\n';
    }

    _tables() {
      const rec = (type, owner) => '0\n' + type + '\n5\n' + this.nh() + '\n330\n' + owner + '\n100\nAcDbSymbolTableRecord\n';
      let out = '0\nSECTION\n2\nTABLES\n';

      // VPORT (vista inicial centrada en el dibujo)
      const tVP = this.nh();
      const ext = this._extents();
      const cx = (ext[0] + ext[2]) / 2, cy = (ext[1] + ext[3]) / 2;
      const vh = Math.max(ext[3] - ext[1], (ext[2] - ext[0]) / 1.6, 1) * 1.05;
      const vport = rec('VPORT', tVP) + '100\nAcDbViewportTableRecord\n2\n*Active\n70\n0\n' +
        '10\n0\n20\n0\n11\n1\n21\n1\n12\n' + num(cx) + '\n22\n' + num(cy) + '\n13\n0\n23\n0\n14\n10\n24\n10\n' +
        '15\n10\n25\n10\n16\n0\n26\n0\n36\n1\n17\n0\n27\n0\n37\n0\n40\n' + num(vh) + '\n41\n1.6\n42\n50\n' +
        '43\n0\n44\n0\n50\n0\n51\n0\n71\n0\n72\n100\n73\n1\n74\n3\n75\n0\n76\n0\n77\n0\n78\n0\n' +
        '281\n0\n65\n1\n110\n0\n120\n0\n130\n0\n111\n1\n121\n0\n131\n0\n112\n0\n122\n1\n132\n0\n79\n0\n146\n0\n';
      out += this._table('VPORT', tVP, vport, 1);

      // LTYPE
      const tLT = this.nh();
      const lt = (name, desc) => rec('LTYPE', tLT) + '100\nAcDbLinetypeTableRecord\n2\n' + name +
        '\n70\n0\n3\n' + desc + '\n72\n65\n73\n0\n40\n0\n';
      out += this._table('LTYPE', tLT, lt('ByBlock', '') + lt('ByLayer', '') + lt('Continuous', 'Solid line'), 3);

      // LAYER
      const tLA = this.nh();
      let layers = '';
      for (const [name, L] of this.layers) {
        layers += '0\nLAYER\n5\n' + L.handle + '\n330\n' + tLA + '\n100\nAcDbSymbolTableRecord\n100\nAcDbLayerTableRecord\n' +
          '2\n' + name + '\n70\n0\n62\n' + L.color + '\n6\nContinuous\n370\n-3\n390\n' + this.hPlaceholder + '\n';
      }
      out += this._table('LAYER', tLA, layers, this.layers.size);

      // STYLE
      const tST = this.nh();
      const style = rec('STYLE', tST) + '100\nAcDbTextStyleTableRecord\n2\nStandard\n70\n0\n40\n0\n41\n1\n50\n0\n71\n0\n42\n2.5\n3\ntxt\n4\n\n';
      out += this._table('STYLE', tST, style, 1);

      // VIEW, UCS (vacías)
      out += this._table('VIEW', this.nh(), '', 0);
      out += this._table('UCS', this.nh(), '', 0);

      // APPID
      const tAP = this.nh();
      out += this._table('APPID', tAP, rec('APPID', tAP) + '100\nAcDbRegAppTableRecord\n2\nACAD\n70\n0\n', 1);

      // DIMSTYLE
      const tDS = this.nh();
      const hDS = this.nh();
      const dim = '0\nDIMSTYLE\n105\n' + hDS + '\n330\n' + tDS + '\n100\nAcDbSymbolTableRecord\n100\nAcDbDimStyleTableRecord\n2\nStandard\n70\n0\n';
      out += this._table('DIMSTYLE', tDS, dim, 1, '100\nAcDbDimStyleTable\n71\n1\n340\n' + hDS + '\n');

      // BLOCK_RECORD
      const br = (h, name) => '0\nBLOCK_RECORD\n5\n' + h + '\n330\n' + this.hBlockRecordTable +
        '\n100\nAcDbSymbolTableRecord\n100\nAcDbBlockTableRecord\n2\n' + name + '\n';
      let blockRecs = br(this.hMS, '*Model_Space') + br(this.hPS, '*Paper_Space');
      for (const b of this.blocks) blockRecs += br(b.handleRecord, b.name);
      out += this._table('BLOCK_RECORD', this.hBlockRecordTable, blockRecs, 2 + this.blocks.length);

      return out + '0\nENDSEC\n';
    }

    _blocks() {
      const blk = (owner, name, paper) =>
        '0\nBLOCK\n5\n' + this.nh() + '\n330\n' + owner + '\n100\nAcDbEntity\n' + (paper ? '67\n1\n' : '') +
        '8\n0\n100\nAcDbBlockBegin\n2\n' + name + '\n70\n0\n10\n0\n20\n0\n30\n0\n3\n' + name + '\n1\n\n' +
        '0\nENDBLK\n5\n' + this.nh() + '\n330\n' + owner + '\n100\nAcDbEntity\n' + (paper ? '67\n1\n' : '') +
        '8\n0\n100\nAcDbBlockEnd\n';
      let custom = '';
      for (const b of this.blocks) {
        custom +=
          '0\nBLOCK\n5\n' + b.handleBegin + '\n330\n' + b.handleRecord + '\n100\nAcDbEntity\n' +
          '8\n0\n100\nAcDbBlockBegin\n2\n' + b.name + '\n70\n0\n10\n0\n20\n0\n30\n0\n3\n' + b.name + '\n1\n\n' +
          b.buf +
          '0\nENDBLK\n5\n' + b.handleEnd + '\n330\n' + b.handleRecord + '\n100\nAcDbEntity\n' +
          '8\n0\n100\nAcDbBlockEnd\n';
      }
      return '0\nSECTION\n2\nBLOCKS\n' + blk(this.hMS, '*Model_Space', false) + blk(this.hPS, '*Paper_Space', true) + custom + '0\nENDSEC\n';
    }

    _objects() {
      return '0\nSECTION\n2\nOBJECTS\n' +
        '0\nDICTIONARY\n5\n' + this.hRootDict + '\n330\n0\n100\nAcDbDictionary\n281\n1\n' +
        '3\nACAD_GROUP\n350\n' + this.hGroupDict + '\n3\nACAD_PLOTSTYLENAME\n350\n' + this.hPlotStyleDict + '\n' +
        '0\nDICTIONARY\n5\n' + this.hGroupDict + '\n330\n' + this.hRootDict + '\n100\nAcDbDictionary\n281\n1\n' +
        '0\nACDBDICTIONARYWDFLT\n5\n' + this.hPlotStyleDict + '\n330\n' + this.hRootDict + '\n100\nAcDbDictionary\n281\n1\n' +
        '3\nNormal\n350\n' + this.hPlaceholder + '\n100\nAcDbDictionaryWithDefault\n340\n' + this.hPlaceholder + '\n' +
        '0\nACDBPLACEHOLDER\n5\n' + this.hPlaceholder + '\n330\n' + this.hPlotStyleDict + '\n' +
        '0\nENDSEC\n';
    }

    _extents() {
      if (!isFinite(this.minX)) return [0, 0, 100, 100];
      return [this.minX, this.minY, this.maxX, this.maxY];
    }

    _header(handseed) {
      const e = this._extents();
      const v = (name, code, val) => '9\n' + name + '\n' + code + '\n' + val + '\n';
      const p = (name, x, y) => '9\n' + name + '\n10\n' + num(x) + '\n20\n' + num(y) + '\n30\n0\n';
      return '0\nSECTION\n2\nHEADER\n' +
        v('$ACADVER', 1, 'AC1015') +
        v('$DWGCODEPAGE', 3, 'ANSI_1252') +
        p('$INSBASE', 0, 0) +
        p('$EXTMIN', e[0], e[1]) +
        p('$EXTMAX', e[2], e[3]) +
        '9\n$LIMMIN\n10\n' + num(e[0]) + '\n20\n' + num(e[1]) + '\n' +
        '9\n$LIMMAX\n10\n' + num(e[2]) + '\n20\n' + num(e[3]) + '\n' +
        v('$CLAYER', 8, '0') +
        v('$TEXTSTYLE', 7, 'Standard') +
        v('$LUNITS', 70, 2) +
        v('$LUPREC', 70, 3) +
        v('$INSUNITS', 70, 6) +       // 6 = metros
        v('$MEASUREMENT', 70, 1) +    // métrico
        v('$HANDSEED', 5, handseed) +
        '0\nENDSEC\n';
    }

    /** Ensambla el archivo completo como Blob. */
    toBlob() {
      if (this.buf) { this.chunks.push(this.buf); this.buf = ''; }
      const tables = this._tables();
      const blocks = this._blocks();
      const objects = this._objects();
      const header = this._header((this._h + 16).toString(16).toUpperCase());
      const head = header + '0\nSECTION\n2\nCLASSES\n0\nENDSEC\n' + tables + blocks + '0\nSECTION\n2\nENTITIES\n';
      const tail = '0\nENDSEC\n' + objects + '0\nEOF\n';
      const parts = [head].concat(this.chunks, [tail]);
      this.chunks = [];
      return new Blob(parts, { type: 'application/dxf' });
    }
  }

  g.CMDxf = { Writer, encodeText, num };
})(self);

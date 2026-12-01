/* Lecture des fichiers Excel 97-2003 (.xls) sans dépendance externe
   (conteneur OLE2/CFB + enregistrements BIFF), et des faux .xls au format HTML */
(function (global) {
  'use strict';

  const U = typeof module !== 'undefined' && module.exports ? require('./utils.js') : global.Utils;

  const utf16le = new TextDecoder('utf-16le');

  /* ---------- Décodeurs de chaînes ---------- */

  const cpCache = {};
  function cpDecoder(codepage) {
    if (cpCache[codepage]) return cpCache[codepage];
    let dec;
    try { dec = new TextDecoder('windows-' + codepage); }
    catch (e) { dec = new TextDecoder('utf-8'); }
    cpCache[codepage] = dec;
    return dec;
  }

  function decodeCp(bytes, codepage) {
    return cpDecoder(codepage).decode(bytes).replace(/\0+$/, '');
  }

  /* Lecture de chaînes à travers plusieurs enregistrements (SST + CONTINUE) */
  class ChunkReader {
    constructor(chunks) { this.chunks = chunks; this.ci = 0; this.pos = 0; }
    done() { return this.ci >= this.chunks.length; }
    left() { return this.done() ? 0 : this.chunks[this.ci].length - this.pos; }
    nextChunk() { this.ci++; this.pos = 0; }
    bytes(n) {
      const out = new Uint8Array(n);
      let o = 0;
      while (o < n) {
        if (this.done()) break;
        if (this.left() === 0) { this.nextChunk(); continue; }
        const take = Math.min(n - o, this.left());
        out.set(this.chunks[this.ci].subarray(this.pos, this.pos + take), o);
        this.pos += take;
        o += take;
      }
      return out;
    }
    u8() { return this.bytes(1)[0]; }
    u16() { const b = this.bytes(2); return b[0] | (b[1] << 8); }
    u32() { const b = this.bytes(4); return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] * 0x1000000)) >>> 0; }
  }

  /* Chaîne BIFF : [cch][flags][données], continue possible sur plusieurs enregistrements */
  function readBiString(reader, codepage) {
    const cch = reader.u16();
    if (cch === 0) { reader.u8(); return ''; }
    const flags = reader.u8();
    const rich = !!(flags & 0x08), ext = !!(flags & 0x04);
    let high = !!(flags & 0x01);
    const segments = [];
    let read = 0;
    while (read < cch && !reader.done()) {
      const per = high ? 2 : 1;
      const canChars = Math.min(cch - read, Math.floor(reader.left() / per));
      if (canChars > 0) {
        segments.push({ bytes: reader.bytes(canChars * per), high });
        read += canChars;
      }
      if (read < cch) {
        reader.nextChunk();
        if (reader.done()) break;
        high = !!(reader.u8() & 0x01);
      }
    }
    let str = '';
    for (const seg of segments) {
      str += seg.high ? utf16le.decode(seg.bytes) : decodeCp(seg.bytes, codepage);
    }
    if (rich) reader.bytes(reader.u16() * 4);
    if (ext) reader.bytes(reader.u32());
    return str;
  }

  /* ---------- Conteneur OLE2 / CFB ---------- */

  function readCFB(buffer) {
    const dv = new DataView(buffer);
    if (buffer.byteLength < 512 || dv.getUint32(0, true) !== 0xE011CFD0 || dv.getUint32(4, true) !== 0xE11AB1A1) {
      throw new Error('Ce fichier .xls est corrompu ou dans un format non reconnu');
    }
    const ssz = 1 << dv.getUint16(30, true);
    const dirStart = dv.getUint32(48, true);
    const miniCutoff = dv.getUint32(56, true);
    const miniFatStart = dv.getUint32(60, true);

    const sectorOff = s => 512 + s * ssz;

    const fatSectors = [];
    for (let i = 0; i < 109; i++) {
      const v = dv.getUint32(76 + i * 4, true);
      if (v < 0xFFFFFFFA) fatSectors.push(v);
    }
    let ds = dv.getUint32(68, true), guard = 0;
    while (ds !== 0xFFFFFFFE && ds !== 0xFFFFFFFF && ds < 0xFFFFFFFA && guard++ < 10000) {
      const base = sectorOff(ds);
      if (base + ssz > buffer.byteLength) break;
      for (let i = 0; i < ssz / 4 - 1; i++) {
        const v = dv.getUint32(base + i * 4, true);
        if (v < 0xFFFFFFFA) fatSectors.push(v);
      }
      ds = dv.getUint32(base + ssz - 4, true);
    }

    const fatBlocks = fatSectors.map(s => {
      const out = new Uint32Array(ssz / 4);
      for (let j = 0; j < ssz / 4; j++) out[j] = dv.getUint32(sectorOff(s) + j * 4, true);
      return out;
    });
    const perSector = ssz / 4;
    const fatAt = s => {
      const blk = Math.floor(s / perSector);
      const block = fatBlocks[blk];
      return block ? block[s - blk * perSector] : 0xFFFFFFFF;
    };

    const chain = start => {
      const out = [];
      let s = start, g = 0;
      while (s !== 0xFFFFFFFE && s !== 0xFFFFFFFF && s < 0xFFFFFFFA && g++ < 1e6) {
        out.push(s);
        s = fatAt(s);
      }
      return out;
    };

    const readChain = (start, size) => {
      const secs = chain(start);
      const u8 = new Uint8Array(secs.length * ssz);
      secs.forEach((s, i) => {
        const off = sectorOff(s);
        if (off + ssz > buffer.byteLength) return;
        u8.set(new Uint8Array(buffer, off, ssz), i * ssz);
      });
      return size != null ? u8.subarray(0, Math.min(size, u8.length)) : u8;
    };

    const dirData = readChain(dirStart, null);
    const ddv = new DataView(dirData.buffer, dirData.byteOffset, dirData.byteLength);
    const entries = [];
    for (let off = 0; off + 128 <= dirData.length; off += 128) {
      const nameLen = ddv.getUint16(off + 64, true);
      const name = nameLen >= 2
        ? utf16le.decode(dirData.subarray(off, off + nameLen - 2))
        : '';
      entries.push({
        name,
        type: ddv.getUint8(off + 66),
        start: ddv.getUint32(off + 116, true),
        size: ddv.getUint32(off + 120, true)
      });
    }

    const root = entries.find(e => e.type === 5);
    const miniFAT = (function () {
      if (miniFatStart === 0xFFFFFFFE || miniFatStart === 0xFFFFFFFF || miniFatStart >= 0xFFFFFFFA) return [];
      const data = readChain(miniFatStart, null);
      const out = [];
      for (let i = 0; i + 4 <= data.length; i += 4) {
        out.push((data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] * 0x1000000)) >>> 0);
      }
      return out;
    })();
    const miniStream = root ? readChain(root.start, null) : new Uint8Array(0);

    const readMini = (start, size) => {
      const out = new Uint8Array(size);
      let s = start, g = 0, o = 0;
      while (s !== 0xFFFFFFFE && s !== 0xFFFFFFFF && s < 0xFFFFFFFA && o < size && g++ < 1e6) {
        const from = s * 64;
        const take = Math.min(64, size - o);
        out.set(miniStream.subarray(from, from + take), o);
        o += take;
        s = miniFAT[s];
      }
      return out;
    };

    const streams = {};
    for (const e of entries) {
      if (e.type !== 2 || !e.name) continue;
      streams[e.name.toLowerCase()] = e.size < miniCutoff && e.size > 0
        ? readMini(e.start, e.size)
        : readChain(e.start, e.size);
    }
    return streams;
  }

  /* ---------- Enregistrements BIFF ---------- */

  function biffRecords(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const recs = [];
    let pos = 0;
    while (pos + 4 <= u8.length) {
      const id = dv.getUint16(pos, true);
      const len = dv.getUint16(pos + 2, true);
      if (pos + 4 + len > u8.length) break;
      recs.push({ id, data: u8.subarray(pos + 4, pos + 4 + len), pos });
      pos += 4 + len;
    }
    return recs;
  }

  const BUILTIN_DATE_FMTS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

  function isDateFormat(ifmt, customFmts) {
    if (BUILTIN_DATE_FMTS.has(ifmt)) return true;
    const code = customFmts.get(ifmt);
    if (!code) return false;
    const c = code.toLowerCase().replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    return /[ymdhs]/.test(c) && !/[#0]/.test(c);
  }

  function rkToNum(rk) {
    let num;
    if (rk & 0x02) {
      num = rk >> 2;
    } else {
      const buf = new ArrayBuffer(8);
      const rdv = new DataView(buf);
      rdv.setUint32(4, (rk & 0xFFFFFFFC) << 2);
      num = rdv.getFloat64(0);
    }
    if (rk & 0x01) num /= 100;
    return num;
  }

  function toArrayBuffer(buffer) {
    if (buffer instanceof ArrayBuffer) return buffer;
    if (ArrayBuffer.isView(buffer)) {
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    }
    return new Uint8Array(buffer).buffer;
  }

  function parseXls(buffer) {
    buffer = toArrayBuffer(buffer);
    const streams = readCFB(buffer);
    const wb = streams['workbook'] || streams['book'];
    if (!wb) throw new Error('Classeur introuvable dans le fichier .xls');
    const recs = biffRecords(wb);
    if (!recs.length || recs[0].id !== 0x0809) {
      throw new Error('Structure .xls non reconnue');
    }
    const first = new DataView(recs[0].data.buffer, recs[0].data.byteOffset, recs[0].data.byteLength);
    const biffVersion = first.getUint16(0, true);

    let codepage = 1252;
    const sheets = [];
    const boundsheets = [];
    const customFmts = new Map();
    const xfFmt = new Map();
    let xfCount = 0;
    let sst = [];
    let mode = 'globals';
    let cur = null;
    let lastFormula = null;

    const setCell = (row, col, value, ixfe) => {
      if (!cur || row > 1000000 || col > 16384 || col < 0 || row < 0) return;
      while (cur.rows.length <= row) cur.rows.push([]);
      const r = cur.rows[row];
      while (r.length <= col) r.push('');
      r[col] = value;
      if (ixfe != null) {
        while (cur.styles.length <= row) cur.styles.push([]);
        const st = cur.styles[row];
        while (st.length <= col) st.push(null);
        st[col] = ixfe;
      }
    };

    for (let i = 0; i < recs.length; i++) {
      const { id, data, pos } = recs[i];
      const d = new DataView(data.buffer, data.byteOffset, data.byteLength);

      if (id === 0x0809) {
        const dt = d.getUint16(2, true);
        if (dt === 0x0010) {
          mode = 'sheet';
          const bs = boundsheets.find(b => b.pos === pos);
          cur = { name: bs ? bs.name : 'Feuille ' + (sheets.length + 1), rows: [], styles: [] };
          sheets.push(cur);
          lastFormula = null;
        } else if (dt === 0x0005) {
          mode = 'globals';
        } else {
          mode = 'skip';
        }
        continue;
      }
      if (id === 0x000A) {
        mode = 'wait';
        cur = null;
        continue;
      }
      if (mode === 'skip' || mode === 'wait') continue;

      if (mode === 'globals') {
        switch (id) {
          case 0x0042:
            codepage = d.getUint16(0, true);
            break;
          case 0x0085: {
            const sheetPos = d.getUint32(0, true);
            const cch = data[6];
            const flags = data[7];
            const name = (flags & 0x01)
              ? utf16le.decode(data.subarray(8, 8 + cch * 2))
              : decodeCp(data.subarray(8, 8 + cch), codepage);
            boundsheets.push({ pos: sheetPos, name });
            break;
          }
          case 0x00E0:
            if (data.length >= 4) xfFmt.set(xfCount++, d.getUint16(2, true));
            break;
          case 0x041E: {
            const ifmt = d.getUint16(0, true);
            const cch = data[2];
            const flags = data[3];
            const code = (flags & 0x01)
              ? utf16le.decode(data.subarray(4, 4 + cch * 2))
              : decodeCp(data.subarray(4, 4 + cch), codepage);
            customFmts.set(ifmt, code);
            break;
          }
          case 0x00FC: {
            const chunks = [data];
            while (i + 1 < recs.length && recs[i + 1].id === 0x003C) {
              chunks.push(recs[++i].data);
            }
            const reader = new ChunkReader(chunks);
            reader.u32();
            const unique = reader.u32();
            sst = [];
            for (let k = 0; k < unique && !reader.done(); k++) {
              sst.push(readBiString(reader, codepage));
            }
            break;
          }
        }
        continue;
      }

      if (mode !== 'sheet' || !cur) continue;

      switch (id) {
        case 0x0203:
          setCell(d.getUint16(0, true), d.getUint16(2, true), d.getFloat64(6, true), d.getUint16(4, true));
          break;
        case 0x027E:
          setCell(d.getUint16(0, true), d.getUint16(2, true), rkToNum(d.getInt32(6, true)), d.getUint16(4, true));
          break;
        case 0x00BD: {
          const row = d.getUint16(0, true);
          const colFirst = d.getUint16(2, true);
          const n = Math.floor((data.length - 6) / 6);
          for (let k = 0; k < n; k++) {
            setCell(row, colFirst + k, rkToNum(d.getInt32(6 + k * 6, true)), d.getUint16(4 + k * 6, true));
          }
          break;
        }
        case 0x00FD: {
          const isst = d.getUint32(6, true);
          setCell(d.getUint16(0, true), d.getUint16(2, true), sst[isst] != null ? sst[isst] : '', d.getUint16(4, true));
          break;
        }
        case 0x0204: {
          const row = d.getUint16(0, true), col = d.getUint16(2, true), ixfe = d.getUint16(4, true);
          const cch = d.getUint16(6, true);
          if (biffVersion >= 0x0600) {
            const flags = data[8];
            const text = (flags & 0x01)
              ? utf16le.decode(data.subarray(9, 9 + cch * 2))
              : decodeCp(data.subarray(9, 9 + cch), codepage);
            setCell(row, col, text, ixfe);
          } else {
            setCell(row, col, decodeCp(data.subarray(8, 8 + cch), codepage), ixfe);
          }
          break;
        }
        case 0x00D6: {
          const cch = d.getUint16(6, true);
          const flags = data[8];
          const text = (flags & 0x01)
            ? utf16le.decode(data.subarray(9, 9 + cch * 2))
            : decodeCp(data.subarray(9, 9 + cch), codepage);
          setCell(d.getUint16(0, true), d.getUint16(2, true), text, d.getUint16(4, true));
          break;
        }
        case 0x0006: {
          const row = d.getUint16(0, true);
          const col = d.getUint16(2, true);
          const ixfe = d.getUint16(4, true);
          lastFormula = { row, col, ixfe };
          if (d.getUint16(6, true) === 0xFFFF && d.getUint16(8, true) === 0xFFFF) {
            const t = data[10];
            if (t === 1) setCell(row, col, data[12] === 1 ? 'VRAI' : 'FAUX', ixfe);
            else if (t !== 0) setCell(row, col, '', ixfe);
          } else {
            setCell(row, col, d.getFloat64(6, true), ixfe);
          }
          break;
        }
        case 0x0207: {
          if (!lastFormula) break;
          const reader = new ChunkReader([data]);
          const text = readBiString(reader, codepage);
          setCell(lastFormula.row, lastFormula.col, text, lastFormula.ixfe);
          lastFormula = null;
          break;
        }
      }
    }

    const out = sheets.map(s => ({
      name: s.name,
      rows: s.rows.map((row, ri) => row.map((v, ci) => {
        if (typeof v === 'number') {
          const ixfe = s.styles[ri] ? s.styles[ri][ci] : null;
          const ifmt = ixfe != null ? xfFmt.get(ixfe) : null;
          if (ifmt != null && isDateFormat(ifmt, customFmts)) {
            const iso = U.excelSerialToISO(v);
            if (iso != null) return iso;
          }
          return v;
        }
        return v;
      }))
    }));

    if (!out.length) throw new Error('Aucune feuille trouvée dans le fichier .xls');
    return out;
  }

  /* ---------- Faux .xls : table HTML ---------- */

  function decodeEntities(s) {
    return s.replace(/&nbsp;/g, ' ').replace(/&(amp|lt|gt|quot|apos|#x[0-9a-fA-F]+|#\d+);/g, (_, e) => {
      if (e === 'amp') return '&';
      if (e === 'lt') return '<';
      if (e === 'gt') return '>';
      if (e === 'quot') return '"';
      if (e === 'apos') return "'";
      if (e[1] === 'x' || e[1] === 'X') return String.fromCodePoint(parseInt(e.slice(2), 16));
      return String.fromCodePoint(parseInt(e.slice(1), 10));
    });
  }

  function parseHtmlTable(text) {
    const rows = [];
    const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let m;
    while ((m = trRe.exec(text))) {
      const cells = [];
      const tdRe = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
      let c;
      while ((c = tdRe.exec(m[1]))) {
        cells.push(decodeEntities(c[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim());
      }
      if (cells.length) rows.push(cells);
    }
    if (!rows.length) throw new Error('Aucune table trouvée dans ce fichier .xls (format HTML)');
    return [{ name: 'Feuille', rows }];
  }

  const api = { parseXls, parseHtmlTable };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.XlsReader = api;
})(typeof window !== 'undefined' ? window : globalThis);

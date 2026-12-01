/* Lecture des fichiers Excel .xlsx sans dépendance externe
   (zip via DecompressionStream + XML via DOMParser) */
(function (global) {
  'use strict';

  const td = new TextDecoder('utf-8');

  const U = typeof module !== 'undefined' && module.exports ? require('./utils.js') : global.Utils;

  async function inflateRaw(bytes) {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  /* Lit les entrées d'une archive zip (répertoire central) */
  async function readZip(buffer) {
    let u8;
    if (buffer instanceof ArrayBuffer) u8 = new Uint8Array(buffer);
    else if (ArrayBuffer.isView(buffer)) u8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    else u8 = new Uint8Array(buffer);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Archive zip invalide (fichier .xlsx corrompu ?)');
    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    const entries = {};
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      const method = dv.getUint16(off + 10, true);
      const csize = dv.getUint32(off + 20, true);
      const nameLen = dv.getUint16(off + 28, true);
      const extraLen = dv.getUint16(off + 30, true);
      const commLen = dv.getUint16(off + 32, true);
      const lho = dv.getUint32(off + 42, true);
      const name = td.decode(u8.subarray(off + 46, off + 46 + nameLen));
      entries[name] = { method, csize, lho };
      off += 46 + nameLen + extraLen + commLen;
    }
    const files = {};
    for (const [name, e] of Object.entries(entries)) {
      const p = e.lho;
      if (dv.getUint32(p, true) !== 0x04034b50) continue;
      const nameLen = dv.getUint16(p + 26, true);
      const extraLen = dv.getUint16(p + 28, true);
      const start = p + 30 + nameLen + extraLen;
      const data = u8.subarray(start, start + e.csize);
      files[name] = e.method === 0 ? data : await inflateRaw(data);
    }
    return files;
  }

  function xmlText(el, tag) {
    const n = el.getElementsByTagName(tag)[0];
    return n ? n.textContent : '';
  }

  function colToIndex(ref) {
    let c = 0;
    for (const ch of ref) {
      if (ch >= 'A' && ch <= 'Z') c = c * 26 + (ch.charCodeAt(0) - 64);
      else break;
    }
    return c - 1;
  }

  /* Détection des formats de date dans styles.xml */
  function getDateStyles(files) {
    const f = files['xl/styles.xml'];
    const out = new Set();
    if (!f) return out;
    const root = new DOMParser().parseFromString(td.decode(f), 'application/xml');
    const customDateIds = new Set();
    Array.from(root.getElementsByTagName('numFmt')).forEach(n => {
      const code = (n.getAttribute('formatCode') || '').toLowerCase()
        .replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
      if (/[ymdhs]/.test(code) && !/[#0]/.test(code)) {
        customDateIds.add(parseInt(n.getAttribute('numFmtId'), 10));
      }
    });
    const BUILTIN = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47]);
    const cellXfs = root.getElementsByTagName('cellXfs')[0];
    if (!cellXfs) return out;
    Array.from(cellXfs.getElementsByTagName('xf')).forEach((xf, idx) => {
      const id = parseInt(xf.getAttribute('numFmtId') || '0', 10);
      if (BUILTIN.has(id) || customDateIds.has(id)) out.add(idx);
    });
    return out;
  }

  function parseSharedStrings(files) {
    const f = files['xl/sharedStrings.xml'];
    if (!f) return [];
    const root = new DOMParser().parseFromString(td.decode(f), 'application/xml');
    return Array.from(root.getElementsByTagName('si')).map(si => {
      const parts = si.getElementsByTagName('t');
      let s = '';
      for (const t of parts) s += t.textContent;
      return s;
    });
  }

  /* Lit les noms de feuilles et leur fichier correspondant */
  function listSheets(files) {
    const wb = files['xl/workbook.xml'];
    if (!wb) return [];
    const root = new DOMParser().parseFromString(td.decode(wb), 'application/xml');
    const rels = files['xl/_rels/workbook.xml.rels'];
    const relMap = {};
    if (rels) {
      const rdoc = new DOMParser().parseFromString(td.decode(rels), 'application/xml');
      Array.from(rdoc.getElementsByTagName('Relationship')).forEach(r => {
        relMap[r.getAttribute('Id')] = (r.getAttribute('Target') || '').replace(/^\//, '');
      });
    }
    return Array.from(root.getElementsByTagName('sheet')).map((s, i) => {
      const rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      let target = relMap[rid] || ('worksheets/sheet' + (i + 1) + '.xml');
      if (!target.startsWith('xl/')) target = 'xl/' + target;
      return { name: s.getAttribute('name') || ('Feuille ' + (i + 1)), path: target };
    });
  }

  function parseSheet(xml, shared, dateStyles) {
    const root = new DOMParser().parseFromString(xml, 'application/xml');
    const rowsEl = root.getElementsByTagName('row');
    const rows = [];
    for (const rowEl of rowsEl) {
      const cells = [];
      for (const c of rowEl.getElementsByTagName('c')) {
        const ref = c.getAttribute('r') || '';
        const col = colToIndex(ref);
        const t = c.getAttribute('t');
        const styleId = parseInt(c.getAttribute('s') || '-1', 10);
        let value = '';
        if (t === 'inlineStr') {
          const is = c.getElementsByTagName('is')[0];
          if (is) for (const tn of is.getElementsByTagName('t')) value += tn.textContent;
        } else {
          const v = c.getElementsByTagName('v')[0];
          value = v ? v.textContent : '';
        }
        if (t === 's' && value !== '') value = shared[parseInt(value, 10)] ?? '';
        else if (t === 'b') value = value === '1' ? 'VRAI' : 'FAUX';
        else if (t !== 's' && t !== 'inlineStr' && t !== 'b' && value !== '') {
          const num = parseFloat(value);
          if (isFinite(num) && /^\-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(value.trim())) {
            const xf = dateStyles.has(styleId);
            if (xf) {
              const iso = U.excelSerialToISO(num);
              value = iso != null ? iso : value;
            } else value = num;
          }
        }
        cells[col] = value;
      }
      for (let i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = '';
      if (cells.some(v => v !== '')) rows.push(cells);
    }
    return rows;
  }

  async function parseXlsx(buffer) {
    const files = await readZip(buffer);
    const shared = parseSharedStrings(files);
    const dateStyles = getDateStyles(files);
    const sheets = listSheets(files).filter(s => files[s.path]);
    const result = [];
    for (const s of sheets) {
      result.push({ name: s.name, rows: parseSheet(td.decode(files[s.path]), shared, dateStyles) });
    }
    if (!result.length) throw new Error('Aucune feuille trouvée dans le fichier Excel');
    return result;
  }

  const api = { parseXlsx };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.XlsxReader = api;
})(typeof window !== 'undefined' ? window : globalThis);

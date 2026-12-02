/* Lecture du texte des PDF sans dépendance externe :
   - décompression des flux FlateDecode (zlib)
   - extraction des opérateurs de texte (Tj, TJ, ', ")
   - décodage via CMaps ToUnicode si présents, sinon Windows-1252
   - heuristiques d'extraction : client, date, montant HT */
(function (global) {
  'use strict';

  const U = typeof module !== 'undefined' && module.exports ? require('./utils.js') : global.Utils;

  const latin1 = new TextDecoder('windows-1252');
  const utf16be = new TextDecoder('utf-16be');

  /* Décompresse un flux zlib ; fallback deflate brut.
     Certains PDF ont un /Length approximatif : on retire les octets de fin
     (retours à la ligne avant « endstream ») tant que la décompression échoue. */
  async function inflateOnce(bytes, format) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function inflate(bytes) {
    let data = bytes;
    for (let trim = 0; trim <= 16; trim++) {
      for (const format of ['deflate', 'deflate-raw']) {
        try { return await inflateOnce(data, format); } catch (e) { /* essai suivant */ }
      }
      if (!data.length) return null;
      const last = data[data.length - 1];
      if (last !== 0x0A && last !== 0x0D && last !== 0x20 && last !== 0x09) return null;
      data = data.subarray(0, data.length - 1);
    }
    return null;
  }

  /* Découpe le fichier : [{ dict, data }] pour chaque flux */
  async function readStreams(buffer) {
    const u8 = new Uint8Array(buffer);
    const asLatin1 = latin1.decode(u8);
    const out = [];
    const re = /stream\r?\n/g;
    let m;
    while ((m = re.exec(asLatin1))) {
      const streamStart = m.index + m[0].length;
      const before = asLatin1.slice(Math.max(0, m.index - 600), m.index);
      if (!/>>\s*$/.test(before.trimEnd())) continue;
      const end = asLatin1.indexOf('endstream', streamStart);
      if (end < 0) continue;
      const dict = before.slice(before.lastIndexOf('<<'));
      const data = u8.subarray(streamStart, end);
      out.push({ dict, data });
      re.lastIndex = end + 9;
    }
    return out;
  }

  /* Parse une CMap ToUnicode : code(s) source → texte unicode */
  function parseCMap(text) {
    const map = new Map();
    const unescapeHex = h => {
      const bytes = [];
      for (let i = 0; i + 1 < h.length; i += 2) bytes.push(parseInt(h.substr(i, 2), 16));
      return bytes;
    };
    const bfchar = text.match(/beginbfchar([\s\S]*?)endbfchar/g) || [];
    for (const block of bfchar) {
      const re = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g;
      let m;
      while ((m = re.exec(block))) {
        const src = parseInt(m[1], 16);
        const dstBytes = unescapeHex(m[2]);
        map.set(src, dstBytes.length >= 2 ? utf16be.decode(new Uint8Array(dstBytes)) : latin1.decode(new Uint8Array(dstBytes)));
      }
    }
    const bfrange = text.match(/beginbfrange([\s\S]*?)endbfrange/g) || [];
    for (const block of bfrange) {
      const reArr = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([\s\S]*?)\]/g;
      let m;
      while ((m = reArr.exec(block))) {
        const start = parseInt(m[1], 16);
        const dsts = m[3].match(/<([0-9A-Fa-f]+)>/g) || [];
        dsts.forEach((d, i) => {
          const bytes = unescapeHex(d.slice(1, -1));
          map.set(start + i, bytes.length >= 2 ? utf16be.decode(new Uint8Array(bytes)) : latin1.decode(new Uint8Array(bytes)));
        });
      }
      const reLin = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
      while ((m = reLin.exec(block))) {
        const start = parseInt(m[1], 16), end = parseInt(m[2], 16);
        const base = unescapeHex(m[3]);
        if (end - start > 65535) continue;
        for (let c = start; c <= end; c++) {
          const be = new Uint8Array([...base.slice(0, -2), (c >> 8) & 0xFF, c & 0xFF]);
          map.set(c, utf16be.decode(be));
        }
      }
    }
    return map;
  }

  /* Décode une chaîne PDF (octets) en texte lisible */
  function decodeString(bytes, cmap) {
    if (cmap && cmap.size) {
      if (bytes.length % 2 === 0 && bytes.length > 0) {
        let out = '', hits = 0;
        for (let i = 0; i < bytes.length; i += 2) {
          const code = (bytes[i] << 8) | bytes[i + 1];
          if (cmap.has(code)) { out += cmap.get(code); hits++; }
          else out += '';
        }
        if (hits >= (bytes.length / 2) * 0.8 && hits > 0) return out;
      }
      let out1 = '', hits1 = 0;
      for (let i = 0; i < bytes.length; i++) {
        if (cmap.has(bytes[i])) { out1 += cmap.get(bytes[i]); hits1++; }
        else out1 += '';
      }
      if (hits1 >= bytes.length * 0.8 && hits1 > 0) return out1;
    }
    return latin1.decode(Uint8Array.from(bytes)).replace(/\0/g, '');
  }

  /* Extrait les opérateurs de texte d'un flux de contenu */
  function textFromContent(str, cmap) {
    let out = '';
    let pending = [];   // chaînes en attente (pour TJ)
    const flush = op => {
      if (op === 'Tj' || op === "'" || op === '"') {
        const last = pending[pending.length - 1];
        if (last && last.bytes) out += decodeString(last.bytes, cmap);
        pending = [];
        if (op === "'" || op === '"') out += '\n';
      } else if (op === 'TJ') {
        for (const t of pending) if (t.bytes) out += decodeString(t.bytes, cmap);
        pending = [];
      } else if (op === 'Td' || op === 'TD' || op === 'T*' || op === 'ET') {
        pending = [];
        out += '\n';
      } else {
        pending = [];
      }
    };

    let i = 0;
    while (i < str.length) {
      const c = str[i];
      if (c === '(') {
        const bytes = [];
        let depth = 1;
        i++;
        while (i < str.length && depth > 0) {
          const ch = str[i];
          if (ch === '\\') {
            const n = str[i + 1];
            if (n === 'n') { bytes.push(10); i += 2; }
            else if (n === 'r') { bytes.push(13); i += 2; }
            else if (n === 't') { bytes.push(9); i += 2; }
            else if (n === 'b' || n === 'f') { bytes.push(32); i += 2; }
            else if (n >= '0' && n <= '7') {
              const oct = str.substr(i + 1, 3).match(/^[0-7]{1,3}/)[0];
              bytes.push(parseInt(oct, 8) & 0xFF);
              i += 1 + oct.length;
            }
            else { bytes.push(str.charCodeAt(i + 1)); i += 2; }
          } else if (ch === '(') { depth++; bytes.push(40); i++; }
          else if (ch === ')') {
            depth--;
            if (depth > 0) bytes.push(41);
            i++;
          } else { bytes.push(str.charCodeAt(i) & 0xFF); i++; }
        }
        pending.push({ bytes });
        continue;
      }
      if (c === '<' && str[i + 1] !== '<') {
        const end = str.indexOf('>', i);
        if (end < 0) break;
        const hex = str.slice(i + 1, end).replace(/[^0-9A-Fa-f]/g, '');
        const bytes = [];
        for (let k = 0; k + 1 < hex.length; k += 2) bytes.push(parseInt(hex.substr(k, 2), 16));
        pending.push({ bytes });
        i = end + 1;
        continue;
      }
      if (c === '<') { i += 2; continue; }
      if (c === '[' || c === ']') { i++; continue; }
      if (c === '/' || c === '(') { i++; continue; }
      if (c === '%') {
        const nl = str.indexOf('\n', i);
        i = nl < 0 ? str.length : nl + 1;
        continue;
      }
      if (/\s/.test(c) || /[0-9+\-.]/.test(c)) { i++; continue; }
      /* opérateur : lettres */
      let op = '';
      while (i < str.length && /[A-Za-z'"*]/.test(str[i])) { op += str[i]; i++; }
      if (!op.length) { i++; continue; }
      if (op.length <= 2) flush(op);
      else pending = [];
    }
    return out;
  }

  /* Extraction du texte complet d'un PDF */
  async function extractText(buffer) {
    const streams = await readStreams(buffer);
    let cmap = null;
    const cmaps = [];
    const contents = [];
    for (const s of streams) {
      if (!/FlateDecode/.test(s.dict)) {
        const txt = latin1.decode(s.data);
        if (/beginbfchar|beginbfrange/.test(txt)) cmaps.push(parseCMap(txt));
        else if (/\bBT\b/.test(txt) && /Tj|TJ/.test(txt)) contents.push(txt);
        continue;
      }
      const inflated = await inflate(s.data);
      if (!inflated) continue;
      const txt = latin1.decode(inflated);
      if (/beginbfchar|beginbfrange/.test(txt)) cmaps.push(parseCMap(txt));
      else if (/\bBT\b/.test(txt) && /Tj|TJ/.test(txt)) contents.push(txt);
    }
    if (cmaps.length) {
      cmap = new Map();
      for (const c of cmaps) for (const [k, v] of c) if (!cmap.has(k)) cmap.set(k, v);
    }
    return contents.map(c => textFromContent(c, cmap)).join('\n');
  }

  /* ---------- Heuristiques facture ---------- */

  const NUM_RE = /\d{1,3}(?:[ \u00a0\u202f.]\d{3})+(?:[.,]\d{2})?|\d+(?:[.,]\d{2})?/g;

  function numbersAfter(text, from) {
    const slice = text.slice(from);
    const m = slice.match(NUM_RE);
    if (!m) return null;
    const n = U.parseNumber(m[0]);
    return n != null && n !== 0 ? n : null;
  }

  function extractInvoiceFields(text) {
    const norm = text.replace(/(\d)\s*["!]\s*(\d{3})/g, '$1 $2');
    const lines = norm.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    let client = '', date = null, montantHT = null;

    const DATE_RE = /(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/;
    function dateIn(str) {
      if (!str) return null;
      const m = str.match(DATE_RE);
      if (!m) return null;
      return U.parseDate(m[0]);
    }

    const dateLabelIdx = lines.findIndex(l =>
      /(^|\s)date\b\s*:?/i.test(l) && !/(échea|echea|livraison|validit|commande|naissance)/i.test(l));
    if (dateLabelIdx >= 0) {
      const l = lines[dateLabelIdx];
      const idx = l.search(/date\b\s*:?/i);
      date = dateIn(l.slice(idx + 4)) || dateIn(lines[dateLabelIdx + 1] || '');
    }
    if (!date) {
      for (const l of lines) {
        if (!/date/i.test(l)) continue;
        const d = dateIn(l);
        if (d) { date = d; break; }
      }
    }
    if (!date) {
      for (const l of lines) {
        const d = dateIn(l);
        if (d) { date = d; break; }
      }
    }

    function numberIn(str, requireCents) {
      if (!str) return null;
      const m = str.match(NUM_RE);
      if (!m) return null;
      if (requireCents && !/[.,]\d{2}/.test(m[0])) return null;
      const n = U.parseNumber(m[0]);
      return n != null && n !== 0 ? n : null;
    }

    const VALUE_SKIP = /ttc|tva|taux|%|sous\s*-?\s*total|devis|acompte|facture|r[ée]f[ée]rence|n[°o¡]|date|vers|page|iban|bic|rib|siret|capital|contact|email|t[ée]l/i;

    function pickAmount(match) {
      let found = null;
      for (let i = 0; i < lines.length; i++) {
        if (!match(lines[i])) continue;
        const idx = lines[i].search(/h\.?\s*t/i);
        const same = numberIn(lines[i].slice(idx + 2), true);
        if (same != null) { found = same; continue; }
        for (let j = 1; j <= 4 && i + j < lines.length; j++) {
          if (VALUE_SKIP.test(lines[i + j])) continue;
          const below = numberIn(lines[i + j], true);
          if (below != null) { found = below; break; }
        }
      }
      return found;
    }

    const amountMatches = [
      l => /total|acompte/i.test(l) && /h\.?\s*t/i.test(l) && !/ttc/i.test(l) && !/sous\s*-?\s*total/i.test(l),
      l => /montant|net|somme/i.test(l) && /h\.?\s*t/i.test(l) && !/ttc/i.test(l),
      l => /\bht\b/i.test(l) && !/ttc/i.test(l)
    ];
    for (const match of amountMatches) {
      montantHT = pickAmount(match);
      if (montantHT != null) break;
    }
    if (montantHT == null) {
      const DEC_RE = /\d{1,3}(?:[ \u00a0\u202f.]\d{3})+[.,]\d{2}|\d+[.,]\d{2}/g;
      const nums = [];
      for (const l of lines) {
        const re = new RegExp(DEC_RE.source, 'g');
        let m;
        while ((m = re.exec(l))) {
          const n = U.parseNumber(m[0]);
          if (n != null && n > 0) nums.push(n);
        }
      }
      for (let k = nums.length - 3; k >= 0; k--) {
        const ht = Math.max(nums[k], nums[k + 1]);
        const tva = Math.min(nums[k], nums[k + 1]);
        if (ht > 0 && Math.abs(ht + tva - nums[k + 2]) < 0.01) { montantHT = ht; break; }
      }
      if (montantHT == null && /t\.?\s*t\.?\s*c/i.test(norm)) {
        const ttc = nums.length ? Math.max(...nums) : 0;
        if (ttc > 0) {
          const rateM = norm.match(/tva[^%\n]{0,30}?(\d{1,2}(?:[.,]\d+)?)\s*%/i);
          const rate = rateM ? U.parseNumber(rateM[1]) : null;
          if (rate != null && rate > 0 && rate < 100) {
            const ht = Math.round(ttc / (1 + rate / 100) * 100) / 100;
            if (nums.some(n => Math.abs(n - ht) < 0.01)) montantHT = ht;
          }
          if (montantHT == null) {
            for (const b of nums) {
              const ht = Math.round((ttc - b) * 100) / 100;
              if (ht > b && nums.some(n => Math.abs(n - ht) < 0.01)) { montantHT = ht; break; }
            }
          }
        }
      }
    }
    if (montantHT == null) {
      let best = 0;
      const re = new RegExp(NUM_RE.source, 'g');
      let m;
      while ((m = re.exec(norm))) {
        const n = U.parseNumber(m[0]);
        if (n != null && n > best && n < 1e9) best = n;
      }
      montantHT = best > 0 ? best : null;
    }

    const CLIENT_RE = /(?:^|\s)(client|factur\w*\s+à|adress\w*\s+à|destinataire|doit)\s*:?\s*(.*)/i;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(CLIENT_RE);
      if (!m) continue;
      const rest = m[2].trim();
      if (rest.length >= 2) { client = rest.slice(0, 80); break; }
      const next = (lines[i + 1] || '').trim();
      if (next && !/facture|devis|avoir|page|siret|siren|tva|date|total|montant|iban|bic|rib|n[°o]\s/i.test(next)) {
        client = next.slice(0, 80);
        break;
      }
    }
    if (!client) {
      for (const l of lines.slice(0, 10)) {
        if (/facture|devis|avoir|page|siret|siren|tva|date|total|montant|iban|bic|rib/i.test(l)) continue;
        const letters = (l.match(/[A-Za-zÀ-ÿ]/g) || []).length;
        if (l.length >= 3 && letters / l.length > 0.6) { client = l.slice(0, 80); break; }
      }
    }

    return { client, date, montantHT };
  }

  const api = { extractText, extractInvoiceFields };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.PdfReader = api;
})(typeof window !== 'undefined' ? window : globalThis);

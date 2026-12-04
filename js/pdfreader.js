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
      let om = null, omM;
      const reObj = /(\d+)\s+0\s+obj/g;
      while ((omM = reObj.exec(before))) om = omM;
      out.push({ dict, data, objNum: om ? parseInt(om[1], 10) : null });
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
      /* Une entrée est soit <lo> <hi> [<d1> <d2> ...] (tableau),
         soit <lo> <hi> <dst> (plage linéaire). Il faut distinguer les deux
         en une seule passe : sinon les destinations du tableau sont
         réinterprétées comme des plages linéaires et corrompent la CMap. */
      const reEntry = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g;
      let m;
      while ((m = reEntry.exec(block))) {
        const start = parseInt(m[1], 16), end = parseInt(m[2], 16);
        if (m[3][0] === '[') {
          const dsts = m[5].match(/<([0-9A-Fa-f]+)>/g) || [];
          dsts.forEach((d, i) => {
            const bytes = unescapeHex(d.slice(1, -1));
            map.set(start + i, bytes.length >= 2 ? utf16be.decode(new Uint8Array(bytes)) : latin1.decode(new Uint8Array(bytes)));
          });
        } else {
          const width = m[4].length;
          const base = parseInt(m[4], 16);
          if (end - start > 65535) continue;
          for (let c = start; c <= end; c++) {
            const hex = (base + (c - start)).toString(16).padStart(width, '0');
            const be = new Uint8Array(unescapeHex(hex));
            map.set(c, utf16be.decode(be));
          }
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

  /* Associe chaque nom de police (ressources /Font) à sa CMap ToUnicode :
     nom de police → n° objet de la police → n° objet du flux ToUnicode → CMap */
  function buildFontCmaps(raw, cmapsByObj) {
    const fontCmaps = new Map();
    if (!cmapsByObj.size) return fontCmaps;
    const objPos = [];
    const reObj = /(\d+)\s+0\s+obj/g;
    let m;
    while ((m = reObj.exec(raw))) objPos.push({ num: parseInt(m[1], 10), idx: m.index });
    const fontToUnicode = new Map();
    const reTU = /\/ToUnicode\s+(\d+)\s+0\s+R/g;
    while ((m = reTU.exec(raw))) {
      const tu = parseInt(m[1], 10);
      if (!cmapsByObj.has(tu)) continue;
      let last = null;
      for (const o of objPos) { if (o.idx < m.index) last = o; else break; }
      if (last) fontToUnicode.set(last.num, tu);
    }
    const reRef = /\/([^\s\/<>()\[\]]+)\s+(\d+)\s+0\s+R/g;
    const addRefs = dict => {
      let r;
      while ((r = reRef.exec(dict))) {
        const tu = fontToUnicode.get(parseInt(r[2], 10));
        if (tu != null && cmapsByObj.has(tu)) fontCmaps.set(r[1], cmapsByObj.get(tu));
      }
    };
    /* dictionnaire /Font inline : /Font << /F1 14 0 R ... >> */
    const reFont = /\/Font\s*<<([\s\S]*?)>>/g;
    while ((m = reFont.exec(raw))) addRefs(m[1]);
    /* dictionnaire des polices en objet indirect : /Font 12 0 R */
    const reFontRef = /\/Font\s+(\d+)\s+0\s+R/g;
    while ((m = reFontRef.exec(raw))) {
      const num = parseInt(m[1], 10);
      const pos = objPos.find(o => o.num === num && o.idx > m.index);
      if (!pos) continue;
      const dictStart = raw.indexOf('<<', pos.idx);
      const dictEnd = raw.indexOf('>>', dictStart);
      if (dictStart < 0 || dictEnd < 0) continue;
      addRefs(raw.slice(dictStart, dictEnd + 2));
    }
    return fontCmaps;
  }

  /* Extrait les opérateurs de texte d'un flux de contenu.
     cmapFor(nomPolice) donne la CMap propre à la police courante (opérateur Tf). */
  function textFromContent(str, cmap, cmapFor) {
    let out = '';
    let pending = [];   // chaînes en attente (pour TJ)
    let curFont = null;
    let lastName = null;
    const cmapNow = () => (cmapFor && cmapFor(curFont)) || cmap;
    const flush = op => {
      if (op === 'Tf') {
        curFont = lastName;
        pending = [];
      } else if (op === 'Tj' || op === "'" || op === '"') {
        const last = pending[pending.length - 1];
        if (last && last.bytes) out += decodeString(last.bytes, cmapNow());
        pending = [];
        if (op === "'" || op === '"') out += '\n';
      } else if (op === 'TJ') {
        for (const t of pending) if (t.bytes) out += decodeString(t.bytes, cmapNow());
        pending = [];
      } else if (op === 'Td' || op === 'TD' || op === 'T*' || op === 'ET') {
        pending = [];
        if (op === 'Td' || op === 'TD') {
          /* Déplacement : saut de ligne seulement si la composante
             verticale est non nulle. Un Td purement horizontal est le
             décalage vers le glyphe suivant (générateurs qui placent
             chaque glyphe séparément) : on reste sur la même ligne. */
          const ty = parseFloat(num1);
          if (!isFinite(ty) || ty !== 0) out += '\n';
        } else {
          out += '\n';
        }
      } else {
        pending = [];
      }
    };

    let i = 0;
    /* deux derniers nombres rencontrés : opérandes de Td/TD/Tm */
    let num1 = '', num2 = '';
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
      if (c === '/') {
        let j = i + 1, name = '';
        while (j < str.length && /[^\s\/<>()\[\]]/.test(str[j])) { name += str[j]; j++; }
        if (name) lastName = name;
        i = j;
        continue;
      }
      if (c === '%') {
        const nl = str.indexOf('\n', i);
        i = nl < 0 ? str.length : nl + 1;
        continue;
      }
      if (/\s/.test(c)) { i++; continue; }
      if (/[0-9+\-.]/.test(c)) {
        let tok = '';
        while (i < str.length && /[0-9+\-.]/.test(str[i])) { tok += str[i]; i++; }
        num2 = num1; num1 = tok;
        continue;
      }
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
    const raw = latin1.decode(new Uint8Array(buffer));
    const streams = await readStreams(buffer);
    let cmap = null;
    const cmaps = [];
    const cmapsByObj = new Map();
    const contents = [];
    for (const s of streams) {
      let txt = null;
      if (!/FlateDecode/.test(s.dict)) {
        txt = latin1.decode(s.data);
      } else {
        const inflated = await inflate(s.data);
        if (inflated) txt = latin1.decode(inflated);
      }
      if (!txt) continue;
      if (/beginbfchar|beginbfrange/.test(txt)) {
        const map = parseCMap(txt);
        cmaps.push(map);
        if (s.objNum != null) cmapsByObj.set(s.objNum, map);
      } else if (/\bBT\b/.test(txt) && /Tj|TJ/.test(txt)) {
        contents.push(txt);
      }
    }
    if (cmaps.length) {
      cmap = new Map();
      for (const c of cmaps) for (const [k, v] of c) if (!cmap.has(k)) cmap.set(k, v);
    }
    const fontCmaps = buildFontCmaps(raw, cmapsByObj);
    /* Si les CMaps par police sont identifiables, une police sans ToUnicode
       (encodage standard type MacRoman) doit rester en Windows-1252 : la CMap
       fusionnée ne doit servir de repli que quand aucune police n'est résolue. */
    const fallback = fontCmaps.size ? null : cmap;
    return contents.map(c => textFromContent(c, fallback, name => fontCmaps.get(name))).join('\n');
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
    /* Reconstruit les nombres coupés entre deux lignes :
       « 63 » + ligne espace fine + « 075,12 » → « 63 075,12 » */
    const norm = text.replace(/(\d)\s*["!\u00a0\u202f]\s*(\d{3})/g, '$1 $2');
    const lines = norm.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    let client = '', date = null, montantHT = null;

    const DATE_RE = /(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/;
    /* dates littérales : « 24 août 2026 », abrégées « 04 déc. 2026 » */
    const MONTH_RE = /(\d{1,2})(?:er)?\s+(janvier|janv\.?|f[eé]vrier|f[eé]vr\.?|mars|avril|avr\.?|mai|juin|juillet|juil\.?|ao[uû]t|septembre|sept\.?|octobre|oct\.?|novembre|nov\.?|d[eé]cembre|d[eé]c\.?)\s+(\d{4})/i;
    const MONTHS = { janvier: 1, janv: 1, fevrier: 2, 'février': 2, fevr: 2, 'févr': 2, mars: 3, avril: 4, avr: 4, mai: 5, juin: 6, juillet: 7, juil: 7, 'août': 8, aout: 8, septembre: 9, sept: 9, octobre: 10, oct: 10, novembre: 11, nov: 11, decembre: 12, 'décembre': 12, dec: 12, 'déc': 12 };
    function dateIn(str) {
      if (!str) return null;
      const mm = str.match(MONTH_RE);
      if (mm) {
        const d = parseInt(mm[1], 10), mo = MONTHS[mm[2].toLowerCase().replace(/\.$/, '')], y = parseInt(mm[3], 10);
        if (mo && d >= 1 && d <= 31) return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      }
      const m = str.match(DATE_RE);
      if (!m) return null;
      /* numéro de facture du type F-2026-08-95 : pas une date */
      const at = m.index;
      if (at > 1 && str[at - 1] === '-' && /[A-Za-z]/.test(str[at - 2])) return null;
      return U.parseDate(m[0]);
    }

    const dateLabelIdx = lines.findIndex(l =>
      /(^|\s)date\b\s*:?/i.test(l) && !/(échea|echea|livraison|validit|commande|naissance)/i.test(l));
    if (dateLabelIdx >= 0) {
      const l = lines[dateLabelIdx];
      const idx = l.search(/date\b\s*:?/i);
      /* certains PDF mélangés placent la valeur au-dessus du libellé */
      date = dateIn(l.slice(idx + 4)) || dateIn(lines[dateLabelIdx + 1] || '') || dateIn(lines[dateLabelIdx - 1] || '');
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
        if (/devis|r[\u00e9e]f[\u00e9e]rence|acompte|facture\s*n/i.test(l)) continue;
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

    /* Les libellés « TOTAL EN € H.T. » sont parfois éclatés sur 2-3 lignes :
       on teste aussi les lignes jointes (la recherche de valeur reprend après le groupe).
       Renvoie aussi s'il existe des libellés correspondants (any), pour éviter
       de tomber sur un en-tête de colonne « Montant HT » quand les libellés
       TOTAL/ACOMPTE existent mais que leur valeur est hors de portée. */
    function pickAmount(match) {
      let found = null, any = false;
      for (let i = 0; i < lines.length; i++) {
        for (let len = 1; len <= 3 && i + len <= lines.length; len++) {
          const text = len === 1 ? lines[i] : lines.slice(i, i + len).join(' ');
          if (!match(text)) continue;
          any = true;
          const idx = text.search(/h\.?\s*t/i);
          const same = idx >= 0 ? numberIn(text.slice(idx + 2), true) : null;
          if (same != null) { found = same; continue; }
          for (let j = i + len; j < i + len + 4 && j < lines.length; j++) {
            if (VALUE_SKIP.test(lines[j])) continue;
            const below = numberIn(lines[j], true);
            if (below != null) { found = below; break; }
          }
        }
      }
      return { found, any };
    }

    const amountMatches = [
      l => /total|acompte/i.test(l) && /h\.?\s*t/i.test(l) && !/ttc/i.test(l) && !/sous\s*-?\s*total/i.test(l),
      l => /montant|net|somme/i.test(l) && /h\.?\s*t/i.test(l) && !/ttc/i.test(l),
      l => /\bht\b/i.test(l) && !/ttc/i.test(l)
    ];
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
    function tripleHT() {
      for (let k = nums.length - 3; k >= 0; k--) {
        const ht = Math.max(nums[k], nums[k + 1]);
        const tva = Math.min(nums[k], nums[k + 1]);
        if (ht > 0 && Math.abs(ht + tva - nums[k + 2]) < 0.01) return ht;
      }
      return null;
    }
    const primary = pickAmount(amountMatches[0]);
    montantHT = primary.found;
    if (montantHT == null && !primary.any) {
      for (const match of amountMatches.slice(1)) {
        montantHT = pickAmount(match).found;
        if (montantHT != null) break;
      }
    }
    const tri = tripleHT();
    if (montantHT != null && tri != null && Math.abs(tri - montantHT) > 0.01) {
      const occ = nums.filter(n => Math.abs(n - tri) < 0.01).length;
      if (occ >= 2) montantHT = tri;
    }
    if (montantHT == null) {
      montantHT = tri;
    }
    if (montantHT == null) {
      if (/t\.?\s*t\.?\s*c/i.test(norm)) {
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

    const CLIENT_RE = /(?:^|\s)(client|factur\w*\s+à|adress\w*\s+à|destination\s+de|destinataire|doit)\s*:?\s*(.*)/i;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(CLIENT_RE);
      if (!m) continue;
      const rest = m[2].trim();
      /* « Client ou Cliente » : libellé de modèle, pas un nom */
      if (rest.length >= 2 && !/^ou\s/i.test(rest)) { client = rest.slice(0, 80); break; }
      const next = (lines[i + 1] || '').trim();
      if (next && !/facture|devis|avoir|page|siret|siren|tva|date|total|montant|iban|bic|rib|n[°o]\s/i.test(next)) {
        client = next.slice(0, 80);
        break;
      }
    }
    if (!client) {
      for (const l of lines.slice(0, 10)) {
        if (/facture|devis|avoir|page|siret|siren|tva|date|total|montant|iban|bic|rib|num[ée]ro/i.test(l)) continue;
        const letters = (l.match(/[A-Za-zÀ-ÿ]/g) || []).length;
        if (l.length >= 3 && letters / l.length > 0.6) { client = l.slice(0, 80); break; }
      }
    }

    return { client, date, montantHT };
  }

  const api = { extractText, extractInvoiceFields, _debug: { parseCMap, decodeString, buildFontCmaps, textFromContent } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.PdfReader = api;
})(typeof window !== 'undefined' ? window : globalThis);

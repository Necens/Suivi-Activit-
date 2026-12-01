/* Utilitaires : dates, nombres, CSV */
(function (global) {
  'use strict';

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function todayISO() {
    const d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  /* Convertit un numéro série Excel en 'YYYY-MM-DD' */
  function excelSerialToISO(serial) {
    const n = Number(serial);
    if (!isFinite(n) || n < 1 || n > 200000) return null;
    const base = n >= 61 ? Date.UTC(1899, 11, 30) : Date.UTC(1899, 11, 31);
    const ms = base + Math.round(n) * 86400000;
    const d = new Date(ms);
    if (isNaN(d)) return null;
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  /* Analyse une valeur date : renvoie 'YYYY-MM-DD' ou null */
  function parseDate(value) {
    if (value == null) return null;
    if (value instanceof Date && !isNaN(value)) {
      return value.getFullYear() + '-' + pad2(value.getMonth() + 1) + '-' + pad2(value.getDate());
    }
    let s = String(value).trim();
    if (!s) return null;
    if (/^\d+(\.\d+)?$/.test(s)) return excelSerialToISO(parseFloat(s));
    s = s.replace(/[T ].*$/, '');
    let m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/);
    if (m) {
      const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
      return isNaN(d) ? null : m[1] + '-' + pad2(+m[2]) + '-' + pad2(+m[3]);
    }
    m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2}|\d{4})$/);
    if (m) {
      let y = +m[3];
      if (y < 100) y += y < 50 ? 2000 : 1900;
      const d = new Date(Date.UTC(y, +m[2] - 1, +m[1]));
      if (isNaN(d) || d.getUTCDate() !== +m[1]) return null;
      return y + '-' + pad2(+m[2]) + '-' + pad2(+m[1]);
    }
    return parseFrenchTextDate(s);
  }

  /* « 15 janvier 2025 », « 15 janv. 25 », « janvier 2025 » */
  const FR_MONTHS = {
    jan: 1, janv: 1, january: 1,
    fev: 2, fevr: 2, fevrier: 2, feb: 2,
    mar: 3, mars: 3, march: 3,
    avr: 4, avril: 4, apr: 4,
    mai: 5, may: 5,
    juin: 6, jun: 6, june: 6,
    juil: 7, juill: 7, jul: 7, july: 7,
    aou: 8, août: 8, aug: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, octobre: 10, october: 10,
    nov: 11, novembre: 11, november: 11,
    dec: 12, decembre: 12, december: 12
  };

  function parseFrenchTextDate(s) {
    const clean = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^le\s+/, '').replace(/\s+/g, ' ').trim();
    let m = clean.match(/^(\d{1,2}) ([a-z]+)\.? (\d{2,4})$/);
    if (m && FR_MONTHS[m[2]]) {
      let y = +m[3];
      if (y < 100) y += y < 50 ? 2000 : 1900;
      return y + '-' + pad2(FR_MONTHS[m[2]]) + '-' + pad2(+m[1]);
    }
    m = clean.match(/^([a-z]+)\.? (\d{4})$/);
    if (m && FR_MONTHS[m[1]]) return m[2] + '-' + pad2(FR_MONTHS[m[1]]) + '-01';
    return null;
  }

  /* Analyse un montant au format français ou international */
  function parseNumber(value) {
    if (value == null || value === '') return null;
    if (typeof value === 'number') return isFinite(value) ? value : null;
    let s = String(value).trim();
    if (!s) return null;
    s = s.replace(/[\u00a0\s'’]/g, '').replace(/[€$]/g, '').replace(/(EUR|eur)/g, '');
    const neg = /^\(.*\)$/.test(s) || s.startsWith('-');
    s = s.replace(/[()-]/g, '');
    const hasComma = s.includes(','), hasDot = s.includes('.');
    if (hasComma && hasDot) {
      s = s.lastIndexOf(',') > s.lastIndexOf('.')
        ? s.replace(/\./g, '').replace(',', '.')
        : s.replace(/,/g, '');
    } else if (hasComma) {
      const parts = s.split(',');
      s = parts.length === 2 && parts[1].length !== 3 ? s.replace(',', '.')
        : parts.length === 2 ? s.replace(',', '.') : s.replace(/,/g, '');
    }
    const n = parseFloat(s);
    if (!isFinite(n)) return null;
    return neg ? -Math.abs(n) : n;
  }

  const fmtEUR = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
  function money(n) { return fmtEUR.format(Number(n) || 0); }
  function compactMoney(n) {
    n = Number(n) || 0;
    const a = Math.abs(n);
    if (a >= 1000000) return (n / 1000000).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' M€';
    if (a >= 1000) return (n / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' k€';
    return Math.round(n).toLocaleString('fr-FR') + ' €';
  }
  function pct(n) { return (Number(n) || 0).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' %'; }

  function normHeader(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9%°]/g, '');
  }

  /* Détection du séparateur CSV */
  function detectDelimiter(text) {
    const sample = text.split(/\r?\n/).slice(0, 5).join('\n');
    const counts = { ';': 0, ',': 0, '\t': 0 };
    let inQ = false;
    for (const ch of sample) {
      if (ch === '"') inQ = !inQ;
      else if (!inQ && ch in counts) counts[ch]++;
    }
    let best = ';', bestN = -1;
    for (const k of Object.keys(counts)) {
      if (counts[k] > bestN) { bestN = counts[k]; best = k; }
    }
    return bestN > 0 ? best : ';';
  }

  /* Parseur CSV gérant les guillemets et retours à la ligne */
  function parseCSV(text, delim) {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    if (!delim) delim = detectDelimiter(text);
    const rows = [];
    let row = [], field = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else inQ = false;
        } else field += ch;
      } else if (ch === '"') {
        inQ = true;
      } else if (ch === delim) {
        row.push(field); field = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
      } else field += ch;
    }
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
    return rows;
  }

  const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
    'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
  const MONTHS_SHORT = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc'];

  const PALETTE = ['#2563eb', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6',
    '#0ea5e9', '#ec4899', '#84cc16', '#f97316', '#14b8a6', '#6366f1', '#a3a3a3'];

  const api = {
    uid, pad2, todayISO, excelSerialToISO, parseDate, parseNumber,
    money, compactMoney, pct, normHeader, detectDelimiter, parseCSV,
    MONTHS, MONTHS_SHORT, PALETTE
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Utils = api;
})(typeof window !== 'undefined' ? window : globalThis);

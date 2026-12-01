/* Tests Node : parsing CSV, nombres, dates, mapping, lecture .xlsx */
'use strict';

const fs = require('fs');
const path = require('path');

/* --- Mini DOMParser pour Node (suffisant pour les XML de xlsx) --- */
class El {
  constructor(tag, attrs) { this.tag = tag; this.attrs = attrs; this.children = []; this.text = ''; }
  get textContent() { return this.text + this.children.map(c => c.textContent).join(''); }
  getAttribute(n) { return this.attrs[n] != null ? this.attrs[n] : null; }
  getAttributeNS(_ns, n) { return this.getAttribute(n); }
  getElementsByTagName(name) {
    const out = [];
    const walk = el => {
      for (const c of el.children) {
        if (c.tag === name || c.tag.endsWith(':' + name)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  forEach(fn) { this.children.forEach(fn); }
}
function decodeEnt(s) {
  return s.replace(/&(amp|lt|gt|quot|apos|#x[0-9a-fA-F]+|#\d+);/g, (_, e) => {
    if (e === 'amp') return '&';
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    if (e[1] === 'x') return String.fromCodePoint(parseInt(e.slice(2), 16));
    return String.fromCodePoint(parseInt(e.slice(1), 10));
  });
}
function parseXML(str) {
  const root = new El('#doc', {});
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<\/[^>]+>|<[^>]+>|[^<]+/g;
  let m;
  while ((m = re.exec(str))) {
    const tok = m[0];
    if (tok.startsWith('<!--') || tok.startsWith('<?')) continue;
    if (tok.startsWith('<![CDATA[')) { stack[stack.length - 1].text += tok.slice(9, -3); continue; }
    if (tok.startsWith('</')) { stack.pop(); continue; }
    if (tok.startsWith('<')) {
      const selfClose = tok.endsWith('/>');
      const inner = tok.slice(1, selfClose ? -2 : -1);
      const tag = inner.match(/^([^\s/>]+)/)[1];
      const attrs = {};
      const are = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      let am;
      while ((am = are.exec(inner))) attrs[am[1]] = decodeEnt(am[3] != null ? am[3] : (am[4] != null ? am[4] : ''));
      const el = new El(tag, attrs);
      stack[stack.length - 1].children.push(el);
      if (!selfClose) stack.push(el);
    } else stack[stack.length - 1].text += decodeEnt(tok);
  }
  return root;
}
global.DOMParser = class { parseFromString(str) { return parseXML(str); } };

const U = require('../js/utils.js');
const I = require('../js/import.js');
const X = require('../js/xlsx.js');

let failures = 0;
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) console.log('  OK   ' + label);
  else { failures++; console.log('  FAIL ' + label + '\n    attendu: ' + e + '\n    obtenu : ' + a); }
}

console.log('--- parseNumber ---');
eq(U.parseNumber('4500,00'), 4500, '4500,00');
eq(U.parseNumber('890,50'), 890.5, '890,50');
eq(U.parseNumber('4 500.00'), 4500, '4 500.00');
eq(U.parseNumber('5 400 €'), 5400, '5 400 €');
eq(U.parseNumber('1 234,56'), 1234.56, '1 234,56');
eq(U.parseNumber('1,234.56'), 1234.56, '1,234.56');
eq(U.parseNumber('-120,5'), -120.5, '-120,5');
eq(U.parseNumber('(120,5)'), -120.5, '(120,5)');
eq(U.parseNumber(''), null, 'chaîne vide');
eq(U.parseNumber('abc'), null, 'abc');
eq(U.parseNumber(1234.5), 1234.5, 'nombre direct');

console.log('--- parseDate ---');
eq(U.parseDate('15/01/2025'), '2025-01-15', '15/01/2025');
eq(U.parseDate('2025-01-15'), '2025-01-15', '2025-01-15');
eq(U.parseDate('15-01-25'), '2025-01-15', '15-01-25');
eq(U.parseDate('15.01.2025'), '2025-01-15', '15.01.2025');
eq(U.parseDate('2025-01-15T00:00:00'), '2025-01-15', 'ISO avec heure');
eq(U.parseDate(45672), '2025-01-15', 'série Excel 45672');
eq(U.parseDate('31/02/2025'), null, '31/02/2025 invalide');
eq(U.parseDate(''), null, 'vide');
eq(U.excelSerialToISO(61), '1900-03-01', 'série 61 → 1900-03-01');
eq(U.excelSerialToISO(1), '1900-01-01', 'série 1 → 1900-01-01');

console.log('--- CSV ---');
const csvText = fs.readFileSync(path.join(__dirname, '..', 'assets', 'modele-import.csv'), 'utf8');
eq(U.detectDelimiter(csvText), ';', 'séparateur ;');
const rows = U.parseCSV(csvText);
eq(rows.length, 4, '4 lignes');
eq(rows[0], ['Date', 'Type', 'Numéro', 'Client', 'Activité', 'Montant HT', 'TVA (%)', 'Montant TTC', 'Statut', 'Description'], 'en-têtes');
eq(U.parseCSV('a,"b;c"\nd,e\n').length, 2, 'guillemets + ; dans champ');
eq(U.parseCSV('a,"multi\nligne",c\n').length, 1, 'retour à la ligne dans guillemets');

console.log('--- mapping des colonnes ---');
const mapping = I.mapHeaders(rows[0]);
eq(mapping, { '0': 'date', '1': 'type', '2': 'numero', '3': 'client', '4': 'activite', '5': 'montantHT', '6': 'tauxTVA', '7': 'montantTTC', '8': 'statut', '9': 'description' }, 'modèle CSV');
eq(I.mapHeaders(['Date', 'Total HT', 'Montant TTC', 'TVA', 'Nom client', 'Libellé']),
  { '0': 'date', '1': 'montantHT', '2': 'montantTTC', '3': 'tauxTVA', '4': 'client', '5': 'description' }, 'variantes');
eq(I.mapHeaders(['DATE FACTURE', 'N° PIECE', 'TIERS', 'NATURE', 'MONTANT']), { '0': 'date', '1': 'numero', '2': 'client', '3': 'type', '4': 'montantHT' }, 'majuscules/variantes');

console.log('--- rowsToRecords ---');
const { records, errors } = I.rowsToRecords(rows, mapping, 0, { defaultTVA: 20 });
eq(errors.length, 0, 'aucune erreur');
eq(records.length, 3, '3 enregistrements');
eq(records[0], { date: '2025-01-15', type: 'facture', numero: 'FA-2025-001', client: 'M. Dupont', activite: 'Maçonnerie', montantHT: 4500, montantTTC: 5400, tauxTVA: 20, statut: '', description: 'Extension terrasse' }, 'facture 1');
eq(records[1].statut, 'accepte', 'devis accepté');
eq(records[1].type, 'devis', 'type devis');

console.log('--- lecture .xlsx ---');
X.parseXlsx(fs.readFileSync(path.join(__dirname, '..', 'tests', 'sample.xlsx')))
  .then(sheets => {
    eq(sheets.length, 1, '1 feuille');
    eq(sheets[0].name, 'Ventes', 'nom de feuille');
    eq(sheets[0].rows.length, 4, '4 lignes');
    eq(sheets[0].rows[0][0], 'Date', 'en-tête A1');
    eq(sheets[0].rows[1][0], '2025-01-15', 'date série Excel → ISO');
    eq(sheets[0].rows[1][5], 4500, 'montant numérique');
    eq(sheets[0].rows[3][0], '2024-12-20', 'date ligne 3');

    const map2 = I.mapHeaders(sheets[0].rows[0]);
    const res = I.rowsToRecords(sheets[0].rows, map2, 0, { defaultTVA: 20 });
    eq(res.errors.length, 0, 'xlsx: aucune erreur');
    eq(res.records[0].type, 'facture', 'xlsx: type facture');
    eq(res.records[0].statut, 'accepte', 'xlsx: statut accepté');
    eq(res.records[2].type, 'devis', 'xlsx: type devis');
    eq(res.records[2].montantHT, 1200, 'xlsx: montant');

    console.log(failures === 0 ? '\n✅ Tous les tests passent' : `\n❌ ${failures} échec(s)`);
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch(err => { console.error('ERREUR xlsx:', err); process.exit(1); });

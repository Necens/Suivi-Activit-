/* Tests Node : parsing CSV, nombres, dates, mapping, lecture .xlsx/.xls, extraction PDF */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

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
const XL = require('../js/xls.js');
const PR = require('../js/pdfreader.js');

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
eq(rows[0], ['Date', 'Type', 'Numéro', 'Client', 'Catégorie', 'Montant HT', 'Dont Gros-Œuvre', 'TVA (%)', 'Montant TTC', 'Statut', 'Description'], 'en-têtes');
eq(U.parseCSV('a,"b;c"\nd,e\n').length, 2, 'guillemets + ; dans champ');
eq(U.parseCSV('a,"multi\nligne",c\n').length, 1, 'retour à la ligne dans guillemets');

console.log('--- mapping des colonnes ---');
const mapping = I.mapHeaders(rows[0]);
eq(mapping, { '0': 'date', '1': 'type', '2': 'numero', '3': 'client', '4': 'categorie', '5': 'montantHT', '6': 'montantGO', '7': 'tauxTVA', '8': 'montantTTC', '9': 'statut', '10': 'description' }, 'modèle CSV');
eq(I.mapHeaders(['Date', 'Total HT', 'Montant TTC', 'TVA', 'Nom client', 'Libellé']),
  { '0': 'date', '1': 'montantHT', '2': 'montantTTC', '3': 'tauxTVA', '4': 'client', '5': 'description' }, 'variantes');
eq(I.mapHeaders(['DATE FACTURE', 'N° PIECE', 'TIERS', 'NATURE', 'MONTANT']), { '0': 'date', '1': 'numero', '2': 'client', '3': 'type', '4': 'montantHT' }, 'majuscules/variantes');
eq(I.mapHeaders(['Date', 'Dont GO', 'Total HT']), { '0': 'date', '1': 'montantGO', '2': 'montantHT' }, 'colonne Dont GO');
eq(I.mapHeaders(['Date', 'Activité', 'Sous-catégorie', 'Montant HT']), { '0': 'date', '1': 'categorie', '3': 'montantHT' }, 'colonne Activité reconnue comme catégorie');

console.log('--- rowsToRecords ---');
const { records, errors } = I.rowsToRecords(rows, mapping, 0, { defaultTVA: 20 });
eq(errors.length, 0, 'aucune erreur');
eq(records.length, 3, '3 enregistrements');
eq(records[0], { date: '2025-01-15', type: 'facture', numero: 'FA-2025-001', client: 'M. Dupont', categorie: 'Maçonnerie', montantHT: 4500, montantTTC: 5400, tauxTVA: 20, montantGO: 1500, statut: '', description: 'Extension terrasse + gros œuvre' }, 'facture 1 avec catégorie et part gros-œuvre');
eq(records[1].statut, 'accepte', 'devis accepté');
eq(records[1].type, 'devis', 'type devis');
eq(records[1].montantGO, 0, 'devis sans gros-œuvre');
eq(records[1].categorie, 'Peinture', 'devis avec catégorie');

console.log('--- lecture .xlsx ---');
X.parseXlsx(fs.readFileSync(path.join(__dirname, '..', 'tests', 'sample.xlsx')))
  .then(async sheets => {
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
    eq(res.records[0].montantGO, 0, 'xlsx: gros-œuvre par défaut 0');
    eq(res.records[0].categorie, 'Maçonnerie', 'xlsx: catégorie depuis Activité');
    eq(res.records[2].type, 'devis', 'xlsx: type devis');
    eq(res.records[2].montantHT, 1200, 'xlsx: montant');

    console.log('--- lecture .xls (BIFF8) ---');
    const xlsSheets = XL.parseXls(fs.readFileSync(path.join(__dirname, '..', 'tests', 'sample.xls')));
    eq(xlsSheets.length, 1, 'xls: 1 feuille');
    eq(xlsSheets[0].name, 'Ventes', 'xls: nom de feuille');
    eq(xlsSheets[0].rows.length, 7, 'xls: 7 lignes');
    eq(xlsSheets[0].rows[2][0], '2025-01-15', 'xls: date série → ISO');
    eq(xlsSheets[0].rows[2][1], 'Facture', 'xls: LABELSST');
    eq(xlsSheets[0].rows[2][4], 'Maçonnerie', 'xls: accents dans le SST');
    eq(xlsSheets[0].rows[3][5], 890.5, 'xls: MULRK décimal');
    eq(xlsSheets[0].rows[4][5], 1200, 'xls: RK centimes');
    eq(xlsSheets[0].rows[5][0], 42.5, 'xls: formule numérique');
    eq(xlsSheets[0].rows[6][0], 'Total OK', 'xls: formule chaîne');

    const xlsMap = I.mapHeaders(xlsSheets[0].rows[1]);
    const xlsRecs = I.rowsToRecords(xlsSheets[0].rows, xlsMap, 1, { defaultTVA: 20 });
    eq(xlsRecs.errors.length, 2, 'xls: seules les 2 lignes de formules sans montant sont ignorées');
    eq(xlsRecs.records.length, 3, 'xls: 3 enregistrements');
    eq(xlsRecs.records[0].montantHT, 4500, 'xls: montant RK entier');
    eq(xlsRecs.records[0].montantGO, 0, 'xls: gros-œuvre par défaut 0');
    eq(xlsRecs.records[0].categorie, 'Maçonnerie', 'xls: catégorie depuis Activité');
    eq(xlsRecs.records[2].type, 'devis', 'xls: type devis');
    eq(xlsRecs.records[2].statut, 'accepte', 'xls: statut accepté');

    console.log('--- faux .xls (table HTML) ---');
    const htmlFake = '<html><body><table><tr><td>Date</td><td>Montant HT</td></tr>' +
      '<tr><td>15/01/2025</td><td>1&nbsp;500,50</td></tr></table></body></html>';
    const htmlSheets = XL.parseHtmlTable(htmlFake);
    eq(htmlSheets[0].rows.length, 2, 'html: 2 lignes');
    eq(htmlSheets[0].rows[1][1], '1 500,50', 'html: entité &nbsp; → espace');
    eq(U.parseNumber(htmlSheets[0].rows[1][1]), 1500.5, 'html: montant avec &nbsp;');

    console.log('--- lecture PDF (texte brut) ---');
    const pdfText = await PR.extractText(fs.readFileSync(path.join(__dirname, '..', 'tests', 'sample.pdf')));
    const pdfFields = PR.extractInvoiceFields(pdfText);
    eq(pdfText.includes('M. Dupont'), true, 'pdf: texte extrait');
    eq(pdfFields, { client: 'M. Dupont', date: '2025-01-15', montantHT: 4500 }, 'pdf: champs extraits');

    console.log('--- lecture PDF (flux compressé FlateDecode) ---');
    const content2 = 'BT /F1 12 Tf\n50 700 Td\n(Devis N DE-2025-007) Tj\n0 -25 Td\n(Client : SCI Bellevue) Tj\n0 -25 Td\n(Date : 05/02/2025) Tj\n0 -25 Td\n(Montant HT : 1 200,50 EUR) Tj\nET';
    const comp = zlib.deflateSync(Buffer.from(content2, 'latin1'));
    const pdfFlate = Buffer.concat([
      Buffer.from('%PDF-1.4\n3 0 obj\n<< /Length ' + comp.length + ' /Filter /FlateDecode >>\nstream\n'),
      comp, Buffer.from('\nendstream\nendobj\ntrailer\n')
    ]);
    const flateFields = PR.extractInvoiceFields(await PR.extractText(pdfFlate));
    eq(flateFields, { client: 'SCI Bellevue', date: '2025-02-05', montantHT: 1200.5 }, 'pdf compressé: champs extraits');

    console.log('--- lecture PDF (libellés et valeurs en cases séparées) ---');
    const boxedFields = PR.extractInvoiceFields(await PR.extractText(fs.readFileSync(path.join(__dirname, 'sample-boxed.pdf'))));
    eq(boxedFields, { client: 'M. Martin', date: '2025-03-18', montantHT: 3500 }, 'pdf en cases: champs extraits');

    console.log('--- lecture PDF (TOTAL en H.T. prioritaire sur les montants intermédiaires) ---');
    const totalFields = PR.extractInvoiceFields(await PR.extractText(fs.readFileSync(path.join(__dirname, 'sample-total.pdf'))));
    eq(totalFields, { client: 'Mme Bernard', date: '2025-04-25', montantHT: 3200 }, 'pdf: TOTAL en H.T. pris en priorité');

    console.log('--- séparateur de milliers mal encodé (!) dans le PDF ---');
    const exclText = [
      '2!000,00 "',
      '100%',
      '30!000,00 "',
      'TOTAL HT',
      '30!000,00 "',
      'TVA 20%',
      '6!000,00 "',
      'TOTAL TTC',
      '36!000,00 "'
    ].join('\n');
    const exclFields = PR.extractInvoiceFields(exclText);
    eq(exclFields, { client: '', date: null, montantHT: 30000 }, 'pdf: séparateur de milliers ! corrigé');

    console.log('--- référence devis entre le TOTAL H.T. et son montant ---');
    const refText = [
      'Montant du march} (H.T.) :',
      'R}f}rence du march} :',
      'ACOMPTE N°4',
      'TOTAL EN " T.T.C.',
      'TVA 10%',
      'TOTAL EN " H.T.',
      'Devis 17091101 V5  - 22/03/2018',
      'Acompte n°2 (H.T.) : Vers}',
      '30!000,00 "',
      'Acompte n°1 (H.T.) : Vers}'
    ].join('\n');
    const refFields = PR.extractInvoiceFields(refText);
    eq(refFields.montantHT, 30000, 'pdf: numéro de devis ignoré, montant HT correct');

    console.log('--- PDF avec flux mélangé : libellés loin des valeurs, séparateur " ---');
    const jumbledText = [
      'SARL Necens Plus',
      '2 rue Abel - 75012 Paris',
      'Siret 821 876 927 00020',
      'Client:',
      'Patrice Dumas',
      '1"126,76',
      '112,68',
      '1"239,44',
      '620,44',
      'FACTURE N¡ 19-01-02',
      'Date:',
      '17/01/19',
      'TOTAL EN # H.T.',
      'TVA 10%',
      'TOTAL EN # T.T.C.',
      'Reste à payer'
    ].join('\n');
    const jumbledFields = PR.extractInvoiceFields(jumbledText);
    eq(jumbledFields.montantHT, 1126.76, 'pdf: montant HT retrouvé malgré le flux mélangé');
    eq(jumbledFields.client, 'Patrice Dumas', 'pdf: client extrait (flux mélangé)');
    eq(jumbledFields.date, '2019-01-17', 'pdf: date extraite (flux mélangé)');

    console.log('--- facture d\'acompte au flux mélangé : bloc de totaux (dernier = acompte) ---');
    const acompteJumbled = [
      'SARL Necens Plus',
      '2 rue Abel - 75012 Paris',
      'Siret 821 876 927 00020',
      'Client:',
      'Eric MARTY',
      '3!950,00',
      '395,00',
      '4!345,00',
      '1!975,00',
      '197,50',
      '2!172,50',
      'Date:',
      '05/02/19',
      'ACOMPTE N¡1 EN " H.T. - 50%',
      'TVA 10%',
      'ACOMPTE N¡1 EN " T.T.C.',
      'TOTAL EN " T.T.C.',
      'TOTAL EN " H.T.',
      '75005 Paris - 4ème étage',
      'ht.205cm et largeur environ 50cm'
    ].join('\n');
    const acompteJumbledFields = PR.extractInvoiceFields(acompteJumbled);
    eq(acompteJumbledFields.montantHT, 1975, 'pdf: acompte H.T. retrouvé malgré le flux mélangé');
    eq(acompteJumbledFields.client, 'Eric MARTY', 'pdf: client extrait (acompte flux mélangé)');

    console.log('--- facture d\'acompte : dernière ligne H.T. prioritaire ---');
    const acompteText = [
      'TOTAL EN € H.T. 3!950,00',
      'TVA 10% 395,00',
      'TOTAL EN € T.T.C. 4!345,00',
      'ACOMPTE N°1 EN € H.T. - 50%',
      '1!975,00',
      'TVA 10% 197,50',
      'ACOMPTE N°1 EN € T.T.C. 2!172,50'
    ].join('\n');
    const acompteFields = PR.extractInvoiceFields(acompteText);
    eq(acompteFields.montantHT, 1975, 'pdf: acompte H.T. pris en dernier');

    console.log('--- PDF avec commentaires % et virgules dans le flux (blocage avant) ---');
    const commentFields = PR.extractInvoiceFields(await PR.extractText(fs.readFileSync(path.join(__dirname, 'sample-comment.pdf'))));
    eq(commentFields.montantHT, 2450, 'pdf: flux avec % et virgules lu sans blocage');
    eq(commentFields.client, 'Societe Martin', 'pdf: client extrait (flux avec %)');
    eq(commentFields.date, '2024-11-05', 'pdf: date extraite (flux avec %)');

    console.log('--- PDF multi-polices : CMaps ToUnicode par police (plages bfrange) ---');
    const cmapA = [
      '/CIDInit /ProcSet findresource begin',
      '12 dict begin',
      'begincmap',
      '1 begincodespacerange',
      '<00><FF>',
      'endcodespacerange',
      '6 beginbfrange',
      '<21><21><0043>',
      '<22><22><006c>',
      '<23><23><0069>',
      '<24><24><0065>',
      '<25><25><006e>',
      '<26><26><0074>',
      'endbfrange',
      'endcmap',
      'end'
    ].join('\n');
    const cmapB = [
      '/CIDInit /ProcSet findresource begin',
      '12 dict begin',
      'begincmap',
      '1 begincodespacerange',
      '<00><FF>',
      'endcodespacerange',
      '1 beginbfrange',
      '<21><24><0053>',
      'endbfrange',
      'endcmap',
      'end'
    ].join('\n');
    const contentMulti = [
      'BT /FA 12 Tf 50 700 Td (!"#$%&:) Tj ET',
      'BT /FB 12 Tf 50 680 Td (!"#$) Tj ET',
      'BT /FC 12 Tf 50 660 Td (Date : 15/06/2025) Tj ET',
      'BT /FC 12 Tf 50 640 Td (TOTAL HT : 1!200,50) Tj ET'
    ].join('\n');
    const compA = zlib.deflateSync(Buffer.from(cmapA, 'latin1'));
    const compB = zlib.deflateSync(Buffer.from(cmapB, 'latin1'));
    const compC = zlib.deflateSync(Buffer.from(contentMulti, 'latin1'));
    const pdfMulti = Buffer.concat([
      Buffer.from('%PDF-1.4\n1 0 obj\n<< /Font 30 0 R >>\nendobj\n'),
      Buffer.from('30 0 obj\n<< /FA 5 0 R /FB 6 0 R /FC 7 0 R >>\nendobj\n'),
      Buffer.from('5 0 obj\n<< /Type /Font /ToUnicode 10 0 R >>\nendobj\n'),
      Buffer.from('6 0 obj\n<< /Type /Font /ToUnicode 11 0 R >>\nendobj\n'),
      Buffer.from('7 0 obj\n<< /Type /Font >>\nendobj\n'),
      Buffer.from('10 0 obj\n<< /Length ' + compA.length + ' /Filter /FlateDecode >>\nstream\n'), compA, Buffer.from('\nendstream\nendobj\n'),
      Buffer.from('11 0 obj\n<< /Length ' + compB.length + ' /Filter /FlateDecode >>\nstream\n'), compB, Buffer.from('\nendstream\nendobj\n'),
      Buffer.from('20 0 obj\n<< /Length ' + compC.length + ' /Filter /FlateDecode >>\nstream\n'), compC, Buffer.from('\nendstream\nendobj\n'),
      Buffer.from('trailer\n')
    ]);
    const multiText = await PR.extractText(pdfMulti);
    eq(multiText.includes('Client'), true, 'pdf: plage bfrange simple expandée (police A)');
    eq(multiText.includes('STUV'), true, 'pdf: plage bfrange incrémentale expandée (police B)');
    const multiFields = PR.extractInvoiceFields(multiText);
    eq(multiFields, { client: 'STUV', date: '2025-06-15', montantHT: 1200.5 }, 'pdf: champs extraits (multi-polices, police sans ToUnicode intacte)');

    console.log('--- bfrange tableau + placement glyphe par glyphe (Td horizontal) ---');
    /* CMap à forme tableau : sous l'ancien parseur, les destinations
       consécutives étaient réinterprétées comme des plages <lo> <hi> <dst>
       et corrompaient la table (ex. « ! » devenait « # »). */
    const cmapArr = [
      '/CIDInit /ProcSet findresource begin',
      '12 dict begin',
      'begincmap',
      '1 begincodespacerange',
      '<00><FF>',
      'endcodespacerange',
      '1 beginbfrange',
      '<21><26>[<0021> <0022> <0023> <0024> <0043> <006c>]',
      'endbfrange',
      'endcmap',
      'end'
    ].join('\n');
    /* Chaque glyphe est positionné par un Td purement horizontal :
       la ligne ne doit PAS être coupée à chaque glyphe. */
    const contentTd = [
      'BT /FA 12 Tf 1 0 0 -1 0 0 Tm',
      '50 -700 Td <0021> Tj',
      '6 0 Td <0022> Tj',
      '6 0 Td <0023> Tj',
      'ET',
      'BT /FA 12 Tf 1 0 0 -1 0 0 Tm',
      '50 -720 Td <0025> Tj',
      '6 0 Td <0026> Tj',
      '6 0 Td <0025> Tj',
      '6 0 Td <0026> Tj',
      'ET'
    ].join('\n');
    const compArr = zlib.deflateSync(Buffer.from(cmapArr, 'latin1'));
    const compTd = zlib.deflateSync(Buffer.from(contentTd, 'latin1'));
    const pdfTd = Buffer.concat([
      Buffer.from('%PDF-1.4\n1 0 obj\n<< /Font << /FA 5 0 R >> >>\nendobj\n'),
      Buffer.from('5 0 obj\n<< /Type /Font /ToUnicode 10 0 R >>\nendobj\n'),
      Buffer.from('10 0 obj\n<< /Length ' + compArr.length + ' /Filter /FlateDecode >>\nstream\n'), compArr, Buffer.from('\nendstream\nendobj\n'),
      Buffer.from('20 0 obj\n<< /Length ' + compTd.length + ' /Filter /FlateDecode >>\nstream\n'), compTd, Buffer.from('\nendstream\nendobj\n'),
      Buffer.from('trailer\n')
    ]);
    const tdText = await PR.extractText(pdfTd);
    eq(tdText.includes('!"#'), true, 'pdf: bfrange tableau non corrompu par les plages linéaires');
    eq(tdText.includes('ClCl'), true, 'pdf: glyphes placés par Td horizontal rejoints sur une ligne');

    console.log('--- date : ligne devis/référence ignorée en dernier recours ---');
    const devisDateText = [
      'FACTURE ACOMPTE',
      'Client: M. Test',
      'Devis 19090401 V12 En cours - 23/03/2020',
      'TOTAL HT : 1 000,00'
    ].join('\n');
    const devisDateFields = PR.extractInvoiceFields(devisDateText);
    eq(devisDateFields, { client: 'M. Test', date: null, montantHT: 1000 }, 'pdf: date du devis non retenue');

    console.log('--- montant : bloc de totaux prioritaire sur un libellé ambigu ---');
    const guardText = [
      'Client: M. Guard',
      '23',
      '\u202f',
      '758,43',
      '2',
      '\u202f',
      '375,84',
      '26',
      '\u202f',
      '134,27',
      '23',
      '\u202f',
      '758,43',
      'TOTAL EN € H.T.',
      'Devis 19090401 V12 En cours - 23/03/2020',
      'Montant du marché (H.T.) :',
      'Acompte n°2 (H.T.) :',
      '63',
      '\u202f',
      '075,12',
      'Acompte n°1 (H.T.) Rglé'
    ].join('\n');
    const guardFields = PR.extractInvoiceFields(guardText);
    eq(guardFields.montantHT, 23758.43, 'pdf: montant HT validé par le bloc de totaux (HT+TVA=TTC)');
    eq(guardFields.date, null, 'pdf: date du devis ignorée (bloc de totaux)');

    console.log('--- facture au flux mélangé : en-tête de colonne « Montant HT » et libellés sur 3 lignes ---');
    const courbetText = [
      'Client:',
      'M. et Mme REGNAULT',
      'Montant HT',
      'P.U.',
      'D}signation',
      'Qt}',
      '7,00',
      '67',
      '\u202f',
      '936,06',
      '74',
      '\u202f',
      '729,74',
      '6',
      '\u202f',
      '793,61',
      '74',
      '\u202f',
      '729,67',
      '20',
      '\u202f',
      '380,82',
      '2',
      '\u202f',
      '038,08',
      '22',
      '\u202f',
      '418,90',
      'ACOMPTE N°1 EN',
      '€',
      ' H.T.',
      'TOTAL EN',
      '€',
      ' T.T.C.',
      'TVA 10%',
      'TOTAL EN',
      '€',
      ' H.T.',
      '13/10/2020',
      'Date:'
    ].join('\n');
    const courbetFields = PR.extractInvoiceFields(courbetText);
    eq(courbetFields, { client: 'M. et Mme REGNAULT', date: '2020-10-13', montantHT: 20380.82 }, 'pdf: acompte H.T. trouvé, en-tête de colonne ignoré, date au-dessus du libellé');

    console.log('--- nouveau format : date littérale, « Client ou Cliente », numéro F-AAAA-MM-JJ ---');
    const recamierText = [
      '13 202,68 €',
      '1 320,27 €',
      '14 522,95 €',
      'Facture',
      'Numéro',
      'F-2026-08-95',
      'Date d’émission',
      '24 août 2026',
      'Date d’échéance',
      '24 août 2026',
      'Émetteur ou Émettrice',
      'NECENS PLUS',
      'Client ou Cliente',
      'SDC du 4 rue Juliette Récamier',
      'ProduitsQtéPrix u. HTTVA (%)Total HTTotal TTC',
      'Acompte n°1',
      '1 unité13 202,68 €10%13 202,68 €14 522,95 €',
      '10%1 320,27 €13 202,68 €',
      'Total HT',
      'Total TVA',
      'Total TTC'
    ].join('\n');
    const recamierFields = PR.extractInvoiceFields(recamierText);
    eq(recamierFields, { client: 'SDC du 4 rue Juliette Récamier', date: '2026-08-24', montantHT: 13202.68 }, 'pdf: nouveau format lu (client, date littérale, Total HT)');

    console.log('--- « À destination de » + dates abrégées (« 04 déc. 2026 ») ---');
    const bergereText = [
      'Facture',
      'Numéro',
      'F-2026-12-136',
      "Date d'émission",
      '04 déc. 2026',
      "Date d'échéance",
      '04 déc. 2026',
      'Envoyée par',
      'NECENS PLUS',
      '2 RUE ABEL',
      'À destination de',
      'M & Mme Bergère',
      '15 Rue de la Rampe',
      '94000',
      'Créteil',
      'Adresse de livraison :',
      '15 Rue de la Rampe',
      'Produits',
      'Qté',
      'Total HT',
      'Total TTC',
      'Acompte n°3',
      '1',
      'unité',
      '13 636,36 €',
      '10%',
      '13 636,36 €',
      '15 000,00 €',
      'Détails TVA',
      'Taux',
      'Montant TVA',
      'Base HT',
      '10%',
      '1 363,64 €',
      '13 636,36 €',
      'Récapitulatif',
      'Total HT',
      '13 636,36 €',
      'Total TVA',
      '1 363,64 €',
      'Total TTC',
      '15 000,00 €'
    ].join('\n');
    const bergereFields = PR.extractInvoiceFields(bergereText);
    eq(bergereFields.client, 'M & Mme Bergère', 'pdf: client après « À destination de » (pas « Numéro »)');
    eq(bergereFields.date, '2026-12-04', 'pdf: date abrégée « 04 déc. 2026 » lue');
    eq(bergereFields.montantHT, 13636.36, 'pdf: acompte HT conservé');

    console.log('--- PDF sans texte (scanné) ---');
    const emptyFields = PR.extractInvoiceFields(await PR.extractText(Buffer.from('%PDF-1.4\ntrailer\n')));
    eq(emptyFields, { client: '', date: null, montantHT: null }, 'pdf scanné: champs vides');

    console.log(failures === 0 ? '\n✅ Tous les tests passent' : `\n❌ ${failures} échec(s)`);
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch(err => { console.error('ERREUR:', err); process.exit(1); });

/* Test de bout en bout du parcours utilisateur dans un vrai DOM (jsdom) */
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
let failures = 0;
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) console.log('  OK   ' + label);
  else { failures++; console.log('  FAIL ' + label + '\n    attendu: ' + e + '\n    obtenu : ' + a); }
}

/* Stub canvas : jsdom n'implémente pas le 2D */
function stubCanvas(window) {
  const noop = () => {};
  const ctx = {
    setTransform: noop, clearRect: noop, fillRect: noop, beginPath: noop,
    moveTo: noop, lineTo: noop, arc: noop, closePath: noop, fill: noop,
    stroke: noop, fillText: noop,
    measureText: () => ({ width: 30 }),
    fillStyle: '', strokeStyle: '', font: '', textAlign: '', textBaseline: ''
  };
  window.HTMLCanvasElement.prototype.getContext = () => ctx;
}

async function main() {
  const dom = await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      stubCanvas(window);
      window.DecompressionStream = DecompressionStream;
      window.Response = Response;
      window.Blob = Blob;
      window.TextDecoder = TextDecoder;
      window.onerror = (msg) => { window.__errors.push(String(msg)); };
      window.__errors = [];
    }
  });
  const { window } = dom;
  await new Promise(r => window.addEventListener('load', r));
  await new Promise(r => setTimeout(r, 100));

  const $ = sel => window.document.querySelector(sel);
  const visible = sel => !$(sel).classList.contains('hidden');

  eq(window.__errors, [], 'aucune erreur JS au chargement');
  eq(visible('#empty-state'), true, 'état vide affiché');

  /* Catégories : Rénovation et Gros-Œuvre fournies, catégorie personnalisée */
  eq($('#f-categorie').innerHTML.includes('Rénovation') && $('#f-categorie').innerHTML.includes('Gros-Œuvre'),
    true, 'menu Catégorie : Rénovation et Gros-Œuvre présentes');
  eq($('#f-sub'), null, 'menu Sous-catégorie supprimé');
  $('#new-cat').value = 'Entretien';
  $('#btn-add-cat').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq($('#f-categorie').innerHTML.includes('Entretien'), true, 'catégorie ajoutée au menu déroulant');
  eq($('#kpi-cats').textContent.includes('Entretien'), true, 'KPI CA HT par catégorie affiché');
  eq($('#kpi-cats').textContent.includes('Rénovation'), true, 'Carte Rénovation dans la ligne des catégories');
  eq($('#kpi-cats').textContent.includes('Gros-Œuvre'), true, 'Carte Gros-Œuvre dans la ligne des catégories');
  eq($('#kpi-grid').textContent.includes('Entretien'), false, 'Les cartes catégories sont hors de la première ligne KPI');
  eq($('#kpi-grid').textContent.includes('Gros-Œuvre'), false, 'Rénovation/Gros-Œuvre hors de la carte totale');

  /* Graphique CA par période : menu de répartition par catégorie */
  eq($('#chart-repartition'), null, 'graphique Rénovation / Gros-Œuvre supprimé');
  eq($('#chart-cat-select') !== null, true, 'menu déroulant de répartition du graphique présent');
  const chartSel = $('#chart-cat-select');
  eq(chartSel.innerHTML.includes('Toutes les catégories'), true, 'option Toutes les catégories');
  eq(chartSel.innerHTML.includes('Entretien'), true, 'catégories créées dans le menu du graphique');
  eq(chartSel.value, 'total', 'répartition Total par défaut');
  chartSel.value = 'Entretien';
  chartSel.dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq($('#chart-monthly-title').textContent.includes('Entretien'), true, 'titre du graphique suit la catégorie choisie');
  chartSel.value = 'total';
  chartSel.dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));

  /* Ajout manuel avec part gros-œuvre et catégorie */
  const field = name => $('#manual-form [name="' + name + '"]');
  field('date').value = '2025-03-10';
  field('type').value = 'facture';
  field('numero').value = 'FA-1';
  field('client').value = 'Client Test';
  field('categorie').value = 'Rénovation';
  field('categorie').dispatchEvent(new window.Event('change', { bubbles: true }));
  eq($('#go-field'), null, 'case Dont G.O. supprimée du formulaire');
  eq(Array.from($('#cat-parts').querySelectorAll('[data-part]')).length, 3, 'une case de répartition par catégorie');
  const partInputs = () => Array.from($('#cat-parts').querySelectorAll('[data-part]')).length;
  field('categorie').value = 'Entretien';
  field('categorie').dispatchEvent(new window.Event('change', { bubbles: true }));
  eq(partInputs(), 3, 'les cases de répartition suivent les catégories');

  /* Ajout d'une catégorie et d'une sous-catégorie depuis les menus déroulants */
  window.prompt = () => 'Neuf';
  field('categorie').value = '__add__';
  field('categorie').dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq(field('categorie').value, 'Neuf', 'catégorie créée depuis le menu déroulant');
  eq($('#f-categorie').innerHTML.includes('Neuf'), true, 'nouvelle catégorie présente dans les filtres');
  eq($('#cat-list').textContent.includes('Neuf'), true, 'nouvelle catégorie visible dans la gestion');

  field('categorie').value = 'Rénovation';
  field('categorie').dispatchEvent(new window.Event('change', { bubbles: true }));
  field('montant').value = '1 500,50';
  field('montant').dispatchEvent(new window.Event('input', { bubbles: true }));
  eq($('#cat-parts [data-part="Rénovation"]').value, '1500.5', 'montant HT renseigné dans la catégorie choisie');
  $('#cat-parts [data-part="Gros-Œuvre"]').value = '300,50';
  $('#cat-parts [data-part="Gros-Œuvre"]').dispatchEvent(new window.Event('input', { bubbles: true }));
  eq($('#cat-parts [data-part="Rénovation"]').value, '1200', 'catégorie choisie réduite des montants dispatchés');
  eq($('#cat-parts-hint').textContent.includes('entièrement réparti'), true, 'répartition complète détectée');
  field('tva').value = '20';
  $('#manual-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise(r => setTimeout(r, 20));
  const norm = s => String(s).replace(/[\s\u00a0\u202f]/g, '');
  eq(norm($('#kpi-total').textContent), norm('1\u00a0500,50\u00a0€'), 'CA HT total après ajout manuel');
  const kpiCatsTxt = norm($('#kpi-cats').textContent);
  eq(kpiCatsTxt.includes(norm('300,50\u00a0€')), true, 'CA HT Gros-Œuvre après ajout manuel');
  eq(kpiCatsTxt.includes(norm('1\u00a0200,00\u00a0€')), true, 'CA HT Rénovation = total − gros-œuvre');

  /* Import CSV */
  async function importFile(fileName, buffer) {
    const file = new File([buffer], fileName, { type: 'application/octet-stream' });
    const input = $('#file-input');
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 80));
  }

  const csv = fs.readFileSync(path.join(ROOT, 'assets', 'modele-import.csv'));
  await importFile('modele-import.csv', csv);
  eq(visible('#modal-import'), true, 'modale d\'import ouverte pour CSV');
  eq($('#import-file-name').textContent, 'modele-import.csv', 'nom de fichier affiché');
  eq($('#map-date').value, '0', 'colonne Date auto-détectée');
  eq($('#map-categorie').value, '4', 'colonne Catégorie auto-détectée');
  eq($('#map-montantHT').value, '5', 'colonne Montant HT auto-détectée');
  eq($('#map-montantGO').value, '6', 'colonne Dont Gros-Œuvre auto-détectée');
  eq($('#import-confirm').disabled, false, 'bouton Importer actif');
  $('#import-confirm').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 50));
  eq(visible('#modal-import'), false, 'modale fermée après confirmation');
  eq(window.__errors, [], 'aucune erreur JS pendant l\'import CSV');
  eq($('#f-categorie').innerHTML.includes('Peinture'), true, 'catégories du CSV enregistrées');
  $('#f-categorie').value = 'Peinture';
  $('#f-categorie').dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq($('#data-tbody').innerHTML.includes('Peinture'), true, 'filtre par catégorie fonctionnel');
  $('#f-categorie').value = 'all';
  $('#f-categorie').dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));

  /* Ajout depuis les menus de filtres */
  window.prompt = () => 'Travaux d\'urgence';
  $('#f-categorie').value = '__add__';
  $('#f-categorie').dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq($('#f-categorie').innerHTML.includes('Travaux'), true, 'catégorie ajoutée depuis le filtre');
  eq($('#f-categorie').value, 'all', 'filtre réinitialisé après création');
  $('#f-categorie').value = 'all';
  $('#f-categorie').dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));

  /* Import XLSX */
  const xlsx = fs.readFileSync(path.join(ROOT, 'tests', 'sample.xlsx'));
  await importFile('sample.xlsx', xlsx);
  eq(visible('#modal-import'), true, 'modale ouverte pour XLSX');
  eq($('#import-stats').textContent.includes('ligne'), true, 'lignes détectées dans XLSX');
  $('#import-confirm').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 50));
  eq(window.__errors, [], 'aucune erreur JS pendant l\'import XLSX');

  /* Import XLS */
  const xls = fs.readFileSync(path.join(ROOT, 'tests', 'sample.xls'));
  await importFile('sample.xls', xls);
  eq(visible('#modal-import'), true, 'modale ouverte pour XLS');
  $('#import-confirm').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 50));
  eq(window.__errors, [], 'aucune erreur JS pendant l\'import XLS');

  /* Import PDF : extraction client / date / montant HT */
  const pdf = fs.readFileSync(path.join(ROOT, 'tests', 'sample.pdf'));
  await importFile('facture-dupont.pdf', pdf);
  eq(visible('#modal-pdf'), true, 'modale PDF ouverte');
  eq(visible('#modal-import'), false, 'modale CSV non ouverte pour un PDF');
  const pdfClient = $('#pdf-list input[data-field="client"]');
  const pdfDate = $('#pdf-list input[data-field="date"]');
  const pdfHT = $('#pdf-list input[data-field="montantHT"]');
  eq(pdfClient.value, 'M. Dupont', 'PDF: client extrait');
  eq(pdfDate.value, '2025-01-15', 'PDF: date extraite');
  eq(pdfHT.value, '4500', 'PDF: montant HT extrait');
  pdfHT.value = '4500,50';
  pdfHT.dispatchEvent(new window.Event('input', { bubbles: true }));
  const pdfGO = $('#pdf-list input[data-part="Gros-Œuvre"]');
  pdfGO.value = '1500';
  pdfGO.dispatchEvent(new window.Event('input', { bubbles: true }));
  eq($('#pdf-list input[data-part="Rénovation"]') != null, true, 'cases de répartition par catégorie dans la modale PDF');
  eq($('#pdf-list select[data-field="sousCategorie"]'), null, 'menu Sous-catégorie absent de la modale PDF');
  $('#pdf-confirm').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 50));
  eq(visible('#modal-pdf'), false, 'modale PDF fermée après confirmation');
  eq(window.__errors, [], 'aucune erreur JS pendant l\'import PDF');
  eq($('#data-tbody').innerHTML.includes('M. Dupont'), true, 'facture PDF dans le tableau');
  eq($('#data-tbody').innerHTML.includes('Rénovation'), true, 'catégorie par défaut de la facture PDF');
  const goCard = Array.from($('#kpi-cats').children).find(el => el.textContent.includes('Gros-Œuvre'));
  const goAfter = goCard ? norm(goCard.textContent) : 'absent';
  console.log('  info CA Gros-Œuvre après import PDF :', goAfter);

  /* Fichier aux en-têtes non reconnus → la modale s'ouvre quand même, mapping manuel */
  const oddCsv = 'Période;Montant facturé\n01/06/2025;2000\n15/06/2025;350,5\n';
  await importFile('export-etrange.csv', Buffer.from(oddCsv, 'utf8'));
  eq(visible('#modal-import'), true, 'modale ouverte malgré des en-têtes inconnus');
  eq($('#import-confirm').disabled, true, 'import bloqué tant que les colonnes ne sont pas assignées');
  eq($('#import-warning').textContent.includes('Date'), true, 'avertissement colonne Date');
  $('#map-date').value = '0';
  $('#map-date').dispatchEvent(new window.Event('change', { bubbles: true }));
  $('#map-montantHT').value = '1';
  $('#map-montantHT').dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq($('#import-confirm').disabled, false, 'import débloqué après assignation manuelle');
  eq($('#import-stats').textContent.includes('2 lignes prêtes'), true, '2 lignes prêtes après mapping manuel');
  $('#import-confirm').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 50));
  eq(window.__errors, [], 'aucune erreur JS pendant l\'import à mapping manuel');

  /* Filtres */
  $('#f-year').value = '2025';
  $('#f-year').dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq(window.__errors, [], 'aucune erreur JS avec filtre année');
  $('#f-categorie').value = 'Rénovation';
  $('#f-categorie').dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq(window.__errors, [], 'aucune erreur JS avec filtre catégorie');

  /* Comparatif multi-années */
  window.document.querySelector('[data-tab="compare"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq(window.__errors, [], 'aucune erreur JS dans le comparatif');
  eq($('#cmp-years').querySelectorAll('input[type="checkbox"]').length >= 2, true, 'années proposées dans le comparatif');
  const checkboxes = Array.from($('#cmp-years').querySelectorAll('input[type="checkbox"]'));
  checkboxes.forEach(c => { c.checked = true; });
  $('#cmp-years').dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq($('#compare-tbody').querySelectorAll('tr').length, 13, 'tableau comparatif : 12 mois + total');
  eq($('#compare-head').innerHTML.includes('Écart'), true, 'colonne Écart présente');

  /* Comparatif déconnecté des filtres du tableau de bord */
  eq(!!$('#cmp-month') && !!$('#cmp-cat'), true, 'choix propres mois/catégorie dans le comparatif');
  $('#f-year').value = '1999';
  $('#f-year').dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  window.document.querySelector('[data-tab="compare"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq(window.__errors, [], 'aucune erreur JS avec une année sans données');
  eq($('#compare-tbody').querySelectorAll('tr').length, 13, 'comparatif non affecté par le filtre année du tableau de bord');
  $('#cmp-month').value = '3';
  $('#cmp-month').dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq($('#compare-tbody').querySelectorAll('tr').length, 13, 'tableau comparatif intact avec un mois propre sélectionné');
  $('#cmp-month').value = 'all';
  $('#cmp-month').dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq(window.__errors, [], 'aucune erreur JS avec les choix du comparatif');

  /* Montants du comparatif = colonnes de catégories du tableau Données :
     une ligne de 76 944,78 € répartie 73 724,78 Rénovation + 3 220 Étude structure
     doit donner 3 220 € pour Étude structure, pas 76 944,78 €. */
  window.prompt = () => 'Étude structure';
  field('categorie').value = '__add__';
  field('categorie').dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  field('categorie').value = 'Rénovation';
  field('categorie').dispatchEvent(new window.Event('change', { bubbles: true }));
  field('date').value = '2026-02-15';
  field('type').value = 'facture';
  field('numero').value = 'FA-ES-1';
  field('client').value = 'Client Comparatif';
  field('montant').value = '76 944,78';
  field('montant').dispatchEvent(new window.Event('input', { bubbles: true }));
  const esInput = $('#cat-parts [data-part="Étude structure"]');
  eq(!!esInput, true, 'case de répartition Étude structure présente');
  esInput.value = '3220';
  esInput.dispatchEvent(new window.Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  $('#manual-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise(r => setTimeout(r, 20));
  eq(window.__errors, [], 'aucune erreur JS à la saisie répartie');

  window.document.querySelector('[data-tab="compare"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  $('#cmp-cat').value = 'Étude structure';
  $('#cmp-cat').dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  const y2026 = Array.from($('#cmp-years').querySelectorAll('input')).find(c => c.value === '2026');
  if (y2026) {
    y2026.checked = true;
    $('#cmp-years').dispatchEvent(new window.Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 20));
  }
  const fevRow = Array.from($('#compare-tbody').querySelectorAll('tr')).find(tr => tr.textContent.includes('Fév'));
  const normTxt = s => String(s).replace(/[\u202f\u00a0\s]/g, '');
  eq(!!fevRow && normTxt(fevRow.textContent).includes('3220,00'), true, 'comparatif catégorie : part Étude structure (3 220,00) en fév. 2026');
  eq(!!fevRow && normTxt(fevRow.textContent).includes('76944,78'), false, 'comparatif catégorie : montant HT total de la ligne non utilisé');

  eq($('#data-tbody').querySelectorAll('tr').length > 0, true, 'tableau de données rempli');
  eq($('#data-table thead').textContent.includes('Rénovation') && $('#data-table thead').textContent.includes('Gros-Œuvre'),
    true, 'colonnes Rénovation / Gros-Œuvre dans le tableau');
  eq($('#data-table thead').textContent.includes('Maçonnerie'), true, 'colonne des catégories personnalisées dans le tableau');

  /* Ligne de totaux suivant la recherche */
  eq($('#data-total-row').textContent.includes('Total'), true, 'ligne de totaux sous les lignes enregistrées');
  $('#f-search').value = 'Client Comparatif';
  $('#f-search').dispatchEvent(new window.Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  const totTxt = normTxt($('#data-total-row').textContent);
  eq(totTxt.includes('76944,78'), true, 'total Montant HT suit la recherche (76 944,78)');
  eq(totTxt.includes('3220,00'), true, 'total Étude structure suit la recherche (3 220,00)');
  eq(totTxt.includes('73724,78'), true, 'total Rénovation suit la recherche (73 724,78)');
  $('#f-search').value = 'zzzzaucun';
  $('#f-search').dispatchEvent(new window.Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq($('#data-total-row').textContent.trim(), '', 'pas de ligne de totaux sans résultat');
  $('#f-search').value = '';
  $('#f-search').dispatchEvent(new window.Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  eq($('#data-total-row').textContent.includes('Total'), true, 'totaux réaffichés après effacement de la recherche');

  console.log(failures === 0 ? '\n✅ Parcours UI complet validé' : `\n❌ ${failures} échec(s)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(err => { console.error('ERREUR:', err); process.exit(1); });

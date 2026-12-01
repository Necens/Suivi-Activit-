/* Application Suivi du Chiffre d'Affaires */
(function () {
  'use strict';

  const U = window.Utils, X = window.XlsxReader, C = window.Charts, I = window.Importer;

  const STORE_KEY = 'suiviCA.v1';
  const DEFAULT_ACTIVITES = ['Maçonnerie', 'Peinture', 'Plomberie', 'Électricité',
    'Carrelage', 'Couverture', 'Menuiserie', 'Isolation', 'Plâtrerie', 'Terrassement', 'Autre'];

  let records = [];
  let settings = { includeDevis: true, defaultTVA: 20 };
  let filters = { year: 'all', month: 'all', activite: 'all', type: 'all', search: '' };
  let compare = { a: null, b: null };
  let editingId = null;
  let pendingImport = null;
  let currentImport = null;

  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  const typeSelect = () => $('#manual-form select[name="type"]');
  const formField = name => $('#manual-form [name="' + name + '"]');

  /* ---------- Persistance ---------- */

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const data = JSON.parse(raw);
        records = Array.isArray(data.records) ? data.records : [];
        settings = Object.assign({ includeDevis: true, defaultTVA: 20 }, data.settings || {});
      }
    } catch (e) { console.error('Lecture des données impossible', e); }
  }

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ version: 1, records, settings }));
    } catch (e) {
      console.error('Sauvegarde locale impossible', e);
    }
  }

  /* ---------- Calculs ---------- */

  function ttc(rec) {
    const rate = rec.tauxTVA != null ? rec.tauxTVA : settings.defaultTVA;
    return (rec.montantHT || 0) * (1 + rate / 100);
  }

  function countsForCA(rec) {
    if (rec.type === 'facture') return true;
    return rec.type === 'devis' && settings.includeDevis && rec.statut === 'accepte';
  }

  function filtered(all = false) {
    return records.filter(r => {
      if (filters.year !== 'all' && r.date.slice(0, 4) !== filters.year) return false;
      if (filters.month !== 'all' && +r.date.slice(5, 7) !== +filters.month) return false;
      if (filters.activite !== 'all' && (r.activite || '') !== filters.activite) return false;
      if (filters.type !== 'all' && r.type !== filters.type) return false;
      if (filters.search) {
        const q = filters.search.toLowerCase();
        const hay = [r.client, r.numero, r.activite, r.description].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return all ? true : true;
    });
  }

  function filteredCA() {
    return filtered().filter(countsForCA);
  }

  function sum(list) { return list.reduce((s, r) => s + (r.montantHT || 0), 0); }
  function sumTTC(list) { return list.reduce((s, r) => s + ttc(r), 0); }

  function yearsWithData() {
    const set = new Set(records.map(r => r.date.slice(0, 4)));
    return Array.from(set).sort().reverse();
  }

  function activitiesList() {
    const set = new Set(records.map(r => r.activite).filter(Boolean));
    DEFAULT_ACTIVITES.forEach(a => set.add(a));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr'));
  }

  /* ---------- Onglets ---------- */

  function switchTab(name) {
    $$('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
    if (name === 'dashboard') renderDashboard();
    if (name === 'compare') renderCompare();
    if (name === 'data') renderTable();
  }

  /* ---------- Tableau de bord ---------- */

  function renderDashboard() {
    const ca = filteredCA();
    const total = sum(ca);
    const totalTTC = sumTTC(ca);
    const count = ca.length;

    $('#kpi-total').textContent = U.money(total);
    $('#kpi-ttc').textContent = U.money(totalTTC);
    $('#kpi-count').textContent = count.toLocaleString('fr-FR');
    $('#kpi-avg').textContent = U.money(count ? total / count : 0);

    const badge = $('#kpi-delta');
    if (filters.year !== 'all') {
      const prev = { ...filters, year: String(+filters.year - 1) };
      const prevList = records.filter(r => {
        if (r.date.slice(0, 4) !== prev.year) return false;
        if (prev.month !== 'all' && +r.date.slice(5, 7) !== +prev.month) return false;
        if (prev.activite !== 'all' && (r.activite || '') !== prev.activite) return false;
        if (prev.type !== 'all' && r.type !== prev.type) return false;
        return countsForCA(r);
      });
      const prevTotal = sum(prevList);
      if (prevTotal > 0) {
        const delta = (total - prevTotal) / prevTotal * 100;
        badge.style.display = '';
        badge.textContent = (delta >= 0 ? '▲ +' : '▼ ') + U.pct(delta) + ' vs ' + prev.year;
        badge.className = 'kpi-delta ' + (delta >= 0 ? 'up' : 'down');
      } else { badge.style.display = 'none'; }
    } else badge.style.display = 'none';

    renderMonthlyChart(ca);
    renderActivityChart(ca);
    renderClientsChart(ca);
    renderYearsChart(ca);
  }

  function renderMonthlyChart(ca) {
    const canvas = $('#chart-monthly');
    if (filters.year === 'all') {
      const byYear = {};
      ca.forEach(r => { const y = r.date.slice(0, 4); byYear[y] = (byYear[y] || 0) + (r.montantHT || 0); });
      const years = Object.keys(byYear).sort();
      C.bar(canvas, years, [{ label: 'CA HT', values: years.map(y => byYear[y]), color: '#2563eb' }],
        { legend: true, emptyMsg: 'Aucun chiffre d\'affaires sur la période' });
      $('#chart-monthly-title').textContent = 'Chiffre d\'affaires par année';
    } else {
      const byMonth = Array(12).fill(0);
      ca.forEach(r => { byMonth[+r.date.slice(5, 7) - 1] += r.montantHT || 0; });
      C.bar(canvas, U.MONTHS_SHORT, [{ label: 'CA HT ' + filters.year, values: byMonth, color: '#2563eb' }],
        { legend: true, emptyMsg: 'Aucun chiffre d\'affaires en ' + filters.year });
      $('#chart-monthly-title').textContent = 'Chiffre d\'affaires par mois — ' + filters.year;
    }
  }

  function renderActivityChart(ca) {
    const byAct = {};
    ca.forEach(r => {
      const key = r.activite || 'Non renseignée';
      byAct[key] = (byAct[key] || 0) + (r.montantHT || 0);
    });
    const items = Object.entries(byAct)
      .sort((a, b) => b[1] - a[1])
      .map(([label, value], i) => ({ label, value, color: U.PALETTE[i % U.PALETTE.length] }));
    C.doughnut($('#chart-activity'), items);
  }

  function renderClientsChart(ca) {
    const byClient = {};
    ca.forEach(r => {
      const key = r.client || 'Non renseigné';
      byClient[key] = (byClient[key] || 0) + (r.montantHT || 0);
    });
    const top = Object.entries(byClient).sort((a, b) => b[1] - a[1]).slice(0, 5);
    C.bar($('#chart-clients'), top.map(e => e[0]), [{
      label: 'CA HT', values: top.map(e => e[1]), color: '#0ea5e9'
    }], { horizontal: true, legend: false, emptyMsg: 'Aucun client sur la période' });
  }

  function renderYearsChart(ca) {
    const byYear = {};
    ca.forEach(r => { const y = r.date.slice(0, 4); byYear[y] = (byYear[y] || 0) + (r.montantHT || 0); });
    const years = Object.keys(byYear).sort();
    C.bar($('#chart-years'), years, [{ label: 'CA HT', values: years.map(y => byYear[y]), color: '#10b981' }],
      { legend: false, emptyMsg: 'Aucune donnée' });
  }

  /* ---------- Comparatif ---------- */

  function initCompareSelects() {
    const years = yearsWithData();
    if (!years.length) { compare.a = null; compare.b = null; return; }
    const latest = Math.max(...years.map(Number));
    if (!compare.a || !years.includes(compare.a)) compare.a = String(latest);
    if (!compare.b || !years.includes(compare.b)) compare.b = String(latest - 1);
    fillYearSelect($('#cmp-a'), years, compare.a);
    fillYearSelect($('#cmp-b'), years, compare.b);
    compare.a = $('#cmp-a').value;
    compare.b = $('#cmp-b').value;
  }

  function fillYearSelect(sel, years, selected) {
    const all = Array.from(new Set([...years, String(+years[0] - 1), String(+years[0] - 2)])).sort().reverse();
    sel.innerHTML = all.map(y =>
      `<option value="${y}" ${y === selected ? 'selected' : ''}>${y}</option>`).join('');
  }

  function renderCompare() {
    initCompareSelects();
    const wrap = $('#compare-content');
    if (!compare.a || !compare.b) {
      wrap.classList.add('hidden');
      $('#compare-empty').classList.remove('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    $('#compare-empty').classList.add('hidden');

    const ca = filteredCA();
    const months = U.MONTHS_SHORT;
    const vA = Array(12).fill(0), vB = Array(12).fill(0);
    ca.forEach(r => {
      const m = +r.date.slice(5, 7) - 1, y = r.date.slice(0, 4);
      if (y === compare.a) vA[m] += r.montantHT || 0;
      else if (y === compare.b) vB[m] += r.montantHT || 0;
    });
    C.bar($('#chart-compare'), months, [
      { label: compare.a, values: vA, color: '#2563eb' },
      { label: compare.b, values: vB, color: '#f59e0b' }
    ], { legend: true, emptyMsg: 'Aucune donnée pour ces années' });

    const totalA = vA.reduce((s, v) => s + v, 0);
    const totalB = vB.reduce((s, v) => s + v, 0);
    const rows = months.map((mo, i) => compareRow(mo, vA[i], vB[i]));
    rows.push(compareRow('<strong>Total</strong>', totalA, totalB, true));
    $('#compare-tbody').innerHTML = rows.join('');
    $('#compare-head-a').textContent = compare.a;
    $('#compare-head-b').textContent = compare.b;
  }

  function compareRow(label, a, b, isTotal) {
    const diff = a - b;
    const pctv = b > 0 ? (diff / b * 100) : null;
    const cls = diff > 0 ? 'up' : diff < 0 ? 'down' : '';
    const sign = diff > 0 ? '+' : '';
    const pctTxt = pctv == null ? '—' : (pctv > 0 ? '+' : '') + U.pct(pctv);
    return `<tr class="${isTotal ? 'total-row' : ''}">
      <td>${label}</td>
      <td class="num">${U.money(a)}</td>
      <td class="num">${U.money(b)}</td>
      <td class="num ${cls}">${sign}${U.money(diff)}</td>
      <td class="num ${cls}">${pctTxt}</td>
    </tr>`;
  }

  /* ---------- Tableau des données ---------- */

  let sortKey = 'date', sortDir = -1;

  function renderTable() {
    const list = filtered().sort((a, b) => {
      let va = a[sortKey], vb = b[sortKey];
      if (sortKey === 'montantHT') { va = a.montantHT || 0; vb = b.montantHT || 0; }
      if (sortKey === 'ttc') { va = ttc(a); vb = ttc(b); }
      if (typeof va === 'string') return sortDir * va.localeCompare(String(vb), 'fr');
      return sortDir * ((va || 0) - (vb || 0));
    });

    $('#table-count').textContent = list.length + ' ligne' + (list.length > 1 ? 's' : '');
    const body = $('#data-tbody');
    if (!list.length) {
      body.innerHTML = '<tr><td colspan="10" class="empty-cell">Aucune ligne. Importez un fichier CSV/Excel ou ajoutez une saisie manuelle.</td></tr>';
      return;
    }
    body.innerHTML = list.map(r => `
      <tr data-id="${r.id}">
        <td>${formatDateFr(r.date)}</td>
        <td><span class="tag ${r.type}">${r.type === 'facture' ? 'Facture' : 'Devis'}</span></td>
        <td>${esc(r.numero)}</td>
        <td>${esc(r.client)}</td>
        <td>${esc(r.activite)}</td>
        <td class="num">${U.money(r.montantHT || 0)}</td>
        <td class="num">${r.tauxTVA != null ? U.pct(r.tauxTVA) : '—'}</td>
        <td class="num">${U.money(ttc(r))}</td>
        <td>${statutLabel(r)}</td>
        <td class="row-actions">
          <button class="icon-btn edit" title="Modifier">✏️</button>
          <button class="icon-btn del" title="Supprimer">🗑️</button>
        </td>
      </tr>`).join('');
  }

  function statutLabel(r) {
    if (r.type !== 'devis') return '<span class="tag facture">Comptabilisée</span>';
    if (r.statut === 'accepte') return '<span class="tag accepte">Accepté</span>';
    if (r.statut === 'refuse') return '<span class="tag refuse">Refusé</span>';
    return '<span class="tag attente">En attente</span>';
  }

  function formatDateFr(iso) {
    if (!iso || iso.length < 10) return iso || '';
    return iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;')
      .replace(/</g, '&lt;').replace(/>/g, '&lt;').replace(/"/g, '&quot;');
  }

  /* ---------- Formulaire manuel ---------- */

  function fillActivityDatalist() {
    $('#dl-activite').innerHTML = activitiesList().map(a => `<option value="${esc(a)}">`).join('');
  }

  function submitManual(e) {
    e.preventDefault();
    const f = $('#manual-form');
    const date = U.parseDate(formField('date').value);
    const ht = U.parseNumber(formField('montant').value);
    if (!date || ht == null) { toast('Date et montant HT sont obligatoires.', true); return; }
    const rec = {
      id: editingId || U.uid(),
      date,
      type: typeSelect().value,
      numero: formField('numero').value.trim(),
      client: formField('client').value.trim(),
      activite: formField('activite').value.trim(),
      montantHT: ht,
      tauxTVA: U.parseNumber(formField('tva').value),
      statut: typeSelect().value === 'devis' ? formField('statut').value : '',
      description: formField('description').value.trim()
    };
    if (editingId) {
      const idx = records.findIndex(r => r.id === editingId);
      if (idx >= 0) records[idx] = rec;
      toast('Ligne modifiée.');
    } else {
      records.push(rec);
      toast('Ligne ajoutée.');
    }
    editingId = null;
    f.reset();
    formField('date').value = U.todayISO();
    formField('tva').value = settings.defaultTVA;
    updateStatutVisibility();
    save();
    refreshAll();
  }

  function startEdit(id) {
    const r = records.find(x => x.id === id);
    if (!r) return;
    editingId = id;
    const f = $('#manual-form');
    formField('date').value = r.date;
    typeSelect().value = r.type;
    formField('numero').value = r.numero || '';
    formField('client').value = r.client || '';
    formField('activite').value = r.activite || '';
    formField('montant').value = r.montantHT != null ? r.montantHT : '';
    formField('tva').value = r.tauxTVA != null ? r.tauxTVA : '';
    formField('statut').value = r.statut || 'attente';
    formField('description').value = r.description || '';
    updateStatutVisibility();
    switchTab('data');
    formField('date').focus();
    $('#btn-save-manual').textContent = 'Mettre à jour';
    $('#btn-cancel-edit').classList.remove('hidden');
  }

  function cancelEdit() {
    editingId = null;
    const f = $('#manual-form');
    f.reset();
    formField('date').value = U.todayISO();
    formField('tva').value = settings.defaultTVA;
    updateStatutVisibility();
    $('#btn-save-manual').textContent = 'Ajouter';
    $('#btn-cancel-edit').classList.add('hidden');
  }

  function updateStatutVisibility() {
    const isDevis = typeSelect().value === 'devis';
    $('#statut-field').classList.toggle('hidden', !isDevis);
  }

  function deleteRecord(id) {
    const r = records.find(x => x.id === id);
    if (!r) return;
    if (!confirm('Supprimer cette ligne (' + (r.type === 'facture' ? 'Facture' : 'Devis') +
      ' ' + (r.numero || '') + ' du ' + formatDateFr(r.date) + ') ?')) return;
    records = records.filter(x => x.id !== id);
    if (editingId === id) cancelEdit();
    save();
    refreshAll();
    toast('Ligne supprimée.');
  }

  /* ---------- Import ---------- */

  async function handleFiles(fileList) {
    const file = fileList && fileList[0];
    if (!file) return;
    try {
      let sheets;
      const name = file.name.toLowerCase();
      if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) {
        sheets = await X.parseXlsx(await file.arrayBuffer());
      } else if (name.endsWith('.xls')) {
        const buf = await file.arrayBuffer();
        const sig = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
        if (sig[0] === 0xD0 && sig[1] === 0xCF) {
          sheets = window.XlsReader.parseXls(buf);
        } else if (sig[0] === 0x50 && sig[1] === 0x4B) {
          sheets = await X.parseXlsx(buf);
        } else {
          const text = await file.text();
          if (text.trimStart().startsWith('<')) {
            sheets = window.XlsReader.parseHtmlTable(text);
          } else {
            sheets = [{ name: file.name, rows: U.parseCSV(text) }];
          }
        }
      } else if (name.endsWith('.csv') || name.endsWith('.txt')) {
        const text = await file.text();
        sheets = [{ name: file.name, rows: U.parseCSV(text) }];
      } else {
        toast('Format de fichier non reconnu. Utilisez .csv, .xlsx, .xlsm ou .xls.', true);
        return;
      }
      openImportModal(file.name, sheets);
    } catch (err) {
      console.error(err);
      toast('Impossible de lire le fichier : ' + err.message, true);
    }
  }

  const IMPORT_FIELDS = [
    ['date', 'Date *'],
    ['montantHT', 'Montant HT *'],
    ['montantTTC', 'Montant TTC'],
    ['tauxTVA', 'TVA (%)'],
    ['type', 'Type (facture/devis)'],
    ['numero', 'N° pièce'],
    ['client', 'Client'],
    ['activite', 'Activité'],
    ['statut', 'Statut'],
    ['description', 'Description']
  ];

  function openImportModal(fileName, sheets) {
    let sheet = sheets[sheets.length - 1];
    if (sheets.length > 1) {
      const names = sheets.map((s, i) => `${i + 1}. ${s.name} (${s.rows.length} lignes)`).join('\n');
      const choice = prompt('Plusieurs feuilles détectées. Entrez le numéro de la feuille à importer :\n' + names, String(sheets.length));
      const n = parseInt(choice, 10);
      if (isNaN(n) || n < 1 || n > sheets.length) { toast('Import annulé.'); return; }
      sheet = sheets[n - 1];
    }

    const header = I.findHeaderRow(sheet.rows);
    const autoMapping = I.mapHeaders(sheet.rows[header.idx]);
    currentImport = { fileName, rows: sheet.rows, headerIdx: header.idx, mapping: autoMapping };
    $('#import-file-name').textContent = fileName;
    buildMappingUI();
    showModal('#modal-import');
    refreshImportPreview();
  }

  function columnCount(rows) {
    let max = 0;
    for (let i = 0; i < Math.min(rows.length, 50); i++) {
      max = Math.max(max, (rows[i] || []).length);
    }
    return max;
  }

  function buildMappingUI() {
    const { rows, headerIdx, mapping } = currentImport;
    const header = rows[headerIdx] || [];
    const nCols = columnCount(rows);
    const ui = $('#import-mapping-ui');
    ui.innerHTML = '';
    IMPORT_FIELDS.forEach(([field, label]) => {
      const div = document.createElement('div');
      div.className = 'map-field';
      const lab = document.createElement('label');
      lab.textContent = label;
      const sel = document.createElement('select');
      sel.id = 'map-' + field;
      sel.innerHTML = '<option value="">—</option>' +
        Array.from({ length: nCols }, (_, i) => {
          const h = String(header[i] == null ? '' : header[i]).trim();
          return '<option value="' + i + '">' + esc(h || 'Colonne ' + (i + 1)) + '</option>';
        }).join('');
      const mapped = Object.entries(mapping).find(([, f]) => f === field);
      if (mapped) sel.value = mapped[0];
      sel.addEventListener('change', () => {
        applyMapping(field, sel.value);
        refreshImportPreview();
      });
      div.appendChild(lab);
      div.appendChild(sel);
      ui.appendChild(div);
    });
  }

  function applyMapping(field, idxStr) {
    const mapping = currentImport.mapping;
    for (const [k, f] of Object.entries(mapping)) {
      if (f === field) delete mapping[k];
    }
    if (idxStr !== '') {
      delete mapping[idxStr];
      mapping[idxStr] = field;
    }
  }

  function readMapping() {
    const mapping = {};
    IMPORT_FIELDS.forEach(([field]) => {
      const sel = $('#map-' + field);
      if (sel && sel.value !== '') mapping[sel.value] = field;
    });
    return mapping;
  }

  function refreshImportPreview() {
    if (!currentImport) return;
    const { rows, headerIdx } = currentImport;
    const mapping = readMapping();
    const options = {
      defaultType: $('#import-default-type').value,
      defaultTVA: settings.defaultTVA
    };
    const { records: parsed, errors } = I.rowsToRecords(rows, mapping, headerIdx, options);

    const skipDup = $('#import-skip-duplicates').checked;
    const existing = new Set(records.map(dupKey));
    let toAdd = parsed, duplicates = 0;
    if (skipDup) {
      toAdd = parsed.filter(r => {
        const k = dupKey(r);
        if (existing.has(k)) { duplicates++; return false; }
        existing.add(k);
        return true;
      });
    }
    pendingImport = toAdd;

    const hasDate = Object.values(mapping).includes('date');
    const hasAmount = Object.values(mapping).some(f => f === 'montantHT' || f === 'montantTTC');
    const warn = $('#import-warning');
    if (!hasDate || !hasAmount) {
      warn.textContent = !hasAmount
        ? '⚠️ Assignez une colonne « Montant HT » (ou TTC) pour pouvoir importer.'
        : '⚠️ Assignez une colonne « Date » pour pouvoir importer.';
      $('#import-confirm').disabled = true;
    } else {
      warn.textContent = '';
      $('#import-confirm').disabled = parsed.length === 0 && errors.length === 0;
    }

    $('#import-stats').innerHTML =
      `${parsed.length} ligne${parsed.length > 1 ? 's' : ''} prête${parsed.length > 1 ? 's' : ''}` +
      (errors.length ? ` · ${errors.length} ignorée${errors.length > 1 ? 's' : ''} (date ou montant invalide)` : '') +
      (duplicates ? ` · ${duplicates} doublon${duplicates > 1 ? 's' : ''} ignoré${duplicates > 1 ? 's' : ''}` : '');
    $('#import-preview').innerHTML = previewTable(parsed.slice(0, 8), errors.slice(0, 3));
  }

  function previewTable(recs, errs) {
    let html = '<table class="mini-table"><thead><tr><th>Date</th><th>Type</th><th>N°</th><th>Client</th><th>Activité</th><th>HT</th><th>TTC</th><th>Statut</th></tr></thead><tbody>';
    for (const r of recs) {
      html += `<tr><td>${formatDateFr(r.date)}</td><td>${r.type}</td><td>${esc(r.numero)}</td><td>${esc(r.client)}</td><td>${esc(r.activite)}</td><td class="num">${U.money(r.montantHT || 0)}</td><td class="num">${U.money(ttc(r))}</td><td>${statutLabel(r)}</td></tr>`;
    }
    for (const e of errs) {
      html += `<tr class="err-row"><td colspan="8">Ligne ${e.line} ignorée : ${e.reason}</td></tr>`;
    }
    return html + '</tbody></table>';
  }

  function dupKey(r) {
    return [r.type, (r.numero || '').toLowerCase(), r.date, Math.round((r.montantHT || 0) * 100)].join('|');
  }

  function confirmImport() {
    if (!pendingImport || !pendingImport.length) { closeModal('#modal-import'); toast('Aucune nouvelle ligne à importer.', true); return; }
    records = records.concat(pendingImport.map(r => Object.assign({ id: U.uid() }, r)));
    save();
    closeModal('#modal-import');
    toast(pendingImport.length + ' ligne' + (pendingImport.length > 1 ? 's' : '') + ' importée' + (pendingImport.length > 1 ? 's' : '') + '.');
    pendingImport = null;
    refreshAll();
    switchTab('dashboard');
  }

  /* ---------- Export / sauvegarde ---------- */

  function download(fileName, content, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function exportCSV() {
    const head = ['Date', 'Type', 'Numéro', 'Client', 'Activité', 'Montant HT', 'TVA (%)', 'Montant TTC', 'Statut', 'Description'];
    const lines = [head.join(';')];
    for (const r of filtered()) {
      lines.push([
        r.date, r.type, r.numero, r.client, r.activite,
        (r.montantHT != null ? r.montantHT.toFixed(2) : ''),
        (r.tauxTVA != null ? r.tauxTVA : ''),
        ttc(r).toFixed(2), r.statut, r.description
      ].map(v => {
        v = String(v == null ? '' : v);
        return /[";\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(';'));
    }
    download('suivi-ca-export.csv', '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
    toast('Export CSV téléchargé.');
  }

  function exportJSON() {
    download('suivi-ca-sauvegarde-' + U.todayISO() + '.json',
      JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), settings, records }, null, 2),
      'application/json');
    toast('Sauvegarde téléchargée.');
  }

  function importJSON(file) {
    file.text().then(text => {
      try {
        const data = JSON.parse(text);
        if (!Array.isArray(data.records)) throw new Error('Fichier de sauvegarde invalide');
        if (!confirm('Remplacer les ' + records.length + ' lignes actuelles par les ' +
          data.records.length + ' lignes de la sauvegarde ?')) return;
        records = data.records.map(r => Object.assign({ id: U.uid() }, r));
        if (data.settings) settings = Object.assign(settings, data.settings);
        save();
        refreshAll();
        toast('Sauvegarde restaurée.');
      } catch (e) {
        toast('Erreur : ' + e.message, true);
      }
    });
  }

  function downloadTemplate() {
    const head = ['Date', 'Type', 'Numéro', 'Client', 'Activité', 'Montant HT', 'TVA (%)', 'Montant TTC', 'Statut', 'Description'];
    const rows = [
      ['15/01/2025', 'Facture', 'FA-2025-001', 'M. Dupont', 'Maçonnerie', '4500,00', '20', '5400,00', '', 'Extension terrasse'],
      ['20/01/2025', 'Devis', 'DE-2025-014', 'Mme Martin', 'Peinture', '1200,00', '20', '1440,00', 'Accepté', 'Rafraîchissement salon'],
      ['05/02/2025', 'Facture', 'FA-2025-002', 'SCI Bellevue', 'Plomberie', '890,50', '20', '1068,60', '', 'Réparation fuite']
    ];
    download('modele-import-suivi-ca.csv', '\uFEFF' + [head.join(';')].concat(rows.map(r => r.join(';'))).join('\r\n'),
      'text/csv;charset=utf-8');
    toast('Modèle téléchargé.');
  }

  function loadSample() {
    if (records.length && !confirm('Ajouter des données d\'exemple aux données existantes ?')) return;
    const acts = ['Maçonnerie', 'Peinture', 'Plomberie', 'Électricité', 'Carrelage'];
    const clients = ['M. Dupont', 'Mme Martin', 'SCI Bellevue', 'M. Bernard', 'Mairie de Rennes'];
    const now = new Date();
    const base = [];
    for (let y = 0; y < 2; y++) {
      const year = now.getFullYear() - y;
      for (let m = 1; m <= 12; m++) {
        if (year === now.getFullYear() && m > now.getMonth() + 1) break;
        const n = 2 + Math.floor(Math.random() * 3);
        for (let k = 0; k < n; k++) {
          const act = acts[Math.floor(Math.random() * acts.length)];
          const amount = Math.round((800 + Math.random() * 7000) * 100) / 100;
          base.push({
            id: U.uid(),
            date: year + '-' + U.pad2(m) + '-' + U.pad2(1 + Math.floor(Math.random() * 27)),
            type: 'facture',
            numero: 'FA-' + year + '-' + U.pad2(m) + U.pad2(k + 1),
            client: clients[Math.floor(Math.random() * clients.length)],
            activite: act,
            montantHT: amount,
            tauxTVA: 20,
            statut: '',
            description: ''
          });
        }
      }
    }
    records = records.concat(base);
    save();
    refreshAll();
    toast(base.length + ' lignes d\'exemple ajoutées.');
  }

  function clearAll() {
    if (!records.length) return;
    if (!confirm('Supprimer TOUTES les données (' + records.length + ' lignes) ? Cette action est irréversible.')) return;
    records = [];
    save();
    refreshAll();
    toast('Données supprimées.');
  }

  /* ---------- Filtres & rafraîchissement ---------- */

  function refreshFilters() {
    const years = yearsWithData();
    const ySel = $('#f-year');
    const keepY = filters.year;
    ySel.innerHTML = '<option value="all">Toutes</option>' +
      years.map(y => `<option value="${y}" ${y === keepY ? 'selected' : ''}>${y}</option>`).join('');
    if (keepY !== 'all' && !years.includes(keepY)) { filters.year = 'all'; ySel.value = 'all'; }

    const acts = activitiesList();
    const aSel = $('#f-activite');
    aSel.innerHTML = '<option value="all">Toutes</option>' +
      acts.map(a => `<option value="${esc(a)}" ${a === filters.activite ? 'selected' : ''}>${esc(a)}</option>`).join('');
    if (filters.activite !== 'all' && !acts.includes(filters.activite)) {
      filters.activite = 'all'; aSel.value = 'all';
    }
    $('#f-type').value = filters.type;
    $('#f-month').value = filters.month;
  }

  function refreshAll() {
    refreshFilters();
    fillActivityDatalist();
    updateEmptyState();
    renderDashboard();
    renderTable();
    initCompareSelects();
    if ($('#view-compare').classList.contains('active')) renderCompare();
  }

  function updateEmptyState() {
    $('#empty-state').classList.toggle('hidden', records.length > 0);
  }

  /* ---------- Modales & toast ---------- */

  function showModal(sel) { $(sel).classList.remove('hidden'); }
  function closeModal(sel) { $(sel).classList.add('hidden'); }

  let toastTimer = null;
  function toast(msg, isError) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = 'toast'; }, 3800);
  }

  /* ---------- Initialisation ---------- */

  function bindEvents() {
    $$('.tab-btn').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

    $('#f-year').addEventListener('change', e => { filters.year = e.target.value; renderDashboard(); renderTable(); });
    $('#f-month').addEventListener('change', e => { filters.month = e.target.value; renderDashboard(); renderTable(); });
    $('#f-activite').addEventListener('change', e => { filters.activite = e.target.value; renderDashboard(); renderTable(); });
    $('#f-type').addEventListener('change', e => { filters.type = e.target.value; renderDashboard(); renderTable(); });
    $('#f-search').addEventListener('input', e => { filters.search = e.target.value.trim(); renderTable(); });

    $('#btn-import').addEventListener('click', () => $('#file-input').click());
    $('#btn-import2').addEventListener('click', () => $('#file-input').click());
    $('#btn-template-empty').addEventListener('click', e => { e.preventDefault(); downloadTemplate(); });
    $('#file-input').addEventListener('change', e => { handleFiles(e.target.files); e.target.value = ''; });
    $('#empty-import').addEventListener('click', () => $('#file-input').click());
    $('#empty-sample').addEventListener('click', loadSample);

    $('#btn-template').addEventListener('click', downloadTemplate);
    $('#btn-export-csv').addEventListener('click', exportCSV);
    $('#btn-export-json').addEventListener('click', exportJSON);
    $('#restore-input').addEventListener('change', e => { if (e.target.files[0]) importJSON(e.target.files[0]); e.target.value = ''; });
    $('#btn-clear').addEventListener('click', clearAll);

    $('#manual-form').addEventListener('submit', submitManual);
    typeSelect().addEventListener('change', updateStatutVisibility);
    $('#btn-cancel-edit').addEventListener('click', cancelEdit);

    $('#data-tbody').addEventListener('click', e => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      if (e.target.closest('.del')) deleteRecord(tr.dataset.id);
      else if (e.target.closest('.edit')) startEdit(tr.dataset.id);
    });

    $('#data-table thead').addEventListener('click', e => {
      const th = e.target.closest('th[data-sort]');
      if (!th) return;
      const key = th.dataset.sort;
      sortDir = sortKey === key ? -sortDir : -1;
      sortKey = key;
      renderTable();
    });

    $('#import-confirm').addEventListener('click', confirmImport);
    $('#import-cancel').addEventListener('click', () => { closeModal('#modal-import'); pendingImport = null; currentImport = null; });
    $('#import-default-type').addEventListener('change', () => refreshImportPreview());
    $('#import-skip-duplicates').addEventListener('change', () => refreshImportPreview());
    $$('.modal-close').forEach(b => b.addEventListener('click', e => {
      closeModal('#' + e.target.closest('.modal').id);
      pendingImport = null;
    }));

    const cmpA = $('#cmp-a'), cmpB = $('#cmp-b');
    cmpA.addEventListener('change', () => { compare.a = cmpA.value; renderCompare(); });
    cmpB.addEventListener('change', () => { compare.b = cmpB.value; renderCompare(); });

    $('#opt-include-devis').addEventListener('change', e => {
      settings.includeDevis = e.target.checked;
      save();
      renderDashboard();
      if ($('#view-compare').classList.contains('active')) renderCompare();
    });

    let rt = null;
    window.addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        renderDashboard();
        if ($('#view-compare').classList.contains('active')) renderCompare();
      }, 200);
    });
  }

  function init() {
    load();
    bindEvents();
    formField('date').value = U.todayISO();
    formField('tva').value = settings.defaultTVA;
    $('#opt-include-devis').checked = settings.includeDevis;
    updateStatutVisibility();
    refreshAll();
  }

  document.addEventListener('DOMContentLoaded', init);
})();

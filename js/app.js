/* Application Suivi du Chiffre d'Affaires — Rénovation / Gros-Œuvre */
(function () {
  'use strict';

  const U = window.Utils, X = window.XlsxReader, XL = window.XlsReader,
    PR = window.PdfReader, I = window.Importer, C = window.Charts;

  const STORE_KEY = 'suiviCA.v2';

  let records = [];
  let settings = { includeDevis: true, defaultTVA: 20 };
  let filters = { year: 'all', month: 'all', categorie: 'all', type: 'all', search: '' };
  let compareYears = [];
  /* Filtres propres au comparatif, indépendants du tableau de bord */
  let cmpFilters = { month: 'all', categorie: 'all' };
  let editingId = null;
  let pendingImport = null;
  let currentImport = null;
  let pdfCandidates = [];

  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  const typeSelect = () => $('#manual-form select[name="type"]');
  const formField = name => $('#manual-form [name="' + name + '"]');

  /* ---------- Calculs Rénovation / Gros-Œuvre ---------- */

  const CAT_RENO = 'Rénovation', CAT_GO = 'Gros-Œuvre';

  /* Répartition d'une ligne entre catégories : une facture de catégorie
     Rénovation dont une part est saisie en « Dont Gros-Œuvre » alimente les deux. */
  function recordParts(rec) {
    if (rec.repartition && Object.keys(rec.repartition).length) {
      const parts = {};
      for (const [k, v] of Object.entries(rec.repartition)) {
        const n = +v || 0;
        if (n > 0) parts[k] = n;
      }
      if (Object.keys(parts).length) return parts;
    }
    const ht = rec.montantHT || 0;
    const go = rec.montantGO || 0;
    const cat = rec.categorie || CAT_RENO;
    if (cat === CAT_RENO && go > 0) return { [CAT_RENO]: ht - go, [CAT_GO]: go };
    return { [cat]: ht };
  }

  function sumCategory(list, cat) {
    let s = 0;
    list.forEach(r => { const p = recordParts(r); if (p[cat]) s += p[cat]; });
    return s;
  }

  /* ---------- Catégories & sous-catégories ---------- */

  function ensureCategory(nom) {
    nom = String(nom || '').trim();
    if (!nom) return null;
    let cat = settings.categories.find(c => c.nom === nom);
    if (!cat) {
      cat = { nom };
      settings.categories.push(cat);
    }
    return cat;
  }

  const ADD_OPT = '__add__';

  function catOptions(selected) {
    return '<option value="">—</option>' + settings.categories.map(c =>
      `<option value="${esc(c.nom)}" ${c.nom === selected ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')
      + `<option value="${ADD_OPT}">＋ Ajouter une catégorie…</option>`;
  }

  /* ---------- Persistance ---------- */

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const data = JSON.parse(raw);
        records = Array.isArray(data.records) ? data.records : [];
        settings = Object.assign({ includeDevis: true, defaultTVA: 20, categories: [] }, data.settings || {});
      }
    } catch (e) { console.error('Lecture des données impossible', e); }
    console.info('Suivi CA : ' + records.length + ' ligne(s) chargée(s) depuis le navigateur');
    if (!Array.isArray(settings.categories)) settings.categories = [];
    if (!settings.categories.some(c => c.nom === CAT_RENO)) settings.categories.unshift({ nom: CAT_RENO });
    if (!settings.categories.some(c => c.nom === CAT_GO)) settings.categories.splice(1, 0, { nom: CAT_GO });
    settings.categories.forEach(c => { delete c.sousCategories; });
    records.forEach(r => {
      if (r.montantGO == null) r.montantGO = 0;
      if (r.activite) {
        if (!r.categorie) r.categorie = r.activite;
        delete r.activite;
      }
      const sub = String(r.sousCategorie || '').trim();
      if (sub) {
        r.categorie = sub;
        delete r.sousCategorie;
      }
      r.categorie = String(r.categorie || '').trim() || CAT_RENO;
      ensureCategory(r.categorie);
    });
  }

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ version: 2, records, settings }));
    } catch (e) {
      console.error('Sauvegarde locale impossible', e);
    }
  }

  /* ---------- Filtres ---------- */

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
      if (filters.categorie !== 'all' && !(recordParts(r)[filters.categorie] > 0)) return false;
      if (filters.type !== 'all' && r.type !== filters.type) return false;
      if (filters.search) {
        const q = filters.search.toLowerCase();
        const hay = [r.client, r.numero, r.categorie, r.description].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function filteredCA() {
    return filtered().filter(countsForCA);
  }

  function sumBy(list, fn) { return list.reduce((s, r) => s + fn(r), 0); }

  function yearsWithData() {
    const set = new Set(records.map(r => r.date.slice(0, 4)));
    return Array.from(set).sort().reverse();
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

  let chartBreakdown = 'total';

  function renderChartBreakdownSelect() {
    const sel = $('#chart-cat-select');
    if (!sel) return;
    const customs = settings.categories.filter(c => c.nom !== CAT_RENO && c.nom !== CAT_GO);
    const valid = chartBreakdown === 'total' || chartBreakdown === 'all'
      || settings.categories.some(c => c.nom === chartBreakdown);
    if (!valid) chartBreakdown = 'total';
    sel.innerHTML = '<option value="total">Total</option>'
      + '<option value="all">Toutes les catégories</option>'
      + settings.categories.map(c => `<option value="${esc(c.nom)}">${esc(c.nom)}</option>`).join('');
    sel.value = chartBreakdown;
  }

  function renderDashboard() {
    const ca = filteredCA();
    const total = sumBy(ca, r => r.montantHT || 0);

    $('#kpi-total').textContent = U.money(total);

    const catWrap = $('#kpi-cats');
    if (catWrap) {
      catWrap.innerHTML = settings.categories
        .map(c => `<div class="kpi card"><div class="kpi-label">CA HT ${esc(c.nom)}</div><div class="kpi-value">${U.money(sumCategory(ca, c.nom))}</div></div>`)
        .join('');
    }

    const badge = $('#kpi-delta');
    if (filters.year !== 'all') {
      const prev = { ...filters, year: String(+filters.year - 1) };
      const prevList = records.filter(r => {
        if (r.date.slice(0, 4) !== prev.year) return false;
        if (prev.month !== 'all' && +r.date.slice(5, 7) !== +prev.month) return false;
        if (prev.categorie !== 'all' && !(recordParts(r)[prev.categorie] > 0)) return false;
        if (prev.type !== 'all' && r.type !== prev.type) return false;
        return countsForCA(r);
      });
      const prevTotal = sumBy(prevList, r => r.montantHT || 0);
      if (prevTotal > 0) {
        const delta = (total - prevTotal) / prevTotal * 100;
        badge.style.display = '';
        badge.textContent = (delta >= 0 ? '▲ +' : '▼ ') + U.pct(delta) + ' vs ' + prev.year;
        badge.className = 'kpi-delta ' + (delta >= 0 ? 'up' : 'down');
      } else { badge.style.display = 'none'; }
    } else badge.style.display = 'none';

    renderChartBreakdownSelect();
    renderMonthlyChart(ca);
    renderCategoriesChart(ca);
    renderClientsChart(ca);
    renderYearsChart(ca);
  }

  function monthSeries(ca, year, fn) {
    const v = Array(12).fill(0);
    ca.forEach(r => {
      if (r.date.slice(0, 4) !== year) return;
      v[+r.date.slice(5, 7) - 1] += fn(r);
    });
    return v;
  }

  function renderMonthlyChart(ca) {
    const canvas = $('#chart-monthly');
    const perYear = filters.year === 'all';
    const labels = perYear
      ? Array.from(new Set(ca.map(r => r.date.slice(0, 4)))).sort()
      : U.MONTHS_SHORT;
    const valuesFor = perYear
      ? fn => labels.map(y => ca.filter(r => r.date.slice(0, 4) === y).reduce((s, r) => s + fn(r), 0))
      : fn => monthSeries(ca, filters.year, fn);

    let series, suffix = '';
    if (chartBreakdown === 'total') {
      series = [{ label: 'CA HT', color: '#2563eb', values: valuesFor(r => r.montantHT || 0) }];
    } else if (chartBreakdown === 'all') {
      series = [
        { label: 'Rénovation', color: '#2563eb', values: valuesFor(r => recordParts(r)[CAT_RENO] || 0) },
        { label: 'Gros-Œuvre', color: '#f59e0b', values: valuesFor(r => recordParts(r)[CAT_GO] || 0) }
      ];
      let ci = 3;
      settings.categories
        .filter(c => c.nom !== CAT_RENO && c.nom !== CAT_GO)
        .forEach(c => {
          if (!valuesFor(r => recordParts(r)[c.nom] || 0).some(v => v > 0)) return;
          series.push({ label: c.nom, color: U.PALETTE[ci % U.PALETTE.length], values: valuesFor(r => recordParts(r)[c.nom] || 0) });
          ci++;
        });
    } else {
      series = [{ label: chartBreakdown, color: '#8b5cf6', values: valuesFor(r => recordParts(r)[chartBreakdown] || 0) }];
      suffix = ' — ' + chartBreakdown;
    }

    C.bar(canvas, labels, series, {
      legend: series.length > 1,
      emptyMsg: perYear ? 'Aucun chiffre d\'affaires sur la période' : 'Aucun chiffre d\'affaires en ' + filters.year
    });
    $('#chart-monthly-title').textContent = (perYear
      ? 'Chiffre d\'affaires par année'
      : 'Chiffre d\'affaires par mois — ' + filters.year) + suffix;
  }

  function renderCategoriesChart(ca) {
    const byCat = {};
    ca.forEach(r => {
      const parts = recordParts(r);
      for (const k in parts) byCat[k] = (byCat[k] || 0) + parts[k];
    });
    const items = Object.entries(byCat).filter(e => e[1] > 0)
      .sort((a, b) => b[1] - a[1]).slice(0, 8)
      .map((e, i) => ({ label: e[0], value: e[1], color: U.PALETTE[i % U.PALETTE.length] }));
    C.doughnut($('#chart-categories'), items);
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
    const years = Array.from(new Set(ca.map(r => r.date.slice(0, 4)))).sort();
    const byYear = y => ca.filter(r => r.date.slice(0, 4) === y);
    const series = [
      { label: 'Rénovation', color: '#10b981', values: years.map(y => sumCategory(byYear(y), CAT_RENO)) },
      { label: 'Gros-Œuvre', color: '#f59e0b', values: years.map(y => sumCategory(byYear(y), CAT_GO)) }
    ];
    let ci = 3;
    settings.categories
      .filter(c => c.nom !== CAT_RENO && c.nom !== CAT_GO)
      .forEach(c => {
        if (sumCategory(ca, c.nom) <= 0) return;
        series.push({
          label: c.nom,
          color: U.PALETTE[ci % U.PALETTE.length],
          values: years.map(y => sumCategory(byYear(y), c.nom))
        });
        ci++;
      });
    C.bar($('#chart-years'), years, series, { legend: true, emptyMsg: 'Aucune donnée' });
  }

  /* ---------- Comparatif multi-années ---------- */

  /* Base CA du comparatif : uniquement ses propres filtres (mois, catégorie),
     jamais ceux du tableau de bord. */
  function compareCA() {
    return records.filter(r => {
      if (cmpFilters.month !== 'all' && +r.date.slice(5, 7) !== +cmpFilters.month) return false;
      if (cmpFilters.categorie !== 'all' && !(recordParts(r)[cmpFilters.categorie] > 0)) return false;
      return countsForCA(r);
    });
  }

  function refreshCompareFilters() {
    const mSel = $('#cmp-month');
    if (mSel) mSel.value = cmpFilters.month;
    const cSel = $('#cmp-cat');
    if (!cSel) return;
    cSel.innerHTML = '<option value="all">Toutes</option>' +
      settings.categories.map(c => `<option value="${esc(c.nom)}" ${c.nom === cmpFilters.categorie ? 'selected' : ''}>${esc(c.nom)}</option>`).join('');
    if (cmpFilters.categorie !== 'all' && !settings.categories.some(c => c.nom === cmpFilters.categorie)) cmpFilters.categorie = 'all';
    cSel.value = cmpFilters.categorie;
  }

  function initCompareYears() {
    const years = yearsWithData();
    const wrap = $('#cmp-years');
    if (!years.length) { compareYears = []; wrap.innerHTML = ''; return; }
    const latest = Math.max(...years.map(Number));
    if (!compareYears.length || !compareYears.every(y => years.includes(y))) {
      compareYears = [String(latest), String(latest - 1)];
    }
    wrap.innerHTML = years.map(y =>
      `<label class="cmp-check"><input type="checkbox" value="${y}" ${compareYears.includes(y) ? 'checked' : ''}> ${y}</label>`
    ).join('');
    wrap.onchange = () => {
      compareYears = Array.from(wrap.querySelectorAll('input:checked')).map(i => i.value).sort();
      renderCompare();
    };
  }

  function renderCompare() {
    initCompareYears();
    refreshCompareFilters();
    const wrap = $('#compare-content');
    if (!compareYears.length) {
      wrap.classList.add('hidden');
      $('#compare-empty').classList.remove('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    $('#compare-empty').classList.add('hidden');

    const ca = compareCA();
    const months = U.MONTHS_SHORT;
    const palette = ['#2563eb', '#f59e0b', '#10b981', '#8b5cf6', '#ec4899', '#0ea5e9', '#84cc16', '#ef4444'];
    /* Valeurs = celles des colonnes de catégories du tableau « Données » :
       la part de la catégorie choisie, pas le montant HT total de la ligne. */
    const valFn = cmpFilters.categorie !== 'all'
      ? r => recordParts(r)[cmpFilters.categorie] || 0
      : r => r.montantHT || 0;
    const series = compareYears.map((y, i) => ({
      label: y,
      color: palette[i % palette.length],
      values: monthSeries(ca, y, valFn)
    }));
    C.bar($('#chart-compare'), months, series, { legend: true, emptyMsg: 'Aucune donnée pour ces années' });

    const totals = series.map(s => s.values.reduce((a, b) => a + b, 0));
    const first = totals[0], last = totals[totals.length - 1];
    const diff = last - first;
    const pctv = first > 0 ? (diff / first * 100) : null;
    const pctTxt = pctv == null ? '—' : (pctv > 0 ? '+' : '') + U.pct(pctv);
    const cls = diff > 0 ? 'up' : diff < 0 ? 'down' : '';
    const sign = diff > 0 ? '+' : '';

    let head = '<th>Mois</th>';
    compareYears.forEach(y => { head += `<th class="num">${y}</th>`; });
    head += '<th class="num">Écart %</th>';
    $('#compare-head').innerHTML = head;

    let rows = '';
    months.forEach((mo, i) => {
      let row = `<tr><td>${mo}</td>`;
      series.forEach(s => { row += `<td class="num">${U.money(s.values[i])}</td>`; });
      row += '<td class="num"></td></tr>';
      rows += row;
    });
    rows += `<tr class="total-row"><td><strong>Total</strong></td>`;
    totals.forEach(t => { rows += `<td class="num">${U.money(t)}</td>`; });
    rows += `<td class="num ${cls}">${sign}${pctTxt}</td></tr>`;
    $('#compare-tbody').innerHTML = rows;
  }

  /* ---------- Tableau des données ---------- */

  let sortKey = 'date', sortDir = -1;

  function renderTable() {
    const list = filtered().sort((a, b) => {
      let va, vb;
      if (sortKey === 'montantHT') { va = a.montantHT || 0; vb = b.montantHT || 0; }
      else if (sortKey === 'ttc') { va = ttc(a); vb = ttc(b); }
      else { va = a[sortKey]; vb = b[sortKey]; }
      if (typeof va === 'string') return sortDir * va.localeCompare(String(vb), 'fr');
      return sortDir * ((va || 0) - (vb || 0));
    });

    $('#table-count').textContent = list.length + ' ligne' + (list.length > 1 ? 's' : '');
    const catNames = settings.categories.map(c => c.nom);
    $('#data-table thead tr').innerHTML = [
      '<th data-sort="date">Date</th>',
      '<th data-sort="type">Type</th>',
      '<th>N°</th>',
      '<th>Client</th>',
      '<th data-sort="categorie">Catégorie</th>',
      '<th data-sort="montantHT" class="num">Montant HT</th>'
    ].concat(catNames.map(n => `<th class="num">${esc(n)}</th>`)).concat(['<th></th>']).join('');
    const body = $('#data-tbody');
    const totalRow = $('#data-total-row');
    if (!list.length) {
      body.innerHTML = `<tr><td colspan="${7 + catNames.length}" class="empty-cell">Aucune ligne. Importez des PDF de factures ou ajoutez une saisie manuelle.</td></tr>`;
      totalRow.innerHTML = '';
      return;
    }
    /* Ligne de totaux : suit la recherche et les filtres (même sélection que les lignes affichées) */
    const totalHT = list.reduce((s, r) => s + (r.montantHT || 0), 0);
    const catTotals = catNames.map(n => list.reduce((s, r) => s + (recordParts(r)[n] || 0), 0));
    if (totalRow) totalRow.innerHTML = `<td colspan="5">Total (${list.length})</td>` +
      `<td class="num">${U.money(totalHT)}</td>` +
      catTotals.map(t => `<td class="num">${t ? U.money(t) : '—'}</td>`).join('') +
      '<td></td>';
    body.innerHTML = list.map(r => {
      const parts = recordParts(r);
      return `
      <tr data-id="${r.id}">
        <td>${formatDateFr(r.date)}</td>
        <td><span class="tag ${r.type}">${r.type === 'facture' ? 'Facture' : 'Devis'}</span></td>
        <td>${esc(r.numero)}</td>
        <td>${esc(r.client)}</td>
        <td>${esc(r.categorie)}</td>
        <td class="num">${U.money(r.montantHT || 0)}</td>
        ${catNames.map(n => `<td class="num">${parts[n] ? U.money(parts[n]) : '—'}</td>`).join('')}
        <td class="row-actions">
          <button class="icon-btn edit" title="Modifier">✏️</button>
          <button class="icon-btn del" title="Supprimer">🗑️</button>
        </td>
      </tr>`;
    }).join('');
  }

  function formatDateFr(iso) {
    if (!iso || iso.length < 10) return iso || '';
    return iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;')
      .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ---------- Formulaire manuel ---------- */

  function submitManual(e) {
    e.preventDefault();
    const date = U.parseDate(formField('date').value);
    const { parts, sum } = catPartsFromForm();
    let ht = U.parseNumber(formField('montant').value);
    if (ht == null && sum > 0) ht = sum;
    if (!date || ht == null) { toast('Date et montant HT sont obligatoires.', true); return; }
    const rec = {
      id: editingId || U.uid(),
      date,
      type: typeSelect().value,
      numero: formField('numero').value.trim(),
      client: formField('client').value.trim(),
      categorie: formField('categorie').value || CAT_RENO,
      montantHT: ht,
      montantGO: 0,
      repartition: parts,
      tauxTVA: U.parseNumber(formField('tva').value),
      statut: typeSelect().value === 'devis' ? formField('statut').value : '',
      description: formField('description').value.trim()
    };
    ensureCategory(rec.categorie);
    if (editingId) {
      const idx = records.findIndex(r => r.id === editingId);
      if (idx >= 0) records[idx] = rec;
      toast('Ligne modifiée.');
    } else {
      records.push(rec);
      toast('Ligne ajoutée.');
    }
    editingId = null;
    resetForm();
    save();
    refreshAll();
  }

  function resetForm() {
    const f = $('#manual-form');
    f.reset();
    formField('date').value = U.todayISO();
    formField('tva').value = settings.defaultTVA;
    populateFormCategoryOptions();
    renderCatPartsInputs({});
    updateStatutVisibility();
    updateRestHint();
    $('#btn-save-manual').textContent = 'Ajouter';
    $('#btn-cancel-edit').classList.add('hidden');
  }

  function startEdit(id) {
    const r = records.find(x => x.id === id);
    if (!r) return;
    editingId = id;
    formField('date').value = r.date;
    typeSelect().value = r.type;
    formField('numero').value = r.numero || '';
    formField('client').value = r.client || '';
    formField('categorie').value = r.categorie || CAT_RENO;
    formField('montant').value = r.montantHT != null ? r.montantHT : '';
    renderCatPartsInputs(recordParts(r));
    formField('tva').value = r.tauxTVA != null ? r.tauxTVA : '';
    formField('statut').value = r.statut || 'attente';
    formField('description').value = r.description || '';
    updateStatutVisibility();
    updateRestHint();
    switchTab('data');
    formField('date').focus();
    $('#btn-save-manual').textContent = 'Mettre à jour';
    $('#btn-cancel-edit').classList.remove('hidden');
  }

  function updateStatutVisibility() {
    const isDevis = typeSelect().value === 'devis';
    $('#statut-field').classList.toggle('hidden', !isDevis);
  }

  function populateFormCategoryOptions() {
    const catSel = formField('categorie');
    if (!catSel) return;
    const curCat = catSel.value || CAT_RENO;
    catSel.innerHTML = catOptions(curCat);
    if (!Array.from(catSel.options).some(o => o.value === curCat)) catSel.value = CAT_RENO;
    renderCatPartsInputs();
  }

  function renderCatPartsInputs(values) {
    const wrap = $('#cat-parts');
    if (!wrap) return;
    const cur = {};
    $$('#cat-parts [data-part]').forEach(inp => {
      const n = U.parseNumber(inp.value);
      if (n != null && n > 0) cur[inp.dataset.part] = n;
    });
    const vals = values && Object.keys(values).length ? values : cur;
    wrap.innerHTML = settings.categories.map(c => `
      <div class="field">
        <label>${esc(c.nom)}</label>
        <input type="text" inputmode="decimal" data-part="${esc(c.nom)}" value="${vals[c.nom] ? vals[c.nom] : ''}" placeholder="0,00">
      </div>`).join('');
  }

  function catPartsFromForm() {
    const parts = {};
    let sum = 0;
    $$('#cat-parts [data-part]').forEach(inp => {
      const n = U.parseNumber(inp.value);
      if (n != null && n > 0) { parts[inp.dataset.part] = n; sum += n; }
    });
    return { parts, sum: Math.round(sum * 100) / 100 };
  }

  function updateRestHint() {
    const hint = $('#cat-parts-hint');
    if (!hint) return;
    const ht = U.parseNumber(formField('montant').value) || 0;
    const { sum } = catPartsFromForm();
    if (!sum) { hint.textContent = ''; return; }
    const rest = Math.round((ht - sum) * 100) / 100;
    hint.textContent = rest === 0 ? 'Montant HT entièrement réparti.'
      : rest > 0 ? 'Reste à répartir : ' + U.money(rest)
      : 'Répartition supérieure au montant HT de ' + U.money(-rest);
  }

  function syncCatParts(changedPart) {
    const cat = formField('categorie').value || CAT_RENO;
    const ht = U.parseNumber(formField('montant').value);
    if (changedPart === undefined) {
      $$('#cat-parts [data-part]').forEach(inp => {
        inp.value = inp.dataset.part === cat && ht != null ? String(ht) : '';
      });
      return;
    }
    if (changedPart === cat) return;
    const sel = $$('#cat-parts [data-part]').find(inp => inp.dataset.part === cat);
    if (!sel || ht == null) return;
    let others = 0;
    $$('#cat-parts [data-part]').forEach(inp => {
      if (inp.dataset.part === cat) return;
      const n = U.parseNumber(inp.value);
      if (n != null && n > 0) others += n;
    });
    const val = Math.round((ht - others) * 100) / 100;
    sel.value = val === 0 ? '' : String(val);
  }

  function deleteRecord(id) {
    const r = records.find(x => x.id === id);
    if (!r) return;
    if (!confirm('Supprimer cette ligne (' + (r.type === 'facture' ? 'Facture' : 'Devis') +
      ' ' + (r.numero || '') + ' du ' + formatDateFr(r.date) + ') ?')) return;
    records = records.filter(x => x.id !== id);
    if (editingId === id) resetForm();
    save();
    refreshAll();
    toast('Ligne supprimée.');
  }

  /* ---------- Import PDF ---------- */

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const pdfs = files.filter(f => f.name.toLowerCase().endsWith('.pdf'));
    const others = files.filter(f => !f.name.toLowerCase().endsWith('.pdf'));
    try {
      if (pdfs.length) {
        await openPdfModal(pdfs);
        return;
      }
      const file = others[0];
      let sheets;
      const name = file.name.toLowerCase();
      if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) {
        sheets = await X.parseXlsx(await file.arrayBuffer());
      } else if (name.endsWith('.xls')) {
        const buf = await file.arrayBuffer();
        const sig = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
        if (sig[0] === 0xD0 && sig[1] === 0xCF) {
          sheets = XL.parseXls(buf);
        } else if (sig[0] === 0x50 && sig[1] === 0x4B) {
          sheets = await X.parseXlsx(buf);
        } else {
          const text = await file.text();
          if (text.trimStart().startsWith('<')) {
            sheets = XL.parseHtmlTable(text);
          } else {
            sheets = [{ name: file.name, rows: U.parseCSV(text) }];
          }
        }
      } else if (name.endsWith('.csv') || name.endsWith('.txt')) {
        const text = await file.text();
        sheets = [{ name: file.name, rows: U.parseCSV(text) }];
      } else {
        toast('Format de fichier non reconnu. Utilisez des PDF, ou .csv / .xlsx / .xls.', true);
        return;
      }
      openImportModal(file.name, sheets);
    } catch (err) {
      console.error(err);
      toast('Impossible de lire le fichier : ' + err.message, true);
    }
  }

  async function openPdfModal(files) {
    pdfCandidates = [];
    for (const file of files) {
      try {
        const text = await PR.extractText(await file.arrayBuffer());
        const fields = PR.extractInvoiceFields(text || '');
        pdfCandidates.push({
          fileName: file.name,
          client: fields.client || '',
          date: fields.date || '',
          montantHT: fields.montantHT != null ? fields.montantHT : '',
          categorie: CAT_RENO,
          repartition: {},
          include: true,
          noText: !text || text.replace(/\s/g, '').length < 10
        });
      } catch (err) {
        console.error(err);
        pdfCandidates.push({
          fileName: file.name, client: '', date: '', montantHT: '',
          categorie: CAT_RENO, repartition: {},
          include: true, noText: true
        });
      }
    }
    if (!pdfCandidates.length) { toast('Aucun PDF à importer.', true); return; }
    renderPdfList();
    showModal('#modal-pdf');
  }

  function renderPdfList() {
    const list = $('#pdf-list');
    list.innerHTML = pdfCandidates.map((c, i) => `
      <div class="pdf-item ${c.noText ? 'warn' : ''}">
        <div class="pdf-item-head">
          <label class="switch">
            <input type="checkbox" data-idx="${i}" data-field="include" ${c.include ? 'checked' : ''}>
            <span title="${esc(c.fileName)}">📄 ${esc(c.fileName)}</span>
          </label>
          ${c.noText ? '<span class="hint">⚠️ PDF sans texte lisible (scanné ?) — à compléter</span>' : ''}
        </div>
        <div class="pdf-fields">
          <div class="field"><label>Client</label>
            <input type="text" data-idx="${i}" data-field="client" value="${esc(c.client)}" placeholder="Nom du client"></div>
          <div class="field"><label>Date</label>
            <input type="date" data-idx="${i}" data-field="date" value="${c.date || ''}"></div>
          <div class="field"><label>Montant HT *</label>
            <input type="text" inputmode="decimal" data-idx="${i}" data-field="montantHT" value="${c.montantHT}" placeholder="0,00"></div>
          ${settings.categories.map(c2 => `
          <div class="field"><label>${esc(c2.nom)}</label>
            <input type="text" inputmode="decimal" data-idx="${i}" data-field="part" data-part="${esc(c2.nom)}" value="${c.repartition && c.repartition[c2.nom] ? c.repartition[c2.nom] : ''}" placeholder="0,00"></div>`).join('')}
          <div class="field"><label>Catégorie</label>
            <select data-idx="${i}" data-field="categorie">${catOptions(c.categorie)}</select></div>
        </div>
      </div>`).join('');
  }

  function confirmPdfImport() {
    let added = 0, skipped = 0;
    for (const c of pdfCandidates) {
      if (!c.include) continue;
      const date = U.parseDate(c.date);
      const ht = U.parseNumber(c.montantHT);
      if (!date || ht == null) { skipped++; continue; }
      records.push({
        id: U.uid(),
        date,
        type: 'facture',
        numero: '',
        client: (c.client || '').trim(),
        categorie: (c.categorie || '').trim() || CAT_RENO,
        montantHT: ht,
        montantGO: 0,
        repartition: Object.entries(c.repartition || {}).reduce((acc, [k, v]) => {
          const n = U.parseNumber(v);
          if (n != null && n > 0) acc[k] = n;
          return acc;
        }, {}),
        tauxTVA: settings.defaultTVA,
        statut: '',
        description: 'Importé de : ' + c.fileName
      });
      ensureCategory(c.categorie);
      added++;
    }
    closeModal('#modal-pdf');
    pdfCandidates = [];
    if (added) {
      save();
      refreshAll();
      switchTab('dashboard');
      toast(added + ' facture' + (added > 1 ? 's' : '') + ' importée' + (added > 1 ? 's' : '') +
        (skipped ? ' · ' + skipped + ' ignorée' + (skipped > 1 ? 's' : '') + ' (date ou montant manquant)' : '') + '.');
    } else {
      toast('Aucune facture valide à importer (date et montant HT obligatoires).', true);
    }
  }

  /* ---------- Import CSV / Excel ---------- */

  const IMPORT_FIELDS = [
    ['date', 'Date *'],
    ['montantHT', 'Montant HT *'],
    ['montantTTC', 'Montant TTC'],
    ['montantGO', 'Dont Gros-Œuvre'],
    ['tauxTVA', 'TVA (%)'],
    ['type', 'Type (facture/devis)'],
    ['numero', 'N° pièce'],
    ['client', 'Client'],
    ['categorie', 'Catégorie'],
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
    let html = '<table class="mini-table"><thead><tr><th>Date</th><th>Type</th><th>N°</th><th>Client</th><th>HT</th><th>Dont G.O.</th><th>TTC</th></tr></thead><tbody>';
    for (const r of recs) {
      html += `<tr><td>${formatDateFr(r.date)}</td><td>${r.type}</td><td>${esc(r.numero)}</td><td>${esc(r.client)}</td><td class="num">${U.money(r.montantHT || 0)}</td><td class="num">${r.montantGO ? U.money(r.montantGO) : '—'}</td><td class="num">${U.money(ttc(r))}</td></tr>`;
    }
    for (const e of errs) {
      html += `<tr class="err-row"><td colspan="7">Ligne ${e.line} ignorée : ${e.reason}</td></tr>`;
    }
    return html + '</tbody></table>';
  }

  function dupKey(r) {
    return [r.type, (r.numero || '').toLowerCase(), r.date, Math.round((r.montantHT || 0) * 100)].join('|');
  }

  function confirmImport() {
    if (!pendingImport || !pendingImport.length) { closeModal('#modal-import'); toast('Aucune nouvelle ligne à importer.', true); return; }
    records = records.concat(pendingImport.map(r => Object.assign({ id: U.uid() }, r)));
    pendingImport.forEach(r => {
      r.categorie = r.categorie || CAT_RENO;
      ensureCategory(r.categorie);
    });
    save();
    closeModal('#modal-import');
    toast(pendingImport.length + ' ligne' + (pendingImport.length > 1 ? 's' : '') + ' importée' + (pendingImport.length > 1 ? 's' : '') + '.');
    pendingImport = null;
    currentImport = null;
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
    const head = ['Date', 'Type', 'Numéro', 'Client', 'Catégorie', 'Montant HT', 'Dont Gros-Œuvre', 'TVA (%)', 'Montant TTC', 'Statut', 'Description'];
    const lines = [head.join(';')];
    for (const r of filtered()) {
      lines.push([
        r.date, r.type, r.numero, r.client, r.categorie,
        (r.montantHT != null ? r.montantHT.toFixed(2) : ''),
        (recordParts(r)[CAT_GO] || 0).toFixed(2),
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
      JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), settings, records }, null, 2),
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
        records = data.records.map(r => Object.assign({ id: U.uid(), montantGO: 0 }, r));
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
    const head = ['Date', 'Type', 'Numéro', 'Client', 'Catégorie', 'Montant HT', 'Dont Gros-Œuvre', 'TVA (%)', 'Montant TTC', 'Statut', 'Description'];
    const rows = [
      ['15/01/2025', 'Facture', 'FA-2025-001', 'M. Dupont', 'Maçonnerie', '4500,00', '1500,00', '20', '5400,00', '', 'Extension terrasse + gros œuvre'],
      ['20/01/2025', 'Devis', 'DE-2025-014', 'Mme Martin', 'Peinture', '1200,00', '', '20', '1440,00', 'Accepté', 'Rafraîchissement salon'],
      ['05/02/2025', 'Facture', 'FA-2025-002', 'SCI Bellevue', 'Plomberie', '890,50', '', '20', '1068,60', '', 'Réparation fuite']
    ];
    download('modele-import-suivi-ca.csv', '\uFEFF' + [head.join(';')].concat(rows.map(r => r.join(';'))).join('\r\n'),
      'text/csv;charset=utf-8');
    toast('Modèle téléchargé.');
  }

  function loadSample() {
    if (records.length && !confirm('Ajouter des données d\'exemple aux données existantes ?')) return;
    const clients = ['M. Dupont', 'Mme Martin', 'SCI Bellevue', 'M. Bernard', 'Mairie de Rennes'];
    const cats = ['Maçonnerie', 'Peinture', 'Plomberie', 'Électricité'];
    cats.forEach(n => ensureCategory(n));
    const now = new Date();
    const base = [];
    for (let y = 0; y < 2; y++) {
      const year = now.getFullYear() - y;
      for (let m = 1; m <= 12; m++) {
        if (year === now.getFullYear() && m > now.getMonth() + 1) break;
        const n = 2 + Math.floor(Math.random() * 3);
        for (let k = 0; k < n; k++) {
          const ht = Math.round((800 + Math.random() * 7000) * 100) / 100;
          const goShare = Math.random() < 0.35 ? Math.round(ht * (0.2 + Math.random() * 0.5) * 100) / 100 : 0;
          base.push({
            id: U.uid(),
            date: year + '-' + U.pad2(m) + '-' + U.pad2(1 + Math.floor(Math.random() * 27)),
            type: 'facture',
            numero: 'FA-' + year + '-' + U.pad2(m) + U.pad2(k + 1),
            client: clients[Math.floor(Math.random() * clients.length)],
            categorie: cats[Math.floor(Math.random() * cats.length)],
            montantHT: ht,
            montantGO: goShare,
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

  /* ---------- Gestion des catégories ---------- */

  function renderCategoriesManager() {
    const wrap = $('#cat-list');
    if (!wrap) return;
    wrap.innerHTML = settings.categories.map((c, i) => `
      <div class="cat-item">
        <div class="cat-head">
          <strong>${esc(c.nom)}</strong>
          ${(c.nom === CAT_RENO || c.nom === CAT_GO) ? '' : `<button class="icon-btn del" data-del-cat="${i}" title="Supprimer la catégorie">🗑️</button>`}
        </div>
      </div>`).join('') || '<p class="hint">Aucune catégorie pour l\'instant. Créez-en une ci-dessus (ex. Maçonnerie, Peinture…).</p>';
  }

  function addCategory() {
    const input = $('#new-cat');
    const nom = input.value.trim();
    if (!nom) return;
    if (settings.categories.some(c => c.nom.toLowerCase() === nom.toLowerCase())) {
      toast('Cette catégorie existe déjà.', true);
      return;
    }
    ensureCategory(nom);
    input.value = '';
    save();
    refreshAll();
    toast('Catégorie ajoutée.');
  }

  /* ---------- Filtres & rafraîchissement ---------- */

  function refreshFilters() {
    const years = yearsWithData();
    const ySel = $('#f-year');
    ySel.innerHTML = '<option value="all">Toutes</option>' +
      years.map(y => `<option value="${y}" ${y === filters.year ? 'selected' : ''}>${y}</option>`).join('');
    if (filters.year !== 'all' && !years.includes(filters.year)) { filters.year = 'all'; ySel.value = 'all'; }
    $('#f-month').value = filters.month;

    const catSel = $('#f-categorie');
    catSel.innerHTML = '<option value="all">Toutes</option>' +
      settings.categories.map(c => `<option value="${esc(c.nom)}" ${c.nom === filters.categorie ? 'selected' : ''}>${esc(c.nom)}</option>`).join('') +
      `<option value="${ADD_OPT}">＋ Ajouter une catégorie…</option>`;
    if (filters.categorie !== 'all' && !settings.categories.some(c => c.nom === filters.categorie)) filters.categorie = 'all';
    catSel.value = filters.categorie;
  }

  function refreshAll() {
    refreshFilters();
    populateFormCategoryOptions();
    updateEmptyState();
    renderDashboard();
    renderTable();
    renderCategoriesManager();
    initCompareYears();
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

    const chartSel = $('#chart-cat-select');
    if (chartSel) chartSel.addEventListener('change', e => { chartBreakdown = e.target.value; renderDashboard(); });
    $('#f-year').addEventListener('change', e => { filters.year = e.target.value; renderDashboard(); renderTable(); });
    $('#f-month').addEventListener('change', e => { filters.month = e.target.value; renderDashboard(); renderTable(); });
    $('#f-categorie').addEventListener('change', e => {
      if (e.target.value === ADD_OPT) {
        const nom = prompt('Nom de la nouvelle catégorie :');
        if (nom && nom.trim()) {
          ensureCategory(nom.trim());
          save();
          toast('Catégorie « ' + nom.trim() + ' » ajoutée.');
          renderCategoriesManager();
          filters.categorie = 'all';
        } else {
          filters.categorie = 'all';
        }
      } else {
        filters.categorie = e.target.value;
      }
      refreshFilters();
      renderDashboard();
      renderTable();
    });
    $('#f-search').addEventListener('input', e => { filters.search = e.target.value.trim(); renderTable(); });

    /* Éléments récents : s'assurer qu'ils existent (vieil index.html en cache) */
    const cmpMonth = $('#cmp-month');
    if (cmpMonth) cmpMonth.addEventListener('change', e => { cmpFilters.month = e.target.value; renderCompare(); });
    const cmpCat = $('#cmp-cat');
    if (cmpCat) cmpCat.addEventListener('change', e => { cmpFilters.categorie = e.target.value; renderCompare(); });

    $('#opt-include-devis').addEventListener('change', e => {
      settings.includeDevis = e.target.checked;
      save();
      renderDashboard();
      if ($('#view-compare').classList.contains('active')) renderCompare();
    });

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

    $('#btn-add-cat').addEventListener('click', addCategory);
    $('#new-cat').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addCategory(); } });
    $('#cat-list').addEventListener('click', e => {
      const delCat = e.target.closest('[data-del-cat]');
      if (delCat) {
        const i = +delCat.dataset.delCat;
        if (!confirm('Supprimer la catégorie « ' + settings.categories[i].nom + ' » ? Les lignes enregistrées ne sont pas modifiées.')) return;
        settings.categories.splice(i, 1);
        save();
        refreshAll();
        toast('Catégorie supprimée.');
      }
    });

    $('#manual-form').addEventListener('submit', submitManual);
    typeSelect().addEventListener('change', updateStatutVisibility);
    formField('categorie').addEventListener('change', e => {
      const sel = e.target;
      if (sel.value === ADD_OPT) {
        const nom = prompt('Nom de la nouvelle catégorie :');
        if (nom && nom.trim()) {
          ensureCategory(nom.trim());
          save();
          sel.innerHTML = catOptions(nom.trim());
          sel.value = nom.trim();
        } else {
          sel.innerHTML = catOptions('');
          sel.value = CAT_RENO;
        }
        refreshAll();
      }
      syncCatParts();
      updateRestHint();
    });
    $('#cat-parts').addEventListener('input', e => {
      syncCatParts(e.target.dataset ? e.target.dataset.part : undefined);
      updateRestHint();
    });
    formField('montant').addEventListener('input', () => { syncCatParts(null); updateRestHint(); });
    $('#btn-cancel-edit').addEventListener('click', resetForm);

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

    $('#pdf-confirm').addEventListener('click', confirmPdfImport);
    $('#pdf-cancel').addEventListener('click', () => { closeModal('#modal-pdf'); pdfCandidates = []; });
    const onPdfField = e => {
      const idx = e.target.dataset.idx, field = e.target.dataset.field;
      if (idx == null || !field) return;
      const c = pdfCandidates[+idx];
      if (!c) return;
      if (e.target.value === ADD_OPT) {
        if (e.type !== 'change') return;
        if (field === 'categorie') {
          const nom = prompt('Nom de la nouvelle catégorie :');
          if (nom && nom.trim()) {
            ensureCategory(nom.trim());
            save();
            c.categorie = nom.trim();
          } else {
            c.categorie = CAT_RENO;
          }
        }
        renderPdfList();
        refreshFilters();
        return;
      }
      if (field === 'part') {
        c.repartition = c.repartition || {};
        const n = U.parseNumber(e.target.value);
        if (n != null && n > 0) c.repartition[e.target.dataset.part] = n;
        else delete c.repartition[e.target.dataset.part];
        return;
      }
      c[field] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    };
    $('#pdf-list').addEventListener('input', onPdfField);
    $('#pdf-list').addEventListener('change', onPdfField);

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

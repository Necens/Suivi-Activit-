/* Détection des colonnes et conversion en enregistrements */
(function (global) {
  'use strict';

  const U = typeof module !== 'undefined' && module.exports ? require('./utils.js') : global.Utils;

  const FIELDS = ['date', 'type', 'numero', 'client', 'categorie', 'sousCategorie', 'montantHT', 'montantTTC', 'tauxTVA', 'montantGO', 'statut', 'description'];

  const PATTERNS = [
    ['date', [/^date/, /^jour/]],
    ['type', [/^type/, /^nature/, /^typedoc/]],
    ['numero', [/^n(um|°|$)/, /^ref/, /^piece/, /numero/]],
    ['client', [/^client/, /^nom/, /^tiers/, /^societe/, /^raison/]],
    ['categorie', [/^categorie/, /^activite/, /^metier/]],
    ['sousCategorie', [/^souscategor/, /^souscate/, /^sousactiv/, /^sous/]],
    ['montantHT', [/^montantht/, /^totalht/, /^ht$/, /^montanthors/, /^montant$/, /^total$/, /^somme$/, /^netht/, /^baseht/, /^montantfacture/, /^credit$/]],
    ['montantTTC', [/ttc/, /^totalttc/, /^netapayer/, /^totalapayer/, /^netttc/, /^montantapayer/]],
    ['montantGO', [/gros/, /^go$/, /^dontgo/, /^partiego/]],
    ['tauxTVA', [/^tva/, /tauxtva/, /tauxdetva/, /^pourcentagetva/, /^pourcentagetaxes/]],
    ['statut', [/^statut/, /^etat$/, /status/, /^reglement/, /^paiement/]],
    ['description', [/description/, /libelle/, /commentaire/, /^objet/, /^note/, /^detail/, /^chantier/]]
  ];

  const FIELD_LABELS = {
    date: 'Date', type: 'Type (facture/devis)', numero: 'N° pièce',
    client: 'Client', categorie: 'Catégorie', sousCategorie: 'Sous-catégorie', montantHT: 'Montant HT',
    montantTTC: 'Montant TTC', tauxTVA: 'TVA (%)', montantGO: 'Dont Gros-Œuvre', statut: 'Statut',
    description: 'Description'
  };

  const MONTANT_LABELS = { montantHT: 'Montant HT', montantTTC: 'Montant TTC', tauxTVA: 'TVA (%)' };

  /* Associe chaque colonne d'en-tête à un champ connu */
  function mapHeaders(headerRow) {
    const mapping = {};
    const used = new Set();
    headerRow.forEach((raw, idx) => {
      const h = U.normHeader(raw);
      if (!h) return;
      for (const [field, patterns] of PATTERNS) {
        if (used.has(field)) continue;
        if (patterns.some(p => p.test(h))) {
          mapping[idx] = field;
          used.add(field);
          return;
        }
      }
    });
    return mapping;
  }

  /* Trouve la ligne d'en-tête parmi les 10 premières lignes */
  function findHeaderRow(rows) {
    const limit = Math.min(rows.length, 10);
    let best = { idx: 0, score: -1 };
    for (let i = 0; i < limit; i++) {
      const mapping = mapHeaders(rows[i]);
      const score = Object.keys(mapping).length;
      if (score > best.score) best = { idx: i, score };
      if (score >= 4) break;
    }
    return best;
  }

  function normType(v) {
    const s = U.normHeader(v);
    if (/factur/.test(s)) return 'facture';
    if (/devis|^dev$/.test(s)) return 'devis';
    return null;
  }

  function normStatut(v) {
    const s = U.normHeader(v);
    if (/accept|signe|valide|gagne/.test(s)) return 'accepte';
    if (/refus|perdu|annul/.test(s)) return 'refuse';
    if (/attente|cours|attend/.test(s)) return 'attente';
    return '';
  }

  function rowsToRecords(rows, mapping, headerIdx, options) {
    options = options || {};
    const defaultType = options.defaultType || 'facture';
    const records = [];
    const errors = [];
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row || !row.some(c => String(c == null ? '' : c).trim() !== '')) continue;
      const rec = {
        date: null, type: '', numero: '', client: '', categorie: '', sousCategorie: '',
        montantHT: null, montantTTC: null, tauxTVA: null, montantGO: 0, statut: '', description: ''
      };
      for (const [idxStr, field] of Object.entries(mapping)) {
        const v = row[+idxStr];
        if (v == null || String(v).trim() === '') continue;
        switch (field) {
          case 'date': rec.date = U.parseDate(v); break;
          case 'type': rec.type = normType(v) || ''; break;
          case 'numero': rec.numero = String(v).trim(); break;
          case 'client': rec.client = String(v).trim(); break;
          case 'categorie': rec.categorie = String(v).trim(); break;
          case 'sousCategorie': rec.sousCategorie = String(v).trim(); break;
          case 'montantHT': rec.montantHT = U.parseNumber(v); break;
          case 'montantTTC': rec.montantTTC = U.parseNumber(v); break;
          case 'montantGO': rec.montantGO = U.parseNumber(v) || 0; break;
          case 'tauxTVA': rec.tauxTVA = U.parseNumber(v); break;
          case 'statut': rec.statut = normStatut(v); break;
          case 'description': rec.description = String(v).trim(); break;
        }
      }
      rec.type = rec.type || defaultType;
      if (!rec.date) {
        errors.push({ line: i + 1, reason: 'date manquante ou invalide', row });
        continue;
      }
      if (rec.montantHT == null && rec.montantTTC == null) {
        errors.push({ line: i + 1, reason: 'montant manquant', row });
        continue;
      }
      if (rec.montantHT == null) {
        const rate = rec.tauxTVA != null ? rec.tauxTVA : (options.defaultTVA != null ? options.defaultTVA : 20);
        rec.montantHT = rec.montantTTC / (1 + rate / 100);
      }
      if (rec.tauxTVA == null) rec.tauxTVA = options.defaultTVA != null ? options.defaultTVA : 20;
      records.push(rec);
    }
    return { records, errors };
  }

  const api = { FIELDS, FIELD_LABELS, MONTANT_LABELS, PATTERNS, mapHeaders, findHeaderRow, rowsToRecords, normType, normStatut };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Importer = api;
})(typeof window !== 'undefined' ? window : globalThis);

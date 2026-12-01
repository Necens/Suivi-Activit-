# 📊 Suivi du Chiffre d'Affaires

Application web simple et **100 % autonome** (aucune installation, aucun serveur, aucune connexion internet requise)
pour suivre le chiffre d'affaires d'une entreprise du bâtiment : import des devis et factures en CSV ou Excel,
base de données locale, filtres par année / mois / activité, graphiques et comparatifs.

## 🚀 Démarrage

1. Téléchargez les fichiers (bouton **Code → Download ZIP**).
2. Décompressez puis **double-cliquez sur `index.html`** : l'application s'ouvre dans votre navigateur.

> 💡 Si l'import de fichiers Excel ne fonctionne pas dans votre navigateur, lancez un mini-serveur local :
> - Installez [Python](https://www.python.org/downloads/), puis dans le dossier de l'app :
>   ```
>   python -m http.server 8000
>   ```
> - Ouvrez http://localhost:8000

Navigateurs recommandés : Chrome, Edge ou Firefox récents.

## 📥 Import des devis et factures

Formats acceptés : **.csv**, **.xlsx**, **.xlsm**, **.xls** (Excel 97-2003, y compris les fichiers
`.xls` qui sont en réalité des tables HTML ou CSV, fréquents dans les exports de logiciels de gestion).

L'application reconnaît automatiquement les colonnes (en français ou anglais) :
`Date`, `Type` (Facture/Devis), `Numéro`, `Client`, `Activité`, `Montant HT`, `TVA (%)`, `Montant TTC`, `Statut`, `Description`.

Avant l'import, un récapitulatif affiche les colonnes reconnues et un aperçu des lignes :
vous validez ou annulez. Les doublons déjà présents sont ignorés (option désactivable).

- Pas de fichier sous la main ? Téléchargez le **modèle CSV** depuis l'onglet *Données & import*.
- Formats de dates compris : `15/01/2025`, `2025-01-15`, dates Excel.
- Montants compris : `4500,00`, `4 500.00`, `5400 €`…

## 📈 Fonctionnalités

- **Tableau de bord** : CA HT / TTC, nombre de documents, panier moyen, évolution vs année précédente.
- **Graphiques** : CA par mois, répartition par activité, top 5 clients, évolution annuelle.
- **Filtres** : année, mois, activité, type, recherche texte (client, n°, activité…).
- **Comparatif** : deux années côte à côte, mois par mois, avec écart en € et en %.
- **Données** : ajout/modification/suppression manuelle, export CSV, sauvegarde et restauration JSON.

Par défaut, le chiffre d'affaires compte les **factures** et les **devis acceptés**
(option « Inclure les devis acceptés » dans la barre du haut).

## 💾 Vos données

Les données sont enregistrées **localement dans votre navigateur** (localStorage) : rien n'est envoyé sur internet.
Pensez à télécharger régulièrement une **Sauvegarde (JSON)** depuis l'onglet *Données & import*.
Attention : vider le cache/les données de site du navigateur efface les données locales.

## 🗂️ Structure

```
index.html          Page unique de l'application
css/styles.css      Styles
js/utils.js         Dates, montants, lecture CSV
js/xlsx.js          Lecture des fichiers Excel .xlsx (sans dépendance)
js/xls.js           Lecture des fichiers Excel 97-2003 .xls (sans dépendance)
js/import.js        Détection automatique des colonnes
js/charts.js        Graphiques (canvas, sans dépendance)
js/app.js           Logique de l'application
assets/modele-import.csv   Modèle de fichier à remplir
```

# 📊 Suivi du Chiffre d'Affaires

Application web simple et **100 % autonome** (aucune installation, aucun serveur, aucune connexion internet requise)
pour suivre le chiffre d'affaires d'une entreprise du bâtiment : import des **factures PDF**, distinction
**CA HT Rénovation / CA HT Gros-Œuvre**, base de données locale, filtres par année / mois / catégorie,
graphiques et comparatifs multi-années.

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

## 📄 Import des factures PDF

Cliquez sur **📄 Importer PDF / Excel** et sélectionnez un ou plusieurs PDF de factures :

- L'application extrait automatiquement le **nom du client**, la **date** et le **montant HT**
  (lecture du texte du PDF, sans aucune dépendance extérieure).
- Une fenêtre de vérification s'ouvre : **tout est modifiable** (client, date, montant, part de gros-œuvre)
  et chaque PDF peut être décoché ou retiré de l'import.
- Par défaut, **le montant entier part en CA HT Rénovation**. Si la facture comprend une part de gros-œuvre,
  remplissez la case **« Dont Gros-Œuvre (€) »** : ce montant est **retranché du CA HT Rénovation**.
- Si un PDF est scanné (image sans texte), il est signalé : complétez simplement les champs à la main.

## 📊 CA Rénovation vs CA Gros-Œuvre

- **CA HT total** = somme des montants HT des factures (et devis acceptés si l'option est active).
- **CA HT Gros-Œuvre** = somme des montants saisis dans « Dont Gros-Œuvre ».
- **CA HT Rénovation** = CA HT total − CA HT Gros-Œuvre.

Le tableau de bord affiche ces trois KPI, un graphique mensuel à deux séries (Rénovation / Gros-Œuvre),
une répartition en anneau et l'évolution annuelle. Le filtre **Catégorie** du tableau de bord
n'affiche que les lignes de renovation ou de gros-œuvre.

## 🗂️ Catégories et sous-catégories

Le menu déroulant **« Catégorie »** contient par défaut **Rénovation** et **Gros-Œuvre**, et vous pouvez y
**ajouter vos propres catégories** (ex. Entretien, Neuf…). Dans chaque catégorie, créez autant de
**sous-catégories** que voulu (ex. dans Rénovation : Maçonnerie, Peinture, Plomberie…).

Dans **tous les menus déroulants** Catégorie et Sous-catégorie (formulaire d'ajout manuel, modale
d'import PDF, filtres), la dernière option **« ＋ Ajouter une catégorie… »** ou **« ＋ Ajouter une
sous-catégorie… »** permet de créer directement depuis le menu.

Dans l'onglet *Données & import*, la carte **« Catégories & sous-catégories »** permet de :

- ajouter une catégorie (elle apparaît aussitôt dans le menu déroulant) ;
- créer des sous-catégories à l'intérieur de chaque catégorie ;
- supprimer une catégorie ou une sous-catégorie (Rénovation et Gros-Œuvre ne peuvent pas être supprimées ;
  les lignes déjà enregistrées ne sont pas modifiées).

Elles sont utilisées partout :

- **Formulaire d'ajout manuel** : la liste des sous-catégories s'adapte à la catégorie choisie ;
  la case « Dont Gros-Œuvre » n'apparaît que pour la catégorie Rénovation.
- **Import PDF** : chaque facture reçoit sa catégorie (Rénovation par défaut) et sa sous-catégorie
  dans la fenêtre de vérification.
- **Import CSV / Excel** : colonnes `Catégorie` et `Sous-catégorie` reconnues automatiquement ;
  les catégories inconnues sont ajoutées à la liste.
- **Filtres** du tableau de bord : filtre par catégorie et par sous-catégorie.
- **Graphique** « Répartition par catégorie » (anneau).

Les anciennes données utilisant une « Activité » ou les anciennes catégories sont migrées
automatiquement en sous-catégories de Rénovation.

## 📥 Import CSV / Excel (secondaire)

Formats acceptés : **.csv**, **.xlsx**, **.xlsm**, **.xls** (Excel 97-2003, y compris les fichiers
`.xls` qui sont en réalité des tables HTML ou CSV, fréquents dans les exports de logiciels de gestion).

Colonnes reconnues automatiquement (français ou anglais) :
`Date`, `Type` (Facture/Devis), `Numéro`, `Client`, `Catégorie`, `Sous-catégorie`, `Montant HT`, `Dont Gros-Œuvre`, `TVA (%)`, `Montant TTC`, `Statut`, `Description`.

Avant l'import, un récapitulatif affiche la correspondance des colonnes (modifiable) et un aperçu des lignes :
vous validez ou annulez. Les doublons déjà présents sont ignorés (option désactivable).

- Pas de fichier sous la main ? Téléchargez le **modèle CSV** depuis l'onglet *Données & import*.
- Formats de dates compris : `15/01/2025`, `2025-01-15`, dates Excel.
- Montants compris : `4500,00`, `4 500.00`, `5400 €`…

## 📈 Fonctionnalités

- **Tableau de bord** : CA HT total / Rénovation / Gros-Œuvre, facture moyenne, évolution vs année précédente.
- **Graphiques** : CA par mois (Rénovation + Gros-Œuvre), répartition Rénovation / Gros-Œuvre, répartition par catégorie, top 5 clients, évolution annuelle.
- **Filtres** : année, mois, catégorie (Rénovation, Gros-Œuvre et vos catégories), sous-catégorie, type, recherche texte (client, n°, catégorie…).
- **Comparatif** : cochez **2 années ou plus** — graphique mensuel multi-années et tableau mois par mois
  avec total et écart en % entre la première et la dernière année sélectionnée.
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
js/pdfreader.js     Lecture du texte des PDF (sans dépendance)
js/import.js        Détection automatique des colonnes
js/charts.js        Graphiques (canvas, sans dépendance)
js/app.js           Logique de l'application
assets/modele-import.csv   Modèle de fichier à remplir
tests/              Tests unitaires et de bout en bout (Node)
```

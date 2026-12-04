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
- Les polices à encodage personnalisé sont décodées via la table **ToUnicode de chaque police**
  (certains logiciels métier produisent sinon un texte illisible), y compris les plages bfrange
  sous forme tableau ; les lignes posées **glyphe par glyphe** (déplacements Td horizontaux) sont
  reconstituées.
- Une fenêtre de vérification s'ouvre : **tout est modifiable** (client, date, montant, répartition par catégorie)
  et chaque PDF peut être décoché ou retiré de l'import.
- Par défaut, **le montant entier part dans la catégorie choisie** (Rénovation par défaut). Remplissez
  **une case par catégorie** pour répartir le montant HT entre Rénovation, Gros-Œuvre et vos catégories.
- Si un PDF est scanné (image sans texte), il est signalé : complétez simplement les champs à la main.

## 📊 CA Rénovation vs CA Gros-Œuvre

- **CA HT total** = somme des montants HT des factures (et devis acceptés si l'option est active).
- **CA HT par catégorie** = somme des montants répartis sur chaque catégorie (case « Rénovation »,
  « Gros-Œuvre », etc.). Sans répartition, le montant entier va dans la catégorie de la ligne.

Le tableau de bord affiche ces trois KPI, un graphique mensuel à deux séries (Rénovation / Gros-Œuvre),
une répartition en anneau et l'évolution annuelle. Le filtre **Catégorie** du tableau de bord
n'affiche que les lignes de renovation ou de gros-œuvre.

## 🗂️ Catégories

Le menu déroulant **« Catégorie »** contient par défaut **Rénovation** et **Gros-Œuvre**, et vous pouvez y
**ajouter vos propres catégories** (ex. Maçonnerie, Peinture, Entretien, Neuf…).

Dans **tous les menus déroulants** Catégorie (formulaire d'ajout manuel, modale d'import PDF, filtres),
la dernière option **« ＋ Ajouter une catégorie… »** permet de créer directement depuis le menu.
Les catégories créées sont conservées d'une session à l'autre et alimentent les graphiques.

Dans l'onglet *Données & import*, la carte **« Catégories »** permet de :

- ajouter une catégorie (elle apparaît aussitôt dans le menu déroulant) ;
- supprimer une catégorie (Rénovation et Gros-Œuvre ne peuvent pas être supprimées ;
  les lignes déjà enregistrées ne sont pas modifiées).

Elles sont utilisées partout :

- **Formulaire d'ajout manuel** : une case de répartition par catégorie permet de dispatcher le montant HT ;
  un indicateur affiche le reste à répartir.
- **Import PDF** : chaque facture reçoit sa catégorie (Rénovation par défaut) dans la fenêtre de vérification.
- **Import CSV / Excel** : colonne `Catégorie` reconnue automatiquement (une éventuelle colonne
  `Sous-catégorie` d'un ancien export est rattachée à la catégorie) ; les catégories inconnues sont
  ajoutées à la liste.
- **Filtres** du tableau de bord : filtre par catégorie.
- **Graphique** « Répartition par catégorie » (anneau).

Les anciennes données utilisant une « Activité » ou d'anciennes sous-catégories sont migrées
automatiquement en catégories.

## 📥 Import CSV / Excel (secondaire)

Formats acceptés : **.csv**, **.xlsx**, **.xlsm**, **.xls** (Excel 97-2003, y compris les fichiers
`.xls` qui sont en réalité des tables HTML ou CSV, fréquents dans les exports de logiciels de gestion).

Colonnes reconnues automatiquement (français ou anglais) :
`Date`, `Type` (Facture/Devis), `Numéro`, `Client`, `Catégorie`, `Montant HT`, `Dont Gros-Œuvre`, `TVA (%)`, `Montant TTC`, `Statut`, `Description`.

Avant l'import, un récapitulatif affiche la correspondance des colonnes (modifiable) et un aperçu des lignes :
vous validez ou annulez. Les doublons déjà présents sont ignorés (option désactivable).

- Pas de fichier sous la main ? Téléchargez le **modèle CSV** depuis l'onglet *Données & import*.
- Formats de dates compris : `15/01/2025`, `2025-01-15`, dates Excel.
- Montants compris : `4500,00`, `4 500.00`, `5400 €`…

## 📈 Fonctionnalités

- **Tableau de bord** : CA HT total (grande carte seule sur la première ligne), puis **une carte par catégorie — Rénovation, Gros-Œuvre et catégories créées — regroupées sur la ligne en dessous**, évolution vs année précédente.
- **Tableau des données** : une colonne par catégorie (Rénovation, Gros-Œuvre, catégories créées) montrant la part du montant allouée à chacune.
- **Graphiques** : CA par mois ou par année avec un menu déroulant (Total, toutes les catégories, ou une catégorie précise), répartition par catégorie, top 5 clients, évolution annuelle (toutes catégories).
- **Filtres** : année, mois, catégorie (Rénovation, Gros-Œuvre et vos catégories), recherche texte (client, n°, catégorie…).
- **Comparatif** : cochez **2 années ou plus** — graphique mensuel multi-années et tableau mois par mois
  avec total et écart en % entre la première et la dernière année sélectionnée. Le comparatif a ses
  **propres choix de mois et de catégorie**, totalement indépendants des filtres du tableau de bord.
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

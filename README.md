# Éclairages de sécurité — version 1

Application web installable (PWA) pour smartphone Android : inventaire, contrôles annuels, anomalies, télécommandes,
hors connexion, synchronisation entre plusieurs téléphones.

**Mise en ligne recommandée : GitHub Pages (application) + Google Apps Script / Drive (données) — voir `DEPLOY.md`.**
Variante : `server.js` (Node 18+, aucune dépendance) héberge application et données.

## Lancer en local avec le serveur Node

```
node server.js
```

Le serveur affiche une **clé d'accès** (aussi stockée dans `data/access-key.txt`). Chaque téléphone la saisit une seule fois.
On peut la fixer avec `ACCESS_KEY=...`, le port avec `PORT=...`, le dossier de données avec `DATA_DIR=...`.

## Mettre en ligne (obligatoire pour l'utiliser sur téléphones)

Le mode hors connexion et l'installation sur l'écran d'accueil exigent **HTTPS** (sauf `localhost`).
Voir `DEPLOY.md` pour la mise en ligne pas à pas (GitHub Pages + Google Drive, ou serveur Node avec disque persistant).

- `data/ops.jsonl` : journal de toutes les actions. **C'est la base de données : sauvegardez ce fichier.**
- Sur Android (Chrome) : ouvrir l'adresse, menu ⋮ → « Installer l'application ».

## Premier démarrage

1. Saisir la clé d'accès, créer le premier agent (nom + PIN à 6 chiffres).
2. Menu **Gestion** : sites, bâtiments, étages (les noms se saisissent séparés par des virgules).
3. Sur un étage : « + Éclairage / série » (numéros physiques saisis par vous), « + Télécommande » dans l'onglet Télécommandes.

## Règles appliquées

- Couleur calculée, jamais stockée : rouge (anomalie non validée) > orange (contrôle à faire, échéance le jour même, ou jamais contrôlé) > vert.
- « Action réalisée » et le remplacement valent contrôle. Prochain contrôle = dernier contrôle + 1 an.
- « Tout valider sauf les rouges » : confirmation chiffrée, ignore tout éclairage devenu rouge entre-temps.
- Remplacement : remise à zéro (anomalies et historique), numéro conservé, association à la télécommande conservée.
- Synchronisation : les contrôles et anomalies s'ajoutent sans s'écraser ; sur les champs d'une fiche, la dernière modification synchronisée l'emporte.
  Une anomalie déclarée hors ligne sur un équipement remplacé entre-temps est ignorée.

## Tests

```
node test/run.js          # règles de gestion + synchronisation à deux téléphones + 30 000 opérations
node test/appsscript.js   # google/Code.gs avec une simulation de Google Drive
```

## Limites connues de cette version

- Pas d'affichage sur plan d'étage ni de photos (facultatifs dans le cahier des charges).
- Google Apps Script : testé uniquement avec une simulation (voir DEPLOY.md, « Limites »).
- Chaque téléphone télécharge **tous** les sites (pas de téléchargement site par site).
- Le PIN identifie l'agent mais ne protège pas fortement : seule la clé d'accès protège les données.
- Après un remplacement, l'ancien historique disparaît de l'application et des exports, mais les opérations d'origine restent dans le journal (`ops.jsonl` ou fichiers Drive).
- Le journal n'est jamais compacté (30 000 opérations = quelques Mo, sans souci pour ce volume).

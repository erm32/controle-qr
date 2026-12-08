# Mettre l'application en ligne avec GitHub et Google Drive

- **GitHub Pages** héberge l'application (gratuit, HTTPS). Les agents ouvrent l'adresse dans Chrome puis « Installer l'application » : pas de Google Play.
- **Google Apps Script** sert de serveur de synchronisation (gratuit). Les données sont des fichiers dans un dossier de **votre Google Drive**.
- Rien de secret n'est dans GitHub : la clé d'accès et l'adresse du script se saisissent sur chaque téléphone.

> Les agents n'ont **pas besoin de compte Google ni GitHub** : ils ouvrent une adresse et saisissent la clé d'accès.
> Prévoyez de préférence un compte Google dédié (ex. `eclairages.securite@…`) pour posséder le script et le dossier de données.

## Étape 1 — Google : créer le serveur (≈ 10 min)

1. Connectez-vous au compte Google qui possèdera les données, ouvrez **script.google.com** → **Nouveau projet**.
2. Supprimez le contenu de l'éditeur et collez celui du fichier `google/Code.gs`. Enregistrez (icône disquette).
3. En haut, choisissez la fonction **`initialiser`** puis **Exécuter**. Google demande l'autorisation d'accéder à Drive :
   « Examiner les autorisations » → votre compte → « Paramètres avancés » → « Accéder à … (non sécurisé) » → Autoriser.
   (Cet avertissement est normal : le script est le vôtre, Google ne l'a simplement pas « validé ».)
4. Dans le **Journal d'exécution** (en bas), relevez :
   - `CLE D'ACCES` : la clé à saisir sur chaque téléphone ;
   - le lien du dossier Drive où seront stockées les données.
5. **Déployer → Nouveau déploiement** → roue dentée → **Application Web** :
   - Exécuter en tant que : **Moi** ;
   - Qui a accès : **Tout le monde** (la clé d'accès protège les données) ;
   - **Déployer**, puis copiez l'**URL de l'application Web** (elle se termine par `/exec`).

Pour changer la clé plus tard : ⚙ Paramètres du projet → Propriétés du script → `ACCESS_KEY`.
Si vous modifiez `Code.gs` un jour : Déployer → **Gérer les déploiements** → crayon → Version : « Nouvelle version » → Déployer.

## Étape 2 — GitHub : publier l'application (≈ 10 min)

1. Créez un dépôt sur github.com (nom au choix, par ex. `eclairages-securite`).
   Avec un compte gratuit, GitHub Pages exige un dépôt **public** : ce n'est pas un problème, il ne contient ni données ni clé.
2. Envoyez-y le contenu du dossier `baes/` (dont `public/` et `.github/workflows/pages.yml`).
   Depuis un ordinateur : `git init`, `git add .`, `git commit -m "v1"`, `git remote add origin …`, `git push -u origin main`.
   Depuis le site web : « Add file → Upload files » ne gère pas toujours les dossiers cachés ; pour `.github/workflows/pages.yml`,
   utilisez « Add file → Create new file », tapez ce chemin comme nom, puis collez le contenu du fichier.
3. Dépôt → **Settings → Pages → Build and deployment → Source : GitHub Actions**.
4. Onglet **Actions** : le workflow « Publier l'application sur GitHub Pages » se lance (relancez-le avec « Run workflow » si besoin).
   Au bout d'une minute, l'adresse est `https://<votre-compte>.github.io/<nom-du-dépôt>/`.

Chaque modification poussée sur la branche `main` republie l'application ; les téléphones la récupèrent à la 2ᵉ ouverture.

## Étape 3 — Premier téléphone

1. Ouvrir l'adresse GitHub Pages dans Chrome.
2. Coller l'**URL du script (`…/exec`)** et la **clé d'accès** → « Se connecter ».
3. Créer le premier agent (nom + PIN à 6 chiffres), puis, dans **Gestion**, les sites, bâtiments et étages.
4. Menu ⋮ de Chrome → **Installer l'application** (ou « Ajouter à l'écran d'accueil »).

Pour les autres agents : même adresse, même URL de script, même clé ; ils choisissent leur nom et saisissent leur PIN.

## Étape 4 — Charger un inventaire existant (optionnel)

Pour partir d'un tableau existant plutôt que de tout saisir : **Gestion → Importer un inventaire → Choisir un fichier…**
et sélectionner un fichier `.json` d'import (par ex. `beaulieu-import.json`). L'application affiche un résumé (nombre de bâtiments,
étages, éclairages, télécommandes), puis crée tout au nom de l'agent connecté. Les éléments déjà présents ne sont jamais écrasés :
on peut relancer l'import sans créer de doublons.

## Vérifier

1. Sur deux téléphones, créer un éclairage sur l'un : il apparaît sur l'autre en moins d'une minute (ou en touchant la pastille de synchro).
2. Mode avion sur un téléphone, déclarer une anomalie, désactiver le mode avion : elle apparaît sur l'autre.
3. Les fichiers `ops-000001.jsonl`, … apparaissent dans le dossier Drive : ce sont vos données.

**Si le téléphone affiche « Serveur injoignable »** : vérifiez que l'URL se termine par `/exec`, que le déploiement est réglé sur
« Tout le monde », et que vous avez bien choisi « Nouvelle version » après toute modification du script.

## Sauvegarde

Le dossier Drive *est* la base de données. Faites-en une copie de temps en temps (clic droit → Créer une copie des fichiers).
Pour restaurer : remettre les fichiers `ops-…jsonl` dans le dossier et remettre la propriété du script `TOTAL` au nombre
total d'opérations (nombre de lignes de tous les fichiers). En cas de doute, demandez-moi de préparer l'outil de restauration.

## Limites et points d'attention

- **Non éprouvé sur vos vrais comptes Google** : la logique est testée avec une simulation de Google et l'application
  avec un serveur de test ; le premier essai réel est la vraie validation. Si une étape échoue, notez le message exact.
- Google applique des **quotas** aux scripts gratuits. Avec ~20 agents, l'usage normal reste modeste (une synchro par minute
  par téléphone ouvert, plus une après chaque action). En cas de dépassement, l'application continue de fonctionner hors connexion
  et se resynchronise ensuite.
- Une synchro prend en général une à deux secondes ; la première (téléchargement de tout) est plus longue.
- Le propriétaire du compte Google peut lire le dossier de données.

---

## Variante : serveur Node classique (sans Google)

`server.js` fait la même chose avec un disque à lui (`DATA_DIR/ops.jsonl`). Il faut un hébergeur qui exécute
`node server.js` avec **disque persistant** (les offres gratuites n'en ont pas, vous perdriez les données) et le HTTPS.
Réglages : `ACCESS_KEY`, `DATA_DIR` (disque), `PORT` (lu automatiquement). Un `Dockerfile` est fourni.
Servi par ce serveur, l'application n'a pas besoin de l'adresse du script : laisser ce champ vide.
Sauvegarde : copier `ops.jsonl` chaque jour.

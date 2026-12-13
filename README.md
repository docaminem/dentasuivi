# DentaSuivi — WebApp iPhone pour dentiste collaboratrice

Application web mobile (**PWA**) 100 % locale pour suivre chaque jour les actes réalisés au cabinet, les paiements patients, les frais de laboratoire et simuler librement son pourcentage de fin de mois en **DH (MAD)**.

## Fonctionnalités incluses
- **Journal quotidien** : date, nom du patient (avec auto-complétion & rappel automatique du n° de dossier), n° de dossier, acte, prix en DH, frais de labo optionnels et statut de paiement (`Payé`, `Partiel`, `En attente`).
- **Encaissement rapide** : touchez un badge `Partiel` ou `En attente` pour enregistrer un versement ou solder le reste en 1 tap.
- **Simulateur mensuel de pourcentage** : curseur de `10 %` à `70 %` + raccourcis (`30 %` à `50 %`), choix de la base (`Encaissé` ou `Facturé`) et règle des frais de labo (`Déduits avant %`, `Non déduits`, ou `Partagés 50/50`).
- **Catalogue d'actes favoris** : actes dentaires courants déjà pré-remplis (tous modifiables) pour saisir un acte en quelques secondes entre deux patients.
- **100 % local & sauvegarde iCloud Drive en 1 clic** : données enregistrées dans `IndexedDB` sur l'iPhone, fonctionnant hors-ligne, avec export/restauration `.json` vers **iCloud Drive** via le menu Partager d'iOS, plus export mensuel **Excel / CSV**.

## Comment l'installer sur iPhone (gratuit)
Une PWA doit être ouverte via une adresse **HTTPS** pour pouvoir être installée sur l'écran d'accueil iPhone :

1. **Hébergement gratuit en 1 minute** (au choix) :
   - **Netlify Drop** : allez sur https://app.netlify.com/drop et glissez-déposez simplement ce dossier `fz dentiste`. Vous obtenez un lien `https://...netlify.app` immédiatement.
   - **GitHub Pages** : mettez les fichiers dans un dépôt GitHub et activez *Settings → Pages*.
   - **Vercel / Cloudflare Pages** : déployez ce dossier statique tel quel (aucune étape de build nécessaire).
2. **Sur l'iPhone de votre femme** :
   - Ouvrez le lien HTTPS dans **Safari**.
   - Touchez le bouton **Partager** (carré avec la flèche vers le haut).
   - Touchez **« Sur l'écran d'accueil »** puis **Ajouter**.
   - L'icône **DentaSuivi** apparaît comme une vraie appli, fonctionne hors-ligne et garde toutes ses données en local.

## Tester en local sur Mac
```bash
python3 -m http.server 8080
```
Puis ouvrez `http://localhost:8080` dans votre navigateur.

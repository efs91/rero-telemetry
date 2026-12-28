# Suivi des joueurs

Un petit site protégé par mot de passe : qui est en ligne et avec quel jeu (RERO, RERO 2D ou Robot Combat), tous les comptes, tous les personnages avec leur niveau et leur dernière partie, et ce que consomme le serveur du jeu.

Il tourne sur le VPS, à côté du serveur. Il lit le dossier `data` du jeu sans pouvoir y écrire.

## Mise en place sur le VPS

1. **Mettre à jour le serveur du jeu.** C'est lui qui dit qui est en ligne et ce qu'il consomme.

   ```text
   cd ~/combat-robot
   git pull
   sudo docker compose up -d --build
   ```

2. **Récupérer le site**, juste à côté de `~/combat-robot` :

   ```text
   cd ~
   git clone https://github.com/efs91/rero-telemetry.git rero-suivi
   ```

3. **Choisir le mot de passe.** Dans `~/rero-suivi` :

   ```text
   cp .env.example .env
   nano .env
   ```

   10 caractères au minimum. Prends-en un long que tu n'utilises nulle part ailleurs : le site montre les e-mails des joueurs.

4. **Lancer le site :**

   ```text
   sudo docker compose up -d --build
   ```

5. **Le montrer sur Internet.** Dans ISPConfig, crée le site `suivi.efs91.fr` avec SSL et Let's Encrypt, coche la redirection de http vers https, puis colle le contenu de `apache-directives.conf` dans ses directives Apache.

## Mettre le site à jour

```text
cd ~/rero-suivi
git pull
sudo docker compose up -d --build
```

Le fichier `.env` et l'historique restent en place.

## Bon à savoir

- **Changer le mot de passe** : modifie `.env`, puis relance l'étape 4. Tous les appareils connectés doivent alors se reconnecter.
- **Après 5 mauvais mots de passe**, il faut attendre 5 minutes.
- **Le jeu utilisé, le temps de jeu et les courbes** commencent le jour où le site est lancé. La dernière partie d'un personnage est connue même avant.
- **« RERO (menu) »** : le joueur n'a pas encore choisi son personnage. On ne sait qu'une fois en jeu si c'est RERO ou RERO 2D.
- **Le mode solo sans compte** reste sur l'appareil du joueur : il n'apparaît pas ici.
- L'historique est gardé 6 mois, dans le volume Docker `rero-suivi_memoire`.

## Sur ton PC

Le site marche aussi en local avec une copie du dossier `data` : mets son chemin dans `DONNEES`, lance l'étape 4 sans `sudo`, puis ouvre http://localhost:9087. Tu verras les comptes et les personnages, mais personne en ligne.

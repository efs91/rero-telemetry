# Suivi des joueurs

Un petit site protégé par mot de passe : qui est en ligne et avec quel jeu (RERO, RERO 2D ou Robot Combat), tous les comptes, tous les personnages avec leur niveau et leur dernière partie, et ce que consomme le serveur du jeu.

Un clic sur un personnage ouvre sa fiche : points de STR et INT (Full STR, Full INT ou Mix), équipement, sac, familier, coffre, transport, compétences et quêtes. Les stats d'un objet s'affichent au survol.

Le bouton « Donner » de la fiche envoie un objet, de l'or, de l'XP ou des SP au personnage. La page « Cadeaux » garde la liste de tout ce qui a été donné.

**S'il y a plusieurs serveurs de jeu,** un bouton par serveur apparaît en haut : son nom, s'il marche, et combien de joueurs y sont. Tu choisis un serveur, et les pages montrent ses joueurs, ses personnages, ses cadeaux et ses mesures. Les comptes, eux, sont les mêmes partout.

Il tourne sur le VPS, à côté des serveurs. Il ne change jamais un personnage lui-même : il dépose une demande de cadeau, et c'est le serveur du jeu qui la vérifie et la donne.

- **Le serveur actuel :** il lit son dossier `data`, et n'écrit que dans `data/suivi/demandes`.
- **Les nouveaux serveurs :** il leur pose ses questions sur le réseau de Docker, avec une clé.

## Avec le nouveau serveur, sur son propre VPS

Il est dans `/srv/suivi`, à l'adresse `telemetry.rare-earth-road.fr`. Pour le mettre à jour :

```text
cd /srv/suivi
git pull
docker compose up -d --build
```

Son mot de passe est dans `/srv/suivi/.env` : 10 caractères au minimum. Prends-en un long que tu n'utilises nulle part ailleurs, le site montre les e-mails des joueurs et permet de donner des objets.

Pour l'installer ailleurs, `.env` a besoin de trois lignes : `COMPOSE_FILE=docker-compose.vps.yml`, `MOT_DE_PASSE='…'` et `CLE_SUIVI=…` (la même que dans `/srv/rero/.env`).

Il suit seulement les serveurs de ce VPS. L'ancien est sur une autre machine : pour le suivre, il lui faut son propre site, ci-dessous.

**Quand le jeu a de nouveaux objets :** lancer `python prendre_le_jeu.py` sur le PC, puis envoyer sur GitHub.

## Avec l'ancien serveur, sur l'ancien VPS

1. **Mettre à jour le serveur du jeu.** C'est lui qui dit qui est en ligne, ce qu'il consomme, et qui donne les cadeaux.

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

   10 caractères au minimum. Prends-en un long que tu n'utilises nulle part ailleurs : le site montre les e-mails des joueurs et permet de donner des objets.

4. **Lancer le site :**

   ```text
   sudo docker compose up -d --build
   ```

5. **Le montrer sur Internet.** Dans ISPConfig, crée le site `suivi.efs91.fr` avec SSL et Let's Encrypt, coche la redirection de http vers https, puis colle le contenu de `apache-directives.conf` dans ses directives Apache.

### Suivre aussi un nouveau serveur sur la même machine

Seulement si un nouveau serveur tourne sur cette même machine, dans `~/rero-serveur`.

1. Afficher la clé du suivi. Elle a été créée pendant son installation :

   ```text
   grep CLE_SUIVI ~/rero-serveur/.env
   ```

2. Dans `~/rero-suivi/.env`, écrire ces trois lignes, avec la clé affichée juste avant :

   ```text
   RESEAU=rero-serveur_public
   GENERAL=general:9080
   CLE_SUIVI='la clé'
   ```

3. Relancer le site :

   ```text
   sudo docker compose up -d --build
   ```

La liste des serveurs vient du serveur général : un serveur ajouté plus tard apparaît tout seul. L'historique déjà gardé devient celui du serveur actuel.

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
- **La fiche d'un personnage en ligne** a jusqu'à 20 secondes de retard : on voit sa dernière sauvegarde.
- **Un cadeau ne part que sur le serveur choisi.** Pendant que les deux serveurs tournent, un même personnage peut exister sur les deux : le nom du serveur est écrit sur sa fiche et dans la fenêtre « Donner ».
- **Un cadeau** arrive en quelques secondes si le joueur est en jeu avec ce personnage, sinon à sa prochaine connexion. Si son sac est plein, le reste attend qu'il ait de la place. Une fois envoyé, il ne peut plus être repris.
- **Pour donner**, il faut redire le mot de passe. C'est ensuite bon pour 12 heures sur cet appareil.
- **Les objets de quête et les marchandises** ne peuvent pas être donnés : ils ne se rangent pas dans le sac comme les autres.
- **Les noms, stats et images des objets** viennent du dossier `~/combat-robot` : ils suivent le jeu à chaque `git pull`.
- **Le mode solo sans compte** reste sur l'appareil du joueur : il n'apparaît pas ici.
- L'historique est gardé 6 mois, dans le volume Docker `rero-suivi_memoire`.

## Sur ton PC

Le site marche aussi en local avec une copie du dossier `data` : mets son chemin dans `DONNEES`, celui de Robot Combat dans `JEU`, lance l'étape 4 sans `sudo`, puis ouvre http://localhost:9087. Tu verras les comptes et les personnages, mais personne en ligne.

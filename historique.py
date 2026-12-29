"""La mémoire du site : mesures du serveur, connexions, temps de jeu. Un seul fichier SQLite, dans /memoire."""
import hashlib, hmac, os, sqlite3, threading, time

GARDER = 180 * 86400            # on oublie après 6 mois
PERIODES = {'1h': (3600, 60), '24h': (86400, 300), '7j': (7 * 86400, 1800), '30j': (30 * 86400, 7200)}
JEUX = ('rero', 'rero2d', 'rc')
MESURES = ('cpu', 'memoire', 'recu', 'envoye', 'tour')

TABLES = """
CREATE TABLE IF NOT EXISTS mesures(serveur TEXT, t INTEGER, cpu REAL, memoire REAL, recu REAL, envoye REAL, tour REAL, joueurs INTEGER, PRIMARY KEY(serveur, t));
CREATE TABLE IF NOT EXISTS connexions(serveur TEXT, compte TEXT, debut INTEGER, fin INTEGER, jeu TEXT, perso TEXT, PRIMARY KEY(compte, debut, serveur));
CREATE INDEX IF NOT EXISTS connexions_fin ON connexions(fin);
CREATE TABLE IF NOT EXISTS jeux(compte TEXT, jeu TEXT, vu INTEGER, secondes REAL, PRIMARY KEY(compte, jeu));
CREATE TABLE IF NOT EXISTS persos(serveur TEXT, monde TEXT, id TEXT, jeu TEXT, vu INTEGER, secondes REAL, PRIMARY KEY(serveur, monde, id, jeu));
CREATE TABLE IF NOT EXISTS entrees(cle TEXT PRIMARY KEY, fin INTEGER);
CREATE TABLE IF NOT EXISTS droits(cle TEXT PRIMARY KEY, fin INTEGER);
"""


class Historique:
    def __init__(self, chemin):
        os.makedirs(os.path.dirname(chemin), exist_ok=True)
        self._verrou = threading.Lock()
        self._db = sqlite3.connect(chemin, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._ajouter_le_serveur()
        self._db.executescript(TABLES)
        self._heures = {}        # serveur -> heure du dernier état compté
        self._minutes = {}       # serveur -> la minute en cours : [début, [mesures], joueurs au plus haut]
        self._menage = 0.0

    def _ajouter_le_serveur(self):
        """La mémoire d'avant ne connaissait qu'un serveur : ses lignes deviennent celles de « ancien ». Tout ou rien."""
        with self._db:
            self._db.execute('BEGIN')
            for table in ('mesures', 'connexions', 'persos'):
                colonnes = [l['name'] for l in self._db.execute(f'PRAGMA table_info({table})')]
                if not colonnes or 'serveur' in colonnes:
                    continue
                noms = ', '.join(colonnes)
                self._db.execute(f'ALTER TABLE {table} RENAME TO {table}_avant')
                self._db.execute('DROP INDEX IF EXISTS connexions_fin')
                self._db.execute(next(l for l in TABLES.splitlines() if f' {table}(' in l and 'TABLE' in l))
                self._db.execute(f"INSERT INTO {table} (serveur, {noms}) SELECT 'ancien', {noms} FROM {table}_avant")
                self._db.execute(f'DROP TABLE {table}_avant')

    # ------------------------------------------------------------ ce qu'un serveur vient de dire

    def noter(self, serveur, etat):
        heure = float(etat.get('heure') or 0)
        with self._verrou:
            avant = self._heures.get(serveur, 0.0)
            if heure <= avant:
                return
            duree = min(heure - avant, 15.0) if avant else 0.0
            self._heures[serveur] = heure
            joueurs = [j for j in etat.get('joueurs') or [] if isinstance(j, dict)]
            with self._db:
                self._noter_joueurs(serveur, joueurs, int(heure), duree)
                self._noter_mesures(serveur, etat.get('mesures') or {}, heure, _personnes(joueurs))
                if heure > self._menage:
                    self._menage = heure + 86400
                    for table, champ in (('mesures', 't'), ('connexions', 'fin')):
                        self._db.execute(f'DELETE FROM {table} WHERE {champ} < ?', (int(heure) - GARDER,))
                    for table in ('entrees', 'droits'):
                        self._db.execute(f'DELETE FROM {table} WHERE fin < ?', (int(time.time()),))

    def _noter_joueurs(self, serveur, joueurs, heure, duree):
        faits = set()
        for j in joueurs:
            compte, jeu, perso = str(j.get('compte') or ''), str(j.get('jeu') or ''), j.get('perso') or {}
            if compte:
                self._db.execute(
                    "INSERT INTO connexions (serveur, compte, debut, fin, jeu, perso) VALUES(?,?,?,?,?,?) ON CONFLICT(compte, debut, serveur) DO UPDATE SET fin=excluded.fin, "
                    "jeu=CASE WHEN excluded.jeu='rero_inconnu' THEN jeu ELSE excluded.jeu END, "
                    "perso=CASE WHEN excluded.perso='' THEN perso ELSE excluded.perso END",
                    (serveur, compte, int(j.get('depuis') or heure), heure, jeu, str(perso.get('nom') or '')))
            if jeu not in JEUX:
                continue
            if compte and (compte, jeu) not in faits:
                faits.add((compte, jeu))
                self._db.execute(
                    'INSERT INTO jeux VALUES(?,?,?,?) ON CONFLICT(compte, jeu) DO UPDATE SET vu=excluded.vu, secondes=secondes+excluded.secondes',
                    (compte, jeu, heure, duree))
            if perso:
                self._db.execute(
                    'INSERT INTO persos (serveur, monde, id, jeu, vu, secondes) VALUES(?,?,?,?,?,?) ON CONFLICT(serveur, monde, id, jeu) DO UPDATE SET vu=excluded.vu, secondes=secondes+excluded.secondes',
                    (serveur, str(perso.get('monde')), str(perso.get('id')), jeu, heure, duree))

    def _noter_mesures(self, serveur, m, heure, joueurs):
        minute, en_cours = int(heure // 60 * 60), self._minutes.get(serveur)
        if en_cours and en_cours[0] != minute:
            t, lignes, haut = en_cours
            moyennes = []
            for i, cle in enumerate(MESURES):
                v = [l[i] for l in lignes if l[i] is not None]
                moyennes.append((max(v) if cle == 'tour' else sum(v) / len(v)) if v else None)
            self._db.execute(f'INSERT OR REPLACE INTO mesures (serveur, t, {", ".join(MESURES)}, joueurs) VALUES(?,?,?,?,?,?,?,?)', (serveur, t, *moyennes, haut))
            en_cours = None
        if not en_cours:
            en_cours = self._minutes[serveur] = [minute, [], 0]
        en_cours[1].append([m.get('cpu'), m.get('memoire'), m.get('recu'), m.get('envoye'), m.get('tour_ms')])
        en_cours[2] = max(en_cours[2], joueurs)

    # ------------------------------------------------------------ ce que la page demande

    def mesures(self, serveur, periode):
        duree, pas = PERIODES.get(periode, PERIODES['24h'])
        fin = int(time.time())
        with self._verrou:
            lignes = self._db.execute(
                'SELECT t/?*? AS t, avg(cpu) cpu, avg(memoire) memoire, avg(recu) recu, avg(envoye) envoye, max(tour) tour, '
                'max(joueurs) joueurs FROM mesures WHERE serveur = ? AND t >= ? GROUP BY 1 ORDER BY 1', (pas, pas, serveur, fin - duree)).fetchall()
        return {'debut': fin - duree, 'fin': fin, 'pas': pas, 'points': [dict(l) for l in lignes]}

    def connexions(self, serveur, combien=100):
        with self._verrou:
            return [dict(l) for l in self._db.execute('SELECT * FROM connexions WHERE serveur = ? ORDER BY fin DESC, debut DESC LIMIT ?', (serveur, combien))]

    def jeux(self):
        """{compte: [{jeu, vu, secondes}, …]}, le plus récent en premier."""
        return self._par('SELECT compte AS cle, jeu, vu, secondes FROM jeux ORDER BY vu DESC', lambda l: l['cle'])

    def jeux_persos(self):
        """La même chose, par personnage : {(serveur, monde, id): …}."""
        return self._par('SELECT serveur, monde, id, jeu, vu, secondes FROM persos ORDER BY vu DESC', lambda l: (l['serveur'], l['monde'], l['id']))

    def _par(self, requete, cle):
        out = {}
        with self._verrou:
            for l in self._db.execute(requete):
                out.setdefault(cle(l), []).append({'jeu': l['jeu'], 'vu': l['vu'], 'secondes': int(l['secondes'])})
        return out

    def derniers(self):
        """{compte: heure de sa dernière connexion}."""
        with self._verrou:
            return {l['compte']: l['fin'] for l in self._db.execute('SELECT compte, max(fin) AS fin FROM connexions GROUP BY compte')}

    # ------------------------------------------------------------ qui a le droit d'ouvrir le site
    # « entrees » : voir le site ; « droits » : donner des cadeaux, après avoir redit le mot de passe.
    # On garde l'empreinte de la clé mêlée au mot de passe : changer le mot de passe ferme toutes les entrées.

    def ouvrir(self, cle, mot_de_passe, duree, table='entrees'):
        with self._verrou, self._db:
            self._db.execute(f'INSERT OR REPLACE INTO {table} VALUES(?,?)', (_empreinte(cle, mot_de_passe), int(time.time() + duree)))

    def ouverte(self, cle, mot_de_passe, table='entrees'):
        with self._verrou:
            l = self._db.execute(f'SELECT fin FROM {table} WHERE cle=?', (_empreinte(cle, mot_de_passe),)).fetchone()
        return bool(l) and l['fin'] > time.time()

    def fermer(self, cle, mot_de_passe):
        with self._verrou, self._db:
            for table in ('entrees', 'droits'):
                self._db.execute(f'DELETE FROM {table} WHERE cle=?', (_empreinte(cle, mot_de_passe),))


def _empreinte(cle, mot_de_passe):
    return hmac.new(mot_de_passe.encode(), cle.encode(), hashlib.sha256).hexdigest()


def _personnes(joueurs):
    """Nombre de personnes : deux fenêtres du même compte comptent pour une."""
    comptes = {j['compte'] for j in joueurs if j.get('compte')}
    return len(comptes) + sum(1 for j in joueurs if not j.get('compte'))

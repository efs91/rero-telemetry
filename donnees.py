"""Ce que l'ancien serveur de jeu garde dans son dossier « data » : comptes, personnages, guildes, état du moment.
Lecture seule. Les mots de passe, clés de connexion et codes des joueurs ne sortent jamais d'ici."""
import json, os, threading, time

METIERS = {'marchand': 'Marchand', 'chasseur': 'Chasseur', 'voleur': 'Voleur'}


class Donnees:
    def __init__(self, dossier):
        self.dossier = dossier
        self._verrou = threading.Lock()
        self._lus = {}       # fichier -> (date, taille, ce qu'on en a gardé)

    def _chemin(self, *bouts):
        return os.path.join(self.dossier, *bouts)

    def _lire(self, chemin, garder):
        """Un fichier JSON, relu seulement s'il a changé. Le serveur l'efface un instant quand il l'enregistre :
        dans ce cas on rend ce qu'on avait lu la fois d'avant."""
        avant = self._lus.get(chemin)
        try:
            s = os.stat(chemin)
            if avant and avant[:2] == (s.st_mtime_ns, s.st_size):
                return avant[2]
            with open(chemin, encoding='utf-8') as f:
                valeur = garder(json.load(f), s.st_mtime)
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            return avant[2] if avant else None
        self._lus[chemin] = (s.st_mtime_ns, s.st_size, valeur)
        return valeur

    def etat(self):
        """Le dernier état écrit par le serveur (scripts/net/suivi.gd de Robot Combat), ou None."""
        with self._verrou:
            return self._lire(self._chemin('suivi', 'etat.json'), lambda d, _: d if isinstance(d, dict) else None)

    def cadeaux(self):
        """Les cadeaux connus du serveur, avec ce qui a été donné."""
        with self._verrou:
            return self._lire(self._chemin('suivi', 'cadeaux.json'), lambda d, _: [g for g in d if isinstance(g, dict)]) or []

    def probleme(self):
        """Une phrase si on ne peut pas lire les données, sinon ''."""
        chemin = self._chemin('comptes.json')
        try:
            with open(chemin, 'rb') as f:
                f.read(1)
            return ''
        except FileNotFoundError:
            return 'Je ne trouve pas comptes.json. Le dossier DONNEES du fichier .env doit être le dossier « data » du serveur.'
        except OSError:
            return "Je n'ai pas le droit de lire comptes.json."

    def comptes(self):
        with self._verrou:
            return self._lire(self._chemin('comptes.json'), _comptes) or {}

    def _mondes(self):
        try:
            return sorted(e.name for e in os.scandir(self._chemin('rpg')) if e.is_dir())
        except OSError:
            return []

    def persos(self):
        """Tous les personnages : {(monde, id): {...}}."""
        out = {}
        with self._verrou:
            for monde in self._mondes():
                base = self._chemin('rpg', monde)
                guildes = self._guildes(base)
                index = self._lire(os.path.join(base, 'monde.json'), lambda d, _: d.get('comptes') or {}) or {}
                for proprio, liste in index.items():
                    for cid in liste:
                        cid = str(cid)
                        if os.path.basename(cid) != cid:
                            continue
                        c = self._lire(os.path.join(base, 'persos', cid + '.json'), resume)
                        if c:
                            out[(monde, cid)] = dict(c, id=cid, monde=monde, guilde=guildes.get(cid, ''),
                                                     compte=proprio[7:] if proprio.startswith('compte_') else '')
        return out

    def fiche(self, monde, cid):
        """Le fichier entier d'un personnage. monde et cid viennent de persos(), jamais de l'adresse demandée."""
        for _ in range(5):     # le serveur l'efface un instant quand il l'enregistre
            try:
                with open(self._chemin('rpg', monde, 'persos', cid + '.json'), encoding='utf-8') as f:
                    c = json.load(f)
                return c if isinstance(c, dict) else {}
            except (OSError, ValueError):
                time.sleep(0.05)
        return {}

    def _guildes(self, base):
        out = {}
        dossier = os.path.join(base, 'guildes')
        try:
            noms = [n for n in os.listdir(dossier) if n.endswith('.json')]
        except OSError:
            return out
        for n in noms:
            g = self._lire(os.path.join(dossier, n), lambda d, _: (str(d['nom']), list(d['membres'])))
            for cid in (g[1] if g else ()):
                out[cid] = g[0]
        return out

    def taille(self):
        """Place prise par les données du serveur, en octets."""
        total = 0
        for racine, _, fichiers in os.walk(self.dossier):
            for f in fichiers:
                try:
                    total += os.path.getsize(os.path.join(racine, f))
                except OSError:
                    pass
        return total


def _comptes(d, _):
    out = {}
    for cle, u in d['users'].items():
        out[str(cle)] = {
            'id': str(cle), 'nom': str(u.get('name', '')), 'login': str(u.get('login', '')), 'email': str(u.get('email', '')),
            'confirme': bool(u.get('confirmed')), 'admin': bool(u.get('admin')), 'cree': int(u.get('created') or 0),
            'langue': str(u.get('langue', ''))}
    return out


def resume(c, date):
    """Ce que les listes montrent d'un personnage, à partir de son fichier (ou de ce qu'en dit un nouveau serveur)."""
    stats = c.get('stats') or {}
    return {'nom': str(c.get('nom', '')), 'niveau': int(c.get('niveau', 1)) + int(c.get('niveaux_plus', 0)),
            'or': int(c.get('or', 0)), 'metier': METIERS.get(str(c.get('metier', '')), ''),
            'str': int(c.get('str') or 0), 'int': int(c.get('int') or 0),
            'monstres': int(stats.get('monstres', 0)), 'morts': int(stats.get('morts', 0)),
            'vu': int(date)}   # le serveur n'enregistre un personnage que quand on joue avec

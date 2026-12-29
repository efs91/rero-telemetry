"""Les serveurs de jeu suivis par le site, et le serveur général (les comptes, et la liste des serveurs).
L'ancien serveur garde tout dans un dossier « data » (donnees.py). Les nouveaux répondent au site sur le réseau de Docker,
avec la clé CLE_SUIVI. Sans le réglage GENERAL, le site ne suit que l'ancien, comme avant ; sans dossier « data », que les nouveaux."""
import json, os, threading, time
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

from donnees import resume

ANCIEN = 'ancien'               # il n'y en a qu'un : celui du dossier DONNEES
PAS = 5                         # secondes entre deux questions sur le moment présent
LISTES = 30                     # et sur les personnages, les comptes et la liste des serveurs
COMPLET = 600                   # on relit alors tous les personnages, pas seulement ceux qui ont joué
MARGE = 60                      # une sauvegarde encore en route la fois d'avant n'est pas oubliée
_ouvrir = build_opener(ProxyHandler({})).open


class Lien:
    """Un de nos serveurs, sur le réseau de Docker."""

    def __init__(self, adresse, cle):
        self.adresse, self._cle = adresse, cle

    def texte(self, quoi, envoyer=None):
        corps = None if envoyer is None else json.dumps(envoyer).encode()
        demande = Request(f'http://{self.adresse}/suivi/{quoi}', corps, {'X-Cle': self._cle, 'Content-Type': 'application/json'})
        with _ouvrir(demande, timeout=10) as r:
            return r.read().decode()

    def lire(self, quoi):
        return json.loads(self.texte(quoi))


def _phrase(err, nom):
    """Ce qu'il faut régler. Vide : le serveur est seulement arrêté, et la page le dit déjà."""
    if isinstance(err, HTTPError) and err.code == 403:
        return f'La clé CLE_SUIVI du site n’est pas la même que celle de : {nom}.'
    if isinstance(err, HTTPError) and err.code == 404:
        return f'À mettre à jour, ou le réglage CLE_SUIVI lui manque : {nom}.'
    return ''


def _tourner(faire, pas, fini=lambda: False):
    def boucle():
        while not fini():
            try:
                faire()
            except Exception as err:   # une réponse bizarre ne doit pas arrêter le suivi
                print('Suivi :', repr(err), flush=True)
            time.sleep(pas)
    threading.Thread(target=boucle, daemon=True).start()


class Ancien:
    """Le serveur Godot. Les cadeaux passent par des fichiers, qu'il vérifie et applique lui-même."""
    id = ANCIEN

    def __init__(self, nom, donnees, demandes):
        self.nom, self._d, self._demandes = nom, donnees, demandes
        self._taille = (0.0, 0)
        self.etat, self.probleme, self.persos, self.fiche, self.comptes = donnees.etat, donnees.probleme, donnees.persos, donnees.fiche, donnees.comptes

    def taille(self):
        if time.time() - self._taille[0] > 600:
            self._taille = (time.time(), self._d.taille())
        return self._taille[1]

    def cadeaux(self):
        """La liste du serveur, et les demandes qu'il n'a pas encore prises."""
        tous = {str(g.get('id')): g for g in self._d.cadeaux()}
        try:
            noms = [n for n in os.listdir(self._demandes) if n.endswith('.json')]
        except OSError:
            noms = []
        for n in noms:
            try:
                with open(os.path.join(self._demandes, n), encoding='utf-8') as f:
                    tous.setdefault(n[:-5], dict(json.load(f), id=n[:-5], etat='attente', donne=0, fin=0))
            except (OSError, ValueError):
                pass               # le serveur vient de la prendre
        return list(tous.values())

    def donner(self, demande):
        """Rend une phrase si ça ne va pas, sinon ''."""
        chemin = os.path.join(self._demandes, demande['id'] + '.json')
        try:
            with open(chemin + '.tmp', 'w', encoding='utf-8') as f:
                json.dump(demande, f, ensure_ascii=False)
            os.replace(chemin + '.tmp', chemin)
        except OSError as err:
            print('Cadeau :', repr(err), flush=True)
            return 'Je n’arrive pas à déposer la demande dans data/suivi/demandes.'
        return ''


class Nouveau:
    """Un serveur Rust. Tout est relu en arrière-plan : s'il est arrêté, le site ne l'attend pas."""
    MONDE = 'main'

    def __init__(self, sid, nom, lien):
        self.id, self.nom, self._lien, self.fini = sid, nom, lien, False
        self._etat, self._cadeaux, self._persos, self._guildes = None, [], {}, {}
        self._heure = self._octets = 0
        self._listes = self._complet = float('-inf')
        self._probleme = ''
        _tourner(self._suivre, PAS, lambda: self.fini)

    def _suivre(self):
        try:
            self._etat = self._lien.lire('etat')
            self._cadeaux = self._lien.lire('cadeaux')
            if time.monotonic() - self._listes >= LISTES:
                self._lire_persos()
            self._probleme = ''
        except OSError as err:
            self._probleme = _phrase(err, self.nom)

    def _lire_persos(self):
        maintenant = time.monotonic()
        tout = maintenant - self._complet >= COMPLET
        r = self._lien.lire(f'persos?depuis={0 if tout else self._heure - MARGE}')
        persos = {} if tout else dict(self._persos)
        for c in r['persos']:
            cid = str(c['id'])
            persos[cid] = dict(resume(c, c.get('date', 0)), id=cid, monde=self.MONDE, compte=str(c['compte']))
        for cid in r['partis']:
            persos.pop(cid, None)
        self._persos, self._guildes, self._heure, self._octets, self._listes = persos, r['guildes'], int(r['heure']), int(r['taille']), maintenant
        if tout:
            self._complet = maintenant

    def etat(self):
        return self._etat

    def probleme(self):
        return self._probleme

    def taille(self):
        return self._octets

    def persos(self):
        guildes = self._guildes
        return {(self.MONDE, cid): dict(p, guilde=guildes.get(cid, '')) for cid, p in self._persos.items()}

    def fiche(self, _monde, cid):
        """cid vient de persos(), jamais de l'adresse demandée. None : on n'arrive pas à le lire."""
        try:
            return self._lien.lire('perso/' + cid)
        except (OSError, ValueError):
            return None

    def cadeaux(self):
        return [dict(g, monde=self.MONDE) for g in self._cadeaux]

    def donner(self, demande):
        """Rend une phrase si ça ne va pas, sinon ''. Le même numéro ne donne qu'une fois : on peut redemander sans risque."""
        for essai in (1, 2):
            try:
                rep = self._lien.texte('cadeaux', demande)
                break
            except OSError as err:
                print('Cadeau :', repr(err), flush=True)
                if essai == 2:
                    return _phrase(err, self.nom) or 'Le serveur ne répond pas. Regarde la page Cadeaux avant de recommencer : le cadeau est peut-être parti.'
        try:
            self._cadeaux = self._lien.lire('cadeaux')
        except (OSError, ValueError):
            pass                   # la prochaine lecture le montrera
        return 'Ce personnage ou cet objet n’existe plus.' if rep == 'refuse' else ''


class Serveurs:
    def __init__(self, ancien, general, cle):
        self._ancien, self._cle = ancien, cle
        self._liste, self._comptes, self.probleme = {ANCIEN: ancien} if ancien else {}, {}, ''
        self._general = Lien(general, cle) if general else None
        if self._general:
            _tourner(self._suivre, LISTES)

    def _suivre(self):
        try:
            liste = {}
            for s in self._general.lire('serveurs'):
                nom = str(s['nom'].get('fr') or s['id'])
                if s['genre'] == 'godot':
                    if not self._ancien:
                        continue   # il est sur une autre machine
                    liste[ANCIEN] = self._ancien
                else:
                    connu = self._liste.get(s['id'])
                    meme = isinstance(connu, Nouveau) and connu._lien.adresse == s['interne']
                    liste[s['id']] = connu if meme else Nouveau(s['id'], nom, Lien(s['interne'], self._cle))
                liste[ANCIEN if s['genre'] == 'godot' else s['id']].nom = nom
            for sid, s in self._liste.items():
                if isinstance(s, Nouveau) and liste.get(sid) is not s:
                    s.fini = True
            self._liste = liste
            self._comptes = {u['id']: u for u in self._general.lire('comptes')}
            self.probleme = ''
        except OSError as err:
            self.probleme = _phrase(err, 'serveur général') or 'Le serveur général ne répond pas : la liste des serveurs et des comptes n’est peut-être plus à jour.'

    def liste(self):
        return list(self._liste.values())

    def un(self, sid):
        return self._liste.get(sid)

    def comptes(self):
        """Tous les comptes, une seule fois chacun : ils ont le même numéro partout, et c'est le serveur général qui a raison."""
        ancien = self._ancien.comptes() if ANCIEN in self._liste else {}
        return {**ancien, **self._comptes}

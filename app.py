"""Suivi des joueurs de RERO, RERO 2D et Robot Combat : un petit site protégé par mot de passe.
Il suit tous les serveurs de jeu (serveurs.py), et ne change jamais un personnage lui-même : il dépose des demandes de cadeaux
sur le serveur choisi, qui les vérifie et les applique. Python seul, aucune dépendance."""
import hashlib, hmac, ipaddress, json, os, re, secrets, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from donnees import Donnees
from historique import Historique
from jeu import PLUS_MAX, SCEAU_MAX, Jeu
from serveurs import Ancien, Serveurs

ICI = os.path.dirname(os.path.abspath(__file__))
MOT_DE_PASSE = os.environ.get('MOT_DE_PASSE', '')
LONGUEUR = 10                   # longueur minimale du mot de passe
DROIT = 12 * 3600               # après avoir redit le mot de passe, on peut donner pendant 12 heures
MONTANTS = {'or': 10 ** 9, 'xp': 10 ** 10, 'sp': 10 ** 7}   # les mêmes bornes que suivi.gd et suivi.rs
DUREE = 30 * 86400              # on reste connecté 30 jours
VIEUX = 20                      # secondes sans nouvelles : le serveur est arrêté
ESSAIS, PAUSE = 5, 300          # 5 erreurs, puis 5 minutes d'attente
PAGES = {'/': 'index.html', '/style.css': 'style.css', '/app.js': 'app.js', '/icone.svg': 'icone.svg'}
TYPES = {'html': 'text/html; charset=utf-8', 'css': 'text/css; charset=utf-8', 'js': 'text/javascript; charset=utf-8', 'svg': 'image/svg+xml'}
IMAGE = re.compile(r'/image/(objets|competences)/([a-z0-9_]+\.png)')
LIBRES = ('/style.css', '/icone.svg')   # visibles sans mot de passe

DONNEES = os.environ.get('DONNEES', '/donnees')
# sans ce dossier, l'ancien serveur est sur une autre machine : on ne suit que les nouveaux
ancien = Ancien('Serveur actuel', Donnees(DONNEES), os.environ.get('DEMANDES', '/demandes')) if os.path.isdir(DONNEES) else None
serveurs = Serveurs(ancien, os.environ.get('GENERAL', '').strip(), os.environ.get('CLE_SUIVI', '').strip())
jeu = Jeu(os.environ.get('JEU', '/jeu'))
histoire = Historique(os.path.join(os.environ.get('MEMOIRE', '/memoire'), 'suivi.db'))
_erreurs, _verrou = {}, threading.Lock()


def etat():
    """Le moment présent, serveur par serveur."""
    return {'maintenant': int(time.time()), 'probleme': serveurs.probleme, 'serveurs': [etat_de(s) for s in serveurs.liste()]}


def etat_de(s):
    """Un serveur. S'il ne donne plus de nouvelles depuis 20 secondes, personne n'y est en ligne."""
    e, maintenant = s.etat(), time.time()
    out = {'id': s.id, 'nom': s.nom, 'probleme': s.probleme(), 'connu': bool(e), 'marche': False, 'vu': 0, 'debut': 0,
           'connexions': 0, 'joueurs': [], 'mondes': [], 'mesures': {}, 'niveau_max': 100, 'cadeaux': False, 'taille': s.taille()}
    if not e:
        return out
    out.update(vu=int(e.get('heure') or 0), debut=int(e.get('debut') or 0), niveau_max=int(e.get('niveau_max') or 100),
               cadeaux=bool(e.get('cadeaux')))
    out['marche'] = maintenant - out['vu'] <= VIEUX
    if out['marche']:
        noms = serveurs.comptes()
        out.update(connexions=e.get('connexions') or 0, mondes=e.get('mondes') or [], mesures=e.get('mesures') or {},
                   probleme=out['probleme'] or str(e.get('alerte') or ''))
        out['joueurs'] = [dict(j, nom=noms.get(str(j.get('compte')), {}).get('nom') or j.get('nom') or 'Sans compte')
                          for j in e.get('joueurs') or [] if isinstance(j, dict)]
    return out


def comptes():
    """Tous les comptes, et les personnages de tous les serveurs, avec leur dernière partie et leurs jeux."""
    ici = [(s['id'], j) for s in etat()['serveurs'] for j in s['joueurs']]
    en_ligne = {str(j.get('compte')) for _, j in ici} - {''}
    au_jeu = {(sid, j['perso'].get('monde'), j['perso'].get('id')) for sid, j in ici if j.get('perso')}
    jeux, jeux_persos, derniers = histoire.jeux(), histoire.jeux_persos(), histoire.derniers()
    fiches = serveurs.comptes()
    persos, par_compte = [], {}
    for s in serveurs.liste():
        for cle, p in s.persos().items():
            cle = (s.id, *cle)
            joue = jeux_persos.get(cle, [])
            p = dict(p, serveur=s.id, en_ligne=cle in au_jeu, jeux=joue, type=jeu.type(p['str'], p['int']), secondes=sum(j['secondes'] for j in joue),
                     compte_nom=fiches.get(p['compte'], {}).get('nom', ''))
            persos.append(p)
            par_compte.setdefault(p['compte'], []).append(p)
    out = []
    for cid, u in fiches.items():
        siens = par_compte.get(cid, [])
        joue = jeux.get(cid, [])
        out.append(dict(u, en_ligne=cid in en_ligne, jeux=joue, secondes=sum(j['secondes'] for j in joue), persos=len(siens),
                        niveau=max((p['niveau'] for p in siens), default=0),
                        vu=max([derniers.get(cid, 0)] + [p['vu'] for p in siens])))
    return {'comptes': out, 'persos': persos}


def fiche(sid, monde, cid):
    """Un personnage en détail, ou None s'il n'existe pas, ou si on n'arrive pas à le lire."""
    p = next((p for p in comptes()['persos'] if (p['serveur'], p['monde'], p['id']) == (sid, monde, cid)), None)
    s = serveurs.un(sid)
    tout = s.fiche(p['monde'], p['id']) if p and s else None
    return None if tout is None else dict(p, **jeu.fiche(tout))


def connexions(sid):
    noms = serveurs.comptes()
    return [dict(c, nom=noms.get(c['compte'], {}).get('nom', 'Compte supprimé')) for c in histoire.connexions(sid)]


def cadeaux():
    """Tout ce qui a été donné, sur tous les serveurs, le plus récent en premier."""
    out = []
    for s in serveurs.liste():
        for g in s.cadeaux():
            entier = {k: int(g.get(k) or 0) for k in ('quand', 'or', 'xp', 'sp', 'q', 'plus', 'rar', 'donne', 'fin')}
            objet = str(g.get('objet') or '')
            out.append(dict(entier, id=g['id'], serveur=s.id, monde=str(g.get('monde')), perso=str(g.get('perso')), nom=str(g.get('nom')), etat=str(g.get('etat')),
                            objet=jeu.nom(objet) if objet else '', sceau=jeu.sceau(entier['rar'])))
    return sorted(out, key=lambda g: -g['quand'])


def donner(d):
    """Dépose une demande de cadeau sur le serveur choisi, et sur lui seul. Rend une phrase si elle ne va pas, sinon ''."""
    def nombre(cle, bas, haut):
        v = d.get(cle) or 0
        if isinstance(v, bool) or not isinstance(v, int) or not bas <= v <= haut:
            raise ValueError
        return v
    s = serveurs.un(str(d.get('serveur')))
    p = s and s.persos().get((str(d.get('monde')), str(d.get('perso'))))
    if not p:
        return 'Ce personnage n’existe plus.'
    demande = {'id': f'{int(time.time())}-{secrets.token_hex(6)}', 'monde': p['monde'], 'perso': p['id'], 'nom': p['nom'], 'quand': int(time.time())}
    try:
        demande.update({k: nombre(k, 0, haut) for k, haut in MONTANTS.items()})
        if d.get('objet'):
            objet = jeu.donnable(str(d['objet']))
            if not objet:
                return 'Cet objet ne peut pas être donné.'
            demande.update(objet=str(d['objet']), q=nombre('q', 1, jeu.maxi(objet)), plus=nombre('plus', 0, PLUS_MAX), rar=nombre('rar', 0, SCEAU_MAX))
    except ValueError:
        return 'Un des nombres ne va pas : vérifie les quantités.'
    if not demande.get('objet') and not any(demande[k] for k in MONTANTS):
        return 'Choisis au moins une chose à donner.'
    if not (s.etat() or {}).get('cadeaux'):
        return f'{s.nom} : à mettre à jour avant de pouvoir donner.'
    print('Cadeau :', s.id, json.dumps(demande, ensure_ascii=False), flush=True)
    return s.donner(demande)


def surveiller():
    """Relit l'état de chaque serveur toutes les 5 secondes, et le garde en mémoire."""
    while True:
        for s in serveurs.liste():
            try:
                e = s.etat()
                if e and time.time() - float(e.get('heure') or 0) <= VIEUX:
                    histoire.noter(s.id, e)
            except Exception as err:   # un état bizarre ne doit pas arrêter le suivi
                print('Suivi :', s.id, repr(err), flush=True)
        time.sleep(5)


class Site(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    server_version, sys_version = 'suivi', ''
    timeout = 30

    def log_message(self, *a):
        pass

    # ------------------------------------------------------------ réponses

    def _repondre(self, code, corps=b'', genre='text/plain; charset=utf-8', cache='no-store', **entetes):
        self.send_response(code)
        self.send_header('Content-Type', genre)
        self.send_header('Content-Length', str(len(corps)))
        self.send_header('Cache-Control', cache)
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Robots-Tag', 'noindex, nofollow')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        for nom, valeur in entetes.items():
            self.send_header(nom.replace('_', '-'), valeur)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(corps)

    def _json(self, valeur, code=200):
        self._repondre(code, json.dumps(valeur, ensure_ascii=False).encode(), 'application/json; charset=utf-8')

    def _fichier(self, nom, code=200, **remplacer):
        with open(os.path.join(ICI, 'page', nom), encoding='utf-8') as f:
            corps = f.read()
        for cle, valeur in remplacer.items():
            corps = corps.replace('{{%s}}' % cle, valeur)
        self._repondre(code, corps.encode(), TYPES[nom.rsplit('.', 1)[1]])

    def _image(self, dossier, nom):
        try:
            with open(os.path.join(jeu.images, dossier, nom), 'rb') as f:
                self._repondre(200, f.read(), 'image/png', cache='private, max-age=86400')
        except OSError:
            self._repondre(404, 'Rien ici.'.encode())

    def _entree(self, message='', code=200):
        self._fichier('connexion.html', code, message=message)

    # ------------------------------------------------------------ qui est là

    def _cle(self):
        for bout in self.headers.get('Cookie', '').split(';'):
            nom, _, valeur = bout.strip().partition('=')
            if nom == 'suivi':
                return valeur
        return ''

    def _ouvert(self):
        cle = self._cle()
        return len(MOT_DE_PASSE) >= LONGUEUR and bool(cle) and histoire.ouverte(cle, MOT_DE_PASSE)

    def _adresse(self):
        """L'adresse du visiteur : la dernière ajoutée par le serveur web (les autres peuvent être inventées)."""
        a = self.headers.get('X-Forwarded-For', '').split(',')[-1].strip() or self.client_address[0]
        try:
            ip = ipaddress.ip_address(a)
        except ValueError:
            return '?'
        return str(ipaddress.ip_network(f'{ip}/64', strict=False)) if ip.version == 6 else str(ip)

    def _https(self):
        return self.headers.get('X-Forwarded-Proto', '').lower() == 'https'

    def _en_clair(self):
        """Arrivé par http au lieu de https : on renvoie vers l'adresse protégée, avant de demander le mot de passe."""
        hote = self.headers.get('Host', '')
        if self.headers.get('X-Forwarded-Proto', '').lower() != 'http' or not re.fullmatch(r'[A-Za-z0-9.-]+', hote):
            return False
        self._repondre(301, Location=f'https://{hote}/')
        return True

    def _temoin(self, valeur, duree):
        return f'suivi={valeur}; Path=/; Max-Age={duree}; HttpOnly; SameSite=Lax' + ('; Secure' if self._https() else '')

    # ------------------------------------------------------------ demandes

    def do_GET(self):
        if self._en_clair():
            return
        url = urlsplit(self.path)
        p, q = url.path, parse_qs(url.query)
        voulu = lambda cle, sinon='': q.get(cle, [sinon])[0]
        if p in LIBRES:
            return self._fichier(PAGES[p])
        if not self._ouvert():
            if p.startswith('/api/'):
                return self._json({'erreur': 'connexion'}, 401)
            if p != '/':
                return self._repondre(404, 'Rien ici.'.encode())
            if len(MOT_DE_PASSE) < LONGUEUR:
                return self._entree(f'Choisis d’abord un mot de passe d’au moins {LONGUEUR} caractères : MOT_DE_PASSE, dans le fichier .env, puis relance.')
            return self._entree()
        if p in PAGES:
            return self._fichier(PAGES[p])
        if p == '/api/etat':
            return self._json(etat())
        if p == '/api/comptes':
            return self._json(comptes())
        if p == '/api/connexions':
            return self._json(connexions(voulu('serveur')))
        if p == '/api/objets':
            return self._json(dict(jeu.catalogue(), montants=MONTANTS))
        if p == '/api/cadeaux':
            return self._json({'cadeaux': cadeaux(), 'droit': histoire.ouverte(self._cle(), MOT_DE_PASSE, 'droits')})
        if p == '/api/perso':
            f = fiche(voulu('serveur'), voulu('monde'), voulu('id'))
            return self._json(f) if f else self._json({'erreur': 'inconnu'}, 404)
        image = IMAGE.fullmatch(p)
        if image:
            return self._image(*image.groups())
        if p == '/api/mesures':
            return self._json(histoire.mesures(voulu('serveur'), voulu('periode', '24h')))
        self._repondre(404, 'Rien ici.'.encode())

    do_HEAD = do_GET

    def do_POST(self):
        try:
            taille = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            taille = -1
        if not 0 <= taille <= 4096:
            self.close_connection = True
            return self._repondre(413, 'Trop long.'.encode())
        corps = self.rfile.read(taille).decode('utf-8', 'replace')
        if self._en_clair():
            return
        p = urlsplit(self.path).path
        if p == '/deconnexion':
            histoire.fermer(self._cle(), MOT_DE_PASSE)
            return self._repondre(303, Location='./', Set_Cookie=self._temoin('', 0))
        if p in ('/api/confirmer', '/api/donner'):
            return self._cadeau(p, corps)
        if p != '/connexion':
            return self._repondre(404, 'Rien ici.'.encode())
        faux, code = self._essayer(parse_qs(corps, keep_blank_values=True).get('mot_de_passe', [''])[0])
        if faux:
            return self._entree(faux, code)
        cle = secrets.token_urlsafe(32)
        histoire.ouvrir(cle, MOT_DE_PASSE, DUREE)
        self._repondre(303, Location='./', Set_Cookie=self._temoin(cle, DUREE))

    def _cadeau(self, p, corps):
        if not self._ouvert():
            return self._json({'erreur': 'connexion'}, 401)
        # seulement depuis nos pages : un autre site ne peut pas envoyer de demande à notre place
        if self.headers.get('Sec-Fetch-Site', 'same-origin') != 'same-origin' or self.headers.get_content_type() != 'application/json':
            return self._json({'erreur': 'Demande refusée.'}, 403)
        try:
            d = json.loads(corps)
        except ValueError:
            d = None
        if not isinstance(d, dict):
            return self._json({'erreur': 'Demande illisible.'}, 400)
        if p == '/api/confirmer':
            faux, code = self._essayer(str(d.get('mot_de_passe', '')))
            if not faux:
                histoire.ouvrir(self._cle(), MOT_DE_PASSE, DROIT, 'droits')
            return self._json({'erreur': faux}, code)
        if not histoire.ouverte(self._cle(), MOT_DE_PASSE, 'droits'):
            return self._json({'erreur': 'Redis ton mot de passe.', 'mot_de_passe': True}, 403)
        faux = donner(d)
        self._json({'erreur': faux}, 400 if faux else 200)

    def _essayer(self, essai):
        """Compare un mot de passe. Rend ('', 200) si c'est le bon, sinon la phrase à montrer et le code."""
        qui, maintenant = self._adresse(), time.time()
        with _verrou:
            for a in [a for a, (_, fin) in _erreurs.items() if fin < maintenant]:
                del _erreurs[a]
            combien = _erreurs.get(qui, (0, 0))[0]
            if combien >= ESSAIS:
                return 'Trop d’essais. Attends 5 minutes.', 429
            _erreurs[qui] = (combien + 1, maintenant + PAUSE)   # compté avant de comparer, effacé si c'est le bon
        bon = hmac.compare_digest(hashlib.sha256(essai.encode()).digest(), hashlib.sha256(MOT_DE_PASSE.encode()).digest())
        if len(MOT_DE_PASSE) < LONGUEUR or not bon:
            return 'Ce n’est pas le bon mot de passe.', 403
        with _verrou:
            _erreurs.pop(qui, None)
        return '', 200


if __name__ == '__main__':
    threading.Thread(target=surveiller, daemon=True).start()
    print('Suivi prêt.', ancien.probleme() if ancien else '', flush=True)
    ThreadingHTTPServer(('0.0.0.0', int(os.environ.get('PORT_INTERNE', '8080'))), Site).serve_forever()

"""Suivi des joueurs de RERO, RERO 2D et Robot Combat : un petit site protégé par mot de passe.
Il lit le dossier « data » du serveur de jeu, sans jamais y écrire. Python seul, aucune dépendance."""
import hashlib, hmac, ipaddress, json, os, re, secrets, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from donnees import Donnees
from historique import Historique

ICI = os.path.dirname(os.path.abspath(__file__))
MOT_DE_PASSE = os.environ.get('MOT_DE_PASSE', '')
LONGUEUR = 10                   # longueur minimale du mot de passe
DUREE = 30 * 86400              # on reste connecté 30 jours
VIEUX = 20                      # secondes sans nouvelles : le serveur est arrêté
ESSAIS, PAUSE = 5, 300          # 5 erreurs, puis 5 minutes d'attente
PAGES = {'/': 'index.html', '/style.css': 'style.css', '/app.js': 'app.js', '/icone.svg': 'icone.svg'}
TYPES = {'html': 'text/html; charset=utf-8', 'css': 'text/css; charset=utf-8', 'js': 'text/javascript; charset=utf-8', 'svg': 'image/svg+xml'}
LIBRES = ('/style.css', '/icone.svg')   # visibles sans mot de passe

donnees = Donnees(os.environ.get('DONNEES', '/donnees'))
histoire = Historique(os.path.join(os.environ.get('MEMOIRE', '/memoire'), 'suivi.db'))
_erreurs, _verrou = {}, threading.Lock()
_taille = [0.0, 0]


def etat():
    """Le moment présent. Si le serveur n'écrit plus depuis 20 secondes, personne n'est en ligne."""
    e = donnees.etat()
    maintenant = time.time()
    if maintenant - _taille[0] > 600:
        _taille[:] = [maintenant, donnees.taille()]
    out = {'maintenant': int(maintenant), 'probleme': donnees.probleme(), 'connu': bool(e), 'marche': False, 'vu': 0, 'debut': 0,
           'connexions': 0, 'joueurs': [], 'mondes': [], 'mesures': {}, 'niveau_max': 100, 'taille': _taille[1]}
    if not e:
        return out
    out.update(vu=int(e.get('heure') or 0), debut=int(e.get('debut') or 0), niveau_max=int(e.get('niveau_max') or 100))
    out['marche'] = maintenant - out['vu'] <= VIEUX
    if out['marche']:
        noms = donnees.comptes()
        out.update(connexions=e.get('connexions') or 0, mondes=e.get('mondes') or [], mesures=e.get('mesures') or {})
        out['joueurs'] = [dict(j, nom=noms.get(str(j.get('compte')), {}).get('nom') or j.get('nom') or 'Sans compte')
                          for j in e.get('joueurs') or [] if isinstance(j, dict)]
    return out


def comptes():
    """Tous les comptes et tous les personnages, avec leur dernière partie et leurs jeux."""
    ici = etat()
    en_ligne = {str(j.get('compte')) for j in ici['joueurs']} - {''}
    au_jeu = {(j['perso'].get('monde'), j['perso'].get('id')) for j in ici['joueurs'] if j.get('perso')}
    jeux, jeux_persos, derniers = histoire.jeux(), histoire.jeux_persos(), histoire.derniers()
    fiches = donnees.comptes()
    persos, par_compte = [], {}
    for cle, p in donnees.persos().items():
        joue = jeux_persos.get(cle, [])
        p = dict(p, en_ligne=cle in au_jeu, jeux=joue, secondes=sum(j['secondes'] for j in joue),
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


def connexions():
    noms = donnees.comptes()
    return [dict(c, nom=noms.get(c['compte'], {}).get('nom', 'Compte supprimé')) for c in histoire.connexions()]


def surveiller():
    """Relit l'état du serveur toutes les 5 secondes, et le garde en mémoire."""
    while True:
        try:
            e = donnees.etat()
            if e and time.time() - float(e.get('heure') or 0) <= VIEUX:
                histoire.noter(e)
        except Exception as err:   # un état bizarre ne doit pas arrêter le suivi
            print('Suivi :', repr(err), flush=True)
        time.sleep(5)


class Site(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    server_version, sys_version = 'suivi', ''
    timeout = 30

    def log_message(self, *a):
        pass

    # ------------------------------------------------------------ réponses

    def _repondre(self, code, corps=b'', genre='text/plain; charset=utf-8', **entetes):
        self.send_response(code)
        self.send_header('Content-Type', genre)
        self.send_header('Content-Length', str(len(corps)))
        self.send_header('Cache-Control', 'no-store')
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
        """L'adresse du visiteur : la dernière ajoutée par Apache (les autres peuvent être inventées)."""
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
        p = url.path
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
            return self._json(connexions())
        if p == '/api/mesures':
            return self._json(histoire.mesures(parse_qs(url.query).get('periode', ['24h'])[0]))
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
        if p != '/connexion':
            return self._repondre(404, 'Rien ici.'.encode())
        qui, maintenant = self._adresse(), time.time()
        with _verrou:
            for a in [a for a, (_, fin) in _erreurs.items() if fin < maintenant]:
                del _erreurs[a]
            combien = _erreurs.get(qui, (0, 0))[0]
            if combien >= ESSAIS:
                return self._entree('Trop d’essais. Attends 5 minutes.', 429)
            _erreurs[qui] = (combien + 1, maintenant + PAUSE)   # compté avant de comparer, effacé si c'est le bon
        essai = parse_qs(corps, keep_blank_values=True).get('mot_de_passe', [''])[0]
        bon = hmac.compare_digest(hashlib.sha256(essai.encode()).digest(), hashlib.sha256(MOT_DE_PASSE.encode()).digest())
        if len(MOT_DE_PASSE) < LONGUEUR or not bon:
            return self._entree('Ce n’est pas le bon mot de passe.', 403)
        with _verrou:
            _erreurs.pop(qui, None)
        cle = secrets.token_urlsafe(32)
        histoire.ouvrir(cle, MOT_DE_PASSE, DUREE)
        self._repondre(303, Location='./', Set_Cookie=self._temoin(cle, DUREE))


if __name__ == '__main__':
    threading.Thread(target=surveiller, daemon=True).start()
    print('Suivi prêt.', donnees.probleme(), flush=True)
    ThreadingHTTPServer(('0.0.0.0', int(os.environ.get('PORT_INTERNE', '8080'))), Site).serve_forever()

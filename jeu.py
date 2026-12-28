"""Les règles et les images du jeu (dépôt de Robot Combat, en lecture seule) : de quoi montrer un objet comme dans le jeu.
Mêmes calculs que scripts/rpg/rpg_item_icon.gd (l'aide au survol) et rpg_world.gd."""
import json, os, re, struct

PAS_DONNES = ('quete', 'marchandise')
EQUIPEMENT = ('arme', 'armure', 'bijou')
PLUS_MAX, SCEAU_MAX = 15, 3
POCHE = 5                       # cases de la sacoche, après celles du sac (éléments et poudre)
STATS = [                       # clé, nom, unité, et si une arme la donne en « mini ~ maxi »
    ('degats', 'Attaque physique', '', True), ('magie', 'Attaque magique', '', True),
    ('def_phys', 'Défense physique', '', False), ('def_mag', 'Défense magique', '', False),
    ('abs_phys', 'Absorption physique', ' %', False), ('abs_mag', 'Absorption magique', ' %', False),
    ('dur', 'Solidité', '', False), ('portee', "Distance d'attaque", '', False),
    ('taux_attaque', "Taux d'attaque", '', False), ('parade', 'Taux de parade', '', False),
    ('taux_blocage', 'Taux de blocage', ' %', False), ('critique', 'Critique', ' %', False),
    ('renf_phys', 'Renfort physique', ' %', True), ('renf_mag', 'Renfort magique', ' %', True)]


def _d(x):
    return x if isinstance(x, dict) else {}


def _l(x):
    return x if isinstance(x, list) else []


def _nombre(v):
    return str(round(v)) if abs(v - round(v)) < 0.05 or v >= 100 else f'{v:.1f}'.replace('.', ',')


def _ecart(mult):
    p = round((mult - 1) * 100)
    return f'({"+" if p >= 0 else ""}{p} %)'


class Jeu:
    def __init__(self, dossier):
        self._regles = os.path.join(dossier, 'rpg', 'regles.json')
        self.images = os.path.join(dossier, 'images')
        self._lu, self._date, self._cases = {}, None, {}

    def regles(self):
        """Relues seulement quand le jeu a été mis à jour."""
        try:
            date = os.stat(self._regles).st_mtime_ns
            if date != self._date:
                with open(self._regles, encoding='utf-8') as f:
                    self._lu = json.load(f)
                self._date, self._cases = date, {}
        except (OSError, ValueError):
            pass
        return self._lu

    def _r(self, section):
        return _d(self.regles().get(section))

    def _nom(self, section, cle):
        return str(_d(self._r(section).get(cle)).get('label', cle))

    # ------------------------------------------------------------ images

    def _image(self, i, tour=0):
        """L'image d'un objet : la sienne, celle qu'il emprunte, ou une case de la planche de sa famille (epee_3 : 3e case)."""
        if i in self._cases:
            return self._cases[i]
        o, out = _d(self._r('objets').get(i)), None
        famille = re.fullmatch(r'(.+)_(\d+)', i)
        if 'image' in o and tour < 3:
            out = self._image(str(o['image']), tour + 1)
        elif self._cote(i):
            out = {'fichier': i + '.png', 'case': 0, 'cases': 1}
        elif famille and self._cote(famille[1]):
            n = max(1, self._cote(famille[1]))
            out = {'fichier': famille[1] + '.png', 'case': min(max(int(famille[2]) - 1, 0), n - 1), 'cases': n}
        self._cases[i] = out
        return out

    def _cote(self, nom):
        """Nombre de cases carrées dans l'image, 0 si elle n'existe pas."""
        if not re.fullmatch(r'[a-z0-9_]+', nom):
            return 0
        try:
            with open(os.path.join(self.images, 'objets', nom + '.png'), 'rb') as f:
                large, haut = struct.unpack('>II', f.read(24)[16:24])
            return max(1, round(large / haut))
        except (OSError, struct.error, ZeroDivisionError):
            return 0

    # ------------------------------------------------------------ un objet

    def objet(self, it):
        """Un objet prêt à afficher, avec son aide au survol. None pour une case vide."""
        if not isinstance(it, dict) or not it.get('id'):
            return None
        i = str(it['id'])
        d = _d(self._r('objets').get(i))
        plus, q, rar = int(it.get('plus') or 0), int(it.get('q') or 1), int(it.get('rar') or 0)
        sceaux = _l(self.regles().get('raretes'))
        sceau = _d(sceaux[min(max(rar, 0), len(sceaux) - 1)]) if sceaux else {}
        casse = 'durabilite' in d and float(it.get('dur', 1)) <= 0
        lignes = self._lignes(it, d, plus, sceau if rar > 0 else None, casse)
        return {'nom': str(d.get('label', i)) + (f' +{plus}' if plus else ''), 'image': self._image(i), 'q': q, 'plus': plus,
                'casse': casse, 'couleur': sceau.get('couleur', '') if rar > 0 else '', 'lignes': lignes}

    def _lignes(self, it, d, plus, sceau, casse):
        out, genre = [], str(d.get('type', ''))
        def dire(texte, sorte=''):
            out.append([sorte, texte])
        bs, opt, options = _d(it.get('bs')), _d(it.get('opt')), self._r('options')
        if sceau:
            dire(str(sceau.get('label', '')), 'sceau')
        if casse:
            dire('Cassé', 'casse')
        niveau = int(d.get('niveau') or 0)
        if 'degre' in d:
            dire(f'Niveau {max(1, niveau)} (degré {int(d["degre"])})')
        elif niveau > 1:
            dire(f'Niveau requis : {niveau}')
        arme, armure = _d(self._r('armes').get(str(d.get('arme', '')))), _d(self._r('armures').get(str(d.get('armure', ''))))
        if genre == 'arme':
            dire(str(arme.get('label', '')) + (', à deux mains' if arme.get('deux_mains') and d.get('arme') != 'lame' else ''))
        elif armure:
            dire('Armure ' + str(armure.get('label', '')).lower())

        usure = 0.3 if casse else 1.0
        bonus = 1 + float(self._r('alchimie').get('bonus_par_niveau', 0.08)) * plus + float(_d(sceau).get('bonus', 0))
        fois = lambda k: 1 + float(bs.get(k) or 0) / 100
        for cle, nom, unite, ecart in STATS:
            if cle == 'dur':
                if 'durabilite' in d:
                    base = float(d['durabilite'])
                    maxi = round(base * fois('dur') * (1 + float(opt.get('durabilite') or 0) / 100) * (1 - float(it.get('abime') or 0) / 100))
                    reste = float(it.get('dur') or 0)
                    dire(f'{nom} {int(-(-reste // 1))} / {maxi} {_ecart(maxi / max(1.0, base))}')
                continue
            if cle == 'portee':
                if genre != 'arme':
                    continue
                base, mult = float(arme.get('portee', 40)), fois(cle)
            elif cle in d:
                base, mult = float(d[cle]), fois(cle) * (usure if cle in ('critique', 'taux_blocage') else bonus * usure)
            else:
                continue
            v = base * mult
            texte = f'{_nombre(v * .9)}{unite} ~ {_nombre(v * 1.1)}{unite}' if ecart and genre == 'arme' else _nombre(v) + unite
            dire(f'{nom} {texte} {_ecart(mult)}')
        if armure:
            vite = float(armure.get('vitesse', 1))
            dire(f'Vitesse de marche {round(vite * 100)} % {_ecart(vite)}')
        if 'effet' in d and 'valeur' in d:
            dire(f'Rend {int(d["valeur"])} points de {"vie" if d["effet"] == "vie" else "mana"}')
        if genre in ('arme', 'armure', 'bijou'):
            sorte = 'bouclier' if d.get('blocage') else genre
            dire(f'Options magiques : {len(opt)} / {sum(sorte in _l(_d(o).get("pour")) for o in options.values())}')
        for cle, v in opt.items():
            o, v = _d(options.get(cle)), int(v or 0)
            nom = str(o.get('label', cle))
            dire(f'{nom} ({v} charge{"s" if v > 1 else ""})' if o.get('charges') else f'{nom} +{v}{" %" if o.get("pct") else ""}', 'option')
        if genre == 'monture':
            dire(f'Monture ×{_nombre(float(_d(self._r("chevaux").get(str(d.get("monture", "")))).get("vitesse", 1)))} plus vite qu’à pied')
        if d.get('desc') and genre in ('tablette', 'poudre', 'transport', 'monture', 'parchemin', 'pilule'):
            dire(str(d['desc']), 'desc')
        return out

    # ------------------------------------------------------------ ce qu'on peut donner

    def donnable(self, i):
        """La fiche de l'objet s'il peut aller dans un sac, sinon None. Mêmes règles que suivi.gd (_verifier)."""
        d = self._r('objets').get(i)
        return d if isinstance(d, dict) and d.get('type') not in PAS_DONNES else None

    def catalogue(self):
        out = [dict(self.objet({'id': i, 'dur': d.get('durabilite', 1)}), id=i, equipement=d.get('type') in EQUIPEMENT, maxi=self.maxi(d))
               for i, d in self._r('objets').items() if self.donnable(i)]
        return {'objets': out, 'plus_max': PLUS_MAX, 'sceaux': [{'nom': str(_d(s).get('label', '')), 'couleur': str(_d(s).get('couleur', ''))}
                                                                for s in _l(self.regles().get('raretes'))[:SCEAU_MAX + 1]]}

    def maxi(self, d):
        return 10000 if int(d.get('pile') or 1) > 1 else 30

    def nom(self, i):
        return self._nom('objets', i)

    def sceau(self, rar):
        l = _l(self.regles().get('raretes'))
        return str(_d(l[rar]).get('label', '')) if 0 < rar < len(l) else ''

    # ------------------------------------------------------------ un personnage

    def type(self, force, intelligence):
        """« Full STR », « Full INT » ou « Mix », d'après les points placés (au moins 9 sur 10 du même côté : full)."""
        s = self._r('stats')
        f, i = max(0, force - int(s.get('str_depart', 10))), max(0, intelligence - int(s.get('int_depart', 10)))
        if f + i == 0:
            return ''
        return 'Full STR' if f >= 9 * i else 'Full INT' if i >= 9 * f else 'Mix'

    def _xp(self, n):
        p = self._r('progression')
        fin, base = int(p.get('xp_debut_niv', 0)), float(p.get('xp_base', 1)) * n ** float(p.get('xp_exp', 1))
        if n < fin and fin >= 3:
            a, b = float(p.get('xp_debut', 1)), float(p.get('xp_debut_fin', 1))
            base *= a + (b - a) * ((n - 1) / (fin - 2)) ** 2
        return max(1, round(base))

    def fiche(self, c):
        """Tout ce qu'on montre d'un personnage, à partir de son fichier."""
        inv_regles = self._r('inventaire')
        places, inv = int(inv_regles.get('places', 30)), _l(c.get('inv'))
        eq = _d(c.get('eq'))
        noms = self._r('emplacements_labels')
        niveau = int(c.get('niveau') or 1) + int(c.get('niveaux_plus') or 0)
        plein = lambda liste: [o for o in map(self.objet, _l(liste)) if o]
        en_plus = lambda k: sum(int(_d(_d(o).get('opt')).get(k) or 0) for o in eq.values())
        force, intel = int(c.get('str') or 0), int(c.get('int') or 0)

        metier, commerce = str(c.get('metier') or ''), self._r('commerce')
        points = int(_d(c.get('metiers')).get(metier) or 0)
        rang = max(1, sum(points >= int(n) for n in _l(commerce.get('niveaux')))) if metier else 0

        famille = str(c.get('familier') or '')
        sifflet = next((k for k, o in self._r('objets').items() if famille and _d(o).get('familier') == famille), '')
        sac_familier = plein(c.get('fam_sac'))
        transport = _d(c.get('transport'))
        cargo = [self.objet({'id': k, 'q': n}) for k, n in _d(transport.get('cargo')).items() if int(n or 0) > 0]

        competences = []
        for k, r in _d(c.get('competences')).items():
            s = _d(self._r('competences').get(k))
            if int(r or 0) > 0:
                competences.append({'nom': str(s.get('label', k)), 'fichier': k + '.png', 'rang': int(r), 'arbre': self._nom('arbres', str(s.get('arbre', ''))),
                                    'lignes': [['', f'Rang {int(r)} / {int(s.get("rangs", r))}'], ['desc', str(s.get('desc', ''))]]})
        competences.sort(key=lambda s: (s['arbre'], s['nom']))
        quetes = _d(c.get('quetes'))
        pages = [_l(c.get('stock'))] + [_l(p) for p in _l(c.get('stock_pages'))]
        return {
            'type': self.type(force, intel), 'str': force, 'int': intel, 'str_plus': en_plus('str'), 'int_plus': en_plus('int'),
            'str_depart': int(self._r('stats').get('str_depart', 10)), 'int_depart': int(self._r('stats').get('int_depart', 10)),
            'points': int(c.get('points') or 0), 'sp': int(c.get('sp') or 0),
            'xp_manque': max(0, self._xp(niveau) - int(c.get('xp') or 0)),
            'xp': min(100.0, 100 * int(c.get('xp') or 0) / self._xp(niveau)),
            'ville': self._nom('villes', str(c.get('ville_retour') or '')),
            'metier_niveau': rang,
            'equipement': [{'place': str(noms.get(k, k)), 'objet': self.objet(eq.get(k))} for k in _l(self.regles().get('emplacements')) or eq],
            'sac': [self.objet(o) for o in (inv[:places] + [None] * places)[:places]],
            'sacoche': plein(inv[places:places + POCHE]),
            'coffre': [plein(p) for p in pages],
            'coffre_places': int(inv_regles.get('stockage', 200)) * int(inv_regles.get('pages', 1)),
            'familier': {'nom': self._nom('familiers', famille) if famille else '', 'objet': self.objet({'id': sifflet}), 'sac': sac_familier,
                         'places': int(inv_regles.get('familier', 30))} if famille or sac_familier else None,
            'transport': {'nom': self._nom('transports', str(transport.get('type', ''))), 'marchandises': cargo} if transport.get('type') else None,
            'maitrises': sorted(({'nom': self._nom('arbres', k), 'niveau': int(n)} for k, n in _d(c.get('maitrises')).items() if int(n or 0) > 0),
                                key=lambda m: -m['niveau']),
            'competences': competences,
            'quetes_finies': sum(_d(q).get('etat') == 'finie' for q in quetes.values()),
            'quetes': [self._nom('quetes', k) for k, q in quetes.items() if _d(q).get('etat') == 'en_cours'],
            'programmes': sorted(str(k) for k, v in _d(c.get('programmes')).items() if v)}

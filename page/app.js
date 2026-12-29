'use strict';
// Les noms des joueurs viennent des joueurs : tout passe par textContent, jamais par du HTML.

const JEUX = { rero: 'RERO', rero2d: 'RERO 2D', rc: 'Robot Combat', rero_inconnu: 'RERO (menu)' };
const PERIODES = { '1h': '1 h', '24h': '24 h', '7j': '7 jours', '30j': '30 jours' };
const PAGES = ['direct', 'comptes', 'persos', 'cadeaux', 'serveur', 'fiche'];
const $ = (id) => document.getElementById(id);

let etat = null, base = { comptes: [], persos: [] }, connexions = [], mesures = null;
let page = 'direct', periode = '24h', emails = false;
let choix = garde('serveur');   // le serveur de jeu qu'on regarde
let choisi = null, fiche = null;   // le personnage dont on regarde le détail
let cadeaux = [], droit = false, catalogue = null, don = null;   // droit : le mot de passe a été redit ; don : le cadeau en préparation
const ouverts = new Set();

// Le navigateur peut refuser de retenir : on s'en passe.
function garde(cle, valeur) {
  try {
    if (valeur == null) return localStorage.getItem(cle) || '';
    localStorage.setItem(cle, valeur);
  } catch { /* tant pis */ }
  return '';
}

// Le serveur choisi ; le premier de la liste si ce choix n'existe plus. RIEN : pas encore de réponse du site.
const RIEN = { id: '', nom: '…', joueurs: [], mesures: {}, niveau_max: 100 };
const serveur = () => etat && (etat.serveurs.find((x) => x.id === choix) || etat.serveurs[0]) || RIEN;
const nomServeur = (id) => (etat && etat.serveurs.find((x) => x.id === id) || { nom: id }).nom;
const duServeur = (liste) => liste.filter((x) => x.serveur === serveur().id);

function h(genre, attributs, ...enfants) {
  const e = document.createElement(genre);
  for (const [k, v] of Object.entries(attributs || {})) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...enfants.flat(Infinity).filter((x) => x != null && x !== false));
  return e;
}

function s(genre, attributs, texte) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', genre);
  for (const [k, v] of Object.entries(attributs)) e.setAttribute(k, v);
  if (texte != null) e.textContent = texte;
  return e;
}

// ------------------------------------------------------------ écrire les nombres et les dates

const nb = (n, d = 0) => Number(n).toLocaleString('fr-FR', { maximumFractionDigits: d });
const pl = (n, un, des) => nb(n) + ' ' + (n > 1 ? des : un);

function octets(n) {
  if (n == null) return '—';
  for (const [u, v] of [['Go', 2 ** 30], ['Mo', 2 ** 20], ['Ko', 2 ** 10]]) if (n >= v) return nb(n / v, n / v < 10 ? 1 : 0) + ' ' + u;
  return nb(n) + ' octets';
}

function duree(sec) {
  const m = Math.floor(sec / 60), hr = Math.floor(m / 60), j = Math.floor(hr / 24);
  if (m < 1) return 'moins d’une minute';
  if (hr < 1) return m + ' min';
  if (j < 1) return hr + ' h ' + String(m % 60).padStart(2, '0');
  return pl(j, 'jour', 'jours') + (hr % 24 ? ' ' + (hr % 24) + ' h' : '');
}

const quand = (t, options) => new Date(t * 1000).toLocaleString('fr-FR', options);
const dateLongue = (t) => quand(t, { dateStyle: 'full', timeStyle: 'short' });
const jour = (t) => quand(t, { day: 'numeric', month: 'short', year: 'numeric' });

function ilya(t) {
  const d = Date.now() / 1000 - t;
  if (d < 60) return 'à l’instant';
  if (d < 3600) return 'il y a ' + Math.floor(d / 60) + ' min';
  if (d < 86400) return 'il y a ' + Math.floor(d / 3600) + ' h';
  if (d < 7 * 86400) return 'il y a ' + pl(Math.floor(d / 86400), 'jour', 'jours');
  return jour(t);
}

const date = (t, ecrire = ilya) => t ? h('time', { title: dateLongue(t) }, ecrire(t)) : h('span', { class: 'doux', title: 'Pas encore vu depuis que ce site existe' }, '—');
const niveau = (n) => { const max = serveur().niveau_max; return !n ? '—' : n > max ? max + ' (' + n + ')' : String(n); };
const jeu = (j) => h('span', { class: 'jeu ' + j }, JEUX[j] || j);
const jeuDe = (x) => x.jeux.length ? jeu(x.jeux[0].jeu) : h('span', { class: 'doux', title: 'Pas encore vu depuis que ce site existe' }, '—');
const vu = (x) => x.en_ligne ? h('span', { class: 'ici' }, 'En ligne') : date(x.vu);
const versFiche = (serveur, monde, id, nom) => h('a', { class: 'perso', href: '#fiche/' + [serveur, monde, id].map(encodeURIComponent).join('/') }, nom || '?');
const email = (e) => !e ? '—' : emails ? e : e.replace(/^(.).*@/, '$1•••@');

// ------------------------------------------------------------ tableaux

// colonnes : { titre, valeur(ligne) pour trier, cellule(ligne) pour afficher, nb: colonne de nombres }
function tableau(cadre, colonnes, tri, vide, detail) {
  let par = tri[0], sens = tri[1], lignes = [];
  function dessiner() {
    if (!lignes.length) return cadre.replaceChildren(h('p', { class: 'vide' }, vide));
    const v = colonnes[par].valeur;
    const rangees = lignes.slice().sort((a, b) => {
      const x = v(a), y = v(b);
      return sens * (typeof x === 'string' ? x.localeCompare(y, 'fr', { sensitivity: 'base' }) : x - y);
    });
    const tetes = colonnes.map((c, i) => h('th', { class: c.nb && 'nb', scope: 'col', 'aria-sort': i === par && (sens > 0 ? 'ascending' : 'descending') },
      h('button', { type: 'button', onclick: () => {
        sens = i === par ? -sens : typeof c.valeur(lignes[0]) === 'string' ? 1 : -1;
        par = i;
        dessiner();
        cadre.querySelectorAll('th button')[i].focus();
      } }, c.titre)));
    const corps = [];
    for (const l of rangees) {
      corps.push(h('tr', {}, colonnes.map((c) => h('td', { class: c.nb && 'nb' }, c.cellule(l, dessiner)))));
      if (detail && ouverts.has(l.id)) corps.push(h('tr', { class: 'detail' }, h('td', { colspan: colonnes.length }, detail(l))));
    }
    const x = cadre.scrollLeft;
    cadre.replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, tetes)), h('tbody', {}, corps)));
    cadre.scrollLeft = x;
  }
  return (nouvelles) => { lignes = nouvelles; dessiner(); };
}

const tLigne = tableau($('t-ligne'), [
  { titre: 'Joueur', valeur: (l) => l.nom, cellule: (l) => h('strong', {}, l.nom) },
  { titre: 'Jeu', valeur: (l) => JEUX[l.jeu] || l.jeu, cellule: (l) => jeu(l.jeu) },
  { titre: 'Personnage', valeur: (l) => l.perso ? l.perso.nom : '', cellule: (l) => l.perso ? versFiche(serveur().id, l.perso.monde, l.perso.id, l.perso.nom) : h('span', { class: 'doux' }, l.classe ? 'Dans une classe' : 'Au menu') },
  { titre: 'Niveau', nb: true, valeur: (l) => l.perso ? l.perso.niveau : 0, cellule: (l) => niveau(l.perso && l.perso.niveau) },
  { titre: 'Où', valeur: (l) => l.perso ? l.perso.lieu : '', cellule: (l) => (l.perso && l.perso.lieu) || '—' },
  { titre: 'Connecté depuis', nb: true, valeur: (l) => -l.depuis, cellule: (l) => h('time', { title: dateLongue(l.depuis) }, duree(Date.now() / 1000 - l.depuis)) },
], [5, -1], 'Personne en ligne sur ce serveur pour le moment.');

const tConnexions = tableau($('t-connexions'), [
  { titre: 'Joueur', valeur: (l) => l.nom, cellule: (l) => l.nom },
  { titre: 'Jeu', valeur: (l) => JEUX[l.jeu] || l.jeu, cellule: (l) => jeu(l.jeu) },
  { titre: 'Personnage', valeur: (l) => l.perso, cellule: (l) => l.perso || '—' },
  { titre: 'Arrivée', valeur: (l) => l.debut, cellule: (l) => date(l.debut, (t) => quand(t, { dateStyle: 'medium', timeStyle: 'short' })) },
  { titre: 'Durée', nb: true, valeur: (l) => l.fin - l.debut, cellule: (l) => duree(l.fin - l.debut) },
], [3, -1], 'Aucune connexion vue sur ce serveur depuis que ce site existe.');

const tComptes = tableau($('t-comptes'), [
  { titre: 'Joueur', valeur: (l) => l.nom, cellule: (l, dessiner) => h('button', { class: 'plier', type: 'button', 'aria-expanded': String(ouverts.has(l.id)), onclick: () => {
    if (!ouverts.delete(l.id)) ouverts.add(l.id);
    dessiner();
  } }, l.nom || l.login) },
  { titre: 'E-mail', valeur: (l) => l.email, cellule: (l) => email(l.email) },
  { titre: 'Dernière fois', valeur: (l) => l.en_ligne ? Infinity : l.vu, cellule: vu },
  { titre: 'Dernier jeu', valeur: (l) => l.jeux.length ? JEUX[l.jeux[0].jeu] : '', cellule: jeuDe },
  { titre: 'Personnages', nb: true, valeur: (l) => l.persos, cellule: (l) => nb(l.persos) },
  { titre: 'Meilleur niveau', nb: true, valeur: (l) => l.niveau, cellule: (l) => niveau(l.niveau) },
  { titre: 'Temps de jeu', nb: true, valeur: (l) => l.secondes, cellule: (l) => l.secondes ? duree(l.secondes) : '—' },
  { titre: 'Compte créé', nb: true, valeur: (l) => l.cree, cellule: (l) => l.cree ? h('time', { title: dateLongue(l.cree) }, jour(l.cree)) : '—' },
], [2, -1], 'Aucun compte trouvé.', (l) => {
  const siens = base.persos.filter((p) => p.compte === l.id).sort((a, b) => b.niveau - a.niveau);
  const notes = ['Identifiant : ' + l.login];
  if (!l.confirme) notes.push('e-mail pas encore confirmé');
  if (l.admin) notes.push('administrateur');
  if (l.langue) notes.push('langue : ' + (l.langue === 'en' ? 'anglais' : 'français'));
  return [
    h('span', { class: 'doux' }, notes.join(', ')),
    h('ul', {}, siens.map((p) => h('li', {}, versFiche(p.serveur, p.monde, p.id, p.nom), ' sur ' + nomServeur(p.serveur) + ', niveau ' + niveau(p.niveau) + ', ', vu(p)))),
    l.jeux.length > 0 && h('ul', {}, l.jeux.map((j) => h('li', {}, jeu(j.jeu), ' ' + duree(j.secondes) + ', ', date(j.vu)))),
  ];
});

const tPersos = tableau($('t-persos'), [
  { titre: 'Personnage', valeur: (l) => l.nom, cellule: (l) => versFiche(l.serveur, l.monde, l.id, l.nom) },
  { titre: 'Niveau', nb: true, valeur: (l) => l.niveau, cellule: (l) => niveau(l.niveau) },
  { titre: 'Type', valeur: (l) => l.type, cellule: (l) => l.type || '—' },
  { titre: 'Compte', valeur: (l) => l.compte_nom, cellule: (l) => l.compte_nom || h('span', { class: 'doux' }, 'Sans compte') },
  { titre: 'Dernière partie', valeur: (l) => l.en_ligne ? Infinity : l.vu, cellule: vu },
  { titre: 'Dernier jeu', valeur: (l) => l.jeux.length ? JEUX[l.jeux[0].jeu] : '', cellule: jeuDe },
  { titre: 'Temps de jeu', nb: true, valeur: (l) => l.secondes, cellule: (l) => l.secondes ? duree(l.secondes) : '—' },
  { titre: 'Guilde', valeur: (l) => l.guilde, cellule: (l) => l.guilde || '—' },
  { titre: 'Métier', valeur: (l) => l.metier, cellule: (l) => l.metier || '—' },
  { titre: 'Monstres battus', nb: true, valeur: (l) => l.monstres, cellule: (l) => nb(l.monstres) },
  { titre: 'Or', nb: true, valeur: (l) => l.or, cellule: (l) => nb(l.or) },
], [4, -1], 'Aucun personnage trouvé sur ce serveur.');

// ------------------------------------------------------------ la fiche d'un personnage

const infobulle = $('infobulle');

function montrer(cible, o) {
  (cible.closest('dialog') || document.body).append(infobulle);   // une fenêtre ouverte cacherait ce qui est en dehors d'elle
  infobulle.replaceChildren(h('strong', {}, o.nom + (o.q > 1 ? ' ×' + nb(o.q) : '')), ...o.lignes.map(([sorte, texte]) => h('p', { class: sorte }, (sorte === 'option' ? '★ ' : '') + texte)));
  infobulle.style.setProperty('--sceau', o.couleur || 'var(--texte)');
  infobulle.hidden = false;
  const r = cible.getBoundingClientRect(), l = infobulle.offsetWidth, ht = infobulle.offsetHeight;
  const droite = r.right + 10 + l <= innerWidth - 8;
  infobulle.style.left = Math.max(8, droite ? r.right + 10 : r.left - l - 10) + 'px';
  infobulle.style.top = Math.max(8, Math.min(r.top, innerHeight - ht - 8)) + 'px';
}

const cacher = () => { infobulle.hidden = true; };

function survol(e, o) {
  for (const quand of ['pointerenter', 'focus', 'click']) e.addEventListener(quand, () => montrer(e, o));
  for (const quand of ['pointerleave', 'blur']) e.addEventListener(quand, cacher);
  return e;
}

// Une planche contient les 10 degrés côte à côte : on n'en montre qu'une case.
function image(dossier, fichier, cas = 0, cases = 1) {
  const e = h('span', { class: 'dessin' });
  e.style.backgroundImage = `url("image/${dossier}/${fichier}")`;
  if (cases > 1) {
    e.style.backgroundSize = cases * 100 + '% 100%';
    e.style.backgroundPosition = cas / (cases - 1) * 100 + '% 0';
  }
  return e;
}

function objet(o) {
  if (!o) return h('span', { class: 'case vide-case' });
  const e = h('button', { type: 'button', class: 'case' + (o.casse ? ' cassee' : ''), 'aria-label': [o.nom, ...o.lignes.map((l) => l[1])].join('. ') },
    o.image ? image('objets', o.image.fichier, o.image.case, o.image.cases) : h('span', { class: 'sans-image' }, o.nom),
    o.plus > 0 && h('span', { class: 'plus' }, '+' + o.plus), o.q > 1 && h('span', { class: 'combien' }, nb(o.q)));
  if (o.couleur) { e.classList.add('scellee'); e.style.setProperty('--sceau', o.couleur); }
  return survol(e, o);
}

const cases = (liste, vide) => liste.length ? h('div', { class: 'cases' }, liste.map(objet)) : h('p', { class: 'doux' }, vide);
const partie = (titre, note, ...contenu) => h('section', { class: 'partie' }, h('h2', {}, titre, note && h('small', {}, note)), contenu);

function force(f) {
  const s = Math.max(0, f.str - f.str_depart), i = Math.max(0, f.int - f.int_depart);
  const bleu = h('span', { class: 'int' }), rouge = h('span', { class: 'str' });
  rouge.style.flexGrow = s;
  bleu.style.flexGrow = i;
  const mot = (nom, v, plus) => h('span', {}, h('strong', {}, nom + ' ' + nb(v)), plus > 0 && h('span', { class: 'doux' }, ' +' + nb(plus) + ' avec l’équipement'));
  return h('div', { class: 'force' },
    h('p', { class: 'type' }, f.type || 'Aucun point placé', f.points > 0 && h('small', {}, pl(f.points, 'point', 'points') + ' à placer')),
    s + i > 0 && h('div', { class: 'barre', 'aria-hidden': 'true' }, rouge, bleu),
    h('p', { class: 'mots' }, mot('STR', f.str, f.str_plus), mot('INT', f.int, f.int_plus)));
}

function dessinerFiche() {
  const f = fiche, cadre = $('p-fiche');
  if (!f) return cadre.replaceChildren(h('p', { class: 'doux' }, 'Je cherche ce personnage…'));
  if (f.erreur) return cadre.replaceChildren(h('p', {}, h('a', { href: '#persos' }, '← Personnages')), h('p', {}, f.erreur));
  cacher();
  const compte = f.compte_nom || 'Sans compte', coffre = f.coffre.flat(), sac = f.sac.filter(Boolean);
  const recus = cadeaux.filter((g) => memePerso(g, f));
  const parArbre = Map.groupBy ? [...Map.groupBy(f.competences, (c) => c.arbre)] : Object.entries(f.competences.reduce((a, c) => ((a[c.arbre] ||= []).push(c), a), {}));
  cadre.replaceChildren(...[
    h('p', {}, h('a', { href: '#persos' }, '← Personnages')),
    h('div', { class: 'accroche' }, h('h1', {}, f.nom), h('p', { class: 'doux' }, 'niveau ' + niveau(f.niveau) + ', compte de ' + compte + ', sur ', h('strong', {}, nomServeur(f.serveur)), ', ', vu(f)),
      h('button', { class: 'fort', type: 'button', onclick: () => ouvrirDon(f) }, 'Donner')),
    force(f),
    h('dl', { class: 'faits' },
      fait('XP vers le niveau suivant', nb(f.xp, 2) + ' %'), fait('SP', nb(f.sp)), fait('Or', nb(f.or)),
      fait('Monstres battus', nb(f.monstres), pl(f.morts, 'mort', 'morts')),
      fait('Temps de jeu', f.secondes ? duree(f.secondes) : '—', f.jeux.length ? 'sur ' + f.jeux.map((j) => JEUX[j.jeu]).join(', ') : null),
      fait('Guilde', f.guilde || '—'), fait('Métier', f.metier || '—', f.metier ? 'niveau ' + f.metier_niveau : null), fait('Ville de retour', f.ville || '—')),
    recus.length > 0 && partie('Cadeaux', null, h('ul', { class: 'liste' }, recus.map((g) => h('li', {}, quoi(g) + ', ', date(g.quand), ' : ', etatCadeau(g))))),
    partie('Équipement', null, h('div', { class: 'equipement' }, f.equipement.map((e) => h('div', {}, objet(e.objet), h('span', {}, e.place))))),
    partie('Sac', sac.length + ' / ' + f.sac.length, h('div', { class: 'cases' }, f.sac.map(objet)),
      f.sacoche.length > 0 && [h('h3', {}, 'Sacoche'), cases(f.sacoche)]),
    f.familier && partie('Familier', f.familier.nom || 'aucun de sorti',
      f.familier.objet && h('div', { class: 'cases' }, objet(f.familier.objet)),
      h('h3', {}, 'Son sac : ' + f.familier.sac.length + ' / ' + f.familier.places), cases(f.familier.sac, 'Son sac est vide.')),
    partie('Coffre', coffre.length + ' / ' + f.coffre_places, !coffre.length ? h('p', { class: 'doux' }, 'Son coffre est vide.')
      : f.coffre.map((p, i) => p.length > 0 && [f.coffre.length > 1 && h('h3', {}, 'Page ' + (i + 1)), cases(p)])),
    f.transport && partie('Transport', f.transport.nom, cases(f.transport.marchandises, 'Il ne porte rien.')),
    partie('Compétences', null,
      h('p', { class: 'doux' }, f.maitrises.length ? 'Maîtrises : ' + f.maitrises.map((m) => m.nom + ' ' + m.niveau).join(', ') : 'Aucune maîtrise.'),
      parArbre.map(([arbre, liste]) => [h('h3', {}, arbre), h('div', { class: 'cases' }, liste.map((c) => survol(
        h('button', { type: 'button', class: 'case', 'aria-label': c.nom + ', rang ' + c.rang }, image('competences', c.fichier), h('span', { class: 'combien' }, String(c.rang))), c)))])),
    partie('Quêtes', pl(f.quetes_finies, 'finie', 'finies'), f.quetes.length ? h('ul', { class: 'liste' }, f.quetes.map((q) => h('li', {}, q))) : h('p', { class: 'doux' }, 'Aucune quête en cours.')),
    f.programmes.length > 0 && partie('Programmes', null, h('p', {}, f.programmes.join(', ')))].filter(Boolean));   // sans ce filtre, une partie absente s'écrirait « false »
}

async function chercherFiche() {
  const voulu = choisi;
  if (page !== 'fiche' || !voulu) return;
  let f;
  try {
    f = await lire('perso?' + new URLSearchParams({ serveur: voulu[0], monde: voulu[1], id: voulu[2] }));
  } catch (err) {
    console.error(err);
    f = { erreur: 'Je n’arrive pas à lire ce personnage. Il a peut-être été supprimé, ou son serveur est arrêté.' };
  }
  if (voulu !== choisi || (f.erreur && fiche && !fiche.erreur)) return;   // on a changé de page, ou on garde ce qu'on montrait
  const change = JSON.stringify(f) !== JSON.stringify(fiche);
  fiche = f;
  if (change) dessinerFiche();
}

// ------------------------------------------------------------ les cadeaux

const quoi = (g) => [
  g.objet && nb(g.q) + ' × ' + g.objet + (g.plus ? ' +' + g.plus : '') + (g.sceau ? ' ' + g.sceau : ''),
  g.or > 0 && nb(g.or) + ' or', g.xp > 0 && nb(g.xp) + ' XP', g.sp > 0 && nb(g.sp) + ' SP'].filter(Boolean).join(', ') || '—';

const memePerso = (g, p) => g.serveur === p.serveur && g.monde === p.monde && g.perso === p.id;

function etatCadeau(g) {
  if (g.etat === 'donne') return h('span', { class: 'ici' }, 'donné');
  if (g.etat === 'refuse') return h('span', { class: 'non' }, 'refusé, le personnage ou l’objet n’existe plus');
  if (g.etat === 'partiel') return 'sac plein, ' + nb(g.donne) + ' sur ' + nb(g.q) + ' donnés, le reste attend';
  const p = base.persos.find((x) => memePerso(g, x));
  return p && p.en_ligne ? 'arrive dans quelques secondes' : 'attend sa prochaine connexion';
}

const tCadeaux = tableau($('t-cadeaux'), [
  { titre: 'Quand', valeur: (g) => g.quand, cellule: (g) => date(g.quand, (t) => quand(t, { dateStyle: 'medium', timeStyle: 'short' })) },
  { titre: 'Personnage', valeur: (g) => g.nom, cellule: (g) => versFiche(g.serveur, g.monde, g.perso, g.nom) },
  { titre: 'Cadeau', valeur: quoi, cellule: quoi },
  { titre: 'État', valeur: (g) => g.etat, cellule: etatCadeau },
], [0, -1], 'Aucun cadeau sur ce serveur pour le moment.');

const simple = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/g, 'oe').toLowerCase();
const faux = (texte) => { $('d-faux').textContent = texte; };

// Un nombre entier écrit avec ou sans espaces. Vide : 0.
function entier(id, nom, maxi) {
  const t = $(id).value.replace(/\s/g, '');
  if (!t) return 0;
  if (!/^\d+$/.test(t)) throw new Error(nom + ' : écris un nombre entier.');
  if (Number(t) > maxi) throw new Error(nom + ' : ' + nb(maxi) + ' au plus.');
  return Number(t);
}

async function ouvrirDon(f) {
  const ici = don = { serveur: f.serveur, monde: f.monde, perso: f.id, nom: f.nom, objet: null, demande: null };
  $('d-titre').textContent = 'Donner à ' + f.nom;
  $('d-serveur').textContent = nomServeur(f.serveur);
  $('d-aide').textContent = 'Il lui manque ' + nb(f.xp_manque) + ' XP pour le niveau suivant.';
  for (const id of ['d-mot', 'd-or', 'd-xp', 'd-sp', 'd-mdp']) $(id).value = '';
  faux('');
  prendre(null);
  etape(null);
  $('d-ok').disabled = true;
  $('donner').showModal();
  try {
    catalogue ||= await lire('objets');
    await chercher('cadeaux');
  } catch (err) {
    console.error(err);
    if (don === ici) faux('Je n’arrive pas à lire la liste des objets. Ferme et réessaie.');
    return;
  }
  if (don !== ici) return;
  $('d-plus').replaceChildren(...Array.from({ length: catalogue.plus_max + 1 }, (_, i) => h('option', { value: i }, i ? '+' + i : 'Aucune')));
  $('d-rar').replaceChildren(...catalogue.sceaux.map((x, i) => h('option', { value: i }, i ? x.nom.replace(/^Seal of /, '') : 'Aucun')));
  const s = etat && etat.serveurs.find((x) => x.id === f.serveur);
  if (s && !s.cadeaux) return faux(s.connu ? 'Ce serveur doit être mis à jour avant de pouvoir donner.' : 'Ce serveur ne répond pas pour le moment.');
  $('d-ok').disabled = false;
  trouver();
}

function trouver() {
  const mots = simple($('d-mot').value).split(/\s+/).filter(Boolean);
  if (!catalogue || !mots.length || don.objet) return $('d-trouves').replaceChildren();
  const tous = catalogue.objets.filter((o) => { const nom = simple(o.nom); return mots.every((m) => nom.includes(m)); });
  $('d-trouves').replaceChildren(...tous.slice(0, 40).map((o) => {
    const e = survol(h('button', { type: 'button', class: 'trouve' },
      h('span', { class: 'vignette' }, o.image && image('objets', o.image.fichier, o.image.case, o.image.cases)), h('span', {}, o.nom)), o);
    e.addEventListener('click', () => { prendre(o); $('d-q').focus(); });
    return e;
  }), tous.length > 40 ? h('p', { class: 'doux' }, 'Et ' + nb(tous.length - 40) + ' autres : précise le nom.') : tous.length ? '' : h('p', { class: 'doux' }, 'Aucun objet de ce nom.'));
}

function prendre(o) {
  don.objet = o;
  cacher();
  $('d-mot').parentElement.hidden = !!o;
  $('d-objet').hidden = !o;
  $('d-trouves').replaceChildren();
  if (!o) return;
  $('d-tuile').replaceChildren(objet(o), h('strong', {}, o.nom));
  $('d-q').value = '1';
  $('d-plus').value = $('d-rar').value = '0';
  for (const e of document.querySelectorAll('#d-objet .stuff')) e.hidden = !o.equipement;
}

// demande : ce qu'on s'apprête à envoyer, ou null pour revenir au choix
function etape(demande) {
  don.demande = demande;
  $('d-choix').hidden = !!demande;
  $('d-accord').hidden = !demande;
  $('d-retour').textContent = demande ? 'Retour' : 'Annuler';
  $('d-ok').textContent = demande ? 'Donner' : 'Continuer';
  $('d-passe').hidden = droit;
}

function preparer() {
  const o = don.objet, m = catalogue.montants;
  const d = { serveur: don.serveur, monde: don.monde, perso: don.perso, or: entier('d-or', 'Or', m.or), xp: entier('d-xp', 'XP', m.xp), sp: entier('d-sp', 'SP', m.sp) };
  if (o) {
    Object.assign(d, { objet: o.id, q: entier('d-q', 'Quantité', o.maxi), plus: o.equipement ? Number($('d-plus').value) : 0, rar: o.equipement ? Number($('d-rar').value) : 0 });
    if (!d.q) throw new Error('Quantité : écris au moins 1.');
  }
  if (!o && !d.or && !d.xp && !d.sp) throw new Error('Choisis au moins une chose à donner.');
  $('d-phrase').textContent = 'Donner ' + quoi({ ...d, objet: o && o.nom, sceau: d.rar ? catalogue.sceaux[d.rar].nom : '' }) + ' à ' + don.nom + ', sur ' + nomServeur(don.serveur) + ' ?';
  etape(d);
  if (!droit) $('d-mdp').focus();
}

async function poster(ou, quoi) {
  const r = await fetch('api/' + ou, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(quoi) });
  if (r.status === 401) location.reload();
  return r.json();
}

async function envoyer() {
  if (!droit) {
    if ($('d-passe').hidden) { $('d-passe').hidden = false; return faux('Redis ton mot de passe.'); }
    const r = await poster('confirmer', { mot_de_passe: $('d-mdp').value });
    $('d-mdp').value = '';
    if (r.erreur) return faux(r.erreur);
    droit = true;
  }
  const r = await poster('donner', don.demande);
  if (r.mot_de_passe) droit = false;
  $('d-passe').hidden = droit;
  if (r.erreur) return faux(r.erreur);
  $('donner').close();
  chercher('cadeaux');
}

$('d-forme').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if ($('d-ok').disabled) return;
  faux('');
  if (!don.demande) {
    try { preparer(); } catch (err) { faux(err.message); }
    return;
  }
  $('d-ok').disabled = $('d-retour').disabled = true;   // un double clic ne donne pas deux fois
  try {
    await envoyer();
  } catch (err) {
    console.error(err);
    faux('Pas de réponse du site. Regarde la page Cadeaux avant de recommencer : il est peut-être parti.');
  }
  $('d-ok').disabled = $('d-retour').disabled = false;
});
$('d-retour').addEventListener('click', () => { faux(''); if (don.demande) etape(null); else $('donner').close(); });
$('d-enlever').addEventListener('click', () => { prendre(null); trouver(); $('d-mot').focus(); });
$('d-mot').addEventListener('input', trouver);
$('d-mot').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') ev.preventDefault(); });
$('donner').addEventListener('close', () => { cacher(); $('d-mdp').value = ''; });

// ------------------------------------------------------------ courbes

function pasRond(x, entier) {
  if (entier && x <= 1) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  return p * [1, 2, 2.5, 5, 10].find((k) => k * p >= x * 0.9999 && (!entier || Number.isInteger(k * p)));
}

// series : [{ cle, nom, diviser }] ; mini : le haut de l'échelle ne descend pas dessous
function courbe(cadre, { titre, note, unite, series, mini = 1, entier = false, decimales = 1 }) {
  const m = mesures;
  if (!m || !cadre.clientWidth) return;
  const L = Math.max(260, cadre.clientWidth - 32), H = 190, g = 46, d = 8, b = 24, haut = 8;
  const pts = m.points.map((p) => ({ t: p.t, v: series.map((q) => p[q.cle] == null ? null : p[q.cle] / (q.diviser || 1)) }));
  const vals = pts.flatMap((p) => p.v).filter((v) => v != null);
  const ecrire = (v) => v == null ? '—' : nb(v, entier ? 0 : decimales) + (unite ? ' ' + unite : '');
  const legende = series.length > 1 && h('span', { class: 'legende' }, series.map((q, i) => [h('i', { class: 's' + (i + 1) }), q.nom]));
  const tete = h('figcaption', {}, h('strong', {}, titre), legende || h('span', {}, note || ''));
  if (!vals.length) return cadre.replaceChildren(tete, h('p', { class: 'vide' }, 'Rien à montrer pour cette période. La première mesure arrive après une minute.'));

  const pas = pasRond(Math.max(mini, ...vals) / 4, entier), max = pas * 4;
  const x = (t) => g + (t - m.debut) / (m.fin - m.debut) * (L - g - d);
  const y = (v) => haut + (1 - v / max) * (H - haut - b);
  const svg = s('svg', { viewBox: `0 0 ${L} ${H}`, role: 'img', 'aria-label': `${titre} : au plus haut ${ecrire(Math.max(...vals))}` });
  for (let i = 0; i <= 4; i++) {
    svg.append(s('line', { class: 'grille-y', x1: g, x2: L - d, y1: y(pas * i), y2: y(pas * i) }));
    svg.append(s('text', { x: g - 8, y: y(pas * i) + 4, 'text-anchor': 'end' }, nb(pas * i, 2)));
  }
  const court = m.fin - m.debut <= 86400;
  for (let i = 0; i <= 4; i++) {
    const t = m.debut + (m.fin - m.debut) * i / 4;
    svg.append(s('text', { x: x(t), y: H - 6, 'text-anchor': i === 0 ? 'start' : i === 4 ? 'end' : 'middle' },
      quand(t, court ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' })));
  }
  series.forEach((q, i) => {
    // un trou dans les mesures (serveur ou site arrêté) coupe le trait
    const bouts = [];
    let bout = null, avant = 0;
    for (const p of pts) {
      if (p.v[i] == null) { bout = null; continue; }
      if (!bout || p.t - avant > m.pas * 2.5) bouts.push(bout = []);
      bout.push([Math.max(g, x(p.t)), y(p.v[i])]);
      avant = p.t;
    }
    for (const c of bouts) {
      const trait = c.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L');
      const classe = 's' + (i + 1);
      if (c.length === 1) { svg.append(s('circle', { class: 'point ' + classe, cx: c[0][0], cy: c[0][1], r: 4 })); continue; }
      if (series.length === 1) svg.append(s('path', { class: 'aire ' + classe, d: `M${trait}L${c[c.length - 1][0]},${y(0)}L${c[0][0]},${y(0)}Z` }));
      svg.append(s('path', { class: 'trait ' + classe, d: 'M' + trait }));
    }
  });
  const viseur = s('line', { class: 'viseur', y1: haut, y2: H - b, visibility: 'hidden' });
  const bulle = h('div', { class: 'bulle', hidden: true });
  svg.append(viseur);
  svg.addEventListener('pointermove', (ev) => {
    const r = svg.getBoundingClientRect(), t = m.debut + ((ev.clientX - r.left) / r.width * L - g) / (L - g - d) * (m.fin - m.debut);
    const p = pts.reduce((a, q) => Math.abs(q.t - t) < Math.abs(a.t - t) ? q : a);
    const px = Math.max(g, x(p.t));
    viseur.setAttribute('x1', px);
    viseur.setAttribute('x2', px);
    viseur.setAttribute('visibility', 'visible');
    bulle.replaceChildren(h('b', {}, quand(p.t, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })),
      ...series.map((q, i) => h('div', {}, (series.length > 1 ? q.nom + ' : ' : '') + ecrire(p.v[i]))));
    bulle.hidden = false;
    const place = px / L * r.width + 16;
    bulle.style.left = Math.max(4, place + bulle.offsetWidth + 16 > cadre.clientWidth ? place - bulle.offsetWidth - 12 : place + 12) + 'px';
  });
  svg.addEventListener('pointerleave', () => { viseur.setAttribute('visibility', 'hidden'); bulle.hidden = true; });
  cadre.replaceChildren(tete, svg, bulle);
}

function courbes() {
  if (page === 'direct') courbe($('g-joueurs'), { titre: 'Au plus haut', series: [{ cle: 'joueurs' }], mini: 4, entier: true });
  if (page !== 'serveur') return;
  courbe($('g-cpu'), { titre: 'Processeur', note: '100 % = un cœur entier', unite: '%', series: [{ cle: 'cpu' }], mini: 10 });
  courbe($('g-memoire'), { titre: 'Mémoire', unite: 'Mo', series: [{ cle: 'memoire', diviser: 2 ** 20 }], mini: 100, decimales: 0 });
  courbe($('g-reseau'), { titre: 'Réseau', unite: 'Ko/s', series: [{ cle: 'envoye', nom: 'Envoyé', diviser: 1024 }, { cle: 'recu', nom: 'Reçu', diviser: 1024 }], mini: 4 });
  courbe($('g-tour'), { titre: 'Temps de calcul', note: 'au-dessus de 100 ms, les joueurs le sentent', unite: 'ms', series: [{ cle: 'tour' }], mini: 10 });
}

// ------------------------------------------------------------ la page

const fait = (titre, valeur, note) => h('div', {}, h('dt', {}, titre), h('dd', {}, valeur, note && h('small', {}, note)));

const personnes = (e) => new Set(e.joueurs.map((x, i) => x.compte || 'sans' + i)).size;

function choisir(id, rester) {
  if (id === serveur().id) return;
  garde('serveur', choix = id);
  mesures = null;
  connexions = [];
  if (page === 'fiche' && !rester) location.hash = 'persos';   // cette fiche est celle d'un autre serveur
  tConnexions(connexions);
  dessinerEtat();
  dessinerListes();
  tCadeaux(duServeur(cadeaux));
  chercher('connexions');
  chercher('mesures');
}

// Un bouton par serveur : son nom, s'il marche, et combien de joueurs y sont.
function dessinerServeurs() {
  const e = serveur(), cadre = $('serveurs'), rang = [...cadre.children].indexOf(document.activeElement);
  const voulu = etat.serveurs.map((x) => [x.id, x.nom, x.marche, x.marche ? nb(personnes(x)) + ' en ligne' : x.connu ? 'arrêté' : 'pas encore vu', x.id === e.id]);
  if (cadre.dataset.montre === JSON.stringify(voulu)) return;   // rien de neuf : ne pas refaire un bouton sous la souris
  cadre.dataset.montre = JSON.stringify(voulu);
  cadre.replaceChildren(...voulu.map(([id, nom, marche, texte, ici]) => h('button', { type: 'button', class: 'signe ' + (marche ? 'oui' : 'non'), 'aria-pressed': String(ici), onclick: () => choisir(id) }, h('strong', {}, nom), ' ' + texte)));
  if (rang >= 0 && cadre.children[rang]) cadre.children[rang].focus();
  for (const ou of document.querySelectorAll('.ou')) ou.textContent = e.nom;
  $('communs').hidden = etat.serveurs.length < 2;
}

function dessinerEtat() {
  const e = { ...serveur(), maintenant: etat.maintenant }, m = e.mesures, j = e.joueurs;
  dessinerServeurs();
  $('signe').hidden = true;
  const avis = [etat.probleme, e.probleme || (e.marche ? '' : e.connu
    ? e.nom + ' : plus de nouvelles depuis le ' + quand(e.vu, { dateStyle: 'long', timeStyle: 'short' }) + '.'
    : e.nom + ' : pas encore de nouvelles. S’il est en marche, il faut le mettre à jour.')].filter(Boolean).join(' ');
  $('avis').textContent = avis;
  $('avis').hidden = !avis;

  const gens = personnes(e);
  $('combien').textContent = gens ? pl(gens, 'joueur en ligne', 'joueurs en ligne') : 'Personne en ligne';
  $('par-jeu').replaceChildren(...Object.keys(JEUX).map((k) => [k, j.filter((x) => x.jeu === k).length]).filter(([k, n]) => n || k !== 'rero_inconnu')
    .map(([k, n]) => h('li', {}, jeu(k), ' ' + n)));
  tLigne(j);

  const cpu = fait('Processeur', m.cpu == null ? '—' : nb(m.cpu, 1) + ' %', m.coeurs && 'd’un cœur, sur ' + pl(m.coeurs, 'cœur', 'cœurs'));
  const memoire = fait('Mémoire', octets(m.memoire));
  const allume = fait('Allumé depuis', e.marche ? duree(e.maintenant - e.debut) : '—');
  const semaine = base.comptes.filter((c) => c.cree > e.maintenant - 7 * 86400).length;
  $('faits').replaceChildren(
    fait('Comptes', nb(base.comptes.length), semaine ? pl(semaine, 'nouveau', 'nouveaux') + ' en 7 jours' : 'aucun nouveau en 7 jours'),
    fait('Personnages', nb(duServeur(base.persos).length), 'sur ce serveur'), cpu.cloneNode(true), memoire.cloneNode(true), allume.cloneNode(true));
  $('faits-serveur').replaceChildren(cpu, memoire,
    fait('Réseau', m.envoye == null ? '—' : octets(m.envoye) + '/s', m.recu == null ? null : 'envoyé, ' + octets(m.recu) + '/s reçu'),
    fait('Temps de calcul', m.tour_ms == null ? '—' : nb(m.tour_ms, 1) + ' ms'),
    fait('Connexions', nb(e.connexions)), allume, fait('Données sur le disque', octets(e.taille)));
}

function dessinerListes() {
  const garder = (liste, q, j, textes) => {
    const mot = $(q).value.trim().toLowerCase(), k = $(j).value;
    return liste.filter((l) => (!k || l.jeux.some((x) => x.jeu === k)) && (!mot || textes(l).some((t) => t.toLowerCase().includes(mot))));
  };
  if (page === 'comptes') tComptes(garder(base.comptes, 'q-comptes', 'j-comptes', (c) => [c.nom, c.login, c.email]));
  if (page === 'persos') tPersos(garder(duServeur(base.persos), 'q-persos', 'j-persos', (p) => [p.nom, p.compte_nom, p.guilde]));
}

async function lire(quoi) {
  const r = await fetch('api/' + quoi, { cache: 'no-store' });
  if (r.status === 401) location.reload();
  if (!r.ok) throw new Error(quoi + ' : ' + r.status);
  return r.json();
}

async function chercher(quoi) {
  try {
    if (quoi === 'etat') etat = await lire('etat');
    if (quoi === 'comptes') base = await lire('comptes');
    if (quoi === 'connexions') {
      const s = serveur().id, l = await lire('connexions?' + new URLSearchParams({ serveur: s }));
      if (s !== serveur().id) return;   // on a changé de serveur pendant la réponse
      connexions = l;
    }
    if (quoi === 'cadeaux') {
      const c = await lire('cadeaux'), change = JSON.stringify(c.cadeaux) !== JSON.stringify(cadeaux);
      droit = c.droit;
      cadeaux = c.cadeaux;
      if (change && page === 'fiche' && fiche && !fiche.erreur) dessinerFiche();
    }
    if (quoi === 'mesures') {
      const demandee = periode, s = serveur().id, m = await lire('mesures?' + new URLSearchParams({ periode: demandee, serveur: s }));
      if (demandee === periode && s === serveur().id) mesures = m;
    }
  } catch (err) {
    console.error(err);
    if (quoi === 'etat') { $('signe').hidden = false; $('signe').className = 'signe non'; $('signe').textContent = 'Le site de suivi ne répond pas'; }
    return;
  }
  if (etat && (quoi === 'etat' || quoi === 'comptes')) dessinerEtat();
  if (quoi === 'comptes') { dessinerListes(); chercherFiche(); }
  if (quoi === 'connexions') tConnexions(connexions);
  if (quoi === 'cadeaux' || quoi === 'comptes') tCadeaux(duServeur(cadeaux));
  if (quoi === 'mesures') courbes();
}

function aller() {
  const [voulue, ...suite] = location.hash.slice(1).split('/');
  $('donner').close();
  page = PAGES.includes(voulue) && (voulue !== 'fiche' || suite.length === 3) ? voulue : 'direct';
  cacher();
  if (page === 'fiche') {
    choisi = suite.map(decodeURIComponent);
    if (etat && etat.serveurs.some((x) => x.id === choisi[0])) choisir(choisi[0], true); else garde('serveur', choix = choisi[0]);
    fiche = null;
    dessinerFiche();
    chercherFiche();
    scrollTo(0, 0);
  }
  for (const p of PAGES) $('p-' + p).hidden = p !== page;
  for (const a of document.querySelectorAll('nav a')) {
    if (a.hash === '#' + (page === 'fiche' ? 'persos' : page)) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  dessinerListes();
  courbes();
}

function periodes() {
  for (const cadre of document.querySelectorAll('.periodes')) {
    cadre.replaceChildren(...Object.entries(PERIODES).map(([k, nom]) => h('button', { class: 'discret', type: 'button', 'aria-pressed': String(k === periode), onclick: () => {
      periode = k;
      periodes();
      chercher('mesures');
    } }, nom)));
  }
}

for (const id of ['j-comptes', 'j-persos']) {
  $(id).append(h('option', { value: '' }, 'Tous les jeux'), ...['rero', 'rero2d', 'rc'].map((k) => h('option', { value: k }, JEUX[k])));
  $(id).addEventListener('change', dessinerListes);
}
for (const id of ['q-comptes', 'q-persos']) $(id).addEventListener('input', dessinerListes);
$('emails').addEventListener('click', () => {
  emails = !emails;
  $('emails').setAttribute('aria-pressed', String(emails));
  $('emails').textContent = emails ? 'Cacher les e-mails' : 'Voir les e-mails';
  dessinerListes();
});
window.addEventListener('hashchange', aller);
let attente = 0;
window.addEventListener('resize', () => { clearTimeout(attente); attente = setTimeout(courbes, 150); });

periodes();
aller();
// D'abord les serveurs : le reste dépend de celui qu'on regarde.
const TOUT = { etat: 5, comptes: 30, connexions: 30, cadeaux: 10, mesures: 60 };
async function toutChercher() {
  await chercher('etat');
  for (const quoi in TOUT) if (quoi !== 'etat') chercher(quoi);
}
toutChercher();
for (const quoi in TOUT) setInterval(() => { if (!document.hidden) chercher(quoi); }, TOUT[quoi] * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) toutChercher(); });

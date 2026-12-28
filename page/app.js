'use strict';
// Les noms des joueurs viennent des joueurs : tout passe par textContent, jamais par du HTML.

const JEUX = { rero: 'RERO', rero2d: 'RERO 2D', rc: 'Robot Combat', rero_inconnu: 'RERO (menu)' };
const PERIODES = { '1h': '1 h', '24h': '24 h', '7j': '7 jours', '30j': '30 jours' };
const PAGES = ['direct', 'comptes', 'persos', 'serveur'];
const $ = (id) => document.getElementById(id);

let etat = null, base = { comptes: [], persos: [] }, connexions = [], mesures = null;
let page = 'direct', periode = '24h', emails = false;
const ouverts = new Set();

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
const niveau = (n) => { const max = etat ? etat.niveau_max : 100; return !n ? '—' : n > max ? max + ' (' + n + ')' : String(n); };
const jeu = (j) => h('span', { class: 'jeu ' + j }, JEUX[j] || j);
const jeuDe = (x) => x.jeux.length ? jeu(x.jeux[0].jeu) : h('span', { class: 'doux', title: 'Pas encore vu depuis que ce site existe' }, '—');
const vu = (x) => x.en_ligne ? h('span', { class: 'ici' }, 'En ligne') : date(x.vu);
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
  { titre: 'Personnage', valeur: (l) => l.perso ? l.perso.nom : '', cellule: (l) => l.perso ? l.perso.nom : h('span', { class: 'doux' }, l.classe ? 'Dans une classe' : 'Au menu') },
  { titre: 'Niveau', nb: true, valeur: (l) => l.perso ? l.perso.niveau : 0, cellule: (l) => niveau(l.perso && l.perso.niveau) },
  { titre: 'Où', valeur: (l) => l.perso ? l.perso.lieu : '', cellule: (l) => (l.perso && l.perso.lieu) || '—' },
  { titre: 'Connecté depuis', nb: true, valeur: (l) => -l.depuis, cellule: (l) => h('time', { title: dateLongue(l.depuis) }, duree(Date.now() / 1000 - l.depuis)) },
], [5, -1], 'Personne en ligne pour le moment.');

const tConnexions = tableau($('t-connexions'), [
  { titre: 'Joueur', valeur: (l) => l.nom, cellule: (l) => l.nom },
  { titre: 'Jeu', valeur: (l) => JEUX[l.jeu] || l.jeu, cellule: (l) => jeu(l.jeu) },
  { titre: 'Personnage', valeur: (l) => l.perso, cellule: (l) => l.perso || '—' },
  { titre: 'Arrivée', valeur: (l) => l.debut, cellule: (l) => date(l.debut, (t) => quand(t, { dateStyle: 'medium', timeStyle: 'short' })) },
  { titre: 'Durée', nb: true, valeur: (l) => l.fin - l.debut, cellule: (l) => duree(l.fin - l.debut) },
], [3, -1], 'Aucune connexion vue depuis que ce site existe.');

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
    h('ul', {}, siens.map((p) => h('li', {}, h('strong', {}, p.nom), ' niveau ' + niveau(p.niveau) + ', ', vu(p)))),
    l.jeux.length > 0 && h('ul', {}, l.jeux.map((j) => h('li', {}, jeu(j.jeu), ' ' + duree(j.secondes) + ', ', date(j.vu)))),
  ];
});

const tPersos = tableau($('t-persos'), [
  { titre: 'Personnage', valeur: (l) => l.nom, cellule: (l) => h('strong', {}, l.nom) },
  { titre: 'Niveau', nb: true, valeur: (l) => l.niveau, cellule: (l) => niveau(l.niveau) },
  { titre: 'Compte', valeur: (l) => l.compte_nom, cellule: (l) => l.compte_nom || h('span', { class: 'doux' }, 'Sans compte') },
  { titre: 'Dernière partie', valeur: (l) => l.en_ligne ? Infinity : l.vu, cellule: vu },
  { titre: 'Dernier jeu', valeur: (l) => l.jeux.length ? JEUX[l.jeux[0].jeu] : '', cellule: jeuDe },
  { titre: 'Temps de jeu', nb: true, valeur: (l) => l.secondes, cellule: (l) => l.secondes ? duree(l.secondes) : '—' },
  { titre: 'Guilde', valeur: (l) => l.guilde, cellule: (l) => l.guilde || '—' },
  { titre: 'Métier', valeur: (l) => l.metier, cellule: (l) => l.metier || '—' },
  { titre: 'Monstres battus', nb: true, valeur: (l) => l.monstres, cellule: (l) => nb(l.monstres) },
  { titre: 'Or', nb: true, valeur: (l) => l.or, cellule: (l) => nb(l.or) },
], [3, -1], 'Aucun personnage trouvé.');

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

function dessinerEtat() {
  const e = etat, m = e.mesures, j = e.joueurs;
  const signe = $('signe');
  signe.className = 'signe ' + (e.marche ? 'oui' : 'non');
  signe.textContent = e.marche ? 'Serveur en marche' : e.connu ? 'Serveur arrêté' : 'Serveur pas encore vu';
  const avis = e.probleme || (e.marche ? '' : e.connu
    ? 'Le serveur n’a plus donné de nouvelles depuis le ' + quand(e.vu, { dateStyle: 'long', timeStyle: 'short' }) + '.'
    : 'Le serveur ne donne pas encore son état : il faut le mettre à jour. Les comptes et les personnages s’affichent déjà.');
  $('avis').textContent = avis;
  $('avis').hidden = !avis;

  const gens = new Set(j.map((x, i) => x.compte || 'sans' + i)).size;
  $('combien').textContent = gens ? pl(gens, 'joueur en ligne', 'joueurs en ligne') : 'Personne en ligne';
  $('par-jeu').replaceChildren(...Object.keys(JEUX).map((k) => [k, j.filter((x) => x.jeu === k).length]).filter(([k, n]) => n || k !== 'rero_inconnu')
    .map(([k, n]) => h('li', {}, jeu(k), ' ' + n)));
  tLigne(j);

  const cpu = fait('Processeur', m.cpu == null ? '—' : nb(m.cpu, 1) + ' %', m.coeurs && 'd’un cœur, le VPS en a ' + m.coeurs);
  const memoire = fait('Mémoire', octets(m.memoire));
  const allume = fait('Allumé depuis', e.marche ? duree(e.maintenant - e.debut) : '—');
  const semaine = base.comptes.filter((c) => c.cree > e.maintenant - 7 * 86400).length;
  $('faits').replaceChildren(
    fait('Comptes', nb(base.comptes.length), semaine ? pl(semaine, 'nouveau', 'nouveaux') + ' en 7 jours' : 'aucun nouveau en 7 jours'),
    fait('Personnages', nb(base.persos.length)), cpu.cloneNode(true), memoire.cloneNode(true), allume.cloneNode(true));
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
  if (page === 'persos') tPersos(garder(base.persos, 'q-persos', 'j-persos', (p) => [p.nom, p.compte_nom, p.guilde]));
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
    if (quoi === 'connexions') connexions = await lire('connexions');
    if (quoi === 'mesures') {
      const demandee = periode, m = await lire('mesures?periode=' + demandee);
      if (demandee === periode) mesures = m;
    }
  } catch (err) {
    console.error(err);
    if (quoi === 'etat') { $('signe').className = 'signe non'; $('signe').textContent = 'Le site de suivi ne répond pas'; }
    return;
  }
  if (etat && (quoi === 'etat' || quoi === 'comptes')) dessinerEtat();
  if (quoi === 'comptes') dessinerListes();
  if (quoi === 'connexions') tConnexions(connexions);
  if (quoi === 'mesures') courbes();
}

function aller() {
  const voulue = location.hash.slice(1);
  page = PAGES.includes(voulue) ? voulue : 'direct';
  for (const p of PAGES) $('p-' + p).hidden = p !== page;
  for (const a of document.querySelectorAll('nav a')) {
    if (a.hash === '#' + page) a.setAttribute('aria-current', 'page');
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
for (const [quoi, secondes] of [['etat', 5], ['comptes', 30], ['connexions', 30], ['mesures', 60]]) {
  chercher(quoi);
  setInterval(() => { if (!document.hidden) chercher(quoi); }, secondes * 1000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) ['etat', 'comptes', 'connexions', 'mesures'].forEach(chercher); });

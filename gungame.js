'use strict';
// Gun Game pour Hunt Sandbox, par-dessus le mode FFA du serveur dédié.
// Tout le monde suit la même liste d'armes et d'outils, tirée au hasard à chaque partie. Un kill = l'arme suivante.
// Le FFA compte les kills ; ce script tire la liste, change l'équipement, annonce le gagnant et termine le match. Le jeu relance tout seul.
// Usage : lancer_gungame.bat (ou : node gungame.js). Aucune installation npm.

const fs = require('fs'), net = require('net'), path = require('path'), crypto = require('crypto');

const DIR = process.env.GUNGAME_DIR || __dirname;                       // surcharges : seulement pour les tests
const PIPE = process.env.GUNGAME_PIPE || '\\\\.\\pipe\\hunt_sandbox_session_';
const VERROU = process.env.GUNGAME_VERROU || '\\\\.\\pipe\\gungame_verrou';
const TICK = +(process.env.GUNGAME_TICK || 250);

const LAUNCHER = path.join(DIR, 'launcher');
const LOG_FENETRE = path.join(LAUNCHER, 'hunt_sandbox_server.log');     // dit quel serveur la fenêtre GunGame a démarré
const GAMEMODES = path.join(LAUNCHER, 'sandbox_data', 'gamemodes.json');
const ETAT = path.join(DIR, 'etat.json');                               // la liste en cours, pour survivre à une relance du script
const TROUSSE = 29;                                                     // First Aid Kit

const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const log = (...a) => console.log(new Date().toLocaleTimeString('fr-FR'), ...a);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------ réglages

const config = json(path.join(DIR, 'config.json'));
const catalogue = json(path.join(DIR, 'armes.json'));
for (const [cle, min] of [['kills', 1], ['minutes', 1], ['respawn_secondes', 0]]) {
  if (typeof config[cle] !== 'number' || config[cle] < min) throw new Error(`config.json : ${cle} doit être un nombre, au moins ${min}`);
}
if (!Number.isInteger(config.kills) || config.kills > catalogue.length) throw new Error(`config.json : kills doit être un entier entre 1 et ${catalogue.length} (le nombre d'armes de armes.json)`);

// Un kill de plus que la victoire : le jeu ne finit le match lui-même que si ce script ne l'a pas fait, et le nom du gagnant a le temps de s'afficher.
const LIMITE_JEU = config.kills + 1;

// Le jeu relit gamemodes.json au début de chaque match.
function reglerFfa() {
  const modes = json(GAMEMODES);
  modes.free_for_all = { ...modes.free_for_all, kill_limit: LIMITE_JEU, match_minutes: config.minutes, respawn_delay: config.respawn_secondes, random_loadouts: false };
  fs.writeFileSync(GAMEMODES, JSON.stringify(modes, null, 2) + '\n');
}

// ------------------------------------------------------------ jeu (control pipe : une requête par connexion, une réponse, le jeu ferme)

function envoyer(pid, texte, delai = 15000) {
  return new Promise((ok, ko) => {
    const morceaux = [];
    const s = net.connect(PIPE + pid);
    const fin = (e) => { clearTimeout(t); s.destroy(); morceaux.length ? ok(Buffer.concat(morceaux).toString('utf8')) : ko(e); };
    const t = setTimeout(() => fin(new Error(`pas de réponse à « ${texte} »`)), delai);
    s.on('connect', () => s.write(texte));
    s.on('data', (d) => morceaux.push(d));
    s.on('close', () => fin(new Error('pipe fermé sans réponse')));
    s.on('error', fin);
  });
}

// Le serveur démarré par la fenêtre du dossier GunGame, et aucun autre (jamais celui du prop hunt).
function pidServeur() {
  let pid = 0, texte = '';
  try { texte = fs.readFileSync(LOG_FENETRE, 'utf8'); } catch { return 0; }
  for (const l of texte.split(/\r?\n/)) {
    let m = l.match(/server GUI: started the server, pid (\d+)/);
    if (m) pid = +m[1];
    m = l.match(/server GUI: the server \(pid (\d+)\) ended/);
    if (m && +m[1] === pid) pid = 0;
  }
  return pid;
}

// Suit le journal du serveur : c'est lui qui annonce tout de suite les kills et les débuts et fins de match.
class Journal {
  constructor(fichier) { this.fichier = fichier; this.reste = ''; this.pos = this.taille(); }
  taille() { try { return fs.statSync(this.fichier).size; } catch { return 0; } }
  lignes() {
    const taille = this.taille();
    if (taille < this.pos) { this.pos = 0; this.reste = ''; }
    if (taille === this.pos) return [];
    const b = Buffer.alloc(taille - this.pos), fd = fs.openSync(this.fichier, 'r');
    try { this.pos += fs.readSync(fd, b, 0, b.length, this.pos); } finally { fs.closeSync(fd); }
    const l = (this.reste + b.toString('latin1')).split('\n');          // latin1 : un caractère coupé en deux ne casse rien
    this.reste = l.pop();
    return l.map((x) => Buffer.from(x.replace(/\r$/, ''), 'latin1').toString('utf8'));
  }
}

function evenement(ligne) {
  const m = ligne.match(/^\[[^\]]+\] \[INFO \] \[ffa\] (.*)$/);          // un message du chat ne peut pas imiter ce début de ligne
  if (!m) return null;
  let e;
  if ((e = m[1].match(/^'(.*)' killed '(.*)' \((\d+) kills\)$/))) return { type: 'kill', nom: e[1], victime: e[2], kills: +e[3] };
  if ((e = m[1].match(/^respawn '(.*)' at '/))) return { type: 'respawn', nom: e[1] };
  if ((e = m[1].match(/^match on '(.*)', compound .*, kill limit (\d+), ([\d.]+) minutes$/))) return { type: 'debut', carte: e[1], limite: +e[2], minutes: +e[3] };
  if ((e = m[1].match(/^match over \((.*)\); scores:$/))) return { type: 'fin', raison: e[1] };
  return null;
}

// « loadout show » et « loadout swap » listent l'équipement : noms de classe, sans les poings.
function inventaire(texte) {
  const objets = [];
  let liste = -1;
  for (const l of texte.split('\n')) {
    let m = l.match(/^list (\d+):/);
    if (m) { liste = +m[1]; continue; }
    m = l.match(/^\s+slot \d+ index \d+: (\S+?)#\d+/);
    if (m && liste <= 1 && !/Fists$/.test(m[1])) objets.push(m[1]);
  }
  return objets;
}
const estTrousse = (o) => /FirstAidKit/.test(o);

// ------------------------------------------------------------ partie

function melanger(t) {
  for (let i = t.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [t[i], t[j]] = [t[j], t[i]]; }
  return t;
}

// Une seule variante par famille (pas trois 1865 Carbine dans la même partie), tant qu'il y a assez de familles.
function tirer(n) {
  const vues = new Set(), premiers = [], autres = [];
  for (const a of melanger([...catalogue])) (vues.has(a.famille) ? autres : premiers).push(a), vues.add(a.famille);
  const ordre = [...premiers, ...autres];
  return { armes: ordre.slice(0, n), remplacants: ordre.slice(n) };
}

const kit = (a) => {
  const trousse = config.trousse_de_soin ? [TROUSSE] : [];
  return `L2:${a.type === 'arme' ? a.id : ''}:${[...trousse, ...(a.type === 'outil' ? [a.id] : [])]}:${a.type === 'consommable' ? [a.id, a.id, a.id] : ''}:::`;
};

let pid = 0, dernierPid = 0, journal = null, partie = null, tour = 0;
const joueurs = new Map();                                              // canal -> joueur
let kills = new Map();                                                  // nom -> kills de la partie
const cmd = (c) => envoyer(pid, c);
let cible = null, bonus = 0;                                            // entraînement : la cible debout, et les cibles déjà tuées
const total = (j) => (kills.get(j.nom) || 0) + bonus;
const niveau = (j) => Math.min(total(j), partie.armes.length - 1);

function sauver() {
  const ids = (t) => t.map((a) => a.id);
  fs.writeFileSync(ETAT, JSON.stringify({ pid, commencee: partie.commencee, bonus, armes: ids(partie.armes), remplacants: ids(partie.remplacants) }));
}

function nouvellePartie() {
  partie = { ...tirer(config.kills), commencee: false, finie: false };
  kills = new Map();
  bonus = 0;
  for (const j of joueurs.values()) j.niveau = -1;
  sauver();
  log(`nouvelle liste : ${partie.armes.map((a, i) => `${i + 1}. ${a.nom}`).join(', ')}`);
}

// Relance du script en pleine partie : on garde la même liste.
function reprendre() {
  try {
    const e = json(ETAT), par = new Map(catalogue.map((a) => [a.id, a]));
    const armes = e.armes.map((i) => par.get(i));
    if (e.pid !== pid || armes.length !== config.kills || armes.includes(undefined)) return false;
    partie = { armes, remplacants: e.remplacants.map((i) => par.get(i)).filter(Boolean), commencee: e.commencee, finie: false };
    kills = new Map();
    bonus = e.bonus || 0;
    log('partie reprise avec la même liste');
    return true;
  } catch { return false; }
}

async function dire(genre, a, texte) {
  const r = await cmd(`message ${genre} ${a} ${texte}`);
  if (/^error/.test(r)) log('message non affiché :', r.trim().slice(0, 150));
}

function noterKills(nom, n) {
  kills.set(nom, n);
  if (n >= partie.armes.length) partie.gagnant ??= nom;
}

// Après « match end », le jeu montre les scores 10 s puis recharge la carte : la partie suivante a une nouvelle liste.
async function terminer() {
  partie.finie = true;
  log(`${partie.gagnant} a gagné`);
  await retirerCible();
  await dire('big', 'all', `${partie.gagnant} a gagné la partie !`);
  await pause(20 * TICK);
  const r = await cmd('match end');
  if (/^error/.test(r)) log('le match ne s’arrête pas :', r.trim().slice(0, 200));
}

// Une arme que le serveur refuse est remplacée dans la liste, pour tout le monde.
function remplacer(n) {
  const nouvelle = partie.remplacants.shift();
  if (!nouvelle) return;
  log(`${partie.armes[n].nom} (${partie.armes[n].id}) refusée par le serveur, remplacée par ${nouvelle.nom}`);
  partie.armes[n] = nouvelle;
  sauver();
  for (const j of joueurs.values()) if (j.niveau === n) j.niveau = -1;
}

// « loadout swap » montre la nouvelle arme sans la sortir : ni tir ni visée tant que le joueur n'a pas changé d'arme à la main.
// Le signal CinematicModeToggle de son chasseur lui fait lâcher ses armes, le même signal les lui rend : le jeu ressort alors l'arme pour de bon.
const lacherOuReprendre = (j) => cmd(`signal player #${j.canal} bafe7cfe-47dd-46b2-952c-e4d0f8a2ff15`);

// Trois gestes espacés d'au moins 0,4 s (essayé avec succès à cette vitesse, pas plus vite) : lâcher, reprendre, puis vérifier que l'arme n'est pas restée au sol.
async function degainer(j) {
  if (Date.now() < j.geste) return;
  j.geste = Date.now() + 1.6 * TICK;
  if (--j.gestes) return lacherOuReprendre(j);
  const r = await cmd(`loadout show #${j.canal}`);
  if (!/^error/.test(r) && !inventaire(r).some((o) => j.recu.includes(o))) await lacherOuReprendre(j);
}

async function equiper(j) {
  if (Date.now() < j.attente) return;
  const sante = await cmd(`health #${j.canal}`);
  if (!/\(hunter \d+[),]/.test(sante) || !/alive/.test(sante)) return;   // mort : on réessaie à son retour
  if (j.gestes === 2) { j.gestes = 0; await lacherOuReprendre(j); }     // un kill entre les deux gestes : l'arme d'avant est encore au sol
  const n = niveau(j), a = partie.armes[n];
  const r = await cmd(`loadout swap #${j.canal} ${kit(a)}`);
  const recu = inventaire(r).filter((o) => !estTrousse(o));
  if (/^error/.test(r) || !recu.length) {
    j.echecs++;
    j.attente = Date.now() + 2 * TICK * 2 ** j.echecs;
    log(`${j.nom} : ${a.nom} refusé (essai ${j.echecs}) :`, r.trim().slice(0, 200));
    if (j.echecs >= 5) { j.echecs = 0; j.attente = 0; remplacer(n); }
    return;
  }
  const change = j.niveau !== n;
  Object.assign(j, { niveau: n, recu, echecs: 0, recharge: Date.now(), gestes: a.type === 'arme' ? 3 : 0, geste: Date.now() + 1.6 * TICK });
  if (!change) return;
  log(`${j.nom} : arme ${n + 1}/${partie.armes.length}, ${a.nom}`);
  await dire('small', `#${j.canal}`, `Arme ${n + 1}/${partie.armes.length} : ${a.nom}`);
}

// Rend la bonne arme à qui l'a perdue, a ramassé celle d'un autre ou a lancé sa dernière dynamite.
async function verifier(j) {
  j.aVerifier = false;
  const r = await cmd(`loadout show #${j.canal}`);
  if (/^error/.test(r)) return;
  const objets = inventaire(r);
  const bon = objets.some((o) => j.recu.includes(o)) && objets.every((o) => j.recu.includes(o) || estTrousse(o));
  if (!bon) return equiper(j);
  if (partie.armes[j.niveau].recharge && Date.now() - j.recharge > 40 * TICK) { j.recharge = Date.now(); await cmd(`restock #${j.canal}`); }
}

async function traiter(e) {
  if (e.type === 'debut') {
    if (partie.commencee) nouvellePartie();
    partie.commencee = true;
    partie.attendDebut = false;
    sauver();
    log(`match sur ${e.carte}, premier à ${config.kills} kills`);
    if (e.limite !== LIMITE_JEU || e.minutes !== config.minutes) log(`ATTENTION : le jeu annonce une limite de ${e.limite} kills et ${e.minutes} minutes au lieu de ${LIMITE_JEU} et ${config.minutes}`);
    await dire('big', 'all', `GUN GAME : premier à ${config.kills} kills`);
  } else if (e.type === 'fin') {
    const annonce = partie.finie;                                       // terminer() a déjà affiché le nom
    partie.finie = true;
    log('match terminé :', e.raison);
    const [nom, n] = [...kills].sort((a, b) => b[1] - a[1])[0] || [];
    if (partie.gagnant) { if (!annonce) await dire('big', 'all', `${partie.gagnant} a gagné la partie !`); }
    else if (n) await dire('big', 'all', `Temps écoulé : ${nom} gagne avec ${n} kills`);
  } else if (e.type === 'kill') {
    partie.commencee = true;
    noterKills(e.nom, e.kills);
    log(`${e.nom} tue ${e.victime} (${e.kills}/${partie.armes.length})`);
  } else if (e.type === 'respawn') {
    for (const j of joueurs.values()) if (j.nom === e.nom) j.aVerifier = true;
  }
}

// Le tableau du jeu fait foi : il rattrape un kill manqué et une relance du script.
async function lireScores() {
  if (partie.attendDebut) return;                                       // jamais les scores du match d'avant
  for (const l of (await cmd('ffa scores')).split(/\r?\n/)) {
    const m = l.match(/^(.*): (\d+) kills, \d+ deaths, \d+ suicides$/);
    if (m) { noterKills(m[1], +m[2]); partie.commencee = true; }
  }
}

// ------------------------------------------------------------ entraînement : un joueur seul a une cible devant lui, qui compte comme un kill
// La cible est un chasseur du jeu, avec le corps et la vie d'un joueur. Le FFA ne compte pas sa mort, donc on lit nous-mêmes son état de santé.
const CIBLE = 'hunter/hunter_debug_hostile';                            // « HunterBasic » tout court est invisible chez les joueurs
const SANTE = '2ac2a9ce-5fe1-4c73-b2cf-bcffc1efff6a', EN_VIE = 'fa2300bc-8635-4162-a66d-db22ed2d112f';     // hunters.xml : Server_Health, état Life

async function retirerCible() {
  const c = cible;
  cible = null;
  if (c) await cmd(`levelprobe remove ${c.entite}`);
}

async function poserCible(j) {
  if (!/\(hunter \d+[),].*alive/.test(await cmd(`health #${j.canal}`))) return;
  // Une cible déjà là a été laissée par un lancement précédent. Les joueurs, eux, s'appellent « HunterBasic[nom] ».
  const chercher = async () => [...(await cmd('editor objects')).matchAll(/^object (\d+) 0 \d+ (\d+) (?:HunterBasic|hunter\/hunter_debug_hostile)\r?$/gm)].map((m) => ({ objet: m[1], entite: m[2] }));
  for (const vieille of await chercher()) await cmd(`levelprobe remove ${vieille.entite}`);
  const r = await cmd(`give #${j.canal} ${CIBLE}`), entite = (r.match(/entity (\d+) at/) || [])[1];
  const nouvelle = entite && (await chercher()).find((c) => c.entite === entite);
  if (!nouvelle) throw new Error('cible non posée : ' + r.trim().slice(0, 150));
  cible = nouvelle;
}

async function entrainer() {
  if (joueurs.size !== 1) {
    if (joueurs.size > 1 && (cible || bonus)) {
      log('un autre joueur est là : fin de l’entraînement, seuls les vrais kills comptent');
      await retirerCible();
      bonus = 0;
      sauver();
    }
    return;
  }
  const [j] = joueurs.values();
  if (!cible) return poserCible(j);
  const etat = ((await cmd(`editor inspect ${cible.objet}`)).match(new RegExp(`^machine ${SANTE} (\\S+)`, 'm')) || [])[1];
  if (etat === EN_VIE) return;
  if (!etat) { cible = null; return; }                                  // disparue sans être tuée (changement de carte)
  await retirerCible();
  bonus++;
  if (total(j) >= partie.armes.length) partie.gagnant ??= j.nom;
  sauver();
  log(`${j.nom} tue la cible d’entraînement`);
}

async function connecter() {
  const p = pidServeur();
  if (!p) return false;
  try { if (!/^ok\s+dedicated/.test(await envoyer(p, 'role'))) return false; } catch { return false; }
  pid = p;
  if (pid === dernierPid) return true;                                  // il n'avait que cessé de répondre un moment (chargement)
  joueurs.clear();
  cible = null;
  journal = new Journal(path.join(json(path.join(LAUNCHER, 'hunt_sandbox_launcher.json')).sandboxDir, 'USER_server', 'sandbox.log'));
  log('serveur trouvé, pid', pid);
  if (!reprendre()) nouvellePartie();
  await cmd(`cvar g_unlimitedAmmo ${config.munitions_infinies ? 1 : 0}`);
  dernierPid = pid;
  return true;
}

async function boucle() {
  for (const l of journal.lignes()) { const e = evenement(l); if (e) await traiter(e); }
  const liste = await cmd('players');
  if (/no level is running/.test(liste)) {                              // changement de carte : la partie suivante a sa propre liste
    joueurs.clear();
    cible = null;
    if (partie.commencee) { nouvellePartie(); partie.attendDebut = true; }
    return;
  }
  if (partie.finie) return;
  const presents = new Set();
  for (const l of liste.split(/\r?\n/)) {
    const [canal, nom, , etat] = l.split('\t');
    if (!/^\d+$/.test(canal) || etat !== 'playing') continue;
    presents.add(+canal);
    const j = joueurs.get(+canal);
    if (!j) joueurs.set(+canal, { canal: +canal, nom, niveau: -1, recu: [], echecs: 0, attente: 0, recharge: 0, aVerifier: false, gestes: 0, geste: 0 });
    else j.nom = nom;
  }
  for (const c of joueurs.keys()) if (!presents.has(c)) joueurs.delete(c);
  if (tour % 4 === 0) await lireScores();
  if (config.entrainement && tour % 4 === 2) await entrainer();
  if (partie.gagnant) return terminer();
  const tous = [...joueurs.values()];
  const calmes = tous.filter((j) => !j.gestes);                         // pas de vérification pendant que quelqu'un sort son arme
  for (const j of tous) {
    if (j.niveau !== niveau(j)) await equiper(j);
    else if (j.gestes) await degainer(j);
  }
  const aVoir = calmes.filter((j) => j.aVerifier);
  if (!aVoir.length && calmes.length) aVoir.push(calmes[tour % calmes.length]);
  for (const j of aVoir) if (j.niveau === niveau(j) && !j.gestes) await verifier(j);
}

async function principal() {
  await new Promise((ok) => net.createServer().once('error', () => {
    console.error('Le Gun Game tourne déjà dans une autre fenêtre.');
    process.exit(1);
  }).listen(VERROU, ok).unref());
  reglerFfa();
  log(`Gun Game prêt : ${config.kills} kills. Démarre le serveur en mode FFA dans la fenêtre « Hunt Sandbox Server ». Laisse cette fenêtre ouverte.`);
  let pannes = 0;
  for (;; tour++) {
    try {
      if (!pid && !(await connecter())) { await pause(8 * TICK); continue; }
      await boucle();
      pannes = 0;
    } catch (e) {
      log('erreur :', e.message);
      if (++pannes >= 3 || !pidServeur()) { log('serveur arrêté, en attente du prochain'); pid = 0; pannes = 0; }
    }
    await pause(TICK);
  }
}

// Pour lancer_gungame.bat : code 0 si le serveur GunGame tourne déjà, pour ne pas ouvrir une deuxième fenêtre.
function serveurLance() {
  const p = pidServeur();
  try { return !!p && process.kill(p, 0); } catch (e) { return e.code === 'EPERM'; }
}

if (process.argv.includes('--serveur-lance')) process.exit(serveurLance() ? 0 : 1);
else if (require.main === module) principal().catch((e) => { console.error(e.message); process.exit(1); });
else module.exports = { evenement, inventaire, tirer, kit, catalogue };

'use strict';
// node test/test.js : fait tourner gungame.js contre un FAUX serveur (dossier temporaire, autres pipes). N'envoie rien au vrai jeu.
const assert = require('assert'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const { spawn, spawnSync } = require('child_process');
const { evenement, inventaire, tirer, kit, catalogue } = require('../gungame.js');

const RACINE = path.join(__dirname, '..'), DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gungame-'));
const win = process.platform === 'win32', PIPE = win ? `\\\\.\\pipe\\gungame_test_${process.pid}_` : path.join(DIR, 'pipe_');
const PID = 4242, KILLS = 5, SANDBOX = path.join(DIR, 'sandbox_install'), JOURNAL = path.join(SANDBOX, 'USER_server', 'sandbox.log');
const FENETRE = path.join(DIR, 'launcher', 'hunt_sandbox_server.log'), MODES = path.join(DIR, 'launcher', 'sandbox_data', 'gamemodes.json');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- faux serveur : mêmes réponses et mêmes lignes de journal que celles relevées dans les parties du prop hunt
const jeu = { niveau: true, match: false, joueurs: new Map(), messages: [], recharges: 0, refuses: new Set(), cvars: [], cibles: new Map(), numero: 500, fins: 0, sol: new Map(), entites: 7000, reserves: 0 };
const ligne = (f, t) => fs.appendFileSync(f, `[2026-12-23 23:00:00] [INFO ] ${t}\r\n`);
const ffa = (t) => ligne(JOURNAL, '[ffa] ' + t);
const montrer = (j) => {
  const l = (n, t) => [`list ${n}: ${t.length} places, size ${t.length} of 9`, ...t.map((o, i) => `  slot ${i} index ${i}: ${o}#${j.entite + i} ammo[0]=3`)];
  return ['ok', ...l(0, j.objets.filter((o) => o.startsWith('1')).concat('0xNoneWM0000Fists')), ...l(1, j.objets.filter((o) => !o.startsWith('1'))), ...l(2, ['9zAmmoWX0000Pool'])].join('\n');
};
function repondre(c) {
  const [mot, a, b, ...reste] = c.split(' '), qui = (x) => jeu.joueurs.get(+String(x).slice(1));
  if (c === 'role') return 'ok\ndedicated';
  if (mot === 'cvar') { jeu.cvars.push(`${a}=${b}`); return 'ok'; }
  if (!jeu.niveau) return 'error: no level is running';
  const vise = c.match(/ #(\d+)/);                                       // il est parti entre deux commandes
  if (vise && !jeu.joueurs.has(+vise[1])) return 'error: no such player';
  if (c === 'players') return ['ok', ...[...jeu.joueurs].map(([n, j]) => `${n}\t${j.nom}\tid${n}\t${j.etat}\t1\t-`)].join('\n');
  if (c === 'ffa scores') return jeu.match ? ['ok', ...[...jeu.joueurs.values()].map((j) => `${j.nom}: ${j.kills} kills, 0 deaths, 0 suicides`)].join('\n') : 'error: free-for-all is not running';
  if (mot === 'give') { const n = ++jeu.numero; if (b !== 'hunter/hunter_debug_hostile') return 'error: unknown item'; jeu.cibles.set(n, { vivante: true }); return `ok\n${b}: entity ${n} at 1.0 2.0 3.0, in front of '${a}'`; }
  if (c === 'editor objects') return ['ok', 'classes 1', 'class 0 53b6db2c HunterBasic', ...[...jeu.joueurs].map(([n, j]) => `object ${n} 0 135 ${n} HunterBasic[${j.nom}]`), ...[...jeu.cibles.keys()].map((n) => `object ${n + 1000} 0 135 ${n} hunter/hunter_debug_hostile`), 'object 9 0 241 9 hunter/hunter_debug_hostile_PlayAreaConfinerProcess'].join('\n');
  if (mot === 'editor' && a === 'inspect') {
    const x = jeu.cibles.get(b - 1000);
    return x ? `ok\nmachine 1a6e4094-4d60-45f5-b1fa-42f66986a12d none\nmachine 2ac2a9ce-5fe1-4c73-b2cf-bcffc1efff6a ${x.vivante ? 'fa2300bc-8635-4162-a66d-db22ed2d112f' : '52adc39c-c9ba-43ef-bffe-8d9440fbc59c'}\nvariable x b:0` : 'error: no object';
  }
  if (mot === 'levelprobe' && a === 'remove') return jeu.cibles.delete(+b) || jeu.sol.delete(+b) ? 'ok' : 'error: no entity';
  if (c === 'ffa dropped') return 'ok\n' + ([...jeu.sol].map(([n, o]) => `${n} ${o}: 29 s left`).join('\n') || 'no dropped weapons on a timer');
  if (c === 'match end') { jeu.fins++; ffa('match over (ended by an admin); scores:'); return 'ok'; }
  if (mot === 'health') return `ok\n${qui(a).nom} (hunter 77): ${qui(a).vivant ? 'alive' : 'dead'}, 150`;
  if (mot === 'replenish') { assert.strictEqual(b, '2be90050-a188-a388-e705-194dad39319b'); jeu.reserves++; return 'ok'; }
  if (mot === 'restock') { jeu.recharges++; return 'ok'; }
  if (mot === 'message') { jeu.messages.push([a, b, reste.join(' ')]); return 'ok'; }
  if (mot === 'loadout' && a === 'show') return montrer(qui(b));
  if (mot === 'loadout' && (a === 'swap' || a === 'next')) {
    const j = qui(b), m = reste[0].match(/^L2:(\d*):([\d,]*):([\d,]*):::$/);
    if (!m) return 'error: loadout kit illisible';
    if (a === 'swap' && !j.vivant) return 'error: the game refused the reload';
    const ids = (t) => t.split(',').filter(Boolean).map(Number);
    if ([...ids(m[1]), ...ids(m[2]), ...ids(m[3])].some((i) => jeu.refuses.has(i))) return 'error: refused: unknown item';
    const objets = [...ids(m[1]).map((i) => `1rWP0001Arme${i}`), ...ids(m[2]).map((i) => (i === 29 ? '3tWT0029FirstAidKit' : `3tWT0001Outil${i}`)), ...ids(m[3]).map((i) => `4cConsumableWC0001Conso${i}`)];
    if (a === 'next') { j.prochain = objets; return `ok\n${j.nom} takes it with the next hunter`; }
    recevoir(j, objets);
    j.changements = (j.changements || 0) + 1;
    return montrer(j);
  }
  return `error: unknown command '${c}'`;
}
const connexions = net.createServer((s) => { s.on('error', () => {}); s.on('data', (d) => s.end(repondre(d.toString('utf8')))); });

const recevoir = (j, objets) => { j.objets = objets; j.entite = jeu.entites += 10; };
const entrer = (canal, nom) => jeu.joueurs.set(canal, { nom, entite: jeu.entites += 10, etat: 'playing', kills: 0, vivant: true, objets: ['1rWP0001KitDuJoueur', '4cConsumableWC0001Vitality'] });
const tuer = (a, b) => { const j = jeu.joueurs.get(a); j.kills++; ffa(`'${j.nom}' killed '${jeu.joueurs.get(b).nom}' (${j.kills} kills)`); };
const mourir = (c) => { const j = jeu.joueurs.get(c); j.vivant = false; j.objets.filter((o) => /^1/.test(o)).forEach((o, i) => jeu.sol.set(j.entite + i, o)); j.objets = j.objets.filter((o) => !/^1/.test(o)); };
const revivre = (c) => { const j = jeu.joueurs.get(c); j.vivant = true; if (j.prochain) recevoir(j, j.prochain); j.prochain = null; setTimeout(() => ffa(`respawn '${j.nom}' at 'point 9' after 5.2 s`), 60); };     // le journal le dit un peu après
const debut = () => { jeu.match = true; ffa(`match on 'civilwar', compound com_g_BanishModeCompound-1, ring 200 m, kill limit ${KILLS + 1}, 120.0 minutes`); };

let enfant, sortie = '';
const env = { ...process.env, GUNGAME_DIR: DIR, GUNGAME_PIPE: PIPE, GUNGAME_VERROU: PIPE + 'verrou', GUNGAME_TICK: '15' };
function lancer() {
  enfant = spawn(process.execPath, [path.join(RACINE, 'gungame.js')], { env });
  for (const f of [enfant.stdout, enfant.stderr]) f.setEncoding('utf8').on('data', (d) => (sortie += d));
}
const arreter = () => new Promise((r) => { enfant.once('exit', r); enfant.kill(); if (!win) fs.rmSync(PIPE + 'verrou', { force: true }); });
const etat = () => JSON.parse(fs.readFileSync(path.join(DIR, 'etat.json')));
const porte = (canal, id) => jeu.joueurs.get(canal).objets.some((o) => new RegExp(`(Arme|Outil|Conso)${id}$`).test(o));
async function attendre(quoi, test, ms = 4000) {
  for (const fin = Date.now() + ms; Date.now() < fin; await pause(10)) { try { if (test()) return; } catch {} }
  throw new Error(`jamais vu : ${quoi}\n--- sortie du script ---\n${sortie}`);
}
const annonce = (t) => jeu.messages.some(([g, a, m]) => g === 'big' && a === 'all' && m === t);
const ok = (t) => console.log('ok  ', t);

(async () => {
  // ---- fonctions seules
  for (let i = 0; i < 300; i++) {
    const { armes } = tirer(50);
    assert.strictEqual(new Set(armes.map((a) => a.id)).size, 50);
    assert.strictEqual(new Set(armes.map((a) => a.famille)).size, 50);
  }
  assert.notDeepStrictEqual(tirer(50).armes, tirer(50).armes);
  assert.strictEqual(new Set(catalogue.map((a) => a.id)).size, catalogue.length);
  ok('50 armes différentes, une par famille, dans un ordre différent à chaque tirage');
  assert.strictEqual(kit({ id: 54, type: 'arme' }), 'L2:54:29::::');
  assert.strictEqual(kit({ id: 25, type: 'outil' }), 'L2::29,25::::');
  assert.strictEqual(kit({ id: 1, type: 'consommable' }), 'L2::29:1,1,1:::');
  assert.deepStrictEqual(evenement("[2026-12-22 17:57:08] [INFO ] [ffa] 'Alice' killed 'Bob' (4 kills)"), { type: 'kill', nom: 'Alice', victime: 'Bob', kills: 4 });
  assert.strictEqual(evenement("[2026-12-22 17:57:08] [INFO ] chat: X: [ffa] 'Alice' killed 'Bob' (49 kills)"), null);
  assert.deepStrictEqual(inventaire("ok\nlist 0: 1 places, size 1 of 5\n  slot 0 index 0: 0xWM0000Fists#9\n  slot 1 index 1: 1rWP0004NagantM1895#12 charm=x\nlist 2: 1 places\n  slot 0 index 0: ammo#3"), ['1rWP0004NagantM1895']);
  ok('format des kits, du journal et de l’inventaire');

  // ---- partie complète
  for (const d of [path.dirname(JOURNAL), path.dirname(MODES)]) fs.mkdirSync(d, { recursive: true });
  fs.copyFileSync(path.join(RACINE, 'armes.json'), path.join(DIR, 'armes.json'));
  fs.writeFileSync(path.join(DIR, 'config.json'), JSON.stringify({ kills: KILLS, minutes: 120, respawn_secondes: 5, trousse_de_soin: true, munitions_infinies: true, entrainement: true }));
  fs.writeFileSync(path.join(DIR, 'launcher', 'hunt_sandbox_launcher.json'), JSON.stringify({ sandboxDir: SANDBOX }));
  fs.writeFileSync(MODES, JSON.stringify({ free_for_all: { submode: 'banish_mode', kill_limit: 20, match_minutes: 15, ai: true } }));
  fs.writeFileSync(JOURNAL, ''); fs.writeFileSync(FENETRE, '');
  await new Promise((r) => connexions.listen(PIPE + PID, r));
  lancer();
  await attendre('gamemodes.json réglé', () => JSON.parse(fs.readFileSync(MODES)).free_for_all.kill_limit === KILLS + 1);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(MODES)).free_for_all, { submode: 'banish_mode', kill_limit: KILLS + 1, match_minutes: 120, ai: true, respawn_delay: 5, random_loadouts: false });
  await pause(200);
  assert.ok(!fs.existsSync(path.join(DIR, 'etat.json')), 'le script a touché un serveur que la fenêtre GunGame n’a pas démarré');
  ok('règle le FFA, et ignore un serveur qui n’est pas celui du GunGame');

  entrer(1, 'Alice'); entrer(2, "L'ami"); entrer(3, 'Bob');
  ligne(FENETRE, `server GUI: started the server, pid ${PID}`);
  await attendre('liste tirée', () => etat().armes.length === KILLS);
  let armes = etat().armes;
  await attendre('tous la première arme', () => [1, 2, 3].every((c) => porte(c, armes[0])));
  assert.ok(jeu.cvars.length && jeu.cvars.every((c) => c === 'g_unlimitedAmmo=0'));
  debut();
  await attendre('annonce', () => jeu.messages.some(([g, a, t]) => g === 'big' && a === 'all' && /premier à 5 kills/.test(t)));
  assert.deepStrictEqual(etat().armes, armes);
  ok('même première arme pour tous, la liste ne change pas au début du match');

  tuer(1, 2);
  await attendre('2e arme', () => porte(1, armes[1]));
  assert.ok(porte(2, armes[0]) && porte(3, armes[0]));
  await attendre('message de la 2e arme', () => jeu.messages.some(([g, a, t]) => g === 'small' && a === '#1' && t.startsWith('Arme 2/5 : ')));
  jeu.joueurs.get(2).vivant = false; tuer(2, 1); await pause(150);
  assert.ok(porte(2, armes[0]));
  const donnees = jeu.joueurs.get(2).changements;
  revivre(2);
  await attendre('2e arme après le retour', () => porte(2, armes[1]) && jeu.messages.some(([, a, t]) => a === '#2' && t.startsWith('Arme 2/5 : ')));
  await pause(150); assert.strictEqual(jeu.joueurs.get(2).changements, donnees, 'revenu avec la bonne arme, elle ne doit pas être redonnée');
  ok('un kill = l’arme suivante, pour le tueur seulement, même s’il meurt en même temps');

  jeu.sol.set(9999, '1rWP0001ArmeDuDecor'); for (const c of [2, 3]) { mourir(c); ffa(`'${jeu.joueurs.get(c).nom}' died with no player's hit`); }
  await attendre('armes des morts disparues', () => jeu.sol.size === 1 && jeu.sol.has(9999)); jeu.sol.clear();
  const avantRetour = [2, 3].map((c) => jeu.joueurs.get(c).changements);
  revivre(2); revivre(3); await pause(200);
  assert.ok(porte(2, armes[1]) && porte(3, armes[0]) && porte(1, armes[1]));
  assert.deepStrictEqual([2, 3].map((c) => jeu.joueurs.get(c).changements), avantRetour);
  ok('l’arme d’un mort disparaît du sol, et il revient avec celle de son niveau');

  jeu.joueurs.get(3).objets = ['1rWP0001ArmeRamassee'];
  await attendre('arme ramassée retirée', () => porte(3, armes[0]) && jeu.joueurs.get(3).objets.length > 1);
  jeu.joueurs.get(3).objets = ['3tWT0029FirstAidKit'];
  await attendre('arme perdue rendue', () => porte(3, armes[0]));
  const avant = [1, 2, 3].map((c) => jeu.joueurs.get(c).changements); await pause(300);
  assert.deepStrictEqual([1, 2, 3].map((c) => jeu.joueurs.get(c).changements), avant);
  ok('arme ramassée remplacée, arme perdue rendue, et rien ne bouge sinon');

  const interdite = armes[2]; jeu.refuses.add(interdite);
  mourir(3); tuer(1, 3);
  await attendre('arme de la victime disparue', () => !jeu.sol.size); revivre(3);
  await attendre('arme refusée remplacée', () => etat().armes[2] !== interdite && porte(1, etat().armes[2]), 8000);
  armes = etat().armes;
  jeu.refuses.clear();                                                   // la liste suivante peut la retirer
  await attendre('réserve remplie', () => jeu.reserves > 2);
  ok('la réserve de balles est remplie régulièrement, pas le chargeur');
  ok('arme refusée par le serveur : remplacée pour tout le monde');

  await arreter(); tuer(3, 1); lancer();                                 // ce kill n'est vu par personne
  await attendre('reprise', () => /partie reprise/.test(sortie) && porte(3, armes[1]));
  assert.deepStrictEqual(etat().armes, armes);
  assert.ok(porte(1, armes[2]));
  ok('script relancé en pleine partie : même liste, kills rattrapés');

  for (let k = jeu.joueurs.get(1).kills; k < KILLS; k++) { tuer(1, 2); if (k + 1 < KILLS) await attendre(`arme ${k + 2}`, () => porte(1, armes[k + 1])); }
  await attendre('gagnant annoncé', () => annonce('Alice a gagné la partie !'));
  assert.strictEqual(jeu.fins, 0, 'le match s’arrête avant que le nom ait pu s’afficher');
  await attendre('fin du match', () => jeu.fins === 1); await pause(150);
  assert.ok(porte(1, armes[KILLS - 1])); assert.strictEqual(jeu.fins, 1);
  jeu.niveau = false; jeu.match = false; jeu.joueurs.clear();
  await attendre('nouvelle liste', () => JSON.stringify(etat().armes) !== JSON.stringify(armes));
  const suite = etat().armes;
  jeu.niveau = true; entrer(4, 'Alice'); entrer(5, "L'ami");
  await attendre('tous repartent à la première arme', () => porte(4, suite[0]) && porte(5, suite[0]));
  debut(); await pause(150);
  assert.deepStrictEqual(etat().armes, suite);
  ok('5 kills : le nom du gagnant s’affiche, le match s’arrête, puis nouvelle liste et tout le monde repart de zéro');

  // ---- entraînement
  assert.strictEqual(jeu.cibles.size, 0, 'une cible est apparue alors que plusieurs joueurs étaient là');
  jeu.joueurs.delete(5);
  const cible = () => [...jeu.cibles.values()].find((c) => c.vivante);
  await attendre('cible devant le joueur seul', cible);
  await pause(300);
  assert.strictEqual(jeu.cibles.size, 1); assert.ok(porte(4, suite[0]));
  cible().vivante = false;
  await attendre('2e arme après la cible', () => porte(4, suite[1]));
  await attendre('nouvelle cible', () => cible() && jeu.cibles.size === 1);
  await pause(200); assert.ok(porte(4, suite[1]));
  await arreter(); lancer();
  await attendre('reprise de l’entraînement', () => (sortie.match(/partie reprise/g) || []).length === 2 && cible() && jeu.cibles.size === 1);
  await pause(200); assert.ok(porte(4, suite[1]));
  cible().vivante = false;
  await attendre('3e arme', () => porte(4, suite[2]));
  await attendre('cible suivante', cible);
  entrer(5, 'Bob');
  await attendre('retour à zéro', () => porte(4, suite[0]) && porte(5, suite[0]) && jeu.cibles.size === 0);
  tuer(5, 4);
  await attendre('vrai kill après l’entraînement', () => porte(5, suite[1])); assert.ok(porte(4, suite[0]));
  jeu.joueurs.delete(5);
  for (let k = 1; k < KILLS; k++) { await attendre('cible', cible); cible().vivante = false; await attendre(`arme ${k + 1}`, () => porte(4, suite[k])); }
  await attendre('dernière cible', cible); cible().vivante = false;
  await attendre('fin du match d’entraînement', () => jeu.fins === 2); await pause(150);
  assert.strictEqual(jeu.messages.filter(([, , t]) => t === 'Alice a gagné la partie !').length, 2); assert.strictEqual(jeu.cibles.size, 0);
  jeu.niveau = false; await attendre('nouvelle liste après l’entraînement', () => JSON.stringify(etat().armes) !== JSON.stringify(suite)); jeu.niveau = true;
  entrer(5, 'Bob'); jeu.joueurs.get(5).kills = KILLS;                    // score resté du match d'avant
  await attendre('première arme', () => porte(4, etat().armes[0]) && porte(5, etat().armes[0])); await pause(200);
  assert.strictEqual(jeu.fins, 2); assert.ok(porte(5, etat().armes[0]));
  jeu.joueurs.get(5).kills = 0; debut();
  tuer(5, 4); await attendre('kill de Bob', () => porte(5, etat().armes[1]));
  ffa('match over (time is up); scores:');
  await attendre('gagnant au temps', () => annonce('Temps écoulé : Bob gagne avec 1 kills')); assert.strictEqual(jeu.fins, 2);
  const listeBob = JSON.stringify(etat().armes);
  jeu.niveau = false; await attendre('nouvelle liste après le temps', () => JSON.stringify(etat().armes) !== listeBob); jeu.niveau = true;
  jeu.joueurs.get(5).kills = 0; await attendre('première arme', () => porte(5, etat().armes[0])); debut();
  for (let k = 0; k < KILLS; k++) tuer(5, 4);
  ffa(`match over ('Bob' reached the kill limit); scores:`);             // le jeu finit le match avant le script
  await attendre('gagnant quand même annoncé', () => annonce('Bob a gagné la partie !')); assert.strictEqual(jeu.fins, 2);
  ok('entraînement : même fin de partie ; le gagnant s’affiche aussi au bout du temps, ou si le jeu finit avant le script');
  ok('joueur seul : une cible à la fois, qui donne l’arme suivante ; plus rien ne compte dès qu’un ami arrive');

  const lance = () => spawnSync(process.execPath, [path.join(RACINE, 'gungame.js'), '--serveur-lance'], { env }).status;
  assert.strictEqual(lance(), 1);                                        // aucun programme n'a le pid du faux serveur
  ligne(FENETRE, `server GUI: started the server, pid ${process.pid}`); assert.strictEqual(lance(), 0);
  ligne(FENETRE, `server GUI: started the server, pid ${PID}`);
  ok('la fenêtre du serveur ne s’ouvre pas deux fois');

  const deuxieme = spawn(process.execPath, [path.join(RACINE, 'gungame.js')], { env });
  assert.strictEqual(await new Promise((r) => deuxieme.once('exit', r)), 1);
  ok('un deuxième lancement s’arrête tout seul');

  ligne(FENETRE, `server GUI: the server (pid ${PID}) ended, exit code 0`); connexions.close();
  await attendre('arrêt vu', () => /serveur arrêté/.test(sortie));
  ok('serveur arrêté : le script attend le prochain');
  await arreter(); fs.rmSync(DIR, { recursive: true, force: true });
  console.log('tous les tests passent'); process.exit(0);
})().catch(async (e) => { console.error(e.stack || e); enfant && enfant.kill(); process.exit(1); });

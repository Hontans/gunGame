'use strict';
// node test/test.js : fait tourner gungame.js contre un FAUX serveur (dossier temporaire, autres pipes). N'envoie rien au vrai jeu.
const assert = require('assert'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const { evenement, inventaire, tirer, kit, catalogue } = require('../gungame.js');

const RACINE = path.join(__dirname, '..'), DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gungame-'));
const win = process.platform === 'win32', PIPE = win ? `\\\\.\\pipe\\gungame_test_${process.pid}_` : path.join(DIR, 'pipe_');
const PID = 4242, KILLS = 5, SANDBOX = path.join(DIR, 'sandbox_install'), JOURNAL = path.join(SANDBOX, 'USER_server', 'sandbox.log');
const FENETRE = path.join(DIR, 'launcher', 'hunt_sandbox_server.log'), MODES = path.join(DIR, 'launcher', 'sandbox_data', 'gamemodes.json');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- faux serveur : mêmes réponses et mêmes lignes de journal que celles relevées dans les parties du prop hunt
const jeu = { niveau: true, match: false, joueurs: new Map(), messages: [], recharges: 0, refuses: new Set(), cvars: [] };
const ligne = (f, t) => fs.appendFileSync(f, `[2026-12-23 23:00:00] [INFO ] ${t}\r\n`);
const ffa = (t) => ligne(JOURNAL, '[ffa] ' + t);
const montrer = (j) => {
  const l = (n, t) => [`list ${n}: ${t.length} places, size ${t.length} of 9`, ...t.map((o, i) => `  slot ${i} index ${i}: ${o}#${100 + i} ammo[0]=3`)];
  return ['ok', ...l(0, j.objets.filter((o) => o.startsWith('1')).concat('0xNoneWM0000Fists')), ...l(1, j.objets.filter((o) => !o.startsWith('1'))), ...l(2, ['9zAmmoWX0000Pool'])].join('\n');
};
function repondre(c) {
  const [mot, a, b, ...reste] = c.split(' '), qui = (x) => jeu.joueurs.get(+String(x).slice(1));
  if (c === 'role') return 'ok\ndedicated';
  if (mot === 'cvar') { jeu.cvars.push(`${a}=${b}`); return 'ok'; }
  if (!jeu.niveau) return 'error: no level is running';
  if (c === 'players') return ['ok', ...[...jeu.joueurs].map(([n, j]) => `${n}\t${j.nom}\tid${n}\t${j.etat}\t1\t-`)].join('\n');
  if (c === 'ffa scores') return jeu.match ? ['ok', ...[...jeu.joueurs.values()].map((j) => `${j.nom}: ${j.kills} kills, 0 deaths, 0 suicides`)].join('\n') : 'error: free-for-all is not running';
  if (mot === 'health') return `ok\n${qui(a).nom} (hunter 77): ${qui(a).vivant ? 'alive' : 'dead'}, 150`;
  if (mot === 'restock') { jeu.recharges++; return 'ok'; }
  if (mot === 'message') { jeu.messages.push([a, b, reste.join(' ')]); return 'ok'; }
  if (mot === 'loadout' && a === 'show') return montrer(qui(b));
  if (mot === 'loadout' && a === 'swap') {
    const j = qui(b), m = reste[0].match(/^L2:(\d*):([\d,]*):([\d,]*):::$/);
    if (!m) return 'error: loadout kit illisible';
    if (!j.vivant) return 'error: the game refused the reload';
    const ids = (t) => t.split(',').filter(Boolean).map(Number);
    if ([...ids(m[1]), ...ids(m[2]), ...ids(m[3])].some((i) => jeu.refuses.has(i))) return 'error: refused: unknown item';
    j.objets = [...ids(m[1]).map((i) => `1rWP0001Arme${i}`), ...ids(m[2]).map((i) => (i === 29 ? '3tWT0029FirstAidKit' : `3tWT0001Outil${i}`)), ...ids(m[3]).map((i) => `4cConsumableWC0001Conso${i}`)];
    j.changements = (j.changements || 0) + 1;
    return montrer(j);
  }
  return `error: unknown command '${c}'`;
}
const connexions = net.createServer((s) => { s.on('error', () => {}); s.on('data', (d) => s.end(repondre(d.toString('utf8')))); });

const entrer = (canal, nom) => jeu.joueurs.set(canal, { nom, etat: 'playing', kills: 0, vivant: true, objets: ['1rWP0001KitDuJoueur', '4cConsumableWC0001Vitality'] });
const tuer = (a, b) => { const j = jeu.joueurs.get(a); j.kills++; ffa(`'${j.nom}' killed '${jeu.joueurs.get(b).nom}' (${j.kills} kills)`); };
const debut = () => { jeu.match = true; ffa(`match on 'civilwar', compound com_g_BanishModeCompound-1, ring 200 m, kill limit ${KILLS}, 120.0 minutes`); };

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
  fs.writeFileSync(path.join(DIR, 'config.json'), JSON.stringify({ kills: KILLS, minutes: 120, respawn_secondes: 5, trousse_de_soin: true, munitions_infinies: true }));
  fs.writeFileSync(path.join(DIR, 'launcher', 'hunt_sandbox_launcher.json'), JSON.stringify({ sandboxDir: SANDBOX }));
  fs.writeFileSync(MODES, JSON.stringify({ free_for_all: { submode: 'banish_mode', kill_limit: 20, match_minutes: 15, ai: true } }));
  fs.writeFileSync(JOURNAL, ''); fs.writeFileSync(FENETRE, '');
  await new Promise((r) => connexions.listen(PIPE + PID, r));
  lancer();
  await attendre('gamemodes.json réglé', () => JSON.parse(fs.readFileSync(MODES)).free_for_all.kill_limit === KILLS);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(MODES)).free_for_all, { submode: 'banish_mode', kill_limit: KILLS, match_minutes: 120, ai: true, respawn_delay: 5, random_loadouts: false });
  await pause(200);
  assert.ok(!fs.existsSync(path.join(DIR, 'etat.json')), 'le script a touché un serveur que la fenêtre GunGame n’a pas démarré');
  ok('règle le FFA, et ignore un serveur qui n’est pas celui du GunGame');

  entrer(1, 'Alice'); entrer(2, "L'ami"); entrer(3, 'Bob');
  ligne(FENETRE, `server GUI: started the server, pid ${PID}`);
  await attendre('liste tirée', () => etat().armes.length === KILLS);
  let armes = etat().armes;
  await attendre('tous la première arme', () => [1, 2, 3].every((c) => porte(c, armes[0])));
  assert.ok(jeu.cvars.includes('g_unlimitedAmmo=1'));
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
  jeu.joueurs.get(2).vivant = true; ffa("respawn 'L'ami' at 'point 9' after 5.2 s");
  await attendre('2e arme après le retour', () => porte(2, armes[1]));
  ok('un kill = l’arme suivante, pour le tueur seulement, même s’il meurt en même temps');

  jeu.joueurs.get(3).objets = ['1rWP0001ArmeRamassee'];
  await attendre('arme ramassée retirée', () => porte(3, armes[0]) && jeu.joueurs.get(3).objets.length > 1);
  jeu.joueurs.get(3).objets = ['3tWT0029FirstAidKit'];
  await attendre('arme perdue rendue', () => porte(3, armes[0]));
  const avant = [1, 2, 3].map((c) => jeu.joueurs.get(c).changements); await pause(300);
  assert.deepStrictEqual([1, 2, 3].map((c) => jeu.joueurs.get(c).changements), avant);
  ok('arme ramassée remplacée, arme perdue rendue, et rien ne bouge sinon');

  const interdite = armes[2]; jeu.refuses.add(interdite);
  tuer(1, 3);
  await attendre('arme refusée remplacée', () => etat().armes[2] !== interdite && porte(1, etat().armes[2]), 8000);
  armes = etat().armes;
  ok('arme refusée par le serveur : remplacée pour tout le monde');

  await arreter(); tuer(3, 1); lancer();                                 // ce kill n'est vu par personne
  await attendre('reprise', () => /partie reprise/.test(sortie) && porte(3, armes[1]));
  assert.deepStrictEqual(etat().armes, armes);
  assert.ok(porte(1, armes[2]));
  ok('script relancé en pleine partie : même liste, kills rattrapés');

  for (let k = jeu.joueurs.get(1).kills; k < KILLS; k++) { tuer(1, 2); if (k + 1 < KILLS) await attendre(`arme ${k + 2}`, () => porte(1, armes[k + 1])); }
  ffa(`match over ('Alice' reached the kill limit); scores:`); await pause(150);
  jeu.niveau = false; jeu.match = false; jeu.joueurs.clear();
  await attendre('nouvelle liste', () => JSON.stringify(etat().armes) !== JSON.stringify(armes));
  const suite = etat().armes;
  jeu.niveau = true; entrer(4, 'Alice'); entrer(5, "L'ami");
  await attendre('tous repartent à la première arme', () => porte(4, suite[0]) && porte(5, suite[0]));
  debut(); await pause(150);
  assert.deepStrictEqual(etat().armes, suite);
  ok('fin à 5 kills, puis nouvelle liste et tout le monde repart de zéro');

  const deuxieme = spawn(process.execPath, [path.join(RACINE, 'gungame.js')], { env });
  assert.strictEqual(await new Promise((r) => deuxieme.once('exit', r)), 1);
  ok('un deuxième lancement s’arrête tout seul');

  ligne(FENETRE, `server GUI: the server (pid ${PID}) ended, exit code 0`); connexions.close();
  await attendre('arrêt vu', () => /serveur arrêté/.test(sortie));
  ok('serveur arrêté : le script attend le prochain');
  await arreter(); fs.rmSync(DIR, { recursive: true, force: true });
  console.log('tous les tests passent'); process.exit(0);
})().catch(async (e) => { console.error(e.stack || e); enfant && enfant.kill(); process.exit(1); });

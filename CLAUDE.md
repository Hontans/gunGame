# Gun Game (Hunt Sandbox)

Mode Gun Game par-dessus le FFA du serveur dédié : même liste d'armes et d'outils pour tous, tirée au hasard à chaque partie, un kill = l'arme suivante, premier à 50 kills gagne : son nom s'affiche et la partie suivante démarre toute seule. Réponses en français.

## Jouer
1. `lancer_gungame.bat` ouvre la fenêtre du serveur et le script. Laisser les deux ouvertes. Pour relancer seulement le script (nouvelle version), fermer sa fenêtre et relancer le .bat : il ne rouvre pas la fenêtre du serveur si son serveur tourne.
2. Démarrer le serveur (mode FFA). L'hôte rejoint avec `launcher\hunt_sandbox_launcher.exe`, les amis avec leur launcher habituel (rien à télécharger : aucun fichier du jeu n'est modifié).

## Fichiers
- `gungame.js` : tout le mode. Le FFA compte les kills, le script tire la liste, change l'équipement avec `loadout swap`, annonce le gagnant (`message big all`) et finit le match 5 s après avec `match end`. Le jeu montre les scores 10 s puis recharge la carte. `kill_limit` vaut un kill de plus que la victoire : il ne sert que de secours.
- `config.json` : kills pour gagner, durée max du match, délai de respawn, trousse de soin, munitions infinies, entraînement. Recopié dans `launcher\sandbox_data\gamemodes.json` au lancement du script.
- `armes.json` : les armes et outils possibles (ids de `launcher\item_names.md`). Supprimer une ligne = ne plus jamais la tirer. Une seule variante par `famille` et par partie.
- `etat.json` : liste de la partie en cours, écrite par le script (elle survit à une relance).
- `test\test.js` : `node test\test.js`, contre un faux serveur, sans toucher au vrai jeu.

## Entraînement (joueur seul)
Coupé depuis le 23/12 (test fini). Avec `entrainement: true` dans `config.json` et un seul joueur présent, le script pose une cible devant lui et la remplace à chaque kill, qui donne l'arme suivante. Dès qu'un 2e joueur arrive : cible retirée, compteur de cibles à zéro, seuls les kills du FFA comptent. Après la dernière arme, la partie se termine comme une vraie.
- La cible est un chasseur du jeu : `give #1 hunter/hunter_debug_hostile`, retirée par `levelprobe remove <entité>`. `HunterBasic` tout court est invisible chez le joueur (type Player, donc pas de corps sans joueur). Un zombie (`grunt`) marche aussi avec `give`, mais son objet disparaît en mourant.
- Sa mort se lit dans `editor inspect <objet>` : la machine `Server_Health` (2ac2a9ce...) passe de `Life` (fa2300bc...) à `Dead` (52adc39c...). Le FFA ne la compte pas (`ffa scores` ne bouge pas).
- Toutes les classes que `give` accepte sont dans `USER\Game.log`, lignes `[class_registry]`.

## À savoir
- Le launcher GunGame utilise l'installation de base `F:\games\huntModedSwap\sandbox_install`, pas celle du prop hunt.
- `debug: true` dans `launcher\hunt_sandbox_launcher.json` est nécessaire : l'aide du jeu classe `health` et `loadout swap` parmi les commandes de test, refusées sans ce réglage. `hsb_allow_client_debug = 1` laisse alors l'hôte rejoindre son propre serveur.
- Le script ne touche que le serveur démarré par la fenêtre du dossier GunGame (pid lu dans `launcher\hunt_sandbox_server.log`).
- Connecteur hunt-sandbox : `games`, `run`, `inspect`, `where`... marchent sur tout serveur en donnant son `pid`. `server_gui` et `tail_log` visent toujours le launcher du prop hunt.
- Dépôt public `Hontans/gunGame` : `.gitignore` est une liste blanche. Jamais les fichiers du jeu ou du sandbox (exe, dll, journaux), ni d'adresse IP ou de pseudo.
- Équipement gardé au respawn et repris au match suivant (vu dans les journaux du 22/12).
- `loadout swap` montre la nouvelle arme sans la sortir : ni tir ni visée. Le script envoie donc deux fois `signal player #<canal> bafe7cfe-47dd-46b2-952c-e4d0f8a2ff15` (CinematicModeToggle) à 0,4 s d'écart ou plus : le chasseur lâche ses armes, puis les reprend et sort la sienne. Un signal perdu laisse l'arme au sol : le script vérifie et en renvoie un. Outils et explosifs : le joueur les sort avec leur touche.
- Sans effet sur ce blocage : `cl_autoequip`, `respawn ... in place`, `RemovePickup`, les signaux de changement d'arme (machines côté joueur).

## Vérifié sur le vrai serveur (23/12/2026)
Serveur trouvé, première arme donnée à l'arrivée, 50 kills et 120 minutes acceptés, 22 cibles d'entraînement tuées de suite, chacune a donné l'arme suivante en une à deux secondes (armes à feu, mêlée, Bomb Lance, dynamite, Frag Bomb). `match end` recharge la carte, le joueur revient tout seul et reçoit la première arme d'une nouvelle liste.

## Pas encore vérifié en jeu
- L'arme sortie toute seule par le script : la suite de commandes a été essayée à la main sur le vrai serveur (tir réussi), pas encore par le script lui-même.
- Un vrai kill entre deux joueurs, et l'annonce du gagnant à 50 kills suivie de la relance (testée en deux morceaux seulement).
- Entre joueurs, les kills à la dynamite et à la Frag Bomb comptent-ils pour le lanceur (l'entraînement ne le prouve pas) ? Sinon, le joueur reste bloqué sur cette arme : la retirer de `armes.json`.
- Armes de jet : le script les recharge toutes les 10 s (`recharge`), à ajuster. Non incluses, faute de savoir si le kill est compté : feu, poison, pièges, Flare Pistol, abeilles.

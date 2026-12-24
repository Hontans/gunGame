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
- `loadout swap` montre la nouvelle arme sans la sortir : après un kill, le joueur change d'arme à la main avant de tirer. C'est voulu (choix du 24/12), au lieu de la sortie automatique essayée le 23/12 (signal CinematicModeToggle, commit b76dbe8) : ne pas la remettre.
- Munitions : `g_unlimitedAmmo` vaut 0, réglé par le script. À 1 le chargeur ne se vide jamais, à 2 la réserve non plus (lu dans GameHunt.dll) : aucune valeur ne remplit seulement la réserve. Le script le fait toutes les 10 s avec `replenish #<canal> 2be90050-a188-a388-e705-194dad39319b` (resupply_ammo_completely). `restock` remplit aussi le chargeur : gardé pour les armes de jet et les consommables, toutes les 10 s.
- Armes des morts : à sa mort, le joueur reçoit `loadout next` (arme de son niveau à son retour) et l'arme qu'il a lâchée (`ffa dropped`) est retirée avec `levelprobe remove`.

## Vérifié sur le vrai serveur (23/12/2026)
Serveur trouvé, première arme donnée à l'arrivée, 50 kills et 120 minutes acceptés, 22 cibles d'entraînement tuées de suite, chacune a donné l'arme suivante en une à deux secondes (armes à feu, mêlée, Bomb Lance, dynamite, Frag Bomb). `match end` recharge la carte, le joueur revient tout seul et reçoit la première arme d'une nouvelle liste.

## Pas encore vérifié en jeu
- Nouvelles munitions (recharger, réserve qui ne se vide pas) : à confirmer en tirant. Retrait de l'arme d'un mort et retour avec la bonne arme : essayés à la main sur le vrai serveur le 24/12, pas encore par le script.
- L'annonce du gagnant à 50 kills suivie de la relance (testée en deux morceaux seulement). Les vrais kills entre deux joueurs marchent (24/12, 21 kills).
- Entre joueurs, les kills à la dynamite et à la Frag Bomb comptent-ils pour le lanceur (l'entraînement ne le prouve pas) ? Sinon, le joueur reste bloqué sur cette arme : la retirer de `armes.json`.
- Armes de jet et consommables : rechargés toutes les 10 s, à ajuster. Non incluses, faute de savoir si le kill est compté : feu, poison, pièges, Flare Pistol, abeilles.

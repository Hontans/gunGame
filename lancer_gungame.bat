@echo off
rem Gun Game : ouvre la fenetre du serveur du dossier GunGame, puis le script qui change les armes. Laisser les deux ouvertes.
chcp 65001 >nul
title Gun Game (laisser ouvert)
start "" /D "%~dp0launcher" "%~dp0launcher\hunt_sandbox_server.exe"
node "%~dp0gungame.js"
pause

#Requires -Version 5.1
<#
.SYNOPSIS
  Démarre le serveur CaloriesTracker (appelé par la tâche « Calories - Serveur »).
.DESCRIPTION
  Écoute UNIQUEMENT sur 127.0.0.1. Les téléphones passent par `tailscale serve`, qui termine
  le HTTPS et relaie vers la boucle locale : rien n'est exposé au réseau local.
  Données : %LocalAppData%\CaloriesTracker (state.json + snapshots\ : un instantané par jour, 30 gardés).
#>
[CmdletBinding()]
param(
  [string]$ProjectDir,
  [int]$Port = 3005
)

$ErrorActionPreference = "Stop"
# `$PSScriptRoot` est VIDE sous Windows PowerShell 5.1 quand le script est appelé par un
# chemin relatif : on résout le dossier du script explicitement.
if (-not $ProjectDir) {
  $ici = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
  $ProjectDir = Split-Path -Parent $ici
}
Set-Location $ProjectDir

$log = Join-Path $ProjectDir "calories-server.log"
# Node écrit en UTF-8 ; sans ceci, PowerShell 5.1 relit sa sortie en OEM et casse les accents du journal.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
node (Join-Path $ProjectDir "server\src\server.ts") --port $Port 2>&1 | Tee-Object -FilePath $log -Append

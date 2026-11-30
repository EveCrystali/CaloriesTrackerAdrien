#Requires -Version 5.1
<#
.SYNOPSIS
  Installe CaloriesTracker : tâche planifiée du serveur + publication HTTPS via Tailscale.
.DESCRIPTION
  Idempotent : relancer ce script réenregistre la tâche et la publication.
  - Tâche « Calories - Serveur » à l'ouverture de session, sous le compte courant
    (aucun mot de passe stocké ; verrouiller l'écran ne l'arrête pas), relance 3× en cas d'échec,
    et veille toutes les 5 min qui relance le serveur s'il s'est arrêté.
  - Aucun Funnel : rien n'est publié sur Internet.
  - `tailscale serve` : https://<machine>.<tailnet>.ts.net:<HttpsPort> → http://127.0.0.1:<Port>,
    accessible aux seuls appareils du tailnet. Configuration persistante côté Tailscale.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\register-calories-tasks.ps1
#>
[CmdletBinding()]
param(
  [string]$ProjectDir,
  [int]$Port = 3005,
  [int]$HttpsPort = 8447
)

$ErrorActionPreference = "Stop"
$ici = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
if (-not $ProjectDir) { $ProjectDir = Split-Path -Parent $ici }

# --- Tâche du serveur ---
# Déclencheur et principal limités à l'utilisateur courant : aucun droit administrateur requis
# (un déclencheur « à l'ouverture de session de n'importe qui » exigerait une session élevée).
$moi = "$env:USERDOMAIN\$env:USERNAME"
$psExe = (Get-Command powershell.exe).Source
$action = New-ScheduledTaskAction -Execute $psExe `
  -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $ici 'start-calories.ps1')`" -Port $Port" `
  -WorkingDirectory $ProjectDir
$settings = New-ScheduledTaskSettingsSet `
  -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
# Veille toutes les 5 min : si le serveur s'est arrêté (le 2026-11-25, interrompu par un signal
# 0xC000013A, aucune relance pendant ~36 h), la tâche le relance. S'il tourne, IgnoreNew : rien.
# La relance « en cas d'échec » ne couvre pas ce cas (un arrêt n'est pas un échec de démarrage).
$ouverture = New-ScheduledTaskTrigger -AtLogOn -User $moi
$veille = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName "Calories - Serveur" -Force `
  -Description "Serveur CaloriesTracker (suivi calorique personnel) (127.0.0.1:$Port, publié par tailscale serve)." `
  -Action $action -Trigger @($ouverture, $veille) -Settings $settings `
  -Principal (New-ScheduledTaskPrincipal -UserId $moi -LogonType Interactive -RunLevel Limited) | Out-Null
Write-Host "Tâche 'Calories - Serveur' enregistrée."

Start-ScheduledTask -TaskName "Calories - Serveur"
$pret = $false
foreach ($i in 1..30) {
  Start-Sleep -Milliseconds 500
  try { $p = Invoke-RestMethod "http://127.0.0.1:$Port/api/ping" -TimeoutSec 2; if ($p.app -eq 'CaloriesTracker') { $pret = $true; break } } catch { }
}
if (-not $pret) { Write-Host "Le serveur ne répond pas : voir $(Join-Path $ProjectDir 'calories-server.log')" -ForegroundColor Yellow; exit 1 }
Write-Host "Serveur démarré (version $($p.version))."

# --- Publication HTTPS dans le tailnet ---
tailscale serve --bg --https=$HttpsPort "http://127.0.0.1:$Port" | Out-Null
$dns = ((tailscale status --json | ConvertFrom-Json).Self.DNSName).TrimEnd('.')
Write-Host ""
Write-Host "Fait. Adresse à ouvrir sur les téléphones (Tailscale actif) :" -ForegroundColor Cyan
Write-Host "  https://$($dns):$HttpsPort"

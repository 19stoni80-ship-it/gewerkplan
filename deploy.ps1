# Gewerkplan – eine Instanz auf den Server bringen
# Aufruf in PowerShell im Ordner dieser Datei:
#   powershell -ExecutionPolicy Bypass -File .\deploy.ps1 -HostAlias <ssh-eintrag> -Domain <adresse> [-Instance gewerkplan]
# HostAlias ist ein Eintrag aus %USERPROFILE%\.ssh\config. Je Firma ein eigener Name bei -Instance.
param(
  [Parameter(Mandatory)][string]$HostAlias,
  [Parameter(Mandatory)][ValidatePattern('^[a-z0-9.-]+$')][string]$Domain,
  [ValidatePattern('^gewerkplan(-[a-z0-9]+)*$')][string]$Instance = 'gewerkplan'
)
$ErrorActionPreference = 'Stop'
$Remote = "/opt/apps/$Instance"
$Here   = Split-Path -Parent $MyInvocation.MyCommand.Path
function Step($t) { Write-Host "`n=== $t ===" -ForegroundColor Cyan }
function Check($t) { if ($LASTEXITCODE -ne 0) { Write-Host "Abgebrochen: $t" -ForegroundColor Red; exit 1 } }

Step 'Schritt 1: Verbindung zum Server prüfen'
ssh -o BatchMode=yes $HostAlias 'whoami'; Check 'keine Verbindung zum Server'

Step 'Schritt 2: Dateien auf den Server kopieren'
ssh $HostAlias "mkdir -p $Remote"; Check 'Ordner nicht angelegt'
$Tgz = "$env:TEMP\$Instance.tgz"
Push-Location $Here
tar -czf $Tgz site server Dockerfile Caddyfile compose.yml deploy/caddy-add.sh
Pop-Location
Check 'Packen fehlgeschlagen'
scp $Tgz "${HostAlias}:$Remote/app.tgz"; Check 'Kopieren fehlgeschlagen'
Remove-Item $Tgz
ssh $HostAlias "cd $Remote && rm -rf site server && tar -xzf app.tgz && rm app.tgz && sed -i 's/\r$//' deploy/caddy-add.sh && echo INSTANCE=$Instance > .env"; Check 'Auspacken fehlgeschlagen'

Step 'Schritt 3: Container bauen und starten'
ssh $HostAlias "cd $Remote && docker compose up -d --build && docker compose ps"; Check 'Container nicht gestartet'

Step 'Schritt 4: Caddy (HTTPS) einrichten (nur beim ersten Mal)'
ssh $HostAlias "bash $Remote/deploy/caddy-add.sh $Domain $Instance"; Check 'Caddy nicht eingerichtet'

Step 'Schritt 5: Prüfen'
ssh $HostAlias "cd $Remote && docker compose logs --tail 20"
Write-Host "`nFirmen verwalten: https://$Domain/betreiber.html (bei einem leeren Server steht der Code dafür oben im Protokoll)"
Write-Host "HTTPS-Test (klappt erst, wenn der DNS-Eintrag für $Domain gesetzt ist):"
curl.exe -sI "https://$Domain" | Select-Object -First 5
Write-Host "`nFertig: https://$Domain" -ForegroundColor Green

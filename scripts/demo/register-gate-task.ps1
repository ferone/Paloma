# Register the logon task that runs the demo gate (scripts/demo/proxy.ts) — see docs/DEMO.md.
#   PalomaDemoGate — Basic auth on 127.0.0.1:3200 in front of the dev app (Vite 127.0.0.1:5173)
# The Cloudflare tunnel connector (CommodityTunnel, from the CommodityFutures repo) maps the public
# hostname to http://127.0.0.1:3200. The dev app itself is whatever `npm run dev` is running.
#
#   pwsh -File scripts/demo/register-gate-task.ps1 -Start     # register and start now
#   pwsh -File scripts/demo/register-gate-task.ps1 -Remove    # stop and unregister (end of the demo)
#
# Credentials are read from a file outside the repo (one line, user:password, never committed):
#   %USERPROFILE%\.cloudflared\paloma-demo.auth
param(
  [switch]$Start,
  [switch]$Remove,
  [int]$Port = 3200
)

if ($PSVersionTable.PSVersion.Major -lt 7) { Write-Error "Run this from pwsh 7"; exit 1 }

$Name = "PalomaDemoGate"
if ($Remove) {
  Stop-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue
  # Stopping the task ends pwsh but not the node it started: end the gate by its port.
  Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
  Unregister-ScheduledTask -TaskName $Name -Confirm:$false -ErrorAction SilentlyContinue
  Write-Output "Removed $Name (also delete the public hostname in the Cloudflare dashboard)"
  exit 0
}

$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$pwsh = Join-Path $PSHOME "pwsh.exe"
$user = "$env:USERDOMAIN\$env:USERNAME"
$authFile = Join-Path $env:USERPROFILE ".cloudflared\paloma-demo.auth"
$tsx = Join-Path $Root "node_modules\.bin\tsx.cmd"
$logs = Join-Path $Root "data\logs"

if (-not (Test-Path $authFile)) { Write-Error "Credentials file missing: $authFile (one line: user:password)"; exit 1 }
if (-not (Test-Path $tsx)) { Write-Error "tsx not installed: run npm install"; exit 1 }

$cmd = "Set-Location '$Root'; `$env:DEMO_PROXY_PORT='$Port'; `$env:DEMO_BASIC_AUTH = (Get-Content '$authFile' -Raw).Trim(); & '$tsx' scripts/demo/proxy.ts *>> '$logs\demo-gate.log'"

New-Item -ItemType Directory -Force $logs | Out-Null
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
$action = New-ScheduledTaskAction -Execute $pwsh -Argument "-NoProfile -WindowStyle Hidden -Command `"$cmd`"" -WorkingDirectory $Root
Register-ScheduledTask -TaskName $Name -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
if ($Start) { Start-ScheduledTask -TaskName $Name }
Write-Output "Registered $Name : state $((Get-ScheduledTask -TaskName $Name).State)"

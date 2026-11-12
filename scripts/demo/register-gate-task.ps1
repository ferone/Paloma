# Register the logon task that runs the online demo stack — see docs/DEMO.md.
#   PalomaDemo — three processes from THIS working tree, so every code change reaches the guest:
#     api   tsx watch server/index.ts on 127.0.0.1:3010, DB_PATH=data/demo.db (the full seeded demo data), SCHEDULER=0
#     web   Vite dev on 127.0.0.1:5180, proxying /api to 3010
#     gate  Basic auth on 127.0.0.1:3200 (scripts/demo/proxy.ts) in front of the Vite on 5180
# The Cloudflare tunnel connector (CommodityTunnel, from the CommodityFutures repo) maps com.ikutu.app
# to http://127.0.0.1:3200. Your own `npm run dev` (5173 → 3001) is untouched.
#
#   pwsh -File scripts/demo/register-gate-task.ps1 -Start     # register and start now
#   pwsh -File scripts/demo/register-gate-task.ps1 -Restart   # stop the stack and start it again
#   pwsh -File scripts/demo/register-gate-task.ps1 -Remove    # stop and unregister (end of the demo)
#
# Credentials are read from a file outside the repo (one line, user:password, never committed):
#   %USERPROFILE%\.cloudflared\paloma-demo.auth
param(
  [switch]$Start,
  [switch]$Restart,
  [switch]$Remove,
  [int]$GatePort = 3200,
  [int]$WebPort = 5180,
  [int]$ApiPort = 3010,
  [string]$DbPath = "data/demo.db"
)

if ($PSVersionTable.PSVersion.Major -lt 7) { Write-Error "Run this from pwsh 7"; exit 1 }

$Name = "PalomaDemo"
$Legacy = "PalomaDemoGate" # the first version ran the gate alone

function Stop-Stack {
  foreach ($n in @($Name, $Legacy)) { Stop-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue }
  # Stopping the task ends pwsh, not the node processes it started: end each by its port, whole tree.
  foreach ($p in @($GatePort, $WebPort, $ApiPort)) {
    Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue |
      Select-Object -ExpandProperty OwningProcess -Unique |
      ForEach-Object { & taskkill /PID $_ /T /F 2>&1 | Out-Null }
  }
}

if ($Remove) {
  Stop-Stack
  foreach ($n in @($Name, $Legacy)) { Unregister-ScheduledTask -TaskName $n -Confirm:$false -ErrorAction SilentlyContinue }
  Write-Output "Removed $Name (also remove the com.ikutu.app tunnel route and DNS record)"
  exit 0
}
if ($Restart) {
  Stop-Stack
  Start-ScheduledTask -TaskName $Name
  Write-Output "Restarted $Name"
  exit 0
}

$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$pwsh = Join-Path $PSHOME "pwsh.exe"
$user = "$env:USERDOMAIN\$env:USERNAME"
$authFile = Join-Path $env:USERPROFILE ".cloudflared\paloma-demo.auth"
$bin = Join-Path $Root "node_modules\.bin"
$logs = Join-Path $Root "data\logs"

if (-not (Test-Path $authFile)) { Write-Error "Credentials file missing: $authFile (one line: user:password)"; exit 1 }
if (-not (Test-Path (Join-Path $bin "concurrently.cmd"))) { Write-Error "Dependencies missing: run npm install"; exit 1 }
if (-not (Test-Path (Join-Path $Root $DbPath))) { Write-Error "Demo database missing: $DbPath"; exit 1 }

# Environment for all three (PORT/API_PORT beat the PORT in .env: dotenv never overrides a set variable).
# Only the gate reads the password (DEMO_AUTH_FILE); DEMO_BASIC_AUTH must stay unset, or the API runs its own check.
# node_modules\.bin goes on PATH as npm scripts would put it (a scheduled task has no npm around it).
$envs = "`$env:PATH = '$bin;' + `$env:PATH; `$env:DB_PATH='$DbPath';`$env:SCHEDULER='0'; `$env:PORT='$ApiPort'; `$env:API_PORT='$ApiPort'; " +
  "`$env:DEMO_PROXY_PORT='$GatePort'; `$env:DEMO_TARGET_PORT='$WebPort'; " +
  "`$env:DEMO_AUTH_FILE='$authFile'; Remove-Item Env:DEMO_BASIC_AUTH -ErrorAction SilentlyContinue"
$stack = "& '$bin\concurrently.cmd' -n api,web,gate " +
  "'tsx watch server/index.ts' 'vite --port $WebPort --strictPort' 'tsx scripts/demo/proxy.ts'"
$cmd = "Set-Location '$Root'; $envs; $stack *>> '$logs\demo-stack.log'"

New-Item -ItemType Directory -Force $logs | Out-Null
Stop-Stack
Unregister-ScheduledTask -TaskName $Legacy -Confirm:$false -ErrorAction SilentlyContinue
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
$action = New-ScheduledTaskAction -Execute $pwsh -Argument "-NoProfile -WindowStyle Hidden -Command `"$cmd`"" -WorkingDirectory $Root
Register-ScheduledTask -TaskName $Name -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
if ($Start) { Start-ScheduledTask -TaskName $Name }
Write-Output "Registered $Name : state $((Get-ScheduledTask -TaskName $Name).State)"

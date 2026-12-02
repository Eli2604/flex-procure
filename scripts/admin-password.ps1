# Copy the FleX Procure admin password from the NAS to the clipboard — never shown,
# never written to disk on this PC. The NAS address, user and key come from the
# gitignored .deploy.env at the repo root (QNAP_HOST=user@ip, SSH_KEY=...).
#
#   powershell -File scripts/admin-password.ps1
#   powershell -File scripts/admin-password.ps1 -Name PROCURE_API_TOKEN   # the MCP/tool token instead
param([string]$Name = 'PROCURE_ADMIN_PASSWORD')

$ErrorActionPreference = 'Stop'
if ($Name -notmatch '^[A-Z][A-Z0-9_]+$') { throw "Not a setting name: $Name" }
$root = Split-Path -Parent $PSScriptRoot
$cfg = @{}
Get-Content (Join-Path $root '.deploy.env') | Where-Object { $_ -match '^\s*([A-Z_]+)=(.*)$' } |
  ForEach-Object { $cfg[$Matches[1]] = $Matches[2].Trim('"').Replace('$HOME', $HOME) }
if (-not $cfg.QNAP_HOST) { throw 'QNAP_HOST missing in .deploy.env' }
$key = if ($cfg.SSH_KEY) { $cfg.SSH_KEY } else { Join-Path $HOME '.ssh/id_ed25519' }

$value = ssh -i $key -o BatchMode=yes -o ConnectTimeout=10 $cfg.QNAP_HOST "grep '^$Name=' /share/Container/flex-procure/.env | cut -d= -f2-"
if ($LASTEXITCODE -ne 0 -or -not $value) { throw "Could not read $Name from the NAS (on the NAS network? key loaded?)" }
Set-Clipboard -Value ($value | Select-Object -First 1)
Write-Host "$Name copied to the clipboard ($($value.Length) characters). It is not shown or stored here."
Write-Host 'Tip: clear it afterwards with  Set-Clipboard -Value $null'

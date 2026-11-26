<#
Narrow Windows Firewall access for Forma Studio in the home network.
Run in PowerShell "as Administrator" from the FormaStudio folder:

  powershell -ExecutionPolicy Bypass -File scripts\lan_firewall.ps1 -Port 8000
      Adds ONE inbound rule: TCP <Port>, Private profile only, local subnet only,
      only for the Python interpreter that runs the site.

  ... -SetPrivate              also mark the current home network (Ethernet) as Private.
                               Without it the rule does nothing while the network is Public.
  ... -DisableBroadPythonRule  also DISABLE (not delete) the old "python.exe" allow rules
                               for the Public profile (any port, any address).
                               Undo: Enable-NetFirewallRule -DisplayName python.exe
  ... -Remove                  delete the Forma Studio rule again.

The firewall itself stays on. Nothing is changed on the router.
#>
param(
    [int]$Port = 8000,
    [switch]$SetPrivate,
    [switch]$DisableBroadPythonRule,
    [switch]$Remove
)
$ErrorActionPreference = 'Stop'
$name = "Forma Studio LAN (TCP $Port)"

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Run this script in PowerShell opened "as Administrator".' }

if ($Remove) {
    Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    Write-Host "Removed: $name"
    return
}

# The venv's python.exe starts the base interpreter; that process owns the socket.
$cfg = Join-Path $PSScriptRoot '..\.venv\pyvenv.cfg'
$exe = (Get-Content $cfg | Where-Object { $_ -like 'executable*' }) -replace '^executable\s*=\s*', ''
if (-not (Test-Path $exe)) { throw "Python not found: $exe" }

if ($SetPrivate) {
    $iface = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } |
        Select-Object -First 1).InterfaceAlias
    Set-NetConnectionProfile -InterfaceAlias $iface -NetworkCategory Private
    Write-Host "Network on '$iface' is now Private"
}

Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $name -Description 'Forma Studio demo for phones in the home network' `
    -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port `
    -Profile Private -RemoteAddress LocalSubnet -Program $exe | Out-Null
Write-Host "Added: $name (Private profile, LocalSubnet, $exe)"

if ($DisableBroadPythonRule) {
    Get-NetFirewallApplicationFilter | Where-Object { $_.Program -eq $exe } | Get-NetFirewallRule |
        Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Allow' -and $_.DisplayName -ne $name } |
        ForEach-Object { Disable-NetFirewallRule -Name $_.Name; Write-Host "Disabled broad rule: $($_.DisplayName) [$($_.Profile)]" }
}

Get-NetConnectionProfile | ForEach-Object { Write-Host "Network '$($_.Name)' on $($_.InterfaceAlias): $($_.NetworkCategory)" }

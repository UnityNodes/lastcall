# Deploy a Gno package/realm to the Onyx testnet.
# Usage:
#   .\scripts\deploy.ps1 -PkgPath "gno.land/r/<addr>/oracle" -PkgDir ".\gno\r\oracle"
# Feeds the keybase password from .gnokey.pass via stdin redirect (the only
# method that works reliably with gnokey's prompt on Windows).

param(
  [Parameter(Mandatory = $true)][string]$PkgPath,
  [Parameter(Mandatory = $true)][string]$PkgDir,
  [string]$Key = "deskdev",
  [int]$GasWanted = 20000000,
  [string]$GasFee = "1000000ugnot"
)

$ErrorActionPreference = "Stop"
$root   = Split-Path $PSScriptRoot -Parent
$gnokey = "D:\dev\go\bin\gnokey.exe"
$gkhome = Join-Path $root ".gnokey"
$remote = "https://rpc.onyx.testnets.gno.land:443"
$chain  = "onyx-1"

$PkgDir = (Resolve-Path $PkgDir).Path
$pass = [IO.File]::ReadAllText((Join-Path $root ".gnokey.pass")).Trim()
$feed = Join-Path $env:TEMP ("gnofeed_" + [guid]::NewGuid().ToString("N") + ".txt")
[IO.File]::WriteAllText($feed, "$pass`r`n")

try {
  $argList = @(
    'maketx', 'addpkg',
    '-insecure-password-stdin',
    '-pkgpath', $PkgPath,
    '-pkgdir', $PkgDir,
    '-gas-fee', $GasFee,
    '-gas-wanted', "$GasWanted",
    '-broadcast',
    '-chainid', $chain,
    '-remote', $remote,
    '-home', $gkhome,
    $Key
  )
  $quoted = $argList | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }
  $cmd = '"' + $gnokey + '" ' + ($quoted -join ' ') + ' < "' + $feed + '" 2>&1'
  Write-Host ">> $cmd"
  cmd /c $cmd
}
finally {
  Remove-Item $feed -Force -ErrorAction SilentlyContinue
}

# Call a realm function on Onyx (maketx call), feeding the key password via stdin.
# Usage:
#   .\scripts\call.ps1 -PkgPath "gno.land/r/<addr>/oracle" -Func SetPrice -CallArgs @("NVDA","190420000","1764412345")

param(
  [Parameter(Mandatory = $true)][string]$PkgPath,
  [Parameter(Mandatory = $true)][string]$Func,
  [string[]]$CallArgs = @(),
  [string]$Key = "deskdev",
  [int]$GasWanted = 20000000,
  [string]$GasFee = "1000000ugnot"
)

$ErrorActionPreference = "Stop"
$root   = Split-Path $PSScriptRoot -Parent
$gnokey = "D:\dev\go\bin\gnokey.exe"
$gkhome = Join-Path $root ".gnokey"
$pass = [IO.File]::ReadAllText((Join-Path $root ".gnokey.pass")).Trim()
$feed = Join-Path $env:TEMP ("gnofeed_" + [guid]::NewGuid().ToString("N") + ".txt")
[IO.File]::WriteAllText($feed, "$pass`r`n")

try {
  $argList = @('maketx', 'call', '-insecure-password-stdin', '-pkgpath', $PkgPath, '-func', $Func)
  foreach ($a in $CallArgs) { $argList += '-args'; $argList += $a }
  $argList += @(
    '-gas-fee', $GasFee, '-gas-wanted', "$GasWanted", '-broadcast',
    '-chainid', 'onyx-1', '-remote', 'https://rpc.onyx.testnets.gno.land:443',
    '-home', $gkhome, $Key
  )
  $quoted = $argList | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }
  $cmd = '"' + $gnokey + '" ' + ($quoted -join ' ') + ' < "' + $feed + '" 2>&1'
  cmd /c $cmd
}
finally {
  Remove-Item $feed -Force -ErrorAction SilentlyContinue
}

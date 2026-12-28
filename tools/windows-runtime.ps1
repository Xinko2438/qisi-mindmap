# Optional first-run bootstrap for a source ZIP without Node.js.
$ErrorActionPreference = 'Stop'
if (-not [Environment]::Is64BitOperatingSystem) {throw 'This package requires Windows x64.'}
$runtime = Join-Path (Split-Path -Parent $PSScriptRoot) 'runtime'
[void][IO.Directory]::CreateDirectory($runtime)
$version = 'v24.22.3'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
function Get-VerifiedFile([string]$Name, [string]$Url, [string]$Digest) {
    $dest = Join-Path $runtime $Name
    if (Test-Path -LiteralPath $dest) {
        if ((Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash -ne $Digest) {
            throw "Unexpected existing file: $Name"
        }
        return
    }
    $tmp = Join-Path $runtime ([guid]::NewGuid().ToString() + '.part')
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $tmp -TimeoutSec 180
        if ((Get-FileHash -LiteralPath $tmp -Algorithm SHA256).Hash -ne $Digest) {
            throw "Integrity check failed: $Name"
        }
        [IO.File]::Move($tmp, $dest)
    } finally {
        if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force }
    }
}
Get-VerifiedFile 'NODE-LICENSE.txt' "https://raw.githubusercontent.com/nodejs/node/$version/LICENSE" '5888dbb9a1d2b18f2c3e6c5f6af1b39de658372b402a0577b002777f14c62ace'
Get-VerifiedFile 'node.exe' "https://nodejs.org/download/release/$version/win-x64/node.exe" '86fc4785327db5f5c7558dc6156c543b433c313e813a222e088086222ab4afa6'

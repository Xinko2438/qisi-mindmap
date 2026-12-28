# Build a portable ZIP from explicit inputs only. Keep user libraries out.
[CmdletBinding()]
param([string]$OutputFile = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $OutputFile) {
    $dist = Join-Path $root 'dist'
    [void][IO.Directory]::CreateDirectory($dist)
    $OutputFile = Join-Path $dist 'Qisi-Windows-x64.zip'
}
$OutputFile = [IO.Path]::GetFullPath($OutputFile)
if (Test-Path -LiteralPath $OutputFile) {throw "Output already exists: $OutputFile"}
& (Join-Path $PSScriptRoot 'windows-runtime.ps1')
$inputs = @(
    'qisi.html', 'Start-Qisi.cmd', 'README.md', 'LICENSE', 'package.json',
    'local/start.mjs', 'local/server.mjs', 'local/library.mjs', 'local/bridge.js', 'local/model.cjs',
    'local/updates.mjs', 'local/update-format.mjs', 'local/update-ui.js',
    'src/core.js', 'src/relations-core.js', 'src/content-core.js', 'src/inline-core.js', 'src/visual-core.js',
    'src/graphics.js', 'src/preview-core.js', 'v2/editor-tools-core.js', 'v2/media-core.js',
    'v2/web-experience/text-model/rich-text-core.js',
    'runtime/node.exe', 'runtime/NODE-LICENSE.txt', 'tools/windows-runtime.ps1'
)
$manifest = @{}
foreach ($entry in Get-Content -LiteralPath (Join-Path $root 'FILES.sha256') -Encoding UTF8) {
    if ($entry -match '^([0-9a-f]{64})  (.+)$') { $manifest[$Matches[2]] = $Matches[1] }
}
foreach ($name in $inputs) {
    $inputFile = Join-Path $root $name
    if (-not (Test-Path -LiteralPath $inputFile -PathType Leaf)) {throw "Missing $name"}
    if (-not $name.StartsWith('runtime/') -and (Get-FileHash -LiteralPath $inputFile -Algorithm SHA256).Hash -ne $manifest[$name]) {
        throw "Source differs from FILES.sha256: $name"
    }
}
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::Open($OutputFile,[IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($name in $inputs) {
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $root $name), "Qisi/$name")
    }
} finally { $archive.Dispose() }
Get-FileHash -LiteralPath $OutputFile -Algorithm SHA256 | Format-List Hash,Path

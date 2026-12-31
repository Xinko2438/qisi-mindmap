# Build a portable ZIP from explicit inputs only. Keep user libraries out.
[CmdletBinding()]
param([string]$OutputFile = '',[string]$SdkArchive='')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $OutputFile) {
    $dist = Join-Path $root 'dist'
    [void][IO.Directory]::CreateDirectory($dist)
    $OutputFile = Join-Path $dist ('Qisi-Windows-x64-' + (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version + '.zip')
}
$OutputFile = [IO.Path]::GetFullPath($OutputFile)
if (Test-Path -LiteralPath $OutputFile) {throw "Output already exists: $OutputFile"}
& (Join-Path $PSScriptRoot 'windows-runtime.ps1')
& (Join-Path $PSScriptRoot 'build-desktop.ps1') -SdkArchive $SdkArchive
$inputs = @(
    'runtime/Qisi.exe','runtime/Microsoft.Web.WebView2.Core.dll','runtime/Microsoft.Web.WebView2.WinForms.dll',
    'runtime/WebView2Loader.dll','runtime/WebView2-LICENSE.txt','runtime/WebView2-NOTICE.txt','windows/qisi.ico',
    'qisi.html', 'Start-Qisi.cmd', 'README.md', 'LICENSE', 'package.json',
    'Restore-Qisi.cmd', 'tools/migrate-library.mjs',
    'local/start.mjs', 'local/server.mjs', 'local/library.mjs', 'local/bridge.js', 'local/model.cjs', 'local/scope.mjs', 'local/transport.js', 'local/compat.mjs', 'local/recover-catalog.mjs',
    'local/mcp/control.mjs', 'local/mcp/stdio.mjs', 'local/mcp/ui.js', 'docs/phase-2-recovery.md', 'docs/mcp-local.md',
    'local/updates.mjs', 'local/update-format.mjs', 'local/update-ui.js',
    'src/core.js', 'src/relations-core.js', 'src/content-core.js', 'src/inline-core.js', 'src/visual-core.js', 'v2/level-styles-core.js',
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
        $target=$name
        if($name -eq 'runtime/Qisi.exe') {$target=([string][char]0x6816)+[char]0x601d+'.exe'}
        elseif ($name -match '\.dll$|^windows/qisi\.ico$') {$target=Split-Path -Leaf $name}
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $root $name), "Qisi/$target")
    }
} finally { $archive.Dispose() }
Get-FileHash -LiteralPath $OutputFile -Algorithm SHA256 | Format-List Hash,Path

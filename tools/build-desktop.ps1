[CmdletBinding()]
param([string]$SdkArchive='')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$dir=Join-Path $root 'runtime'
[void][IO.Directory]::CreateDirectory($dir)
$version='1.0.4370.26'
if (!$SdkArchive) {
    $SdkArchive=Join-Path $dir 'webview2.zip'
    if (!(Test-Path -LiteralPath $SdkArchive)) {
        $ProgressPreference='SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $SdkArchive
    }
}
if ((Get-FileHash -LiteralPath $SdkArchive).Hash -ne '1C0DACAC84B70109B3FD42F90C53A0BA942ABC3A87590D7A4E0CCD86E4A06CF4') {throw 'Invalid WebView2 SDK archive'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive=[IO.Compression.ZipFile]::OpenRead($SdkArchive)
try {
    foreach ($item in @('lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll','runtimes/win-x64/native/WebView2Loader.dll','LICENSE.txt','NOTICE.txt')) {
        $name=Split-Path -Leaf $item
        if ($name.EndsWith('.txt')) {$name='WebView2-'+$name}
        [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry($item),(Join-Path $dir $name),$true)
    }
} finally {$archive.Dispose()}
$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /target:winexe /platform:x64 /optimize+ /utf8output /codepage:65001 "/win32icon:$root\windows\qisi.ico" "/win32manifest:$root\windows\app.manifest" "/out:$dir\Qisi.exe" "/r:$dir\Microsoft.Web.WebView2.Core.dll" "/r:$dir\Microsoft.Web.WebView2.WinForms.dll" /r:System.Web.Extensions.dll /r:Microsoft.CSharp.dll "/resource:$root\windows\Transfer.js,Transfer.js" "$root\windows\Program.cs" "$root\windows\DesktopContext.cs"
if($LASTEXITCODE){throw 'Desktop build failed'}

$ErrorActionPreference = 'Stop'

$RootDir = Split-Path -Parent $PSScriptRoot
$ManifestPath = Join-Path $RootDir 'manifest.json'
if (-not (Test-Path $ManifestPath)) {
    throw "manifest.json not found at $ManifestPath"
}

$Manifest = Get-Content -Path $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$Version = $Manifest.version
if ([string]::IsNullOrWhiteSpace($Version)) {
    throw 'Failed to read version from manifest.json'
}

$IncludeFiles = @(
    'manifest.json',
    'popup.html',
    'options.html',
    'offscreen.html'
)
$IncludeDirs = @(
    'css',
    'img',
    'js',
    'sound'
)

$DistDir = Join-Path $RootDir 'dist'
New-Item -ItemType Directory -Path $DistDir -Force | Out-Null

$ZipPath = Join-Path $DistDir "uniboxj-$Version.zip"
if (Test-Path $ZipPath) {
    Remove-Item -Path $ZipPath -Force
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$FileList = New-Object System.Collections.Generic.List[string]

foreach ($rel in $IncludeFiles) {
    $full = Join-Path $RootDir $rel
    if (-not (Test-Path $full -PathType Leaf)) {
        throw "Required file missing: $rel"
    }
    $FileList.Add($full)
}

foreach ($dir in $IncludeDirs) {
    $fullDir = Join-Path $RootDir $dir
    if (-not (Test-Path $fullDir -PathType Container)) {
        throw "Required directory missing: $dir"
    }
    Get-ChildItem -Path $fullDir -File -Recurse | ForEach-Object {
        $FileList.Add($_.FullName)
    }
}

$RootPrefix = $RootDir.TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
$Zip = [System.IO.Compression.ZipFile]::Open($ZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($fullPath in $FileList) {
        if (-not $fullPath.StartsWith($RootPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
            throw "Unexpected file path: $fullPath"
        }
        $entryName = $fullPath.Substring($RootPrefix.Length).Replace('\', '/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $Zip,
            $fullPath,
            $entryName,
            [System.IO.Compression.CompressionLevel]::Optimal
        ) | Out-Null
    }
} finally {
    $Zip.Dispose()
}

$SizeKb = [Math]::Round((Get-Item $ZipPath).Length / 1KB, 1)
Write-Host "Built: $ZipPath ($SizeKb KB, $($FileList.Count) files)" -ForegroundColor Green
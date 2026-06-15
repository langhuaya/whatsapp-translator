$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $root 'manifest.json'
$manifest = Get-Content -Raw -Encoding UTF8 $manifestPath | ConvertFrom-Json
$version = $manifest.version

$distDir = Join-Path $root 'dist'
$stageDir = Join-Path $distDir 'whatsapp-translator'
$zipPath = Join-Path $distDir "whatsapp-translator-v$version.zip"

if (Test-Path $stageDir) {
  Remove-Item -LiteralPath $stageDir -Recurse -Force
}
New-Item -ItemType Directory -Path $stageDir | Out-Null

$items = @(
  'manifest.json',
  'background.js',
  'content.js',
  'content.css',
  'icons',
  'popup',
  'lib'
)

foreach ($item in $items) {
  $source = Join-Path $root $item
  $target = Join-Path $stageDir $item
  Copy-Item -LiteralPath $source -Destination $target -Recurse
}

if (Test-Path $zipPath) {
  Remove-Item -LiteralPath $zipPath -Force
}
Compress-Archive -Path (Join-Path $stageDir '*') -DestinationPath $zipPath -Force

Write-Host "Created $zipPath"

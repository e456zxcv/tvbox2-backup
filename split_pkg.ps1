param([string]$Zip)

# 把整包 zip 切成 <50MB 的分片放进 pkg\，并写 pack.json
# 原因：单个 zip 113MB 超过 GitHub 仓库 100MB 单文件上限，也超过浏览器上传的 64MB 限制
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$pkgDir = Join-Path $root 'pkg'

if (-not $Zip) {
  $cand = Get-ChildItem $root -Filter 'TVBox2-*.zip' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $cand) { throw '找不到 TVBox2-*.zip，请先运行 pack.ps1' }
  $Zip = $cand.FullName
}
if (-not (Test-Path -LiteralPath $Zip)) { throw "文件不存在：$Zip" }

$ver = [regex]::Match((Split-Path -Leaf $Zip), 'TVBox2-(.+)\.zip').Groups[1].Value
$zipName = Split-Path -Leaf $Zip
$chunk = 50MB

if (-not (Test-Path $pkgDir)) { New-Item -ItemType Directory -Path $pkgDir | Out-Null }
Get-ChildItem $pkgDir -File | Remove-Item -Force

$sha = (Get-FileHash -LiteralPath $Zip -Algorithm SHA256).Hash.ToLower()
$size = (Get-Item -LiteralPath $Zip).Length
$fs = [System.IO.File]::OpenRead($Zip)
$parts = @()
try {
  $buf = New-Object byte[] (1MB)
  $i = 1
  while ($fs.Position -lt $fs.Length) {
    $name = '{0}.part{1:d2}' -f $zipName, $i
    $outPath = Join-Path $pkgDir $name
    $out = [System.IO.File]::Create($outPath)
    $written = 0
    try {
      while ($written -lt $chunk -and $fs.Position -lt $fs.Length) {
        $want = [Math]::Min($buf.Length, [Math]::Min($chunk - $written, $fs.Length - $fs.Position))
        $n = $fs.Read($buf, 0, $want)
        if ($n -le 0) { break }
        $out.Write($buf, 0, $n)
        $written += $n
      }
    } finally { $out.Close() }
    $parts += $name
    $i++
  }
} finally { $fs.Close() }

$meta = [ordered]@{
  version = $ver
  name    = $zipName
  size    = $size
  sha256  = $sha
  parts   = $parts
  built   = (Get-Date -Format 'yyyy-MM-dd HH:mm')
}
$meta | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $pkgDir 'pack.json') -Encoding utf8

$total = [math]::Round(((Get-ChildItem $pkgDir -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host ("分片完成：{0} 片，共 {1} MB，版本 {2}" -f $parts.Count, $total, $ver)
$parts | ForEach-Object { Write-Host ("  " + $_) }
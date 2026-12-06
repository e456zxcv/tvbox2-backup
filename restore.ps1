# 新机器恢复脚本（Windows PowerShell 5.1 可用）
# 作用：从 GitHub 仓库拉取切片的整包，合并、校验、解压到当前文件夹
# 用法：右键「使用 PowerShell 运行」，或在 PowerShell 里执行  .\restore.ps1
$ErrorActionPreference = 'Stop'

$repo   = 'e456zxcv/tvbox2-backup'
$branch = 'main'
$raw    = "https://ghfast.top/https://raw.githubusercontent.com/$repo/$branch/pkg"
$stamp  = (Get-Date).Ticks
$tmp    = Join-Path $PSScriptRoot '_pack'
$dest   = Join-Path $PSScriptRoot 'TVBox 2'

if (-not (Test-Path -LiteralPath $tmp)) { New-Item -ItemType Directory -Path $tmp -Force | Out-Null }

Write-Host '读取 pack.json ...'
$meta = Invoke-RestMethod -Uri "$raw/pack.json?t=$stamp" -UseBasicParsing
Write-Host ("版本 {0}，{1} 片，共 {2} MB" -f $meta.version, $meta.parts.Count, [math]::Round($meta.size / 1MB, 1))

$i = 0
foreach ($p in $meta.parts) {
  $i++
  $out = Join-Path $tmp $p
  Write-Host ("下载第 {0}/{1} 片：{2}" -f $i, $meta.parts.Count, $p)
  Invoke-WebRequest -Uri "$raw/$p`?t=$stamp" -OutFile $out -UseBasicParsing
}

Write-Host '合并分片 ...'
$zip = Join-Path $tmp $meta.name
$fs = [System.IO.File]::Create($zip)
try {
  foreach ($p in $meta.parts) {
    $bytes = [System.IO.File]::ReadAllBytes((Join-Path $tmp $p))
    $fs.Write($bytes, 0, $bytes.Length)
  }
} finally { $fs.Close() }

$sha = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLower()
if ($sha -ne $meta.sha256.ToLower()) { throw "校验失败：$sha 与 pack.json 不一致，请重跑一次" }
Write-Host '校验通过，开始解压（约 270MB，需要一两分钟）...'

if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
Expand-Archive -LiteralPath $zip -DestinationPath $dest -Force
Remove-Item -LiteralPath $tmp -Recurse -Force

Write-Host ''
Write-Host "完成。程序在：$dest"
Write-Host '双击里面的 install.bat 可以安装到本机并创建桌面快捷方式；也可以直接运行 TVBox 2.exe。'
Write-Host '如果装到新机器后想恢复收藏和播放进度，需要自己备份过 data 目录才行。'
Start-Process explorer.exe $dest
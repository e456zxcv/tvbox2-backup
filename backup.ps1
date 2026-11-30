# 生成 TVBox 2 备份包（源码 + 配置 + 恢复说明），输出到本目录
# 用法：右键「使用 PowerShell 运行」，或 pwsh -File backup.ps1
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$date = Get-Date -Format 'yyyyMMdd'
$stage = Join-Path $env:TEMP "tvbox2-pack-$date"
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage -Force | Out-Null

Copy-Item -LiteralPath (Join-Path $root 'src') -Destination $stage -Recurse
foreach ($f in 'package.json', 'package-lock.json', '.gitignore', '恢复步骤.md') {
    $p = Join-Path $root $f
    if (Test-Path -LiteralPath $p) { Copy-Item -LiteralPath $p -Destination $stage }
}
$cfg = 'G:\0\TVBox 2\data\config.json'
if (Test-Path -LiteralPath $cfg) {
    New-Item -ItemType Directory -Path (Join-Path $stage 'data') -Force | Out-Null
    Copy-Item -LiteralPath $cfg -Destination (Join-Path $stage 'data\config.json')
}

$out = Join-Path $root "tvbox2-backup-$date.zip"
if (Test-Path -LiteralPath $out) { Remove-Item -LiteralPath $out -Force }
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $out -CompressionLevel Optimal

Write-Host ("备份包已生成：" + $out)
Write-Host ("大小：" + [math]::Round((Get-Item -LiteralPath $out).Length / 1KB, 1) + " KB")
Write-Host "上传到 https://github.com/e456zxcv/tvbox2-backup/upload/main 即可（Add file → Upload files）"

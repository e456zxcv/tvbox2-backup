param([switch]$NoZip, [switch]$CleanOld)

# 打整包：Electron 运行时 + resources\app（package.json + src），输出 dist\TVBox2 与 zip
$ErrorActionPreference = 'Stop'
$root = 'G:\0\TVBox2-dev'
$dist = Join-Path $root 'dist\TVBox2'
$el   = Join-Path $root 'node_modules\electron\dist'

if (-not (Test-Path $el)) { throw "找不到 Electron 运行时：$el" }

Write-Host '清理旧产物…'
if (Test-Path (Join-Path $root 'dist')) { Remove-Item (Join-Path $root 'dist') -Recurse -Force }
New-Item -ItemType Directory -Path $dist -Force | Out-Null

Write-Host '复制 Electron 运行时…'
$rc = Join-Path $env:SystemRoot 'System32\robocopy.exe'
if (-not (Test-Path $rc)) { $rc = 'robocopy' }
& $rc $el $dist /E /NFL /NDL /NJH /NJS /XD data /XF debug.log | Out-Null
if ($LASTEXITCODE -le 7) { $global:LASTEXITCODE = 0 }

Write-Host '写入 app…'
$app = Join-Path $dist 'resources\app'
Remove-Item $app -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $app -Force | Out-Null
Copy-Item (Join-Path $root 'src') $app -Recurse -Force
# 包内绝不能带本机站点列表，否则等于把片源又发出去
Remove-Item (Join-Path $app 'src\sites.local.json') -Force -ErrorAction SilentlyContinue

# 内置加速内核：放在 exe 同级 core\mihomo.exe，主进程按 exeDir\core 找
$coreSrc = Join-Path $root 'core\mihomo.exe'
if (Test-Path $coreSrc) {
  Write-Host '复制内置内核…'
  New-Item -ItemType Directory -Path (Join-Path $dist 'core') -Force | Out-Null
  Copy-Item $coreSrc (Join-Path $dist 'core\mihomo.exe') -Force
} else {
  Write-Host '警告：core\mihomo.exe 不存在，安装包将没有内置加速'
}
$pkg = Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
$pkg2 = [ordered]@{
  name         = 'kuihua-player'
  productName  = '葵花播放器'
  version      = $pkg.version
  description  = $pkg.description
  main         = 'src/main.js'
  license      = 'MIT'
}
$pkg2 | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $app 'package.json') -Encoding utf8

Write-Host '改名主程序…'
if (Test-Path (Join-Path $dist 'electron.exe')) {
  Move-Item (Join-Path $dist 'electron.exe') (Join-Path $dist '葵花播放器.exe') -Force
}

# 换 exe 内嵌图标（粉色播放图标），好让资源管理器/桌面快捷方式也显示
$setIcon = Join-Path $root 'tools\set_icon.js'
if ((Test-Path $setIcon) -and (Test-Path (Join-Path $root 'node_modules\resedit'))) {
  Write-Host '替换程序图标…'
  try { & node $setIcon (Join-Path $dist '葵花播放器.exe') } catch { Write-Host ('图标替换失败：' + $_.Exception.Message) }
}

$size = [math]::Round(((Get-ChildItem $dist -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host "目录大小：$size MB"

# 包内附带一键安装脚本（复制到本机并建桌面快捷方式）
$installBat = @'
@echo off
setlocal
set "DST=%LOCALAPPDATA%\葵花播放器"
echo Installing Kuihua Player to "%DST%" ...
if not exist "%DST%" mkdir "%DST%"
xcopy "%~dp0*" "%DST%\" /E /I /Y /Q >nul
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\葵花播放器.lnk');$s.TargetPath='%DST%\葵花播放器.exe';$s.WorkingDirectory='%DST%';$s.IconLocation='%DST%\葵花播放器.exe,0';$s.Save()"
if exist "%DST%\葵花播放器.exe" (echo Done. Starting... & start "" "%DST%\葵花播放器.exe") else (echo Install failed.)
endlocal
'@
Set-Content -LiteralPath (Join-Path $dist 'install.bat') -Value $installBat -Encoding ascii

if ($NoZip) { Write-Host '跳过压缩'; return }

$ver = $pkg.version
$zip = Join-Path $root "TVBox2-$ver.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
Write-Host '压缩中（这步比较慢）…'
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($dist, $zip, [System.IO.Compression.CompressionLevel]::Optimal, $false)
$zs = [math]::Round(((Get-Item $zip).Length / 1MB), 1)
Write-Host "安装包：$zip  ($zs MB)"
# 旧包默认留着：新版万一有毛病，拿它回滚。确认没问题再加 -CleanOld 一次清掉
$oldPkg = @(Get-ChildItem (Join-Path $root 'TVBox2-*.zip') |
  Where-Object { $_.Name -ne "TVBox2-$ver.zip" -and $_.Name -notlike '*backup*' })
if ($CleanOld) {
  $oldPkg | ForEach-Object { Write-Host ('删掉旧包：' + $_.Name); Remove-Item $_.FullName -Force }
} elseif ($oldPkg.Count -gt 0) {
  Write-Host ('旧包先留着（要回滚就用它）：' + (($oldPkg | ForEach-Object { $_.Name }) -join ', '))
  Write-Host '新版验证没问题后，跑 pack.ps1 -CleanOld 清掉旧包。'
}
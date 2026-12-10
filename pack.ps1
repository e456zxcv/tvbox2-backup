param([switch]$NoZip)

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
$pkg = Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
$pkg2 = [ordered]@{
  name         = 'tvbox2'
  productName  = 'TVBox 2'
  version      = $pkg.version
  description  = $pkg.description
  main         = 'src/main.js'
  license      = 'MIT'
}
$pkg2 | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $app 'package.json') -Encoding utf8

# 模块兼容层解析网页要用 linkedom（含它的依赖树），打包时一并带上，否则 parseHtml 会报缺解析器
Write-Host '复制模块运行时依赖…'
$depRoot = Join-Path $root 'node_modules'
$nm = Join-Path $app 'node_modules'
$modDeps = @('linkedom', 'css-select', 'cssomnom', 'html-escaper', 'htmlparser2', 'uhyphen', 'boolbase',
             'css-what', 'domhandler', 'domutils', 'nth-check', 'domelementtype', 'dom-serializer', 'entities')
foreach ($d in $modDeps) {
  $s = Join-Path $depRoot $d
  if (Test-Path $s) { Copy-Item $s (Join-Path $nm $d) -Recurse -Force }
}
$pj = Get-Content (Join-Path $app 'package.json') -Raw | ConvertFrom-Json
$pj | Add-Member -NotePropertyName dependencies -NotePropertyValue ([ordered]@{ linkedom = '^0.18.15' }) -Force
$pj | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $app 'package.json') -Encoding utf8

Write-Host '改名主程序…'
if (Test-Path (Join-Path $dist 'electron.exe')) {
  Move-Item (Join-Path $dist 'electron.exe') (Join-Path $dist 'TVBox 2.exe') -Force
}

$size = [math]::Round(((Get-ChildItem $dist -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host "目录大小：$size MB"

# 包内附带一键安装脚本（复制到本机并建桌面快捷方式）
$installBat = @'
@echo off
setlocal
set "DST=%LOCALAPPDATA%\TVBox 2"
echo Installing TVBox 2 to "%DST%" ...
if not exist "%DST%" mkdir "%DST%"
xcopy "%~dp0*" "%DST%\" /E /I /Y /Q >nul
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\TVBox 2.lnk');$s.TargetPath='%DST%\TVBox 2.exe';$s.WorkingDirectory='%DST%';$s.Save()"
if exist "%DST%\TVBox 2.exe" (echo Done. Starting... & start "" "%DST%\TVBox 2.exe") else (echo Install failed.)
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



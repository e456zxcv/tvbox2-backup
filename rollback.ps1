param(
  [string]$Ref = 'HEAD~1',
  [string]$App = 'G:\0\葵花播放器'
)

# 回滚：把安装目录里那三个源码文件退回到指定的 git 版本，然后重启播放器。
# 用法：
#   rollback.ps1                 回退到上一个提交
#   rollback.ps1 -Ref f4f6495    回退到指定提交（版本号对应的 sha 见 data\build.json）
# 不动 data\ 目录（订阅、站点、收藏都在里面，回滚源码不该碰它们）。

$ErrorActionPreference = 'Stop'
$root = 'G:\0\TVBox2-dev'
$git  = 'C:\Program Files\Git\cmd\git.exe'
$dst  = Join-Path $App 'resources\app'
$tmp  = Join-Path $env:TEMP ('rollback_' + (Get-Date -Format 'HHmmss'))
$files = @('src/main.js', 'src/preload.js', 'src/renderer/app.js')

if (-not (Test-Path $git)) { throw "找不到 git：$git" }
if (-not (Test-Path $dst)) { throw "找不到安装目录：$dst" }

New-Item -ItemType Directory -Path $tmp -Force | Out-Null

Write-Host "回滚目标：$Ref"
$sha = (& $git -C $root rev-parse --short $Ref).Trim()
Write-Host "对应提交：$sha"

# 用 cmd 重定向导出，保持字节原样
foreach ($f in $files) {
  $out = Join-Path $tmp ([IO.Path]::GetFileName($f))
  if ($f -like '*renderer*') { $out = Join-Path $tmp 'app.js' }
  $cmd = '"' + $git + '" -C "' + $root + '" show ' + $Ref + ':' + $f + ' > "' + $out + '"'
  cmd /c $cmd
  if (-not (Test-Path $out) -or (Get-Item $out).Length -lt 500) { throw "导不出来：$f" }
  Write-Host ("  取到 $f  " + [math]::Round((Get-Item $out).Length / 1KB, 1) + " KB")
}

# 语法先过一遍，坏的不要往安装目录里放
& node --check (Join-Path $tmp 'main.js')
if ($LASTEXITCODE -ne 0) { throw '回滚出来的 main.js 语法不过，已中止，安装目录没动' }

Get-Process -Name '葵花播放器' -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2

Copy-Item (Join-Path $tmp 'main.js')    (Join-Path $dst 'src\main.js')    -Force
Copy-Item (Join-Path $tmp 'preload.js') (Join-Path $dst 'src\preload.js') -Force
Copy-Item (Join-Path $tmp 'app.js')     (Join-Path $dst 'src\renderer\app.js') -Force

Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue

Write-Host '已回滚，重启播放器…'
Start-Process -FilePath (Join-Path $App '葵花播放器.exe')
Write-Host '完成。'
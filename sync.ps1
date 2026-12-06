# 一条命令完成：重新打包备份包 + 提交 + 推送到 GitHub 私有仓库
# 用法：pwsh -File sync.ps1   （或双击「使用 PowerShell 运行」）
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$git = 'C:\Program Files\Git\cmd\git.exe'

# 1. 重新生成带日期的备份 zip
& pwsh -NoProfile -File (Join-Path $root 'backup.ps1') | Write-Host

# 2. 提交并推送
Set-Location $root
& $git add -A
$changes = & $git status --porcelain
if (-not $changes) {
    Write-Host "源码无变化，仅备份包可能未更新。"
} else {
    & $git commit -q -m ("backup: " + (Get-Date -Format 'yyyy-MM-dd HH:mm'))
}
& $git push origin main
$sha = (& $git rev-parse HEAD).Trim()
# 3. 把当前提交号写进运行目录，程序据此判断有没有更新
$buildFile = 'G:\0\TVBox 2\data\build.json'
try {
    $dir = Split-Path -Parent $buildFile
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $obj = @{ sha = $sha; time = (Get-Date -Format 'yyyy-MM-dd HH:mm') }
    $obj | ConvertTo-Json | Set-Content -LiteralPath $buildFile -Encoding UTF8
} catch { Write-Host ("写入 build.json 失败：" + $_.Exception.Message) }
Write-Host ("已同步到 https://github.com/e456zxcv/tvbox2-backup  当前版本 " + $sha.Substring(0,7))

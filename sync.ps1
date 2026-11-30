# 一条命令完成：重新打包备份包 + 提交 + 推送到 GitHub 私有仓库
# 用法：pwsh -File sync.ps1   （或双击「使用 PowerShell 运行」）
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$git = 'C:\Program Files\Git\cmd\git.exe'

# 1. 重新生成带日期的备份 zip
& powershell -NoProfile -File (Join-Path $root 'backup.ps1') | Write-Host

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
Write-Host ("已同步到 https://github.com/e456zxcv/tvbox2-backup")

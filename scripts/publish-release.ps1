[CmdletBinding()]
param(
    [switch]$SyncMain,
    [switch]$Release
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repoRoot

function Invoke-Checked {
    param(
        [string]$Label,
        [scriptblock]$Action
    )
    Write-Host ">> $Label" -ForegroundColor Cyan
    & $Action
    if ($LASTEXITCODE -ne 0) {
        throw "$Label 执行失败 (exit code: $LASTEXITCODE)"
    }
}

$branch = (git rev-parse --abbrev-ref HEAD).Trim()
if ($branch -ne 'agy') {
    Write-Host "[ABORT] 当前分支是 '$branch'，请在 'agy' 分支上执行发布脚本。" -ForegroundColor Red
    exit 1
}

$dirty = (git status --porcelain).Trim()
if ($dirty) {
    Write-Host "[ABORT] 当前工作区有未提交更改，请先提交后再发布。" -ForegroundColor Red
    Write-Host $dirty
    exit 1
}

try {
    Invoke-Checked -Label '1/4 类型检查 (npm run lint)' -Action { npm run lint }
    Invoke-Checked -Label '2/4 前端构建 (npm run build)' -Action { npm run build }
    Invoke-Checked -Label '3/4 Workers 打包预检 (npx wrangler deploy --dry-run)' -Action { npx wrangler deploy --dry-run }
    Invoke-Checked -Label '4/4 推送 agy 分支 (git push origin agy)' -Action { git push origin agy }

    if ($SyncMain) {
        Invoke-Checked -Label '同步 agy -> main (供 Build Pull Changes)' -Action {
            git checkout main
            if ($LASTEXITCODE -ne 0) { return }
            git pull --ff-only origin main
            if ($LASTEXITCODE -ne 0) { return }
            git merge --no-edit agy
            if ($LASTEXITCODE -ne 0) { return }
            git push origin main
        }
        git checkout agy | Out-Null
    }

    if ($Release) {
        Invoke-Checked -Label '发布 agy -> release (触发 Cloudflare Workers 部署)' -Action {
            git fetch origin
            if ($LASTEXITCODE -ne 0) { return }
            $hasLocalRelease = (git branch --list release).Trim()
            if ($hasLocalRelease) {
                git checkout release
                if ($LASTEXITCODE -ne 0) { return }
                git pull --ff-only origin release
            } else {
                git checkout -b release origin/release
            }
            if ($LASTEXITCODE -ne 0) { return }
            git merge --no-edit agy
            if ($LASTEXITCODE -ne 0) { return }
            git push origin release
        }
        git checkout agy | Out-Null
    }

    Write-Host ""
    Write-Host "[DONE] 发布流程全部完成，当前已切回 agy 分支。" -ForegroundColor Green
    if ($SyncMain) {
        Write-Host " - 已更新 origin/main：可去 AI Studio Build 右上角 Settings -> GitHub 点击 Pull Changes。" -ForegroundColor Gray
    }
    if ($Release) {
        Write-Host " - 已更新 origin/release：Cloudflare Workers 将自动构建并部署最新线上版本。" -ForegroundColor Gray
    }
}
catch {
    Write-Host ""
    Write-Host "[ERROR] $($_.Exception.Message)" -ForegroundColor Red
    $current = (git rev-parse --abbrev-ref HEAD 2>$null).Trim()
    if ($current -and $current -ne 'agy') {
        git checkout agy | Out-Null
    }
    exit 1
}

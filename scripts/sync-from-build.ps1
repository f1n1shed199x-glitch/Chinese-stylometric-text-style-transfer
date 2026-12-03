[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repoRoot

$reportPath = Join-Path $repoRoot 'verify-report.txt'
if (Test-Path $reportPath) {
    Remove-Item $reportPath -Force
}

function Write-FailureReport {
    param(
        [string]$Stage,
        [string]$Details
    )
    $diffStat = (git diff --stat HEAD~1..HEAD 2>&1 | Out-String).Trim()
    $statusOut = (git status --short 2>&1 | Out-String).Trim()
    $report = @(
        "=== STST 本地验收失败报告 ==="
        "时间: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
        "失败阶段: $Stage"
        ""
        "--- Git 状态 ---"
        $(if ($statusOut) { $statusOut } else { "(clean)" })
        ""
        "--- 最近一次提交 Diff 摘要 ---"
        $(if ($diffStat) { $diffStat } else { "(none)" })
        ""
        "--- 错误输出 ---"
        $Details.Trim()
    ) -join [Environment]::NewLine

    Set-Content -Path $reportPath -Value $report -Encoding UTF8
    Write-Host ""
    Write-Host "[FAILED] $Stage 失败，已生成精简报告: $reportPath" -ForegroundColor Red
    Write-Host "可将 verify-report.txt 直接发给 Playground 或 AI Studio Build 分析修复（不消耗 AGY 额度）。" -ForegroundColor Yellow
}

function Invoke-CheckedStep {
    param(
        [string]$Title,
        [scriptblock]$Command
    )
    Write-Host ">> $Title" -ForegroundColor Cyan
    $output = & $Command 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
        Write-Host $output
        Write-FailureReport -Stage $Title -Details $output
        exit $LASTEXITCODE
    }
    if ($output.Trim()) {
        Write-Host $output.TrimEnd()
    }
}

$branch = (git rev-parse --abbrev-ref HEAD).Trim()
if ($branch -ne 'agy') {
    Write-Host "[ABORT] 当前分支是 '$branch'，请先切换到 'agy' 分支后再运行此脚本。" -ForegroundColor Red
    exit 1
}

$dirty = (git status --porcelain).Trim()
if ($dirty) {
    Write-Host "[ABORT] 当前工作区有未提交修改，请先提交或暂存后再同步 Build 改动。" -ForegroundColor Red
    Write-Host $dirty
    exit 1
}

Invoke-CheckedStep -Title '1/4 拉取远端更新 (git fetch origin)' -Command { git fetch origin }
Invoke-CheckedStep -Title '2/4 合并 Build 主分支 (git merge origin/main)' -Command { git merge --no-edit origin/main }
Invoke-CheckedStep -Title '3/4 类型检查与构建 (npm run lint && npm run build)' -Command {
    npm run lint
    if ($LASTEXITCODE -ne 0) { return }
    npm run build
}
Invoke-CheckedStep -Title '4/4 Cloudflare Workers 打包预检 (wrangler deploy --dry-run)' -Command {
    npx wrangler deploy --dry-run
}

Write-Host ""
Write-Host "[PASS] Build 改动已合入 agy 并通过全部本地验收！" -ForegroundColor Green
Write-Host "如需同步到线上或喂回 Build，可运行: .\scripts\publish-release.ps1 -Release -SyncMain" -ForegroundColor Gray

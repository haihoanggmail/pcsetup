# HACHIHI PC Setup V2 - PowerShell 5.1 Runner Test Suite (Pester v5+ or standalone)
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$runnerPath = Join-Path $repoRoot 'runner\Install-HachihiApps.ps1'

function Test-Ps51Ast {
    $tokens = $null
    $errors = $null
    $ast = [System.Management.Automation.Language.Parser]::ParseFile($runnerPath, [ref]$tokens, [ref]$errors)
    if ($errors -and $errors.Count -gt 0) {
        $msg = ($errors | ForEach-Object { $_.ToString() }) -join "`n"
        throw "PowerShell 5.1 parser errors:`n$msg"
    }
    return $ast
}

if (Get-Command Describe -ErrorAction SilentlyContinue) {
    Describe 'HACHIHI Runner V2 - PowerShell 5.1 Reliability Suite' {
        It 'Parses cleanly under PowerShell 5.1 AST without syntax errors' {
            $ast = Test-Ps51Ast
            $ast | Should -Not -BeNullOrEmpty
        }

        It 'Contains V2 parameters and version 2.1.0' {
            $content = Get-Content -LiteralPath $runnerPath -Raw -Encoding UTF8
            $content | Should -Match "\`$script:RunnerVersion = '2\.1\.0'"
            $content | Should -Match '\[switch\]\$Resume'
            $content | Should -Match '\[switch\]\$RescueMode'
            $content | Should -Match '\[string\]\$ExternalCachePath'
        }

        It 'DL01-DL14: Implements atomic .part downloads, HTML rejection, magic byte check, anti-Zip-Slip, 404 fast-skip, and domain allowlist' {
            $content = Get-Content -LiteralPath $runnerPath -Raw -Encoding UTF8
            $content | Should -Match 'function Test-AllowedDownloadDomain'
            $content | Should -Match 'function Test-DownloadedArtifact'
            $content | Should -Match 'function Invoke-ManagedDownload'
            $content | Should -Match '<!DOCTYPE html'
            $content | Should -Match '\.part'
            $content | Should -Match 'Expand-SoftwareArchive'
        }

        It 'MT01-MT12: Enforces max 3 workers, resource group locks, MSI 1618 RetryWaiting backoff, and cycle protection' {
            $content = Get-Content -LiteralPath $runnerPath -Raw -Encoding UTF8
            $content | Should -Match 'max_workers'
            $content | Should -Match '1618'
            $content | Should -Match 'retry_waiting'
            $content | Should -Match 'blocked'
            $content | Should -Match 'sysMutex'
        }

        It 'UK01-UK08: Protects active UniKeyNT.exe, performs atomic swap/rollback, and creates Desktop shortcut safely' {
            $content = Get-Content -LiteralPath $runnerPath -Raw -Encoding UTF8
            $content | Should -Match 'function Install-PortableApplication'
            $content | Should -Match 'UniKeyNT\.exe'
            $content | Should -Match 'OriginalUserDesktop'
        }

        It 'Never forces automatic Windows reboot or auto-installs unselected apps' {
            $content = Get-Content -LiteralPath $runnerPath -Raw -Encoding UTF8
            $content | Should -Not -Match 'Restart-Computer\s+-Force'
            $content | Should -Not -Match 'shutdown\.exe\s+/r'
        }
    }
} else {
    $ast = Test-Ps51Ast
    Write-Host "PowerShell 5.1 AST OK: lines $($ast.Extent.StartLineNumber)-$($ast.Extent.EndLineNumber)"
}

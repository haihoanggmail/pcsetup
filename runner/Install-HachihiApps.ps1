[CmdletBinding()]
param(
    [string]$SelectionPath = (Join-Path $PSScriptRoot 'selection.json'),
    [string]$LogRoot = '',
    [switch]$ElevatedAttempt,
    [string]$OriginalUserLocalAppData = '',
    [string]$OriginalUserDesktop = '',
    [string]$OriginalUserName = '',
    [switch]$Resume,
    [string]$ResumeSessionId = '',
    [switch]$RescueMode,
    [string]$ExternalCachePath = ''
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# __HACHIHI_EMBEDDED_SELECTION__

$script:RunnerVersion = '2.1.0'
$script:MinCatalogSchema = 1
$script:MaxCatalogSchema = 2

try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    [Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
} catch {}

try {
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.ServicePointManager]::SecurityProtocol -bor [System.Net.SecurityProtocolType]::Tls12
} catch {}

$script:MaxFontFileDownloadBytes = 50MB
$script:MaxFontPackDownloadBytes = 150MB
$script:MaxFontExtractEntryBytes = 30MB
$script:MaxFontPackExtractBytes = 150MB
$script:MaxFontZipEntries = 2000
$script:FontDownloadTimeoutMs = 45000
$script:ElevationFallbackReason = ''
$script:LogWriteLock = [hashtable]::Synchronized(@{})
$script:SessionIdForLog = ''
$script:EffectiveLocalAppData = if (-not [string]::IsNullOrWhiteSpace($OriginalUserLocalAppData)) { $OriginalUserLocalAppData } else { $env:LOCALAPPDATA }
$script:EffectiveDesktopDir = if (-not [string]::IsNullOrWhiteSpace($OriginalUserDesktop)) { $OriginalUserDesktop } else { [Environment]::GetFolderPath('Desktop') }
$script:EffectiveUserName = if (-not [string]::IsNullOrWhiteSpace($OriginalUserName)) { $OriginalUserName } else { $env:USERNAME }

function Test-IsAdministrator {
    try {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object Security.Principal.WindowsPrincipal($identity)
        return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch {
        return $false
    }
}

function Format-WinArg {
    param([string]$Value)
    if ($null -eq $Value) { return '""' }
    $escaped = $Value -replace '(\\*)"', '$1$1\"'
    $escaped = $escaped -replace '(\\+)$', '$1$1'
    return '"' + $escaped + '"'
}

function Remove-SensitiveLogText {
    param([string]$Text)
    if ([string]::IsNullOrEmpty($Text)) { return '' }
    $sanitized = $Text -replace '(?i)(bridgeToken|token|authorization|password|secret|key)\s*[:=]\s*[^\s,;]+', '$1=***'
    $sanitized = $sanitized -replace '(?i)Bearer\s+[A-Za-z0-9._-]+', 'Bearer ***'
    return $sanitized
}

function Write-LogFile {
    param(
        [string]$Message,
        [string]$Level = 'INFO',
        [string]$WorkerId = '',
        [string]$AppId = '',
        [string]$TaskId = '',
        [string]$Phase = '',
        [string]$Source = '',
        [int]$Attempt = 0,
        [long]$DurationMs = -1,
        [string]$ErrorCode = ''
    )
    if (-not $script:LogPath) { return }
    $cleanMsg = Remove-SensitiveLogText -Text $Message
    $metaParts = New-Object System.Collections.Generic.List[string]
    if ($WorkerId) { $metaParts.Add("[$WorkerId]") }
    if ($AppId) { $metaParts.Add("[$AppId]") }
    elseif ($TaskId) { $metaParts.Add("[$TaskId]") }
    if ($Phase) { $metaParts.Add("[phase=$Phase]") }
    if ($Source) { $metaParts.Add("[src=$Source]") }
    if ($Attempt -gt 0) { $metaParts.Add("[try=$Attempt]") }
    if ($DurationMs -ge 0) { $metaParts.Add("[${DurationMs}ms]") }
    if ($ErrorCode) { $metaParts.Add("[code=$ErrorCode]") }
    $prefix = if ($metaParts.Count -gt 0) { ($metaParts -join ' ') + ' ' } else { '' }
    $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] [$Level] $prefix$cleanMsg"
    $taken = $false
    try {
        if ($null -ne $script:LogWriteLock) {
            [System.Threading.Monitor]::Enter($script:LogWriteLock, [ref]$taken)
        }
        Add-Content -LiteralPath $script:LogPath -Value $line -Encoding UTF8
    } catch {} finally {
        if ($taken -and $null -ne $script:LogWriteLock) {
            [System.Threading.Monitor]::Exit($script:LogWriteLock)
        }
    }
}

function New-SessionTokenHex {
    param([int]$ByteLength = 24)
    $bytes = New-Object byte[] $ByteLength
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    } finally {
        $rng.Dispose()
    }
    return ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}

function Show-Banner {
    try {
        $Host.UI.RawUI.WindowTitle = 'Hachihi.vn - PC Setup Auto-Installer'
        $Host.UI.RawUI.BackgroundColor = 'Black'
        $Host.UI.RawUI.ForegroundColor = 'Gray'
        [Console]::BackgroundColor = 'Black'
        Clear-Host
    } catch {}

    $logoLines = @'
   _   _              _     _ _     _                    
  | | | | __ _   ___ | |__ (_) |__ (_)     __   __ _ __  
  | |_| |/ _` | / __|| '_ \| | '_ \| |     \ \ / /| '_ \ 
  |  _  | (_| || (__ | | | | | | | | |  _   \ V / | | | |
  |_| |_|\__,_| \___||_| |_|_|_| |_|_| (_)   \_/  |_| |_|
'@ -split "`r?`n"

    $colors = @('Cyan', 'Cyan', 'Blue', 'Blue', 'DarkCyan')
    Write-Host ''
    for ($i = 0; $i -lt $logoLines.Count; $i++) {
        $c = if ($i -lt $colors.Count) { $colors[$i] } else { 'Cyan' }
        Write-Host $logoLines[$i] -ForegroundColor $c
    }
    Write-Host ''
    Write-Host '  ╭────────────────────────────────────────────────────────╮' -ForegroundColor DarkCyan
    Write-Host '  │  HACHIHI.VN  •  PC SETUP AUTO-INSTALLER                │' -ForegroundColor White
    Write-Host '  │  Cài đặt tự động qua WinGet & Font chữ (Windows)       │' -ForegroundColor DarkGray
    Write-Host '  ╰────────────────────────────────────────────────────────╯' -ForegroundColor DarkCyan
    Write-Host ''
}

function Get-ProgressBar {
    param([int]$Current, [int]$Total, [int]$Width = 16)
    if ($Total -le 0) { $Total = 1 }
    $ratio = [Math]::Min(1.0, [Math]::Max(0.0, $Current / $Total))
    $filled = [int][Math]::Round($ratio * $Width)
    $empty = $Width - $filled
    $pct = [int][Math]::Round($ratio * 100)
    $bar = ('█' * $filled) + ('░' * $empty)
    return ("[{0}] {1,3}%" -f $bar, $pct)
}

function Start-LiveStatusBridge {
    param(
        [hashtable]$Sync,
        [int]$Port = 47832,
        [string]$BridgeToken = '',
        [string[]]$AllowedOrigins = @()
    )
    try {
        $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
        $listener.Start()
    } catch {
        return $null
    }
    $rs = [runspacefactory]::CreateRunspace()
    $rs.Open()
    $ps = [powershell]::Create()
    $ps.Runspace = $rs
    $null = $ps.AddScript({
        param($listener, $sync, $bridgeToken, $allowedOrigins)

        function Send-HttpResponse {
            param(
                [System.IO.Stream]$Stream,
                [string]$StatusLine,
                [string]$Headers,
                [string]$Body = ''
            )
            $bodyBytes = if ($Body) { [System.Text.Encoding]::UTF8.GetBytes($Body) } else { [byte[]]@() }
            $contentHeader = if ($Body) { "Content-Type: application/json; charset=utf-8`r`nContent-Length: $($bodyBytes.Length)`r`n" } else { '' }
            $rawHeader = "$StatusLine`r`n$contentHeader$Headers`r`n"
            $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($rawHeader)
            $Stream.Write($headerBytes, 0, $headerBytes.Length)
            if ($bodyBytes.Length -gt 0) {
                $Stream.Write($bodyBytes, 0, $bodyBytes.Length)
            }
        }

        function Test-ConstantTimeEqual {
            param([string]$A, [string]$B)
            if ([string]::IsNullOrEmpty($A) -or [string]::IsNullOrEmpty($B)) { return $false }
            if ($A.Length -ne $B.Length) { return $false }
            $diff = 0
            for ($i = 0; $i -lt $A.Length; $i++) {
                $diff = $diff -bor ([int][char]$A[$i] -bxor [int][char]$B[$i])
            }
            return ($diff -eq 0)
        }

        function Find-HeaderEndIndex {
            param([byte[]]$Data, [int]$Len)
            for ($i = 0; $i -le ($Len - 4); $i++) {
                if ($Data[$i] -eq 13 -and $Data[$i + 1] -eq 10 -and $Data[$i + 2] -eq 13 -and $Data[$i + 3] -eq 10) {
                    return $i
                }
            }
            return -1
        }

        while (-not $sync.stop) {
            try {
                if (-not $listener.Pending()) {
                    Start-Sleep -Milliseconds 80
                    continue
                }
                $client = $listener.AcceptTcpClient()
                try {
                    $client.ReceiveTimeout = 3000
                    $client.SendTimeout = 3000
                    $stream = $client.GetStream()

                    $maxHeaderBytes = 16384
                    $maxBodyBytes = 4096
                    $ms = New-Object System.IO.MemoryStream
                    $chunk = New-Object byte[] 2048
                    $hdrEnd = -1
                    while ($ms.Length -lt $maxHeaderBytes) {
                        $n = $stream.Read($chunk, 0, $chunk.Length)
                        if ($n -le 0) { break }
                        $ms.Write($chunk, 0, $n)
                        $bufNow = $ms.ToArray()
                        $hdrEnd = Find-HeaderEndIndex -Data $bufNow -Len $bufNow.Length
                        if ($hdrEnd -ge 0) { break }
                    }
                    $rawBytes = $ms.ToArray()
                    $ms.Dispose()
                    if ($hdrEnd -lt 0) { continue }

                    $headerText = [System.Text.Encoding]::ASCII.GetString($rawBytes, 0, $hdrEnd)
                    $headerLines = $headerText -split "`r`n"
                    $reqLine = if ($headerLines.Count -gt 0) { $headerLines[0] } else { '' }
                    $headers = @{}
                    for ($hi = 1; $hi -lt [Math]::Min($headerLines.Count, 65); $hi++) {
                        $h = $headerLines[$hi]
                        if ([string]::IsNullOrEmpty($h)) { continue }
                        $colonIdx = $h.IndexOf(':')
                        if ($colonIdx -gt 0) {
                            $hName = $h.Substring(0, $colonIdx).Trim().ToLowerInvariant()
                            $hVal = $h.Substring($colonIdx + 1).Trim()
                            $headers[$hName] = $hVal
                        }
                    }

                    $method = ''
                    $reqPath = ''
                    if ($reqLine -and $reqLine -match '^([A-Z]+)\s+(\S+)\s+HTTP/') {
                        $method = $Matches[1].ToUpperInvariant()
                        $reqPath = ($Matches[2] -split '\?')[0]
                    }

                    $reqOrigin = if ($headers.ContainsKey('origin')) { [string]$headers['origin'] } else { '' }
                    $corsOriginLine = ''
                    if (-not [string]::IsNullOrWhiteSpace($reqOrigin)) {
                        $originMatched = $false
                        foreach ($ao in $allowedOrigins) {
                            if (-not [string]::IsNullOrWhiteSpace($ao) -and [string]::Equals($reqOrigin, $ao, [StringComparison]::OrdinalIgnoreCase)) {
                                $originMatched = $true
                                break
                            }
                        }
                        if (-not $originMatched) {
                            Send-HttpResponse -Stream $stream -StatusLine 'HTTP/1.1 403 Forbidden' -Headers "Cache-Control: no-store`r`nConnection: close`r`n" -Body '{"error":"origin_not_allowed"}'
                            $stream.Flush()
                            continue
                        }
                        $corsOriginLine = "Access-Control-Allow-Origin: $reqOrigin`r`nVary: Origin`r`n"
                    }

                    $corsHeaders = "${corsOriginLine}Access-Control-Allow-Private-Network: true`r`nAccess-Control-Allow-Methods: GET, POST, OPTIONS`r`nAccess-Control-Allow-Headers: Content-Type, Authorization, X-Hachihi-Token`r`nCache-Control: no-store`r`nConnection: close`r`n"

                    if ($method -eq 'OPTIONS') {
                        Send-HttpResponse -Stream $stream -StatusLine 'HTTP/1.1 204 No Content' -Headers $corsHeaders
                        $stream.Flush()
                        continue
                    }

                    if (-not (($method -eq 'GET' -and $reqPath -eq '/status.json') -or ($method -eq 'POST' -and $reqPath -eq '/control'))) {
                        Send-HttpResponse -Stream $stream -StatusLine 'HTTP/1.1 404 Not Found' -Headers $corsHeaders -Body '{"error":"not_found"}'
                        $stream.Flush()
                        continue
                    }

                    $providedToken = ''
                    if ($headers.ContainsKey('x-hachihi-token')) {
                        $providedToken = [string]$headers['x-hachihi-token']
                    } elseif ($headers.ContainsKey('authorization')) {
                        $authVal = [string]$headers['authorization']
                        if ($authVal -match '(?i)^Bearer\s+(.+)$') {
                            $providedToken = $Matches[1].Trim()
                        }
                    }

                    if (-not (Test-ConstantTimeEqual -A $providedToken -B $bridgeToken)) {
                        Send-HttpResponse -Stream $stream -StatusLine 'HTTP/1.1 401 Unauthorized' -Headers $corsHeaders -Body '{"error":"unauthorized"}'
                        $stream.Flush()
                        continue
                    }

                    if ($method -eq 'POST' -and $reqPath -eq '/control') {
                        [int]$contentLength = 0
                        if ($headers.ContainsKey('content-length')) {
                            [void][int]::TryParse([string]$headers['content-length'], [ref]$contentLength)
                        }
                        if ($contentLength -lt 0 -or $contentLength -gt $maxBodyBytes) {
                            Send-HttpResponse -Stream $stream -StatusLine 'HTTP/1.1 413 Payload Too Large' -Headers $corsHeaders -Body '{"error":"payload_too_large"}'
                            $stream.Flush()
                            continue
                        }

                        $bodyStart = $hdrEnd + 4
                        $tailLen = [Math]::Max(0, $rawBytes.Length - $bodyStart)
                        $bodyMs = New-Object System.IO.MemoryStream
                        if ($tailLen -gt 0) {
                            $take = [Math]::Min($tailLen, $contentLength)
                            if ($take -gt 0) { $bodyMs.Write($rawBytes, $bodyStart, $take) }
                        }
                        while ($bodyMs.Length -lt $contentLength) {
                            $need = [int]([Math]::Min(1024, $contentLength - $bodyMs.Length))
                            $bBuf = New-Object byte[] $need
                            $nRead = $stream.Read($bBuf, 0, $need)
                            if ($nRead -le 0) { break }
                            $bodyMs.Write($bBuf, 0, $nRead)
                        }
                        $bodyText = [System.Text.Encoding]::UTF8.GetString($bodyMs.ToArray())
                        $bodyMs.Dispose()

                        $cmdObj = $null
                        try {
                            if (-not [string]::IsNullOrWhiteSpace($bodyText)) {
                                $cmdObj = $bodyText | ConvertFrom-Json
                            }
                        } catch {
                            $cmdObj = $null
                        }

                        $action = if ($cmdObj -and $cmdObj.action) { ([string]$cmdObj.action).Trim().ToLowerInvariant() } else { '' }
                        if ($action -notin @('pause', 'resume', 'stop', 'stop_app', 'open_logs')) {
                            Send-HttpResponse -Stream $stream -StatusLine 'HTTP/1.1 400 Bad Request' -Headers $corsHeaders -Body '{"error":"invalid_action"}'
                            $stream.Flush()
                            continue
                        }

                        $appId = if ($cmdObj -and $cmdObj.appId) { ([string]$cmdObj.appId).Trim() } else { '' }
                        if ($action -eq 'stop_app' -and ([string]::IsNullOrWhiteSpace($appId) -or $appId.Length -gt 128)) {
                            Send-HttpResponse -Stream $stream -StatusLine 'HTTP/1.1 400 Bad Request' -Headers $corsHeaders -Body '{"error":"invalid_app_id"}'
                            $stream.Flush()
                            continue
                        }

                        if ($action -eq 'stop') {
                            $sync.stopRequested = $true
                            if ([string]::IsNullOrWhiteSpace([string]$sync.stopReason)) {
                                $sync.stopReason = 'Người dùng bấm Dừng trên trình duyệt'
                            }
                            $sync.controlState = 'stopping'
                            try { [Hachihi.NativeProcess]::StopRequested = $true } catch {}
                        } elseif ($action -eq 'pause') {
                            $sync.pauseRequested = $true
                        } elseif ($action -eq 'resume') {
                            $sync.pauseRequested = $false
                        } elseif ($action -eq 'stop_app' -and $sync.cancelledAppIds) {
                            $sync.cancelledAppIds[$appId] = $true
                            try { [Hachihi.NativeProcess]::CancelApp($appId) } catch {}
                        } elseif ($action -eq 'open_logs') {
                            try {
                                if ($sync.logDir -and (Test-Path -LiteralPath ([string]$sync.logDir))) {
                                    Start-Process -FilePath 'explorer.exe' -ArgumentList ([string]$sync.logDir) | Out-Null
                                }
                            } catch {}
                        }

                        if ($sync.commandQueue) {
                            $sync.commandQueue.Enqueue([pscustomobject]@{
                                Action = $action
                                AppId  = $appId
                                Source = 'web'
                                At     = (Get-Date).ToString('o')
                            })
                        }

                        $ackJson = (@{
                            ok           = $true
                            action       = $action
                            appId        = $appId
                            controlState = [string]$sync.controlState
                        } | ConvertTo-Json -Compress)
                        Send-HttpResponse -Stream $stream -StatusLine 'HTTP/1.1 200 OK' -Headers $corsHeaders -Body $ackJson
                        $stream.Flush()
                        continue
                    }

                    $body = [string]$sync.json
                    if (-not $body) { $body = '{}' }
                    $isEmerg = $sync.emergencyStopped
                    if (-not $isEmerg) {
                        try { $isEmerg = [Hachihi.NativeProcess]::EmergencyClosed } catch {}
                    }
                    if ($isEmerg) {
                        $body = $body -replace '"status"\s*:\s*"(?:running|downloading|extracting|installing|pausing|paused|stopping)"', '"status":"stopped"'
                        $body = $body -replace '"controlState"\s*:\s*"(?:running|pausing|paused|stopping)"', '"controlState":"stopped"'
                    }
                    Send-HttpResponse -Stream $stream -StatusLine 'HTTP/1.1 200 OK' -Headers $corsHeaders -Body $body
                    $stream.Flush()
                } finally {
                    $client.Close()
                }
            } catch {
                Start-Sleep -Milliseconds 80
            }
        }
    }).AddArgument($listener).AddArgument($Sync).AddArgument($BridgeToken).AddArgument($AllowedOrigins)
    $handle = $ps.BeginInvoke()
    return [pscustomobject]@{ Listener = $listener; Ps = $ps; Runspace = $rs; Handle = $handle }
}

function Stop-LiveStatusBridge {
    param($Bridge, [hashtable]$Sync)
    if (-not $Bridge) { return }
    try {
        $Sync.stop = $true
        $Bridge.Listener.Stop()
        $Bridge.Ps.Dispose()
        $Bridge.Runspace.Close()
        $Bridge.Runspace.Dispose()
    } catch {}
}

function Update-LiveJson {
    param([hashtable]$Sync, [hashtable]$Payload)
    try {
        $Sync.json = ($Payload | ConvertTo-Json -Depth 6 -Compress)
    } catch {}
}

function Get-SafeFileName([string]$Name) {
    return ($Name -replace '[^a-zA-Z0-9._-]', '_')
}
function Get-Sha256([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Write-AtomicJsonFile {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        $Object,
        [int]$Depth = 10
    )
    $parentDir = Split-Path -Parent $Path
    if ($parentDir -and -not (Test-Path -LiteralPath $parentDir)) {
        New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
    }
    $tmpPath = "$Path.tmp-" + [Guid]::NewGuid().ToString('N').Substring(0, 8)
    $json = $Object | ConvertTo-Json -Depth $Depth
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($tmpPath, $json, $utf8NoBom)
    if (Test-Path -LiteralPath $Path) {
        Move-Item -LiteralPath $tmpPath -Destination $Path -Force
    } else {
        Move-Item -LiteralPath $tmpPath -Destination $Path -Force
    }
}

function Test-IsPlaceholderValue {
    param([string]$Value)
    if ([string]::IsNullOrWhiteSpace($Value)) { return $true }
    $v = $Value.Trim()
    if ($v -match '^(?i)(GOOGLE_DRIVE_.*FILE_ID|DRIVE_FILE_ID(_[A-Z0-9_]+)?|GITHUB_RELEASE_DOWNLOAD_URL|GOOGLE_DRIVE_DIRECT_DOWNLOAD_URL|HACHIHI_WEBSITE_URL|REPLACE_WITH_.*|TODO_.*)$') {
        return $true
    }
    if ($v -match '(?i)HACHIHI_WEBSITE_URL|DRIVE_FILE_ID_[A-Z0-9_]+') {
        return $true
    }
    return $false
}

function Get-RunnerConfig {
    param(
        $SelectionRunnerConfig = $null,
        [string[]]$ConfigSearchDirs = @()
    )
    $cfg = [ordered]@{
        schema_version     = 1
        release_version    = '2.1.0'
        catalog_schema     = 2
        runner_min_version = '2.1.0'
        scheduler          = [ordered]@{
            max_workers       = 3
            max_downloads     = 3
            max_msi_installs  = 1
            max_font_installs = 1
            safe_mode         = $true
        }
        timeouts           = [ordered]@{
            preflight_seconds       = 60
            connect_seconds         = 30
            download_idle_seconds   = 60
            download_total_seconds  = 900
            install_seconds         = 1200
            runtime_install_seconds = 1800
            windows_feature_seconds = 2700
            verification_seconds    = 120
        }
        retry              = [ordered]@{
            source_max_attempts         = 2
            msi_1618_delays_seconds     = @(5, 15, 30, 60, 60)
            max_total_retry_wait_seconds = 240
        }
        cache              = [ordered]@{
            enabled             = $true
            max_size_gb         = 10
            retention_days      = 30
            external_cache_path = ''
        }
        security           = [ordered]@{
            require_https            = $true
            allow_localhost_in_dev   = $true
            max_download_bytes       = 524288000
            max_extract_bytes        = 524288000
            allowed_download_domains = @(
                'hachihi.vn', '*.hachihi.vn', '*.vercel.app',
                'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com',
                'raw.githubusercontent.com', 'codeload.github.com',
                'drive.google.com', 'drive.usercontent.google.com', 'docs.google.com',
                '*.googleusercontent.com',
                'aka.ms', 'download.microsoft.com', 'go.microsoft.com',
                'dl.google.com', 'download.mozilla.org', 'archive.mozilla.org'
            )
        }
    }

    foreach ($dir in $ConfigSearchDirs) {
        if ([string]::IsNullOrWhiteSpace($dir) -or -not (Test-Path -LiteralPath $dir)) { continue }
        $rcPath = Join-Path $dir 'runner-config.json'
        if (Test-Path -LiteralPath $rcPath) {
            try {
                $rawRc = Get-Content -LiteralPath $rcPath -Raw -Encoding UTF8 | ConvertFrom-Json
                if ($null -ne $rawRc) { Merge-ConfigDictionary -Target $cfg -Source $rawRc }
            } catch {}
        }
    }
    if ($null -ne $SelectionRunnerConfig) {
        Merge-ConfigDictionary -Target $cfg -Source $SelectionRunnerConfig
    }
    if ($script:ExternalCachePathOverride) {
        $cfg.cache.external_cache_path = $script:ExternalCachePathOverride
    }
    return $cfg
}

function Test-AllowedDownloadDomain {
    param(
        [Uri]$Uri,
        $RunnerConfig = $null
    )
    if (-not $Uri -or -not $Uri.IsAbsoluteUri) { return $false }
    $allowLocal = $true
    $reqHttps = $true
    $domains = @()
    if ($RunnerConfig -and $RunnerConfig.security) {
        if ($null -ne $RunnerConfig.security.allow_localhost_in_dev) { $allowLocal = [bool]$RunnerConfig.security.allow_localhost_in_dev }
        if ($null -ne $RunnerConfig.security.require_https) { $reqHttps = [bool]$RunnerConfig.security.require_https }
        if ($RunnerConfig.security.allowed_download_domains) { $domains = @($RunnerConfig.security.allowed_download_domains) }
    }
    if ($Uri.IsLoopback) {
        return $allowLocal
    }
    if ($reqHttps -and $Uri.Scheme -ne 'https') {
        return $false
    }
    if ($domains.Count -eq 0) { return $true }
    $hostName = $Uri.Host.ToLowerInvariant()
    foreach ($pattern in $domains) {
        $p = ([string]$pattern).Trim().ToLowerInvariant()
        if ([string]::IsNullOrWhiteSpace($p)) { continue }
        if ($p.StartsWith('*.')) {
            $suffix = $p.Substring(1)
            $root = $p.Substring(2)
            if ($hostName -eq $root -or $hostName.EndsWith($suffix)) { return $true }
        } elseif ($hostName -eq $p) {
            return $true
        }
    }
    return $false
}

function Get-HostSystemProfile {
    $osArch = 'x64'
    try {
        if (-not [Environment]::Is64BitOperatingSystem) {
            $osArch = 'x86'
        } else {
            $procArch = [string]$env:PROCESSOR_ARCHITECTURE
            $wowArch = [string]$env:PROCESSOR_ARCHITEW6432
            if ($procArch -eq 'ARM64' -or $wowArch -eq 'ARM64') {
                $osArch = 'arm64'
            }
        }
    } catch {}
    $osVer = [Environment]::OSVersion.Version
    $buildNo = $osVer.Build
    try {
        $cv = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction SilentlyContinue
        if ($cv -and $cv.CurrentBuildNumber) {
            [int]$parsedBuild = 0
            if ([int]::TryParse([string]$cv.CurrentBuildNumber, [ref]$parsedBuild)) { $buildNo = $parsedBuild }
        }
    } catch {}
    return [pscustomobject]@{
        Architecture   = $osArch
        WindowsVersion = $osVer.ToString()
        BuildNumber    = $buildNo
        Is64BitOS      = [Environment]::Is64BitOperatingSystem
        PsVersion      = $PSVersionTable.PSVersion.ToString()
    }
}

function Test-PendingReboot {
    try {
        if (Test-Path -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending') { return $true }
        if (Test-Path -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired') { return $true }
        $sm = Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager' -Name 'PendingFileRenameOperations' -ErrorAction SilentlyContinue
        if ($sm -and $sm.PendingFileRenameOperations) { return $true }
    } catch {}
    return $false
}

function Get-HachihiProgramDataBase {
    $progData = if ($env:ProgramData) { $env:ProgramData } else { Join-Path $env:WINDIR 'ProgramData' }
    $dir = Join-Path $progData 'HACHIHI\PCSetup'
    try {
        New-Item -ItemType Directory -Path $dir -Force -ErrorAction Stop | Out-Null
        $probe = Join-Path $dir ('.write-' + [Guid]::NewGuid().ToString('N').Substring(0, 6))
        [System.IO.File]::WriteAllText($probe, 'ok')
        Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue
        return $dir
    } catch {
        $fallbackBase = if (-not [string]::IsNullOrWhiteSpace($script:EffectiveLocalAppData)) { $script:EffectiveLocalAppData } else { $env:LOCALAPPDATA }
        $userDir = Join-Path $fallbackBase 'HACHIHI\PCSetup'
        New-Item -ItemType Directory -Path $userDir -Force -ErrorAction SilentlyContinue | Out-Null
        return $userDir
    }
}

function Get-CacheRootPath {
    param($RunnerConfig = $null, [string[]]$SearchDirs = @())
    foreach ($sd in $SearchDirs) {
        if ([string]::IsNullOrWhiteSpace($sd)) { continue }
        $pkgFolder = Join-Path $sd 'packages'
        if (Test-Path -LiteralPath $pkgFolder) {
            # Rescue / USB local packages folder available as read source
        }
    }
    $base = Get-HachihiProgramDataBase
    $cacheDir = Join-Path $base 'Cache'
    New-Item -ItemType Directory -Path $cacheDir -Force -ErrorAction SilentlyContinue | Out-Null
    return $cacheDir
}

function Get-CachedArtifact {
    param(
        [string]$CacheRoot,
        [string]$AppId,
        [string]$Version = '',
        [string]$Arch = 'x64',
        [string]$FileName = '',
        [string]$ExpectedSha256 = '',
        [string]$ExpectedType = '',
        [string[]]$ExpectedFiles = @(),
        [string[]]$RescuePackageDirs = @()
    )
    $safeApp = Get-SafeFileName $AppId
    $verTag = if ([string]::IsNullOrWhiteSpace($Version)) { 'latest' } else { Get-SafeFileName $Version }
    $archTag = if ([string]::IsNullOrWhiteSpace($Arch)) { 'any' } else { Get-SafeFileName $Arch }

    $candidates = New-Object System.Collections.Generic.List[string]
    if (-not [string]::IsNullOrWhiteSpace($FileName)) {
        foreach ($rDir in $RescuePackageDirs) {
            if ($rDir -and (Test-Path -LiteralPath $rDir)) {
                $rFile = Join-Path $rDir $FileName
                if (Test-Path -LiteralPath $rFile) { $candidates.Add($rFile) }
            }
        }
    }
    if (-not [string]::IsNullOrWhiteSpace($CacheRoot) -and (Test-Path -LiteralPath $CacheRoot)) {
        $keyDir = Join-Path $CacheRoot "$safeApp\$verTag-$archTag"
        if (-not [string]::IsNullOrWhiteSpace($FileName)) {
            $p1 = Join-Path $keyDir $FileName
            if (Test-Path -LiteralPath $p1) { $candidates.Add($p1) }
        }

    }

    foreach ($candPath in $candidates) {
        try {
            $check = Test-DownloadedArtifact -FilePath $candPath -ExpectedType $ExpectedType -ExpectedSha256 $ExpectedSha256 -ExpectedFiles $ExpectedFiles
            if ($check.Valid) {
                $srcLabel = if ($RescuePackageDirs | Where-Object { $_ -and $candPath.StartsWith($_, [StringComparison]::OrdinalIgnoreCase) }) { 'rescue_local' } else { 'cache' }
                return [pscustomobject]@{
                    Found      = $true
                    Path       = $candPath
                    Bytes      = (Get-Item -LiteralPath $candPath).Length
                    SourceType = $srcLabel
                }
            }
        } catch {}
    }
    return [pscustomobject]@{ Found = $false; Path = ''; Bytes = 0; SourceType = '' }
}

function Save-CachedArtifact {
    param(
        [string]$CacheRoot,
        [string]$AppId,
        [string]$Version = '',
        [string]$Arch = 'x64',
        [string]$SourceType = '',
        [string]$SourceFilePath,
        [string]$FileName = '',
        $RunnerConfig = $null
    )
    if ($RunnerConfig -and $RunnerConfig.cache -and ($null -ne $RunnerConfig.cache.enabled) -and (-not [bool]$RunnerConfig.cache.enabled)) {
        return
    }
    if ([string]::IsNullOrWhiteSpace($CacheRoot) -or -not (Test-Path -LiteralPath $SourceFilePath)) { return }
    try {
        $safeApp = Get-SafeFileName $AppId
        $verTag = if ([string]::IsNullOrWhiteSpace($Version)) { 'latest' } else { Get-SafeFileName $Version }
        $archTag = if ([string]::IsNullOrWhiteSpace($Arch)) { 'any' } else { Get-SafeFileName $Arch }
        $destDir = Join-Path $CacheRoot "$safeApp\$verTag-$archTag"
        New-Item -ItemType Directory -Path $destDir -Force | Out-Null
        $leaf = if (-not [string]::IsNullOrWhiteSpace($FileName)) { Get-SafeFileName $FileName } else { Get-SafeFileName ([IO.Path]::GetFileName($SourceFilePath)) }
        $destFile = Join-Path $destDir $leaf
        $lockName = 'Local\HACHIHI_Cache_' + (Get-SafeFileName "$safeApp-$verTag-$archTag")
        $mtx = New-Object System.Threading.Mutex($false, $lockName)
        $owned = $false
        try {
            try { $owned = $mtx.WaitOne(5000) } catch [System.Threading.AbandonedMutexException] { $owned = $true }
            if ($owned) {
                $tmpDest = "$destFile.tmp-" + [Guid]::NewGuid().ToString('N').Substring(0, 6)
                Copy-Item -LiteralPath $SourceFilePath -Destination $tmpDest -Force -ErrorAction Stop
                Move-Item -LiteralPath $tmpDest -Destination $destFile -Force -ErrorAction Stop
                $meta = [ordered]@{
                    app_id        = $AppId
                    version       = $Version
                    architecture  = $Arch
                    source        = $SourceType
                    file_name     = $leaf
                    downloaded_at = (Get-Date).ToString('o')
                    size_bytes    = (Get-Item -LiteralPath $destFile).Length
                }
                Write-AtomicJsonFile -Path (Join-Path $destDir 'metadata.json') -Object $meta -Depth 4
            }
        } finally {
            if ($owned) { try { $mtx.ReleaseMutex() } catch {} }
            try { $mtx.Dispose() } catch {}
        }
    } catch {}
}

function Invoke-CachePrune {
    param([string]$CacheRoot, $RunnerConfig = $null)
    if ([string]::IsNullOrWhiteSpace($CacheRoot) -or -not (Test-Path -LiteralPath $CacheRoot)) { return }
    # V2.1: disable automatic destructive pruning until ownership and ACL can be verified.
    # External packages are read-only; never delete arbitrary files from an elevated runner.
    return
}

function Get-SessionsRootDir {
    $base = Get-HachihiProgramDataBase
    $dir = Join-Path $base 'Sessions'
    New-Item -ItemType Directory -Path $dir -Force -ErrorAction SilentlyContinue | Out-Null
    return $dir
}

function Save-SessionCheckpoint {
    param(
        [string]$SessionFilePath,
        [hashtable]$State
    )
    if ([string]::IsNullOrWhiteSpace($SessionFilePath) -or $null -eq $State) { return }
    try {
        $State['updatedAt'] = (Get-Date).ToString('o')
        Write-AtomicJsonFile -Path $SessionFilePath -Object $State -Depth 10
    } catch {}
}

function Find-ResumableSessions {
    param([int]$MaxAgeDays = 7)
    $dir = Get-SessionsRootDir
    $found = New-Object System.Collections.Generic.List[object]
    if (-not (Test-Path -LiteralPath $dir)) { return @() }
    $cutoff = (Get-Date).AddDays(-$MaxAgeDays)
    foreach ($sub in (Get-ChildItem -LiteralPath $dir -Directory -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)) {
        $stateFile = Join-Path $sub.FullName 'state.json'
        if (-not (Test-Path -LiteralPath $stateFile)) { continue }
        try {
            $fi = Get-Item -LiteralPath $stateFile
            if ($fi.LastWriteTime -lt $cutoff) { continue }
            $obj = Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($obj -and $obj.status -in @('running', 'paused', 'pausing', 'stopped', 'interrupted')) {
                $pending = @($obj.apps | Where-Object { $_.status -notin @('success', 'already_installed', 'skipped', 'reboot_required') })
                if ($pending.Count -gt 0) {
                    $found.Add([pscustomobject]@{
                        SessionId    = [string]$obj.sessionId
                        StatePath    = $stateFile
                        SelectionPath = [string]$obj.selectionPath
                        UpdatedAt    = [string]$obj.updatedAt
                        Status       = [string]$obj.status
                        TotalApps    = @($obj.apps).Count
                        PendingCount = $pending.Count
                        StateObject  = $obj
                    })
                }
            }
        } catch {}
    }
    return $found.ToArray()
}

function Initialize-NativeProcessApi {
    if (-not ([System.Management.Automation.PSTypeName]'Hachihi.NativeProcess').Type) {
        Add-Type -TypeDefinition @'
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace Hachihi {
    public sealed class TrackedProcResult {
        public int ExitCode;
        public string[] Output;
    }

    public static class NativeProcess {
        public static volatile bool StopRequested = false;
        public static volatile bool EmergencyClosed = false;
        public static volatile string StopReason = "";
        public static readonly ConcurrentDictionary<int, byte> ActivePids = new ConcurrentDictionary<int, byte>();
        public static readonly ConcurrentDictionary<int, int> ActivePidByAppIndex = new ConcurrentDictionary<int, int>();
        public static readonly ConcurrentDictionary<string, byte> CancelledAppIds = new ConcurrentDictionary<string, byte>(StringComparer.OrdinalIgnoreCase);

        private delegate bool ConsoleCtrlDelegate(int ctrlType);
        private static ConsoleCtrlDelegate _ctrlHandler;
        private static bool _ctrlHooked = false;

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetConsoleCtrlHandler(ConsoleCtrlDelegate handlerRoutine, bool add);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr CreateToolhelp32Snapshot(uint dwFlags, uint th32ProcessID);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Auto)]
        private static extern bool Process32First(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Auto)]
        private static extern bool Process32Next(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
        private struct PROCESSENTRY32 {
            public uint dwSize;
            public uint cntUsage;
            public uint th32ProcessID;
            public IntPtr th32DefaultHeapID;
            public uint th32ModuleID;
            public uint cntThreads;
            public uint th32ParentProcessID;
            public int pcPriClassBase;
            public uint dwFlags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
            public string szExeFile;
        }

        private const uint TH32CS_SNAPPROCESS = 0x00000002;

        public static void RegisterPid(int pid, int appIndex) {
            if (pid > 0) {
                ActivePids[pid] = 1;
                if (appIndex >= 0) ActivePidByAppIndex[appIndex] = pid;
            }
        }

        public static void UnregisterPid(int pid, int appIndex) {
            byte ignored;
            ActivePids.TryRemove(pid, out ignored);
            if (appIndex >= 0) {
                int removedPid;
                ActivePidByAppIndex.TryRemove(appIndex, out removedPid);
            }
        }

        public static void CancelApp(string appId) {
            if (!string.IsNullOrEmpty(appId)) CancelledAppIds[appId] = 1;
        }

        public static void KillAppIndex(int appIndex) {
            int pid;
            if (appIndex >= 0 && ActivePidByAppIndex.TryGetValue(appIndex, out pid) && pid > 0) {
                KillProcessTree(pid);
                int removedPid;
                ActivePidByAppIndex.TryRemove(appIndex, out removedPid);
            }
        }

        public static void ResetSessionState() {
            StopRequested = false;
            EmergencyClosed = false;
            StopReason = "";
            CancelledAppIds.Clear();
            ActivePidByAppIndex.Clear();
            ActivePids.Clear();
        }

        public static void KillProcessTree(int rootPid) {
            if (rootPid <= 0) return;
            List<int> killOrder = new List<int>();
            try {
                Dictionary<int, List<int>> childrenByParent = new Dictionary<int, List<int>>();
                IntPtr snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
                if (snap != IntPtr.Zero && snap.ToInt64() != -1) {
                    try {
                        PROCESSENTRY32 entry = new PROCESSENTRY32();
                        entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
                        if (Process32First(snap, ref entry)) {
                            do {
                                int pid = (int)entry.th32ProcessID;
                                int ppid = (int)entry.th32ParentProcessID;
                                List<int> list;
                                if (!childrenByParent.TryGetValue(ppid, out list)) {
                                    list = new List<int>();
                                    childrenByParent[ppid] = list;
                                }
                                list.Add(pid);
                            } while (Process32Next(snap, ref entry));
                        }
                    } finally {
                        CloseHandle(snap);
                    }
                }

                HashSet<int> visited = new HashSet<int>();
                Queue<int> q = new Queue<int>();
                q.Enqueue(rootPid);
                visited.Add(rootPid);
                while (q.Count > 0) {
                    int cur = q.Dequeue();
                    killOrder.Add(cur);
                    List<int> kids;
                    if (childrenByParent.TryGetValue(cur, out kids)) {
                        foreach (int k in kids) {
                            if (visited.Add(k)) q.Enqueue(k);
                        }
                    }
                }
            } catch {
                killOrder.Add(rootPid);
            }

            for (int i = killOrder.Count - 1; i >= 0; i--) {
                int pid = killOrder[i];
                try {
                    using (Process p = Process.GetProcessById(pid)) {
                        if (!p.HasExited) {
                            p.Kill();
                        }
                    }
                } catch {}
            }
            byte ignored;
            ActivePids.TryRemove(rootPid, out ignored);
        }

        public static void KillAllRegisteredTrees() {
            int[] pids = new int[ActivePids.Count];
            ActivePids.Keys.CopyTo(pids, 0);
            foreach (int pid in pids) {
                KillProcessTree(pid);
            }
            ActivePidByAppIndex.Clear();
        }

        public static TrackedProcResult RunTracked(string filePath, string argLine, int appIndex, string appId, int timeoutSeconds) {
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = filePath;
            psi.Arguments = argLine ?? "";
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;

            ConcurrentQueue<string> lines = new ConcurrentQueue<string>();
            DateTime startUtc = DateTime.UtcNow;
            using (Process proc = new Process()) {
                proc.StartInfo = psi;
                if (!proc.Start()) {
                    throw new InvalidOperationException("Không khởi chạy được tiến trình " + filePath);
                }
                int pid = proc.Id;
                RegisterPid(pid, appIndex);

                Thread outThread = new Thread(() => {
                    try {
                        string line;
                        while ((line = proc.StandardOutput.ReadLine()) != null) {
                            lines.Enqueue(line);
                        }
                    } catch {}
                });
                Thread errThread = new Thread(() => {
                    try {
                        string line;
                        while ((line = proc.StandardError.ReadLine()) != null) {
                            lines.Enqueue(line);
                        }
                    } catch {}
                });
                outThread.IsBackground = true;
                errThread.IsBackground = true;
                outThread.Start();
                errThread.Start();

                try {
                    while (!proc.WaitForExit(150)) {
                        bool appCancelled = !string.IsNullOrEmpty(appId) && CancelledAppIds.ContainsKey(appId);
                        if (StopRequested || appCancelled) {
                            KillProcessTree(pid);
                            try { proc.WaitForExit(1000); } catch {}
                            throw new OperationCanceledException("Đã dừng tiến trình cài đặt theo yêu cầu.");
                        }
                        if (timeoutSeconds > 0 && (DateTime.UtcNow - startUtc).TotalSeconds > timeoutSeconds) {
                            KillProcessTree(pid);
                            try { proc.WaitForExit(1000); } catch {}
                            throw new TimeoutException("Tiến trình vượt quá thời gian cho phép (" + timeoutSeconds + " giây).");
                        }
                    }
                    proc.WaitForExit();
                    outThread.Join(1000);
                    errThread.Join(1000);
                    return new TrackedProcResult {
                        ExitCode = proc.ExitCode,
                        Output = lines.ToArray()
                    };
                } finally {
                    UnregisterPid(pid, appIndex);
                }
            }
        }

        private static bool OnConsoleCtrl(int ctrlType) {
            if (ctrlType == 0 || ctrlType == 1 || ctrlType == 2 || ctrlType == 6) {
                StopRequested = true;
                if (ctrlType == 2 || ctrlType == 6) {
                    EmergencyClosed = true;
                    StopReason = "Cửa sổ CMD đã bị đóng";
                    KillAllRegisteredTrees();
                    Thread.Sleep(250);
                    return false;
                }
                StopReason = ctrlType == 1
                    ? "Người dùng nhấn Ctrl+Break trong CMD"
                    : "Người dùng nhấn Ctrl+C trong CMD";
                KillAllRegisteredTrees();
                return true;
            }
            return false;
        }

        public static void InstallCtrlHandler() {
            if (_ctrlHooked) return;
            _ctrlHandler = new ConsoleCtrlDelegate(OnConsoleCtrl);
            _ctrlHooked = SetConsoleCtrlHandler(_ctrlHandler, true);
        }
    }
}
'@ -ErrorAction Stop
    }
}

function Invoke-TrackedProcess {
    param(
        [string]$FilePath,
        [string[]]$ArgumentList = @(),
        [hashtable]$LiveSync = $null,
        [int]$AppIndex = -1,
        [string]$AppId = '',
        [int]$TimeoutSeconds = 1200
    )
    Initialize-NativeProcessApi
    $argLine = (@($ArgumentList | ForEach-Object { Format-WinArg ([string]$_) }) -join ' ')
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $res = [Hachihi.NativeProcess]::RunTracked($FilePath, $argLine, $AppIndex, $AppId, $TimeoutSeconds)
    $sw.Stop()
    return [pscustomobject]@{
        ExitCode   = [int]$res.ExitCode
        Output     = $res.Output
        DurationMs = [long]$sw.ElapsedMilliseconds
    }
}

function Initialize-NativeFontApi {
    if (-not ([System.Management.Automation.PSTypeName]'Hachihi.NativeFont').Type) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace Hachihi {
    public static class NativeFont {
        [DllImport("gdi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern int AddFontResourceW(string lpFileName);
        [DllImport("gdi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern bool RemoveFontResourceW(string lpFileName);
        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        public static extern bool SendNotifyMessageW(IntPtr hWnd, uint Msg, UIntPtr wParam, IntPtr lParam);
    }
}
'@ -ErrorAction Stop
    }
}

function Register-WindowsFontSession {
    param([string[]]$FontPaths)
    if (-not $FontPaths -or $FontPaths.Count -eq 0) { return }
    try {
        Initialize-NativeFontApi
        $added = 0
        foreach ($fp in $FontPaths) {
            if ([Hachihi.NativeFont]::AddFontResourceW($fp) -gt 0) { $added++ }
        }
        if ($added -gt 0) {
            [void][Hachihi.NativeFont]::SendNotifyMessageW([IntPtr]0xffff, 0x001D, [UIntPtr]::Zero, [IntPtr]::Zero)
        }
    } catch {}
}

function Install-FontPackage {
    param(
        $App,
        [string]$SelectionOrigin = '',
        $FontWriteLock = $null,
        [scriptblock]$OnStage = $null,
        [hashtable]$LiveSync = $null,
        $SelectionRepositories = $null,
        [string[]]$ConfigSearchDirs = @(),
        $RunnerConfig = $null,
        [string]$SessionId = '',
        [string]$CacheRoot = '',
        [string]$EffectiveLocalAppData = ''
    )
    $appName = if ([string]::IsNullOrWhiteSpace([string]$App.name)) { [string]$App.id } else { [string]$App.name }
    $appIdStr = [string]$App.id
    $urls = @()
    if ($App.downloadUrls) {
        foreach ($u in $App.downloadUrls) {
            if (-not [string]::IsNullOrWhiteSpace([string]$u)) { $urls += [string]$u }
        }
    }
    if ($urls.Count -eq 0 -and -not [string]::IsNullOrWhiteSpace([string]$App.downloadUrl)) {
        $urls += [string]$App.downloadUrl
    }
    if ($urls.Count -eq 0 -and -not $App.sources) {
        throw 'Font chưa có nguồn tải hoặc downloadUrl trong catalog.'
    }

    $work = Join-Path $env:TEMP ('HCH-Font-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $work -Force | Out-Null
    $workFull = [IO.Path]::GetFullPath($work)
    $workPrefix = if ($workFull.EndsWith([IO.Path]::DirectorySeparatorChar)) { $workFull } else { $workFull + [IO.Path]::DirectorySeparatorChar }

    $downloadedFrom = ''
    $downloadErrors = New-Object System.Collections.Generic.List[string]
    try {
        $fontFiles = @()
        [long]$totalExtractedBytes = 0
        [int]$extractedFontCount = 0

        if ($App.sources -or $urls.Count -le 1) {
            $singleUrl = if ($urls.Count -eq 1) { $urls[0] } else { '' }
            $singleLeaf = if ($singleUrl) { [IO.Path]::GetFileName(($singleUrl -split '\?')[0]) } else { (Get-SafeFileName $appIdStr) + '.zip' }
            if ([string]::IsNullOrWhiteSpace($singleLeaf)) { $singleLeaf = (Get-SafeFileName $appIdStr) + '.zip' }
            $expectedType = if ($singleLeaf -match '\.(ttf|otf|ttc)$') { $Matches[1].ToLowerInvariant() } else { 'zip' }
            $repoConfig = Get-RepositoryConfig -SelectionRepositories $SelectionRepositories -ConfigSearchDirs $ConfigSearchDirs
            $dlResult = Invoke-ManagedDownload -App $App -RepositoryConfig $repoConfig -RunnerConfig $RunnerConfig -SelectionOrigin $SelectionOrigin -SessionId $SessionId -CacheRoot $CacheRoot -ConfigSearchDirs $ConfigSearchDirs -OnStage $OnStage -LiveSync $LiveSync -ExpectedType $expectedType -FileNameOverride $singleLeaf -FallbackUrl $singleUrl
            if (-not $dlResult.success) {
                throw $dlResult.error_message
            }
            $downloadedFrom = $dlResult.source
            $download = $dlResult.local_path
            $ext = [IO.Path]::GetExtension($download).ToLowerInvariant()
            if ($ext -eq '.zip') {
                Add-Type -AssemblyName System.IO.Compression.FileSystem
                $archive = [IO.Compression.ZipFile]::OpenRead($download)
                try {
                    if ($archive.Entries.Count -gt ($script:MaxFontZipEntries * 4)) {
                        throw 'Gói ZIP font chứa quá nhiều mục vượt ngưỡng an toàn.'
                    }
                    foreach ($entry in $archive.Entries) {
                        if ([string]::IsNullOrWhiteSpace($entry.Name)) { continue }
                        $entryExt = [IO.Path]::GetExtension($entry.Name).ToLowerInvariant()
                        if ($entryExt -notin @('.ttf','.otf','.ttc')) { continue }
                        $extractedFontCount++
                        if ($extractedFontCount -gt $script:MaxFontZipEntries) {
                            throw "Số lượng tệp font giải nén vượt quá giới hạn ($($script:MaxFontZipEntries) tệp)."
                        }
                        if ($entry.Length -gt $script:MaxFontExtractEntryBytes) {
                            throw ("Tệp font '$($entry.Name)' vượt quá giới hạn giải nén {0:N0} MB." -f ($script:MaxFontExtractEntryBytes / 1MB))
                        }
                        $safeLeaf = Get-SafeFileName $entry.Name
                        $dest = Join-Path $work $safeLeaf
                        if (Test-Path -LiteralPath $dest) { $dest = Join-Path $work ("$extractedFontCount-$safeLeaf") }
                        $destFull = [IO.Path]::GetFullPath($dest)
                        if (-not $destFull.StartsWith($workPrefix, [StringComparison]::OrdinalIgnoreCase)) {
                            throw 'Đường dẫn tệp trong gói ZIP không hợp lệ.'
                        }
                        $entryStream = $null; $outStream = $null; [long]$entryBytes = 0; $buf = New-Object byte[] 65536
                        try {
                            $entryStream = $entry.Open()
                            $outStream = [IO.File]::Create($destFull)
                            while (($r = $entryStream.Read($buf, 0, $buf.Length)) -gt 0) {
                                $entryBytes += $r
                                $totalExtractedBytes += $r
                                if ($entryBytes -gt $script:MaxFontExtractEntryBytes -or $totalExtractedBytes -gt $script:MaxFontPackExtractBytes) {
                                    throw 'Dung lượng giải nén font vượt ngưỡng cho phép.'
                                }
                                $outStream.Write($buf, 0, $r)
                            }
                        } catch {
                            if ($outStream) { $outStream.Dispose(); $outStream = $null }
                            Remove-Item -LiteralPath $destFull -Force -ErrorAction SilentlyContinue
                            throw
                        } finally {
                            if ($outStream) { $outStream.Dispose() }
                            if ($entryStream) { $entryStream.Dispose() }
                        }
                        $fontFiles += $destFull
                    }
                } finally { $archive.Dispose() }
            } elseif ($ext -in @('.ttf','.otf','.ttc')) {
                $fontFiles += $download
            } else {
                throw 'Định dạng font không hỗ trợ. Chỉ nhận .ttf, .otf, .ttc hoặc .zip.'
            }
        } else {
            $repoConfig = Get-RepositoryConfig -SelectionRepositories $SelectionRepositories -ConfigSearchDirs $ConfigSearchDirs
            $urlIndex = 0
            foreach ($rawUrl in $urls) {
                $urlIndex++
                $leaf = [IO.Path]::GetFileName(($rawUrl -split '\?')[0])
                if ([string]::IsNullOrWhiteSpace($leaf)) { $leaf = "font-$urlIndex.ttf" }
                $fExt = if ($leaf -match '\.(zip|ttf|otf|ttc)$') { $Matches[1].ToLowerInvariant() } else { 'ttf' }
                $subApp = [pscustomobject]@{ id = "$appIdStr-$urlIndex"; name = $appName; sha256 = ''; version = '1.0' }
                $dlSub = Invoke-ManagedDownload -App $subApp -RepositoryConfig $repoConfig -RunnerConfig $RunnerConfig -SelectionOrigin $SelectionOrigin -SessionId $SessionId -CacheRoot $CacheRoot -ConfigSearchDirs $ConfigSearchDirs -OnStage $OnStage -LiveSync $LiveSync -ExpectedType $fExt -FileNameOverride $leaf -FallbackUrl $rawUrl
                if ($dlSub.success) {
                    $downloadedFrom = $dlSub.source
                    $fontFiles += $dlSub.local_path
                } else {
                    $downloadErrors.Add("${leaf}: $($dlSub.error_message)")
                }
            }
        }
        if ($fontFiles.Count -eq 0) {
            $errMsg = if ($downloadErrors.Count -gt 0) { $downloadErrors -join ' | ' } else { 'Không tìm thấy file TTF/OTF/TTC trong gói tải về.' }
            throw $errMsg
        }

        $installedCount = 0
        $skippedCount = 0
        $registeredPaths = @()

        $fontLockTaken = $false
        if ($null -ne $FontWriteLock) {
            [System.Threading.Monitor]::Enter($FontWriteLock, [ref]$fontLockTaken)
        }
        try {
            if ($OnStage) {
                & $OnStage $null "Đang cài đặt $($fontFiles.Count) tệp font vào Windows…" 'installing'
            }
            $baseLocalAppData = if (-not [string]::IsNullOrWhiteSpace($EffectiveLocalAppData)) { $EffectiveLocalAppData } elseif (-not [string]::IsNullOrWhiteSpace($script:EffectiveLocalAppData)) { $script:EffectiveLocalAppData } else { $env:LOCALAPPDATA }
            $fontDir = Join-Path $baseLocalAppData 'Microsoft\Windows\Fonts'
            $sysFontDir = Join-Path $env:WINDIR 'Fonts'
            New-Item -ItemType Directory -Path $fontDir -Force | Out-Null
            if ($EffectiveLocalAppData -and -not [string]::Equals($EffectiveLocalAppData.TrimEnd('\'), $env:LOCALAPPDATA.TrimEnd('\'), [StringComparison]::OrdinalIgnoreCase)) {
                throw 'Font cá nhân cần chạy dưới đúng tài khoản Windows; không ghi HKCU của Administrator khác.'
            }
            $regPath = 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Fonts'
            if (-not (Test-Path $regPath)) { New-Item -Path $regPath -Force | Out-Null }

            $existingProps = $null
            try { $existingProps = Get-ItemProperty -LiteralPath $regPath -ErrorAction SilentlyContinue } catch {}
            $registeredTargetPaths = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
            $registeredLeafNames = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
            foreach ($regProbe in @($regPath, 'HKLM:\Software\Microsoft\Windows NT\CurrentVersion\Fonts')) {
                try {
                    if (Test-Path -LiteralPath $regProbe) {
                        $props = Get-ItemProperty -LiteralPath $regProbe -ErrorAction SilentlyContinue
                        if ($props) {
                            foreach ($p in $props.PSObject.Properties) {
                                if ($p.Name -in @('PSPath','PSParentPath','PSChildName','PSDrive','PSProvider')) { continue }
                                $valStr = [string]$p.Value
                                if ([string]::IsNullOrWhiteSpace($valStr)) { continue }
                                [void]$registeredTargetPaths.Add($valStr.Trim())
                                [void]$registeredLeafNames.Add([IO.Path]::GetFileName($valStr.Trim()))
                            }
                        }
                    }
                } catch {}
            }

            foreach ($font in $fontFiles) {
                $fontName = [IO.Path]::GetFileName($font)
                $target = Join-Path $fontDir $fontName
                $sysTarget = Join-Path $sysFontDir $fontName
                $extLower = [IO.Path]::GetExtension($fontName).ToLowerInvariant()
                $displayName = if ($extLower -eq '.otf') {
                    [IO.Path]::GetFileNameWithoutExtension($fontName) + ' (OpenType)'
                } else {
                    [IO.Path]::GetFileNameWithoutExtension($fontName) + ' (TrueType)'
                }
                $currentVal = $null
                if ($existingProps -and ($existingProps.PSObject.Properties.Name -contains $displayName)) {
                    $currentVal = [string]$existingProps.$displayName
                }

                $userFontExists = Test-Path -LiteralPath $target
                $sysFontExists = Test-Path -LiteralPath $sysTarget
                $alreadyRegistered = (
                    ($currentVal -eq $target) -or
                    $registeredTargetPaths.Contains($target) -or
                    $registeredLeafNames.Contains($fontName)
                )

                if (($userFontExists -or $sysFontExists) -and $alreadyRegistered) {
                    $skippedCount++
                    Write-LogFile "Font đã cài sẵn: $fontName" -AppId $appIdStr -Phase 'verify'
                    continue
                }

                if ($userFontExists) {
                    $sameContent = $false
                    try {
                        if ((Get-Item -LiteralPath $font).Length -eq (Get-Item -LiteralPath $target).Length) {
                            $sameContent = (Get-Sha256 $font) -eq (Get-Sha256 $target)
                        }
                    } catch {}
                    if ($sameContent) {
                        New-ItemProperty -Path $regPath -Name $displayName -Value $target -PropertyType String -Force | Out-Null
                        [void]$registeredTargetPaths.Add($target)
                        [void]$registeredLeafNames.Add($fontName)
                        $registeredPaths += $target
                        $skippedCount++
                        continue
                    }
                }

                $copied = $false
                $skipLockedFont = $false
                try {
                    Copy-Item -LiteralPath $font -Destination $target -Force -ErrorAction Stop
                    $copied = $true
                } catch {
                    $ex = $_.Exception
                    $inner = if ($ex -and $ex.PSObject.Properties['ErrorRecord'] -and $ex.ErrorRecord.Exception) { $ex.ErrorRecord.Exception } else { $ex }
                    $isLockOrAccess = ($inner -is [System.IO.IOException]) -or ($inner -is [System.UnauthorizedAccessException]) -or ($ex -is [System.IO.IOException]) -or ($ex -is [System.UnauthorizedAccessException]) -or ($_.Exception.Message -match 'being used by another process|access.*denied|sharing violation')
                    if (-not $isLockOrAccess) { throw }
                    try {
                        Initialize-NativeFontApi
                        if ([Hachihi.NativeFont]::RemoveFontResourceW($target)) {
                            [void][Hachihi.NativeFont]::SendNotifyMessageW([IntPtr]0xffff, 0x001D, [UIntPtr]::Zero, [IntPtr]::Zero)
                            Start-Sleep -Milliseconds 80
                        }
                        Copy-Item -LiteralPath $font -Destination $target -Force -ErrorAction Stop
                        $copied = $true
                    } catch {
                        if (Test-Path -LiteralPath $target) {
                            if (-not $registeredTargetPaths.Contains($target)) {
                                New-ItemProperty -Path $regPath -Name $displayName -Value $target -PropertyType String -Force | Out-Null
                                [void]$registeredTargetPaths.Add($target)
                                [void]$registeredLeafNames.Add($fontName)
                            }
                            $skippedCount++
                            $skipLockedFont = $true
                            Write-LogFile "Font đang được Windows sử dụng, giữ nguyên bản đã cài: $fontName" 'WARN' -AppId $appIdStr
                        } else {
                            throw
                        }
                    }
                }
                if ($skipLockedFont) { continue }
                if ($copied) {
                    New-ItemProperty -Path $regPath -Name $displayName -Value $target -PropertyType String -Force | Out-Null
                    [void]$registeredTargetPaths.Add($target)
                    [void]$registeredLeafNames.Add($fontName)
                    $registeredPaths += $target
                    $installedCount++
                    Write-LogFile "Đã cài font: $fontName -> $target" -AppId $appIdStr -Phase 'install'
                }
            }
            if ($registeredPaths.Count -gt 0) {
                Register-WindowsFontSession -FontPaths $registeredPaths
            }
        } finally {
            if ($fontLockTaken -and $null -ne $FontWriteLock) {
                [System.Threading.Monitor]::Exit($FontWriteLock)
            }
        }

        if ($downloadErrors.Count -gt 0 -and ($installedCount -gt 0 -or $skippedCount -gt 0)) {
            return @{ Status = 'SuccessWithWarning'; CheckState = 'installed'; Source = $downloadedFrom; Message = "Đã cài $installedCount font (bỏ qua $skippedCount); lỗi tải $($downloadErrors.Count) file phụ" }
        }
        if ($installedCount -eq 0 -and $skippedCount -gt 0) {
            return @{ Status = 'AlreadyInstalled'; CheckState = 'up_to_date'; Source = $downloadedFrom; Message = "Đã có sẵn $skippedCount file font trên máy (bỏ qua)" }
        }
        if ($installedCount -gt 0 -and $skippedCount -gt 0) {
            return @{ Status = 'Success'; CheckState = 'not_installed'; Source = $downloadedFrom; Message = "Đã cài $installedCount file font mới (bỏ qua $skippedCount font đã có sẵn)" }
        }
        return @{ Status = 'Success'; CheckState = 'not_installed'; Source = $downloadedFrom; Message = "Đã cài $installedCount file font vào Windows (từ $downloadedFrom)" }
    } finally { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
}

function Resolve-GoogleDriveDownloadUrl {
    param([string]$Url)
    $trimmed = ([string]$Url).Trim()
    if ($trimmed -match '^https?://drive\.google\.com/file/d/([A-Za-z0-9_-]+)') {
        $fileId = $Matches[1]
        return [pscustomobject]@{
            Url    = "https://drive.google.com/uc?export=download&id=$fileId"
            FileId = $fileId
        }
    }
    if ($trimmed -match '^https?://drive\.google\.com/(?:open|uc)\?.*[?&]id=([A-Za-z0-9_-]+)' -or $trimmed -match '^https?://drive\.google\.com/(?:open|uc)\?id=([A-Za-z0-9_-]+)') {
        $fileId = $Matches[1]
        return [pscustomobject]@{
            Url    = if ($trimmed -match '/open\?') { "https://drive.google.com/uc?export=download&id=$fileId" } else { $trimmed }
            FileId = $fileId
        }
    }
    if ($trimmed -match '^https?://drive\.usercontent\.google\.com/.*[?&]id=([A-Za-z0-9_-]+)') {
        return [pscustomobject]@{
            Url    = $trimmed
            FileId = $Matches[1]
        }
    }
    return [pscustomobject]@{
        Url    = $trimmed
        FileId = ''
    }
}

function Test-BinarySignature {
    param([string]$FilePath)
    try {
        $sig = Get-AuthenticodeSignature -LiteralPath $FilePath -ErrorAction Stop
        return [pscustomobject]@{
            Checked   = $true
            IsSigned  = ($sig.Status -ne [System.Management.Automation.SignatureStatus]::NotSigned)
            IsValid   = ($sig.Status -eq [System.Management.Automation.SignatureStatus]::Valid)
            Status    = [string]$sig.Status
            Publisher = if ($sig.SignerCertificate) { [string]$sig.SignerCertificate.Subject } else { '' }
        }
    } catch {
        return [pscustomobject]@{ Checked = $false; IsSigned = $false; IsValid = $false; Status = 'Unknown'; Publisher = '' }
    }
}

function Test-DownloadedArtifact {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [string]$ExpectedType = '',
        [string]$ExpectedSha256 = '',
        [string[]]$ExpectedFiles = @(),
        [long]$MaxDownloadBytes = 524288000,
        [long]$MaxExtractBytes = 524288000,
        [bool]$RequireSignature = $false
    )
    if (-not (Test-Path -LiteralPath $FilePath)) {
        return [pscustomobject]@{ Valid = $false; ErrorCode = 'FILE_MISSING'; Message = 'Tệp tải về không tồn tại.' }
    }
    $item = Get-Item -LiteralPath $FilePath -ErrorAction Stop
    if ($item.Length -le 0) {
        return [pscustomobject]@{ Valid = $false; ErrorCode = 'EMPTY_FILE'; Message = 'Tệp tải về có dung lượng bằng 0.' }
    }
    if ($MaxDownloadBytes -gt 0 -and $item.Length -gt $MaxDownloadBytes) {
        return [pscustomobject]@{ Valid = $false; ErrorCode = 'FILE_TOO_LARGE'; Message = ("Tệp vượt quá giới hạn {0:N0} MB." -f ($MaxDownloadBytes / 1MB)) }
    }

    $headBytes = New-Object byte[] 256
    $fs = [System.IO.File]::OpenRead($FilePath)
    try {
        $headRead = $fs.Read($headBytes, 0, $headBytes.Length)
    } finally {
        $fs.Dispose()
    }
    $headText = ''
    try { $headText = ([System.Text.Encoding]::UTF8.GetString($headBytes, 0, $headRead)).TrimStart() } catch {}
    if ($headText -match '^(?i)(<!DOCTYPE|<html|<head|<body|<script|<\?xml)') {
        return [pscustomobject]@{ Valid = $false; ErrorCode = 'HTML_INSTEAD_OF_BINARY'; Message = 'Máy chủ trả về trang HTML thay vì tệp cài đặt hợp lệ.' }
    }

    $ext = [IO.Path]::GetExtension($FilePath).ToLowerInvariant().TrimStart('.')
    $typeNorm = if (-not [string]::IsNullOrWhiteSpace($ExpectedType)) { $ExpectedType.ToLowerInvariant().TrimStart('.') } else { $ext }

    if ($typeNorm -eq 'zip') {
        if ($headRead -lt 2 -or $headBytes[0] -ne 0x50 -or $headBytes[1] -ne 0x4B) {
            return [pscustomobject]@{ Valid = $false; ErrorCode = 'INVALID_ZIP_MAGIC'; Message = 'Tệp tải về không phải định dạng ZIP hợp lệ.' }
        }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $archive = $null
        try {
            $archive = [IO.Compression.ZipFile]::OpenRead($FilePath)
            if ($archive.Entries.Count -eq 0) {
                return [pscustomobject]@{ Valid = $false; ErrorCode = 'EMPTY_ZIP'; Message = 'Gói ZIP rỗng, không chứa tệp nào.' }
            }
            [long]$uncompressedTotal = 0
            $entryNames = New-Object System.Collections.Generic.List[string]
            foreach ($entry in $archive.Entries) {
                if ($entry.FullName -match '(^|[\\/])\.\.([\\/]|$)' -or $entry.FullName.Contains(':') -or [IO.Path]::IsPathRooted($entry.FullName)) {
                    return [pscustomobject]@{ Valid = $false; ErrorCode = 'ZIP_PATH_TRAVERSAL'; Message = 'Gói ZIP chứa đường dẫn tệp không an toàn.' }
                }
                $uncompressedTotal += [long]$entry.Length
                if ($MaxExtractBytes -gt 0 -and $uncompressedTotal -gt $MaxExtractBytes) {
                    return [pscustomobject]@{ Valid = $false; ErrorCode = 'ZIP_BOMB_LIMIT'; Message = 'Tổng dung lượng giải nén ZIP vượt quá ngưỡng an toàn.' }
                }
                if ($entry.Name) {
                    $entryNames.Add($entry.Name)
                    $entryStream = $entry.Open()
                    try {
                        $buf = New-Object byte[] 65536
                        [long]$entryRead = 0
                        while (($readCount = $entryStream.Read($buf, 0, $buf.Length)) -gt 0) {
                            $entryRead += $readCount
                            if ($entryRead -gt $entry.Length) { throw 'ZIP entry exceeds declared length.' }
                        }
                        if ($entryRead -ne $entry.Length) { throw 'ZIP entry truncated.' }
                    } finally { $entryStream.Dispose() }
                }
            }
            if ($ExpectedFiles -and $ExpectedFiles.Count -gt 0) {
                foreach ($reqFile in $ExpectedFiles) {
                    if ([string]::IsNullOrWhiteSpace($reqFile)) { continue }
                    $matched = @($entryNames | Where-Object { [string]::Equals($_, $reqFile, [StringComparison]::OrdinalIgnoreCase) })
                    if ($matched.Count -eq 0) {
                        return [pscustomobject]@{ Valid = $false; ErrorCode = 'MISSING_EXPECTED_FILE'; Message = "Gói ZIP thiếu tệp bắt buộc '$reqFile'." }
                    }
                }
            }
        } catch {
            return [pscustomobject]@{ Valid = $false; ErrorCode = 'CORRUPT_ZIP'; Message = "Gói ZIP bị lỗi: $($_.Exception.Message)" }
        } finally {
            if ($archive) { $archive.Dispose() }
        }
        if ($ExpectedFiles.Count -gt 0) {
            $trialDir = Join-Path $env:TEMP ('HCH-Verify-' + [Guid]::NewGuid().ToString('N'))
            try {
                Expand-Archive -LiteralPath $FilePath -DestinationPath $trialDir -Force -ErrorAction Stop
                foreach ($req in $ExpectedFiles) {
                    $matches = @(Get-ChildItem -LiteralPath $trialDir -Recurse -File -Filter $req -ErrorAction Stop)
                    if ($matches.Count -eq 0) { throw "Missing expected file: $req" }
                    if ($req -match '\.exe$') {
                        $exeStream = [IO.File]::OpenRead($matches[0].FullName)
                        try { if ($exeStream.ReadByte() -ne 77 -or $exeStream.ReadByte() -ne 90) { throw 'Invalid EXE header.' } } finally { $exeStream.Dispose() }
                    }
                }
            } catch {
                return [pscustomobject]@{ Valid=$false; ErrorCode='CORRUPT_ZIP'; Message="Không giải nén được gói: $($_.Exception.Message)" }
            } finally { Remove-Item -LiteralPath $trialDir -Recurse -Force -ErrorAction SilentlyContinue }
        }
    } elseif ($typeNorm -eq 'exe') {
        if ($headRead -lt 2 -or $headBytes[0] -ne 0x4D -or $headBytes[1] -ne 0x5A) {
            return [pscustomobject]@{ Valid = $false; ErrorCode = 'INVALID_EXE_MAGIC'; Message = 'Tệp .exe không hợp lệ (sai header MZ).' }
        }
    } elseif ($typeNorm -eq 'msi') {
        if ($headRead -lt 4 -or $headBytes[0] -ne 0xD0 -or $headBytes[1] -ne 0xCF -or $headBytes[2] -ne 0x11 -or $headBytes[3] -ne 0xE0) {
            return [pscustomobject]@{ Valid = $false; ErrorCode = 'INVALID_MSI_MAGIC'; Message = 'Tệp .msi không hợp lệ (sai header OLE).' }
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($ExpectedSha256)) {
        $actualSha = Get-Sha256 $FilePath
        if ($actualSha -ne $ExpectedSha256.Trim().ToLowerInvariant()) {
            return [pscustomobject]@{ Valid = $false; ErrorCode = 'SHA256_MISMATCH'; Message = "SHA256 không khớp (nhận $actualSha)." }
        }
    }

    if ($RequireSignature -and ($typeNorm -in @('exe', 'msi'))) {
        $sigInfo = Test-BinarySignature -FilePath $FilePath
        if ($sigInfo.Checked -and -not $sigInfo.IsValid) {
            return [pscustomobject]@{ Valid = $false; ErrorCode = 'INVALID_SIGNATURE'; Message = "Chữ ký số tệp cài đặt không hợp lệ ($($sigInfo.Status))." }
        }
    }

    return [pscustomobject]@{ Valid = $true; ErrorCode = ''; Message = 'OK' }
}

function Test-ZipArchiveValid {
    param([string]$ZipPath)
    $check = Test-DownloadedArtifact -FilePath $ZipPath -ExpectedType 'zip'
    if (-not $check.Valid) {
        throw $check.Message
    }
}

function Merge-ConfigDictionary {
    param(
        [System.Collections.IDictionary]$Target,
        $Source
    )
    if ($null -eq $Target -or $null -eq $Source) { return }
    $isMapLike = {
        param($Obj)
        if ($null -eq $Obj) { return $false }
        if ($Obj -is [System.Collections.IDictionary]) { return $true }
        return ($Obj -is [System.Management.Automation.PSCustomObject])
    }
    $entries = @()
    if ($Source -is [System.Collections.IDictionary]) {
        foreach ($k in $Source.Keys) {
            $entries += [pscustomobject]@{ Key = [string]$k; Value = $Source[$k] }
        }
    } elseif ($Source -is [System.Management.Automation.PSCustomObject]) {
        foreach ($prop in $Source.PSObject.Properties) {
            $entries += [pscustomobject]@{ Key = [string]$prop.Name; Value = $prop.Value }
        }
    }
    foreach ($entry in $entries) {
        $keyStr = $entry.Key
        $val = $entry.Value
        if (& $isMapLike $val) {
            if ($Target.Contains($keyStr) -and ($Target[$keyStr] -is [System.Collections.IDictionary])) {
                Merge-ConfigDictionary -Target $Target[$keyStr] -Source $val
            } else {
                $sub = [ordered]@{}
                Merge-ConfigDictionary -Target $sub -Source $val
                $Target[$keyStr] = $sub
            }
        } else {
            $Target[$keyStr] = $val
        }
    }
}

function Get-RepositoryConfig {
    param(
        $SelectionRepositories = $null,
        [string[]]$ConfigSearchDirs = @()
    )
    $config = [ordered]@{
        website      = [ordered]@{
            enabled       = $true
            base_url      = 'HACHIHI_WEBSITE_URL'
            fallback_urls = @()
        }
        github       = [ordered]@{
            enabled     = $true
            base_url    = 'https://github.com/HACHIHI/pc-setup-packages/releases/download'
            release_tag = 'stable'
            pages_url   = ''
            assets      = [ordered]@{}
        }
        google_drive = [ordered]@{
            enabled = $true
            files   = [ordered]@{}
        }
    }

    foreach ($dir in $ConfigSearchDirs) {
        if ([string]::IsNullOrWhiteSpace($dir) -or -not (Test-Path -LiteralPath $dir)) { continue }
        foreach ($candidateName in @('repositories.json', 'pc-setup-config.json')) {
            $candidatePath = Join-Path $dir $candidateName
            if (Test-Path -LiteralPath $candidatePath) {
                try {
                    $rawJson = Get-Content -LiteralPath $candidatePath -Raw -Encoding UTF8 | ConvertFrom-Json
                    if ($null -ne $rawJson) {
                        $repoNode = if ($rawJson.repositories) { $rawJson.repositories } else { $rawJson }
                        Merge-ConfigDictionary -Target $config -Source $repoNode
                    }
                } catch {}
            }
        }
    }
    if ($null -ne $SelectionRepositories) {
        Merge-ConfigDictionary -Target $config -Source $SelectionRepositories
    }
    return $config
}

function Resolve-WebsiteUrl {
    param(
        [string]$RelativePath,
        [string]$RawUrl = '',
        [System.Collections.IDictionary]$RepositoryConfig,
        [string]$SelectionOrigin = ''
    )
    if ($RepositoryConfig -and $RepositoryConfig.website -and $RepositoryConfig.website.enabled -eq $false) {
        return [pscustomobject]@{ Configured = $false; Url = ''; ErrorCode = 'SOURCE_DISABLED' }
    }
    if (-not [string]::IsNullOrWhiteSpace($RawUrl) -and -not (Test-IsPlaceholderValue $RawUrl)) {
        return [pscustomobject]@{ Configured = $true; Url = $RawUrl.Trim(); ErrorCode = '' }
    }
    if ([string]::IsNullOrWhiteSpace($RelativePath)) {
        return [pscustomobject]@{ Configured = $false; Url = ''; ErrorCode = 'SOURCE_NOT_CONFIGURED' }
    }
    if ($RelativePath -match '(^|[\\/])\.\.([\\/]|$)') {
        return [pscustomobject]@{ Configured = $false; Url = ''; ErrorCode = 'INVALID_PATH' }
    }
    $candidates = New-Object System.Collections.Generic.List[string]
    if (-not [string]::IsNullOrWhiteSpace($SelectionOrigin) -and -not (Test-IsPlaceholderValue $SelectionOrigin)) {
        $candidates.Add($SelectionOrigin.Trim().TrimEnd('/'))
    }
    $webCfg = if ($RepositoryConfig -and $RepositoryConfig.Contains('website')) { $RepositoryConfig['website'] } else { $null }
    if ($webCfg) {
        if ($webCfg.Contains('enabled') -and ($null -ne $webCfg['enabled']) -and (-not [bool]$webCfg['enabled'])) {
            return [pscustomobject]@{ Configured = $false; Url = ''; ErrorCode = 'SOURCE_DISABLED' }
        }
        if ($webCfg.Contains('base_url') -and -not (Test-IsPlaceholderValue ([string]$webCfg['base_url']))) {
            $candidates.Add(([string]$webCfg['base_url']).Trim().TrimEnd('/'))
        }
        if ($webCfg.Contains('fallback_urls') -and $webCfg['fallback_urls']) {
            foreach ($fb in $webCfg['fallback_urls']) {
                $fbStr = [string]$fb
                if (-not [string]::IsNullOrWhiteSpace($fbStr) -and -not (Test-IsPlaceholderValue $fbStr)) {
                    $candidates.Add($fbStr.Trim().TrimEnd('/'))
                }
            }
        }
    }
    if ($candidates.Count -eq 0) {
        return [pscustomobject]@{ Configured = $false; Url = ''; ErrorCode = 'SOURCE_NOT_CONFIGURED' }
    }
    $withSlash = if ($RelativePath.StartsWith('/')) { $RelativePath } else { "/$RelativePath" }
    $normPath = $withSlash -replace '^/(?:main/)?public(?=/|$)', ''
    if ([string]::IsNullOrWhiteSpace($normPath)) { $normPath = '/' }
    foreach ($candidate in @($candidates | Select-Object -Unique)) {
        [pscustomobject]@{ Configured = $true; Url = ($candidate + $normPath); ErrorCode = '' }
    }
}

function Resolve-GitHubReleaseUrl {
    param(
        [string]$RelativePath = '',
        [string]$RawUrl = '',
        [System.Collections.IDictionary]$RepositoryConfig
    )
    if (-not [string]::IsNullOrWhiteSpace($RawUrl)) {
        if (Test-IsPlaceholderValue $RawUrl) {
            return [pscustomobject]@{ Configured = $false; Url = ''; ErrorCode = 'SOURCE_NOT_CONFIGURED' }
        }
        return [pscustomobject]@{ Configured = $true; Url = $RawUrl.Trim(); ErrorCode = '' }
    }
    $ghCfg = if ($RepositoryConfig -and $RepositoryConfig.Contains('github')) { $RepositoryConfig['github'] } else { $null }
    if ($ghCfg -and $ghCfg.Contains('enabled') -and ($null -ne $ghCfg['enabled']) -and (-not [bool]$ghCfg['enabled'])) {
        return [pscustomobject]@{ Configured = $false; Url = ''; ErrorCode = 'SOURCE_DISABLED' }
    }
    $baseUrl = if ($ghCfg -and $ghCfg.Contains('base_url')) { ([string]$ghCfg['base_url']).Trim().TrimEnd('/') } else { '' }
    $releaseTag = if ($ghCfg -and $ghCfg.Contains('release_tag')) { ([string]$ghCfg['release_tag']).Trim().Trim('/') } else { 'stable' }
    if ([string]::IsNullOrWhiteSpace($baseUrl) -or (Test-IsPlaceholderValue $baseUrl)) {
        return [pscustomobject]@{ Configured = $false; Url = ''; ErrorCode = 'SOURCE_NOT_CONFIGURED' }
    }
    if ($RelativePath -match '(^|[\\/])\.\.([\\/]|$)') {
        return [pscustomobject]@{ Configured = $false; Url = ''; ErrorCode = 'INVALID_PATH' }
    }
    $assetName = ''
    if ($ghCfg -and $ghCfg.Contains('assets') -and ($ghCfg['assets'] -is [System.Collections.IDictionary])) {
        $normRel = '/' + $RelativePath.Trim('/', '\')
        foreach ($ak in $ghCfg['assets'].Keys) {
            if ([string]::Equals([string]$ak, $RelativePath, [StringComparison]::OrdinalIgnoreCase) -or [string]::Equals([string]$ak, $normRel, [StringComparison]::OrdinalIgnoreCase)) {
                $assetName = [string]$ghCfg['assets'][$ak]
                break
            }
        }
    }
    if ([string]::IsNullOrWhiteSpace($assetName)) {
        return [pscustomobject]@{ Configured = $false; Url = ''; ErrorCode = 'SOURCE_NOT_CONFIGURED' }
    }
    if ($assetName -match '[\\/]' -or $assetName -match '\.\.') { return [pscustomobject]@{ Configured=$false; Url=''; ErrorCode='INVALID_PATH' } }
    $finalUrl = "$baseUrl/$([Uri]::EscapeDataString($releaseTag))/$([Uri]::EscapeDataString($assetName))"
    return [pscustomobject]@{ Configured = $true; Url = $finalUrl; AssetName = $assetName; ErrorCode = '' }
}

function Resolve-GoogleDriveFile {
    param(
        [string]$RelativePath = '',
        [string]$RawUrl = '',
        [string]$FileId = '',
        [System.Collections.IDictionary]$RepositoryConfig,
        $App = $null
    )
    $gdCfg = if ($RepositoryConfig -and $RepositoryConfig.Contains('google_drive')) { $RepositoryConfig['google_drive'] } else { $null }
    if ($gdCfg -and $gdCfg.Contains('enabled') -and ($null -ne $gdCfg['enabled']) -and (-not [bool]$gdCfg['enabled'])) {
        return [pscustomobject]@{ Configured = $false; Url = ''; FileId = ''; ErrorCode = 'SOURCE_DISABLED' }
    }
    if (-not [string]::IsNullOrWhiteSpace($RawUrl)) {
        if (Test-IsPlaceholderValue $RawUrl) {
            return [pscustomobject]@{ Configured = $false; Url = ''; FileId = ''; ErrorCode = 'SOURCE_NOT_CONFIGURED' }
        }
        $info = Resolve-GoogleDriveDownloadUrl -Url $RawUrl
        if (Test-IsPlaceholderValue $info.FileId) {
            return [pscustomobject]@{ Configured = $false; Url = ''; FileId = ''; ErrorCode = 'SOURCE_NOT_CONFIGURED' }
        }
        return [pscustomobject]@{ Configured = $true; Url = $info.Url; FileId = $info.FileId; ErrorCode = '' }
    }
    $resolvedId = $FileId
    if ([string]::IsNullOrWhiteSpace($resolvedId)) {
        $filesDict = if ($gdCfg -and $gdCfg.Contains('files')) { $gdCfg['files'] } else { $null }
        if ($filesDict -is [System.Collections.IDictionary]) {
            $cands = New-Object System.Collections.Generic.List[string]
            if (-not [string]::IsNullOrWhiteSpace($RelativePath)) {
                $norm = $RelativePath.Trim('/', '\') -replace '\\', '/'
                $cands.Add($norm)
                $cands.Add("/$norm")
                $leaf = [IO.Path]::GetFileNameWithoutExtension(($norm -split '/')[-1])
                if ($leaf) { $cands.Add($leaf) }
            }
            if ($App -and $App.id) { $cands.Add([string]$App.id) }
            foreach ($cand in $cands) {
                foreach ($fk in $filesDict.Keys) {
                    if ([string]::Equals([string]$fk, $cand, [StringComparison]::OrdinalIgnoreCase)) {
                        $entry = $filesDict[$fk]
                        if ($entry -is [System.Collections.IDictionary] -and $entry.Contains('file_id')) {
                            $resolvedId = ([string]$entry['file_id']).Trim()
                        } elseif ($entry -is [string]) {
                            $resolvedId = $entry.Trim()
                        }
                        if ($resolvedId) { break }
                    }
                }
                if ($resolvedId) { break }
            }
        }
    }
    if (Test-IsPlaceholderValue $resolvedId) {
        return [pscustomobject]@{ Configured = $false; Url = ''; FileId = ''; ErrorCode = 'SOURCE_NOT_CONFIGURED' }
    }
    return [pscustomobject]@{
        Configured = $true
        Url        = "https://drive.google.com/uc?export=download&id=$resolvedId"
        FileId     = $resolvedId
        ErrorCode  = ''
    }
}

function Resolve-DownloadSources {
    param(
        $App,
        [System.Collections.IDictionary]$RepositoryConfig,
        [string]$SelectionOrigin = '',
        [string]$FallbackUrl = ''
    )
    $resolvedList = New-Object System.Collections.Generic.List[object]
    $rawSources = @()
    if ($App -and $App.sources) {
        foreach ($s in $App.sources) { if ($null -ne $s) { $rawSources += $s } }
    }
    if ($rawSources.Count -eq 0 -and -not [string]::IsNullOrWhiteSpace($FallbackUrl)) {
        if ($FallbackUrl -match '^[a-zA-Z][a-zA-Z0-9+.-]*://') {
            $rawSources += [pscustomobject]@{ type = 'official'; url = $FallbackUrl; priority = 15 }
        } else {
            $rawSources += [pscustomobject]@{ type = 'website'; path = $FallbackUrl; priority = 10 }
            $rawSources += [pscustomobject]@{ type = 'github'; path = $FallbackUrl; priority = 20 }
            $rawSources += [pscustomobject]@{ type = 'google_drive'; path = $FallbackUrl; priority = 30 }
        }
    } elseif ($rawSources.Count -eq 0 -and $App -and $App.artifact -and $App.artifact.path) {
        $artPath = [string]$App.artifact.path
        $rawSources += [pscustomobject]@{ type = 'website'; path = $artPath; priority = 10 }
        $rawSources += [pscustomobject]@{ type = 'github'; path = $artPath; priority = 20 }
        $rawSources += [pscustomobject]@{ type = 'google_drive'; path = $artPath; priority = 30 }
    }

    $sorted = @($rawSources | Sort-Object {
        if ($null -ne $_.priority) { [int]$_.priority }
        elseif ([string]$_.type -in @('website', 'origin')) { 10 }
        elseif ([string]$_.type -eq 'official') { 15 }
        elseif ([string]$_.type -eq 'github') { 20 }
        elseif ([string]$_.type -eq 'google_drive') { 30 }
        else { 99 }
    })

    foreach ($src in $sorted) {
        $srcType = if ($src.type) { ([string]$src.type).Trim().ToLowerInvariant() } else { '' }
        if ($srcType -eq 'origin') { $srcType = 'website' }
        $rawPath = if ($null -ne $src.path) { ([string]$src.path).Trim() } else { '' }
        if (-not $rawPath -and $App -and $App.artifact -and $App.artifact.path) { $rawPath = [string]$App.artifact.path }
        $rawUrl = if ($null -ne $src.url) { ([string]$src.url).Trim() } else { '' }
        $rawId = if ($null -ne $src.file_id) { ([string]$src.file_id).Trim() } else { '' }
        $pri = if ($null -ne $src.priority) { [int]$src.priority } else { 50 }

        switch ($srcType) {
            'website' {
                $r = Resolve-WebsiteUrl -RelativePath $rawPath -RawUrl $rawUrl -RepositoryConfig $RepositoryConfig -SelectionOrigin $SelectionOrigin
                foreach ($webSource in @($r)) {
                    $resolvedList.Add([pscustomobject]@{ Type = 'website'; Label = 'Website HACHIHI'; ShortLabel = 'Website'; Configured = $webSource.Configured; Url = $webSource.Url; ErrorCode = $webSource.ErrorCode; Priority = $pri })
                }
            }
            'github' {
                $r = Resolve-GitHubReleaseUrl -RelativePath $rawPath -RawUrl $rawUrl -RepositoryConfig $RepositoryConfig
                $resolvedList.Add([pscustomobject]@{ Type = 'github'; Label = 'GitHub Releases'; ShortLabel = 'GitHub'; Configured = $r.Configured; Url = $r.Url; ErrorCode = $r.ErrorCode; Priority = $pri })
            }
            'google_drive' {
                $r = Resolve-GoogleDriveFile -RelativePath $rawPath -RawUrl $rawUrl -FileId $rawId -RepositoryConfig $RepositoryConfig -App $App
                $resolvedList.Add([pscustomobject]@{ Type = 'google_drive'; Label = 'Google Drive'; ShortLabel = 'Google Drive'; Configured = $r.Configured; Url = $r.Url; ErrorCode = $r.ErrorCode; Priority = $pri })
            }
            'official' {
                $ok = (-not [string]::IsNullOrWhiteSpace($rawUrl) -and -not (Test-IsPlaceholderValue $rawUrl))
                $resolvedList.Add([pscustomobject]@{ Type = 'official'; Label = 'Trang chủ chính thức'; ShortLabel = 'Official'; Configured = $ok; Url = $rawUrl; ErrorCode = $(if($ok){''}else{'SOURCE_NOT_CONFIGURED'}); Priority = $pri })
            }
            default {
                $ok = (-not [string]::IsNullOrWhiteSpace($rawUrl) -and -not (Test-IsPlaceholderValue $rawUrl))
                $resolvedList.Add([pscustomobject]@{ Type = $srcType; Label = $srcType; ShortLabel = $srcType; Configured = $ok; Url = $rawUrl; ErrorCode = $(if($ok){''}else{'SOURCE_NOT_CONFIGURED'}); Priority = $pri })
            }
        }
    }
    return $resolvedList.ToArray()
}

function Invoke-HttpStreamDownload {
    param(
        [string]$RawUrl,
        [string]$SourceType = '',
        [string]$OutFile,
        [long]$MaxBytes = 524288000,
        [int]$ConnectTimeoutSec = 30,
        [int]$IdleTimeoutSec = 60,
        [int]$TotalTimeoutSec = 900,
        $RunnerConfig = $null,
        [hashtable]$LiveSync = $null,
        [string]$AppId = '',
        [scriptblock]$OnBytesProgress = $null
    )
    $isCancelled = {
        (($LiveSync -and ($LiveSync.stopRequested -or ($AppId -and $LiveSync.cancelledAppIds -and $LiveSync.cancelledAppIds.ContainsKey($AppId)))) -or [Hachihi.NativeProcess]::StopRequested)
    }
    if (& $isCancelled) { throw (New-Object System.OperationCanceledException 'Đã hủy tải xuống theo lệnh dừng.') }

    $urlStr = ([string]$RawUrl).Trim()
    if (Test-IsPlaceholderValue $urlStr) {
        $ex = New-Object System.InvalidOperationException 'SOURCE_NOT_CONFIGURED: URL nguồn tải chưa được cấu hình.'
        $ex.Data['ErrorCode'] = 'SOURCE_NOT_CONFIGURED'
        throw $ex
    }

    $driveInfo = $null
    if ($SourceType -eq 'google_drive' -or $urlStr -match '^https?://drive\.(?:google|usercontent\.google)\.com/') {
        $driveInfo = Resolve-GoogleDriveDownloadUrl -Url $urlStr
        $urlStr = $driveInfo.Url
    }

    $uri = [Uri]$urlStr
    if (-not (Test-AllowedDownloadDomain -Uri $uri -RunnerConfig $RunnerConfig)) {
        $ex = New-Object System.UnauthorizedAccessException "DOMAIN_NOT_ALLOWED: Miền tải xuống '$($uri.Host)' không nằm trong danh sách cho phép hoặc không dùng HTTPS."
        $ex.Data['ErrorCode'] = 'DOMAIN_NOT_ALLOWED'
        throw $ex
    }

    $cookieJar = New-Object System.Net.CookieContainer
    $overallStart = Get-Date

    $executeStream = {
        param([Uri]$TargetUri, [string]$DestPartFile)
        if (-not (Test-AllowedDownloadDomain -Uri $TargetUri -RunnerConfig $RunnerConfig)) {
            throw "DOMAIN_NOT_ALLOWED: Chuyển hướng tới miền không được phép ($($TargetUri.Host))."
        }
        $req = [System.Net.HttpWebRequest]::Create($TargetUri)
        $req.Method = 'GET'
        $req.Timeout = $ConnectTimeoutSec * 1000
        $req.ReadWriteTimeout = $IdleTimeoutSec * 1000
        $req.UserAgent = "HACHIHI-PC-Setup/$($script:RunnerVersion)"
        $req.AllowAutoRedirect = $true
        $req.MaximumAutomaticRedirections = 10
        $req.CookieContainer = $cookieJar

        $async = $req.BeginGetResponse($null, $null)
        $connStart = Get-Date
        while (-not $async.AsyncWaitHandle.WaitOne(120)) {
            if (& $isCancelled) {
                try { $req.Abort() } catch {}
                throw (New-Object System.OperationCanceledException 'Đã hủy tải xuống theo lệnh dừng.')
            }
            if (((Get-Date) - $connStart).TotalSeconds -gt $ConnectTimeoutSec) {
                try { $req.Abort() } catch {}
                throw (New-Object System.TimeoutException "Quá thời gian kết nối máy chủ (${ConnectTimeoutSec}s).")
            }
        }

        $resp = $req.EndGetResponse($async)
        try {
            if ($resp.ResponseUri -and -not (Test-AllowedDownloadDomain -Uri $resp.ResponseUri -RunnerConfig $RunnerConfig)) {
                throw "DOMAIN_NOT_ALLOWED: Miền đích sau chuyển hướng không hợp lệ ($($resp.ResponseUri.Host))."
            }
            $totalLen = [long]$resp.ContentLength
            if ($totalLen -gt 0 -and $totalLen -gt $MaxBytes) {
                throw ("FILE_TOO_LARGE: Tệp tải về vượt quá giới hạn {0:N0} MB." -f ($MaxBytes / 1MB))
            }

            $cType = [string]$resp.ContentType
            if ($cType -match '(?i)^\s*text/html\b') {
                $rStream = $resp.GetResponseStream()
                $msHtml = New-Object System.IO.MemoryStream
                $buf = New-Object byte[] 8192
                try {
                    while ($msHtml.Length -lt 524288) {
                        if (& $isCancelled) { throw (New-Object System.OperationCanceledException 'Đã hủy tải xuống theo lệnh dừng.') }
                        $r = $rStream.Read($buf, 0, $buf.Length)
                        if ($r -le 0) { break }
                        $msHtml.Write($buf, 0, $r)
                    }
                    $htmlText = [System.Text.Encoding]::UTF8.GetString($msHtml.ToArray())
                } finally {
                    $msHtml.Dispose()
                    if ($rStream) { $rStream.Dispose() }
                }
                return [pscustomobject]@{ IsHtml = $true; Html = $htmlText; ResponseUri = $resp.ResponseUri; BytesRead = 0 }
            }

            $respStream = $null
            $outStream = $null
            [long]$totalRead = 0
            $buffer = New-Object byte[] 65536
            $lastEmitAt = Get-Date
            try {
                $respStream = $resp.GetResponseStream()
                $outStream = [System.IO.File]::Create($DestPartFile)
                while ($true) {
                    if (& $isCancelled) { throw (New-Object System.OperationCanceledException 'Đã hủy tải xuống theo lệnh dừng.') }
                    if (((Get-Date) - $overallStart).TotalSeconds -gt $TotalTimeoutSec) {
                        throw (New-Object System.TimeoutException "Quá tổng thời gian tải xuống (${TotalTimeoutSec}s).")
                    }
                    $read = $respStream.Read($buffer, 0, $buffer.Length)
                    if ($read -le 0) { break }
                    $totalRead += $read
                    if ($totalRead -gt $MaxBytes) {
                        throw ("FILE_TOO_LARGE: Tệp tải về vượt quá giới hạn {0:N0} MB." -f ($MaxBytes / 1MB))
                    }
                    $outStream.Write($buffer, 0, $read)
                    if ($OnBytesProgress -and (((Get-Date) - $lastEmitAt).TotalMilliseconds -ge 350 -or ($totalLen -gt 0 -and $totalRead -eq $totalLen))) {
                        $lastEmitAt = Get-Date
                        & $OnBytesProgress $totalRead $totalLen
                    }
                }
            } catch {
                if ($outStream) { $outStream.Dispose(); $outStream = $null }
                Remove-Item -LiteralPath $DestPartFile -Force -ErrorAction SilentlyContinue
                throw
            } finally {
                if ($outStream) { $outStream.Dispose() }
                if ($respStream) { $respStream.Dispose() }
            }

            return [pscustomobject]@{ IsHtml = $false; Html = ''; ResponseUri = $resp.ResponseUri; BytesRead = $totalRead }
        } finally {
            $resp.Dispose()
        }
    }

    $partFile = "$OutFile.part"
    if (Test-Path -LiteralPath $partFile) { Remove-Item -LiteralPath $partFile -Force -ErrorAction SilentlyContinue }

    $res = & $executeStream $uri $partFile
    if ($res.IsHtml) {
        if ($SourceType -eq 'google_drive' -or $driveInfo) {
            $html = [string]$res.Html
            $confirmUri = $null
            $formMatch = [regex]::Match($html, '(?is)<form[^>]*\baction=["'']([^"'']+)["''][^>]*>(.*?)</form>')
            if ($formMatch.Success) {
                $actionRaw = [System.Net.WebUtility]::HtmlDecode($formMatch.Groups[1].Value)
                $formInner = $formMatch.Groups[2].Value
                $inputMatches = [regex]::Matches($formInner, '(?is)<input\b([^>]+)>')
                $queryParts = New-Object System.Collections.Generic.List[string]
                foreach ($im in $inputMatches) {
                    $attrs = $im.Groups[1].Value
                    $nMatch = [regex]::Match($attrs, '(?i)\bname=["'']([^"'']+)["'']')
                    if (-not $nMatch.Success) { continue }
                    $vMatch = [regex]::Match($attrs, '(?i)\bvalue=["'']([^"'']*)["'']')
                    $k = [System.Net.WebUtility]::HtmlDecode($nMatch.Groups[1].Value)
                    $v = if ($vMatch.Success) { [System.Net.WebUtility]::HtmlDecode($vMatch.Groups[1].Value) } else { '' }
                    $queryParts.Add(([Uri]::EscapeDataString($k) + '=' + [Uri]::EscapeDataString($v)))
                }
                if ($actionRaw) {
                    $baseActionUri = if ($actionRaw -match '^https?://') { [Uri]$actionRaw } else { New-Object System.Uri($res.ResponseUri, $actionRaw) }
                    $confirmUri = if ($queryParts.Count -gt 0) {
                        $sep = if ($baseActionUri.AbsoluteUri.Contains('?')) { '&' } else { '?' }
                        [Uri]($baseActionUri.AbsoluteUri + $sep + ($queryParts -join '&'))
                    } else { $baseActionUri }
                }
            }
            if (-not $confirmUri) {
                $hrefMatch = [regex]::Match($html, '(?i)href=["'']([^"'']*confirm=[^"'']+)["'']')
                if ($hrefMatch.Success) {
                    $hrefRaw = [System.Net.WebUtility]::HtmlDecode($hrefMatch.Groups[1].Value)
                    $confirmUri = if ($hrefRaw -match '^https?://') { [Uri]$hrefRaw } else { New-Object System.Uri($res.ResponseUri, $hrefRaw) }
                }
            }
            if (-not $confirmUri -and $driveInfo -and $driveInfo.FileId) {
                $tokenMatch = [regex]::Match($html, 'confirm=([A-Za-z0-9_-]+)')
                $confirmVal = if ($tokenMatch.Success) { $tokenMatch.Groups[1].Value } else { 't' }
                $confirmUri = [Uri]("https://drive.usercontent.google.com/download?id=$($driveInfo.FileId)&export=download&confirm=$confirmVal")
            }
            if (-not $confirmUri) {
                throw 'Google Drive trả về trang HTML thay vì tệp cài đặt công khai.'
            }
            $res2 = & $executeStream $confirmUri $partFile
            if ($res2.IsHtml) { throw 'Google Drive vẫn trả về trang HTML sau khi xác nhận.' }
            if ($res2.BytesRead -le 0) { throw 'Tệp tải từ Google Drive có dung lượng bằng 0.' }
            Move-Item -LiteralPath $partFile -Destination $OutFile -Force
            return $res2.BytesRead
        }
        throw "Máy chủ trả về trang HTML thay vì tệp cài đặt ($($res.ResponseUri))."
    }

    if ($res.BytesRead -le 0) {
        Remove-Item -LiteralPath $partFile -Force -ErrorAction SilentlyContinue
        throw 'Tệp tải về có dung lượng bằng 0.'
    }
    Move-Item -LiteralPath $partFile -Destination $OutFile -Force
    return $res.BytesRead
}

function Invoke-ManagedDownload {
    param(
        $App,
        [System.Collections.IDictionary]$RepositoryConfig = $null,
        $RunnerConfig = $null,
        [string]$SelectionOrigin = '',
        [string]$SessionId = '',
        [string]$CacheRoot = '',
        [string[]]$ConfigSearchDirs = @(),
        [scriptblock]$OnStage = $null,
        [hashtable]$LiveSync = $null,
        [string]$ExpectedType = '',
        [string]$FileNameOverride = '',
        [string]$FallbackUrl = '',
        [string]$Arch = ''
    )
    if (-not $Arch) { $Arch = (Get-HostSystemProfile).Architecture }
    $appName = if ($App -and -not [string]::IsNullOrWhiteSpace([string]$App.name)) { [string]$App.name } elseif ($App) { [string]$App.id } else { 'package' }
    $appIdStr = if ($App -and $App.id) { [string]$App.id } else { 'package' }
    $versionStr = if ($App -and $App.version) { [string]$App.version } else { 'latest' }
    $expectedSha = if ($App -and $App.sha256) { [string]$App.sha256 } else { '' }
    $expectedFiles = @()
    if ($App -and $App.artifact -and $App.artifact.expected_files) { $expectedFiles = @($App.artifact.expected_files) }
    elseif ($App -and $App.executable) { $expectedFiles = @([string]$App.executable) }

    $fileName = if (-not [string]::IsNullOrWhiteSpace($FileNameOverride)) { Get-SafeFileName $FileNameOverride }
                elseif ($App -and -not [string]::IsNullOrWhiteSpace([string]$App.file_name)) { Get-SafeFileName ([string]$App.file_name) }
                elseif ($App -and $App.artifact -and $App.artifact.path) { Get-SafeFileName ([IO.Path]::GetFileName([string]$App.artifact.path)) }
                else { (Get-SafeFileName $appIdStr) + $(if($ExpectedType){ ".$ExpectedType" } else { '.bin' }) }

    $maxDlBytes = if ($RunnerConfig -and $RunnerConfig.security -and $RunnerConfig.security.max_download_bytes) { [long]$RunnerConfig.security.max_download_bytes } else { 524288000 }
    $maxExBytes = if ($RunnerConfig -and $RunnerConfig.security -and $RunnerConfig.security.max_extract_bytes) { [long]$RunnerConfig.security.max_extract_bytes } else { 524288000 }
    $connectSec = if ($RunnerConfig -and $RunnerConfig.timeouts -and $RunnerConfig.timeouts.connect_seconds) { [int]$RunnerConfig.timeouts.connect_seconds } else { 30 }
    $idleSec = if ($RunnerConfig -and $RunnerConfig.timeouts -and $RunnerConfig.timeouts.download_idle_seconds) { [int]$RunnerConfig.timeouts.download_idle_seconds } else { 60 }
    $totalSec = if ($RunnerConfig -and $RunnerConfig.timeouts -and $RunnerConfig.timeouts.download_total_seconds) { [int]$RunnerConfig.timeouts.download_total_seconds } else { 900 }
    $maxAttempts = if ($RunnerConfig -and $RunnerConfig.retry -and $RunnerConfig.retry.source_max_attempts) { [int]$RunnerConfig.retry.source_max_attempts } else { 2 }

    $rescuePkgDirs = @()
    $externalReadRoot = ''
    if ($RunnerConfig -and $RunnerConfig.cache -and $RunnerConfig.cache.external_cache_path) {
        $externalReadRoot = [string]$RunnerConfig.cache.external_cache_path
        if (Test-Path -LiteralPath $externalReadRoot -PathType Container) { $rescuePkgDirs += $externalReadRoot }
    }
    foreach ($sd in $ConfigSearchDirs) {
        if ($sd) {
            $pDir = Join-Path $sd 'packages'
            if (Test-Path -LiteralPath $pDir) { $rescuePkgDirs += $pDir }
        }
    }

    $swTotal = [System.Diagnostics.Stopwatch]::StartNew()
    $safeSess = if ([string]::IsNullOrWhiteSpace($SessionId)) { 'sess' } else { Get-SafeFileName $SessionId }
    $taskTempDir = Join-Path $env:TEMP "HACHIHI\PCSetup\$safeSess\$(Get-SafeFileName $appIdStr)-$([Guid]::NewGuid().ToString('N'))"
    New-Item -ItemType Directory -Path $taskTempDir -Force | Out-Null
    $destPath = Join-Path $taskTempDir $fileName

    # 1. Local Cache / Rescue local check
    if (-not [string]::IsNullOrWhiteSpace($CacheRoot) -or $rescuePkgDirs.Count -gt 0) {
        $cached = Get-CachedArtifact -CacheRoot $CacheRoot -AppId $appIdStr -Version $versionStr -Arch $Arch -FileName $fileName -ExpectedSha256 $expectedSha -ExpectedType $ExpectedType -ExpectedFiles $expectedFiles -RescuePackageDirs $rescuePkgDirs
        if (-not $cached.Found -and $externalReadRoot) {
            $cached = Get-CachedArtifact -CacheRoot $externalReadRoot -AppId $appIdStr -Version $versionStr -Arch $Arch -FileName $fileName -ExpectedSha256 $expectedSha -ExpectedType $ExpectedType -ExpectedFiles $expectedFiles
        }
        if ($cached.Found) {
            Copy-Item -LiteralPath $cached.Path -Destination $destPath -Force -ErrorAction Stop
            $copiedCheck = Test-DownloadedArtifact -FilePath $destPath -ExpectedType $ExpectedType -ExpectedSha256 $expectedSha -ExpectedFiles $expectedFiles -MaxDownloadBytes $maxDlBytes -MaxExtractBytes $maxExBytes
            if (-not $copiedCheck.Valid) { Remove-Item -LiteralPath $destPath -Force -ErrorAction SilentlyContinue; $cached = [pscustomobject]@{Found=$false} }
        }
        if ($cached.Found) {
            $swTotal.Stop()
            if ($OnStage) { & $OnStage $null "${appName}: Dùng gói đã có từ $($cached.SourceType)" 'verifying' }
            Write-LogFile "${appName}: Dùng gói từ $($cached.SourceType) ($($cached.Bytes) bytes)" -AppId $appIdStr -Phase 'download' -Source $cached.SourceType -DurationMs $swTotal.ElapsedMilliseconds
            return [pscustomobject]@{
                success        = $true
                source         = $cached.SourceType
                local_path     = $destPath
                bytes          = [long]$cached.Bytes
                duration_ms    = [long]$swTotal.ElapsedMilliseconds
                attempts       = 0
                failed_sources = @()
                error_code     = ''
                error_message  = ''
            }
        }
    }

    if ($RunnerConfig -and $RunnerConfig.offline_only -eq $true) {
        return [pscustomobject]@{ success=$false; source=''; local_path=''; bytes=0; duration_ms=[long]$swTotal.ElapsedMilliseconds; attempts=0; failed_sources=@(); error_code='OFFLINE_ARTIFACT_MISSING'; error_message='Chế độ offline: không có bộ cài cục bộ hợp lệ.' }
    }
    # 2. Multi-source remote download with verification & retry
    $sources = Resolve-DownloadSources -App $App -RepositoryConfig $RepositoryConfig -SelectionOrigin $SelectionOrigin -FallbackUrl $FallbackUrl
    if ($sources.Count -eq 0) {
        $swTotal.Stop()
        return [pscustomobject]@{
            success = $false; source = ''; local_path = ''; bytes = 0; duration_ms = [long]$swTotal.ElapsedMilliseconds
            attempts = 0; failed_sources = @(); error_code = 'NO_SOURCES'; error_message = 'Không có nguồn tải nào được cấu hình.'
        }
    }

    $failedSources = New-Object System.Collections.Generic.List[string]
    $errorMsgs = New-Object System.Collections.Generic.List[string]
    [int]$totalAttempts = 0

    for ($si = 0; $si -lt $sources.Count; $si++) {
        if (($LiveSync -and ($LiveSync.stopRequested -or ($LiveSync.cancelledAppIds -and $LiveSync.cancelledAppIds.ContainsKey($appIdStr)))) -or [Hachihi.NativeProcess]::StopRequested) { throw (New-Object System.OperationCanceledException 'Đã hủy tải.') }
        $src = $sources[$si]
        if (-not $src.Configured) {
            $failedSources.Add($src.Type)
            $errorMsgs.Add("$($src.ShortLabel): $($src.ErrorCode)")
            Write-LogFile "${appName}: Bỏ qua nguồn $($src.Label) ($($src.ErrorCode))" 'INFO' -AppId $appIdStr -Phase 'download' -Source $src.Type -ErrorCode $src.ErrorCode
            continue
        }

        for ($tryIdx = 1; $tryIdx -le $maxAttempts; $tryIdx++) {
            if (($LiveSync -and ($LiveSync.stopRequested -or ($LiveSync.cancelledAppIds -and $LiveSync.cancelledAppIds.ContainsKey($appIdStr)))) -or [Hachihi.NativeProcess]::StopRequested) { throw (New-Object System.OperationCanceledException 'Đã hủy tải.') }
            $totalAttempts++
            if (Test-Path -LiteralPath $destPath) { Remove-Item -LiteralPath $destPath -Force -ErrorAction SilentlyContinue }
            $stageMsg = if ($tryIdx -gt 1) { "${appName}: Thử lại $($src.Label) (lần $tryIdx/$maxAttempts)…" } else { "${appName}: Đang tải từ $($src.Label)…" }
            if ($OnStage) { & $OnStage $null $stageMsg 'downloading' $null }
            Write-LogFile $stageMsg -AppId $appIdStr -Phase 'download' -Source $src.Type -Attempt $tryIdx

            try {
                $progressCb = {
                    param([long]$dlBytes, [long]$totBytes)
                    if ($OnStage) {
                        $mbNow = [Math]::Round($dlBytes / 1MB, 1)
                        $msgNow = if ($totBytes -gt 0) {
                            $mbTot = [Math]::Round($totBytes / 1MB, 1)
                            $pctNow = [int][Math]::Min(100, [Math]::Round(($dlBytes / $totBytes) * 100))
                            "${appName}: Đang tải từ $($src.ShortLabel) ($mbNow / $mbTot MB · $pctNow%)"
                        } else {
                            "${appName}: Đang tải từ $($src.ShortLabel) ($mbNow MB)"
                        }
                        & $OnStage $null $msgNow 'downloading' ([ordered]@{
                            source = $src.Type; bytesDownloaded = $dlBytes; totalBytes = $totBytes; sourceAttempt = $totalAttempts
                        })
                    }
                }

                $bytes = Invoke-HttpStreamDownload -RawUrl $src.Url -SourceType $src.Type -OutFile $destPath -MaxBytes $maxDlBytes -ConnectTimeoutSec $connectSec -IdleTimeoutSec $idleSec -TotalTimeoutSec $totalSec -RunnerConfig $RunnerConfig -LiveSync $LiveSync -AppId $appIdStr -OnBytesProgress $progressCb

                if ($OnStage) { & $OnStage $null "${appName}: Đang kiểm tra tính toàn vẹn tệp…" 'verifying' $null }
                $check = Test-DownloadedArtifact -FilePath $destPath -ExpectedType $ExpectedType -ExpectedSha256 $expectedSha -ExpectedFiles $expectedFiles -MaxDownloadBytes $maxDlBytes -MaxExtractBytes $maxExBytes
                if (-not $check.Valid) {
                    throw "$($check.ErrorCode): $($check.Message)"
                }

                if (-not [string]::IsNullOrWhiteSpace($CacheRoot)) {
                    Save-CachedArtifact -CacheRoot $CacheRoot -AppId $appIdStr -Version $versionStr -Arch $Arch -SourceType $src.Type -SourceFilePath $destPath -FileName $fileName -RunnerConfig $RunnerConfig
                }
                $swTotal.Stop()
                Write-LogFile "${appName}: Tải và xác minh thành công từ $($src.Label) ($bytes bytes)" -AppId $appIdStr -Phase 'download' -Source $src.Type -Attempt $tryIdx -DurationMs $swTotal.ElapsedMilliseconds
                return [pscustomobject]@{
                    success        = $true
                    source         = $src.Type
                    source_label   = $src.Label
                    local_path     = $destPath
                    bytes          = [long]$bytes
                    duration_ms    = [long]$swTotal.ElapsedMilliseconds
                    attempts       = $totalAttempts
                    failed_sources = $failedSources.ToArray()
                    error_code     = ''
                    error_message  = ''
                }
            } catch {
                if ($_.Exception -is [System.OperationCanceledException]) { throw }
                Remove-Item -LiteralPath $destPath -Force -ErrorAction SilentlyContinue
                $errMsg = $_.Exception.Message
                Write-LogFile "${appName}: Nguồn $($src.Label) lần $tryIdx lỗi: $errMsg" 'WARN' -AppId $appIdStr -Phase 'download' -Source $src.Type -Attempt $tryIdx

                $noRetry = $false
                if ($_.Exception -is [System.Net.WebException] -and $_.Exception.Response) {
                    $httpResp = $_.Exception.Response
                    $code = [int]$httpResp.StatusCode
                    if ($code -eq 404) { $noRetry = $true }
                    elseif ($code -eq 429) {
                        $retrySec = 5
                        try {
                            $ra = $httpResp.Headers['Retry-After']
                            [int]$parsedRa = 0
                            if ($ra -and [int]::TryParse($ra, [ref]$parsedRa)) { $retrySec = [Math]::Min(30, [Math]::Max(1, $parsedRa)) }
                        } catch {}
                        if ($tryIdx -lt $maxAttempts) { Start-Sleep -Seconds $retrySec }
                    }
                }
                if ($errMsg -match 'SOURCE_NOT_CONFIGURED|DOMAIN_NOT_ALLOWED|SHA256_MISMATCH|ZIP_PATH_TRAVERSAL|404') {
                    $noRetry = $true
                }
                if ($noRetry -or $tryIdx -ge $maxAttempts) {
                    $failedSources.Add($src.Type)
                    $errorMsgs.Add("$($src.ShortLabel): $errMsg")
                    break
                }
                Start-Sleep -Seconds 2
            }
        }
    }

    $swTotal.Stop()
    return [pscustomobject]@{
        success        = $false
        source         = ''
        source_label   = ''
        local_path     = ''
        bytes          = 0
        duration_ms    = [long]$swTotal.ElapsedMilliseconds
        attempts       = $totalAttempts
        failed_sources = $failedSources.ToArray()
        error_code     = 'ALL_SOURCES_FAILED'
        error_message  = ($errorMsgs -join ' | ')
    }
}

function Expand-SoftwareArchive {
    param(
        [string]$AppName,
        [string]$ZipPath,
        [string]$ExtractDir,
        [string]$StagingDir,
        [string]$ExeName,
        [scriptblock]$OnStage = $null
    )
    if ($OnStage) { & $OnStage $null "${AppName}: Đang giải nén…" 'extracting' $null }
    Write-LogFile "${AppName}: Đang giải nén"

    New-Item -ItemType Directory -Path $ExtractDir -Force | Out-Null
    Expand-Archive -LiteralPath $ZipPath -DestinationPath $ExtractDir -Force

    $exeMatches = @(Get-ChildItem -LiteralPath $ExtractDir -Filter $ExeName -File -Recurse -ErrorAction SilentlyContinue)
    if ($exeMatches.Count -eq 0) {
        throw "Không tìm thấy tệp '$ExeName' trong gói ZIP."
    }
    $foundExe = $exeMatches[0]

    New-Item -ItemType Directory -Path $StagingDir -Force | Out-Null
    $topDirs = @(Get-ChildItem -LiteralPath $ExtractDir -Directory)
    $topFiles = @(Get-ChildItem -LiteralPath $ExtractDir -File)
    $copyRoot = $ExtractDir
    if ($topDirs.Count -eq 1 -and $topFiles.Count -eq 0) {
        $singleTopPrefix = $topDirs[0].FullName.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
        if ($foundExe.FullName.StartsWith($singleTopPrefix, [StringComparison]::OrdinalIgnoreCase)) {
            $copyRoot = $topDirs[0].FullName
        }
    }
    foreach ($item in (Get-ChildItem -LiteralPath $copyRoot -Force)) {
        Copy-Item -LiteralPath $item.FullName -Destination $StagingDir -Recurse -Force -ErrorAction Stop
    }

    $stagedExeMatches = @(Get-ChildItem -LiteralPath $StagingDir -Filter $ExeName -File -Recurse -ErrorAction SilentlyContinue)
    if ($stagedExeMatches.Count -eq 0) {
        throw "Không tìm thấy tệp '$ExeName' trong thư mục triển khai tạm."
    }
    $stagingPrefix = $StagingDir.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    return $stagedExeMatches[0].FullName.Substring($stagingPrefix.Length)
}

function Get-EffectiveDesktopPath {
    param([string]$OverrideDesktop = '')
    $d = if (-not [string]::IsNullOrWhiteSpace($OverrideDesktop)) { $OverrideDesktop }
         elseif (-not [string]::IsNullOrWhiteSpace($script:EffectiveDesktopDir)) { $script:EffectiveDesktopDir }
         else { [Environment]::GetFolderPath('Desktop') }
    if ([string]::IsNullOrWhiteSpace($d)) { $d = [Environment]::GetFolderPath('DesktopDirectory') }
    return $d
}

function New-DesktopShortcut {
    param(
        [string]$AppName,
        [string]$ShortcutName,
        [string]$TargetPath,
        [string]$Description = '',
        [string]$DesktopDirOverride = ''
    )
    $desktopDir = Get-EffectiveDesktopPath -OverrideDesktop $DesktopDirOverride
    if (-not $desktopDir -or -not (Test-Path -LiteralPath $desktopDir)) {
        Write-LogFile "${AppName}: Không tìm thấy thư mục Desktop để tạo shortcut." 'WARN'
        return ''
    }
    $safeShortcut = ($ShortcutName -replace '[\\/:*?"<>|]', '_')
    $lnkPath = Join-Path $desktopDir "$safeShortcut.lnk"
    $wsh = New-Object -ComObject WScript.Shell
    try {
        $sc = $wsh.CreateShortcut($lnkPath)
        $sc.TargetPath = $TargetPath
        $sc.WorkingDirectory = (Split-Path -Parent $TargetPath)
        $sc.Description = if (-not [string]::IsNullOrWhiteSpace($Description)) {
            $Description
        } elseif ($AppName -eq 'UniKey') {
            'UniKey - Bộ gõ tiếng Việt'
        } else {
            $AppName
        }
        $sc.IconLocation = "$TargetPath,0"
        $sc.Save()
        Write-LogFile "${AppName}: Đã tạo/cập nhật shortcut Desktop: $lnkPath"
        return $lnkPath
    } finally {
        try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($wsh) } catch {}
    }
}

function Install-PortableApplication {
    param(
        $App,
        $SelectionRepositories = $null,
        [string[]]$ConfigSearchDirs = @(),
        [scriptblock]$OnStage = $null,
        [hashtable]$LiveSync = $null,
        [string]$SessionId = '',
        [string]$SelectionOrigin = '',
        $RunnerConfig = $null,
        [string]$CacheRoot = '',
        [string]$EffectiveLocalAppData = '',
        [string]$EffectiveDesktopDir = ''
    )
    $appName = if ([string]::IsNullOrWhiteSpace([string]$App.name)) { [string]$App.id } else { [string]$App.name }
    $appIdStr = [string]$App.id
    $assertNotStopped = {
        $appStop = ($LiveSync -and $appIdStr -and $LiveSync.cancelledAppIds -and $LiveSync.cancelledAppIds.ContainsKey($appIdStr))
        $sessStop = (($LiveSync -and $LiveSync.stopRequested) -or [Hachihi.NativeProcess]::StopRequested)
        if ($sessStop -or $appStop) { throw (New-Object System.OperationCanceledException 'Đã hủy cài đặt theo yêu cầu.') }
    }

    & $assertNotStopped
    if ($OnStage) { & $OnStage $null "${appName}: Kiểm tra trạng thái hiện tại…" 'running' $null }
    Write-LogFile "${appName}: Chuẩn bị cài đặt" -AppId $appIdStr -Phase 'preflight'

    $fileType = if ($App.file_type) { ([string]$App.file_type).Trim().ToLowerInvariant() } else { 'zip' }
    if ($fileType -ne 'zip') { throw "Định dạng file_type '$fileType' chưa được hỗ trợ (chỉ hỗ trợ zip)." }
    $fileName = if (-not [string]::IsNullOrWhiteSpace([string]$App.file_name)) { Get-SafeFileName ([string]$App.file_name) } else { (Get-SafeFileName $appName) + '.zip' }
    $exeName = if (-not [string]::IsNullOrWhiteSpace([string]$App.executable)) { [string]$App.executable } else { throw 'Thiếu cấu hình executable trong danh mục.' }

    $baseLocalApp = if (-not [string]::IsNullOrWhiteSpace($EffectiveLocalAppData)) { $EffectiveLocalAppData } elseif (-not [string]::IsNullOrWhiteSpace($script:EffectiveLocalAppData)) { $script:EffectiveLocalAppData } else { $env:LOCALAPPDATA }
    $installPathRaw = if (-not [string]::IsNullOrWhiteSpace([string]$App.install_path)) { [string]$App.install_path } else { "%LOCALAPPDATA%\HACHIHI\Apps\$(Get-SafeFileName $appName)" }
    $installDir = $installPathRaw -replace '(?i)%LOCALAPPDATA%', $baseLocalApp
    $installDir = [Environment]::ExpandEnvironmentVariables($installDir)
    $allowedPortableRoot = [IO.Path]::GetFullPath((Join-Path $baseLocalApp 'HACHIHI\Apps')).TrimEnd('\') + '\'
    $installDir = [IO.Path]::GetFullPath($installDir)
    if (-not $installDir.StartsWith($allowedPortableRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Thư mục portable phải nằm trong LOCALAPPDATA\HACHIHI\Apps.' }
    $checkDir = $installDir
    while ($checkDir -and $checkDir.StartsWith($baseLocalApp, [StringComparison]::OrdinalIgnoreCase)) {
        if (Test-Path -LiteralPath $checkDir) {
            $item = Get-Item -LiteralPath $checkDir -Force -ErrorAction Stop
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Không triển khai portable qua junction/symlink.' }
        }
        $checkDir = Split-Path -Parent $checkDir
    }
    $createShortcut = if ($null -ne $App.create_desktop_shortcut) { [bool]$App.create_desktop_shortcut } else { $true }
    $shortcutName = if (-not [string]::IsNullOrWhiteSpace([string]$App.shortcut_name)) { [string]$App.shortcut_name } else { $appName }
    $launchAfter = if ($null -ne $App.launch_after_install) { [bool]$App.launch_after_install } else { $false }

    $desktopDir = Get-EffectiveDesktopPath -OverrideDesktop $EffectiveDesktopDir
    $safeShortcut = ($shortcutName -replace '[\\/:*?"<>|]', '_')
    $lnkPath = if ($desktopDir) { Join-Path $desktopDir "$safeShortcut.lnk" } else { '' }

    # 1. Pre-check if portable app already installed validly before downloading
    $existingExeMatches = @()
    if (Test-Path -LiteralPath $installDir) {
        $existingExeMatches = @(Get-ChildItem -LiteralPath $installDir -Filter $exeName -File -Recurse -ErrorAction SilentlyContinue)
    }
    if ($existingExeMatches.Count -gt 0) {
        $existingExePath = $existingExeMatches[0].FullName
        $exeCheck = Test-DownloadedArtifact -FilePath $existingExePath -ExpectedType 'exe'
        if ($exeCheck.Valid) {
            if ($createShortcut -and $lnkPath -and -not (Test-Path -LiteralPath $lnkPath)) {
                $null = New-DesktopShortcut -AppName $appName -ShortcutName $shortcutName -TargetPath $existingExePath -DesktopDirOverride $desktopDir
                return @{
                    Status = 'AlreadyInstalled'; CheckState = 'up_to_date'; Source = 'local'; InstalledVersion = [string]$App.version
                    Message = "${appName}: Đã cài sẵn trên máy (đã khôi phục shortcut Desktop)"
                }
            }
            return @{
                Status = 'AlreadyInstalled'; CheckState = 'up_to_date'; Source = 'local'; InstalledVersion = [string]$App.version
                Message = "${appName}: Đã cài sẵn trên máy (bỏ qua)"
            }
        }
    }

    $safeSessId = Get-SafeFileName $(if ([string]::IsNullOrWhiteSpace($SessionId)) { [Guid]::NewGuid().ToString('N') } else { $SessionId })
    $tempRoot = Join-Path $env:TEMP 'HACHIHI_PC_Setup'
    $workDir = Join-Path $tempRoot ("$(Get-SafeFileName $appName)_$safeSessId")
    if (Test-Path -LiteralPath $workDir) { Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue }
    $extractDir = Join-Path $workDir 'extracted'
    $stagingDir = Join-Path $workDir 'staging'
    New-Item -ItemType Directory -Path $workDir -Force | Out-Null

    $appMutex = $null; $mutexOwned = $false; $backupDir = $null; $shortcutBackup = $null
    try {
        $repoConfig = Get-RepositoryConfig -SelectionRepositories $SelectionRepositories -ConfigSearchDirs $ConfigSearchDirs
        $dlRes = Invoke-ManagedDownload -App $App -RepositoryConfig $repoConfig -RunnerConfig $RunnerConfig -SelectionOrigin $SelectionOrigin -SessionId $SessionId -CacheRoot $CacheRoot -ConfigSearchDirs $ConfigSearchDirs -OnStage $OnStage -LiveSync $LiveSync -ExpectedType 'zip' -FileNameOverride $fileName -FallbackUrl ([string]$App.downloadUrl)
        if (-not $dlRes.success) {
            throw $dlRes.error_message
        }
        $downloadedFrom = if ($dlRes.source_label) { $dlRes.source_label } else { $dlRes.source }

        & $assertNotStopped
        $exeRelPath = Expand-SoftwareArchive -AppName $appName -ZipPath $dlRes.local_path -ExtractDir $extractDir -StagingDir $stagingDir -ExeName $exeName -OnStage $OnStage

        & $assertNotStopped
        if ($OnStage) { & $OnStage $null "${appName}: Đang triển khai…" 'installing' $null }
        Write-LogFile "${appName}: Đang triển khai" -AppId $appIdStr -Phase 'install'

        $mutexName = 'Local\HACHIHI_Install_' + (Get-SafeFileName $appIdStr)
        $appMutex = New-Object System.Threading.Mutex($false, $mutexName)
        while (-not $mutexOwned) {
            & $assertNotStopped
            try { $mutexOwned = $appMutex.WaitOne(250) } catch [System.Threading.AbandonedMutexException] { $mutexOwned = $true }
        }

        $exeBaseName = [IO.Path]::GetFileNameWithoutExtension($exeName)
        $runningProcs = @(Get-Process -Name $exeBaseName -ErrorAction SilentlyContinue)
        if ($runningProcs.Count -gt 0) {
            throw "$exeName đang chạy. Vui lòng thoát $appName trước khi cập nhật hoặc cài đặt lại (không tự động tắt tiến trình đang dùng)."
        }

        $installParent = Split-Path -Parent $installDir
        if ($installParent -and -not (Test-Path -LiteralPath $installParent)) {
            New-Item -ItemType Directory -Path $installParent -Force | Out-Null
        }

        if ($createShortcut -and $lnkPath -and (Test-Path -LiteralPath $lnkPath)) {
            $shortcutBackup = "$lnkPath.bak-" + [Guid]::NewGuid().ToString('N').Substring(0, 6)
            Copy-Item -LiteralPath $lnkPath -Destination $shortcutBackup -Force -ErrorAction Stop
        }
        if (Test-Path -LiteralPath $installDir) {
            $backupDir = "$installDir.bak-" + [Guid]::NewGuid().ToString('N').Substring(0, 8)
            try {
                Move-Item -LiteralPath $installDir -Destination $backupDir -Force -ErrorAction Stop
            } catch {
                if ($shortcutBackup) { Remove-Item -LiteralPath $shortcutBackup -Force -ErrorAction SilentlyContinue }
                throw "Không thể cập nhật thư mục $appName đang tồn tại (tệp có thể đang được sử dụng)."
            }
        }

        $deployedExePath = ''
        try {
            New-Item -ItemType Directory -Path $installDir -Force | Out-Null
            foreach ($sItem in (Get-ChildItem -LiteralPath $stagingDir -Force)) {
                Copy-Item -LiteralPath $sItem.FullName -Destination $installDir -Recurse -Force -ErrorAction Stop
            }
            $deployedExePath = Join-Path $installDir $exeRelPath
            if (-not (Test-Path -LiteralPath $deployedExePath)) {
                throw "Không xác minh được tệp '$exeName' sau khi triển khai."
            }
            $verifyExe = Test-DownloadedArtifact -FilePath $deployedExePath -ExpectedType 'exe'
            if (-not $verifyExe.Valid) {
                throw "Tệp '$exeName' sau giải nén không hợp lệ: $($verifyExe.Message)"
            }
            if ($createShortcut) {
                if ($OnStage) { & $OnStage $null "${appName}: Đang tạo shortcut Desktop…" 'installing' $null }
                $createdLnk = New-DesktopShortcut -AppName $appName -ShortcutName $shortcutName -TargetPath $deployedExePath -DesktopDirOverride $desktopDir
                if (-not $createdLnk -or -not (Test-Path -LiteralPath $createdLnk)) {
                    throw "Không tạo được shortcut Desktop tại $createdLnk"
                }
            }
            & $assertNotStopped # Last cancellation check before commit.
        } catch {
            Remove-Item -LiteralPath $installDir -Recurse -Force -ErrorAction SilentlyContinue
            if ($backupDir -and (Test-Path -LiteralPath $backupDir)) {
                try { Move-Item -LiteralPath $backupDir -Destination $installDir -Force -ErrorAction SilentlyContinue } catch {}
            }
            if ($shortcutBackup -and $lnkPath -and (Test-Path -LiteralPath $shortcutBackup)) {
                try { Move-Item -LiteralPath $shortcutBackup -Destination $lnkPath -Force -ErrorAction SilentlyContinue } catch {}
            } elseif ($createShortcut -and $lnkPath) { Remove-Item -LiteralPath $lnkPath -Force -ErrorAction SilentlyContinue }
            throw
        }

        if ($backupDir -and (Test-Path -LiteralPath $backupDir)) { Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction SilentlyContinue }
        if ($shortcutBackup -and (Test-Path -LiteralPath $shortcutBackup)) { Remove-Item -LiteralPath $shortcutBackup -Force -ErrorAction SilentlyContinue }

        # Commit already succeeded. Cancellation must not report a rolled-back install.
        $launchWarn = ''
        if ($launchAfter -and (Test-IsAdministrator)) {
            $launchWarn = 'Không tự khởi chạy với quyền Administrator; mở từ shortcut Desktop.'
        } elseif ($launchAfter -and (($LiveSync -and ($LiveSync.stopRequested -or ($LiveSync.cancelledAppIds -and $LiveSync.cancelledAppIds.ContainsKey($appIdStr)))) -or [Hachihi.NativeProcess]::StopRequested)) {
            $launchWarn = 'Đã cài thành công; bỏ qua khởi chạy do yêu cầu dừng.'
        } elseif ($launchAfter) {
            try {
                if ($OnStage) { & $OnStage $null "${appName}: Đang khởi chạy…" 'installing' $null }
                $stillRunning = @(Get-Process -Name $exeBaseName -ErrorAction SilentlyContinue)
                if ($stillRunning.Count -eq 0) {
                    Start-Process -FilePath $deployedExePath -WorkingDirectory (Split-Path -Parent $deployedExePath) | Out-Null
                    Write-LogFile "${appName}: Đã khởi chạy $deployedExePath" -AppId $appIdStr -Phase 'post_install'
                }
            } catch {
                $launchWarn = "Không khởi chạy được tự động ($($_.Exception.Message))"
                Write-LogFile "${appName}: $launchWarn" 'WARN' -AppId $appIdStr -Phase 'post_install'
            }
        }

        Write-LogFile "${appName}: Cài đặt thành công" -AppId $appIdStr -Phase 'verify'
        if ($launchWarn) {
            return @{
                Status = 'SuccessWithWarning'; CheckState = 'not_installed'; Source = $dlRes.source; InstalledVersion = [string]$App.version
                Message = "${appName}: Đã cài xong từ $downloadedFrom nhưng $launchWarn"
            }
        }
        return @{
            Status = 'Success'; CheckState = 'not_installed'; Source = $dlRes.source; InstalledVersion = [string]$App.version
            Message = "${appName}: Cài đặt thành công (từ $downloadedFrom)"
        }
    } finally {
        if ($appMutex) {
            if ($mutexOwned) { try { $appMutex.ReleaseMutex() } catch {} }
            try { $appMutex.Dispose() } catch {}
        }
        Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function ConvertFrom-WinGetTableOutput {
    param([object[]]$RawOutput)
    $cleaned = New-Object System.Collections.Generic.List[string]
    foreach ($item in $RawOutput) {
        $s = [string]$item
        if ([string]::IsNullOrEmpty($s)) { continue }
        $s = [regex]::Replace($s, "\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)", '')
        $s = [regex]::Replace($s, "\x1B\[[0-9;?]*[A-Za-z]", '')
        if ($s.Contains("`r")) {
            $parts = @($s -split "`r" | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
            $s = if ($parts.Count -gt 0) { $parts[$parts.Count - 1] } else { '' }
        }
        $trimmed = $s.Trim()
        if ([string]::IsNullOrEmpty($trimmed)) { continue }
        if ($trimmed -match '^[-\\|/]$' -or $trimmed -match '^[█▓▒░\s]+$') { continue }
        $cleaned.Add($s)
    }

    $lines = $cleaned.ToArray()
    $sepIdx = -1
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match '^\s*-{5,}\s*$') {
            $sepIdx = $i
            break
        }
    }
    if ($sepIdx -lt 1) { return @() }

    $headerLine = $lines[$sepIdx - 1]
    $colMatches = [regex]::Matches($headerLine, '\S+(?:\s\S+)*')
    $cols = @()
    foreach ($m in $colMatches) {
        $cols += [pscustomobject]@{ Name = $m.Value.Trim(); Start = $m.Index }
    }
    if ($cols.Count -lt 2) { return @() }

    $rows = @()
    for ($r = $sepIdx + 1; $r -lt $lines.Count; $r++) {
        $line = $lines[$r]
        if ([string]::IsNullOrWhiteSpace($line)) { break }
        if ($line.Length -le $cols[0].Start) { break }

        $cells = New-Object System.Collections.Generic.List[string]
        for ($c = 0; $c -lt $cols.Count; $c++) {
            $start = $cols[$c].Start
            if ($start -ge $line.Length) {
                $cells.Add('')
                continue
            }
            if ($c -lt ($cols.Count - 1)) {
                $nextStart = $cols[$c + 1].Start
                $len = [Math]::Min($nextStart - $start, $line.Length - $start)
                $cells.Add($(if ($len -gt 0) { $line.Substring($start, $len).Trim() } else { '' }))
            } else {
                $cells.Add($line.Substring($start).Trim())
            }
        }
        # Skip prose footer rows where Id and Version columns are both blank
        if ($cells.Count -ge 3 -and [string]::IsNullOrWhiteSpace($cells[1]) -and [string]::IsNullOrWhiteSpace($cells[2])) {
            continue
        }
        $rows += [pscustomobject]@{
            Columns = $cols
            Cells   = $cells.ToArray()
        }
    }
    return $rows
}

function Get-RegistryInstalledApp {
    param([string]$DisplayNamePattern = '', [string]$PublisherPattern = '')
    if ([string]::IsNullOrWhiteSpace($DisplayNamePattern)) { return $null }
    $regRoots = @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    foreach ($root in $regRoots) {
        try {
            $items = Get-ItemProperty -Path $root -ErrorAction SilentlyContinue
            foreach ($it in $items) {
                $dn = [string]$it.DisplayName
                if ([string]::IsNullOrWhiteSpace($dn)) { continue }
                if ($dn -match $DisplayNamePattern) {
                    if ([string]::IsNullOrWhiteSpace($PublisherPattern) -or ([string]$it.Publisher -match $PublisherPattern)) {
                        return [pscustomobject]@{
                            Found       = $true
                            DisplayName = $dn
                            Version     = [string]$it.DisplayVersion
                            Publisher   = [string]$it.Publisher
                        }
                    }
                }
            }
        } catch {}
    }
    return $null
}

function Get-InstalledApplicationVersion {
    param(
        [string]$PackageId,
        [string]$AppName = '',
        [hashtable]$LiveSync = $null,
        [int]$AppIndex = -1,
        [string]$AppId = ''
    )
    if ($script:HasWinGetClientModule) {
        try {
            $pkgs = @(Get-WinGetPackage -Id $PackageId -MatchOption Equals -ErrorAction Stop)
            if ($pkgs.Count -gt 0) {
                $pkg = $pkgs[0]
                $avail = if ($pkg.AvailableVersions -and $pkg.AvailableVersions.Count -gt 0) { [string]$pkg.AvailableVersions[0] } else { '' }
                return [pscustomobject]@{
                    Installed        = $true
                    InstalledVersion = [string]$pkg.InstalledVersion
                    AvailableVersion = $avail
                    IsUpdateAvail    = [bool]$pkg.IsUpdateAvailable
                    DetectionSource  = 'WinGetClient'
                }
            }
        } catch {
            Write-LogFile "Get-WinGetPackage fallback sang winget list cho $PackageId`: $($_.Exception.Message)" 'WARN' -AppId $AppId
        }
    }

    if (Get-Command winget.exe -ErrorAction SilentlyContinue) {
        try {
            $listRes = Invoke-TrackedProcess -FilePath 'winget.exe' -ArgumentList @('list', '--id', $PackageId, '--exact', '--accept-source-agreements', '--disable-interactivity') -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId -TimeoutSeconds 120
            $listRows = @(ConvertFrom-WinGetTableOutput -RawOutput $listRes.Output)
            $matchedRows = @($listRows | Where-Object {
                $_.Cells.Count -ge 2 -and [string]::Equals($_.Cells[1], $PackageId, [StringComparison]::OrdinalIgnoreCase)
            })
            if ($matchedRows.Count -eq 0 -and $listRows.Count -gt 0 -and $listRes.ExitCode -eq 0) {
                $matchedRows = @($listRows)
            }
            if ($listRes.ExitCode -ne -1978335212 -and $matchedRows.Count -gt 0) {
                $row = $matchedRows[0]
                $instVer = if ($row.Cells.Count -ge 3) { [string]$row.Cells[2] } else { '' }
                $availVer = if ($row.Cells.Count -ge 5 -and -not [string]::IsNullOrWhiteSpace($row.Cells[3])) { [string]$row.Cells[3] } else { '' }
                $isUpd = (-not [string]::IsNullOrWhiteSpace($availVer) -and $availVer -ne 'Unknown' -and $availVer -ne $instVer)
                return [pscustomobject]@{
                    Installed        = $true
                    InstalledVersion = $instVer
                    AvailableVersion = $availVer
                    IsUpdateAvail    = $isUpd
                    DetectionSource  = 'winget_list'
                }
            }
        } catch {
            if ($_.Exception -is [System.OperationCanceledException]) { throw }
            Write-LogFile "winget list fallback Registry cho $PackageId`: $($_.Exception.Message)" 'WARN' -AppId $AppId
        }
    }

    # Read-only Registry uninstall fallback (works even if WinGet output is non-English or WinGet unavailable)
    $nameHint = if (-not [string]::IsNullOrWhiteSpace($AppName)) { [regex]::Escape($AppName) } else { [regex]::Escape(($PackageId -split '\.')[-1]) }
    $regHit = Get-RegistryInstalledApp -DisplayNamePattern $nameHint
    if ($regHit -and $regHit.Found) {
        return [pscustomobject]@{
            Installed        = $true
            InstalledVersion = $regHit.Version
            AvailableVersion = ''
            IsUpdateAvail    = $false
            DetectionSource  = 'registry'
        }
    }

    return [pscustomobject]@{
        Installed        = $false
        InstalledVersion = ''
        AvailableVersion = ''
        IsUpdateAvail    = $false
        DetectionSource  = 'none'
    }
}

function Get-AvailableApplicationVersion {
    param(
        [string]$PackageId,
        [hashtable]$LiveSync = $null,
        [int]$AppIndex = -1,
        [string]$AppId = ''
    )
    if ($script:HasWinGetClientModule) {
        try {
            $found = @(Find-WinGetPackage -Id $PackageId -MatchOption Equals -ErrorAction Stop)
            if ($found.Count -gt 0) { return [string]$found[0].Version }
        } catch {}
    }
    if (Get-Command winget.exe -ErrorAction SilentlyContinue) {
        try {
            $showRes = Invoke-TrackedProcess -FilePath 'winget.exe' -ArgumentList @('show', '--id', $PackageId, '--exact', '--accept-source-agreements', '--disable-interactivity') -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId -TimeoutSeconds 90
            foreach ($line in $showRes.Output) {
                $s = [string]$line
                if ($s -match '^\s*(?:Version|Phiên bản)\s*:\s*(.+)$') {
                    return $Matches[1].Trim()
                }
            }
        } catch {
            if ($_.Exception -is [System.OperationCanceledException]) { throw }
        }
    }
    return ''
}

function Get-InstalledApplicationState {
    param(
        [string]$PackageId,
        [string]$AppName = '',
        [hashtable]$LiveSync = $null,
        [int]$AppIndex = -1,
        [string]$AppId = ''
    )
    $verInfo = Get-InstalledApplicationVersion -PackageId $PackageId -AppName $AppName -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId
    if (-not $verInfo.Installed) {
        return [pscustomobject]@{ State = 'NotInstalled'; InstalledVersion = ''; AvailableVersion = ''; DetectionSource = $verInfo.DetectionSource }
    }
    if ($verInfo.IsUpdateAvail) {
        return [pscustomobject]@{ State = 'UpdateAvailable'; InstalledVersion = $verInfo.InstalledVersion; AvailableVersion = $verInfo.AvailableVersion; DetectionSource = $verInfo.DetectionSource }
    }
    return [pscustomobject]@{ State = 'UpToDate'; InstalledVersion = $verInfo.InstalledVersion; AvailableVersion = $verInfo.AvailableVersion; DetectionSource = $verInfo.DetectionSource }
}

function Get-WinGetPackageState {
    param([string]$PackageId, [hashtable]$LiveSync = $null, [int]$AppIndex = -1, [string]$AppId = '')
    return (Get-InstalledApplicationState -PackageId $PackageId -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId)
}

function Invoke-ApplicationInstall {
    param(
        [string]$PackageId,
        [hashtable]$LiveSync = $null,
        [int]$AppIndex = -1,
        [string]$AppId = '',
        [int]$TimeoutSeconds = 1200
    )
    return (Invoke-TrackedProcess -FilePath 'winget.exe' -ArgumentList @('install', '--id', $PackageId, '--exact', '--silent', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity') -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId -TimeoutSeconds $TimeoutSeconds)
}

function Invoke-ApplicationUpgrade {
    param(
        [string]$PackageId,
        [hashtable]$LiveSync = $null,
        [int]$AppIndex = -1,
        [string]$AppId = '',
        [int]$TimeoutSeconds = 1200
    )
    return (Invoke-TrackedProcess -FilePath 'winget.exe' -ArgumentList @('upgrade', '--id', $PackageId, '--exact', '--silent', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity') -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId -TimeoutSeconds $TimeoutSeconds)
}

function Install-MsiPackage {
    param(
        [string]$MsiPath,
        [string]$ExtraArgs = '',
        [hashtable]$LiveSync = $null,
        [int]$AppIndex = -1,
        [string]$AppId = '',
        [int]$TimeoutSeconds = 1200
    )
    $argsList = @('/i', $MsiPath, '/qn', '/norestart')
    if (-not [string]::IsNullOrWhiteSpace($ExtraArgs)) {
        $argsList += ($ExtraArgs -split '\s+' | Where-Object { $_ })
    }
    return (Invoke-TrackedProcess -FilePath 'msiexec.exe' -ArgumentList $argsList -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId -TimeoutSeconds $TimeoutSeconds)
}

function Install-ExePackage {
    param(
        [string]$ExePath,
        [string]$SilentArgs = '/S',
        [hashtable]$LiveSync = $null,
        [int]$AppIndex = -1,
        [string]$AppId = '',
        [int]$TimeoutSeconds = 1200
    )
    $argsList = if (-not [string]::IsNullOrWhiteSpace($SilentArgs)) { @($SilentArgs -split '\s+' | Where-Object { $_ }) } else { @('/S') }
    return (Invoke-TrackedProcess -FilePath $ExePath -ArgumentList $argsList -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId -TimeoutSeconds $TimeoutSeconds)
}

function Install-WingetWithFallback {
    param(
        $App,
        [hashtable]$LiveSync = $null,
        [int]$AppIndex = -1,
        [string]$AppId = '',
        [scriptblock]$OnStage = $null,
        $SelectionRepositories = $null,
        [string[]]$ConfigSearchDirs = @(),
        $RunnerConfig = $null,
        [string]$SelectionOrigin = '',
        [string]$SessionId = '',
        [string]$CacheRoot = '',
        [bool]$HasWinGet = $true
    )
    $appName = if ([string]::IsNullOrWhiteSpace([string]$App.name)) { [string]$App.id } else { [string]$App.name }
    $pkgId = [string]$App.packageId
    $instTimeout = if ($RunnerConfig -and $RunnerConfig.timeouts -and $RunnerConfig.timeouts.install_seconds) { [int]$RunnerConfig.timeouts.install_seconds } else { 1200 }
    if ($App.resourceGroup -in @('windows-runtime', 'runtime-heavy') -and $RunnerConfig -and $RunnerConfig.timeouts -and $RunnerConfig.timeouts.runtime_install_seconds) {
        $instTimeout = [int]$RunnerConfig.timeouts.runtime_install_seconds
    }

    if ($OnStage) { & $OnStage $null 'Đang kiểm tra trạng thái trên máy…' 'running' $null }
    $preState = Get-InstalledApplicationState -PackageId $pkgId -AppName $appName -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId
    if ($preState.State -eq 'UpToDate') {
        $verInfo = if ($preState.InstalledVersion) { " ($($preState.InstalledVersion))" } else { '' }
        return @{
            Status = 'AlreadyInstalled'; CheckState = 'up_to_date'; Source = $preState.DetectionSource; InstalledVersion = $preState.InstalledVersion
            Message = "Đã cài$verInfo và đang mới nhất (bỏ qua)"
        }
    }

    $wingetErrorMsg = ''
    $allowFallback = -not $HasWinGet
    if ($HasWinGet -and -not [string]::IsNullOrWhiteSpace($pkgId)) {
        try {
            if ($preState.State -eq 'UpdateAvailable') {
                if ($OnStage) { & $OnStage 'update_available' "Đã cài ($($preState.InstalledVersion)), có bản mới ($($preState.AvailableVersion)) — đang cập nhật…" 'installing' $null }
                $proc = Invoke-ApplicationUpgrade -PackageId $pkgId -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId -TimeoutSeconds $instTimeout
            } else {
                if ($OnStage) { & $OnStage 'not_installed' 'Chưa cài — đang tải & cài qua WinGet…' 'installing' $null }
                $proc = Invoke-ApplicationInstall -PackageId $pkgId -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId -TimeoutSeconds $instTimeout
            }
            foreach ($line in $proc.Output) {
                $txt = [string]$line
                if ($txt -and $txt.Trim().Length -gt 1) { Write-LogFile $txt -AppId $AppId -Phase 'install' }
            }
            $ec = [int]$proc.ExitCode
            if ($ec -eq 1618 -or $ec -eq -1978334955) {
                return @{ Status = 'RetryWaiting'; CheckState = $(if($preState.State -eq 'UpdateAvailable'){'update_available'}else{'not_installed'}); ErrorCode = '1618'; Message = 'Windows Installer đang bận (1618) — xếp lịch chờ thử lại' }
            }
            if ($ec -eq -1978335189) {
                $postCheck = Get-InstalledApplicationState -PackageId $pkgId -AppName $appName -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId
                if ($postCheck.State -ne 'NotInstalled') {
                    return @{ Status = 'AlreadyInstalled'; CheckState = 'up_to_date'; Source = 'winget'; InstalledVersion = $postCheck.InstalledVersion; Message = 'Đã cài và đang mới nhất (bỏ qua)' }
                }
            }
            if ($ec -eq 0 -or $ec -eq 3010 -or $ec -eq -1978334957) {
                $postCheck = Get-InstalledApplicationState -PackageId $pkgId -AppName $appName -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId
                if ($postCheck.State -eq 'NotInstalled') {
                    Start-Sleep -Milliseconds 1500
                    $postCheck = Get-InstalledApplicationState -PackageId $pkgId -AppName $appName -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId
                }
                if ($postCheck.State -ne 'NotInstalled') {
                    if ($ec -eq 3010 -or $ec -eq -1978334957) {
                        return @{ Status = 'RebootRequired'; CheckState = 'not_installed'; Source = 'winget'; InstalledVersion = $postCheck.InstalledVersion; Message = 'Đã cài đặt (cần khởi động lại Windows để hoàn tất)' }
                    }
                    $verTxt = if ($postCheck.InstalledVersion) { " ($($postCheck.InstalledVersion))" } else { '' }
                    return @{ Status = 'Success'; CheckState = 'not_installed'; Source = 'winget'; InstalledVersion = $postCheck.InstalledVersion; Message = "Cài đặt thành công$verTxt qua WinGet (đã xác minh)" }
                }
                $wingetErrorMsg = "WinGet trả mã $ec nhưng xác minh lại chưa thấy ứng dụng trên máy."
            } else {
                $wingetErrorMsg = "WinGet trả mã lỗi $ec."
                # Explicitly approved recoverable codes only (catalog controlled by administrator).
                $allowFallback = ($App.fallback -and @($App.fallback.recoverable_exit_codes) -contains $ec)
            }
        } catch {
            if ($_.Exception -is [System.OperationCanceledException]) { throw }
            $wingetErrorMsg = $_.Exception.Message
            # Verify machine state before jumping to fallback (in case WinGet timed out or returned odd exit code AFTER completing)
            $safeCheck = Get-InstalledApplicationState -PackageId $pkgId -AppName $appName -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId
            if ($safeCheck.State -ne 'NotInstalled') {
                return @{ Status = 'SuccessWithWarning'; CheckState = 'installed'; Source = 'winget'; InstalledVersion = $safeCheck.InstalledVersion; Message = "Ứng dụng đã có trên máy sau WinGet (cảnh báo: $wingetErrorMsg)" }
            }
        }
    } else {
        $wingetErrorMsg = 'WinGet không khả dụng trên máy.'
    }

    # Do not retry a second installer after unknown/timeout/permission failures.
    if (-not $allowFallback) {
        if ($wingetErrorMsg -match 'vượt quá thời gian') { return @{ Status='TimedOut'; CheckState='not_installed'; ErrorCode='TIMEOUT'; Message=$wingetErrorMsg } }
        throw $wingetErrorMsg
    }
    $fallbackArtifact = $null
    if ($App.fallback -and $App.fallback.enabled -eq $true -and $App.fallback.artifacts) {
        $arch = (Get-HostSystemProfile).Architecture
        $prop = $App.fallback.artifacts.PSObject.Properties[$arch]
        if ($prop) { $fallbackArtifact = $prop.Value }
    }
    if (-not $fallbackArtifact) { throw "$wingetErrorMsg | Không có bộ cài dự phòng phù hợp kiến trúc." }
    $fallbackType = ([string]$fallbackArtifact.type).ToLowerInvariant()
    if ($fallbackType -notin @('msi','exe') -or -not $fallbackArtifact.path -or -not $fallbackArtifact.sha256 -or ([string]$fallbackArtifact.sha256 -notmatch '^[A-Fa-f0-9]{64}$')) {
        throw 'Bộ cài EXE/MSI dự phòng phải có path, loại bộ cài và SHA256 do quản trị viên xác minh.'
    }
    if ($fallbackType -eq 'exe' -and [string]::IsNullOrWhiteSpace([string]$fallbackArtifact.silent_args)) { throw 'Thiếu silent_args đã kiểm chứng cho EXE.' }
    $downloadApp = [pscustomobject]@{ id=$App.id; name=$App.name; version=$App.version; artifact=$fallbackArtifact; sha256=$fallbackArtifact.sha256; sources=$fallbackArtifact.sources }
    Write-LogFile "${appName}: WinGet lỗi ($wingetErrorMsg) — chuyển sang nguồn tải dự phòng..." 'WARN' -AppId $AppId -Phase 'fallback'
    $repoConfig = Get-RepositoryConfig -SelectionRepositories $SelectionRepositories -ConfigSearchDirs $ConfigSearchDirs
    $dl = Invoke-ManagedDownload -App $downloadApp -RepositoryConfig $repoConfig -RunnerConfig $RunnerConfig -SelectionOrigin $SelectionOrigin -SessionId $SessionId -CacheRoot $CacheRoot -ConfigSearchDirs $ConfigSearchDirs -OnStage $OnStage -LiveSync $LiveSync -ExpectedType $fallbackType -Arch $arch
    if (-not $dl.success) {
        throw "WinGet: $wingetErrorMsg | Dự phòng: $($dl.error_message)"
    }
    $localInst = $dl.local_path
    $postDownloadCheck = Test-DownloadedArtifact -FilePath $localInst -ExpectedType $fallbackType -ExpectedSha256 ([string]$fallbackArtifact.sha256)
    if (-not $postDownloadCheck.Valid) { throw $postDownloadCheck.Message }
    $sig = Test-BinarySignature -FilePath $localInst
    if (-not $sig.Checked -or -not $sig.IsValid) { throw 'Chữ ký số bộ cài EXE/MSI dự phòng không hợp lệ hoặc chưa xác minh được.' }
    $ext = [IO.Path]::GetExtension($localInst).ToLowerInvariant()
    if ($OnStage) { & $OnStage 'not_installed' "${appName}: Đang cài đặt từ gói dự phòng ($($dl.source))…" 'installing' $null }
    if ($ext -eq '.msi') {
        $pRes = Install-MsiPackage -MsiPath $localInst -ExtraArgs ([string]$fallbackArtifact.silent_args) -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId -TimeoutSeconds $instTimeout
    } elseif ($ext -eq '.exe') {
        $sArgs = [string]$fallbackArtifact.silent_args
        $pRes = Install-ExePackage -ExePath $localInst -SilentArgs $sArgs -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId -TimeoutSeconds $instTimeout
    } else {
        throw "Gói dự phòng định dạng '$ext' không hỗ trợ cài tự động."
    }
    if ($pRes.ExitCode -eq 1618) {
        return @{ Status = 'RetryWaiting'; CheckState = 'not_installed'; ErrorCode = '1618'; Message = 'Windows Installer đang bận (1618) — xếp lịch chờ thử lại' }
    }
    if ($pRes.ExitCode -notin @(0, 3010)) {
        throw "Trình cài dự phòng trả về mã lỗi $($pRes.ExitCode)."
    }
    $postFb = Get-InstalledApplicationState -PackageId $pkgId -AppName $appName -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId
    if ($postFb.State -eq 'NotInstalled') {
        throw "Trình cài dự phòng kết thúc ($($pRes.ExitCode)) nhưng xác minh chưa thấy ứng dụng trên máy."
    }
    if ($pRes.ExitCode -eq 3010) {
        return @{ Status = 'RebootRequired'; CheckState = 'not_installed'; Source = $dl.source; InstalledVersion = $postFb.InstalledVersion; Message = "Đã cài từ nguồn dự phòng ($($dl.source)) — cần khởi động lại Windows" }
    }
    return @{ Status = 'Success'; CheckState = 'not_installed'; Source = $dl.source; InstalledVersion = $postFb.InstalledVersion; Message = "Cài thành công từ nguồn dự phòng ($($dl.source))" }
}

function Invoke-PreflightCheck {
    param(
        $Selection,
        $RunnerConfig,
        [string]$LogDir,
        [string]$CacheRoot
    )
    $profile = Get-HostSystemProfile
    $pendingReboot = Test-PendingReboot
    $wingetCmd = Get-Command winget.exe -ErrorAction SilentlyContinue
    $hasWinGet = ($null -ne $wingetCmd)
    $wingetRecovered = $false

    $needsWinget = @($Selection.apps | Where-Object {
        $m = if ($_.install_method) { ([string]$_.install_method).Trim().ToLowerInvariant() } else { ([string]$_.type).Trim().ToLowerInvariant() }
        $m -eq 'winget' -or $m -eq 'winget_with_fallback'
    }).Count -gt 0

    if ($needsWinget -and -not $hasWinGet) {
        Write-LogFile 'Preflight: Không tìm thấy winget.exe — thử phục hồi App Installer chính thức từ Microsoft (aka.ms/getwinget)...' 'WARN'
        Write-Host '  [ ! ] Thiếu WinGet — đang thử tải Microsoft App Installer chính thức...' -ForegroundColor Yellow
        try {
            $tmpBundle = Join-Path $env:TEMP ('HCH-AppInstaller-' + [Guid]::NewGuid().ToString('N').Substring(0, 6) + '.msixbundle')
            $null = Invoke-HttpStreamDownload -RawUrl 'https://aka.ms/getwinget' -SourceType 'official' -OutFile $tmpBundle -MaxBytes 120MB -ConnectTimeoutSec 20 -IdleTimeoutSec 30 -TotalTimeoutSec 180 -RunnerConfig $RunnerConfig
            if (Test-Path -LiteralPath $tmpBundle) {
                Add-AppxPackage -Path $tmpBundle -ErrorAction Stop
                Remove-Item -LiteralPath $tmpBundle -Force -ErrorAction SilentlyContinue
                $wingetCmd = Get-Command winget.exe -ErrorAction SilentlyContinue
                if ($wingetCmd) {
                    $hasWinGet = $true
                    $wingetRecovered = $true
                    Write-LogFile 'Preflight: Đã phục hồi winget.exe thành công!' 'INFO'
                }
            }
        } catch {
            Write-LogFile "Preflight: Không tự cài được App Installer ($($_.Exception.Message)). Các app chỉ dùng WinGet sẽ đánh dấu Blocked." 'WARN'
        }
    }

    $freeGb = 0.0
    try {
        $sysDrive = [IO.Path]::GetPathRoot($env:WINDIR).TrimEnd('\')
        $disk = Get-CimInstance -ClassName Win32_LogicalDisk -Filter "DeviceID='$sysDrive'" -ErrorAction SilentlyContinue
        if ($disk -and $disk.FreeSpace) { $freeGb = [Math]::Round([double]$disk.FreeSpace / 1GB, 1) }
    } catch {}

    return [pscustomobject]@{
        Architecture    = $profile.Architecture
        WindowsVersion  = $profile.WindowsVersion
        BuildNumber     = $profile.BuildNumber
        IsAdmin         = (Test-IsAdministrator)
        HasWinGet       = $hasWinGet
        WinGetRecovered = $wingetRecovered
        PendingReboot   = $pendingReboot
        FreeDiskGb      = $freeGb
        LogDir          = $LogDir
        CacheRoot       = $CacheRoot
    }
}

function Wait-ExitWithCountdown {
    param([int]$Seconds = 60)
    $deadline = (Get-Date).AddSeconds($Seconds)
    $lastShown = -1
    $closedByKey = $false
    try {
        while ($true) {
            $remaining = [int][Math]::Ceiling(($deadline - (Get-Date)).TotalSeconds)
            if ($remaining -le 0) { break }
            if ($remaining -ne $lastShown) {
                $lastShown = $remaining
                $msg = "`r  Nhấn Enter hoặc phím bất kỳ để đóng (tự tắt sau {0,2}s)... " -f $remaining
                Write-Host $msg -NoNewline -ForegroundColor DarkCyan
            }
            if ([Console]::KeyAvailable) {
                $null = [Console]::ReadKey($true)
                $closedByKey = $true
                break
            }
            Start-Sleep -Milliseconds 100
        }
    } catch {
        Start-Sleep -Seconds $Seconds
    }
    Write-Host ''
    if (-not $closedByKey) {
        Write-Host "  Đã hết $Seconds giây — đang tự động đóng cửa sổ." -ForegroundColor DarkGray
    }
}

$script:ExternalCachePathOverride = $ExternalCachePath
$selection = $null
$selectionLoadError = $null
$resolvedSelectionPath = $SelectionPath

if ($RescueMode -and -not $EmbeddedSelectionBase64 -and (-not (Test-Path -LiteralPath $SelectionPath))) {
    $rescueRoot = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
    $presetsDir = Join-Path $rescueRoot 'presets'
    Show-Banner
    Write-Host '  === CHẾ ĐỘ CỨU HỘ NGOẠI TUYẾN / DỰ PHÒNG (RESCUE MODE) ===' -ForegroundColor Cyan
    Write-Host '   [1] Gói Cơ Bản (Trình duyệt, UniKey, 7-Zip, Font tiếng Việt)' -ForegroundColor White
    Write-Host '   [2] Gói Văn Phòng (Cơ bản + LibreOffice / Zoom / Drive)' -ForegroundColor White
    Write-Host '   [3] Gói Kỹ Thuật (Cơ bản + VS Code, Git, Python, Node.js)' -ForegroundColor White
    Write-Host '   [4] Chỉ cài UniKey + Bộ Font tiếng Việt (Offline không cần mạng)' -ForegroundColor White
    Write-Host '   [5] Khôi phục phiên cài đặt bị gián đoạn trước đó' -ForegroundColor Yellow
    Write-Host '   [0] Thoát' -ForegroundColor DarkGray
    Write-Host ''
    $pick = Read-Host '  Chọn mục (0-5)'
    switch ($pick) {
        '1' { $SelectionPath = Join-Path $presetsDir 'basic.json' }
        '2' { $SelectionPath = Join-Path $presetsDir 'office.json' }
        '3' { $SelectionPath = Join-Path $presetsDir 'technical.json' }
        '4' { $SelectionPath = Join-Path $presetsDir 'offline-essentials.json' }
        '5' { $Resume = [switch]::Present; $SelectionPath = Join-Path $rescueRoot 'selection.json' }
        default { exit 0 }
    }
}

if ($Resume) {
    $resumable = @(Find-ResumableSessions)
    $pickedSession = $null
    if (-not [string]::IsNullOrWhiteSpace($ResumeSessionId)) {
        $pickedSession = $resumable | Where-Object { $_.SessionId -eq $ResumeSessionId } | Select-Object -First 1
    } elseif ($resumable.Count -gt 0) {
        $pickedSession = $resumable[0]
    }
    if ($pickedSession -and $pickedSession.SelectionPath -and (Test-Path -LiteralPath $pickedSession.SelectionPath)) {
        $SelectionPath = $pickedSession.SelectionPath
        $script:ResumedSessionState = $pickedSession.StateObject
        Write-LogFile "Khôi phục phiên $($pickedSession.SessionId) (còn $($pickedSession.PendingCount) app chưa xong)."
    } else {
        Write-Host 'Không tìm thấy phiên phù hợp để khôi phục. Không chạy preset mặc định.' -ForegroundColor Yellow
        exit 7
    }
}

try {
    if ($EmbeddedSelectionBase64) {
        $selectionJson = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($EmbeddedSelectionBase64))
        $selection = $selectionJson | ConvertFrom-Json
        if (-not $LogRoot) { $LogRoot = $PSScriptRoot }
    } else {
        if (-not (Test-Path -LiteralPath $SelectionPath)) {
            $selectionLoadError = 'missing_file'
        } else {
            $resolvedSelectionPath = (Resolve-Path -LiteralPath $SelectionPath).Path
            $selection = Get-Content -LiteralPath $resolvedSelectionPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if (-not $LogRoot) { $LogRoot = Split-Path -Parent $resolvedSelectionPath }
        }
    }
    if (-not $selectionLoadError -and ($selection.schemaVersion -notin @($script:MinCatalogSchema..$script:MaxCatalogSchema) -or -not $selection.apps)) {
        throw "selection.json không đúng schemaVersion ($($selection.schemaVersion)) hoặc không có apps."
    }
} catch {
    $selectionLoadError = $_.Exception.Message
}

$needsAdminElevation = $false
if (-not $selectionLoadError -and $selection -and $selection.apps) {
    $adminRequiredCount = @($selection.apps | Where-Object {
        $m = if ($_.install_method) { ([string]$_.install_method).Trim().ToLowerInvariant() } else { ([string]$_.type).Trim().ToLowerInvariant() }
        if ($null -ne $_.requiresAdmin) { [bool]$_.requiresAdmin } else { $m -in @('winget', 'winget_with_fallback', 'windows_feature') }
    }).Count
    if ($adminRequiredCount -gt 0) { $needsAdminElevation = $true }
}

if ($needsAdminElevation -and -not (Test-IsAdministrator) -and -not $ElevatedAttempt) {
    Write-Host ''
    Write-Host '  HACHIHI PC Setup cần quyền Administrator để giảm tối đa hộp thoại UAC.' -ForegroundColor Yellow
    Write-Host '  Đang yêu cầu quyền quản trị một lần...' -ForegroundColor Cyan

    $psExe = Join-Path $PSHOME 'powershell.exe'
    if (-not (Test-Path -LiteralPath $psExe)) { $psExe = 'powershell.exe' }

    $argTokens = @(
        '-NoProfile'
        '-ExecutionPolicy', 'Bypass'
        '-File', (Format-WinArg $PSCommandPath)
        '-ElevatedAttempt'
        '-OriginalUserLocalAppData', (Format-WinArg $script:EffectiveLocalAppData)
        '-OriginalUserDesktop', (Format-WinArg $script:EffectiveDesktopDir)
        '-OriginalUserName', (Format-WinArg $script:EffectiveUserName)
    )
    if (-not $EmbeddedSelectionBase64 -and $resolvedSelectionPath) {
        $argTokens += @('-SelectionPath', (Format-WinArg $resolvedSelectionPath))
    }
    if (-not [string]::IsNullOrWhiteSpace($LogRoot)) {
        $argTokens += @('-LogRoot', (Format-WinArg $LogRoot))
    }
    if ($Resume) { $argTokens += '-Resume' }
    if (-not [string]::IsNullOrWhiteSpace($ResumeSessionId)) { $argTokens += @('-ResumeSessionId', (Format-WinArg $ResumeSessionId)) }
    if (-not [string]::IsNullOrWhiteSpace($ExternalCachePath)) { $argTokens += @('-ExternalCachePath', (Format-WinArg $ExternalCachePath)) }
    $argumentLine = $argTokens -join ' '

    $elevatedCompleted = $false
    $elevatedExitCode = 0
    try {
        Write-Host '  Tiến trình cài đặt đang chạy ở cửa sổ Administrator (vui lòng không đóng cửa sổ này)...' -ForegroundColor DarkGray
        $proc = Start-Process -FilePath $psExe -ArgumentList $argumentLine -Verb RunAs -PassThru -Wait
        $elevatedCompleted = $true
        if ($null -ne $proc -and $null -ne $proc.ExitCode) { $elevatedExitCode = [int]$proc.ExitCode }
    } catch {
        $script:ElevationFallbackReason = "Không nâng được quyền Administrator ($($_.Exception.Message)) — tiếp tục chạy ở chế độ User."
        Write-Host '  [ ! ] Không được cấp quyền Administrator (hoặc đã hủy UAC) — chuyển sang chế độ User.' -ForegroundColor Yellow
    }
    if ($elevatedCompleted) { exit $elevatedExitCode }
}

Show-Banner

if ($selectionLoadError -eq 'missing_file') {
    Write-Host "  [ ✕ ] Không tìm thấy selection.json: $SelectionPath" -ForegroundColor Red
    Write-Host '  Hãy đặt selection.json cùng thư mục với Install-HachihiApps.ps1 hoặc dùng -RescueMode.' -ForegroundColor Gray
    Write-Host ''
    Wait-ExitWithCountdown -Seconds 60
    exit 2
}
if ($selectionLoadError) {
    Write-Host "  [ ✕ ] Không đọc được danh sách ứng dụng: $selectionLoadError" -ForegroundColor Red
    Write-Host ''
    Wait-ExitWithCountdown -Seconds 60
    exit 4
}

$logDir = Join-Path $LogRoot 'logs'
try {
    New-Item -ItemType Directory -Path $logDir -Force | Out-Null
} catch {
    $logDir = Join-Path $script:EffectiveLocalAppData 'HACHIHI-Setup\logs'
    New-Item -ItemType Directory -Path $logDir -Force | Out-Null
}
$stamp = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$script:LogPath = Join-Path $logDir "HACHIHI-Setup-$stamp.log"
$summaryPath = Join-Path $logDir "HACHIHI-Setup-$stamp-summary.json"
$results = New-Object System.Collections.Generic.List[object]

$configSearchDirs = @($LogRoot, $PSScriptRoot) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Select-Object -Unique
$runnerConfig = Get-RunnerConfig -SelectionRunnerConfig $selection.runnerConfig -ConfigSearchDirs $configSearchDirs
$repoConfigGlobal = Get-RepositoryConfig -SelectionRepositories $selection.repositories -ConfigSearchDirs $configSearchDirs
# Acquire before cache maintenance, App Installer recovery or any install.
$sysMutex = $null; $sysMutexOwned = $false
try {
    $sysMutex = New-Object System.Threading.Mutex($false, 'Global\HACHIHI_PCSetup_SystemSession')
    try { $sysMutexOwned = $sysMutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $sysMutexOwned = $true }
} catch {
    Write-LogFile "Không thể lấy khóa phiên hệ thống: $($_.Exception.Message)" 'ERROR'
}
if (-not $sysMutexOwned) {
    if ($sysMutex) { $sysMutex.Dispose() }
    Write-Host 'Đang có phiên khác hoặc không thể lấy khóa hệ thống. Không bắt đầu cài đặt.' -ForegroundColor Yellow
    exit 6
}
$cacheRoot = Get-CacheRootPath -RunnerConfig $runnerConfig -SearchDirs $configSearchDirs
Invoke-CachePrune -CacheRoot $cacheRoot -RunnerConfig $runnerConfig

$sessionId = if ($selection.sessionId) { [string]$selection.sessionId } else { $stamp }
$selection | Add-Member -NotePropertyName sessionId -NotePropertyValue $sessionId -Force
$sessionStateFile = Join-Path (Join-Path (Get-SessionsRootDir) (Get-SafeFileName $sessionId)) 'state.json'
$bridgeToken = if ($selection.bridgeToken -and [string]$selection.bridgeToken -match '^[A-Za-z0-9._-]{16,128}$') {
    [string]$selection.bridgeToken
} else {
    New-SessionTokenHex
}
$allowedOriginsList = New-Object System.Collections.Generic.List[string]
foreach ($defaultOrigin in @('https://hachihi.vn', 'https://www.hachihi.vn', 'http://localhost:3000', 'http://127.0.0.1:3000')) {
    $allowedOriginsList.Add($defaultOrigin)
}
if ($repoConfigGlobal.github -and $repoConfigGlobal.github.pages_url) {
    try {
        $pUri = [Uri][string]$repoConfigGlobal.github.pages_url
        if ($pUri.Scheme -in @('http', 'https')) {
            $pAuth = $pUri.GetLeftPart([System.UriPartial]::Authority)
            if ($pAuth -and -not $allowedOriginsList.Contains($pAuth)) { $allowedOriginsList.Add($pAuth) }
        }
    } catch {}
}
if ($repoConfigGlobal.website -and $repoConfigGlobal.website.fallback_urls) {
    foreach ($fbUrl in $repoConfigGlobal.website.fallback_urls) {
        try {
            $fUri = [Uri][string]$fbUrl
            if ($fUri.Scheme -in @('http', 'https')) {
                $fAuth = $fUri.GetLeftPart([System.UriPartial]::Authority)
                if ($fAuth -and -not $allowedOriginsList.Contains($fAuth)) { $allowedOriginsList.Add($fAuth) }
            }
        } catch {}
    }
}
if ($selection.origin) {
    try {
        $selOriginUri = [Uri][string]$selection.origin
        if ($selOriginUri.Scheme -in @('http', 'https')) {
            $normOrigin = $selOriginUri.GetLeftPart([System.UriPartial]::Authority)
            if ($normOrigin -and -not $allowedOriginsList.Contains($normOrigin)) {
                $allowedOriginsList.Add($normOrigin)
            }
        }
    } catch {}
}

Initialize-NativeProcessApi
[Hachihi.NativeProcess]::ResetSessionState()
[Hachihi.NativeProcess]::InstallCtrlHandler()
$preflight = Invoke-PreflightCheck -Selection $selection -RunnerConfig $runnerConfig -LogDir $logDir -CacheRoot $cacheRoot

$liveApps = @()
foreach ($a in $selection.apps) {
    $aName = if ([string]::IsNullOrWhiteSpace([string]$a.name)) { [string]$a.id } else { [string]$a.name }
    $aSub = if ($a.type -eq 'font') {
        'Font'
    } elseif ($a.install_method -eq 'windows_feature' -or $a.type -eq 'windows_feature') {
        if ($a.featureName) { [string]$a.featureName } else { 'Windows Feature' }
    } elseif ($a.install_method -eq 'multi_source_download' -or $a.type -eq 'multi_source_download') {
        if ($a.version) { "ZIP v$($a.version)" } else { 'Website/GitHub/Drive' }
    } else {
        [string]$a.packageId
    }
    $liveApps += [ordered]@{
        id              = [string]$a.id
        name            = $aName
        type            = [string]$a.type
        packageId       = [string]$a.packageId
        sub             = $aSub
        checkState      = $null
        status          = 'pending'
        message         = 'Đang chờ'
        source          = ''
        bytesDownloaded = 0
        totalBytes      = 0
        workerIndex     = 0
        retryCount      = 0
    }
}
$livePayload = [ordered]@{
    sessionId          = $sessionId
    runnerVersion      = $script:RunnerVersion
    status             = 'running'
    controlState       = 'running'
    stopReason         = ''
    total              = $liveApps.Count
    completed          = 0
    currentName        = ''
    maxWorkers         = [int]$runnerConfig.scheduler.max_workers
    activeWorkersCount = 0
    preflight          = [ordered]@{
        architecture  = $preflight.Architecture
        isAdmin       = $preflight.IsAdmin
        hasWinGet     = $preflight.HasWinGet
        pendingReboot = $preflight.PendingReboot
        freeDiskGb    = $preflight.FreeDiskGb
    }
    apps               = $liveApps
}
$liveSync = [hashtable]::Synchronized(@{
    stop             = $false
    json             = '{}'
    logDir           = $logDir
    controlState     = 'running'
    pauseRequested   = $false
    stopRequested    = $false
    stopReason       = ''
    emergencyStopped = $false
    commandQueue     = (New-Object 'System.Collections.Concurrent.ConcurrentQueue[object]')
    activePids       = [hashtable]::Synchronized(@{})
    cancelledAppIds  = [hashtable]::Synchronized(@{})
})
Update-LiveJson -Sync $liveSync -Payload $livePayload
$liveBridge = Start-LiveStatusBridge -Sync $liveSync -Port 47832 -BridgeToken $bridgeToken -AllowedOrigins $allowedOriginsList.ToArray()

$isAdmin = $preflight.IsAdmin
$runModeLabel = if ($isAdmin) { 'Administrator (đã nâng quyền 1 lần)' } elseif (-not $needsAdminElevation) { 'User (chỉ cài Font/Portable — không cần UAC)' } else { 'User (tài khoản hiện tại)' }

Write-LogFile "HACHIHI PC Setup Runner v$($script:RunnerVersion). Số ứng dụng: $($selection.apps.Count)"
Write-LogFile "Windows: $($preflight.WindowsVersion) (Build $($preflight.BuildNumber), Arch=$($preflight.Architecture)), Admin=$isAdmin, WinGet=$($preflight.HasWinGet), FreeDisk=$($preflight.FreeDiskGb)GB"
if ($script:ElevationFallbackReason) { Write-LogFile $script:ElevationFallbackReason 'WARN' }

Write-Host "  Runner v$($script:RunnerVersion) • Số ứng dụng: $($selection.apps.Count)" -ForegroundColor White
Write-Host '  Chế độ quyền : ' -NoNewline -ForegroundColor DarkGray
Write-Host $runModeLabel -ForegroundColor $(if ($isAdmin) { 'Green' } else { 'Yellow' })
Write-Host '  Hệ điều hành : ' -NoNewline -ForegroundColor DarkGray
Write-Host "Windows Build $($preflight.BuildNumber) ($($preflight.Architecture)) · Trống $($preflight.FreeDiskGb) GB" -ForegroundColor Gray
Write-Host '  WinGet       : ' -NoNewline -ForegroundColor DarkGray
Write-Host $(if($preflight.HasWinGet){'Sẵn sàng'}else{'Không khả dụng (ứng dụng WinGet-only sẽ bị chặn)'}) -ForegroundColor $(if($preflight.HasWinGet){'Green'}else{'Yellow'})
if ($preflight.PendingReboot) {
    Write-Host '  [ ! ] Windows đang có yêu cầu khởi động lại chờ sẵn từ trước.' -ForegroundColor Yellow
}
Write-Host '  Thư mục log  : ' -NoNewline -ForegroundColor DarkGray
Write-Host "$logDir" -ForegroundColor DarkGray
Write-Host '  ────────────────────────────────────────────────────────' -ForegroundColor DarkGray
Write-Host ''

$winget = Get-Command winget.exe -ErrorAction SilentlyContinue
$script:HasWinGetClientModule = $false
if ($winget) {
    try {
        if (Get-Module -ListAvailable -Name Microsoft.WinGet.Client -ErrorAction SilentlyContinue) {
            Import-Module Microsoft.WinGet.Client -ErrorAction Stop
            if (Get-Command Get-WinGetPackage -ErrorAction SilentlyContinue) {
                $script:HasWinGetClientModule = $true
                Write-LogFile 'Sử dụng Microsoft.WinGet.Client để kiểm tra trạng thái gói WinGet.'
            }
        }
    } catch { $script:HasWinGetClientModule = $false }
}

if ($selection.options -and $selection.options.updateWingetFirst -and $winget) {
    Write-Host '  › Đang cập nhật nguồn WinGet trước khi cài...' -ForegroundColor Cyan
    Write-LogFile 'Đang cập nhật nguồn WinGet (winget source update)...'
    try {
        $srcProc = Invoke-TrackedProcess -FilePath 'winget.exe' -ArgumentList @('source','update','--disable-interactivity') -TimeoutSeconds 120
        $srcExit = $srcProc.ExitCode
        if ($srcExit -eq 0) {
            Write-Host '    [ ✓ ] Đã cập nhật nguồn WinGet thành công.' -ForegroundColor Green
        } else {
            Write-Host "    [ ! ] Cập nhật nguồn WinGet mã $srcExit — tiếp tục bằng cache hiện có." -ForegroundColor Yellow
        }
    } catch {
        Write-Host "    [ ! ] Không thể cập nhật nguồn WinGet: $($_.Exception.Message)" -ForegroundColor Yellow
    }
    Write-Host ''
}

$script:BuiltinPackagePolicies = @{
    'google.chrome'                               = @{ ParallelPolicy = 'auto';     ResourceGroup = 'msi-installer';   RequiresAdmin = $true;  RequiresReboot = $false }
    'zoom.zoom'                                   = @{ ParallelPolicy = 'auto';     ResourceGroup = 'msi-installer';   RequiresAdmin = $true;  RequiresReboot = $false }
    'thedocumentfoundation.libreoffice'           = @{ ParallelPolicy = 'auto';     ResourceGroup = 'msi-installer';   RequiresAdmin = $true;  RequiresReboot = $false }
    'onlyoffice.desktopeditors'                   = @{ ParallelPolicy = 'auto';     ResourceGroup = 'msi-installer';   RequiresAdmin = $true;  RequiresReboot = $false }
    'google.googledrive'                          = @{ ParallelPolicy = 'auto';     ResourceGroup = 'msi-installer';   RequiresAdmin = $true;  RequiresReboot = $false }
    '7zip.7zip'                                   = @{ ParallelPolicy = 'auto';     ResourceGroup = 'msi-installer';   RequiresAdmin = $true;  RequiresReboot = $false }
    'openjs.nodejs.lts'                           = @{ ParallelPolicy = 'auto';     ResourceGroup = 'msi-installer';   RequiresAdmin = $true;  RequiresReboot = $false }
    'microsoft.powertoys'                         = @{ ParallelPolicy = 'serial';   ResourceGroup = 'runtime-heavy';   RequiresAdmin = $true;  RequiresReboot = $false }
    'microsoft.dotnet.framework.developerpack_4.8'= @{ ParallelPolicy = 'serial';   ResourceGroup = 'windows-runtime'; RequiresAdmin = $true;  RequiresReboot = $false }
    'microsoft.vcredist.2015+.x64'                = @{ ParallelPolicy = 'serial';   ResourceGroup = 'windows-runtime'; RequiresAdmin = $true;  RequiresReboot = $false }
    'mozilla.firefox'                             = @{ ParallelPolicy = 'parallel'; ResourceGroup = 'independent';     RequiresAdmin = $true;  RequiresReboot = $false }
    'microsoft.edge'                              = @{ ParallelPolicy = 'parallel'; ResourceGroup = 'independent';     RequiresAdmin = $true;  RequiresReboot = $false }
    'vngcorp.zalo'                                = @{ ParallelPolicy = 'parallel'; ResourceGroup = 'independent';     RequiresAdmin = $true;  RequiresReboot = $false }
    'telegram.telegramdesktop'                    = @{ ParallelPolicy = 'parallel'; ResourceGroup = 'independent';     RequiresAdmin = $true;  RequiresReboot = $false }
    'slacktechnologies.slack'                     = @{ ParallelPolicy = 'parallel'; ResourceGroup = 'independent';     RequiresAdmin = $true;  RequiresReboot = $false }
    'microsoft.onedrive'                          = @{ ParallelPolicy = 'parallel'; ResourceGroup = 'independent';     RequiresAdmin = $true;  RequiresReboot = $false }
    'rustdesk.rustdesk'                           = @{ ParallelPolicy = 'parallel'; ResourceGroup = 'independent';     RequiresAdmin = $true;  RequiresReboot = $false }
    'voidtools.everything'                        = @{ ParallelPolicy = 'parallel'; ResourceGroup = 'independent';     RequiresAdmin = $true;  RequiresReboot = $false }
    'videolan.vlc'                                = @{ ParallelPolicy = 'parallel'; ResourceGroup = 'independent';     RequiresAdmin = $true;  RequiresReboot = $false }
    'microsoft.visualstudiocode'                  = @{ ParallelPolicy = 'parallel'; ResourceGroup = 'independent';     RequiresAdmin = $true;  RequiresReboot = $false }
    'git.git'                                     = @{ ParallelPolicy = 'parallel'; ResourceGroup = 'independent';     RequiresAdmin = $true;  RequiresReboot = $false }
    'python.python.3.13'                          = @{ ParallelPolicy = 'parallel'; ResourceGroup = 'independent';     RequiresAdmin = $true;  RequiresReboot = $false }
    'python.python.3.15'                          = @{ ParallelPolicy = 'parallel'; ResourceGroup = 'independent';     RequiresAdmin = $true;  RequiresReboot = $false }
    'notepad++.notepad++'                         = @{ ParallelPolicy = 'parallel'; ResourceGroup = 'independent';     RequiresAdmin = $true;  RequiresReboot = $false }
}

function Resolve-AppExecutionPolicy {
    param($App)
    $appType = if ($App.install_method) { ([string]$App.install_method).Trim().ToLowerInvariant() } else { ([string]$App.type).Trim().ToLowerInvariant() }
    $pkgIdLower = if ($App.packageId) { ([string]$App.packageId).Trim().ToLowerInvariant() } else { '' }
    $builtin = if ($pkgIdLower -and $script:BuiltinPackagePolicies.ContainsKey($pkgIdLower)) { $script:BuiltinPackagePolicies[$pkgIdLower] } else { $null }

    $parallelPolicy = if ($App.parallelPolicy -and ([string]$App.parallelPolicy -in @('parallel', 'auto', 'serial'))) {
        [string]$App.parallelPolicy
    } elseif ($builtin) {
        [string]$builtin.ParallelPolicy
    } elseif ($appType -eq 'font') { 'auto' }
      elseif ($appType -eq 'multi_source_download') { 'parallel' }
      elseif ($appType -eq 'windows_feature') { 'serial' }
      else { 'serial' }

    $resourceGroup = if (-not [string]::IsNullOrWhiteSpace([string]$App.resourceGroup)) {
        [string]$App.resourceGroup
    } elseif ($builtin) {
        [string]$builtin.ResourceGroup
    } elseif ($appType -eq 'font') { 'font-install' }
      elseif ($appType -eq 'multi_source_download') { 'app-' + (Get-SafeFileName ([string]$App.id)) }
      elseif ($appType -eq 'windows_feature') { 'windows-feature' }
      elseif ($parallelPolicy -eq 'serial') { 'serial-exclusive' }
      else { 'independent' }

    if (($appType -eq 'winget_with_fallback' -or ($runnerConfig.scheduler.safe_mode -and $appType -eq 'winget')) -and $parallelPolicy -ne 'serial') {
        $parallelPolicy = 'auto'
        $resourceGroup = 'msi-installer'
    }
    $deps = @()
    if ($App.dependsOn) {
        foreach ($d in $App.dependsOn) {
            $ds = [string]$d
            if (-not [string]::IsNullOrWhiteSpace($ds)) { $deps += $ds.Trim() }
        }
    }

    $requiresAdmin = if ($null -ne $App.requiresAdmin) { [bool]$App.requiresAdmin }
                     elseif ($builtin) { [bool]$builtin.RequiresAdmin }
                     else { ($appType -in @('winget', 'winget_with_fallback', 'windows_feature')) }

    $requiresReboot = if ($null -ne $App.requiresReboot) { [bool]$App.requiresReboot }
                      elseif ($builtin) { [bool]$builtin.RequiresReboot }
                      else { $false }

    return [pscustomobject]@{
        ParallelPolicy = $parallelPolicy
        ResourceGroup  = $resourceGroup
        DependsOn      = $deps
        RequiresAdmin  = $requiresAdmin
        RequiresReboot = $requiresReboot
        IsKnownPolicy  = ($null -ne $builtin -or ($null -ne $App.parallelPolicy) -or ($appType -in @('font', 'multi_source_download', 'windows_feature')))
    }
}

function Install-WindowsFeatureApp {
    param(
        $App,
        [scriptblock]$OnStage = $null,
        [hashtable]$LiveSync = $null,
        [int]$AppIndex = -1,
        [string]$AppId = '',
        [int]$TimeoutSeconds = 2700
    )
    $appName = if ([string]::IsNullOrWhiteSpace([string]$App.name)) { [string]$App.id } else { [string]$App.name }
    $featureName = ([string]$App.featureName).Trim()
    if ([string]::IsNullOrWhiteSpace($featureName) -or $featureName -notmatch '^[A-Za-z0-9._-]+$') { throw 'featureName không hợp lệ.' }
    if (-not (Test-IsAdministrator)) { throw "Cần chạy với quyền Administrator để bật tính năng Windows '$featureName'." }

    Write-LogFile "Kiểm tra tính năng Windows $appName ($featureName)" -AppId $AppId -Phase 'preflight'
    if ($OnStage) { & $OnStage $null 'Đang kiểm tra tính năng Windows…' 'running' $null }

    $infoProc = Invoke-TrackedProcess -FilePath 'dism.exe' -ArgumentList @('/online', '/get-featureinfo', "/featurename:$featureName", '/english') -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId -TimeoutSeconds 180
    $infoText = ($infoProc.Output | ForEach-Object { [string]$_ }) -join "`n"
    if ($infoProc.ExitCode -eq 0 -and $infoText -match '(?im)^\s*State\s*:\s*Enabled\s*$') {
        return @{ Status = 'AlreadyInstalled'; CheckState = 'up_to_date'; Source = 'dism'; Message = "Đã bật sẵn tính năng $featureName trên Windows (bỏ qua)" }
    }

    if ($OnStage) { & $OnStage 'not_installed' "Đang bật tính năng $featureName qua DISM…" 'installing' $null }
    $enProc = Invoke-TrackedProcess -FilePath 'dism.exe' -ArgumentList @('/online', '/enable-feature', "/featurename:$featureName", '/all', '/norestart') -LiveSync $LiveSync -AppIndex $AppIndex -AppId $AppId -TimeoutSeconds $TimeoutSeconds
    foreach ($line in $enProc.Output) {
        $txt = [string]$line
        if ($txt -and $txt.Trim().Length -gt 1) { Write-LogFile $txt -AppId $AppId -Phase 'install' }
    }
    if ($enProc.ExitCode -eq 0) {
        return @{ Status = 'Success'; CheckState = 'not_installed'; Source = 'dism'; Message = "Đã bật tính năng $featureName thành công" }
    }
    if ($enProc.ExitCode -eq 3010) {
        return @{ Status = 'RebootRequired'; CheckState = 'not_installed'; Source = 'dism'; Message = "Đã bật $featureName (cần khởi động lại Windows để hoàn tất)" }
    }
    throw "DISM kết thúc với mã lỗi $($enProc.ExitCode)."
}

function Invoke-AppInstallWorker {
    param(
        $App,
        [int]$AppIndex,
        [string]$WorkerLogPath,
        $EventQueue,
        $FontWriteLock,
        [hashtable]$LiveSync = $null,
        [string]$SelectionOrigin = '',
        [string]$SessionId = '',
        $SelectionRepositories = $null,
        [string[]]$ConfigSearchDirs = @(),
        [bool]$HasWinGetClientModule = $false,
        [bool]$HasWinGet = $true,
        $RunnerConfig = $null,
        [string]$CacheRoot = '',
        [string]$EffectiveLocalAppData = '',
        [string]$EffectiveDesktopDir = '',
        [string]$HostArch = 'x64',
        [long]$MaxFontFileDownloadBytes = 52428800,
        [long]$MaxFontPackDownloadBytes = 157286400,
        [long]$MaxFontExtractEntryBytes = 31457280,
        [long]$MaxFontPackExtractBytes = 157286400,
        [int]$MaxFontZipEntries = 2000,
        [int]$FontDownloadTimeoutMs = 45000
    )

    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    $script:LogPath = $WorkerLogPath
    $script:LogWriteLock = [hashtable]::Synchronized(@{})
    $script:HasWinGetClientModule = $HasWinGetClientModule
    $script:EffectiveLocalAppData = $EffectiveLocalAppData
    $script:EffectiveDesktopDir = $EffectiveDesktopDir
    $script:MaxFontFileDownloadBytes = $MaxFontFileDownloadBytes
    $script:MaxFontPackDownloadBytes = $MaxFontPackDownloadBytes
    $script:MaxFontExtractEntryBytes = $MaxFontExtractEntryBytes
    $script:MaxFontPackExtractBytes = $MaxFontPackExtractBytes
    $script:MaxFontZipEntries = $MaxFontZipEntries
    $script:FontDownloadTimeoutMs = $FontDownloadTimeoutMs

    if ($HasWinGetClientModule) {
        try { Import-Module Microsoft.WinGet.Client -ErrorAction SilentlyContinue } catch {}
    }

    $emitStage = {
        param($chkState, [string]$msg, [string]$liveStatus = 'running', $extra = $null)
        if ($null -ne $EventQueue) {
            $payload = [ordered]@{
                Type       = 'stage'
                AppIndex   = $AppIndex
                CheckState = $chkState
                Status     = $liveStatus
                Message    = $msg
            }
            if ($extra) {
                foreach ($k in $extra.Keys) { $payload[$k] = $extra[$k] }
            }
            $EventQueue.Enqueue($payload)
        }
    }

    $name = [string]$App.name
    if ([string]::IsNullOrWhiteSpace($name)) { $name = [string]$App.id }
    $appIdStr = [string]$App.id
    $installMethod = if ($App.install_method) { ([string]$App.install_method).Trim().ToLowerInvariant() } else { ([string]$App.type).Trim().ToLowerInvariant() }

    $status = 'Failed'
    $message = ''
    $checkState = $null
    $sourceUsed = ''
    $installedVer = ''
    $errorCode = ''
    $swWorker = [System.Diagnostics.Stopwatch]::StartNew()

    $assertNotStopped = {
        $appStop = ($LiveSync -and $appIdStr -and $LiveSync.cancelledAppIds -and $LiveSync.cancelledAppIds.ContainsKey($appIdStr))
        $sessStop = (($LiveSync -and $LiveSync.stopRequested) -or [Hachihi.NativeProcess]::StopRequested)
        if ($sessStop -or $appStop) { throw (New-Object System.OperationCanceledException 'Đã dừng theo yêu cầu.') }
    }

    try {
        & $assertNotStopped
        if ($App.architectures -and @($App.architectures).Count -gt 0) {
            $archList = @($App.architectures | ForEach-Object { ([string]$_).ToLowerInvariant() })
            if ($HostArch -notin $archList -and 'any' -notin $archList) {
                $status = 'Blocked'
                $message = "Không hỗ trợ kiến trúc CPU hiện tại ($HostArch)."
                $errorCode = 'UNSUPPORTED_ARCH'
                return [pscustomobject]@{
                    AppIndex = $AppIndex; Id = $appIdStr; Name = $name; CheckState = $null; Status = $status; Message = $message
                    Source = ''; InstalledVersion = ''; ErrorCode = $errorCode; DurationMs = [long]$swWorker.ElapsedMilliseconds
                    WorkerLogPath = $WorkerLogPath; FinishedAt = (Get-Date).ToString('o')
                }
            }
        }

        switch ($installMethod) {
            { $_ -in @('winget', 'winget_with_fallback') } {
                $id = [string]$App.packageId
                if ($installMethod -eq 'winget' -and -not $HasWinGet) {
                    $status = 'Blocked'
                    $errorCode = 'WINGET_MISSING'
                    $message = 'Thiếu WinGet trên máy (chặn cài đặt gói WinGet-only).'
                    break
                }
                if ([string]::IsNullOrWhiteSpace($id) -or ($id -notmatch '^[A-Za-z0-9._+-]+$')) {
                    throw 'packageId không hợp lệ.'
                }
                $wRes = Install-WingetWithFallback -App $App -LiveSync $LiveSync -AppIndex $AppIndex -AppId $appIdStr -OnStage $emitStage -SelectionRepositories $SelectionRepositories -ConfigSearchDirs $ConfigSearchDirs -RunnerConfig $RunnerConfig -SelectionOrigin $SelectionOrigin -SessionId $SessionId -CacheRoot $CacheRoot -HasWinGet $HasWinGet
                $status = $wRes.Status
                $message = $wRes.Message
                if ($wRes.ContainsKey('CheckState')) { $checkState = $wRes.CheckState }
                if ($wRes.ContainsKey('Source')) { $sourceUsed = [string]$wRes.Source }
                if ($wRes.ContainsKey('InstalledVersion')) { $installedVer = [string]$wRes.InstalledVersion }
                if ($wRes.ContainsKey('ErrorCode')) { $errorCode = [string]$wRes.ErrorCode }
            }
            'multi_source_download' {
                $msResult = Install-PortableApplication -App $App -SelectionRepositories $SelectionRepositories -ConfigSearchDirs $ConfigSearchDirs -OnStage $emitStage -LiveSync $LiveSync -SessionId $SessionId -SelectionOrigin $SelectionOrigin -RunnerConfig $RunnerConfig -CacheRoot $CacheRoot -EffectiveLocalAppData $EffectiveLocalAppData -EffectiveDesktopDir $EffectiveDesktopDir
                $status = $msResult.Status
                $message = $msResult.Message
                if ($msResult.ContainsKey('CheckState')) { $checkState = $msResult.CheckState }
                if ($msResult.ContainsKey('Source')) { $sourceUsed = [string]$msResult.Source }
                if ($msResult.ContainsKey('InstalledVersion')) { $installedVer = [string]$msResult.InstalledVersion }
            }
            'windows_feature' {
                $wfTimeout = if ($RunnerConfig -and $RunnerConfig.timeouts -and $RunnerConfig.timeouts.windows_feature_seconds) { [int]$RunnerConfig.timeouts.windows_feature_seconds } else { 2700 }
                $wfResult = Install-WindowsFeatureApp -App $App -OnStage $emitStage -LiveSync $LiveSync -AppIndex $AppIndex -AppId $appIdStr -TimeoutSeconds $wfTimeout
                $status = $wfResult.Status
                $message = $wfResult.Message
                if ($wfResult.ContainsKey('CheckState')) { $checkState = $wfResult.CheckState }
                if ($wfResult.ContainsKey('Source')) { $sourceUsed = [string]$wfResult.Source }
            }
            'font' {
                $fontResult = Install-FontPackage -App $App -SelectionOrigin $SelectionOrigin -FontWriteLock $FontWriteLock -OnStage $emitStage -LiveSync $LiveSync -SelectionRepositories $SelectionRepositories -ConfigSearchDirs $ConfigSearchDirs -RunnerConfig $RunnerConfig -SessionId $SessionId -CacheRoot $CacheRoot -EffectiveLocalAppData $EffectiveLocalAppData
                $status = $fontResult.Status
                $message = $fontResult.Message
                if ($fontResult.ContainsKey('CheckState')) { $checkState = $fontResult.CheckState }
                if ($fontResult.ContainsKey('Source')) { $sourceUsed = [string]$fontResult.Source }
            }
            default {
                throw "Loại cài đặt chưa hỗ trợ: $installMethod"
            }
        }
    } catch {
        $ex = $_.Exception
        if ($ex -is [System.OperationCanceledException] -or ($LiveSync -and $LiveSync.stopRequested) -or ($LiveSync -and $appIdStr -and $LiveSync.cancelledAppIds -and $LiveSync.cancelledAppIds.ContainsKey($appIdStr)) -or [Hachihi.NativeProcess]::StopRequested) {
            $status = 'Cancelled'
            $errorCode = 'CANCELLED'
            $message = 'Đã dừng an toàn theo yêu cầu.'
            Write-LogFile "$name đã dừng theo yêu cầu." 'WARN' -AppId $appIdStr
        } elseif ($ex -is [System.TimeoutException] -or $ex.Message -match 'vượt quá thời gian') {
            $status = 'TimedOut'
            $errorCode = 'TIMEOUT'
            $message = $ex.Message
            Write-LogFile "$name quá thời gian: $($ex.Message)" 'ERROR' -AppId $appIdStr -ErrorCode 'TIMEOUT'
        } else {
            $status = 'Failed'
            $errorCode = 'INSTALL_FAILED'
            $message = if ($installMethod -eq 'multi_source_download') { "${name}: $($ex.Message)" } else { $ex.Message }
            Write-LogFile "$name thất bại: $($ex.Message)" 'ERROR' -AppId $appIdStr -ErrorCode $errorCode
        }
    }

    $swWorker.Stop()
    return [pscustomobject]@{
        AppIndex         = $AppIndex
        Id               = $appIdStr
        Name             = $name
        CheckState       = $checkState
        Status           = $status
        Message          = $message
        Source           = $sourceUsed
        InstalledVersion = $installedVer
        ErrorCode        = $errorCode
        DurationMs       = [long]$swWorker.ElapsedMilliseconds
        WorkerLogPath    = $WorkerLogPath
        FinishedAt       = (Get-Date).ToString('o')
    }
}

$workerLogDir = Join-Path $logDir 'workers'
New-Item -ItemType Directory -Path $workerLogDir -Force | Out-Null

$total = $selection.apps.Count
$cfgMaxWorkers = if ($runnerConfig -and $runnerConfig.scheduler -and $runnerConfig.scheduler.max_workers) { [int]$runnerConfig.scheduler.max_workers } else { 3 }
$maxWorkers = [Math]::Max(1, [Math]::Min(3, $cfgMaxWorkers))
$poolSize = [Math]::Min($maxWorkers, [Math]::Max(1, $total))

$retry1618Delays = @(5, 15, 30, 60, 60)
if ($runnerConfig -and $runnerConfig.retry -and $runnerConfig.retry.msi_1618_delays_seconds) {
    $customDelays = @($runnerConfig.retry.msi_1618_delays_seconds | ForEach-Object { [int]$_ } | Where-Object { $_ -gt 0 })
    if ($customDelays.Count -gt 0) { $retry1618Delays = $customDelays }
}
$maxTotalRetryWaitSec = if ($runnerConfig -and $runnerConfig.retry -and $runnerConfig.retry.max_total_retry_wait_seconds) { [int]$runnerConfig.retry.max_total_retry_wait_seconds } else { 240 }

$sessionDir = Split-Path -Parent $sessionStateFile
$sessionSelectionFile = Join-Path $sessionDir 'selection.json'
try { Write-AtomicJsonFile -Path $sessionSelectionFile -Object $selection -Depth 12 } catch {}
$sessionStartedUtc = [DateTime]::UtcNow

$tasks = New-Object System.Collections.Generic.List[object]
$selectedIdsSet = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
foreach ($a in $selection.apps) {
    if ($a.id) { [void]$selectedIdsSet.Add([string]$a.id) }
}

$resumedStatusById = @{}
if ($script:ResumedSessionState -and $script:ResumedSessionState.apps) {
    foreach ($ra in $script:ResumedSessionState.apps) {
        if ($ra.id) { $resumedStatusById[[string]$ra.id] = $ra }
    }
}

for ($i = 0; $i -lt $total; $i++) {
    $app = $selection.apps[$i]
    $name = [string]$app.name
    if ([string]::IsNullOrWhiteSpace($name)) { $name = [string]$app.id }
    $policy = Resolve-AppExecutionPolicy -App $app
    $inSelectionDeps = @($policy.DependsOn | Where-Object { $selectedIdsSet.Contains($_) })

    $safeWorkerId = Get-SafeFileName ([string]$app.id)
    if ([string]::IsNullOrWhiteSpace($safeWorkerId)) { $safeWorkerId = "task-$($i + 1)" }
    $wLogPath = Join-Path $workerLogDir "$safeWorkerId.log"

    $subTag = if ($app.type -eq 'font') {
        'Font'
    } elseif ($app.install_method -eq 'windows_feature' -or $app.type -eq 'windows_feature') {
        if ($app.featureName) { [string]$app.featureName } else { 'Windows Feature' }
    } elseif ($app.install_method -eq 'multi_source_download' -or $app.type -eq 'multi_source_download') {
        if ($app.version) { "ZIP v$($app.version)" } else { 'ZIP' }
    } else {
        [string]$app.packageId
    }

    $tasks.Add([pscustomobject]@{
        Index             = $i
        Id                = [string]$app.id
        Name              = $name
        SubTag            = $subTag
        App               = $app
        Policy            = $policy
        InSelectionDeps   = $inSelectionDeps
        WorkerLogPath     = $wLogPath
        State             = 'queued'
        WaitLogged        = ''
        RetryCount        = 0
        TotalRetryWaitSec = 0
        NextRetryAt       = $null
        AssignedSlot      = 0
    })
}

$taskById = @{}
foreach ($t in $tasks) { $taskById[$t.Id] = $t }
$visitState = @{}
function Test-DepCycle {
    param([string]$NodeId)
    if (-not $taskById.ContainsKey($NodeId)) { return $false }
    if ($visitState[$NodeId] -eq 1) { return $true }
    if ($visitState[$NodeId] -eq 2) { return $false }
    $visitState[$NodeId] = 1
    foreach ($depId in $taskById[$NodeId].InSelectionDeps) {
        if (Test-DepCycle -NodeId $depId) { return $true }
    }
    $visitState[$NodeId] = 2
    return $false
}

Write-LogFile "Scheduler V2: tối đa $maxWorkers luồng song song (SafeMode=$($runnerConfig.scheduler.safe_mode) · RunspacePool=$poolSize)."
Write-Host "  › Chế độ An toàn: tối đa $poolSize luồng song song, tự động tuần tự hóa phụ thuộc & khóa tài nguyên." -ForegroundColor Cyan
Write-Host '  › Điều khiển CMD: [P] Tạm dừng · [R] Tiếp tục · [Ctrl+C] Dừng an toàn (đồng bộ 2 chiều với trình duyệt)' -ForegroundColor DarkGray
Write-Host ''

Initialize-NativeProcessApi
[Hachihi.NativeProcess]::InstallCtrlHandler()

$prevTreatCtrlC = $false
$changedTreatCtrlC = $false
try {
    $prevTreatCtrlC = [Console]::TreatControlCAsInput
    [Console]::TreatControlCAsInput = $true
    $changedTreatCtrlC = $true
} catch {}

$fontWriteLock = [hashtable]::Synchronized(@{})
$eventQueue = New-Object 'System.Collections.Concurrent.ConcurrentQueue[object]'
$selectionOrigin = if ($selection.asset_base_url) { [string]$selection.asset_base_url } elseif ($selection.origin) { [string]$selection.origin } else { '' }
$selectionRepositories = if ($selection.repositories) { $selection.repositories } else { $null }

$iss = [System.Management.Automation.Runspaces.InitialSessionState]::CreateDefault()
foreach ($fnName in @(
    'Write-LogFile',
    'Remove-SensitiveLogText',
    'Format-WinArg',
    'Get-SafeFileName',
    'Get-Sha256',
    'Write-AtomicJsonFile',
    'Test-IsPlaceholderValue',
    'Test-IsAdministrator',
    'Test-AllowedDownloadDomain',
    'Get-HostSystemProfile',
    'Get-HachihiProgramDataBase',
    'Get-CacheRootPath',
    'Get-CachedArtifact',
    'Save-CachedArtifact',
    'Initialize-NativeProcessApi',
    'Invoke-TrackedProcess',
    'Initialize-NativeFontApi',
    'Register-WindowsFontSession',
    'Install-FontPackage',
    'Resolve-GoogleDriveDownloadUrl',
    'Test-BinarySignature',
    'Test-DownloadedArtifact',
    'Test-ZipArchiveValid',
    'Merge-ConfigDictionary',
    'Get-RepositoryConfig',
    'Resolve-WebsiteUrl',
    'Resolve-GitHubReleaseUrl',
    'Resolve-GoogleDriveFile',
    'Resolve-DownloadSources',
    'Invoke-HttpStreamDownload',
    'Invoke-ManagedDownload',
    'Expand-SoftwareArchive',
    'Get-EffectiveDesktopPath',
    'New-DesktopShortcut',
    'Install-PortableApplication',
    'ConvertFrom-WinGetTableOutput',
    'Get-RegistryInstalledApp',
    'Get-InstalledApplicationVersion',
    'Get-AvailableApplicationVersion',
    'Get-InstalledApplicationState',
    'Get-WinGetPackageState',
    'Invoke-ApplicationInstall',
    'Invoke-ApplicationUpgrade',
    'Install-MsiPackage',
    'Install-ExePackage',
    'Install-WingetWithFallback',
    'Install-WindowsFeatureApp',
    'Invoke-AppInstallWorker'
)) {
    $fnCmd = Get-Command -Name $fnName -CommandType Function -ErrorAction Stop
    $iss.Commands.Add((New-Object System.Management.Automation.Runspaces.SessionStateFunctionEntry($fnName, $fnCmd.ScriptBlock.ToString())))
}

$pool = [runspacefactory]::CreateRunspacePool(1, $poolSize, $iss, $Host)
$pool.Open()

$orderedResults = New-Object object[] $total
$completedById = @{}
$activeWorkers = New-Object System.Collections.Generic.List[object]
$activeResourceGroups = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
$serialExclusiveActive = $false
$completedCount = 0
$sessionStopped = $false
$stopReasonFinal = ''
$pauseAnnounced = $false
$pausingAnnounced = $false

function ConvertTo-LiveStatusName {
    param([string]$Status)
    switch ($Status) {
        'Success'            { return 'success' }
        'SuccessWithWarning' { return 'success_with_warning' }
        'AlreadyInstalled'   { return 'already_installed' }
        'RebootRequired'     { return 'reboot_required' }
        'Reboot_Required'    { return 'reboot_required' }
        'Skipped'            { return 'skipped' }
        'Blocked'            { return 'blocked' }
        'TimedOut'           { return 'timed_out' }
        'Cancelled'          { return 'cancelled' }
        'RetryWaiting'       { return 'retry_waiting' }
        'Failed'             { return 'failed' }
        default              { return $Status.ToLowerInvariant() }
    }
}

function Save-CurrentCheckpoint {
    param([string]$SessionStatus = 'running')
    $cpApps = @()
    foreach ($la in $liveApps) {
        $cpApps += @{
            id               = $la.id
            name             = $la.name
            status           = $la.status
            source           = $la.source
            message          = $la.message
            retryCount       = $la.retryCount
        }
    }
    Save-SessionCheckpoint -SessionFilePath $sessionStateFile -State @{
        schemaVersion = 2
        sessionId     = $sessionId
        status        = $SessionStatus
        selectionPath = $sessionSelectionFile
        logDir        = $logDir
        completed     = $script:completedCount
        total         = $total
        apps          = $cpApps
    }
}

function Complete-TaskOutcome {
    param(
        $Task,
        [string]$Status,
        [string]$Message,
        $CheckState,
        [string]$FinishedAt = '',
        [string]$Source = '',
        [string]$InstalledVersion = '',
        [string]$ErrorCode = '',
        [long]$DurationMs = 0,
        [switch]$QuietConsole
    )
    if ([string]::IsNullOrWhiteSpace($FinishedAt)) { $FinishedAt = (Get-Date).ToString('o') }
    $script:completedCount++
    $orderedResults[$Task.Index] = [pscustomobject]@{
        id               = $Task.Id
        name             = $Task.Name
        checkState       = $CheckState
        status           = $Status
        message          = $Message
        source           = $Source
        installedVersion = $InstalledVersion
        errorCode        = $ErrorCode
        durationMs       = $DurationMs
        attempts         = ($Task.RetryCount + 1)
        finishedAt       = $FinishedAt
    }
    $completedById[$Task.Id] = [pscustomobject]@{ Status = $Status; Name = $Task.Name }
    $Task.State = 'completed'

    if (-not $QuietConsole) {
        $pbar = Get-ProgressBar -Current $script:completedCount -Total $total
        $pctNow = [int][Math]::Round(($script:completedCount / [Math]::Max(1, $total)) * 100)
        try { $Host.UI.RawUI.WindowTitle = "Hachihi.vn [$($script:completedCount)/$total - $pctNow%] $($Task.Name)" } catch {}

        Write-Host "  $pbar  " -NoNewline -ForegroundColor DarkCyan
        Write-Host "[$($script:completedCount)/$total] " -NoNewline -ForegroundColor Cyan
        Write-Host "$($Task.Name) " -NoNewline -ForegroundColor White
        Write-Host "($($Task.SubTag))" -ForegroundColor DarkGray

        if ($Status -eq 'Success') {
            Write-Host '      [ ✓ ] ' -NoNewline -ForegroundColor Green
            Write-Host $Message -ForegroundColor Green
        } elseif ($Status -eq 'SuccessWithWarning') {
            Write-Host '      [ ! ] ' -NoNewline -ForegroundColor Yellow
            Write-Host $Message -ForegroundColor Yellow
        } elseif ($Status -eq 'AlreadyInstalled' -or $Status -eq 'Skipped') {
            Write-Host '      [ • ] ' -NoNewline -ForegroundColor Yellow
            Write-Host $Message -ForegroundColor DarkYellow
        } elseif ($Status -in @('RebootRequired', 'Reboot_Required')) {
            Write-Host '      [ ↻ ] ' -NoNewline -ForegroundColor Cyan
            Write-Host $Message -ForegroundColor Cyan
        } elseif ($Status -eq 'Cancelled') {
            Write-Host '      [ ⊘ ] ' -NoNewline -ForegroundColor DarkYellow
            Write-Host $Message -ForegroundColor DarkYellow
        } elseif ($Status -eq 'Blocked') {
            Write-Host '      [ ⛔ ] ' -NoNewline -ForegroundColor DarkYellow
            Write-Host $Message -ForegroundColor Yellow
        } else {
            Write-Host '      [ ✕ ] ' -NoNewline -ForegroundColor Red
            Write-Host $Message -ForegroundColor Red
        }
        Write-Host ''
    }

    Write-LogFile "[$($Task.Name)] Kết quả: $Status ($Source) - $Message" -AppId $Task.Id -Phase 'complete' -Source $Source -ErrorCode $ErrorCode -DurationMs $DurationMs

    $liveApps[$Task.Index].checkState = $CheckState
    $liveApps[$Task.Index].status = (ConvertTo-LiveStatusName -Status $Status)
    $liveApps[$Task.Index].message = $Message
    if ($Source) { $liveApps[$Task.Index].source = $Source }
    $liveApps[$Task.Index].workerIndex = 0
    $livePayload.completed = $script:completedCount
    $livePayload.activeWorkersCount = $activeWorkers.Count
    $runningNames = @($activeWorkers | ForEach-Object { $_.Task.Name })
    $livePayload.currentName = if ($runningNames.Count -gt 0) { $runningNames -join ', ' } else { '' }
    Update-LiveJson -Sync $liveSync -Payload $livePayload
    Save-CurrentCheckpoint -SessionStatus 'running'
}

# Pre-mark dependency cycles cleanly without silently removing dependencies
foreach ($t in $tasks) {
    $visitState.Clear()
    if (Test-DepCycle -NodeId $t.Id) {
        Write-LogFile "Cấu hình phụ thuộc bị vòng lặp ở '$($t.Name)' — đánh dấu Blocked để tránh deadlock." 'ERROR' -AppId $t.Id -ErrorCode 'DEPENDENCY_CYCLE'
        Complete-TaskOutcome -Task $t -Status 'Blocked' -Message 'Lỗi cấu hình: phát hiện vòng lặp phụ thuộc (dependency cycle).' -CheckState $null -ErrorCode 'DEPENDENCY_CYCLE'
    }
}

# Resume never trusts terminal status from a stale checkpoint. Re-run per-method read-only checks.
# Fonts use their existing idempotent duplicate checks; WinGet/portable use installed-state checks.
if ($script:ResumedSessionState) {
    Write-LogFile 'Resume: kiểm tra lại từng ứng dụng trước khi xử lý, không sao chép trạng thái thành công cũ.' 'INFO'
}

Save-CurrentCheckpoint -SessionStatus 'running'

function Invoke-SafeStopSession {
    param([string]$Reason)
    if ($script:sessionStopped) { return }
    $script:sessionStopped = $true
    $script:stopReasonFinal = if ([string]::IsNullOrWhiteSpace($Reason)) { 'Người dùng yêu cầu dừng phiên cài đặt' } else { $Reason }

    $liveSync.stopRequested = $true
    $liveSync.stopReason = $script:stopReasonFinal
    $liveSync.controlState = 'stopping'
    $livePayload.status = 'stopping'
    $livePayload.controlState = 'stopping'
    $livePayload.stopReason = $script:stopReasonFinal
    Update-LiveJson -Sync $liveSync -Payload $livePayload

    Write-Host ''
    Write-Host "  [ ⏹ ] ĐANG DỪNG AN TOÀN: $($script:stopReasonFinal)" -ForegroundColor Yellow
    Write-Host '      › Ngừng nhận ứng dụng mới, dừng các luồng đang chạy và dọn tiến trình con...' -ForegroundColor DarkGray
    Write-LogFile "Nhận lệnh DỪNG AN TOÀN: $($script:stopReasonFinal)" 'WARN'

    [Hachihi.NativeProcess]::StopRequested = $true
    [Hachihi.NativeProcess]::KillAllRegisteredTrees()

    $deadline = (Get-Date).AddSeconds(4)
    while ($activeWorkers.Count -gt 0) {
        for ($w = $activeWorkers.Count - 1; $w -ge 0; $w--) {
            $aw = $activeWorkers[$w]
            if ($aw.Handle.IsCompleted -or (Get-Date) -ge $deadline) {
                [Hachihi.NativeProcess]::KillAppIndex($aw.Task.Index)
                if (-not $aw.Handle.IsCompleted) {
                    try { $aw.Ps.Stop() } catch {}
                }
                $resObj = $null
                if ($aw.Handle.IsCompleted) {
                    try {
                        $outCol = $aw.Ps.EndInvoke($aw.Handle)
                        if ($outCol -and $outCol.Count -gt 0) { $resObj = $outCol[$outCol.Count - 1] }
                    } catch {}
                }
                try { $aw.Ps.Dispose() } catch {}
                if ($aw.IsSerial) { $script:serialExclusiveActive = $false }
                if ($aw.LockedResourceGroup) { [void]$activeResourceGroups.Remove($aw.LockedResourceGroup) }
                $activeWorkers.RemoveAt($w)

                if ($resObj -and ($resObj.Status -in @('Success', 'SuccessWithWarning', 'AlreadyInstalled', 'Skipped', 'RebootRequired', 'Reboot_Required'))) {
                    Complete-TaskOutcome -Task $aw.Task -Status ([string]$resObj.Status) -Message ([string]$resObj.Message) -CheckState $resObj.CheckState -FinishedAt ([string]$resObj.FinishedAt) -Source ([string]$resObj.Source) -InstalledVersion ([string]$resObj.InstalledVersion) -DurationMs ([long]$resObj.DurationMs)
                } else {
                    Complete-TaskOutcome -Task $aw.Task -Status 'Cancelled' -Message "Đã dừng an toàn ($($script:stopReasonFinal))" -CheckState $liveApps[$aw.Task.Index].checkState -ErrorCode 'CANCELLED'
                }
            }
        }
        if ($activeWorkers.Count -gt 0) { Start-Sleep -Milliseconds 100 }
    }

    foreach ($t in $tasks) {
        if ($t.State -ne 'completed') {
            Complete-TaskOutcome -Task $t -Status 'Cancelled' -Message "Đã hủy chưa cài ($($script:stopReasonFinal))" -CheckState $null -ErrorCode 'CANCELLED' -QuietConsole
        }
    }
    Save-CurrentCheckpoint -SessionStatus 'stopped'
    Write-Host "      [ ⊘ ] Đã hủy các ứng dụng chưa cài; các ứng dụng đã cài xong được giữ nguyên." -ForegroundColor DarkYellow
    Write-Host ''
}

try {
    while ($completedCount -lt $total -and -not $sessionStopped) {
        # 0. Poll keyboard in CMD for Ctrl+C / Pause / Resume
        try {
            while ([Console]::KeyAvailable) {
                $k = [Console]::ReadKey($true)
                if ((($k.Modifiers -band [ConsoleModifiers]::Control) -ne 0 -and $k.Key -eq [ConsoleKey]::C) -or ([int][char]$k.KeyChar -eq 3)) {
                    $liveSync.stopRequested = $true
                    $liveSync.stopReason = 'Người dùng nhấn Ctrl+C trong CMD'
                    break
                } elseif ($k.Key -eq [ConsoleKey]::P -and -not $liveSync.pauseRequested) {
                    $liveSync.pauseRequested = $true
                    $liveSync.commandQueue.Enqueue([pscustomobject]@{ Action = 'pause'; AppId = ''; Source = 'cmd'; At = (Get-Date).ToString('o') })
                } elseif ($k.Key -eq [ConsoleKey]::R -and $liveSync.pauseRequested) {
                    $liveSync.pauseRequested = $false
                    $liveSync.commandQueue.Enqueue([pscustomobject]@{ Action = 'resume'; AppId = ''; Source = 'cmd'; At = (Get-Date).ToString('o') })
                } elseif ($k.Key -eq [ConsoleKey]::Q) {
                    $liveSync.stopRequested = $true
                    $liveSync.stopReason = 'Người dùng nhấn Q trong CMD'
                    break
                }
            }
        } catch {}

        if ([Hachihi.NativeProcess]::StopRequested -and -not $liveSync.stopRequested) {
            $liveSync.stopRequested = $true
            $liveSync.stopReason = if ([Hachihi.NativeProcess]::StopReason) { [Hachihi.NativeProcess]::StopReason } else { 'Người dùng dừng từ CMD' }
        }

        $cmdItem = $null
        while ($liveSync.commandQueue.TryDequeue([ref]$cmdItem)) {
            if (-not $cmdItem) { continue }
            $act = [string]$cmdItem.Action
            if ($act -eq 'stop') {
                $liveSync.stopRequested = $true
                if (-not $liveSync.stopReason) { $liveSync.stopReason = 'Người dùng bấm Dừng trên trình duyệt' }
            } elseif ($act -eq 'pause') {
                $liveSync.pauseRequested = $true
                $pauseAnnounced = $false
                $pausingAnnounced = $false
                Save-CurrentCheckpoint -SessionStatus 'paused'
                Write-LogFile "Nhận lệnh Tạm dừng từ $($cmdItem.Source)."
            } elseif ($act -eq 'resume') {
                $liveSync.pauseRequested = $false
                $pauseAnnounced = $false
                $pausingAnnounced = $false
                $liveSync.controlState = 'running'
                $livePayload.status = 'running'
                $livePayload.controlState = 'running'
                Update-LiveJson -Sync $liveSync -Payload $livePayload
                Save-CurrentCheckpoint -SessionStatus 'running'
                Write-Host '  [ ▶ ] Tiếp tục cài đặt hàng đợi...' -ForegroundColor Cyan
                Write-Host ''
                Write-LogFile "Nhận lệnh Tiếp tục từ $($cmdItem.Source)."
            } elseif ($act -eq 'open_logs') {
                try { Start-Process -FilePath 'explorer.exe' -ArgumentList $logDir } catch {}
            } elseif ($act -eq 'stop_app' -and $cmdItem.AppId) {
                $targetId = [string]$cmdItem.AppId
                $liveSync.cancelledAppIds[$targetId] = $true
                Write-LogFile "Nhận lệnh hủy riêng ứng dụng '$targetId' từ $($cmdItem.Source)." 'WARN' -AppId $targetId
                if ($taskById.ContainsKey($targetId)) {
                    $tTarget = $taskById[$targetId]
                    if ($tTarget.State -in @('queued', 'waiting_dependency', 'waiting_lock', 'retry_waiting')) {
                        Complete-TaskOutcome -Task $tTarget -Status 'Cancelled' -Message 'Đã hủy theo yêu cầu từ trình duyệt' -CheckState $null -ErrorCode 'CANCELLED'
                    } elseif ($tTarget.State -eq 'running') {
                        [Hachihi.NativeProcess]::CancelApp($targetId)
                        [Hachihi.NativeProcess]::KillAppIndex($tTarget.Index)
                    }
                }
            }
        }

        if ($liveSync.stopRequested) {
            Invoke-SafeStopSession -Reason ([string]$liveSync.stopReason)
            break
        }

        # 1. Drain worker progress stage events
        $stageChanged = $false
        $ev = $null
        $activeWorkerStatuses = @('running', 'downloading', 'verifying', 'extracting', 'installing')
        while ($eventQueue.TryDequeue([ref]$ev)) {
            if ($ev -and $ev.Type -eq 'stage') {
                $idx = [int]$ev.AppIndex
                if ($idx -ge 0 -and $idx -lt $liveApps.Count -and ($liveApps[$idx].status -in $activeWorkerStatuses)) {
                    if ($null -ne $ev.CheckState) { $liveApps[$idx].checkState = $ev.CheckState }
                    if ($ev.Status) { $liveApps[$idx].status = ([string]$ev.Status).ToLowerInvariant() }
                    if ($ev.Message) { $liveApps[$idx].message = [string]$ev.Message }
                    if ($ev.Contains('Source') -and $ev.Source) { $liveApps[$idx].source = [string]$ev.Source }
                    if ($ev.Contains('BytesDownloaded')) { $liveApps[$idx].bytesDownloaded = [long]$ev.BytesDownloaded }
                    if ($ev.Contains('TotalBytes')) { $liveApps[$idx].totalBytes = [long]$ev.TotalBytes }
                    $stageChanged = $true
                }
            }
        }
        if ($stageChanged) { Update-LiveJson -Sync $liveSync -Payload $livePayload }

        # 2. Reap completed worker tasks
        for ($w = $activeWorkers.Count - 1; $w -ge 0; $w--) {
            $aw = $activeWorkers[$w]
            if (-not $aw.Handle.IsCompleted) { continue }

            $resObj = $null
            try {
                $outCol = $aw.Ps.EndInvoke($aw.Handle)
                if ($outCol -and $outCol.Count -gt 0) {
                    $resObj = $outCol[$outCol.Count - 1]
                }
            } catch {
                $errMsg = $_.Exception.Message
                $resObj = [pscustomobject]@{
                    Status = 'Failed'; Message = $errMsg; CheckState = $null
                    Source = ''; InstalledVersion = ''; ErrorCode = 'WORKER_EXCEPTION'; DurationMs = 0
                    FinishedAt = (Get-Date).ToString('o')
                }
            } finally {
                try { $aw.Ps.Dispose() } catch {}
            }

            if ($aw.IsSerial) { $serialExclusiveActive = $false }
            if ($aw.LockedResourceGroup) { [void]$activeResourceGroups.Remove($aw.LockedResourceGroup) }
            $activeWorkers.RemoveAt($w)
            $livePayload.activeWorkersCount = $activeWorkers.Count

            if (-not $resObj) {
                $resObj = [pscustomobject]@{
                    Status = 'Failed'; Message = 'Worker kết thúc nhưng không trả về kết quả.'; CheckState = $null
                    Source = ''; InstalledVersion = ''; ErrorCode = 'EMPTY_RESULT'; DurationMs = 0
                    FinishedAt = (Get-Date).ToString('o')
                }
            }

            # Handle MSI 1618 RetryWaiting cleanly without blocking a worker slot
            if ($resObj.Status -eq 'RetryWaiting') {
                $delayIdx = [Math]::Min($aw.Task.RetryCount, $retry1618Delays.Count - 1)
                $waitSec = [int]$retry1618Delays[$delayIdx]
                if ($aw.Task.RetryCount -lt $retry1618Delays.Count -and ($aw.Task.TotalRetryWaitSec + $waitSec) -le $maxTotalRetryWaitSec) {
                    $aw.Task.RetryCount++
                    $aw.Task.TotalRetryWaitSec += $waitSec
                    $aw.Task.NextRetryAt = (Get-Date).AddSeconds($waitSec)
                    $aw.Task.State = 'retry_waiting'
                    $retryMsg = "Windows Installer đang bận (1618) — giải phóng luồng & thử lại lần $($aw.Task.RetryCount) sau ${waitSec}s..."
                    $liveApps[$aw.Task.Index].status = 'retry_waiting'
                    $liveApps[$aw.Task.Index].retryCount = $aw.Task.RetryCount
                    $liveApps[$aw.Task.Index].workerIndex = 0
                    $liveApps[$aw.Task.Index].message = $retryMsg
                    Update-LiveJson -Sync $liveSync -Payload $livePayload
                    Write-LogFile "[$($aw.Task.Name)] $retryMsg" 'WARN' -AppId $aw.Task.Id -Attempt $aw.Task.RetryCount -ErrorCode '1618'
                    continue
                } else {
                    Complete-TaskOutcome -Task $aw.Task -Status 'Failed' -Message 'Windows Installer đang bận. Vui lòng hoàn thành quá trình cài đặt khác và thử lại.' -CheckState $resObj.CheckState -ErrorCode '1618'
                    continue
                }
            }

            Complete-TaskOutcome -Task $aw.Task -Status ([string]$resObj.Status) -Message ([string]$resObj.Message) -CheckState $resObj.CheckState -FinishedAt ([string]$resObj.FinishedAt) -Source ([string]$resObj.Source) -InstalledVersion ([string]$resObj.InstalledVersion) -ErrorCode ([string]$resObj.ErrorCode) -DurationMs ([long]$resObj.DurationMs)
        }

        if ($liveSync.stopRequested) {
            Invoke-SafeStopSession -Reason ([string]$liveSync.stopReason)
            break
        }

        # 2b. Handle Pause / Pausing state safely
        if ($liveSync.pauseRequested) {
            if ($activeWorkers.Count -gt 0) {
                if ($livePayload.status -ne 'pausing') {
                    $liveSync.controlState = 'pausing'
                    $livePayload.status = 'pausing'
                    $livePayload.controlState = 'pausing'
                    Update-LiveJson -Sync $liveSync -Payload $livePayload
                }
                if (-not $pausingAnnounced) {
                    $pausingAnnounced = $true
                    Write-Host "  [ ⏸ ] Tạm dừng hàng đợi — chờ $($activeWorkers.Count) luồng đang chạy hoàn tất an toàn..." -ForegroundColor Yellow
                }
            } else {
                if ($livePayload.status -ne 'paused') {
                    $liveSync.controlState = 'paused'
                    $livePayload.status = 'paused'
                    $livePayload.controlState = 'paused'
                    $livePayload.currentName = ''
                    Update-LiveJson -Sync $liveSync -Payload $livePayload
                }
                if (-not $pauseAnnounced) {
                    $pauseAnnounced = $true
                    Write-Host '  [ ⏸ ] ĐÃ TẠM DỪNG — Bấm "Tiếp tục" trên trình duyệt hoặc nhấn [R] trong CMD để chạy tiếp.' -ForegroundColor Yellow
                }
            }
            Start-Sleep -Milliseconds 120
            continue
        }

        # 3. Dispatch eligible tasks up to $maxWorkers
        if ($activeWorkers.Count -lt $maxWorkers) {
            $usedSlots = New-Object 'System.Collections.Generic.HashSet[int]'
            foreach ($aw in $activeWorkers) { [void]$usedSlots.Add([int]$aw.SlotNo) }

            foreach ($task in $tasks) {
                if ($liveSync.stopRequested -or $liveSync.pauseRequested) { break }
                if ($task.State -eq 'retry_waiting') {
                    if ($liveSync.cancelledAppIds.ContainsKey($task.Id)) {
                        Complete-TaskOutcome -Task $task -Status 'Cancelled' -Message 'Đã hủy theo yêu cầu từ trình duyệt' -CheckState $null -ErrorCode 'CANCELLED'
                        continue
                    }
                    if ($task.NextRetryAt -and (Get-Date) -lt $task.NextRetryAt) { continue }
                    $task.State = 'queued'
                }
                if ($task.State -notin @('queued', 'waiting_dependency', 'waiting_lock')) { continue }

                if ($liveSync.cancelledAppIds.ContainsKey($task.Id)) {
                    Complete-TaskOutcome -Task $task -Status 'Cancelled' -Message 'Đã hủy theo yêu cầu từ trình duyệt' -CheckState $null -ErrorCode 'CANCELLED'
                    continue
                }

                # Check missing unselected dependencies vs selected dependencies
                $missingUnselectedDeps = @($task.Policy.DependsOn | Where-Object { -not $selectedIdsSet.Contains($_) })
                if ($missingUnselectedDeps.Count -gt 0) {
                    Complete-TaskOutcome -Task $task -Status 'Blocked' -Message "Chưa xác minh được phụ thuộc ngoài lựa chọn: $($missingUnselectedDeps -join ', '). Hãy chọn kèm phụ thuộc." -CheckState $null -ErrorCode 'DEPENDENCY_UNVERIFIED'
                    continue
                }

                $depFailed = $null
                $depFailedStatus = 'Failed'
                $waitingDepNames = @()
                foreach ($depId in $task.InSelectionDeps) {
                    if ($completedById.ContainsKey($depId)) {
                        if ($completedById[$depId].Status -in @('Failed', 'Cancelled', 'Blocked', 'TimedOut')) {
                            $depFailed = $completedById[$depId].Name
                            $depFailedStatus = $completedById[$depId].Status
                            break
                        }
                    } else {
                        $depTask = $taskById[$depId]
                        $waitingDepNames += if ($depTask) { $depTask.Name } else { $depId }
                    }
                }

                if ($depFailed) {
                    if ($depFailedStatus -eq 'Cancelled') {
                        Complete-TaskOutcome -Task $task -Status 'Cancelled' -Message "Không thể cài vì phần mềm phụ thuộc '$depFailed' đã bị hủy." -CheckState $null -ErrorCode 'DEPENDENCY_CANCELLED'
                    } else {
                        Complete-TaskOutcome -Task $task -Status 'Blocked' -Message "Bị chặn vì phần mềm phụ thuộc '$depFailed' không thành công ($depFailedStatus)." -CheckState $null -ErrorCode 'DEPENDENCY_FAILED'
                    }
                    continue
                }

                if ($waitingDepNames.Count -gt 0) {
                    $depMsg = "Đang chờ phụ thuộc: $($waitingDepNames -join ', ')…"
                    if ($task.State -ne 'waiting_dependency' -or $task.WaitLogged -ne $depMsg) {
                        $task.State = 'waiting_dependency'
                        $task.WaitLogged = $depMsg
                        $liveApps[$task.Index].status = 'waiting_dependency'
                        $liveApps[$task.Index].message = $depMsg
                        Update-LiveJson -Sync $liveSync -Payload $livePayload
                        Write-LogFile "[$($task.Name)] $depMsg" -AppId $task.Id
                    }
                    continue
                }

                if ($serialExclusiveActive) { continue }
                if ($activeWorkers.Count -ge $maxWorkers) { break }

                $isSerialTask = ($task.Policy.ParallelPolicy -eq 'serial')
                if ($isSerialTask -and $activeWorkers.Count -gt 0) {
                    $lockMsg = 'Đang chờ các luồng khác hoàn tất để cài đặt tuần tự…'
                    if ($task.State -ne 'waiting_lock' -or $task.WaitLogged -ne $lockMsg) {
                        $task.State = 'waiting_lock'
                        $task.WaitLogged = $lockMsg
                        $liveApps[$task.Index].status = 'waiting_lock'
                        $liveApps[$task.Index].message = $lockMsg
                        Update-LiveJson -Sync $liveSync -Payload $livePayload
                        Write-LogFile "[$($task.Name)] Chuyển sang hàng đợi tuần tự an toàn ($($task.Policy.ResourceGroup))." -AppId $task.Id
                    }
                    continue
                }

                $resGroup = $task.Policy.ResourceGroup
                $needsGroupLock = (-not [string]::IsNullOrWhiteSpace($resGroup) -and $resGroup -ne 'independent')
                if ($needsGroupLock -and $activeResourceGroups.Contains($resGroup)) {
                    $lockMsg = "Đang chờ giải phóng tài nguyên cài đặt ($resGroup)…"
                    if ($task.State -ne 'waiting_lock' -or $task.WaitLogged -ne $lockMsg) {
                        $task.State = 'waiting_lock'
                        $task.WaitLogged = $lockMsg
                        $liveApps[$task.Index].status = 'waiting_lock'
                        $liveApps[$task.Index].message = $lockMsg
                        Update-LiveJson -Sync $liveSync -Payload $livePayload
                        Write-LogFile "[$($task.Name)] Chờ khóa tài nguyên '$resGroup'." -AppId $task.Id
                    }
                    continue
                }

                $slotNo = 1
                while ($usedSlots.Contains($slotNo) -and $slotNo -le $maxWorkers) { $slotNo++ }
                [void]$usedSlots.Add($slotNo)

                $task.State = 'running'
                $task.AssignedSlot = $slotNo
                if ($isSerialTask) { $serialExclusiveActive = $true }
                $lockedGroup = if ($needsGroupLock) { [void]$activeResourceGroups.Add($resGroup); $resGroup } else { '' }

                $liveApps[$task.Index].status = 'running'
                $liveApps[$task.Index].workerIndex = $slotNo
                $liveApps[$task.Index].message = 'Đang khởi chạy luồng cài đặt…'
                $activeNames = @($activeWorkers | ForEach-Object { $_.Task.Name }) + @($task.Name)
                $livePayload.currentName = $activeNames -join ', '
                $livePayload.activeWorkersCount = ($activeWorkers.Count + 1)
                Update-LiveJson -Sync $liveSync -Payload $livePayload
                Save-CurrentCheckpoint -SessionStatus 'running'

                Write-Host "  › [Luồng $slotNo/$maxWorkers] " -NoNewline -ForegroundColor DarkCyan
                Write-Host "$($task.Name) " -NoNewline -ForegroundColor White
                Write-Host "($($task.SubTag)) · $($task.Policy.ParallelPolicy)/$resGroup" -ForegroundColor DarkGray
                Write-LogFile "Khởi chạy [$($task.Name)] trên Worker-$slotNo (policy=$($task.Policy.ParallelPolicy), resource=$resGroup)." -AppId $task.Id -Phase 'dispatch'

                $ps = [powershell]::Create()
                $ps.RunspacePool = $pool
                $null = $ps.AddCommand('Invoke-AppInstallWorker').
                    AddParameter('App', $task.App).
                    AddParameter('AppIndex', $task.Index).
                    AddParameter('WorkerLogPath', $task.WorkerLogPath).
                    AddParameter('EventQueue', $eventQueue).
                    AddParameter('FontWriteLock', $fontWriteLock).
                    AddParameter('LiveSync', $liveSync).
                    AddParameter('SelectionOrigin', $selectionOrigin).
                    AddParameter('SessionId', $sessionId).
                    AddParameter('SelectionRepositories', $selectionRepositories).
                    AddParameter('ConfigSearchDirs', [string[]]$configSearchDirs).
                    AddParameter('HasWinGetClientModule', [bool]$script:HasWinGetClientModule).
                    AddParameter('HasWinGet', [bool]$preflight.HasWinGet).
                    AddParameter('RunnerConfig', $runnerConfig).
                    AddParameter('CacheRoot', $cacheRoot).
                    AddParameter('EffectiveLocalAppData', $script:EffectiveLocalAppData).
                    AddParameter('EffectiveDesktopDir', $script:EffectiveDesktopDir).
                    AddParameter('HostArch', $preflight.Architecture).
                    AddParameter('MaxFontFileDownloadBytes', [long]$script:MaxFontFileDownloadBytes).
                    AddParameter('MaxFontPackDownloadBytes', [long]$script:MaxFontPackDownloadBytes).
                    AddParameter('MaxFontExtractEntryBytes', [long]$script:MaxFontExtractEntryBytes).
                    AddParameter('MaxFontPackExtractBytes', [long]$script:MaxFontPackExtractBytes).
                    AddParameter('MaxFontZipEntries', [int]$script:MaxFontZipEntries).
                    AddParameter('FontDownloadTimeoutMs', [int]$script:FontDownloadTimeoutMs)

                $handle = $ps.BeginInvoke()
                $activeWorkers.Add([pscustomobject]@{
                    Task                = $task
                    SlotNo              = $slotNo
                    Ps                  = $ps
                    Handle              = $handle
                    IsSerial            = $isSerialTask
                    LockedResourceGroup = $lockedGroup
                })
            }
        }

        if ($completedCount -lt $total -and -not $sessionStopped) {
            Start-Sleep -Milliseconds 120
        }
    }
} finally {
    [Hachihi.NativeProcess]::KillAllRegisteredTrees()
    foreach ($aw in $activeWorkers) {
        try { $aw.Ps.Stop() } catch {}
        try { $aw.Ps.Dispose() } catch {}
    }
    try { $pool.Close() } catch {}
    try { $pool.Dispose() } catch {}
    if ($sysMutex -and $sysMutexOwned) {
        try { $sysMutex.ReleaseMutex() } catch {}
    }
    if ($sysMutex) { try { $sysMutex.Dispose() } catch {} }
    if ($changedTreatCtrlC) {
        try { [Console]::TreatControlCAsInput = $prevTreatCtrlC } catch {}
    }
    try {
        while ([Console]::KeyAvailable) { $null = [Console]::ReadKey($true) }
    } catch {}
}

foreach ($r in $orderedResults) {
    if ($null -ne $r) { $results.Add($r) }
}

$success = @($results | Where-Object { $_.status -eq 'Success' }).Count
$successWarn = @($results | Where-Object { $_.status -eq 'SuccessWithWarning' }).Count
$alreadyInst = @($results | Where-Object { $_.status -eq 'AlreadyInstalled' }).Count
$reboot = @($results | Where-Object { $_.status -in @('RebootRequired', 'Reboot_Required') }).Count
$skipped = @($results | Where-Object { $_.status -eq 'Skipped' }).Count
$blocked = @($results | Where-Object { $_.status -eq 'Blocked' }).Count
$timedOut = @($results | Where-Object { $_.status -eq 'TimedOut' }).Count
$cancelled = @($results | Where-Object { $_.status -eq 'Cancelled' }).Count
$failed = @($results | Where-Object { $_.status -eq 'Failed' }).Count

$sourceStats = [ordered]@{ winget = 0; website = 0; official = 0; github = 0; google_drive = 0; cache = 0; dism = 0; other = 0 }
foreach ($r in $results) {
    $src = if ($r.source) { ([string]$r.source).ToLowerInvariant() } else { '' }
    if (-not $src) { continue }
    if ($sourceStats.Contains($src)) { $sourceStats[$src]++ } else { $sourceStats['other']++ }
}

$finalSessionStatus = if ($sessionStopped) { 'stopped' } else { 'completed' }
$summary = [pscustomobject]@{
    app                = 'HACHIHI PC Setup'
    version            = $script:RunnerVersion
    runnerVersion      = $script:RunnerVersion
    sessionId          = $sessionId
    status             = $finalSessionStatus
    stopReason         = $stopReasonFinal
    startedAt          = $stamp
    finishedAt         = (Get-Date).ToString('o')
    elapsedSeconds     = [int][Math]::Round(([DateTime]::UtcNow - $sessionStartedUtc).TotalSeconds)
    preflight          = $preflight
    sourceStats        = $sourceStats
    total              = $results.Count
    success            = $success
    successWithWarning = $successWarn
    alreadyInstalled   = $alreadyInst
    rebootRequired     = $reboot
    skipped            = $skipped
    blocked            = $blocked
    timedOut           = $timedOut
    cancelled          = $cancelled
    failed             = $failed
    results            = $results
}
Write-AtomicJsonFile -Path $summaryPath -Object $summary -Depth 10
Save-CurrentCheckpoint -SessionStatus $finalSessionStatus
Write-LogFile "Kết thúc ($finalSessionStatus). Thành công: $($success + $successWarn) | Đã có sẵn: $alreadyInst | Cần restart: $reboot | Bỏ qua: $skipped | Chặn: $blocked | Quá hạn: $timedOut | Hủy: $cancelled | Lỗi: $failed"

if ($selection.options -and $selection.options.createDesktopShortcut) {
    try {
        $null = New-DesktopShortcut -ShortcutName 'HACHIHI Setup Logs' -TargetPath $logDir -Description 'Thu muc nhat ky cai dat HACHIHI PC Setup' -DesktopDirOverride $script:EffectiveDesktopDir
        Write-LogFile "Đã tạo shortcut Desktop nhật ký cho người dùng $script:EffectiveUserName"
    } catch {
        Write-LogFile "Không tạo được shortcut Desktop: $($_.Exception.Message)" 'WARN'
    }
}

$liveSync.controlState = $finalSessionStatus
$livePayload.status = $finalSessionStatus
$livePayload.controlState = $finalSessionStatus
$livePayload.stopReason = $stopReasonFinal
$livePayload.activeWorkersCount = 0
$livePayload.currentName = ''
Update-LiveJson -Sync $liveSync -Payload $livePayload

$okTotal = $success + $successWarn
$skipTotal = $alreadyInst + $skipped
$failTotal = $failed + $timedOut
if ($sessionStopped) {
    try { $Host.UI.RawUI.WindowTitle = "Hachihi.vn - Đã dừng ($okTotal OK / $cancelled hủy / $failTotal lỗi)" } catch {}
    $boxColor = 'Yellow'
    $headerTitle = 'ĐÃ DỪNG CÀI ĐẶT - HACHIHI.VN'
} else {
    try { $Host.UI.RawUI.WindowTitle = "Hachihi.vn - Hoàn tất ($okTotal OK / $skipTotal sẵn có / $failTotal lỗi)" } catch {}
    $boxColor = if ($failTotal -eq 0 -and $blocked -eq 0) { 'Green' } else { 'Yellow' }
    $headerTitle = 'HOÀN TẤT CÀI ĐẶT - HACHIHI.VN'
}

$summaryLine = "OK: $okTotal  •  Sẵn: $skipTotal  •  Chặn/Hủy: $($blocked + $cancelled)  •  Lỗi: $failTotal"
$padRight = ' ' * [Math]::Max(1, 54 - $summaryLine.Length)
Write-Host '  ╭────────────────────────────────────────────────────────╮' -ForegroundColor $boxColor
Write-Host ("  │  {0,-54}│" -f $headerTitle) -ForegroundColor White
Write-Host '  ├────────────────────────────────────────────────────────┤' -ForegroundColor $boxColor
Write-Host '  │  ' -NoNewline -ForegroundColor $boxColor
Write-Host "OK: $okTotal" -NoNewline -ForegroundColor Green
Write-Host '  •  ' -NoNewline -ForegroundColor DarkGray
Write-Host "Sẵn: $skipTotal" -NoNewline -ForegroundColor Yellow
Write-Host '  •  ' -NoNewline -ForegroundColor DarkGray
Write-Host "Chặn/Hủy: $($blocked + $cancelled)" -NoNewline -ForegroundColor DarkYellow
Write-Host '  •  ' -NoNewline -ForegroundColor DarkGray
Write-Host "Lỗi: $failTotal" -NoNewline -ForegroundColor $(if($failTotal -gt 0){'Red'}else{'Gray'})
Write-Host "$padRight│" -ForegroundColor $boxColor
Write-Host '  ╰────────────────────────────────────────────────────────╯' -ForegroundColor $boxColor
if ($reboot -gt 0) {
    Write-Host "  [ ↻ ] Có $reboot phần mềm cần khởi động lại Windows để hoàn tất (không tự động reboot)." -ForegroundColor Cyan
}
Write-Host "  Log      : $script:LogPath" -ForegroundColor DarkGray
Write-Host "  Tổng kết : $summaryPath" -ForegroundColor DarkGray
Write-Host ''
Wait-ExitWithCountdown -Seconds $(if ($sessionStopped) { 30 } else { 60 })
Stop-LiveStatusBridge -Bridge $liveBridge -Sync $liveSync
if ($sessionStopped) { exit 130 } elseif ($failTotal -gt 0) { exit 1 } else { exit 0 }

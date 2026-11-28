[CmdletBinding()]
param(
    [string]$SelectionPath = (Join-Path $PSScriptRoot 'selection.json'),
    [string]$LogRoot = ''
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# __HACHIHI_EMBEDDED_SELECTION__

try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    [Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
} catch {}

function Write-LogFile {
    param([string]$Message, [string]$Level = 'INFO')
    if ($script:LogPath) {
        $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] [$Level] $Message"
        Add-Content -LiteralPath $script:LogPath -Value $line -Encoding UTF8
    }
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
    param([hashtable]$Sync, [int]$Port = 47832)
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
        param($listener, $sync)
        while (-not $sync.stop) {
            try {
                if (-not $listener.Pending()) {
                    Start-Sleep -Milliseconds 100
                    continue
                }
                $client = $listener.AcceptTcpClient()
                try {
                    $stream = $client.GetStream()
                    $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)
                    $reqLine = $reader.ReadLine()
                    while ($true) {
                        $h = $reader.ReadLine()
                        if ([string]::IsNullOrEmpty($h)) { break }
                    }
                    $cors = "Access-Control-Allow-Origin: *`r`nAccess-Control-Allow-Private-Network: true`r`nAccess-Control-Allow-Methods: GET, OPTIONS`r`nAccess-Control-Allow-Headers: Content-Type`r`nCache-Control: no-store`r`nConnection: close`r`n"
                    if ($reqLine -and $reqLine.StartsWith('OPTIONS')) {
                        $resp = "HTTP/1.1 204 No Content`r`n$cors`r`n"
                        $bytes = [System.Text.Encoding]::ASCII.GetBytes($resp)
                        $stream.Write($bytes, 0, $bytes.Length)
                    } else {
                        $body = [string]$sync.json
                        if (-not $body) { $body = '{}' }
                        $bodyBytes = [System.Text.Encoding]::UTF8.GetBytes($body)
                        $header = "HTTP/1.1 200 OK`r`nContent-Type: application/json; charset=utf-8`r`nContent-Length: $($bodyBytes.Length)`r`n$cors`r`n"
                        $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
                        $stream.Write($headerBytes, 0, $headerBytes.Length)
                        $stream.Write($bodyBytes, 0, $bodyBytes.Length)
                    }
                    $stream.Flush()
                } finally {
                    $client.Close()
                }
            } catch {
                Start-Sleep -Milliseconds 100
            }
        }
    }).AddArgument($listener).AddArgument($Sync)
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
function Register-WindowsFontSession {
    param([string[]]$FontPaths)
    if (-not $FontPaths -or $FontPaths.Count -eq 0) { return }
    try {
        if (-not ([System.Management.Automation.PSTypeName]'Hachihi.NativeFont').Type) {
            Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace Hachihi {
    public static class NativeFont {
        [DllImport("gdi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern int AddFontResourceW(string lpFileName);
        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        public static extern bool SendNotifyMessageW(IntPtr hWnd, uint Msg, UIntPtr wParam, IntPtr lParam);
    }
}
'@ -ErrorAction Stop
        }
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
    param($App)
    if ([string]::IsNullOrWhiteSpace([string]$App.downloadUrl)) { throw 'Font chưa có downloadUrl. Hãy cấu hình URL HTTPS trong catalog.' }
    $uri = [Uri]$App.downloadUrl
    if ($uri.Scheme -ne 'https') { throw 'Chỉ chấp nhận URL HTTPS cho font.' }
    $work = Join-Path $env:TEMP ('HCH-Font-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $work -Force | Out-Null
    try {
        $rawPath = [Uri]::UnescapeDataString($uri.AbsolutePath)
        $leaf = [IO.Path]::GetFileName($rawPath)
        if ([string]::IsNullOrWhiteSpace($leaf)) { $leaf = 'font-download.bin' }
        $download = Join-Path $work (Get-SafeFileName $leaf)
        Write-Host '      › Đang tải gói font...' -ForegroundColor DarkGray
        Write-LogFile "Đang tải font: $($App.name)"
        Invoke-WebRequest -Uri $uri.AbsoluteUri -OutFile $download -UseBasicParsing
        if ($App.sha256) {
            $actual = Get-Sha256 $download
            if ($actual -ne ([string]$App.sha256).ToLowerInvariant()) { throw "SHA256 không khớp. Mong đợi $($App.sha256), nhận được $actual" }
        }
        $fontFiles = @()
        $ext = [IO.Path]::GetExtension($download).ToLowerInvariant()
        if ($ext -eq '.zip') {
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            $archive = [IO.Compression.ZipFile]::OpenRead($download)
            try {
                foreach ($entry in $archive.Entries) {
                    if ([string]::IsNullOrWhiteSpace($entry.Name)) { continue }
                    $entryExt = [IO.Path]::GetExtension($entry.Name).ToLowerInvariant()
                    if ($entryExt -notin @('.ttf','.otf','.ttc')) { continue }
                    $dest = Join-Path $work (Get-SafeFileName $entry.Name)
                    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $true)
                    $fontFiles += $dest
                }
            } finally { $archive.Dispose() }
        } elseif ($ext -in @('.ttf','.otf','.ttc')) { $fontFiles += $download }
        else { throw 'Định dạng font không hỗ trợ. Chỉ nhận .ttf, .otf, .ttc hoặc .zip chứa các file font.' }
        if ($fontFiles.Count -eq 0) { throw 'Không tìm thấy file TTF/OTF/TTC trong gói tải về.' }

        $fontDir = Join-Path $env:LOCALAPPDATA 'Microsoft\Windows\Fonts'
        New-Item -ItemType Directory -Path $fontDir -Force | Out-Null
        $regPath = 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Fonts'
        if (-not (Test-Path $regPath)) { New-Item -Path $regPath -Force | Out-Null }
        $existingProps = $null
        try { $existingProps = Get-ItemProperty -LiteralPath $regPath -ErrorAction SilentlyContinue } catch {}

        $installedCount = 0
        $skippedCount = 0
        $registeredPaths = @()
        foreach ($font in $fontFiles) {
            $fontName = [IO.Path]::GetFileName($font)
            $target = Join-Path $fontDir $fontName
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
            if ((Test-Path -LiteralPath $target) -and ($currentVal -eq $target)) {
                $skippedCount++
                Write-LogFile "Font đã cài sẵn: $fontName"
                continue
            }
            Copy-Item -LiteralPath $font -Destination $target -Force
            New-ItemProperty -Path $regPath -Name $displayName -Value $target -PropertyType String -Force | Out-Null
            $registeredPaths += $target
            $installedCount++
            Write-LogFile "Đã cài font: $fontName -> $target"
        }
        if ($registeredPaths.Count -gt 0) {
            Register-WindowsFontSession -FontPaths $registeredPaths
        }
        if ($installedCount -eq 0 -and $skippedCount -gt 0) {
            return @{ Status = 'Skipped'; Message = "Đã có sẵn $skippedCount file font trên máy (bỏ qua)" }
        }
        return @{ Status = 'Success'; Message = "Đã cài $installedCount file font vào Windows (sẵn sàng dùng ngay)" }
    } finally { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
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

Show-Banner

try {
    if ($EmbeddedSelectionBase64) {
        $selectionJson = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($EmbeddedSelectionBase64))
        $selection = $selectionJson | ConvertFrom-Json
        if (-not $LogRoot) { $LogRoot = $PSScriptRoot }
    } else {
        if (-not (Test-Path -LiteralPath $SelectionPath)) {
            Write-Host "  [ ✕ ] Không tìm thấy selection.json: $SelectionPath" -ForegroundColor Red
            Write-Host '  Hãy đặt selection.json cùng thư mục với Install-HachihiApps.ps1.' -ForegroundColor Gray
            Write-Host ''
            Wait-ExitWithCountdown -Seconds 60
            exit 2
        }
        $selection = Get-Content -LiteralPath $SelectionPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if (-not $LogRoot) { $LogRoot = Split-Path -Parent (Resolve-Path -LiteralPath $SelectionPath).Path }
    }
    if ($selection.schemaVersion -ne 1 -or -not $selection.apps) { throw 'selection.json không đúng schemaVersion 1 hoặc không có apps.' }
} catch {
    Write-Host "  [ ✕ ] Không đọc được danh sách ứng dụng: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host ''
    Wait-ExitWithCountdown -Seconds 60
    exit 4
}

$logDir = Join-Path $LogRoot 'logs'
try {
    New-Item -ItemType Directory -Path $logDir -Force | Out-Null
} catch {
    $logDir = Join-Path $env:LOCALAPPDATA 'HACHIHI-Setup\logs'
    New-Item -ItemType Directory -Path $logDir -Force | Out-Null
}
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$script:LogPath = Join-Path $logDir "HACHIHI-Setup-$stamp.log"
$summaryPath = Join-Path $logDir "HACHIHI-Setup-$stamp-summary.json"
$results = New-Object System.Collections.Generic.List[object]

$sessionId = if ($selection.sessionId) { [string]$selection.sessionId } else { $stamp }
$liveApps = @()
foreach ($a in $selection.apps) {
    $aName = if ([string]::IsNullOrWhiteSpace([string]$a.name)) { [string]$a.id } else { [string]$a.name }
    $liveApps += [ordered]@{
        id = [string]$a.id
        name = $aName
        type = [string]$a.type
        packageId = [string]$a.packageId
        status = 'pending'
        message = 'Đang chờ'
    }
}
$livePayload = [ordered]@{
    sessionId = $sessionId
    status = 'running'
    total = $liveApps.Count
    completed = 0
    currentName = ''
    apps = $liveApps
}
$liveSync = [hashtable]::Synchronized(@{ stop = $false; json = '{}' })
Update-LiveJson -Sync $liveSync -Payload $livePayload
$liveBridge = Start-LiveStatusBridge -Sync $liveSync -Port 47832

Write-LogFile "Bắt đầu cài đặt. Số ứng dụng: $($selection.apps.Count)"
Write-LogFile "Windows: $([Environment]::OSVersion.VersionString)"
Write-LogFile 'Runner chạy dưới tài khoản Windows hiện tại; không tự nâng quyền toàn bộ tiến trình.'

Write-Host '  Số ứng dụng  : ' -NoNewline -ForegroundColor DarkGray
Write-Host "$($selection.apps.Count)" -ForegroundColor White
Write-Host '  Hệ điều hành : ' -NoNewline -ForegroundColor DarkGray
Write-Host "$([Environment]::OSVersion.VersionString)" -ForegroundColor Gray
Write-Host '  Thư mục log  : ' -NoNewline -ForegroundColor DarkGray
Write-Host "$logDir" -ForegroundColor DarkGray
Write-Host '  ────────────────────────────────────────────────────────' -ForegroundColor DarkGray
Write-Host ''

$winget = Get-Command winget.exe -ErrorAction SilentlyContinue
if (($selection.apps | Where-Object { $_.type -eq 'winget' }).Count -gt 0 -and -not $winget) {
    Write-LogFile 'Không tìm thấy winget. Cần cài/cập nhật App Installer từ Microsoft Store rồi chạy lại.' 'ERROR'
    Write-Host '  [ ✕ ] Thiếu WinGet. Mở Microsoft Store, cập nhật App Installer rồi chạy lại.' -ForegroundColor Red
    Write-Host ''
    $livePayload.status = 'failed'
    Update-LiveJson -Sync $liveSync -Payload $livePayload
    Wait-ExitWithCountdown -Seconds 60
    Stop-LiveStatusBridge -Bridge $liveBridge -Sync $liveSync
    exit 5
}

$index = 0
$total = $selection.apps.Count
foreach ($app in $selection.apps) {
    $appIdx = $index
    $index++
    $name = [string]$app.name
    if ([string]::IsNullOrWhiteSpace($name)) { $name = [string]$app.id }
    $subTag = if ($app.type -eq 'winget') { [string]$app.packageId } else { 'Font' }
    $pbar = Get-ProgressBar -Current $index -Total $total
    $pctNow = [int][Math]::Round(($index / [Math]::Max(1, $total)) * 100)
    try { $Host.UI.RawUI.WindowTitle = "Hachihi.vn [$index/$total - $pctNow%] $name" } catch {}

    $liveApps[$appIdx].status = 'running'
    $liveApps[$appIdx].message = 'Đang kiểm tra / cài đặt…'
    $livePayload.currentName = $name
    Update-LiveJson -Sync $liveSync -Payload $livePayload

    Write-Host "  $pbar  " -NoNewline -ForegroundColor DarkCyan
    Write-Host "[$index/$total] " -NoNewline -ForegroundColor Cyan
    Write-Host "$name " -NoNewline -ForegroundColor White
    Write-Host "($subTag)" -ForegroundColor DarkGray

    $status = 'Failed'; $message = ''
    try {
        if ($app.type -eq 'winget') {
            $id = [string]$app.packageId
            if ([string]::IsNullOrWhiteSpace($id) -or $id -notmatch '^[A-Za-z0-9._+-]+$') { throw 'packageId không hợp lệ.' }
            Write-LogFile "Kiểm tra $name ($id)"
            Write-Host '      › Đang kiểm tra trên máy...' -ForegroundColor DarkGray
            $listOutput = & winget.exe list --id $id --exact --accept-source-agreements 2>&1 | Out-String
            $installedMatch = $listOutput -match ('(?im)(^|\s)' + [regex]::Escape($id) + '(\s|$)')
            if ($installedMatch) {
                $status = 'Skipped'; $message = 'Đã có sẵn trên máy (bỏ qua)'
                Write-LogFile "${name}: đã có trên máy, bỏ qua."
            } else {
                Write-Host '      › Đang tải và cài đặt qua WinGet...' -ForegroundColor DarkGray
                Write-LogFile "Đang cài $name bằng WinGet..."
                $installOutput = & winget.exe install --id $id --exact --silent --accept-package-agreements --accept-source-agreements --disable-interactivity 2>&1
                $exitCode = $LASTEXITCODE
                foreach ($line in $installOutput) {
                    $txt = [string]$line
                    if ($txt -and $txt.Trim().Length -gt 1) { Write-LogFile $txt }
                }
                if ($exitCode -eq 0) { $status = 'Success'; $message = 'Cài đặt thành công' }
                elseif ($exitCode -eq -1978335189) { $status = 'Skipped'; $message = 'Đã có sẵn trên máy (bỏ qua)' }
                else { throw "WinGet kết thúc với mã lỗi $exitCode." }
            }
        } elseif ($app.type -eq 'font') {
            $fontResult = Install-FontPackage -App $app
            $status = $fontResult.Status
            $message = $fontResult.Message
        } else { throw "Loại cài đặt chưa hỗ trợ: $($app.type)" }
    } catch {
        $message = $_.Exception.Message
        Write-LogFile "$name thất bại: $message" 'ERROR'
    }

    if ($status -eq 'Success') {
        Write-Host "      [ ✓ ] " -NoNewline -ForegroundColor Green
        Write-Host $message -ForegroundColor Green
    } elseif ($status -eq 'Skipped') {
        Write-Host "      [ • ] " -NoNewline -ForegroundColor Yellow
        Write-Host $message -ForegroundColor DarkYellow
    } else {
        Write-Host "      [ ✕ ] " -NoNewline -ForegroundColor Red
        Write-Host $message -ForegroundColor Red
    }
    Write-Host ''

    $liveApps[$appIdx].status = $status.ToLowerInvariant()
    $liveApps[$appIdx].message = $message
    $livePayload.completed = $index
    Update-LiveJson -Sync $liveSync -Payload $livePayload

    $results.Add([pscustomobject]@{ id=$app.id; name=$name; status=$status; message=$message; finishedAt=(Get-Date).ToString('o') })
}

$success = @($results | Where-Object status -eq 'Success').Count
$skipped = @($results | Where-Object status -eq 'Skipped').Count
$failed = @($results | Where-Object status -eq 'Failed').Count
$summary = [pscustomobject]@{ app='HACHIHI PC Setup'; version='1.0.0'; startedAt=$stamp; finishedAt=(Get-Date).ToString('o'); total=$results.Count; success=$success; skipped=$skipped; failed=$failed; results=$results }
$summary | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $summaryPath -Encoding UTF8
Write-LogFile "Hoàn tất. Thành công: $success | Bỏ qua: $skipped | Lỗi: $failed"

$livePayload.status = 'completed'
$livePayload.currentName = ''
Update-LiveJson -Sync $liveSync -Payload $livePayload
try { $Host.UI.RawUI.WindowTitle = "Hachihi.vn - Hoàn tất ($success OK / $skipped bỏ qua / $failed lỗi)" } catch {}

$boxColor = if ($failed -eq 0) { 'Green' } else { 'Yellow' }
$summaryLine = "Thành công: $success   •   Bỏ qua: $skipped   •   Lỗi: $failed"
$padRight = ' ' * [Math]::Max(1, 54 - $summaryLine.Length)
Write-Host '  ╭────────────────────────────────────────────────────────╮' -ForegroundColor $boxColor
Write-Host '  │  HOÀN TẤT CÀI ĐẶT - HACHIHI.VN                         │' -ForegroundColor White
Write-Host '  ├────────────────────────────────────────────────────────┤' -ForegroundColor $boxColor
Write-Host '  │  ' -NoNewline -ForegroundColor $boxColor
Write-Host "Thành công: $success" -NoNewline -ForegroundColor Green
Write-Host '   •   ' -NoNewline -ForegroundColor DarkGray
Write-Host "Bỏ qua: $skipped" -NoNewline -ForegroundColor Yellow
Write-Host '   •   ' -NoNewline -ForegroundColor DarkGray
Write-Host "Lỗi: $failed" -NoNewline -ForegroundColor $(if($failed -gt 0){'Red'}else{'Gray'})
Write-Host "$padRight│" -ForegroundColor $boxColor
Write-Host '  ╰────────────────────────────────────────────────────────╯' -ForegroundColor $boxColor
Write-Host "  Log      : $script:LogPath" -ForegroundColor DarkGray
Write-Host "  Tổng kết : $summaryPath" -ForegroundColor DarkGray
Write-Host ''
Wait-ExitWithCountdown -Seconds 60
Stop-LiveStatusBridge -Bridge $liveBridge -Sync $liveSync
if ($failed -gt 0) { exit 1 } else { exit 0 }

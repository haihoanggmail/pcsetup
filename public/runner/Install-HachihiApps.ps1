[CmdletBinding()]
param([string]$SelectionPath = (Join-Path $PSScriptRoot 'selection.json'))
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Write-Log {
    param([string]$Message, [string]$Level = 'INFO')
    $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] [$Level] $Message"
    Write-Host $line
    if ($script:LogPath) { Add-Content -LiteralPath $script:LogPath -Value $line -Encoding UTF8 }
}
function Get-SafeFileName([string]$Name) {
    return ($Name -replace '[^a-zA-Z0-9._-]', '_')
}
function Get-Sha256([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}
function Install-FontPackage {
    param($App)
    if ([string]::IsNullOrWhiteSpace([string]$App.downloadUrl)) { throw 'Font chưa có downloadUrl. Hãy cấu hình URL HTTPS trong catalog.' }
    $uri = [Uri]$App.downloadUrl
    if ($uri.Scheme -ne 'https') { throw 'Chỉ chấp nhận URL HTTPS cho font.' }
    $work = Join-Path $env:TEMP ('HCH-Font-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $work -Force | Out-Null
    try {
        $leaf = [IO.Path]::GetFileName($uri.AbsolutePath)
        if ([string]::IsNullOrWhiteSpace($leaf)) { $leaf = 'font-download.bin' }
        $download = Join-Path $work (Get-SafeFileName $leaf)
        Write-Log "Đang tải font: $($App.name)"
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
        foreach ($font in $fontFiles) {
            $fontName = [IO.Path]::GetFileName($font)
            $target = Join-Path $fontDir $fontName
            Copy-Item -LiteralPath $font -Destination $target -Force
            $displayName = [IO.Path]::GetFileNameWithoutExtension($fontName) + ' (TrueType)'
            if ([IO.Path]::GetExtension($fontName).ToLowerInvariant() -eq '.otf') { $displayName = [IO.Path]::GetFileNameWithoutExtension($fontName) + ' (OpenType)' }
            New-ItemProperty -Path $regPath -Name $displayName -Value $fontName -PropertyType String -Force | Out-Null
            Write-Log "Đã cài font: $fontName"
        }
        return "Đã cài $($fontFiles.Count) font file(s). Font được cài cho tài khoản Windows hiện tại; có thể cần đóng/mở lại ứng dụng để font xuất hiện."
    } finally { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
}

Write-Host ''
Write-Host '====================================================' -ForegroundColor Cyan
Write-Host '             HACHIHI PC SETUP - RUNNER' -ForegroundColor Cyan
Write-Host '====================================================' -ForegroundColor Cyan

if (-not (Test-Path -LiteralPath $SelectionPath)) {
    Write-Host "Không tìm thấy selection.json: $SelectionPath" -ForegroundColor Red
    Write-Host 'Hãy đặt selection.json cùng thư mục với Install-HachihiApps.ps1.'
    Read-Host 'Nhấn Enter để thoát' | Out-Null
    exit 2
}

if (-not $NoElevation -and -not (Test-Administrator)) {
    Write-Host 'Đang yêu cầu quyền Administrator...' -ForegroundColor Yellow
    $args = @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"' + $PSCommandPath + '"'),'-SelectionPath',('"' + (Resolve-Path -LiteralPath $SelectionPath).Path + '"'))
    try { Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList ($args -join ' '); exit 0 }
    catch { Write-Host "Không thể nâng quyền: $($_.Exception.Message)" -ForegroundColor Red; exit 3 }
}

$root = Split-Path -Parent (Resolve-Path -LiteralPath $SelectionPath).Path
$logDir = Join-Path $root 'logs'
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$script:LogPath = Join-Path $logDir "HACHIHI-Setup-$stamp.log"
$summaryPath = Join-Path $logDir "HACHIHI-Setup-$stamp-summary.json"
$results = New-Object System.Collections.Generic.List[object]

try {
    $selection = Get-Content -LiteralPath $SelectionPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($selection.schemaVersion -ne 1 -or -not $selection.apps) { throw 'selection.json không đúng schemaVersion 1 hoặc không có apps.' }
} catch {
    Write-Host "Không đọc được selection.json: $($_.Exception.Message)" -ForegroundColor Red
    Read-Host 'Nhấn Enter để thoát' | Out-Null
    exit 4
}

Write-Log "Bắt đầu cài đặt. Số ứng dụng: $($selection.apps.Count)"
Write-Log "Windows: $([Environment]::OSVersion.VersionString)"
Write-Log 'Runner chạy dưới tài khoản Windows hiện tại; không tự nâng quyền toàn bộ tiến trình để tránh cài ứng dụng vào nhầm hồ sơ Administrator.'

$winget = Get-Command winget.exe -ErrorAction SilentlyContinue
if (($selection.apps | Where-Object { $_.type -eq 'winget' }).Count -gt 0 -and -not $winget) {
    Write-Log 'Không tìm thấy winget. Cần cài/cập nhật App Installer từ Microsoft Store rồi chạy lại.' 'ERROR'
    Write-Host 'Thiếu WinGet. Mở Microsoft Store, cập nhật App Installer, sau đó chạy lại Runner.' -ForegroundColor Red
    Read-Host 'Nhấn Enter để thoát' | Out-Null
    exit 5
}

$index = 0
foreach ($app in $selection.apps) {
    $index++
    $name = [string]$app.name
    if ([string]::IsNullOrWhiteSpace($name)) { $name = [string]$app.id }
    Write-Host "`n[$index/$($selection.apps.Count)] $name" -ForegroundColor Cyan
    $status = 'Failed'; $message = ''
    try {
        if ($app.type -eq 'winget') {
            $id = [string]$app.packageId
            if ([string]::IsNullOrWhiteSpace($id) -or $id -notmatch '^[A-Za-z0-9._+-]+$') { throw 'packageId không hợp lệ.' }
            Write-Log "Kiểm tra $name ($id)"
            $listOutput = & winget.exe list --id $id --exact --accept-source-agreements 2>&1 | Out-String
            $installedMatch = $listOutput -match ('(?im)(^|\s)' + [regex]::Escape($id) + '(\s|$)')
            if ($installedMatch) {
                $status = 'Skipped'; $message = 'Có vẻ ứng dụng đã được cài. Bỏ qua.'
                Write-Log "${name}: đã có trên máy, bỏ qua."
            } else {
                Write-Log "Đang cài $name bằng WinGet..."
                $installOutput = & winget.exe install --id $id --exact --silent --accept-package-agreements --accept-source-agreements --disable-interactivity 2>&1
                $exitCode = $LASTEXITCODE
                foreach ($line in $installOutput) { if ($line) { Write-Log ([string]$line) } }
                if ($exitCode -eq 0) { $status = 'Success'; $message = 'Cài đặt thành công.' }
                elseif ($exitCode -eq -1978335189) { $status = 'Skipped'; $message = 'WinGet báo ứng dụng đã được cài.' }
                else { throw "WinGet kết thúc với mã lỗi $exitCode." }
            }
        } elseif ($app.type -eq 'font') {
            $message = Install-FontPackage -App $app
            $status = 'Success'
        } else { throw "Loại cài đặt chưa hỗ trợ: $($app.type)" }
    } catch { $message = $_.Exception.Message; Write-Log "$name thất bại: $message" 'ERROR' }
    Write-Host "  $status - $message" -ForegroundColor $(if($status -eq 'Success'){'Green'}elseif($status -eq 'Skipped'){'Yellow'}else{'Red'})
    $results.Add([pscustomobject]@{ id=$app.id; name=$name; status=$status; message=$message; finishedAt=(Get-Date).ToString('o') })
}

$success = @($results | Where-Object status -eq 'Success').Count
$skipped = @($results | Where-Object status -eq 'Skipped').Count
$failed = @($results | Where-Object status -eq 'Failed').Count
$summary = [pscustomobject]@{ app='HACHIHI PC Setup'; version='1.0.0'; startedAt=$stamp; finishedAt=(Get-Date).ToString('o'); total=$results.Count; success=$success; skipped=$skipped; failed=$failed; results=$results }
$summary | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $summaryPath -Encoding UTF8
Write-Log "Hoàn tất. Thành công: $success | Bỏ qua: $skipped | Lỗi: $failed"
Write-Host "`n====================================================" -ForegroundColor Cyan
Write-Host "HOÀN TẤT: $success thành công | $skipped bỏ qua | $failed lỗi" -ForegroundColor $(if($failed -eq 0){'Green'}else{'Yellow'})
Write-Host "Log: $script:LogPath"
Write-Host "Tổng kết: $summaryPath"
Write-Host '====================================================' -ForegroundColor Cyan
Read-Host 'Nhấn Enter để đóng cửa sổ' | Out-Null
if ($failed -gt 0) { exit 1 } else { exit 0 }

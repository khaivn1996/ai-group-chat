# AI Group Chat — biểu tượng ở khay hệ thống, chạy server ngầm (không có cửa sổ cmd).
# Thường được mở bởi "npm start" (chọn 1) hoặc "npm run tray".
param([switch]$SelfTest)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$config = Get-Content -Raw -Encoding UTF8 (Join-Path $root 'config.json') | ConvertFrom-Json
$port = if ($config.port) { $config.port } else { 3777 }
$url = "http://127.0.0.1:$port"
$logDir = Join-Path $root 'data\logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'server.log'
$node = (Get-Command node -ErrorAction Stop).Source

# Chỉ một biểu tượng khay: lần chạy thứ hai chỉ mở trang chat rồi thoát
$created = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\AIGroupChatTray', [ref]$created)
if (-not $created) { Start-Process $url; exit 0 }

$script:server = $null
$script:stopping = $false
$script:warnedDead = $false

function Start-Server {
  Add-Content -Path $log -Encoding UTF8 -Value "===== Khởi động $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ====="
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $env:ComSpec
  $psi.Arguments = "/d /c `"`"$node`" src\server.js >> `"$log`" 2>&1`""
  $psi.WorkingDirectory = $root
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $script:server = [System.Diagnostics.Process]::Start($psi)
  $script:warnedDead = $false
}

function Stop-Server {
  if ($script:server -and -not $script:server.HasExited) {
    & taskkill.exe /PID $script:server.Id /T /F | Out-Null
  }
}

function Test-Server {
  try { Invoke-RestMethod "$url/api/status" -TimeoutSec 2 | Out-Null; return $true } catch { return $false }
}

function Wait-Server([int]$seconds) {
  $until = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $until) {
    if (Test-Server) { return $true }
    if ($script:server.HasExited) { return $false }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Close-ToolChrome {
  Start-Process -FilePath $node -ArgumentList @('scripts\chrome.js', '--close') -WorkingDirectory $root -WindowStyle Hidden -Wait
}

function New-TrayIcon {
  $bmp = New-Object System.Drawing.Bitmap 32, 32
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::Transparent)
  $dots = @(@('#10a37f', 1, 1), @('#4285f4', 17, 1), @('#d97757', 1, 17), @('#20808d', 17, 17))
  foreach ($d in $dots) {
    $brush = New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($d[0]))
    $g.FillEllipse($brush, $d[1], $d[2], 14, 14)
    $brush.Dispose()
  }
  $g.Dispose()
  return [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
}

function Get-ErrorText($err) {
  try { return ($err.ErrorDetails.Message | ConvertFrom-Json).error } catch { return $err.Exception.Message }
}

# ---------- tự kiểm tra (không hiện biểu tượng): khởi động → kiểm tra → thoát ----------
if ($SelfTest) {
  $result = Join-Path $logDir 'tray-selftest.txt'
  Start-Server
  $ok = Wait-Server 60
  Stop-Server
  Close-ToolChrome
  Start-Sleep -Seconds 1
  Set-Content -Path $result -Encoding UTF8 -Value "server_ready=$ok`r`nserver_stopped=$($script:server.HasExited)`r`nserver_responds_after_stop=$(Test-Server)"
  $mutex.ReleaseMutex()
  exit 0
}

# ---------- biểu tượng khay ----------
$notify = New-Object System.Windows.Forms.NotifyIcon
$notify.Icon = New-TrayIcon
$notify.Text = 'AI Group Chat — đang khởi động…'
$notify.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$itemOpen = $menu.Items.Add('Mở AI Group Chat')
$itemOpen.Font = New-Object System.Drawing.Font($itemOpen.Font, [System.Drawing.FontStyle]::Bold)
[void]$menu.Items.Add('-')
$itemChrome = $menu.Items.Add('Hiện cửa sổ Chrome')
$itemData = $menu.Items.Add('Mở thư mục dữ liệu')
$itemLog = $menu.Items.Add('Xem nhật ký server')
$itemRestart = $menu.Items.Add('Khởi động lại server')
[void]$menu.Items.Add('-')
$itemExit = $menu.Items.Add('Thoát (tắt server và Chrome ẩn)')
$notify.ContextMenuStrip = $menu

$openChat = { Start-Process $url }
$notify.add_DoubleClick($openChat)
$itemOpen.add_Click($openChat)

$menu.add_Opening({
  try {
    $st = Invoke-RestMethod "$url/api/status" -TimeoutSec 2
    $itemChrome.Enabled = [bool]$st.chrome.mode
    $itemChrome.Text = if ($st.chrome.mode -eq 'shown') { 'Ẩn Chrome (chạy ngầm)' } else { 'Hiện cửa sổ Chrome (đăng nhập / captcha)' }
  } catch {
    $itemChrome.Enabled = $false
  }
})

$itemChrome.add_Click({
  $show = -not $itemChrome.Text.StartsWith('Ẩn')
  try {
    $body = if ($show) { '{"show":true}' } else { '{"show":false}' }
    Invoke-RestMethod "$url/api/chrome" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 60 | Out-Null
    $msg = if ($show) { 'Đã mở cửa sổ Chrome. Xong việc thì chọn "Ẩn Chrome".' } else { 'Chrome đã chạy ngầm trở lại.' }
    $notify.ShowBalloonTip(4000, 'AI Group Chat', $msg, [System.Windows.Forms.ToolTipIcon]::Info)
  } catch {
    $notify.ShowBalloonTip(5000, 'AI Group Chat', (Get-ErrorText $_), [System.Windows.Forms.ToolTipIcon]::Warning)
  }
})

$itemData.add_Click({
  $dir = Join-Path $root 'data\sessions'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  Start-Process explorer.exe $dir
})

$itemLog.add_Click({ Start-Process notepad.exe $log })

$itemRestart.add_Click({
  $notify.Text = 'AI Group Chat — đang khởi động lại…'
  $script:stopping = $true
  Stop-Server
  $script:stopping = $false
  Start-Server
  if (Wait-Server 60) {
    $notify.Text = 'AI Group Chat — đang chạy ngầm'
    $notify.ShowBalloonTip(3000, 'AI Group Chat', 'Server đã khởi động lại.', [System.Windows.Forms.ToolTipIcon]::Info)
  } else {
    $notify.ShowBalloonTip(5000, 'AI Group Chat', 'Server không khởi động được. Xem nhật ký server.', [System.Windows.Forms.ToolTipIcon]::Error)
  }
})

$context = New-Object System.Windows.Forms.ApplicationContext

$itemExit.add_Click({
  $script:stopping = $true
  $notify.Text = 'AI Group Chat — đang tắt…'
  Stop-Server
  Close-ToolChrome
  $notify.Visible = $false
  $notify.Dispose()
  $context.ExitThread()
})

# Theo dõi: server chết bất thường → báo một lần
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 3000
$timer.add_Tick({
  # mã 75 = server xin khởi động lại (vd. npm start phát hiện code mới) → tự chạy lại, không báo lỗi
  if (-not $script:stopping -and $script:server -and $script:server.HasExited -and $script:server.ExitCode -eq 75) {
    Start-Server
    return
  }
  if (-not $script:stopping -and $script:server -and $script:server.HasExited -and -not $script:warnedDead) {
    $script:warnedDead = $true
    $notify.Text = 'AI Group Chat — server đã dừng'
    $notify.ShowBalloonTip(6000, 'AI Group Chat', 'Server đã dừng. Chuột phải biểu tượng → "Khởi động lại server" hoặc "Xem nhật ký server".', [System.Windows.Forms.ToolTipIcon]::Error)
  }
})

Start-Server
if (Wait-Server 60) {
  $notify.Text = 'AI Group Chat — đang chạy ngầm'
  $notify.ShowBalloonTip(4000, 'AI Group Chat', 'Đang chạy ngầm ở đây. Nhấp đúp để mở, chuột phải để xem tuỳ chọn.', [System.Windows.Forms.ToolTipIcon]::Info)
  Start-Process $url
} else {
  $notify.Text = 'AI Group Chat — lỗi khởi động'
  $notify.ShowBalloonTip(6000, 'AI Group Chat', 'Server không khởi động được. Chuột phải → "Xem nhật ký server".', [System.Windows.Forms.ToolTipIcon]::Error)
}
$timer.Start()

[System.Windows.Forms.Application]::Run($context)
$timer.Stop()
$mutex.ReleaseMutex()

# Mở Chrome với cổng điều khiển (CDP) và profile riêng cho AI Group Chat.
# Lần đầu: đăng nhập ChatGPT, Gemini, Claude.ai, Perplexity trong cửa sổ này.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$config = Get-Content -Raw -Encoding UTF8 (Join-Path $root 'config.json') | ConvertFrom-Json
$port = if ($config.cdpPort) { $config.cdpPort } else { 9222 }
$profileDir = Join-Path $root '.chrome-profile'

try {
  Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/version" -TimeoutSec 2 | Out-Null
  Write-Host "Chrome đã chạy với cổng $port." -ForegroundColor Green
  exit 0
} catch { }

$candidates = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)
$chrome = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $chrome) {
  Write-Host 'Không tìm thấy chrome.exe. Hãy cài Google Chrome.' -ForegroundColor Red
  exit 1
}

$urls = @(
  'https://chatgpt.com/',
  'https://gemini.google.com/app',
  'https://claude.ai/new',
  'https://www.perplexity.ai/'
)
$chromeArgs = @(
  "--remote-debugging-port=$port",
  '--remote-debugging-address=127.0.0.1',
  "--user-data-dir=$profileDir",
  '--no-first-run',
  '--no-default-browser-check',
  # giữ tab nền chạy bình thường (AI vẫn trả lời khi tab không được xem)
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-features=IntensiveWakeUpThrottling,CalculateNativeWinOcclusion'
) + $urls

Start-Process -FilePath $chrome -ArgumentList $chromeArgs | Out-Null
Write-Host "Đã mở Chrome (cổng $port, profile: $profileDir)." -ForegroundColor Green
Write-Host 'Lần đầu hãy đăng nhập 4 trang trong cửa sổ này, sau đó chạy: npm start'

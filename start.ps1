# UniTOU: запуск одной командой на Windows (вызывается из start.bat).
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
function Step($t) { Write-Host ""; Write-Host "==> $t" -ForegroundColor Cyan }
function Fail($t) { Write-Host ""; Write-Host "ОШИБКА: $t" -ForegroundColor Red; Read-Host "Нажмите Enter, чтобы закрыть"; exit 1 }

Step "Проверяю Python и Node.js"
$py = $null
foreach ($c in @("py -3", "python", "python3")) {
  try { $v = & cmd /c "$c --version" 2>&1; if ($LASTEXITCODE -eq 0 -and "$v" -match "Python 3\.(1[2-9]|[2-9]\d)") { $py = $c; break } } catch {}
}
if (-not $py) { Fail "Нужен Python 3.12 или новее: https://www.python.org/downloads/ (при установке отметьте 'Add python.exe to PATH')." }
$hasNode = [bool](Get-Command npm -ErrorAction SilentlyContinue)
if ($hasNode) {
  $nv = (& node -v) -replace "^v", ""
  $p = $nv.Split("."); $maj = [int]$p[0]; $min = [int]$p[1]
  if (($maj -lt 20) -or ($maj -eq 20 -and $min -lt 19) -or ($maj -eq 21) -or ($maj -eq 22 -and $min -lt 12)) {
    if (Test-Path "dist\index.html") { Write-Host "Node.js $nv устарел — использую уже собранный интерфейс." -ForegroundColor Yellow; $hasNode = $false }
    else { Fail "Node.js $nv слишком старый. Установите Node.js LTS (22 или 24): https://nodejs.org" }
  }
}
Write-Host "Python: $py; Node.js: $(if ($hasNode) { 'есть' } else { 'нет' })"

if (-not (Test-Path ".env")) {
  Step "Создаю .env из .env.example"
  $secret = -join ((1..48) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) })
  $lines = (Get-Content ".env.example" -Encoding UTF8) -replace "^SECRET_KEY=.*", "SECRET_KEY=$secret"
  [IO.File]::WriteAllLines((Join-Path $root ".env"), $lines, (New-Object Text.UTF8Encoding($false)))
}

Step "Устанавливаю зависимости сервера (первый раз — 1–2 минуты)"
if (-not (Test-Path "server\.venv\Scripts\python.exe")) { & cmd /c "$py -m venv server\.venv"; if ($LASTEXITCODE) { Fail "Не удалось создать виртуальное окружение." } }
$vpy = Join-Path $root "server\.venv\Scripts\python.exe"
& $vpy -m pip install --disable-pip-version-check -q -r server\requirements.txt
if ($LASTEXITCODE) { Fail "pip install не прошёл. Проверьте интернет." }

if ($hasNode) {
  Step "Собираю интерфейс"
  if (-not (Test-Path "node_modules")) { & cmd /c "npm ci --no-audit --no-fund"; if ($LASTEXITCODE) { Fail "npm ci не прошёл." } }
  & cmd /c "npm run build"
  if ($LASTEXITCODE) { Fail "Сборка интерфейса не прошла." }
} elseif (-not (Test-Path "dist\index.html")) {
  Fail "Нужен Node.js LTS (22 или 24) для сборки интерфейса: https://nodejs.org (или запустите через Docker, см. README)."
}

$port = if ($env:PORT) { $env:PORT } else { "8000" }
try { $l = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, [int]$port); $l.Start(); $l.Stop() }
catch { Fail "Порт $port занят — возможно, UniTOU уже запущен (откройте http://127.0.0.1:$port) или закройте старое окно сервера." }
Step "Запускаю UniTOU: http://127.0.0.1:$port"
Write-Host "Вход: администрация — admin / admin, преподаватель — teacher / teacher, студенты — без пароля" -ForegroundColor Green
Write-Host "ИИ: впишите ключ в gemini_keys.txt или подключите на сайте. Проверить: admin -> «Источники данных» -> «Проверить ключи»." -ForegroundColor Green
Write-Host "Остановить: закройте это окно или нажмите Ctrl+C."
Start-Job -ScriptBlock { param($p) Start-Sleep 4; Start-Process "http://127.0.0.1:$p" } -ArgumentList $port | Out-Null
Set-Location server
& $vpy -m app.main

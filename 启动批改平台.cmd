@echo off
setlocal
chcp 65001 >nul
set "GRADING_DESK_LAUNCHER=%~f0"
set "PSModulePath="
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -Command "$p=$env:GRADING_DESK_LAUNCHER; $s=[IO.File]::ReadAllText($p,[Text.Encoding]::UTF8); & ([scriptblock]::Create(($s -split '(?m)^# GRADING_DESK_POWERSHELL\r?$')[1])) -LauncherPath $p"
set "GRADING_LAUNCH_EXIT=%errorlevel%"
if not "%GRADING_LAUNCH_EXIT%"=="0" (
  echo.
  pause
)
exit /b %GRADING_LAUNCH_EXIT%

# GRADING_DESK_POWERSHELL
param(
    [Parameter(Mandatory = $true)][string]$LauncherPath,
    [ValidateSet('Open', 'Run')][string]$Mode = 'Open'
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$root = Split-Path -Parent ([IO.Path]::GetFullPath($LauncherPath))
$url = 'http://127.0.0.1:3000'
$sha = [Security.Cryptography.SHA256]::Create()
try { $identity = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($root.ToLowerInvariant()))).Replace('-', '') }
finally { $sha.Dispose() }
$gateName = 'Local\GradingDesk.Open.' + $identity
$hostName = 'Local\GradingDesk.Run.' + $identity

function Stop-Launch([string]$message) {
    throw [InvalidOperationException]::new($message)
}

function Read-Deployment {
    $configPath = Join-Path $root 'deployment-active.json'
    $upgradePath = Join-Path $root 'upgrade-ready.json'
    $startup = $null
    $arguments = @{}
    if (Test-Path -LiteralPath $configPath -PathType Leaf) {
        try { $config = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json }
        catch { Stop-Launch '正式部署配置无法读取，请检查 deployment-active.json。' }
        if ($config.userApproved -ne $true -or $config.version -notmatch '^\d+\.\d+\.\d+$' -or !$config.app -or !$config.dataDir) {
            Stop-Launch '正式部署配置不完整或尚未批准，请先核对配置。'
        }
        $app = [IO.Path]::GetFullPath([string]$config.app)
        $data = [IO.Path]::GetFullPath([string]$config.dataDir)
        if ($app -ine (Join-Path $root ('app-' + $config.version)) -or $data -ine (Join-Path $root ('data-' + $config.version))) {
            Stop-Launch '正式配置与当前运行目录不一致，请核对程序和数据路径。'
        }
        $version = $config.version
        $selectedPort = [string]$config.port
        $startup = Join-Path $root ('启动' + $version + '平台.ps1')
        if (!(Test-Path -LiteralPath $startup -PathType Leaf) -and $version.EndsWith('.0')) {
            $startup = Join-Path $root ('启动' + $version.Substring(0, $version.Length - 2) + '平台.ps1')
        }
        if (!(Test-Path -LiteralPath $startup -PathType Leaf)) { Stop-Launch '找不到当前版本的启动脚本，请检查日常运行文件夹。' }
    } elseif (Test-Path -LiteralPath $upgradePath -PathType Leaf) {
        try { $config = Get-Content -LiteralPath $upgradePath -Raw -Encoding UTF8 | ConvertFrom-Json }
        catch { Stop-Launch '升级配置无法读取，请保留原数据并重新核对升级结果。' }
        $app = Join-Path $root 'app'
        $data = Join-Path $root 'data'
        $version = [string]$config.Version
        $selectedPort = [string]$config.Port
        $identityPath = Join-Path $data '.upgrade-id'
        if ($version -ne '2.16.10' -or !$config.Id -or !(Test-Path -LiteralPath $identityPath -PathType Leaf) -or
            [IO.File]::ReadAllText($identityPath) -cne $config.Id) { Stop-Launch '升级配置与原数据不匹配，已停止启动。' }
        $startup = Join-Path $root 'upgrade-v2.16.ps1'
        $arguments = @{ Start = $true }
        if (!(Test-Path -LiteralPath $startup -PathType Leaf)) { Stop-Launch '缺少升级后的启动脚本，请保留原数据并核对升级目录。' }
    } else {
        $app = $root
        try { $package = Get-Content -LiteralPath (Join-Path $app 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json }
        catch { Stop-Launch '找不到有效程序目录，请从完整源码文件夹启动。' }
        $version = [string]$package.version
        $runtime = @{ data = $env:DATA_DIR; port = $env:PORT }
        if (Test-Path -LiteralPath (Join-Path $app '.env') -PathType Leaf) {
            if (!(Get-Command node.exe -ErrorAction SilentlyContinue)) { Stop-Launch '未找到 Node.js，请安装 Node.js 后重新打开启动文件。' }
            try {
                # Only return runtime paths. Never print or save API settings.
                $text = @'
const fs=require('node:fs'),p=require('node:path'),u=require('node:util');
try{const c=u.parseEnv(fs.readFileSync(p.join(process.argv[2],'.env'),'utf8'));process.stdout.write(JSON.stringify({data:process.env.DATA_DIR??c.DATA_DIR??'data',port:process.env.PORT??c.PORT??'3000'}));}catch{process.exit(1)}
'@ | & node.exe --input-type=commonjs - $app 2>$null
                if ($LASTEXITCODE -ne 0) { throw 'settings' }
                $runtime = $text | ConvertFrom-Json
            } catch { Stop-Launch '无法读取本机运行路径，请核对私人 .env 的格式和 Node.js 安装。' }
        }
        $dataSetting = if ($null -eq $runtime.data) { 'data' } else { [string]$runtime.data }
        if (!$dataSetting) { Stop-Launch 'DATA_DIR 为空，已停止启动，请核对原来的数据目录。' }
        $data = if ([IO.Path]::IsPathRooted($dataSetting)) { [IO.Path]::GetFullPath($dataSetting) } else { [IO.Path]::GetFullPath((Join-Path $app $dataSetting)) }
        $selectedPort = if ($null -eq $runtime.port) { '3000' } else { [string]$runtime.port }
    }
    if ($selectedPort -notmatch '^\d+$' -or [double]$selectedPort -lt 1 -or [double]$selectedPort -gt 65535) { Stop-Launch '启动端口配置不正确，请核对原配置。' }
    $script:port = [int]$selectedPort
    $script:url = 'http://127.0.0.1:' + $script:port
    $entry = [IO.Path]::GetFullPath((Join-Path $app 'build/server/index.js'))
    if (!(Test-Path -LiteralPath $entry -PathType Leaf) -or !(Test-Path -LiteralPath (Join-Path $app 'dist/index.html') -PathType Leaf) -or
        !(Test-Path -LiteralPath (Join-Path $app 'node_modules') -PathType Container)) { Stop-Launch '程序文件不完整。首次安装请按使用指南安装并构建；已有平台请核对程序目录。' }
    $database = Join-Path $data 'grading.sqlite'
    if (!(Test-Path -LiteralPath $database -PathType Leaf) -or (Get-Item -LiteralPath $database).Length -lt 100) {
        Stop-Launch '找不到原来的数据库，已停止启动。首次安装请按使用指南初始化；已有数据请按安全升级指南更新。'
    }
    try { $package = Get-Content -LiteralPath (Join-Path $app 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json }
    catch { Stop-Launch '无法读取程序版本，请检查程序目录。' }
    if ($package.name -ne 'linear-algebra-grading-desk' -or $version -notmatch '^\d+\.\d+\.\d+$' -or $package.version -ne $version) {
        Stop-Launch '程序版本与启动配置不一致，请先核对。'
    }
    [pscustomobject]@{ Version=$version; App=$app; Data=$data; Entry=$entry; Startup=$startup; Arguments=$arguments; Engines=$package.engines.node }
}


function Get-PlatformState($deployment) {
    try { $listeners = @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object LocalPort -EQ $script:port) }
    catch { Stop-Launch '无法检查本机端口，请确认 Windows 网络服务正常。' }
    if (!$listeners.Count) { return 'Stopped' }
    $owners = @($listeners.OwningProcess | Sort-Object -Unique)
    if ($owners.Count -ne 1 -or @($listeners | Where-Object LocalAddress -NE '127.0.0.1').Count) { return 'Occupied' }
    try { $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($owners[0])" -ErrorAction Stop }
    catch { return 'Occupied' }
    if (!$owner -or $owner.Name -ine 'node.exe' -or !$owner.CommandLine) { return 'Occupied' }
    $command = $owner.CommandLine.Replace('/', '\')
    $pattern = '(?i)(?:^|\s)"?' + [regex]::Escape($deployment.Entry) + '"?(?=\s|$)'
    if ($command -notmatch $pattern) { return 'Occupied' }
    try {
        $health = Invoke-RestMethod -Uri ($url + '/api/health') -TimeoutSec 2 -MaximumRedirection 0 -ErrorAction Stop
        if ($health.ok -eq $true -and $health.version -eq $deployment.Version) { return 'Running' }
    } catch {}
    return 'Starting'
}

function Open-Platform {
    try { Start-Process -FilePath $url -ErrorAction Stop | Out-Null }
    catch { Stop-Launch ('平台已运行，请在浏览器打开 ' + $url) }
}

function Enter-Lock($mutex, [int]$milliseconds) {
    try { return $mutex.WaitOne($milliseconds) }
    catch [Threading.AbandonedMutexException] { return $true }
}

function Test-HostBusy {
    $mutex = [Threading.Mutex]::new($false, $hostName)
    $owned = $false
    try {
        $owned = Enter-Lock $mutex 0
        return !$owned
    } finally {
        if ($owned) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}

function Assert-Node($deployment) {
    if (!(Get-Command node.exe -ErrorAction SilentlyContinue)) {
        Stop-Launch '未找到 Node.js，请安装 Node.js 后重新打开启动文件。'
    }
    try {
        $text = & node.exe --version 2>$null
        if ($LASTEXITCODE -ne 0 -or $text -notmatch '^v(\d+\.\d+\.\d+)$') { throw 'node' }
        $version = [version]$Matches[1]
        if ($deployment.Engines -notmatch '^>=(\d+\.\d+\.\d+)$') { throw 'engines' }
        $minimum = [version]$Matches[1]
    } catch { Stop-Launch '无法确认 Node.js 版本，请检查 Node.js 是否安装完整。' }
    if ($version -lt $minimum) { Stop-Launch ('Node.js 版本过低，请安装 ' + $minimum + ' 或更新的兼容版本。') }
}

function Start-PlatformWindow {
    $encodedPath = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($LauncherPath))
    $code = '$p=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String("' + $encodedPath +
        '")); $s=[IO.File]::ReadAllText($p,[Text.Encoding]::UTF8); & ([scriptblock]::Create(($s -split "(?m)^# GRADING_DESK_POWERSHELL\r?$")[1])) -LauncherPath $p -Mode Run'
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($code))
    try {
        return Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList @(
            '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $encoded
        ) -WorkingDirectory $root -WindowStyle Normal -PassThru -ErrorAction Stop
    } catch { Stop-Launch '无法打开平台启动窗口，请检查 Windows PowerShell 是否可用。' }
}

function Invoke-Open {
    $gate = [Threading.Mutex]::new($false, $gateName)
    $owned = $false
    try {
        $owned = Enter-Lock $gate 40000
        if (!$owned) { Stop-Launch '平台正在启动，请稍候再双击。' }
        $deployment = Read-Deployment
        $state = Get-PlatformState $deployment
        if ($state -eq 'Running') { Open-Platform; return }
        if ($state -eq 'Occupied') { Stop-Launch ('端口 ' + $script:port + ' 被其他程序占用，请先核对占用程序。') }
        $hostProcess = $null
        if ($state -eq 'Stopped' -and !(Test-HostBusy)) {
            Assert-Node $deployment
            Write-Host '正在启动批改平台，请稍候…'
            $hostProcess = Start-PlatformWindow
        } else { Write-Host '平台正在启动，正在等待网页就绪…' }
        $deadline = (Get-Date).AddSeconds(30)
        do {
            $state = Get-PlatformState $deployment
            if ($state -eq 'Running') { Open-Platform; return }
            if ($state -eq 'Occupied') { Stop-Launch ('端口 ' + $script:port + ' 被其他程序占用，请先核对占用程序。') }
            if ($hostProcess -and $hostProcess.HasExited) {
                Stop-Launch '平台启动失败，请查看平台启动窗口中的提示。'
            }
            Start-Sleep -Milliseconds 250
        } while ((Get-Date) -lt $deadline)
        Stop-Launch '平台尚未就绪，请查看启动窗口中的提示，稍后再双击。'
    } finally {
        if ($owned) { $gate.ReleaseMutex() }
        $gate.Dispose()
    }
}

function Invoke-Run {
    $mutex = [Threading.Mutex]::new($false, $hostName)
    $owned = $false
    try {
        $owned = Enter-Lock $mutex 0
        if (!$owned) { Write-Host '平台已在启动或运行，请使用原来的启动窗口。'; return }
        $deployment = Read-Deployment
        $state = Get-PlatformState $deployment
        if ($state -eq 'Running') { return }
        if ($state -ne 'Stopped') { Stop-Launch ('端口 ' + $script:port + ' 已有程序使用，请先核对原来的运行窗口。') }
        Assert-Node $deployment
        $previousData = $env:DATA_DIR
        $previousPort = $env:PORT
        try {
            $env:DATA_DIR = $deployment.Data
            $env:PORT = [string]$script:port
            Push-Location -LiteralPath $deployment.App
            try {
                if ($deployment.Startup) {
                    $startupArguments = $deployment.Arguments
                    & $deployment.Startup @startupArguments
                    if ($LASTEXITCODE -ne 0) { Stop-Launch '平台启动失败，请查看上方提示。' }
                } else {
                    & node.exe $deployment.Entry
                    if ($LASTEXITCODE -ne 0) { Stop-Launch '平台启动失败，请查看上方提示。' }
                }
            } finally { Pop-Location }
        } catch { Stop-Launch '平台启动失败，请查看上方提示并核对原来的启动配置。' }
        finally { $env:DATA_DIR = $previousData; $env:PORT = $previousPort }

    } finally {
        if ($owned) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}

# Entry point
try {
    if ($Mode -eq 'Run') { Invoke-Run } else { Invoke-Open }
    exit 0
} catch {
    $message = '无法打开批改平台，请检查部署配置和 Windows 环境。'
    if ($_.Exception -is [InvalidOperationException]) { $message = $_.Exception.Message }
    [Console]::Error.WriteLine($message)
    if ($Mode -eq 'Run') { [void](Read-Host '按回车关闭此窗口') }
    exit 1
}

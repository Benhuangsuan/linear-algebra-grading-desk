[CmdletBinding(DefaultParameterSetName = 'Upgrade')]
param(
    [Parameter(ParameterSetName = 'Upgrade')][string]$OldData,
    [Parameter(ParameterSetName = 'Upgrade')][string]$OldApp,
    [Parameter(ParameterSetName = 'Upgrade')][string]$GitSource,
    [Parameter(ParameterSetName = 'Upgrade')][string]$Commit,
    [Parameter(ParameterSetName = 'Upgrade')][string]$ZipPath,
    [Parameter(ParameterSetName = 'Upgrade')][string]$ZipSha256,
    [Parameter(ParameterSetName = 'Upgrade')][ValidateSet('Git', 'ZIP', 'Folder')][string]$Source,
    [Parameter(ParameterSetName = 'Upgrade')][string]$SourceDirectory,
    [Parameter(ParameterSetName = 'Upgrade')][ValidateRange(1, 65535)][int]$Port = 3000,
    [Parameter(Mandatory, ParameterSetName = 'Start')][switch]$Start
)

$ErrorActionPreference = 'Stop'
$repository = 'https://github.com/Benhuangsuan/linear-algebra-grading-desk'
$database = 'grading.sqlite'
$databaseFiles = @($database, "$database-wal", "$database-shm", "$database-journal")

function Assert-PlainPath([string]$path) {
    while ($path) {
        $item = Get-Item -LiteralPath $path -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw '请选择本机的普通文件夹，避免使用链接或云盘目录。' }
        $path = Split-Path -Parent $path
    }
}

function Get-Sha256([string]$path) {
    $reader = [IO.File]::OpenRead($path)
    $sha = [Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($sha.ComputeHash($reader)).Replace('-', '') }
    finally { $sha.Dispose(); $reader.Dispose() }
}

function Get-DataManifest([string]$root, [switch]$WithoutDatabase) {
    $folders = [Collections.Generic.Stack[string]]::new()
    $folders.Push($root)
    $entries = while ($folders.Count) {
        foreach ($item in Get-ChildItem -LiteralPath ($folders.Pop()) -Force) {
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw '数据含有链接或云盘占位文件，无法完整备份。' }
            $relative = $item.FullName.Substring($root.Length + 1)
            if ($item.PSIsContainer) {
                $folders.Push($item.FullName)
                # Store creates an empty uploads folder when the old data has none.
                if (!$WithoutDatabase) { "D $relative" }
            } elseif (!$WithoutDatabase -or $relative -notin $databaseFiles) {
                "F $relative $($item.Length) $(Get-Sha256 $item.FullName)"
            }
        }
    }
    return (@($entries | Sort-Object -CaseSensitive) -join "`n")
}

function Invoke-CompatibilityCheck([string]$app, [string]$data) {
    $store = Join-Path $app 'build/server/store.js'
    # Use the published Store's migration without starting a service or loading API credentials.
    @'
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [storePath, data] = process.argv.slice(2);
const database = join(data, 'grading.sqlite');
const required = ['courses', 'assignments', 'files', 'submissions', 'history', 'versions'];
function snapshot(db) {
    if (db.prepare('PRAGMA integrity_check').all().some(row => row.integrity_check !== 'ok') ||
        db.prepare('PRAGMA foreign_key_check').get()) throw new Error('integrity');
    const names = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'").all().map(row => row.name);
    if (!required.every(name => names.includes(name))) throw new Error('schema');
    const hashes = new Map();
    for (const name of names) {
        const hash = createHash('sha256');
        const query = db.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '" ORDER BY rowid');
        for (const row of query.iterate()) {
            const payload = JSON.parse(row.payload);
            if (name === 'files' && (!/^[a-f0-9-]+\.(pdf|docx)$/.test(payload.diskName) ||
                statSync(join(data, 'uploads', payload.diskName)).size !== payload.size)) throw new Error('upload');
            hash.update(JSON.stringify(row) + '\n');
        }
        hashes.set(name, hash.digest('hex'));
    }
    return hashes;
}
try {
    const old = new DatabaseSync(database, { readOnly: true });
    let before;
    try { before = snapshot(old); } finally { old.close(); }
    const { Store } = await import(pathToFileURL(storePath));
    const upgraded = new Store(data);
    try {
        const after = snapshot(upgraded.db);
        for (const [name, hash] of before) if (after.get(name) !== hash) throw new Error('records changed');
    } finally { upgraded.close(); }
} catch {
    process.exitCode = 1;
}
'@ | & node.exe --disable-warning=ExperimentalWarning --input-type=module - $store $data
    if ($LASTEXITCODE -ne 0) { throw '数据兼容性检查未通过。请确认选中了正确的旧数据目录、原文件齐全，且旧平台的批改任务已结束。' }
}

function Copy-AiSettings([string]$oldApp, [string]$newApp) {
    $source = Join-Path $oldApp '.env'
    if (!(Test-Path -LiteralPath $source)) { return }
    Assert-PlainPath $source
    $destination = Join-Path $newApp '.env'
    # Keep runtime paths and test switches out of the new private configuration.
    @'
import { readFileSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
const [source, destination] = process.argv.slice(2);
try {
    const values = Object.entries(parseEnv(readFileSync(source, 'utf8')))
        .filter(([key]) => /^(?:(?:AI_|DEEPSEEK_|QWEN_)[A-Z0-9_]+|DASHSCOPE_API_KEY)$/.test(key) && key !== 'AI_PROVIDER');
    const text = values.map(([key, value]) => {
        const quote = ['"', "'", String.fromCharCode(96)].find(char => !value.includes(char));
        return quote ? key + '=' + quote + value + quote : key + '=' + value;
    }).join('\n');
    const copied = parseEnv(text);
    if (values.some(([key, value]) => copied[key] !== value)) throw new Error('configuration');
    if (values.length) writeFileSync(destination, text + '\n', { flag: 'wx' });
} catch {
    process.exitCode = 1;
}
'@ | & node.exe --input-type=module - $source $destination
    if ($LASTEXITCODE -ne 0) { throw '无法安全迁移旧程序的私人 API 配置。请保留旧程序并检查其 .env 格式或权限。' }
}

function Start-Platform {
    $app = Join-Path $PSScriptRoot 'app'
    $data = Join-Path $PSScriptRoot 'data'
    $settingsPath = Join-Path $PSScriptRoot 'upgrade-ready.json'
    $entry = Join-Path $app 'build/server/index.js'
    $dbPath = Join-Path $data $database
    if (!(Test-Path -LiteralPath $settingsPath -PathType Leaf) -or !(Test-Path -LiteralPath $entry -PathType Leaf) -or
        !(Test-Path -LiteralPath $dbPath -PathType Leaf)) { throw '升级未完成或找不到正式数据。请检查启动文件、app 和 data 是否都在原升级目录。' }
    Assert-PlainPath $dbPath
    Assert-PlainPath $entry
    $settings = Get-Content -LiteralPath $settingsPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $identity = Get-Content -LiteralPath (Join-Path $data '.upgrade-id') -Raw -Encoding UTF8
    if ($settings.Version -ne '2.17.3' -or $settings.Id -cne $identity -or $settings.Port -lt 1 -or $settings.Port -gt 65535 -or
        (Get-Item -LiteralPath $dbPath).Length -lt 100) { throw '正式数据或启动设置与此次升级不匹配。' }

    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, [int]$settings.Port)
    $listener.ExclusiveAddressUse = $true
    try { $listener.Start() } catch { throw "端口 $($settings.Port) 已被占用。请先关闭旧平台或已经打开的 v2.17 窗口。" }
    finally { $listener.Stop() }

    $env:DATA_DIR = $data
    $env:PORT = [string]$settings.Port
    $env:AI_PROVIDER = 'mock'
    Set-Location -LiteralPath $app
    & node.exe $entry
    if ($LASTEXITCODE -ne 0) { throw '平台启动失败，请查看上方提示。' }
}

try {
    $nodeVersion = & node.exe --version
    if ($LASTEXITCODE -ne 0 -or [version]($nodeVersion.TrimStart('v')) -lt [version]'24.13.0') {
        throw '请先安装 Node.js 24.13.0 或更新的兼容版本，然后重新打开 PowerShell。'
    }
    if ($Start) { Start-Platform; exit 0 }

    if (!$OldData) { $OldData = (Read-Host '请输入旧平台启动时显示的“数据保存在”完整路径').Trim().Trim('"') }
    $old = (Get-Item -LiteralPath $OldData -Force).FullName
    $oldDb = Join-Path $old $database
    if (!(Test-Path -LiteralPath $oldDb -PathType Leaf)) { throw '该目录没有旧平台数据库。请核对旧平台显示的实际数据路径。' }
    Assert-PlainPath $oldDb
    if (!$OldApp) {
        $base = Split-Path -Parent $old
        $OldApp = @($base, (Join-Path $base 'app')) |
            Where-Object { Test-Path -LiteralPath (Join-Path $_ 'package.json') -PathType Leaf } |
            Select-Object -First 1
        if (!$OldApp) { $OldApp = (Read-Host '请输入旧版程序目录（含 package.json）').Trim().Trim('"') }
    }
    $oldProgram = (Get-Item -LiteralPath $OldApp -Force).FullName
    $oldPackage = Join-Path $oldProgram 'package.json'
    Assert-PlainPath $oldPackage
    $previous = Get-Content -Raw -LiteralPath $oldPackage | ConvertFrom-Json
    if ($previous.name -ne 'linear-algebra-grading-desk' -or $previous.version -notmatch '^2\.(?:13\.0|14\.[0-4]|15\.[0-3]|16\.(?:[0-9]|10))$') { throw '请选择正在使用的 v2.13.0、v2.14.0–2.14.4、v2.15.0–2.15.3 或 v2.16.0–2.16.10 程序目录。' }

    if (!$Source) {
        switch (Read-Host '源码方式：1 Git，2 已下载的 ZIP') {
            '1' { $Source = 'Git' }
            '2' { $Source = 'ZIP' }
            default { throw '请输入 1 或 2。' }
        }
    }
    if ($Source -eq 'Git') {
        if (!(Get-Command git.exe -ErrorAction SilentlyContinue)) { throw '未找到 Git。可重跑升级并选择 ZIP。' }
        if (!$GitSource) { $GitSource = "$repository.git" }
        if (!$Commit) { $Commit = (Read-Host '请输入验收记录中的完整提交号').Trim() }
        if ($Commit -notmatch '^[a-f0-9]{40}$') { throw '请输入已验收的 40 位 Git 提交号。' }
        if (Test-Path -LiteralPath $GitSource -PathType Container) { $GitSource = (Resolve-Path -LiteralPath $GitSource).ProviderPath }
        elseif ($GitSource -cne "$repository.git") { throw 'Git 源码请选择本机验收仓库或项目官方仓库。' }
    } elseif ($Source -eq 'ZIP') {
        if (!$ZipPath) { $ZipPath = (Read-Host '请输入已下载的 v2.17.3 源码 ZIP 路径').Trim().Trim('"') }
        if (!$ZipSha256) { $ZipSha256 = (Read-Host '请输入验收记录中的 ZIP SHA-256').Trim() }
        $zip = (Get-Item -LiteralPath $ZipPath -Force).FullName
        Assert-PlainPath $zip
        if ($ZipSha256 -notmatch '^[a-f0-9]{64}$' -or (Get-Sha256 $zip) -ne $ZipSha256) {
            throw 'ZIP 校验失败。请核对源码文件和 SHA-256。'
        }
    } else {
        if (!$SourceDirectory) { throw '缺少已下载的完整源码目录。' }
        $sourceRoot = (Get-Item -LiteralPath $SourceDirectory -Force).FullName
        Assert-PlainPath $sourceRoot
        $sourcePackage = Get-Content -LiteralPath (Join-Path $sourceRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($sourcePackage.name -ne 'linear-algebra-grading-desk' -or $sourcePackage.version -ne '2.17.3') { throw '请选择完整的 v2.17.3 源码。' }
        $sourceFiles = Get-Content -LiteralPath (Join-Path $sourceRoot 'scripts/source-files.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($sourceFiles -isnot [array] -or !$sourceFiles.Count) { throw '源码文件清单为空或格式不正确，请重新下载完整源码。' }
        foreach ($relative in $sourceFiles) {
            if ($relative -notmatch '^(?:(?:server|shared|src|public|scripts|tests|docs)/[^:]+|(?:\.env\.example|\.gitignore|\.gitattributes|CONTRIBUTING\.md|LICENSE|README\.md|index\.html|package(?:-lock)?\.json|tsconfig(?:\.server)?\.json|vite\.config\.ts|[^/\\]+\.cmd))$' -or
                $relative -match '(^|[/\\])\.\.([/\\]|$)' -or $relative -match '\\') { throw '源码清单含有不安全的路径，升级已停止。' }
            $sourceFile = Join-Path $sourceRoot $relative
            if (!(Test-Path -LiteralPath $sourceFile -PathType Leaf)) { throw '下载的源码不完整，请重新下载。' }
            Assert-PlainPath $sourceFile
        }
    }

    $local = (Get-Item -LiteralPath $env:LOCALAPPDATA -Force).FullName
    Assert-PlainPath $local
    $parent = Join-Path $local 'GradingDeskUpgrades'
    if ($parent.Equals($old, [StringComparison]::OrdinalIgnoreCase) -or
        $parent.StartsWith($old.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw '升级目录必须在旧数据目录之外。' }
    if (!(Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent | Out-Null }
    Assert-PlainPath $parent

    $handles = @()
    try {
        foreach ($name in $databaseFiles) {
            $file = Join-Path $old $name
            if (!(Test-Path -LiteralPath $file)) { continue }
            Assert-PlainPath $file
            try { $handles += [IO.File]::Open($file, 'Open', 'Read', 'Read') }
            catch { throw '旧数据仍在使用或无法读取。请关闭使用这份数据的所有平台窗口，再重试。' }
        }
        if ($handles.Count -eq 0 -or !(Test-Path -LiteralPath $oldDb -PathType Leaf)) { throw '找不到旧平台数据库。' }
        $id = [guid]::NewGuid().ToString('N')
        $install = Join-Path $parent ('v2.17.3-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + $id.Substring(0, 8))
        if (Test-Path -LiteralPath $install) { throw '升级目录已存在，请重试。' }
        New-Item -ItemType Directory -Path $install | Out-Null
        $backup = Join-Path $install 'backup'
        $app = Join-Path $install 'app'
        $data = Join-Path $install 'data'

        Write-Host '正在备份并校验旧数据…'
        $expected = Get-DataManifest $old
        Copy-Item -LiteralPath $old -Destination $backup -Recurse -Force
        if ((Get-DataManifest $backup) -cne $expected -or (Get-DataManifest $old) -cne $expected) { throw '旧数据与备份不一致，升级已停止。' }
        Set-Content -LiteralPath (Join-Path $install 'backup-sha256.txt') -Value $expected -Encoding UTF8

        Write-Host '正在准备 v2.17.3 并构建程序…'
        if ($Source -eq 'Git') {
            & git.exe clone --no-hardlinks --no-checkout --quiet -- $GitSource $app
            if ($LASTEXITCODE -ne 0) { throw 'Git 获取源码失败。' }
            & git.exe -C $app switch --quiet --detach $Commit
            if ($LASTEXITCODE -ne 0 -or (& git.exe -C $app rev-parse HEAD) -ne $Commit) { throw '源码与已验收的提交不符。' }
        } elseif ($Source -eq 'ZIP') {
            $zipCopy = Join-Path $install 'source.zip'
            Copy-Item -LiteralPath $zip -Destination $zipCopy
            if ((Get-Sha256 $zipCopy) -ne $ZipSha256) { throw 'ZIP 复制后的校验失败。' }
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            [IO.Compression.ZipFile]::ExtractToDirectory($zipCopy, $install)
            Rename-Item -LiteralPath (Join-Path $install 'linear-algebra-grading-desk-2.17.3') -NewName 'app'
        } else {
            New-Item -ItemType Directory -Path $app | Out-Null
            foreach ($relative in $sourceFiles) {
                $destination = Join-Path $app $relative
                $directory = Split-Path -Parent $destination
                if (!(Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
                Copy-Item -LiteralPath (Join-Path $sourceRoot $relative) -Destination $destination
            }
        }
        Set-Location -LiteralPath $app
        $package = Get-Content -Raw -LiteralPath 'package.json' | ConvertFrom-Json
        if ($package.name -ne 'linear-algebra-grading-desk' -or $package.version -ne '2.17.3') { throw '下载的程序与 v2.17.3 不符。' }
        & npm.cmd ci --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw '依赖安装失败，请检查网络后重试。' }
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw '程序构建失败。' }

        Write-Host '正在检查新版能否完整读取旧数据…'
        Copy-Item -LiteralPath $backup -Destination $data -Recurse -Force
        if ((Get-DataManifest $data) -cne $expected) { throw '新数据副本校验失败。' }
        Invoke-CompatibilityCheck $app $data
        if ((Get-DataManifest $data -WithoutDatabase) -cne (Get-DataManifest $backup -WithoutDatabase) -or
            (Get-DataManifest $old) -cne $expected) { throw '升级过程中有文件变化，升级已停止。' }

        Copy-AiSettings $oldProgram $app
        Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $install 'upgrade-v2.17.ps1')
        Set-Content -LiteralPath (Join-Path $data '.upgrade-id') -Value $id -Encoding ASCII -NoNewline
        Copy-Item -LiteralPath (Join-Path $app '启动批改平台.cmd') -Destination (Join-Path $install '启动批改平台.cmd')
        $legacyLauncher = @'
@echo off
chcp 65001 >nul
call "%~dp0启动批改平台.cmd"
exit /b %errorlevel%
'@
        [IO.File]::WriteAllText((Join-Path $install 'Start-v2.17.cmd'), $legacyLauncher.Replace("`r`n", "`n").Replace("`n", "`r`n"), [Text.UTF8Encoding]::new($false))
        @{Version = '2.17.3'; Id = $id; Port = $Port} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $install 'upgrade-ready.json') -Encoding UTF8
        Write-Host "升级完成。请记下这个目录：$install"
        Write-Host '新版程序在 app，备份在 backup。以后双击“启动批改平台.cmd”即可启动并打开网页。'
        Write-Host "启动后打开 http://127.0.0.1:$Port"
    } finally {
        foreach ($handle in $handles) { $handle.Dispose() }
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    if (!$Start) { [Console]::Error.WriteLine('升级已停止。请保留原程序、原数据和已生成的备份。') }
    exit 1
}

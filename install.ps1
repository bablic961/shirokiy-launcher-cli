# Shirokiy Launcher CLI - Windows One-Line Installer
# Usage:
#   irm https://raw.githubusercontent.com/bablic961/shirokiy-launcher-cli/main/install.ps1 | iex

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = 'bablic961/shirokiy-launcher-cli'
$AssetName = 'shirokiy-launcher-cli-bundle.zip'
$DownloadUrl = "https://github.com/$Repo/releases/latest/download/$AssetName"
$InstallRoot = Join-Path $env:LOCALAPPDATA 'ShirokiyLauncherCLI'
$BinDir = Join-Path $InstallRoot 'bin'
$RuntimeNodeDir = Join-Path $InstallRoot 'runtime\node'
$TempId = [Guid]::NewGuid().ToString('N').Substring(0, 8)
$TempZip = Join-Path $env:TEMP "shirokiy-mc-install-$TempId.zip"
$NodeTempZip = Join-Path $env:TEMP "shirokiy-mc-node-$TempId.zip"
$NodeTempExtract = Join-Path $env:TEMP "shirokiy-mc-node-$TempId"

Write-Host ''
Write-Host '  SHIROKIY LAUNCHER CLI - Installer (Windows)' -ForegroundColor Green
Write-Host "  Target: $InstallRoot" -ForegroundColor DarkGray
Write-Host ''

function Test-SystemNode18Plus {
    try {
        $cmd = Get-Command node -ErrorAction SilentlyContinue
        if (-not $cmd) { return $false }
        $ver = (& $cmd.Source -v 2>$null).Trim()
        if ($ver -match '^v(\d+)\.') {
            return ([int]$Matches[1] -ge 18)
        }
        return $false
    } catch {
        return $false
    }
}

try {
    Write-Host '[1/4] Downloading latest release from GitHub...' -ForegroundColor Yellow
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -Uri $DownloadUrl -OutFile $TempZip -UseBasicParsing

    if (-not (Test-Path $TempZip) -or ((Get-Item $TempZip).Length -lt 51200)) {
        throw 'Downloaded archive looks invalid or incomplete.'
    }

    Write-Host '[2/4] Extracting Shirokiy Launcher CLI...' -ForegroundColor Yellow
    New-Item -ItemType Directory -Force -Path $InstallRoot | Out-Null
    foreach ($sub in @('dist', 'node_modules', 'bin')) {
        $subPath = Join-Path $InstallRoot $sub
        if (Test-Path $subPath) {
            Remove-Item -Recurse -Force $subPath -ErrorAction SilentlyContinue
        }
    }
    Expand-Archive -Path $TempZip -DestinationPath $InstallRoot -Force

    if (-not (Test-Path (Join-Path $BinDir 'shirokiy-mc.cmd'))) {
        throw "shirokiy-mc.cmd was not found in $BinDir after extraction."
    }

    Write-Host '[3/4] Checking Node.js runtime (>= 18)...' -ForegroundColor Yellow
    $bundledNode = Join-Path $RuntimeNodeDir 'node.exe'
    if (Test-SystemNode18Plus) {
        $nodeVer = (& node -v).Trim()
        Write-Host "  Found system Node.js $nodeVer" -ForegroundColor DarkGray
    } elseif (Test-Path $bundledNode) {
        $nodeVer = (& $bundledNode -v).Trim()
        Write-Host "  Using bundled Node.js $nodeVer" -ForegroundColor DarkGray
    } else {
        Write-Host '  Node.js >= 18 not found. Downloading portable Node.js LTS...' -ForegroundColor Yellow
        $index = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -UseBasicParsing
        $lts = $index | Where-Object { $_.lts -and ($_.version -match '^v22\.') } | Select-Object -First 1
        if (-not $lts) {
            $lts = $index | Where-Object { $_.lts } | Select-Object -First 1
        }
        if (-not $lts) {
            throw 'Could not determine latest Node.js LTS version from nodejs.org.'
        }
        $nodeVer = $lts.version
        $arch = if ([Environment]::Is64BitOperatingSystem) {
            if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
        } else {
            'x86'
        }
        $nodeZipName = "node-$nodeVer-win-$arch.zip"
        $nodeUrl = "https://nodejs.org/dist/$nodeVer/$nodeZipName"
        Invoke-WebRequest -Uri $nodeUrl -OutFile $NodeTempZip -UseBasicParsing
        Expand-Archive -Path $NodeTempZip -DestinationPath $NodeTempExtract -Force
        $extractedFolder = Join-Path $NodeTempExtract "node-$nodeVer-win-$arch"
        if (-not (Test-Path (Join-Path $extractedFolder 'node.exe'))) {
            throw "node.exe was not found in downloaded archive $nodeZipName."
        }
        New-Item -ItemType Directory -Force -Path (Split-Path $RuntimeNodeDir -Parent) | Out-Null
        if (Test-Path $RuntimeNodeDir) {
            Remove-Item -Recurse -Force $RuntimeNodeDir
        }
        Move-Item -Path $extractedFolder -Destination $RuntimeNodeDir
        Write-Host "  Installed portable Node.js $nodeVer" -ForegroundColor DarkGray
    }

    Write-Host '[4/4] Adding Shirokiy Launcher CLI to User PATH...' -ForegroundColor Yellow
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if ([string]::IsNullOrWhiteSpace($userPath)) { $userPath = '' }
    $parts = @($userPath -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    $alreadyInPath = $false
    foreach ($p in $parts) {
        if ($p.TrimEnd('\').Equals($BinDir.TrimEnd('\'), [StringComparison]::OrdinalIgnoreCase)) {
            $alreadyInPath = $true
            break
        }
    }
    if (-not $alreadyInPath) {
        $newUserPath = if ($parts.Count -gt 0) { ($parts + $BinDir) -join ';' } else { $BinDir }
        [Environment]::SetEnvironmentVariable('Path', $newUserPath, 'User')
    }

    $envParts = @($env:PATH -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    $inSessionPath = $false
    foreach ($p in $envParts) {
        if ($p.TrimEnd('\').Equals($BinDir.TrimEnd('\'), [StringComparison]::OrdinalIgnoreCase)) {
            $inSessionPath = $true
            break
        }
    }
    if (-not $inSessionPath) {
        $env:PATH = "$BinDir;$env:PATH"
    }

    $verOut = (& (Join-Path $BinDir 'shirokiy-mc.cmd') --version).Trim()
    Write-Host ''
    Write-Host "  Installed: $verOut" -ForegroundColor Green
    Write-Host '  Commands:  shirokiy-mc   (alias: shirokiy-launcher)' -ForegroundColor White
    Write-Host '  Run:       shirokiy-mc' -ForegroundColor Cyan
    Write-Host '  Note:      Open a new terminal if another window cannot find shirokiy-mc yet.' -ForegroundColor DarkGray
    Write-Host ''
} finally {
    foreach ($tmp in @($TempZip, $NodeTempZip, $NodeTempExtract)) {
        if (Test-Path $tmp) {
            Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
        }
    }
}

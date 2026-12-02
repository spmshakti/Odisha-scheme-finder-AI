[CmdletBinding()]
param(
    [ValidateRange(1, 65535)][int]$FrontendPort = 3000,
    [ValidateRange(1, 65535)][int]$BackendPort = 8000,
    [switch]$SkipQdrant
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$project = $PSScriptRoot
$frontend = Join-Path $project "frontend"
$python = $null
foreach ($environment in @(".venv-win", ".venv-local", ".venv")) {
    $candidate = Join-Path $project "backend/$environment/Scripts/python.exe"
    if (Test-Path -LiteralPath $candidate) {
        & $candidate -c "import uvicorn, fastapi, dotenv, mcp, httpx, pypdf" 2>$null
        if ($LASTEXITCODE -eq 0) { $python = $candidate; break }
    }
}
if (-not $python) { throw "Install the backend dependencies in a virtual environment as shown in README.md." }

$node = (Get-Command node.exe -ErrorAction Stop).Source
$next = "node_modules/next/dist/bin/next"
if (-not (Test-Path -LiteralPath (Join-Path $frontend $next))) {
    throw "Run npm.cmd ci in the frontend directory first."
}

function Test-LocalPort($Port) {
    $connection = [Net.Sockets.TcpClient]::new()
    try {
        $connection.Connect("127.0.0.1", $Port)
        return $true
    } catch [Net.Sockets.SocketException] {
        return $false
    } finally {
        $connection.Dispose()
    }
}

function Test-Ready($Url) {
    try {
        $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
        return $response.StatusCode -eq 200
    } catch {
        return $false
    }
}

function Wait-Ready($Name, $Url, $Process, $Seconds) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    do {
        if ($Process -and $Process.HasExited) { throw "$Name exited during startup. See the logs in $logs." }
        if (Test-Ready $Url) { return }
        Start-Sleep -Milliseconds 300
    } while ((Get-Date) -lt $deadline)
    throw "$Name did not become ready. See the logs in $logs."
}

if ($FrontendPort -eq $BackendPort) { throw "Choose different ports for the frontend and backend." }
foreach ($port in @($FrontendPort, $BackendPort)) {
    if (Test-LocalPort $port) { throw "Port $port is already in use. Stop its service or pass a different port." }
}

$qdrantConfig = @'
import os
import sys
from urllib.parse import urlsplit
from dotenv import load_dotenv

load_dotenv(sys.argv[1], override=False)
url = urlsplit(os.getenv("QDRANT_URL", "http://127.0.0.1:6333"))
print("local" if url.scheme == "http" and url.hostname in {"127.0.0.1", "localhost"} and url.port == 6333 else "configured")
'@
$qdrantMode = "skip"
if (-not $SkipQdrant) {
    $qdrantMode = $qdrantConfig | & $python - (Join-Path $project "backend/.env")
    if ($LASTEXITCODE -ne 0) { throw "Could not read the Qdrant configuration." }
}
if ($qdrantMode -eq "local" -and 6333 -in @($FrontendPort, $BackendPort)) {
    throw "Port 6333 is reserved for local Qdrant. Choose a different app port."
}

$logs = Join-Path ([IO.Path]::GetTempPath()) ("odisha-scheme-finder-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $logs | Out-Null
$processes = @()
$startedDocker = $false
$compose = Join-Path $project "compose.yaml"
$oldBackendUrl = $env:BACKEND_URL
$oldSearchMode = $env:ODISHA_SEARCH_MODE
$oldFrontendDist = $env:ODISHA_FRONTEND_DIST_DIR
$oldQdrantHost = $env:QDRANT__SERVICE__HOST
$oldQdrantPort = $env:QDRANT__SERVICE__HTTP_PORT
$oldQdrantStorage = $env:QDRANT__STORAGE__STORAGE_PATH
$oldQdrantTelemetry = $env:QDRANT__TELEMETRY_DISABLED

function Start-ServiceProcess($Name, $Executable, $Arguments, $Directory) {
    $options = @{
        FilePath = $Executable
        WorkingDirectory = $Directory
        WindowStyle = "Hidden"
        PassThru = $true
        RedirectStandardOutput = Join-Path $logs "$Name.log"
        RedirectStandardError = Join-Path $logs "$Name.error.log"
    }
    if ($Arguments) { $options.ArgumentList = $Arguments }
    Start-Process @options
}

try {
    if ($qdrantMode -eq "local") {
        $qdrantHealth = "http://127.0.0.1:6333/readyz"
        if (Test-Ready $qdrantHealth) {
            Write-Host "Using the running local Qdrant service."
        } else {
            if (Test-LocalPort 6333) { throw "Port 6333 is in use and Qdrant is not ready." }
            $qdrantDir = Join-Path $project "backend/source-downloads/qdrant-local"
            $qdrantExe = Join-Path $qdrantDir "qdrant.exe"
            if (Test-Path -LiteralPath $qdrantExe) {
                $env:QDRANT__SERVICE__HOST = "127.0.0.1"
                $env:QDRANT__SERVICE__HTTP_PORT = "6333"
                $env:QDRANT__STORAGE__STORAGE_PATH = Join-Path $qdrantDir "storage"
                $env:QDRANT__TELEMETRY_DISABLED = "true"
                $qdrant = Start-ServiceProcess "qdrant" $qdrantExe @() $qdrantDir
                $processes += $qdrant
                Wait-Ready "Qdrant" $qdrantHealth $qdrant 30
            } else {
                $docker = Get-Command docker.exe -ErrorAction SilentlyContinue
                if (-not $docker) { throw "Install Docker with Compose or use the native Qdrant setup in README.md." }
                $running = & $docker.Source compose -f $compose ps --status running --quiet qdrant
                if ($LASTEXITCODE -ne 0) { throw "Could not inspect the Docker Qdrant service." }
                if (-not $running) {
                    $startedDocker = $true
                    & $docker.Source compose -f $compose up -d qdrant
                    if ($LASTEXITCODE -ne 0) { throw "Docker could not start Qdrant." }
                }
                Wait-Ready "Qdrant" $qdrantHealth $null 30
            }
        }
    } elseif ($qdrantMode -eq "configured") {
        Write-Host "Using the Qdrant service configured in QDRANT_URL."
    } else {
        $env:ODISHA_SEARCH_MODE = "sqlite"
        Write-Host "Using SQLite policy search."
    }

    $env:BACKEND_URL = "http://127.0.0.1:$BackendPort"
    $backend = Start-ServiceProcess "backend" $python @("-m", "uvicorn", "backend.main:app", "--host", "127.0.0.1", "--port", $BackendPort) $project
    $processes += $backend
    Wait-Ready "FastAPI" "$env:BACKEND_URL/health" $backend 45

    $site = "http://127.0.0.1:$FrontendPort"
    $env:ODISHA_FRONTEND_DIST_DIR = ".next/launcher"
    $nextProcess = Start-ServiceProcess "frontend" $node @($next, "dev", "--hostname", "127.0.0.1", "--port", $FrontendPort) $frontend
    $processes += $nextProcess
    Wait-Ready "Next.js" $site $nextProcess 90

    Write-Host "App ready at $site"
    Write-Host "Logs are in $logs"
    Write-Host "Press Ctrl+C to stop services started by this script."
    while ($true) {
        foreach ($process in $processes) {
            if ($process.HasExited) { throw "A service exited. See the logs in $logs." }
        }
        Start-Sleep -Seconds 1
    }
} finally {
    # Stop child processes in reverse startup order, including the Next.js worker.
    for ($index = $processes.Count - 1; $index -ge 0; $index--) {
        $process = $processes[$index]
        if (-not $process.HasExited) {
            try {
                & taskkill.exe /PID $process.Id /T /F 2>$null | Out-Null
                if ($LASTEXITCODE -ne 0) { Stop-Process -InputObject $process -Force -ErrorAction SilentlyContinue }
            } catch {
                Stop-Process -InputObject $process -Force -ErrorAction SilentlyContinue
            }
        }
    }
    if ($startedDocker) {
        & $docker.Source compose -f $compose stop qdrant
    }
    $env:BACKEND_URL = $oldBackendUrl
    $env:ODISHA_SEARCH_MODE = $oldSearchMode
    $env:ODISHA_FRONTEND_DIST_DIR = $oldFrontendDist
    $env:QDRANT__SERVICE__HOST = $oldQdrantHost
    $env:QDRANT__SERVICE__HTTP_PORT = $oldQdrantPort
    $env:QDRANT__STORAGE__STORAGE_PATH = $oldQdrantStorage
    $env:QDRANT__TELEMETRY_DISABLED = $oldQdrantTelemetry
}

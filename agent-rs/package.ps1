param(
    [string]$Target = "x86_64-pc-windows-msvc"
)

$ErrorActionPreference = "Stop"
Push-Location $PSScriptRoot

try {
    & "$PSScriptRoot\build.ps1" -Profile "release" -Target $Target

    $binDir = Join-Path $PSScriptRoot "target\$Target\release"
    $distDir = Join-Path $PSScriptRoot "dist"
    $stagingDir = Join-Path $distDir "staging"

    if (Test-Path $stagingDir) {
        Remove-Item $stagingDir -Recurse -Force
    }
    New-Item -ItemType Directory -Path $stagingDir -Force | Out-Null

    $binaries = @(
        "homesentinel-installer.exe",
        "homesentinel-service.exe",
        "homesentinel-session.exe",
        "homesentinel-lockscreen.exe",
        "homesentinel-screen.exe"
    )

    foreach ($bin in $binaries) {
        $src = Join-Path $binDir $bin
        if (-not (Test-Path $src)) {
            throw "Missing compiled binary: $src"
        }
        Copy-Item $src (Join-Path $stagingDir $bin)
    }

    $zipPath = Join-Path $distDir "HomeSentinel-Agent-Setup.zip"
    if (Test-Path $zipPath) {
        Remove-Item $zipPath -Force
    }
    Compress-Archive -Path "$stagingDir\*" -DestinationPath $zipPath

    Write-Host "Packaged installer bundle: $zipPath" -ForegroundColor Green
    Write-Host "Extract the zip on the target Windows PC and run homesentinel-installer.exe as Administrator." -ForegroundColor Cyan
}
finally {
    Pop-Location
}

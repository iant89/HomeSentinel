param(
    [ValidateSet("debug", "release")]
    [string]$Profile = "release",
    [string]$Target = "x86_64-pc-windows-msvc"
)

$ErrorActionPreference = "Stop"
Push-Location $PSScriptRoot

try {
    Write-Host "Building HomeSentinel Rust Agent ($Profile, $Target)..." -ForegroundColor Cyan

    $args = @("build", "--workspace", "--target", $Target)
    if ($Profile -eq "release") {
        $args += "--release"
    }

    & cargo @args
    if ($LASTEXITCODE -ne 0) {
        throw "cargo build failed with exit code $LASTEXITCODE"
    }

    $outDir = Join-Path $PSScriptRoot "target\$Target\$Profile"
    Write-Host "Build succeeded. Binaries available in: $outDir" -ForegroundColor Green
}
finally {
    Pop-Location
}

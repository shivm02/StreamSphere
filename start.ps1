$ErrorActionPreference = "Stop"

if (!(Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Created .env from .env.example" -ForegroundColor Green
}

Write-Host "Building and starting StreamSphere containers..." -ForegroundColor Cyan
docker compose up -d --build

Write-Host "Waiting for API readiness on http://localhost:4014/readyz ..." -ForegroundColor Yellow
for ($i = 0; $i -lt 30; $i++) {
    try {
        $resp = Invoke-RestMethod -Uri "http://localhost:4014/readyz" -TimeoutSec 3
        if ($resp.status -eq "ready") {
            Write-Host "StreamSphere stack is LIVE!" -ForegroundColor Green
            Write-Host "  Web UI:      http://localhost:3014"
            Write-Host "  Swagger API: http://localhost:4014/api/docs"
            Write-Host "  FastAPI:     http://localhost:8014/docs"
            exit 0
        }
    } catch {
        Start-Sleep -Seconds 2
    }
}
Write-Warning "Services are still starting. Check 'docker compose ps' or 'docker compose logs api'."

# StreamSphere — Video Content, Playback Entitlements & Subscription Platform

Complete 15-assessment OTT platform built with **Next.js 15**, **Node.js/Express**, **Python/FastAPI**, **PostgreSQL 16**, **Redis 7**, **S3 Sandbox**, and **Docker Compose**.

## Run in VS Code
1. Open the `StreamSphere` folder in VS Code (`code StreamSphere`).
2. Run `powershell -ExecutionPolicy Bypass -File .\start.ps1` (or press `Ctrl+Shift+P` -> `Tasks: Run Task` -> `StreamSphere: Start All Containers`).
3. Run `powershell -ExecutionPolicy Bypass -File .\verify-all.ps1` to execute all automated test suites and live verification checks.

## Endpoints
- **Web Application:** `http://localhost:3014`
- **Express REST API:** `http://localhost:4014/api/v1`
- **Swagger OpenAPI UI:** `http://localhost:4014/api/docs`
- **Python Media & Recommendations API:** `http://localhost:8014/docs`
- **S3 Object Storage Console:** `http://localhost:9015` (`streamsphere` / `streamsphere123`)
- **Mailpit SMTP UI:** `http://localhost:8027`

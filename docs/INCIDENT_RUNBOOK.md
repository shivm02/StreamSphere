# StreamSphere Incident Simulation & Production Runbook (Assessment 15)

## 1. Expired Subscriber Replaying Old Playback Links
- **Protection:** `GET /api/v1/cdn/stream/:assetId/master.m3u8` verifies the HMAC-SHA256 signature, checks live `subscriptions.status = 'active'` and `current_period_end > NOW()`, and consumes the `jti` nonce in a `FOR UPDATE` row lock. Replays return `403 TOKEN_REPLAY_DETECTED`.

## 2. Failed Transcoding Job Recovery
- **Reproduction:** Trigger `POST /api/v1/ops/incidents/simulate` with `{"scenario": "simulate_failed_job"}` or click **Simulate Failed Transcode Job** in Studio & Ops.
- **Recovery:** Click **Retry Job** in the job ledger (`POST /api/v1/admin/jobs/:jobId/retry`). Idempotency keys and `ON CONFLICT` rendition upserts guarantee safe re-execution.

## 3. Entitlement Mismatch Reconciliation
- **Recovery:** Execute `reconcile_entitlements` to expire overdue subscriptions and terminate active sessions immediately.

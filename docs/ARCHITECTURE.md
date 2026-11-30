# StreamSphere Architecture, Data Model & Playback Security Flow

## 1. Service Boundaries & Ownership
```mermaid
flowchart LR
    Browser[Next.js 15 Web UI :3014] --> API[Express REST API :4014]
    API --> PG[(PostgreSQL 16 :5444)]
    API --> Redis[(Redis 7 :6389)]
    API --> S3[(S3 Object Sandbox :9014)]
    API --> Mail[Mailpit SMTP :1027]
    Redis --> Worker[Node Transcode Worker]
    Worker --> PyEngine[FastAPI Media & Rec Engine :8014]
    API --> PyEngine
    PyEngine --> API
```

## 2. Entity-Relationship Diagram (PostgreSQL 16)
```mermaid
erDiagram
    USERS ||--|| SUBSCRIPTIONS : has
    SUBSCRIPTION_PLANS ||--o{ SUBSCRIPTIONS : defines
    USERS ||--o{ DEVICES : registers
    USERS ||--o{ PLAYBACK_SESSIONS : opens
    DEVICES ||--o{ PLAYBACK_SESSIONS : hosts
    CONTENTS ||--o{ MEDIA_ASSETS : owns
    MEDIA_ASSETS ||--o{ RENDITIONS : packages
    MEDIA_ASSETS ||--o{ PROCESSING_JOBS : tracks
    PLAYBACK_SESSIONS ||--o{ PLAYBACK_TOKEN_NONCES : issues
    USERS ||--o{ WATCH_PROGRESS : records
    USERS ||--o{ PLAYLISTS : curates
    PLAYLISTS ||--o{ PLAYLIST_ITEMS : contains
```

## 3. Anti-Replay Playback Token Sequence
1. Client calls `POST /api/v1/playback/authorize`.
2. Express locks the subscriber row (`FOR UPDATE`), verifies `subscriptions.status = 'active'` and `current_period_end > NOW()`, checks `required_plan` rank, enforces `max_concurrent_streams`, and inserts a 120s nonce (`jti`) into `playback_token_nonces`.
3. Client fetches `GET /api/v1/cdn/stream/:assetId/master.m3u8?token=...`.
4. Edge endpoint verifies HMAC-SHA256 signature, re-verifies live subscription status, and atomically marks `consumed_at = NOW()`. Any second fetch with the same URL returns `403 TOKEN_REPLAY_DETECTED`.

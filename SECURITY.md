# Security Policy & Media Protection Architecture

## Security Controls
1. **Server-Side Entitlements:** Every playback authorization and manifest fetch validates active subscription status, expiration timestamp, and plan tier in PostgreSQL.
2. **Anti-Replay Single-Use Playback URLs:** Stream manifest URLs embed an HMAC-SHA256 signature with a 120s TTL and a unique `jti` stored in `playback_token_nonces`. Redeeming a URL atomically marks `consumed_at` inside a `FOR UPDATE` row lock; replays return `403 TOKEN_REPLAY_DETECTED`.
3. **Concurrent Device Stream Caps:** Per-subscriber stream leases are serialized via `SELECT ... FOR UPDATE` (`Basic`: 1, `Standard`: 2, `Ultra`: 4).
4. **Refresh Token Family Revocation:** Refresh tokens rotate on every exchange; reuse of a rotated token revokes the entire family.

# Changelog

## [1.1.0] - 2026-11-30
### Added
- Subscription Support Desk (`GET /api/v1/support/subscribers`, `POST /api/v1/support/subscribers/:userId/grant`) for `subscription_support` and `admin` roles.
- Watch History API (`GET /api/v1/watch-history`) and UI progress tracker.
- Real S3 client integration (`@aws-sdk/client-s3`) with automatic bucket initialization and presigned URLs.
- Title detail modal, playlist item removal, and video resume seek (`onLoadedMetadata`).
- Failed transcoding simulation (`simulate_failed_job`) and one-click retry recovery.
- Architecture, ER, and playback data-flow diagrams in `docs/ARCHITECTURE.md` plus `playwright.config.ts`.

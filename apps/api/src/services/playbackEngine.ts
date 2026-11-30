import crypto from 'crypto';
import { pool, withTransaction } from '../db/pool';
import { config } from '../config';
import {
  createPlaybackSignature,
  verifyPlaybackSignature,
} from '../security/tokens';

const PLAN_RANK: Record<string, number> = {
  basic: 1,
  standard: 2,
  ultra: 3,
};

export interface AuthorizePlaybackInput {
  userId: string;
  contentId: string;
  deviceFingerprint: string;
  deviceName: string;
  platform: string;
}

export class PlaybackError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string
  ) {
    super(message);
  }
}

export async function authorizePlaybackSession(input: AuthorizePlaybackInput) {
  return withTransaction(async (client) => {
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [input.userId]);

    const subRes = await client.query(
      `SELECT s.id, s.plan_id, s.status, s.current_period_end,
              p.max_concurrent_streams, p.max_resolution, p.name AS plan_name
       FROM subscriptions s
       JOIN subscription_plans p ON p.id = s.plan_id
       WHERE s.user_id = $1`,
      [input.userId]
    );

    if (subRes.rows.length === 0) {
      throw new PlaybackError(403, 'NO_SUBSCRIPTION', 'An active subscription is required to stream.');
    }

    const sub = subRes.rows[0];
    const now = new Date();
    if (sub.status !== 'active' || new Date(sub.current_period_end) <= now) {
      if (sub.status === 'active') {
        await client.query(
          `UPDATE subscriptions SET status = 'expired', updated_at = NOW() WHERE id = $1`,
          [sub.id]
        );
      }
      throw new PlaybackError(
        403,
        'SUBSCRIPTION_EXPIRED',
        'Your subscription has expired. Renew your plan to resume playback.'
      );
    }

    const contentRes = await client.query(
      `SELECT c.id, c.title, c.status, c.required_plan, c.duration_seconds,
              a.id AS asset_id, a.storage_key
       FROM contents c
       LEFT JOIN media_assets a ON a.content_id = c.id AND a.status = 'published'
       WHERE c.id = $1
       LIMIT 1`,
      [input.contentId]
    );

    if (contentRes.rows.length === 0) {
      throw new PlaybackError(404, 'CONTENT_NOT_FOUND', 'Requested title does not exist.');
    }

    const content = contentRes.rows[0];
    if (content.status !== 'published' || !content.asset_id) {
      throw new PlaybackError(409, 'MEDIA_NOT_READY', 'Media asset is still processing or unpublished.');
    }

    if ((PLAN_RANK[sub.plan_id] || 0) < (PLAN_RANK[content.required_plan] || 1)) {
      throw new PlaybackError(
        403,
        'PLAN_UPGRADE_REQUIRED',
        `This title requires the ${content.required_plan.toUpperCase()} tier.`
      );
    }

    const devRes = await client.query(
      `INSERT INTO devices (user_id, device_fingerprint, device_name, platform, last_seen_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (user_id, device_fingerprint) DO UPDATE SET
         device_name = EXCLUDED.device_name,
         platform = EXCLUDED.platform,
         last_seen_at = NOW()
       RETURNING id`,
      [input.userId, input.deviceFingerprint, input.deviceName, input.platform]
    );
    const deviceId = devRes.rows[0].id;

    await client.query(
      `UPDATE playback_sessions
       SET active = FALSE, ended_reason = 'heartbeat_timeout'
       WHERE user_id = $1 AND active = TRUE
         AND (expires_at <= NOW() OR last_heartbeat_at < NOW() - INTERVAL '90 seconds')`,
      [input.userId]
    );

    const existingSession = await client.query(
      `SELECT id FROM playback_sessions
       WHERE user_id = $1 AND device_id = $2 AND active = TRUE
       LIMIT 1`,
      [input.userId, deviceId]
    );

    let sessionId: string;
    if (existingSession.rows.length > 0) {
      sessionId = existingSession.rows[0].id;
      await client.query(
        `UPDATE playback_sessions
         SET content_id = $2, last_heartbeat_at = NOW(), expires_at = NOW() + INTERVAL '4 hours'
         WHERE id = $1`,
        [sessionId, input.contentId]
      );
    } else {
      const activeCountRes = await client.query(
        `SELECT COUNT(*)::int AS count FROM playback_sessions
         WHERE user_id = $1 AND active = TRUE`,
        [input.userId]
      );
      const activeCount = activeCountRes.rows[0].count;
      if (activeCount >= sub.max_concurrent_streams) {
        throw new PlaybackError(
          429,
          'CONCURRENT_STREAM_LIMIT',
          `Concurrent stream limit (${sub.max_concurrent_streams}) reached for ${sub.plan_name}. Stop another stream to continue.`
        );
      }

      const newSession = await client.query(
        `INSERT INTO playback_sessions (user_id, content_id, device_id, active, expires_at)
         VALUES ($1, $2, $3, TRUE, NOW() + INTERVAL '4 hours')
         RETURNING id`,
        [input.userId, input.contentId, deviceId]
      );
      sessionId = newSession.rows[0].id;
    }

    const jti = crypto.randomUUID();
    const ttlSeconds = 120;
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;

    await client.query(
      `INSERT INTO playback_token_nonces (jti, session_id, user_id, asset_id, expires_at)
       VALUES ($1, $2, $3, $4, to_timestamp($5))`,
      [jti, sessionId, input.userId, content.asset_id, exp]
    );

    const token = createPlaybackSignature({
      jti,
      sessionId,
      userId: input.userId,
      assetId: content.asset_id,
      contentId: input.contentId,
      exp,
    });

    const renditionsRes = await client.query(
      `SELECT profile, bitrate_kbps, resolution, manifest_key
       FROM renditions WHERE asset_id = $1 ORDER BY bitrate_kbps DESC`,
      [content.asset_id]
    );

    const progressRes = await client.query(
      `SELECT position_seconds, completed FROM watch_progress
       WHERE user_id = $1 AND content_id = $2`,
      [input.userId, input.contentId]
    );

    return {
      sessionId,
      deviceId,
      expiresInSeconds: ttlSeconds,
      playbackToken: token,
      streamManifestUrl: `${config.s3PublicCdnUrl}/${content.asset_id}/master.m3u8?token=${encodeURIComponent(token)}`,
      fallbackMp4Url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
      renditions: renditionsRes.rows,
      resumePositionSeconds: progressRes.rows[0]?.position_seconds || 0,
    };
  });
}

export async function redeemPlaybackToken(rawToken: string) {
  let claims;
  try {
    claims = verifyPlaybackSignature(rawToken);
  } catch (err: any) {
    throw new PlaybackError(403, err.message || 'INVALID_PLAYBACK_TOKEN', 'Signed playback link is invalid or expired.');
  }

  return withTransaction(async (client) => {
    const subRes = await client.query(
      `SELECT status, current_period_end FROM subscriptions WHERE user_id = $1`,
      [claims.userId]
    );
    if (
      subRes.rows.length === 0 ||
      subRes.rows[0].status !== 'active' ||
      new Date(subRes.rows[0].current_period_end) <= new Date()
    ) {
      throw new PlaybackError(
        403,
        'SUBSCRIPTION_EXPIRED',
        'Playback blocked: subscription is no longer active.'
      );
    }

    const nonceRes = await client.query(
      `SELECT jti, consumed_at, expires_at FROM playback_token_nonces
       WHERE jti = $1 FOR UPDATE`,
      [claims.jti]
    );
    if (nonceRes.rows.length === 0) {
      throw new PlaybackError(403, 'UNKNOWN_PLAYBACK_TOKEN', 'Playback token nonce not recognized.');
    }
    const nonce = nonceRes.rows[0];
    if (nonce.consumed_at !== null) {
      throw new PlaybackError(
        403,
        'TOKEN_REPLAY_DETECTED',
        'Playback link has already been redeemed. Request a fresh playback authorization.'
      );
    }
    if (new Date(nonce.expires_at) <= new Date()) {
      throw new PlaybackError(403, 'PLAYBACK_TOKEN_EXPIRED', 'Playback link has expired.');
    }

    const sessionRes = await client.query(
      `SELECT active FROM playback_sessions WHERE id = $1`,
      [claims.sessionId]
    );
    if (sessionRes.rows.length === 0 || !sessionRes.rows[0].active) {
      throw new PlaybackError(403, 'SESSION_TERMINATED', 'Playback session is no longer active.');
    }

    await client.query(
      `UPDATE playback_token_nonces SET consumed_at = NOW() WHERE jti = $1`,
      [claims.jti]
    );

    const renditions = await client.query(
      `SELECT profile, bitrate_kbps, resolution, manifest_key
       FROM renditions WHERE asset_id = $1 ORDER BY bitrate_kbps DESC`,
      [claims.assetId]
    );

    const lines = ['#EXTM3U', '#EXT-X-VERSION:3'];
    for (const r of renditions.rows) {
      lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${r.bitrate_kbps * 1000},RESOLUTION=${r.resolution}`);
      lines.push(`/${r.manifest_key}`);
    }
    return {
      claims,
      manifestBody: lines.join('\n'),
    };
  });
}

export async function syncHeartbeatAndProgress(params: {
  userId: string;
  sessionId: string;
  contentId: string;
  positionSeconds: number;
  durationSeconds: number;
}) {
  return withTransaction(async (client) => {
    const subRes = await client.query(
      `SELECT status, current_period_end FROM subscriptions WHERE user_id = $1`,
      [params.userId]
    );
    if (
      subRes.rows.length === 0 ||
      subRes.rows[0].status !== 'active' ||
      new Date(subRes.rows[0].current_period_end) <= new Date()
    ) {
      await client.query(
        `UPDATE playback_sessions SET active = FALSE, ended_reason = 'subscription_expired' WHERE id = $1`,
        [params.sessionId]
      );
      throw new PlaybackError(403, 'SUBSCRIPTION_EXPIRED', 'Subscription expired mid-stream.');
    }

    const sessRes = await client.query(
      `UPDATE playback_sessions
       SET last_heartbeat_at = NOW()
       WHERE id = $1 AND user_id = $2 AND active = TRUE
       RETURNING id`,
      [params.sessionId, params.userId]
    );
    if (sessRes.rows.length === 0) {
      throw new PlaybackError(409, 'SESSION_INACTIVE', 'Playback session has expired or was stopped.');
    }

    const safeDuration = Math.max(1, Math.round(params.durationSeconds));
    const safePos = Math.min(safeDuration, Math.max(0, Math.round(params.positionSeconds)));
    const completed = safePos / safeDuration >= 0.92;

    await client.query(
      `INSERT INTO watch_progress (user_id, content_id, position_seconds, duration_seconds, completed, updated_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       ON CONFLICT (user_id, content_id) DO UPDATE SET
         position_seconds = EXCLUDED.position_seconds,
         duration_seconds = EXCLUDED.duration_seconds,
         completed = EXCLUDED.completed,
         updated_at = NOW()`,
      [params.userId, params.contentId, safePos, safeDuration, completed]
    );

    return {
      sessionId: params.sessionId,
      positionSeconds: safePos,
      durationSeconds: safeDuration,
      completed,
    };
  });
}

export async function stopPlaybackSession(userId: string, sessionId: string) {
  const res = await pool.query(
    `UPDATE playback_sessions
     SET active = FALSE, ended_reason = 'user_stopped'
     WHERE id = $1 AND user_id = $2
     RETURNING id`,
    [sessionId, userId]
  );
  return res.rowCount! > 0;
}

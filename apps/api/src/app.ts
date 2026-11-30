import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import fs from 'fs';
import path from 'path';
import YAML from 'yaml';
import swaggerUi from 'swagger-ui-express';
import { z } from 'zod';
import { pool, withTransaction } from './db/pool';
import { config } from './config';
import {
  hashToken,
  signAccessToken,
  verifyWebhookSignature,
} from './security/tokens';
import { optionalAuth, requireAuth, requireRole } from './middleware/auth';
import {
  authorizePlaybackSession,
  PlaybackError,
  redeemPlaybackToken,
  stopPlaybackSession,
  syncHeartbeatAndProgress,
} from './services/playbackEngine';
import {
  enqueueTranscodeJob,
  ensureMediaBucketAndSignUpload,
  redis,
  sendTransactionalEmail,
} from './services/integrations';

export const app = express();

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: true, credentials: true }));

app.use(
  express.json({
    limit: '2mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  })
);

const metrics = {
  requestsTotal: 0,
  playbackAuthorizations: 0,
  tokenReplaysBlocked: 0,
  simulatedLatencyMs: 0,
  storageOutageSimulated: false,
};

app.use(async (req: Request, res: Response, next: NextFunction) => {
  req.requestId = (req.headers['x-request-id'] as string) || crypto.randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  metrics.requestsTotal += 1;

  if (metrics.simulatedLatencyMs > 0 && req.path.startsWith('/api/v1/')) {
    await new Promise((r) => setTimeout(r, metrics.simulatedLatencyMs));
  }
  next();
});

const openApiPaths = [
  path.resolve(process.cwd(), '../../docs/openapi.yaml'),
  path.resolve(process.cwd(), 'docs/openapi.yaml'),
];
const openApiFile = openApiPaths.find((p) => fs.existsSync(p));
if (openApiFile) {
  const doc = YAML.parse(fs.readFileSync(openApiFile, 'utf8'));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(doc));
  app.get('/api/v1/openapi.json', (_req, res) => res.json(doc));
}

app.get('/healthz', (_req, res) => {
  res.json({ status: 'ok', service: 'streamsphere-api', timestamp: new Date().toISOString() });
});

app.get('/readyz', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ready', postgres: 'connected', redisStatus: redis.status });
  } catch {
    res.status(503).json({ status: 'degraded', postgres: 'unreachable' });
  }
});

app.get('/metrics', (_req, res) => {
  res.type('text/plain').send(
    [
      `streamsphere_http_requests_total ${metrics.requestsTotal}`,
      `streamsphere_playback_authorizations_total ${metrics.playbackAuthorizations}`,
      `streamsphere_token_replays_blocked_total ${metrics.tokenReplaysBlocked}`,
      `streamsphere_simulated_latency_ms ${metrics.simulatedLatencyMs}`,
    ].join('\n')
  );
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

app.post('/api/v1/auth/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() },
        requestId: req.requestId,
      });
    }

    const userRes = await pool.query(
      `SELECT id, email, password_hash, full_name, role FROM users WHERE email = $1`,
      [parsed.data.email.toLowerCase()]
    );
    if (userRes.rows.length === 0) {
      return res.status(401).json({
        error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' },
        requestId: req.requestId,
      });
    }

    const user = userRes.rows[0];
    const valid = await bcrypt.compare(parsed.data.password, user.password_hash);
    if (!valid) {
      return res.status(401).json({
        error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' },
        requestId: req.requestId,
      });
    }

    const accessToken = signAccessToken({
      sub: user.id,
      email: user.email,
      role: user.role,
      fullName: user.full_name,
    });

    const rawRefresh = crypto.randomBytes(40).toString('hex');
    const familyId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '14 days')`,
      [user.id, familyId, hashToken(rawRefresh)]
    );

    const subRes = await pool.query(
      `SELECT s.plan_id, s.status, s.current_period_end, p.name AS plan_name,
              p.max_concurrent_streams, p.max_resolution
       FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
       WHERE s.user_id = $1`,
      [user.id]
    );

    res.json({
      accessToken,
      refreshToken: rawRefresh,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        subscription: subRes.rows[0] || null,
      },
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/v1/auth/refresh', async (req, res, next) => {
  try {
    const rawRefresh = String(req.body?.refreshToken || '');
    if (!rawRefresh) {
      return res.status(400).json({
        error: { code: 'MISSING_REFRESH_TOKEN', message: 'refreshToken is required.' },
      });
    }

    const tokenHash = hashToken(rawRefresh);
    const result = await withTransaction(async (client) => {
      const tokRes = await client.query(
        `SELECT rt.id, rt.user_id, rt.family_id, rt.revoked_at, rt.expires_at,
                u.email, u.full_name, u.role
         FROM refresh_tokens rt
         JOIN users u ON u.id = rt.user_id
         WHERE rt.token_hash = $1 FOR UPDATE`,
        [tokenHash]
      );
      if (tokRes.rows.length === 0) {
        return { error: 'INVALID_REFRESH_TOKEN' as const };
      }
      const row = tokRes.rows[0];
      if (row.revoked_at !== null) {
        await client.query(
          `UPDATE refresh_tokens SET revoked_at = NOW() WHERE family_id = $1 AND revoked_at IS NULL`,
          [row.family_id]
        );
        return { error: 'REFRESH_TOKEN_REUSE_DETECTED' as const };
      }
      if (new Date(row.expires_at) <= new Date()) {
        return { error: 'REFRESH_TOKEN_EXPIRED' as const };
      }

      await client.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1`, [row.id]);
      const nextRefresh = crypto.randomBytes(40).toString('hex');
      await client.query(
        `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at)
         VALUES ($1, $2, $3, NOW() + INTERVAL '14 days')`,
        [row.user_id, row.family_id, hashToken(nextRefresh)]
      );

      const accessToken = signAccessToken({
        sub: row.user_id,
        email: row.email,
        role: row.role,
        fullName: row.full_name,
      });

      return { accessToken, refreshToken: nextRefresh };
    });

    if ('error' in result) {
      return res.status(401).json({ error: { code: result.error, message: 'Session expired. Please sign in again.' } });
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.get('/api/v1/me', requireAuth, async (req, res, next) => {
  try {
    const userRes = await pool.query(
      `SELECT id, email, full_name, role, created_at FROM users WHERE id = $1`,
      [req.user!.sub]
    );
    const subRes = await pool.query(
      `SELECT s.id, s.plan_id, s.status, s.current_period_start, s.current_period_end,
              s.cancel_at_period_end, p.name AS plan_name, p.monthly_price_cents,
              p.max_concurrent_streams, p.max_resolution, p.features
       FROM subscriptions s
       JOIN subscription_plans p ON p.id = s.plan_id
       WHERE s.user_id = $1`,
      [req.user!.sub]
    );
    const sessionsRes = await pool.query(
      `SELECT ps.id, ps.content_id, c.title AS content_title, d.device_name, d.platform, ps.last_heartbeat_at
       FROM playback_sessions ps
       JOIN devices d ON d.id = ps.device_id
       JOIN contents c ON c.id = ps.content_id
       WHERE ps.user_id = $1 AND ps.active = TRUE
       ORDER BY ps.last_heartbeat_at DESC`,
      [req.user!.sub]
    );
    res.json({
      user: userRes.rows[0],
      subscription: subRes.rows[0] || null,
      activeSessions: sessionsRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

app.get('/api/v1/catalog', optionalAuth, async (req, res, next) => {
  try {
    const search = String(req.query.q || '').trim();
    const category = String(req.query.category || '').trim();
    const includeAll =
      req.query.includeAll === 'true' &&
      req.user &&
      ['content_editor', 'media_ops', 'admin'].includes(req.user.role);

    const conditions: string[] = [];
    const params: any[] = [];

    if (!includeAll) {
      conditions.push(`c.status = 'published'`);
    }
    if (category && category !== 'All') {
      params.push(category);
      conditions.push(`c.category = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(c.title ILIKE $${params.length} OR c.synopsis ILIKE $${params.length})`);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = await pool.query(
      `SELECT c.id, c.slug, c.title, c.synopsis, c.category, c.tags, c.release_year,
              c.maturity_rating, c.duration_seconds, c.poster_url, c.backdrop_url,
              c.required_plan, c.status, c.featured, c.created_at,
              (SELECT COUNT(*)::int FROM media_assets ma WHERE ma.content_id = c.id) AS asset_count
       FROM contents c
       ${whereClause}
       ORDER BY c.featured DESC, c.created_at DESC`,
      params
    );

    let progressMap: Record<string, { position_seconds: number; duration_seconds: number; completed: boolean }> = {};
    if (req.user) {
      const prog = await pool.query(
        `SELECT content_id, position_seconds, duration_seconds, completed
         FROM watch_progress WHERE user_id = $1`,
        [req.user.sub]
      );
      for (const r of prog.rows) {
        progressMap[r.content_id] = r;
      }
    }

    const items = rows.rows.map((item) => ({
      ...item,
      watchProgress: progressMap[item.id] || null,
    }));

    res.json({ items, total: items.length });
  } catch (err) {
    next(err);
  }
});

app.get('/api/v1/catalog/:idOrSlug', optionalAuth, async (req, res, next) => {
  try {
    const key = String(req.params.idOrSlug || '');
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
    const contentRes = await pool.query(
      `SELECT * FROM contents WHERE ${isUuid ? 'id = $1' : 'slug = $1'} LIMIT 1`,
      [key]
    );
    if (contentRes.rows.length === 0) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Title not found.' } });
    }
    const content = contentRes.rows[0];
    const assetsRes = await pool.query(
      `SELECT a.*,
              COALESCE(json_agg(r.*) FILTER (WHERE r.id IS NOT NULL), '[]') AS renditions
       FROM media_assets a
       LEFT JOIN renditions r ON r.asset_id = a.id
       WHERE a.content_id = $1
       GROUP BY a.id
       ORDER BY a.created_at DESC`,
      [content.id]
    );

    let watchProgress = null;
    if (req.user) {
      const wp = await pool.query(
        `SELECT position_seconds, duration_seconds, completed, updated_at
         FROM watch_progress WHERE user_id = $1 AND content_id = $2`,
        [req.user.sub, content.id]
      );
      watchProgress = wp.rows[0] || null;
    }

    res.json({ content, assets: assetsRes.rows, watchProgress });
  } catch (err) {
    next(err);
  }
});

app.get('/api/v1/watch-history', requireAuth, async (req, res, next) => {
  try {
    const history = await pool.query(
      `SELECT wp.content_id, wp.position_seconds, wp.duration_seconds, wp.completed, wp.updated_at,
              c.id, c.slug, c.title, c.synopsis, c.category, c.release_year, c.maturity_rating,
              c.poster_url, c.backdrop_url, c.required_plan, c.status
       FROM watch_progress wp
       JOIN contents c ON c.id = wp.content_id
       WHERE wp.user_id = $1
       ORDER BY wp.updated_at DESC`,
      [req.user!.sub]
    );
    res.json({ history: history.rows });
  } catch (err) {
    next(err);
  }
});

const createContentSchema = z.object({
  title: z.string().min(2).max(200),
  synopsis: z.string().min(10).max(2000),
  category: z.string().min(2).max(80),
  tags: z.array(z.string()).default([]),
  releaseYear: z.number().int().min(1900).max(2100).default(2026),
  maturityRating: z.string().default('PG-13'),
  durationSeconds: z.number().int().min(10).default(3600),
  requiredPlan: z.enum(['basic', 'standard', 'ultra']).default('basic'),
  posterUrl: z.string().url().optional(),
  backdropUrl: z.string().url().optional(),
});

app.post(
  '/api/v1/admin/contents',
  requireAuth,
  requireRole('content_editor', 'media_ops', 'admin'),
  async (req, res, next) => {
    try {
      const parsed = createContentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() },
        });
      }
      const d = parsed.data;
      const slug = `${d.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')}-${crypto.randomBytes(2).toString('hex')}`;

      const poster =
        d.posterUrl ||
        'https://images.unsplash.com/photo-1485846234645-a62644f84728?auto=format&fit=crop&w=800&q=80';
      const backdrop = d.backdropUrl || poster;

      const created = await pool.query(
        `INSERT INTO contents (
          slug, title, synopsis, category, tags, release_year, maturity_rating,
          duration_seconds, poster_url, backdrop_url, required_plan, status, created_by
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'draft',$12)
        RETURNING *`,
        [
          slug,
          d.title,
          d.synopsis,
          d.category,
          d.tags,
          d.releaseYear,
          d.maturityRating,
          d.durationSeconds,
          poster,
          backdrop,
          d.requiredPlan,
          req.user!.sub,
        ]
      );

      await pool.query(
        `INSERT INTO audit_logs (actor_id, action, resource_type, resource_id, metadata)
         VALUES ($1, 'content.created', 'content', $2, $3::jsonb)`,
        [req.user!.sub, created.rows[0].id, JSON.stringify({ title: d.title })]
      );

      res.status(201).json({ content: created.rows[0] });
    } catch (err) {
      next(err);
    }
  }
);

const uploadInitSchema = z.object({
  contentId: z.string().uuid(),
  filename: z.string().min(3),
  mimeType: z.enum(['video/mp4', 'video/quicktime', 'video/x-matroska']),
  fileSizeBytes: z.number().int().positive().max(20 * 1024 * 1024 * 1024),
  checksumSha256: z.string().length(64).optional(),
  idempotencyKey: z.string().min(4).max(150).optional(),
});

app.post(
  '/api/v1/admin/uploads',
  requireAuth,
  requireRole('content_editor', 'media_ops', 'admin'),
  async (req, res, next) => {
    try {
      if (metrics.storageOutageSimulated) {
        return res.status(503).json({
          error: {
            code: 'OBJECT_STORAGE_UNAVAILABLE',
            message: 'Primary S3 media ingest bucket is temporarily unreachable.',
          },
        });
      }

      const parsed = uploadInitSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: { code: 'INVALID_MEDIA_UPLOAD', details: parsed.error.flatten() },
        });
      }
      const d = parsed.data;
      const checksum =
        d.checksumSha256 ||
        crypto.createHash('sha256').update(`${d.contentId}:${d.filename}`).digest('hex');
      const idempotencyKey = d.idempotencyKey || `upload-${d.contentId}-${checksum.slice(0, 16)}`;

      const existingJob = await pool.query(
        `SELECT pj.*, ma.content_id FROM processing_jobs pj
         JOIN media_assets ma ON ma.id = pj.asset_id
         WHERE pj.idempotency_key = $1`,
        [idempotencyKey]
      );
      if (existingJob.rows.length > 0) {
        return res.status(200).json({
          deduplicated: true,
          job: existingJob.rows[0],
        });
      }

      const storageKey = `masters/${d.contentId}/${Date.now()}-${d.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const s3Upload = await ensureMediaBucketAndSignUpload(storageKey, d.mimeType);

      const assetRes = await pool.query(
        `INSERT INTO media_assets (
          content_id, storage_key, original_filename, mime_type, file_size_bytes, checksum_sha256, status
        )
        VALUES ($1, $2, $3, $4, $5, $6, 'processing')
        RETURNING *`,
        [d.contentId, storageKey, d.filename, d.mimeType, d.fileSizeBytes, checksum]
      );
      const asset = assetRes.rows[0];

      await pool.query(`UPDATE contents SET status = 'processing' WHERE id = $1`, [d.contentId]);

      const jobRes = await pool.query(
        `INSERT INTO processing_jobs (asset_id, idempotency_key, job_type, status)
         VALUES ($1, $2, 'transcode_package', 'queued')
         RETURNING *`,
        [asset.id, idempotencyKey]
      );
      const job = jobRes.rows[0];

      const queueResult = await enqueueTranscodeJob({
        jobId: job.id,
        assetId: asset.id,
        contentId: d.contentId,
        storageKey,
        idempotencyKey,
      });

      res.status(202).json({
        deduplicated: false,
        asset,
        job,
        s3Upload,
        dispatch: queueResult,
      });
    } catch (err) {
      next(err);
    }
  }
);

app.post('/api/v1/internal/jobs/:jobId/complete', async (req, res, next) => {
  try {
    if (req.headers['x-internal-token'] !== config.internalServiceToken) {
      return res.status(401).json({ error: { code: 'INVALID_INTERNAL_TOKEN' } });
    }
    const jobId = String(req.params.jobId || '');
    const { status, codec, width, height, durationSeconds, renditions, errorMessage, metrics: jobMetrics } = req.body;

    await withTransaction(async (client) => {
      const jobRes = await client.query(
        `SELECT pj.id, pj.asset_id, ma.content_id
         FROM processing_jobs pj
         JOIN media_assets ma ON ma.id = pj.asset_id
         WHERE pj.id = $1 FOR UPDATE`,
        [jobId]
      );
      if (jobRes.rows.length === 0) return;
      const { asset_id, content_id } = jobRes.rows[0];

      if (status === 'completed') {
        await client.query(
          `UPDATE processing_jobs
           SET status = 'completed', attempts = attempts + 1, error_message = NULL, metrics = $2::jsonb, updated_at = NOW()
           WHERE id = $1`,
          [jobId, JSON.stringify(jobMetrics || {})]
        );
        await client.query(
          `UPDATE media_assets
           SET status = 'published', codec = $2, width = $3, height = $4, duration_seconds = $5
           WHERE id = $1`,
          [asset_id, codec || 'h264/aac', width || 1920, height || 1080, durationSeconds || 3600]
        );
        for (const r of renditions || []) {
          await client.query(
            `INSERT INTO renditions (asset_id, profile, bitrate_kbps, resolution, manifest_key)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (asset_id, profile) DO UPDATE SET
               bitrate_kbps = EXCLUDED.bitrate_kbps,
               resolution = EXCLUDED.resolution,
               manifest_key = EXCLUDED.manifest_key`,
            [asset_id, r.profile, r.bitrateKbps, r.resolution, r.manifestKey]
          );
        }
        await client.query(
          `UPDATE contents SET status = 'published', updated_at = NOW() WHERE id = $1`,
          [content_id]
        );
      } else {
        await client.query(
          `UPDATE processing_jobs
           SET status = 'failed', attempts = attempts + 1, error_message = $2, updated_at = NOW()
           WHERE id = $1`,
          [jobId, errorMessage || 'Transcode pipeline error']
        );
      }
    });

    res.json({ acknowledged: true });
  } catch (err) {
    next(err);
  }
});

app.get(
  '/api/v1/admin/jobs',
  requireAuth,
  requireRole('content_editor', 'media_ops', 'admin'),
  async (_req, res, next) => {
    try {
      const jobs = await pool.query(
        `SELECT pj.*, ma.original_filename, ma.storage_key, c.title AS content_title
         FROM processing_jobs pj
         JOIN media_assets ma ON ma.id = pj.asset_id
         JOIN contents c ON c.id = ma.content_id
         ORDER BY pj.created_at DESC
         LIMIT 50`
      );
      res.json({ jobs: jobs.rows });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/v1/admin/jobs/:jobId/retry',
  requireAuth,
  requireRole('media_ops', 'admin'),
  async (req, res, next) => {
    try {
      const jobRes = await pool.query(
        `SELECT pj.*, ma.content_id, ma.storage_key
         FROM processing_jobs pj
         JOIN media_assets ma ON ma.id = pj.asset_id
         WHERE pj.id = $1`,
        [String(req.params.jobId || '')]
      );
      if (jobRes.rows.length === 0) {
        return res.status(404).json({ error: { code: 'JOB_NOT_FOUND' } });
      }
      const job = jobRes.rows[0];
      await pool.query(
        `UPDATE processing_jobs SET status = 'queued', error_message = NULL, updated_at = NOW() WHERE id = $1`,
        [job.id]
      );
      const dispatch = await enqueueTranscodeJob({
        jobId: job.id,
        assetId: job.asset_id,
        contentId: job.content_id,
        storageKey: job.storage_key,
        idempotencyKey: job.idempotency_key,
      });
      res.json({ retried: true, dispatch });
    } catch (err) {
      next(err);
    }
  }
);

const playbackAuthSchema = z.object({
  contentId: z.string().uuid(),
  deviceFingerprint: z.string().min(3).max(150),
  deviceName: z.string().min(2).max(120).default('Web Browser'),
  platform: z.string().min(2).max(60).default('web'),
});

app.post('/api/v1/playback/authorize', requireAuth, async (req, res, next) => {
  try {
    const parsed = playbackAuthSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() },
      });
    }
    const result = await authorizePlaybackSession({
      userId: req.user!.sub,
      ...parsed.data,
    });
    metrics.playbackAuthorizations += 1;
    res.json(result);
  } catch (err) {
    if (err instanceof PlaybackError) {
      return res.status(err.statusCode).json({
        error: { code: err.code, message: err.message },
        requestId: req.requestId,
      });
    }
    next(err);
  }
});

app.get('/api/v1/cdn/stream/:assetId/master.m3u8', async (req, res, next) => {
  try {
    if (metrics.storageOutageSimulated) {
      return res.status(503).json({
        error: { code: 'CDN_ORIGIN_UNAVAILABLE', message: 'Media origin edge is temporarily degraded.' },
      });
    }
    const token = String(req.query.token || '');
    if (!token) {
      return res.status(401).json({ error: { code: 'MISSING_PLAYBACK_TOKEN', message: 'Signed token required.' } });
    }
    const redeemed = await redeemPlaybackToken(token);
    if (redeemed.claims.assetId !== String(req.params.assetId || '')) {
      return res.status(403).json({ error: { code: 'ASSET_SCOPE_MISMATCH', message: 'Token not valid for this asset.' } });
    }
    res.type('application/vnd.apple.mpegurl').send(redeemed.manifestBody);
  } catch (err) {
    if (err instanceof PlaybackError) {
      if (err.code === 'TOKEN_REPLAY_DETECTED') {
        metrics.tokenReplaysBlocked += 1;
      }
      return res.status(err.statusCode).json({
        error: { code: err.code, message: err.message },
      });
    }
    next(err);
  }
});

const heartbeatSchema = z.object({
  sessionId: z.string().uuid(),
  contentId: z.string().uuid(),
  positionSeconds: z.number().min(0),
  durationSeconds: z.number().positive(),
});

app.post('/api/v1/playback/heartbeat', requireAuth, async (req, res, next) => {
  try {
    const parsed = heartbeatSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } });
    }
    const result = await syncHeartbeatAndProgress({
      userId: req.user!.sub,
      ...parsed.data,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof PlaybackError) {
      return res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
    }
    next(err);
  }
});

app.post('/api/v1/playback/stop', requireAuth, async (req, res, next) => {
  try {
    const sessionId = String(req.body?.sessionId || '');
    if (!sessionId) {
      return res.status(400).json({ error: { code: 'MISSING_SESSION_ID' } });
    }
    const stopped = await stopPlaybackSession(req.user!.sub, sessionId);
    res.json({ stopped });
  } catch (err) {
    next(err);
  }
});

app.get('/api/v1/subscriptions/plans', async (_req, res, next) => {
  try {
    const plans = await pool.query(`SELECT * FROM subscription_plans ORDER BY monthly_price_cents ASC`);
    res.json({ plans: plans.rows });
  } catch (err) {
    next(err);
  }
});

app.post('/api/v1/subscriptions/change', requireAuth, async (req, res, next) => {
  try {
    const planId = String(req.body?.planId || '');
    const planRes = await pool.query(`SELECT * FROM subscription_plans WHERE id = $1`, [planId]);
    if (planRes.rows.length === 0) {
      return res.status(400).json({ error: { code: 'INVALID_PLAN', message: 'Unknown subscription plan.' } });
    }

    const updated = await pool.query(
      `INSERT INTO subscriptions (user_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end)
       VALUES ($1, $2, 'active', NOW(), NOW() + INTERVAL '30 days', FALSE)
       ON CONFLICT (user_id) DO UPDATE SET
         plan_id = EXCLUDED.plan_id,
         status = 'active',
         current_period_end = NOW() + INTERVAL '30 days',
         cancel_at_period_end = FALSE,
         updated_at = NOW()
       RETURNING *`,
      [req.user!.sub, planId]
    );

    await sendTransactionalEmail(
      req.user!.email,
      `StreamSphere Plan Updated: ${planRes.rows[0].name}`,
      `Your StreamSphere subscription is active on ${planRes.rows[0].name} (${planRes.rows[0].max_concurrent_streams} concurrent streams).`
    );

    res.json({ subscription: updated.rows[0], plan: planRes.rows[0] });
  } catch (err) {
    next(err);
  }
});

app.get(
  '/api/v1/support/subscribers',
  requireAuth,
  requireRole('subscription_support', 'admin'),
  async (_req, res, next) => {
    try {
      const subscribers = await pool.query(
        `SELECT u.id, u.email, u.full_name, u.role,
                s.plan_id, s.status, s.current_period_end,
                p.name AS plan_name, p.max_concurrent_streams,
                (SELECT COUNT(*)::int FROM playback_sessions ps WHERE ps.user_id = u.id AND ps.active = TRUE) AS active_streams
         FROM users u
         LEFT JOIN subscriptions s ON s.user_id = u.id
         LEFT JOIN subscription_plans p ON p.id = s.plan_id
         ORDER BY u.email ASC`
      );
      res.json({ subscribers: subscribers.rows });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/v1/support/subscribers/:userId/grant',
  requireAuth,
  requireRole('subscription_support', 'admin'),
  async (req, res, next) => {
    try {
      const userId = String(req.params.userId || '');
      const planId = String(req.body?.planId || 'standard');
      const days = Math.min(365, Math.max(1, Number(req.body?.days || 30)));

      const sub = await pool.query(
        `INSERT INTO subscriptions (user_id, plan_id, status, current_period_start, current_period_end)
         VALUES ($1, $2, 'active', NOW(), NOW() + ($3 || ' days')::interval)
         ON CONFLICT (user_id) DO UPDATE SET
           plan_id = EXCLUDED.plan_id,
           status = 'active',
           current_period_end = NOW() + ($3 || ' days')::interval,
           updated_at = NOW()
         RETURNING *`,
        [userId, planId, String(days)]
      );

      await pool.query(
        `INSERT INTO audit_logs (actor_id, action, resource_type, resource_id, metadata)
         VALUES ($1, 'support.subscription_granted', 'user', $2, $3::jsonb)`,
        [req.user!.sub, userId, JSON.stringify({ planId, days })]
      );

      res.json({ granted: true, subscription: sub.rows[0] });
    } catch (err) {
      next(err);
    }
  }
);

app.post('/api/v1/webhooks/payments', async (req: any, res, next) => {
  try {
    const rawSig = req.headers['x-streamsphere-signature'];
    const sig = Array.isArray(rawSig) ? rawSig[0] : rawSig;
    if (!verifyWebhookSignature(req.rawBody || JSON.stringify(req.body), sig)) {
      return res.status(401).json({ error: { code: 'INVALID_WEBHOOK_SIGNATURE' } });
    }

    const { eventId, type, userId, planId } = req.body;
if (!eventId || !type || !userId) {
  return res.status(400).json({ error: { code: 'MALFORMED_WEBHOOK_EVENT' } });
}

const dedup = await pool.query(
  `INSERT INTO webhook_events (event_id, provider, event_type, payload)
   VALUES ($1, 'sandbox_billing', $2, $3::jsonb)
   ON CONFLICT (event_id) DO NOTHING
   RETURNING event_id`,
  [eventId, type, JSON.stringify(req.body)]
);

if (dedup.rows.length === 0) {
  return res.json({ received: true, deduplicated: true });
}

if (type === 'invoice.paid' && planId) {
  await pool.query(
    `UPDATE subscriptions
     SET status = 'active', plan_id = $2, current_period_end = NOW() + INTERVAL '30 days', updated_at = NOW()
     WHERE user_id = $1`,
    [userId, planId]
  );
} else if (type === 'subscription.expired') {
  await pool.query(
    `UPDATE subscriptions SET status = 'expired', updated_at = NOW() WHERE user_id = $1`,
    [userId]
  );
  await pool.query(
    `UPDATE playback_sessions SET active = FALSE, ended_reason = 'subscription_expired'
     WHERE user_id = $1 AND active = TRUE`,
    [userId]
  );
}

res.json({ received: true, deduplicated: false });
} catch (err) {
next(err);
}
});

app.get('/api/v1/playlists', requireAuth, async (req, res, next) => {
  try {
    const playlists = await pool.query(
      `SELECT p.id, p.name, p.description, p.created_at,
              COALESCE(
                json_agg(
                  json_build_object(
                    'id', c.id,
                    'slug', c.slug,
                    'title', c.title,
                    'synopsis', c.synopsis,
                    'category', c.category,
                    'release_year', c.release_year,
                    'maturity_rating', c.maturity_rating,
                    'poster_url', c.poster_url,
                    'backdrop_url', c.backdrop_url,
                    'duration_seconds', c.duration_seconds,
                    'required_plan', c.required_plan,
                    'status', c.status,
                    'position', pi.position
                  ) ORDER BY pi.position ASC
                ) FILTER (WHERE c.id IS NOT NULL),
                '[]'
              ) AS items
       FROM playlists p
       LEFT JOIN playlist_items pi ON pi.playlist_id = p.id
       LEFT JOIN contents c ON c.id = pi.content_id
       WHERE p.user_id = $1
       GROUP BY p.id
       ORDER BY p.created_at ASC`,
      [req.user!.sub]
    );
    res.json({ playlists: playlists.rows });
  } catch (err) {
    next(err);
  }
});

app.post('/api/v1/playlists', requireAuth, async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    if (name.length < 2) {
      return res.status(400).json({ error: { code: 'INVALID_PLAYLIST_NAME' } });
    }
    const created = await pool.query(
      `INSERT INTO playlists (user_id, name, description) VALUES ($1, $2, $3) RETURNING *`,
      [req.user!.sub, name, description]
    );
    res.status(201).json({ playlist: created.rows[0] });
  } catch (err) {
    next(err);
  }
});

app.post('/api/v1/playlists/:playlistId/items', requireAuth, async (req, res, next) => {
  try {
    const playlistId = String(req.params.playlistId || '');
    const contentId = String(req.body?.contentId || '');
    const owner = await pool.query(`SELECT id FROM playlists WHERE id = $1 AND user_id = $2`, [
      playlistId,
      req.user!.sub,
    ]);
    if (owner.rows.length === 0) {
      return res.status(404).json({ error: { code: 'PLAYLIST_NOT_FOUND' } });
    }
    await pool.query(
      `INSERT INTO playlist_items (playlist_id, content_id, position)
       VALUES ($1, $2, (SELECT COALESCE(MAX(position), 0) + 1 FROM playlist_items WHERE playlist_id = $1))
       ON CONFLICT (playlist_id, content_id) DO NOTHING`,
      [playlistId, contentId]
    );
    res.status(201).json({ added: true });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/v1/playlists/:playlistId/items/:contentId', requireAuth, async (req, res, next) => {
  try {
    const playlistId = String(req.params.playlistId || '');
    const contentId = String(req.params.contentId || '');
    const owner = await pool.query(`SELECT id FROM playlists WHERE id = $1 AND user_id = $2`, [
      playlistId,
      req.user!.sub,
    ]);
    if (owner.rows.length === 0) {
      return res.status(404).json({ error: { code: 'PLAYLIST_NOT_FOUND' } });
    }
    await pool.query(`DELETE FROM playlist_items WHERE playlist_id = $1 AND content_id = $2`, [
      playlistId,
      contentId,
    ]);
    res.json({ removed: true });
  } catch (err) {
    next(err);
  }
});

app.get('/api/v1/recommendations', requireAuth, async (req, res, next) => {
  try {
    const catalogRes = await pool.query(
      `SELECT id, slug, title, synopsis, category, tags, release_year, maturity_rating,
              poster_url, backdrop_url, required_plan, status, duration_seconds
       FROM contents WHERE status = 'published'`
    );
    const historyRes = await pool.query(
      `SELECT content_id, position_seconds, duration_seconds, completed, updated_at
       FROM watch_progress WHERE user_id = $1`,
      [req.user!.sub]
    );

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      const pyResp = await fetch(`${config.mediaEngineUrl}/v1/recommendations/rank`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          userId: req.user!.sub,
          catalog: catalogRes.rows,
          watchHistory: historyRes.rows,
        }),
      });
      clearTimeout(timeout);
      if (pyResp.ok) {
        const data = await pyResp.json();
        return res.json(data);
      }
    } catch {
      // Fallback when Python recommendation engine is restarting
    }

    res.json({
      strategy: 'sql_fallback',
      recommendations: catalogRes.rows.map((c, i) => ({
        ...c,
        score: Number((1 - i * 0.08).toFixed(2)),
        reason: 'Featured catalog selection',
      })),
    });
  } catch (err) {
    next(err);
  }
});

app.get(
  '/api/v1/admin/analytics',
  requireAuth,
  requireRole('content_editor', 'media_ops', 'admin'),
  async (_req, res, next) => {
    try {
      const catalogRes = await pool.query(
        `SELECT id, slug, title, synopsis, category, tags, release_year, maturity_rating,
                poster_url, backdrop_url, required_plan, status, duration_seconds
         FROM contents`
      );
      const historyRes = await pool.query(
        `SELECT content_id, position_seconds, duration_seconds, completed FROM watch_progress`
      );
      const countsRes = await pool.query(
        `SELECT
           (SELECT COUNT(*)::int FROM users) AS total_users,
           (SELECT COUNT(*)::int FROM subscriptions WHERE status = 'active') AS active_subscribers,
           (SELECT COUNT(*)::int FROM playback_sessions WHERE active = TRUE) AS active_streams,
           (SELECT COUNT(*)::int FROM processing_jobs WHERE status = 'completed') AS completed_jobs`
      );
      let viewingMetrics: any = {
        totalSessions: historyRes.rows.length,
        completedCount: historyRes.rows.filter((r) => r.completed).length,
        completionRatePct: 0,
        totalWatchMinutes: 0,
        categoryBreakdown: [],
        topTitles: [],
      };
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2000);
        const pyResp = await fetch(`${config.mediaEngineUrl}/v1/analytics/viewing`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({ catalog: catalogRes.rows, watchHistory: historyRes.rows }),
        });
        clearTimeout(timeout);
        if (pyResp.ok) { viewingMetrics = await pyResp.json(); }
      } catch {}
      res.json({ platform: countsRes.rows[0], viewing: viewingMetrics });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/v1/ops/incidents/simulate',
  requireAuth,
  requireRole('media_ops', 'admin'),
  async (req, res, next) => {
    try {
      const scenario = String(req.body?.scenario || '');
      if (scenario === 'high_latency_on') {
        metrics.simulatedLatencyMs = 450;
        return res.json({ scenario, active: true, latencyMs: 450 });
      }
      if (scenario === 'high_latency_off') {
        metrics.simulatedLatencyMs = 0;
        return res.json({ scenario, active: false, latencyMs: 0 });
      }
      if (scenario === 'storage_outage_on') {
        metrics.storageOutageSimulated = true;
        return res.json({ scenario, active: true });
      }
      if (scenario === 'storage_outage_off') {
        metrics.storageOutageSimulated = false;
        return res.json({ scenario, active: false });
      }
      if (scenario === 'simulate_failed_job') {
        const assetRes = await pool.query(`SELECT id FROM media_assets LIMIT 1`);
        if (assetRes.rows.length === 0) {
          return res.status(404).json({ error: { code: 'NO_ASSET_AVAILABLE' } });
        }
        const jobRes = await pool.query(
          `INSERT INTO processing_jobs (asset_id, idempotency_key, job_type, status, attempts, error_message)
           VALUES ($1, $2, 'transcode_package', 'failed', 1, 'FFmpeg exit code 1: transient ABR segment timeout')
           RETURNING *`,
          [assetRes.rows[0].id, `incident-sim-${Date.now()}`]
        );
        return res.json({ scenario, failedJob: jobRes.rows[0] });
      }
      if (scenario === 'reconcile_entitlements') {
        const expired = await pool.query(
          `UPDATE subscriptions SET status = 'expired', updated_at = NOW()
           WHERE status = 'active' AND current_period_end <= NOW()
           RETURNING user_id`
        );
        const terminated = await pool.query(
          `UPDATE playback_sessions ps
           SET active = FALSE, ended_reason = 'entitlement_reconciled'
           FROM subscriptions s
           WHERE ps.user_id = s.user_id AND ps.active = TRUE AND s.status <> 'active'
           RETURNING ps.id`
        );
        return res.json({
          scenario,
          subscriptionsExpired: expired.rowCount,
          sessionsTerminated: terminated.rowCount,
        });
      }
      return res.status(400).json({ error: { code: 'UNKNOWN_SCENARIO' } });
    } catch (err) {
      next(err);
    }
  }
);

app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  console.error(`[${req.requestId}] Unhandled error:`, err?.message || err);
  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred while processing the request.',
    },
    requestId: req.requestId,
  });
});

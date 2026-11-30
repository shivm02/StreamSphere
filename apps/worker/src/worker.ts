import dotenv from 'dotenv';
import path from 'path';
import Redis from 'ioredis';
import { Pool } from 'pg';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6389';
const mediaEngineUrl = process.env.MEDIA_ENGINE_URL || 'http://localhost:8014';
const internalToken = process.env.INTERNAL_SERVICE_TOKEN || 'change-me-internal-service-token';
const databaseUrl =
  process.env.DATABASE_URL ||
  'postgresql://streamsphere:streamsphere_dev@localhost:5444/streamsphere';

const QUEUE_KEY = 'streamsphere:jobs:transcode';
const DLQ_KEY = 'streamsphere:jobs:transcode:dlq';

const redis = new Redis(redisUrl);
const pool = new Pool({ connectionString: databaseUrl });

let running = true;

async function processLoop() {
  console.log('StreamSphere Transcode Worker connected to Redis queue.');
  while (running) {
    try {
      const item = await redis.brpop(QUEUE_KEY, 3);
      if (!item) continue;
      const payload = JSON.parse(item[1]);
      console.log(`Processing transcode job ${payload.jobId} (${payload.idempotencyKey})`);

      await pool.query(
        `UPDATE processing_jobs SET status = 'processing', updated_at = NOW() WHERE id = $1 AND status = 'queued'`,
        [payload.jobId]
      );

      try {
        const res = await fetch(`${mediaEngineUrl}/v1/process/transcode`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Internal-Token': internalToken,
          },
          body: JSON.stringify(payload),
        });

        if (!res.ok) {
          throw new Error(`Media engine returned HTTP ${res.status}`);
        }
      } catch (jobErr: any) {
        const errMsg = String(jobErr?.message || 'Unknown worker processing failure');
        const updated = await pool.query(
          `UPDATE processing_jobs
           SET attempts = attempts + 1,
               error_message = $2,
               status = CASE WHEN attempts + 1 >= max_attempts THEN 'dead_letter'::job_status ELSE 'failed'::job_status END,
               updated_at = NOW()
           WHERE id = $1
           RETURNING attempts, max_attempts, status`,
          [payload.jobId, errMsg]
        );
        const row = updated.rows[0];
        if (row && row.status === 'dead_letter') {
          await redis.lpush(DLQ_KEY, JSON.stringify({ ...payload, error: errMsg, failedAt: new Date().toISOString() }));
        }
        console.error(`Job ${payload.jobId} failed (${row?.status}): ${errMsg}`);
      }
    } catch (err: any) {
      console.error('Worker loop error:', err?.message || err);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

process.on('SIGINT', async () => {
  running = false;
  await redis.quit();
  await pool.end();
  process.exit(0);
});

processLoop();

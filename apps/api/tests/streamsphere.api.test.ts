import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import { app } from '../src/app';
import { pool } from '../src/db/pool';
import { redis } from '../src/services/integrations';
import { seedDatabase } from '../src/db/seed';
import { config } from '../src/config';

describe('StreamSphere API & Security Verification (Assessments 02, 03, 04, 07, 08, 12, 15)', () => {
  let viewerToken = '';
  let expiredToken = '';
  let adminToken = '';
  let supportToken = '';
  let meridianId = '';
  let glassHarborId = '';

  beforeAll(async () => {
    await seedDatabase();

    // Ensure deterministic clean active stream slots for repeated test runs
    await pool.query(
      `UPDATE playback_sessions SET active = FALSE, ended_reason = 'test_reset'
       WHERE user_id = (SELECT id FROM users WHERE email = 'viewer@streamsphere.local')`
    );

    const viewerLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@streamsphere.local', password: 'StreamPass2026!' });
    viewerToken = viewerLogin.body.accessToken;

    const expiredLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'expired@streamsphere.local', password: 'StreamPass2026!' });
    expiredToken = expiredLogin.body.accessToken;

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@streamsphere.local', password: 'StreamPass2026!' });
    adminToken = adminLogin.body.accessToken;

    const supportLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'support@streamsphere.local', password: 'StreamPass2026!' });
    supportToken = supportLogin.body.accessToken;

    const cat = await request(app).get('/api/v1/catalog');
    meridianId = cat.body.items.find((i: any) => i.slug === 'meridian-zero').id;
    glassHarborId = cat.body.items.find((i: any) => i.slug === 'glass-harbor').id;
  });

  afterAll(async () => {
    await pool.end();
    try { await redis.quit(); } catch {}
  });

  it('denies playback authorization to expired subscribers', async () => {
    const res = await request(app)
      .post('/api/v1/playback/authorize')
      .set('Authorization', `Bearer ${expiredToken}`)
      .send({
        contentId: meridianId,
        deviceFingerprint: 'test-expired-device',
        deviceName: 'Test Browser',
        platform: 'web',
      });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('SUBSCRIPTION_EXPIRED');
  });

  it('enforces plan tier boundaries (Standard user blocked from Ultra title)', async () => {
    const res = await request(app)
      .post('/api/v1/playback/authorize')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        contentId: glassHarborId,
        deviceFingerprint: 'test-tier-device',
        deviceName: 'Test Browser',
        platform: 'web',
      });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PLAN_UPGRADE_REQUIRED');
  });

  it('mints single-use signed playback URL, blocks token replay, and records watch history', async () => {
    const authRes = await request(app)
      .post('/api/v1/playback/authorize')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        contentId: meridianId,
        deviceFingerprint: 'replay-test-device-1',
        deviceName: 'Living Room TV',
        platform: 'tvos',
      });

    expect(authRes.status).toBe(200);
    expect(authRes.body.playbackToken).toBeTruthy();

    const manifestPath =
      new URL(authRes.body.streamManifestUrl).pathname +
      new URL(authRes.body.streamManifestUrl).search;

    const firstFetch = await request(app).get(manifestPath);
    expect(firstFetch.status).toBe(200);
    expect(firstFetch.text).toContain('#EXTM3U');

    const replayFetch = await request(app).get(manifestPath);
    expect(replayFetch.status).toBe(403);
    expect(replayFetch.body.error.code).toBe('TOKEN_REPLAY_DETECTED');

    const hb = await request(app)
      .post('/api/v1/playback/heartbeat')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        sessionId: authRes.body.sessionId,
        contentId: meridianId,
        positionSeconds: 950,
        durationSeconds: 6420,
      });
    expect(hb.status).toBe(200);
    expect(hb.body.positionSeconds).toBe(950);

    const hist = await request(app)
      .get('/api/v1/watch-history')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(hist.status).toBe(200);
    expect(hist.body.history.length).toBeGreaterThan(0);
  });

  it('enforces concurrent stream slot limits across devices', async () => {
    const dev2 = await request(app)
      .post('/api/v1/playback/authorize')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        contentId: meridianId,
        deviceFingerprint: 'concurrent-device-2',
        deviceName: 'iPad Pro',
        platform: 'ipados',
      });
    expect(dev2.status).toBe(200);

    const dev3 = await request(app)
      .post('/api/v1/playback/authorize')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        contentId: meridianId,
        deviceFingerprint: 'concurrent-device-3',
        deviceName: 'Pixel Phone',
        platform: 'android',
      });
    expect(dev3.status).toBe(429);
    expect(dev3.body.error.code).toBe('CONCURRENT_STREAM_LIMIT');
  });

  it('rejects invalid failed uploads and handles simulated storage outages', async () => {
    const invalidMime = await request(app)
      .post('/api/v1/admin/uploads')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contentId: meridianId,
        filename: 'payload.exe',
        mimeType: 'application/x-msdownload',
        fileSizeBytes: 1024,
      });
    expect(invalidMime.status).toBe(400);
    expect(invalidMime.body.error.code).toBe('INVALID_MEDIA_UPLOAD');

    await request(app)
      .post('/api/v1/ops/incidents/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ scenario: 'storage_outage_on' });

    const outageUpload = await request(app)
      .post('/api/v1/admin/uploads')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contentId: meridianId,
        filename: 'outage-test.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: 1024000,
      });
    expect(outageUpload.status).toBe(503);
    expect(outageUpload.body.error.code).toBe('OBJECT_STORAGE_UNAVAILABLE');

    await request(app)
      .post('/api/v1/ops/incidents/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ scenario: 'storage_outage_off' });
  });

  it('enforces RBAC on admin uploads, deduplicates jobs, and serves analytics & support APIs', async () => {
    const forbidden = await request(app)
      .post('/api/v1/admin/uploads')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        contentId: meridianId,
        filename: 'unauthorized.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: 1024000,
      });
    expect(forbidden.status).toBe(403);

    const supportRes = await request(app)
      .get('/api/v1/support/subscribers')
      .set('Authorization', `Bearer ${supportToken}`);
    expect(supportRes.status).toBe(200);
    expect(supportRes.body.subscribers.length).toBeGreaterThanOrEqual(6);

    const analyticsRes = await request(app)
      .get('/api/v1/admin/analytics')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.platform.total_users).toBeGreaterThanOrEqual(6);

    const idempotencyKey = `test-idem-${crypto.randomUUID()}`;
    const firstUpload = await request(app)
      .post('/api/v1/admin/uploads')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contentId: meridianId,
        filename: 'master-cut.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: 1024000,
        idempotencyKey,
      });
    expect([200, 202]).toContain(firstUpload.status);

    const duplicateUpload = await request(app)
      .post('/api/v1/admin/uploads')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contentId: meridianId,
        filename: 'master-cut.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: 1024000,
        idempotencyKey,
      });
    expect(duplicateUpload.status).toBe(200);
    expect(duplicateUpload.body.deduplicated).toBe(true);
  });

  it('verifies HMAC signatures on payment webhooks and deduplicates replays', async () => {
    const payload = JSON.stringify({
      eventId: `evt_${crypto.randomUUID()}`,
      type: 'invoice.paid',
      userId: '00000000-0000-0000-0000-000000000000',
      planId: 'standard',
    });
    const sig = crypto
      .createHmac('sha256', config.webhookSigningSecret)
      .update(payload)
      .digest('hex');

    const badSig = await request(app)
      .post('/api/v1/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-StreamSphere-Signature', 'invalid')
      .send(payload);
    expect(badSig.status).toBe(401);

    const okFirst = await request(app)
      .post('/api/v1/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-StreamSphere-Signature', `sha256=${sig}`)
      .send(payload);
    expect(okFirst.status).toBe(200);
    expect(okFirst.body.deduplicated).toBe(false);

    const okReplay = await request(app)
      .post('/api/v1/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-StreamSphere-Signature', `sha256=${sig}`)
      .send(payload);
    expect(okReplay.status).toBe(200);
    expect(okReplay.body.deduplicated).toBe(true);
  });
});

import Redis from 'ioredis';
import nodemailer from 'nodemailer';
import {
  S3Client,
  CreateBucketCommand,
  HeadBucketCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../config';

export const redis = new Redis(config.redisUrl, {
  maxRetriesPerRequest: 1,
  connectTimeout: 2000,
  lazyConnect: true,
});

redis.on('error', () => {
  // Handled gracefully when Redis is offline
});

export const s3Client = new S3Client({
  endpoint: config.s3Endpoint,
  region: config.s3Region,
  forcePathStyle: true,
  maxAttempts: 1,
  credentials: {
    accessKeyId: config.s3AccessKey,
    secretAccessKey: config.s3SecretKey,
  },
});

export async function ensureMediaBucketAndSignUpload(storageKey: string, contentType: string) {
  try {
    try {
      await s3Client.send(new HeadBucketCommand({ Bucket: config.s3Bucket }));
    } catch {
      await s3Client.send(new CreateBucketCommand({ Bucket: config.s3Bucket }));
    }
    const cmd = new PutObjectCommand({
      Bucket: config.s3Bucket,
      Key: storageKey,
      ContentType: contentType,
    });
    const presignedPutUrl = await getSignedUrl(s3Client, cmd, { expiresIn: 900 });
    return { s3Connected: true, presignedPutUrl };
  } catch {
    return { s3Connected: false, presignedPutUrl: null };
  }
}

export const TRANSCODE_QUEUE_KEY = 'streamsphere:jobs:transcode';

export async function enqueueTranscodeJob(payload: {
  jobId: string;
  assetId: string;
  contentId: string;
  storageKey: string;
  idempotencyKey: string;
}) {
  try {
    if (redis.status === 'wait') {
      await redis.connect();
    }
    await redis.lpush(TRANSCODE_QUEUE_KEY, JSON.stringify(payload));
    return { queued: true, transport: 'redis' };
  } catch {
    const resp = await fetch(`${config.mediaEngineUrl}/v1/process/transcode`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Token': config.internalServiceToken,
      },
      body: JSON.stringify(payload),
    });
    return { queued: false, transport: 'direct_http', ok: resp.ok };
  }
}

export async function sendTransactionalEmail(to: string, subject: string, text: string) {
  try {
    const transporter = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: false,
    });
    await transporter.sendMail({
      from: config.smtpFrom,
      to,
      subject,
      text,
    });
    return { delivered: true };
  } catch {
    return { delivered: false, reason: 'smtp_sandbox_offline' };
  }
}

import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.API_PORT || 4014),
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgresql://streamsphere:streamsphere_dev@localhost:5444/streamsphere',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6389',
  jwtAccessSecret:
    process.env.JWT_ACCESS_SECRET || 'change-me-access-secret-min-32-chars-local',
  jwtRefreshSecret:
    process.env.JWT_REFRESH_SECRET || 'change-me-refresh-secret-min-32-chars-local',
  playbackSigningSecret:
    process.env.PLAYBACK_SIGNING_SECRET || 'change-me-playback-hmac-secret-32-chars',
  webhookSigningSecret:
    process.env.WEBHOOK_SIGNING_SECRET || 'change-me-payment-webhook-hmac-secret',
  internalServiceToken:
    process.env.INTERNAL_SERVICE_TOKEN || 'change-me-internal-service-token',
  mediaEngineUrl: process.env.MEDIA_ENGINE_URL || 'http://localhost:8014',
  s3Endpoint: process.env.S3_ENDPOINT || 'http://localhost:9014',
  s3Region: process.env.S3_REGION || 'us-east-1',
  s3Bucket: process.env.S3_BUCKET || 'streamsphere-media',
  s3AccessKey: process.env.S3_ACCESS_KEY || 'streamsphere',
  s3SecretKey: process.env.S3_SECRET_KEY || 'streamsphere123',
  s3PublicCdnUrl:
    process.env.S3_PUBLIC_CDN_URL || 'http://localhost:4014/api/v1/cdn/stream',
  smtpHost: process.env.SMTP_HOST || 'localhost',
  smtpPort: Number(process.env.SMTP_PORT || 1027),
  smtpFrom: process.env.SMTP_FROM || 'noreply@streamsphere.local',
};

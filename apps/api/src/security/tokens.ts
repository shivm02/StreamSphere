import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config';

export type UserRole =
  | 'viewer'
  | 'content_editor'
  | 'media_ops'
  | 'subscription_support'
  | 'admin';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  fullName: string;
}

export interface SignedPlaybackClaims {
  jti: string;
  sessionId: string;
  userId: string;
  assetId: string;
  contentId: string;
  exp: number;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, config.jwtAccessSecret, { expiresIn: '30m' });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  return jwt.verify(token, config.jwtAccessSecret) as AccessTokenPayload;
}

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function createPlaybackSignature(claims: SignedPlaybackClaims): string {
  const encoded = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', config.playbackSigningSecret)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyPlaybackSignature(token: string): SignedPlaybackClaims {
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new Error('MALFORMED_PLAYBACK_TOKEN');
  }
  const [encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', config.playbackSigningSecret)
    .update(encoded)
    .digest('base64url');

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error('INVALID_PLAYBACK_SIGNATURE');
  }

  const claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedPlaybackClaims;
  if (claims.exp <= Math.floor(Date.now() / 1000)) {
    throw new Error('PLAYBACK_TOKEN_EXPIRED');
  }
  return claims;
}

export function verifyWebhookSignature(rawBody: string, signatureHeader: string | undefined): boolean {
  if (!signatureHeader) return false;
  const expected = crypto
    .createHmac('sha256', config.webhookSigningSecret)
    .update(rawBody)
    .digest('hex');
  const cleanProvided = signatureHeader.replace(/^sha256=/, '');
  const a = Buffer.from(cleanProvided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

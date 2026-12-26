import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';

export interface AuthSession {
  sessionId: string;
  userId: string;
  businessId: string;
  email: string;
  role: 'OWNER' | 'ADMIN' | 'OPERATOR';
  accessToken: string;
  refreshTokenHash: string;
  expiresAt: string;
  mfaVerified: boolean;
  createdAt: string;
}

// In-memory rate limiter per IP
interface RateLimitRecord {
  count: number;
  resetTime: number;
}
const ipRateLimits = new Map<string, RateLimitRecord>();

// In-memory active auth sessions (keyed by accessToken)
const activeSessions = new Map<string, AuthSession>();

// In-memory tracking of consumed refresh tokens for reuse attack detection
interface ConsumedTokenRecord {
  userId: string;
  consumedAt: number;
}
const consumedRefreshTokens = new Map<string, ConsumedTokenRecord>();

export class SecurityAndAuthService {
  /**
   * Rate limiting middleware with configurable limits per window.
   */
  public static rateLimiter(maxRequests: number = 100, windowMs: number = 15 * 60 * 1000) {
    return (req: Request, res: Response, next: NextFunction) => {
      const ip = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || '127.0.0.1';
      const now = Date.now();
      const client = ipRateLimits.get(ip);

      if (!client || now > client.resetTime) {
        ipRateLimits.set(ip, { count: 1, resetTime: now + windowMs });
        return next();
      }

      if (client.count >= maxRequests) {
        const retryAfterSeconds = Math.ceil((client.resetTime - now) / 1000);
        res.setHeader('Retry-After', retryAfterSeconds);
        return res.status(429).json({
          success: false,
          error: 'RATE_LIMIT_EXCEEDED: Too many requests. Please retry later.',
          retryAfterSeconds,
        });
      }

      client.count++;
      next();
    };
  }

  /**
   * Stricter rate limiter for sensitive endpoints (payment initiation, capture, webhooks).
   */
  public static sensitiveEndpointRateLimiter() {
    return this.rateLimiter(30, 60 * 1000); // 30 requests per minute
  }

  /**
   * Create a new session with access token and hashed refresh token.
   * Access token expiry: 15 minutes.
   */
  public static createSession(
    email: string,
    role: 'OWNER' | 'ADMIN' | 'OPERATOR' = 'OWNER',
    mfaVerified: boolean = true,
    businessId: string = 'biz_apex_solar_01',
    customExpiryMs: number = 15 * 60 * 1000
  ): { accessToken: string; refreshToken: string; expiresAt: string; sessionId: string } {
    const sessionId = `sess_${crypto.randomBytes(16).toString('hex')}`;
    const accessToken = `atk_${crypto.randomBytes(32).toString('hex')}`;
    const rawRefreshToken = `rtk_${crypto.randomBytes(48).toString('hex')}`;
    const refreshTokenHash = crypto.createHash('sha256').update(rawRefreshToken).digest('hex');
    const expiresAt = new Date(Date.now() + customExpiryMs).toISOString();

    const session: AuthSession = {
      sessionId,
      userId: `usr_${crypto.createHash('md5').update(email).digest('hex').substring(0, 8)}`,
      businessId,
      email,
      role,
      accessToken,
      refreshTokenHash,
      expiresAt,
      mfaVerified,
      createdAt: new Date().toISOString(),
    };

    activeSessions.set(accessToken, session);

    db.appendAuditEvent(
      businessId,
      'OWNER',
      'OWNER_AUTHENTICATION_SUCCESS',
      `Session established for ${email} [${role}]. MFA: ${mfaVerified}. Session ID: ${sessionId}`,
      undefined
    );

    return { accessToken, refreshToken: rawRefreshToken, expiresAt, sessionId };
  }

  /**
   * Rotate refresh token and issue new access token.
   * Enforces single-use refresh tokens with reuse invalidation attack detection.
   */
  public static rotateRefreshToken(
    rawRefreshToken: string
  ): { accessToken: string; refreshToken: string; expiresAt: string } {
    const hash = crypto.createHash('sha256').update(rawRefreshToken).digest('hex');

    // 1. Check if token was already consumed (Token Reuse Attack Detection)
    if (consumedRefreshTokens.has(hash)) {
      const consumed = consumedRefreshTokens.get(hash)!;
      // Invalidate ALL active sessions for this user due to detected token compromise
      let revokedCount = 0;
      for (const [key, sess] of activeSessions.entries()) {
        if (sess.userId === consumed.userId) {
          activeSessions.delete(key);
          revokedCount++;
        }
      }

      db.appendAuditEvent(
        'biz_apex_solar_01',
        'BACKEND_SERVER',
        'SECURITY_TOKEN_REUSE_DETECTED',
        `CRITICAL: Stolen or already-consumed refresh token was re-submitted for user ${consumed.userId}! Revoked ${revokedCount} active session(s).`
      );

      throw new Error(
        'REFRESH_TOKEN_REUSE_DETECTED: Stolen or already-consumed refresh token detected. All sessions for this account have been revoked for security.'
      );
    }

    // 2. Find active session matching this refresh token
    let foundSession: AuthSession | null = null;
    let oldTokenKey: string | null = null;

    for (const [key, sess] of activeSessions.entries()) {
      if (sess.refreshTokenHash === hash) {
        foundSession = sess;
        oldTokenKey = key;
        break;
      }
    }

    if (!foundSession || !oldTokenKey) {
      throw new Error('INVALID_REFRESH_TOKEN: Refresh token unrecognized or invalid.');
    }

    // Mark current refresh token as consumed
    consumedRefreshTokens.set(hash, {
      userId: foundSession.userId,
      consumedAt: Date.now(),
    });

    // Invalidate old access token
    activeSessions.delete(oldTokenKey);

    // Issue new pair (Single Use Rotation)
    return this.createSession(
      foundSession.email,
      foundSession.role,
      foundSession.mfaVerified,
      foundSession.businessId
    );
  }

  /**
   * Require valid owner authentication for privileged administrative actions.
   */
  public static requireOwnerAuth(req: Request, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      // In development / demo environment, allow explicit test bypass header if provided
      const devBypass = process.env.NODE_ENV !== 'production' && req.headers['x-dev-owner-bypass'] === 'true';
      if (devBypass) {
        (req as any).user = {
          userId: 'usr_owner_01',
          businessId: 'biz_apex_solar_01',
          email: 'owner@apexenergy.co.za',
          role: 'OWNER',
          mfaVerified: true,
        };
        return next();
      }
      return res.status(401).json({
        success: false,
        error: 'UNAUTHORIZED: Missing or malformed Bearer token. Owner authorization required.',
      });
    }

    const token = authHeader.split(' ')[1];
    const session = activeSessions.get(token);

    if (!session) {
      return res.status(401).json({
        success: false,
        error: 'SESSION_EXPIRED: Invalid or unknown access token. Please authenticate.',
      });
    }

    if (new Date(session.expiresAt).getTime() < Date.now()) {
      activeSessions.delete(token);
      return res.status(401).json({
        success: false,
        error: 'SESSION_EXPIRED: Access token has expired. Please refresh your session.',
      });
    }

    (req as any).user = session;
    next();
  }

  /**
   * Enforce cross-business isolation boundary (Tenant Isolation).
   */
  public static enforceBusinessBoundary(req: Request, targetBusinessId: string): boolean {
    const user = (req as any).user;
    if (!user) return false;
    return user.businessId === targetBusinessId;
  }

  /**
   * Get active session count (for security diagnostics).
   */
  public static getSessionDiagnostics() {
    return {
      activeSessionsCount: activeSessions.size,
      consumedTokensCount: consumedRefreshTokens.size,
      rateLimitedIpsCount: ipRateLimits.size,
    };
  }
}

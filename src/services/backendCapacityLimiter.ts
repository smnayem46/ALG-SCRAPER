import { Request, Response, NextFunction } from 'express';

export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
  name: string;
}

interface ClientRecord {
  timestamps: number[];
  lastSeen: number;
}

export class ProductionRateLimiter {
  private clients = new Map<string, ClientRecord>();
  private windowMs: number;
  private maxRequests: number;
  private name: string;
  private lastPruned = Date.now();

  constructor(config: RateLimitConfig) {
    this.windowMs = config.windowMs;
    this.maxRequests = config.maxRequests;
    this.name = config.name;

    // Prune stale records every 2 minutes
    setInterval(() => this.prune(), 120000).unref();
  }

  private prune() {
    const now = Date.now();
    const threshold = now - this.windowMs * 2;
    for (const [key, record] of this.clients.entries()) {
      if (record.lastSeen < threshold) {
        this.clients.delete(key);
      }
    }
    this.lastPruned = now;
  }

  public checkLimit(key: string): {
    allowed: boolean;
    remaining: number;
    resetTime: number;
    retryAfterSeconds: number;
    currentCount: number;
  } {
    const now = Date.now();
    const windowStart = now - this.windowMs;

    let record = this.clients.get(key);
    if (!record) {
      record = { timestamps: [], lastSeen: now };
      this.clients.set(key, record);
    }

    record.lastSeen = now;
    // Filter timestamps within current window
    record.timestamps = record.timestamps.filter((ts) => ts > windowStart);

    const currentCount = record.timestamps.length;
    const remaining = Math.max(0, this.maxRequests - currentCount);
    const oldestTimestamp = record.timestamps[0] || now;
    const resetTime = oldestTimestamp + this.windowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((resetTime - now) / 1000));

    if (currentCount >= this.maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        resetTime,
        retryAfterSeconds,
        currentCount,
      };
    }

    // Record this request
    record.timestamps.push(now);
    return {
      allowed: true,
      remaining: remaining - 1,
      resetTime,
      retryAfterSeconds: 0,
      currentCount: currentCount + 1,
    };
  }

  public getStats() {
    return {
      name: this.name,
      activeTrackedClients: this.clients.size,
      windowMs: this.windowMs,
      maxRequests: this.maxRequests,
    };
  }
}

// 1. Worker Fleet Rate Limiter: 600 requests / 60 seconds per worker
// Designed to easily handle multi-worker setups across multiple PCs (10 req/s per worker)
export const workerFleetLimiter = new ProductionRateLimiter({
  name: 'WorkerFleetLimiter',
  windowMs: 60 * 1000,
  maxRequests: 600,
});

// 2. General API Limiter: 400 requests / 60 seconds per client
export const generalApiLimiter = new ProductionRateLimiter({
  name: 'GeneralApiLimiter',
  windowMs: 60 * 1000,
  maxRequests: 400,
});

/**
 * Helper to extract unique client identity:
 * Prioritizes Worker ID so multiple workers behind the same router/NAT (same IP)
 * or across multiple PCs are tracked independently and never block each other.
 */
export function extractClientIdentifier(req: Request): string {
  // Check headers
  const headerWorkerId = req.headers['x-worker-id'] as string;
  if (headerWorkerId && headerWorkerId.trim()) {
    return `worker:${headerWorkerId.trim()}`;
  }

  // Check body for workerId
  if (req.body && typeof req.body.workerId === 'string' && req.body.workerId.trim()) {
    return `worker:${req.body.workerId.trim()}`;
  }

  // Check query param for workerId
  if (req.query && typeof req.query.workerId === 'string' && req.query.workerId.trim()) {
    return `worker:${req.query.workerId.trim()}`;
  }

  // Fall back to IP address
  const xForwardedFor = req.headers['x-forwarded-for'];
  if (xForwardedFor) {
    const ips = (Array.isArray(xForwardedFor) ? xForwardedFor[0] : xForwardedFor).split(',');
    return `ip:${ips[0].trim()}`;
  }

  return `ip:${req.ip || req.socket.remoteAddress || '127.0.0.1'}`;
}

/**
 * Express Middleware for Worker Endpoints
 */
export function workerRateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
  const clientId = extractClientIdentifier(req);
  const result = workerFleetLimiter.checkLimit(clientId);

  res.setHeader('X-RateLimit-Limit', '600');
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetTime / 1000)));

  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    return res.status(429).json({
      success: false,
      error: 'Rate limit exceeded. Too many requests from this worker/client.',
      retryAfter: result.retryAfterSeconds,
      clientId,
    });
  }

  next();
}

/**
 * Express Middleware for General API Endpoints
 */
export function generalRateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
  const clientId = extractClientIdentifier(req);
  const result = generalApiLimiter.checkLimit(clientId);

  res.setHeader('X-RateLimit-Limit', '400');
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetTime / 1000)));

  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    return res.status(429).json({
      success: false,
      error: 'Rate limit exceeded. Too many requests.',
      retryAfter: result.retryAfterSeconds,
      clientId,
    });
  }

  next();
}

/**
 * Track in-flight concurrent requests across the entire Node.js server
 */
let inFlightRequests = 0;
const MAX_SERVER_CONCURRENCY = 1500;

export function concurrencyMonitorMiddleware(req: Request, res: Response, next: NextFunction) {
  if (inFlightRequests >= MAX_SERVER_CONCURRENCY) {
    res.setHeader('Retry-After', '2');
    return res.status(429).json({
      success: false,
      error: 'Server is currently at maximum concurrency capacity. Please retry in 2 seconds.',
      retryAfter: 2,
    });
  }

  inFlightRequests++;
  res.on('finish', () => {
    inFlightRequests = Math.max(0, inFlightRequests - 1);
  });
  res.on('close', () => {
    inFlightRequests = Math.max(0, inFlightRequests - 1);
  });

  next();
}

export function getCurrentConcurrency(): number {
  return inFlightRequests;
}

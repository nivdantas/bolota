import cors from 'cors';
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import type { Store } from './database/databaseInit.js';
import { createChatRouter, type ChatRouterOptions } from './routes/api.js';
import { createStaffRouter } from './staff/routes.js';

interface AppOptions extends Omit<ChatRouterOptions, 'store'> {
  store: Store;
  jwtSecret: string;
  origins: string[];
  proxyHops?: number;
}

function rateLimit(limit: number, windowMs: number): RequestHandler {
  const buckets = new Map<string, { hits: number; expires: number }>();
  let nextSweep = 0;
  return (req, res, next) => {
    const now = Date.now();
    if (now >= nextSweep) {
      for (const [ip, bucket] of buckets) {
        if (bucket.expires <= now) buckets.delete(ip);
      }
      nextSweep = now + 60_000;
    }
    const key = req.ip ?? 'unknown';
    let bucket = buckets.get(key);
    if (!bucket || bucket.expires <= now) {
      if (!bucket && buckets.size >= 10_000) {
        res.set('Retry-After', '60').status(429).json({ error: 'Too many requests.', code: 'rate_limited' });
        return;
      }
      bucket = { hits: 0, expires: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.hits += 1;
    if (bucket.hits > limit) {
      res.set('Retry-After', String(Math.ceil((bucket.expires - now) / 1000)))
        .status(429).json({ error: 'Too many requests.', code: 'rate_limited' });
      return;
    }
    next();
  };
}

const errors: ErrorRequestHandler = (failure, _req, res, next) => {
  if (res.headersSent) return next(failure);
  if (failure.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body.', code: 'invalid_json' });
  }
  if (failure.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large.', code: 'body_too_large' });
  }
  if (failure.status >= 400 && failure.status < 500) {
    return res.status(failure.status).json({ error: 'Invalid request.', code: 'invalid_request' });
  }
  console.error('Bolota failed to complete a request.');
  return res.status(500).json({ error: 'The request could not be completed.', code: 'internal_error' });
};

export function createApp({ store, jwtSecret, origins, proxyHops = 0, ...chat }: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', proxyHops);
  const allowed = new Set(origins);
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'same-origin');
    const origin = req.get('origin');
    if (origin && !allowed.has(origin)) {
      res.status(403).json({ error: 'Origin not allowed.', code: 'origin_forbidden' });
      return;
    }
    next();
  });
  app.use(cors({ origin: (origin, callback) => callback(null, Boolean(origin && allowed.has(origin))) }));

  const chatLimit = rateLimit(36, 60_000);
  const loginLimit = rateLimit(8, 10 * 60_000);
  const staffLimit = rateLimit(120, 60_000);
  const json = express.json({ limit: '24kb' });
  const csvJson = express.json({ limit: '2mb' });

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.post('/api/staff/login', loginLimit);
  app.use('/api/staff', staffLimit);
  app.post('/api/staff/imports/preview', csvJson);
  app.use('/api/staff', json, createStaffRouter(store, { jwtSecret }));
  app.use('/api', chatLimit, json, createChatRouter({ store, ...chat }));
  app.use((_req, res) => res.status(404).json({ error: 'Not found.', code: 'not_found' }));
  app.use(errors);
  return app;
}

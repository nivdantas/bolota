import { randomBytes } from 'node:crypto';
import { createApp } from './app.js';
import { openStore } from './database/databaseInit.js';
import { createGeminiGenerator } from './services/geminiService.js';

function integer(raw: string | undefined, fallback: number, min: number, max: number, name: string) {
  const value = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  return value;
}

function start() {
  const production = process.env.NODE_ENV === 'production';
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const configuredSecret = process.env.JWT_SECRET?.trim();
  if (production && !apiKey) throw new Error('GEMINI_API_KEY is required in production.');
  if (production && (!configuredSecret || configuredSecret.length < 32)) {
    throw new Error('Set JWT_SECRET to at least 32 characters in production.');
  }
  const origins = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173').split(',').map(origin => origin.trim());
  if (origins.some(origin => {
    try { return !/^https?:/.test(origin) || new URL(origin).origin !== origin; } catch { return true; }
  })) {
    throw new Error('ALLOWED_ORIGINS must contain comma-separated HTTP or HTTPS origins without paths.');
  }
  const port = integer(process.env.PORT, 3000, 1, 65535, 'PORT');
  const proxyHops = integer(process.env.TRUST_PROXY_HOPS, 0, 0, 3, 'TRUST_PROXY_HOPS');
  const sessionHours = integer(process.env.CHAT_SESSION_HOURS, 24, 1, 168, 'CHAT_SESSION_HOURS');
  const store = openStore({ path: process.env.DATABASE_PATH || 'data/medication.db', csvPath: process.env.CSV_PATH || 'dados_produtos.csv' });
  store.prune();
  const retention = setInterval(() => {
    try { store.prune(); } catch { console.error('Bolota could not clean up expired records.'); }
  }, 60 * 60 * 1000);
  retention.unref();

  const app = createApp({
    store, origins, proxyHops, sessionHours,
    jwtSecret: configuredSecret || randomBytes(32).toString('hex'),
    generate: apiKey ? createGeminiGenerator(apiKey) : undefined,
    model: process.env.GEMINI_MODEL?.trim() || undefined,
  });
  const server = app.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Bolota API is running on port ${port}.`);
    if (!apiKey) console.log('Local mode is active. Catalogue, store information and staff tools are available.');
  });
  const stop = () => {
    clearInterval(retention);
    server.close(() => { store.close(); process.exit(0); });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

try {
  start();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Bolota could not start.');
  process.exitCode = 1;
}

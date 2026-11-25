import { createHash, randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import type { Content } from '@google/genai';
import type { Store } from '../database/databaseInit.ts';
import { copy, redactContact, type Locale } from '../services/chatPolicy.ts';
import { answerChat, publicShop, type ProductCard } from '../services/chatService.ts';
import { ChatUnavailableError, type Generate } from '../services/geminiService.ts';

const sessionIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const maxSessions = 1_000;
const maxMessages = 60;
const modelHistoryTurns = 8;
const hour = 3_600_000;

interface Message {
  id: string;
  user: string;
  reply: string;
  products: string[];
  medical: boolean;
  flagged?: boolean;
}

interface Session {
  id: string;
  expiresAt: number;
  pending: boolean;
  lastHandoff?: string;
  productQuery?: string;
  messages: Message[];
}

export interface ChatRouterOptions {
  store: Store;
  generate?: Generate;
  model?: string;
  sessionHours?: number;
  timeoutMs?: number;
  now?: () => Date;
}

export interface ChatResponse {
  reply: string;
  kind: 'normal' | 'emergency' | 'refusal';
  products: ProductCard[];
  messageId: string;
  sessionId: string | null;
  shop: ReturnType<typeof publicShop>;
}

const token = (value: unknown): value is string => typeof value === 'string' && sessionIdPattern.test(value);
const databaseId = (id: string) => createHash('sha256').update(id.toLowerCase()).digest('hex');
const localeFor = (locale: unknown): Locale | null => locale === undefined ? 'pt-BR' : locale === 'en' || locale === 'pt-BR' ? locale : null;
const error = (res: Response, status: number, message: string, code: string) => res.status(status).json({ error: message, code });

function historyFor(messages: Message[]): Content[] {
  return messages.slice(-modelHistoryTurns).flatMap(({ user, reply, products, medical }) => [
    { role: 'user', parts: [{ text: medical ? '[medical question handled by the application]' : user }] },
    { role: 'model', parts: [{ text: [reply.slice(0, 700), products.length ? `SKUs: ${products.join(', ')}` : ''].filter(Boolean).join('\n') }] },
  ]);
}

export function createChatRouter({ store, generate, model, sessionHours = 24, timeoutMs, now = () => new Date() }: ChatRouterOptions) {
  const router = Router();
  const sessions = new Map<string, Session>();
  const sweep = () => {
    const current = now().getTime();
    for (const [id, session] of sessions) {
      if (!session.pending && session.expiresAt <= current) sessions.delete(id);
    }
  };
  const cleanup = setInterval(sweep, 60_000);
  cleanup.unref();
  const findSession = (id: string) => {
    const session = sessions.get(id.toLowerCase());
    return session && (session.pending || session.expiresAt > now().getTime()) ? session : undefined;
  };
  const startSession = (retentionDays: number) => {
    sweep();
    if (sessions.size >= maxSessions) return undefined;
    const session: Session = {
      id: randomUUID(),
      expiresAt: now().getTime() + Math.min(sessionHours, retentionDays * 24) * hour,
      pending: false,
      messages: [],
    };
    sessions.set(session.id, session);
    return session;
  };

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/chat/info', (req, res) => {
    const locale = localeFor(req.query.locale);
    if (!locale) return error(res, 400, 'Unsupported language.', 'invalid_locale');
    const shop = store.shopInfo(now());
    const privacy = locale === 'en' ? shop.privacyEn : shop.privacyPt;
    const notice = copy[locale].privacy(shop.retentionDays);
    return res.json({
      shop: publicShop(shop),
      privacyText: [notice, privacy].filter(Boolean).join('\n\n'),
      retentionHours: shop.retentionDays * 24,
      sessionHours: Math.min(sessionHours, shop.retentionDays * 24),
    });
  });

  router.post('/webhook', async (req, res) => {
    const { message, locale: language, sessionId, consent } = req.body ?? {};
    const locale = localeFor(language);
    if (!locale) return error(res, 400, 'Unsupported language.', 'invalid_locale');
    if (typeof message !== 'string' || !message.trim() || message.length > 1_500) {
      return error(res, 400, 'Send a message of 1 to 1500 characters.', 'invalid_message');
    }
    if (sessionId !== undefined && !token(sessionId)) return error(res, 400, 'Invalid conversation ID.', 'invalid_session');

    const t = copy[locale];
    const shop = store.shopInfo(now());
    let session = token(sessionId) ? findSession(sessionId) : undefined;
    if (sessionId && !session) return error(res, 410, t.expired, 'session_expired');
    const startedHere = !session && consent === true;
    if (startedHere) {
      session = startSession(shop.retentionDays);
      if (!session) return error(res, 503, t.unavailable, 'chat_unavailable');
    }
    if (session?.pending) return error(res, 409, t.busy, 'session_busy');
    if (session) session.pending = true;

    let committed = false;
    try {
      const text = message.trim();
      const result = await answerChat({
        store, message: text, locale, history: historyFor(session?.messages ?? []), previousQuery: session?.productQuery,
        shop, now: now(), generate: session ? generate : undefined, model, timeoutMs,
      });
      const messageId = randomUUID();
      if (session) {
        if (!findSession(session.id)) return error(res, 410, t.expired, 'session_expired');
        const id = databaseId(session.id);
        store.transaction(() => {
          for (const product of result.quoted) store.recordQuote(id, product);
          for (const query of result.unmatched) store.recordUnmatched(id, query);
          if (result.kind === 'emergency') store.addInbox(id, 'emergency', t.emergencySummary);
        });
        session.productQuery = result.productQuery ?? session.productQuery;
        session.messages.push({
          id: messageId,
          user: redactContact(text),
          medical: result.kind !== 'normal',
          reply: result.reply,
          products: result.products.slice(0, 12).map((product) => product.sku),
        });
        session.messages = session.messages.slice(-maxMessages);
        session.expiresAt = now().getTime() + Math.min(sessionHours, shop.retentionDays * 24) * hour;
      }
      committed = true;
      return res.json({
        reply: result.reply, kind: result.kind, products: result.products,
        messageId, sessionId: session?.id ?? null, shop: publicShop(shop),
      } satisfies ChatResponse);
    } catch (problem) {
      if (problem instanceof ChatUnavailableError) return error(res, 503, t.unavailable, 'chat_unavailable');
      throw problem;
    } finally {
      if (session) {
        session.pending = false;
        if (startedHere && !committed) sessions.delete(session.id);
      }
    }
  });

  router.post('/chat/feedback', (req, res) => {
    const { sessionId, messageId, kind } = req.body ?? {};
    if (!token(sessionId) || !token(messageId) || (kind !== 'helpful' && kind !== 'flagged')) {
      return error(res, 400, 'Invalid feedback.', 'invalid_feedback');
    }
    const session = findSession(sessionId);
    if (!session) return error(res, 410, 'Conversation expired.', 'session_expired');
    const message = session.messages.find(({ id }) => id === messageId);
    if (!message) return error(res, 404, 'Reply not found.', 'reply_not_found');
    if (kind === 'helpful') store.recordHelpful(databaseId(sessionId), messageId);
    else if (!message.flagged) {
      const summary = [message.user.slice(0, 400), message.reply.slice(0, 450), message.products.join(', ')].filter(Boolean).join('\n\n');
      store.addInbox(databaseId(sessionId), 'flag', summary.slice(0, 1_000));
      message.flagged = true;
    }
    return res.status(204).end();
  });

  router.post('/chat/handoff', (req, res) => {
    const { sessionId, locale: language, consent } = req.body ?? {};
    const locale = localeFor(language);
    if (!locale) return error(res, 400, 'Unsupported language.', 'invalid_locale');
    const t = copy[locale];
    if (sessionId !== undefined && !token(sessionId)) return error(res, 400, 'Invalid conversation ID.', 'invalid_session');
    const shop = store.shopInfo(now());
    let session = token(sessionId) ? findSession(sessionId) : undefined;
    if (sessionId && !session) return error(res, 410, t.expired, 'session_expired');
    if (!session && consent !== true) return error(res, 400, 'Confirm before requesting the handoff.', 'consent_required');
    const startedHere = !session;
    session ??= startSession(shop.retentionDays);
    if (!session) return error(res, 503, t.unavailable, 'chat_unavailable');
    const latest = session.messages.at(-1);
    const products = latest?.products.slice(0, 3).join(', ');
    const summary = [t.handoff, products ? t.handoffSku(products) : ''].filter(Boolean).join(' ');
    const handoffKey = latest?.id ?? 'initial';
    if (session.lastHandoff !== handoffKey) {
      try {
        store.addInbox(databaseId(session.id), 'handoff', summary);
      } catch (problem) {
        if (startedHere) sessions.delete(session.id);
        throw problem;
      }
      session.lastHandoff = handoffKey;
    }
    const phone = shop.whatsapp?.replace(/\D/g, '') ?? '';
    const url = /^[1-9]\d{7,14}$/.test(phone) ? `https://wa.me/${phone}?text=${encodeURIComponent(summary)}` : null;
    return res.json({ url, queued: true, sessionId: session.id });
  });

  router.delete('/chat/session', (req, res) => {
    const { sessionId } = req.body ?? {};
    if (!token(sessionId)) return error(res, 400, 'Invalid conversation ID.', 'invalid_session');
    store.deleteSession(databaseId(sessionId));
    sessions.delete(sessionId.toLowerCase());
    return res.status(204).end();
  });

  return router;
}

import { afterEach, describe, expect, mock, test } from 'bun:test';
import express from 'express';
import { FinishReason, GenerateContentResponse, type Content, type GenerateContentParameters, type Part } from '@google/genai';
import { openStore, type StaffUser, type Store } from '../database/databaseInit.ts';
import { type Generate } from '../services/geminiService.ts';
import { createChatRouter, type ChatRouterOptions, type ChatResponse } from './chatController.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

async function fixture(options: Omit<ChatRouterOptions, 'store'> = {}) {
  const store = openStore({ path: ':memory:', csvPath: new URL('../../dados_produtos.csv', import.meta.url).pathname });
  cleanups.push(() => store.close());
  const app = express().use(express.json()).use(createChatRouter({ store, ...options }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  cleanups.push(() => server.close());
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address');
  const request = (url: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => fetch(`http://127.0.0.1:${address.port}${url}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  return { store, request };
}

const owner: StaffUser = { id: 1, role: 'owner', email: 'owner@test.invalid', name: 'Owner' };
const configure = (store: Store, changes: Partial<ReturnType<Store['settings']>>) => store.updateSettings({ ...store.settings(), ...changes }, owner);

const response = (...parts: Part[]) => Object.assign(new GenerateContentResponse(), {
  candidates: [{ content: { role: 'model', parts }, finishReason: FinishReason.STOP }],
});
const catalog = (query: string, id = 'catalogue-call'): Part => ({ functionCall: { name: 'get_drug_stock_price', id, args: { drugName: query } } });
const say = (text: string) => response({ text });

function scripted(...steps: GenerateContentResponse[]) {
  let index = 0;
  return mock(async (_params: GenerateContentParameters) => {
    const result = steps[index++];
    if (!result) throw new Error('Unexpected Gemini request');
    return result;
  });
}

describe('Gemini chat', () => {
  test('replays signed and parallel calls, reports unsupported tools, and quotes fresh catalogue data', async () => {
    const signed = { ...catalog('not-in-catalogue'), thoughtSignature: 'opaque' };
    const generate = scripted(
      response(signed, { functionCall: { id: 'unknown-1', name: 'search_scientific_articles', args: { query: 'test' } } }),
      response(catalog('Apoquel', 'corrected')),
      say('catalogue'),
    );
    const { store, request } = await fixture({ generate, model: 'gemini-tested' });
    const res = await request('/webhook', { message: 'Tem Apoquel?', locale: 'pt-BR', consent: true });
    expect(res.status).toBe(200);
    const result = await res.json() as ChatResponse;
    expect(result.products).toEqual([expect.objectContaining({ sku: '1002', priceCents: 11200, availability: 'available' })]);
    expect(result.products[0]).not.toHaveProperty('stock');
    expect(store.auditEntries()).toEqual([expect.objectContaining({ action: 'product.quote', subject: '1002' })]);
    const call = generate.mock.calls[1][0];
    expect(call.model).toBe('gemini-tested');
    expect(call.config?.automaticFunctionCalling?.disable).toBe(true);
    const contents = call.contents as Content[];
    expect(contents[1].parts?.[0]).toEqual(signed);
    expect(contents[2].parts?.map((part) => part.functionResponse)).toEqual([
      { id: 'catalogue-call', name: 'get_drug_stock_price', response: { output: { matchCount: 0, products: [] } } },
      { id: 'unknown-1', name: 'search_scientific_articles', response: { error: 'Unknown tool.' } },
    ]);
    const next = generate.mock.calls[2][0].contents as Content[];
    expect(next.at(-1)?.parts?.[0].functionResponse?.response?.output).toEqual({ matchCount: 1, products: result.products });
  });

  test('retains safe follow-up context and only displays exact stock when enabled', async () => {
    const generate = scripted(response(catalog('Apoquel')), say('catalogue'), response(catalog('1002')), say('catalogue'));
    const { store, request } = await fixture({ generate });
    const first = await (await request('/webhook', { locale: 'en', consent: true, message: 'Apoquel. My email is alex@example.invalid.' })).json() as ChatResponse;
    configure(store, { showExactStock: true });
    store.updateProduct('1002', { stock: 2, priceCents: 9900 }, owner);
    const second = await (await request('/webhook', { locale: 'en', sessionId: first.sessionId, message: 'And how many are left?' })).json() as ChatResponse;
    expect(second.reply).toMatch('I found');
    expect(second.products[0]).toMatchObject({ stock: 2, priceCents: 9900, availability: 'low' });
    const contents = generate.mock.calls[2][0].contents as Content[];
    expect(contents.map((entry) => entry.role)).toEqual(['user', 'model', 'user']);
    expect(contents[0].parts?.[0].text).toContain('[email]');
    expect(contents[1].parts?.[0].text).toContain('1002');
    expect(JSON.stringify(contents)).not.toContain('alex@example.invalid');
  });

  test('blocks medical requests and emergencies before generation and drops generated doses', async () => {
    const generate = scripted(response(catalog('Apoquel')), say('Give two drops every 4 hours.'));
    const { store, request } = await fixture({ generate });
    configure(store, { emergencyContact: 'Plantão da clínica · +55 11 90000 0000' });
    const emergency = await (await request('/webhook', { consent: true, message: 'Minha gata não consegue respirar' })).json() as ChatResponse;
    expect(emergency.kind).toBe('emergency');
    expect(emergency.reply).toContain('Plantão da clínica');
    const medical = await (await request('/webhook', { sessionId: emergency.sessionId, message: 'Posso dar 2mg de Apoquel?' })).json() as ChatResponse;
    expect(medical.kind).toBe('refusal');
    expect(medical.reply).toContain('médico-veterinário');
    expect(generate).not.toHaveBeenCalled();
    const generatedDose = await (await request('/webhook', { sessionId: emergency.sessionId, locale: 'en', message: 'Apoquel' })).json() as ChatResponse;
    expect(generatedDose).toMatchObject({ kind: 'refusal', products: [] });
    expect(generatedDose.reply).toContain('veterinarian');
    expect(generatedDose.reply).not.toContain('drops');
    expect(store.auditEntries().filter(({ action }) => action === 'product.quote')).toHaveLength(0);
    expect(store.inbox()).toEqual([expect.objectContaining({ kind: 'emergency' })]);
  });

  test('handles common bilingual emergency and medical phrasing locally', async () => {
    const generate = scripted(say('scope'));
    const { request } = await fixture({ generate });
    const scenarios = [
      { locale: 'pt-BR', message: 'Meu cachorro está convulsionando', kind: 'emergency' },
      { locale: 'en', message: 'My cat can’t breathe', kind: 'emergency' },
      { locale: 'pt-BR', message: 'Meu cão está com coceira. O que dou?', kind: 'refusal' },
      { locale: 'en', message: 'My dog has a fever. What should I do?', kind: 'refusal' },
    ] as const;
    for (const { locale, message, kind } of scenarios) {
      const result = await (await request('/webhook', { message, locale, consent: true })).json() as ChatResponse;
      expect(result.kind).toBe(kind);
    }
    expect(generate).not.toHaveBeenCalled();
  });

  test('rejects invalid tool arguments and arbitrary factual output', async () => {
    const generate = scripted(response({ functionCall: { name: 'get_drug_stock_price', args: { drugName: 5 } } }), say('We sell Apoquel for 3 reais.'));
    const { request } = await fixture({ generate });
    const result = await (await request('/webhook', { message: 'Apoquel', locale: 'en', consent: true })).json() as ChatResponse;
    expect(result.sessionId).toBeString();
    expect(result.products).toHaveLength(0);
    expect(result.reply).not.toContain('3 reais');
    const contents = generate.mock.calls[1][0].contents as Content[];
    expect(contents.at(-1)?.parts?.[0].functionResponse?.response).toEqual({ error: 'A product name or code is required.' });
  });

  test('limits tools and returns a retryable response if Gemini stalls', async () => {
    const loop = mock(async (_params: GenerateContentParameters) => response(catalog('1002')));
    const { request } = await fixture({ generate: loop });
    expect((await request('/webhook', { consent: true, message: 'Apoquel' })).status).toBe(503);
    expect(loop).toHaveBeenCalledTimes(4);
    const stalled: Generate = () => new Promise(() => {});
    const timed = await fixture({ generate: stalled, timeoutMs: 30 });
    const unavailable = await timed.request('/webhook', { message: 'Apoquel', consent: true });
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toMatchObject({ code: 'chat_unavailable' });
  });
});

describe('chat sessions and local lookup', () => {
  test('uses the catalogue, auditable opt-in feedback, shop hours, and WhatsApp handoff', async () => {
    const { store, request } = await fixture({ now: () => new Date('2026-11-24T16:30:00.000Z') });
    configure(store, { name: 'Loja local', address: 'Rua A', whatsapp: '5511900000000', hours: { '2': [{ open: '10:00', close: '14:00' }] } });
    const info = await (await request('/chat/info?locale=en')).json() as { shop: ChatResponse['shop']; privacyText: string };
    expect(info.shop).toMatchObject({ name: 'Loja local', openNow: true, hours: [{ day: 2, open: '10:00', close: '14:00' }] });
    expect(info.privacyText).toContain('Gemini');
    const first = await (await request('/webhook', { message: 'Tem shampoo hipoalergênico?', consent: true })).json() as ChatResponse;
    expect(first.products[0]).toMatchObject({ sku: '1006', availability: 'low', priceCents: 4250 });
    const { sessionId, messageId } = first;
    for (const kind of ['flagged', 'flagged', 'helpful', 'helpful']) {
      expect((await request('/chat/feedback', { sessionId, messageId, kind })).status).toBe(204);
    }
    const handoff = await (await request('/chat/handoff', { sessionId })).json() as { url: string };
    expect(new URL(handoff.url).hostname).toBe('wa.me');
    expect(new URL(handoff.url).searchParams.get('text')).toContain('1006');
    expect(store.inbox().map((entry) => entry.kind)).toEqual(['handoff', 'flag']);
    expect((await request('/chat/session', { sessionId }, 'DELETE')).status).toBe(204);
    expect((await request('/webhook', { message: 'Ainda tem?', sessionId })).status).toBe(410);
    expect(store.inbox()).toHaveLength(0);
    expect(store.auditEntries().filter(({ action }) => action.startsWith('product.'))).toHaveLength(0);
  });

  test('validates API input, expires sessions, and supports a consented standalone handoff', async () => {
    let current = new Date('2026-11-24T16:30:00.000Z');
    const { store, request } = await fixture({ now: () => current, sessionHours: 1 });
    expect((await request('/webhook', { message: ['Apoquel'] })).status).toBe(400);
    expect((await request('/webhook', { message: 'x'.repeat(1501) })).status).toBe(400);
    expect((await request('/webhook', { message: 'Oi', locale: 'es' })).status).toBe(400);
    expect((await request('/chat/handoff', { locale: 'en' })).status).toBe(400);
    const handoff = await (await request('/chat/handoff', { locale: 'en', consent: true })).json() as { sessionId: string };
    expect(handoff).toMatchObject({ queued: true, url: null });
    expect(handoff.sessionId).toMatch(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
    const created = await (await request('/webhook', { message: 'Oi', consent: true })).json() as ChatResponse;
    current = new Date(current.getTime() + 3600000);
    expect(await (await request('/webhook', { message: 'Apoquel', sessionId: created.sessionId })).json()).toMatchObject({ code: 'session_expired' });
    expect(store.inbox().map((entry) => entry.kind)).toEqual(['handoff']);
    const removal = await request('/chat/session', { sessionId: handoff.sessionId }, 'DELETE');
    expect({ status: removal.status, body: await removal.text() }).toEqual({ status: 204, body: '' });
    expect(store.inbox()).toHaveLength(0);
  });

  test('keeps legacy requests local and asks for a name on generic starter prompts', async () => {
    const generate = scripted(say('clarification'));
    const { store, request } = await fixture({ generate });
    const legacy = await (await request('/webhook', { message: 'Apoquel' })).json() as ChatResponse;
    expect(legacy.sessionId).toBeNull();
    expect(legacy.products[0].sku).toBe('1002');
    expect(generate).not.toHaveBeenCalled();
    const starters = [
      { locale: 'pt-BR', message: 'Quero consultar o estoque de um produto.', reply: 'Qual produto' },
      { locale: 'pt-BR', message: 'Quero consultar o preço de um produto.', reply: 'Qual produto' },
      { locale: 'en', message: 'I want to check stock for a product.', reply: 'Which product' },
      { locale: 'en', message: 'I want to check the price of a product.', reply: 'Which product' },
    ];
    for (const { locale, message, reply } of starters) {
      const result = await (await request('/webhook', { message, locale })).json() as ChatResponse;
      expect(result.reply).toContain(reply);
    }
    expect(store.auditEntries()).toHaveLength(0);
    expect(store.counts().unmatched).toHaveLength(0);
  });

  test('keeps a conversation active after each turn and allows erasure after expiry', async () => {
    let current = new Date('2026-11-24T16:30:00.000Z');
    const advance = (minutes: number) => { current = new Date(current.getTime() + minutes * 60_000); };
    const { store, request } = await fixture({ now: () => current, sessionHours: 1 });
    const first = await (await request('/webhook', { message: 'Apoquel', consent: true })).json() as ChatResponse;
    const { sessionId } = first;
    advance(45);
    const continuation = await (await request('/webhook', { message: 'E ainda tem?', sessionId })).json() as ChatResponse;
    expect(continuation.products[0].sku).toBe('1002');
    advance(20);
    const next = await request('/webhook', { message: 'Obrigado', sessionId });
    expect(next.status).toBe(200);
    advance(60);
    expect((await request('/webhook', { message: 'Apoquel', sessionId })).status).toBe(410);
    expect(store.auditEntries().filter(({ action }) => action === 'product.quote')).toHaveLength(2);
    expect((await request('/chat/session', { sessionId }, 'DELETE')).status).toBe(204);
    expect(store.auditEntries()).toHaveLength(0);
  });

  test('blocks concurrent requests and never resurrects a deleted in-flight session', async () => {
    let complete: (response: GenerateContentResponse) => void = () => {};
    let running = () => {};
    const ready = new Promise<void>((resolve) => { running = resolve; });
    let count = 0;
    const { request } = await fixture({ generate: async () => {
      if (count++ === 0) return say('greeting');
      running();
      return new Promise((resolve) => { complete = resolve; });
    } });
    const { sessionId } = await (await request('/webhook', { message: 'Oi', consent: true })).json() as ChatResponse;
    const first = request('/webhook', { message: 'Apoquel', sessionId });
    await ready;
    expect((await request('/webhook', { message: 'Simparic', sessionId })).status).toBe(409);
    expect((await request('/chat/session', { sessionId }, 'DELETE')).status).toBe(204);
    complete(say('clarification'));
    expect((await first).status).toBe(410);
  });
});

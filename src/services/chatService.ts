import type { Content } from '@google/genai';
import type { Product, Store } from '../database/databaseInit.ts';
import { asksMedicalAdvice, containsDose, copy, hasEmergency, normalized, redactContact, type Locale } from './chatPolicy.ts';
import { defaultModel, resolveWithGemini, type Generate, type ReplyIntent } from './geminiService.ts';

type ShopInfo = ReturnType<Store['shopInfo']>;

export interface ProductCard {
  sku: string;
  description: string;
  priceCents: number;
  availability: 'available' | 'low' | 'out';
  stock?: number;
  prescriptionRequired: boolean | null;
  checkedAt: string;
  alternatives?: ProductCard[];
}

export function publicShop(shop: ShopInfo) {
  return {
    name: shop.name,
    whatsapp: shop.whatsapp,
    emergencyReferral: shop.emergencyContact,
    address: shop.address,
    hours: Object.entries(shop.hours).flatMap(([day, slots]) => slots.map((slot) => ({ day: Number(day), ...slot }))),
    openNow: shop.openNow,
  };
}

function showShop(locale: Locale, shop: ShopInfo) {
  const t = copy[locale];
  const details = [shop.name, shop.address, shop.whatsapp ? `WhatsApp +${shop.whatsapp.replace(/\D/g, '')}` : ''].filter(Boolean);
  const hours = Object.entries(shop.hours).flatMap(([day, slots]) => {
    if (!slots.length) return [];
    return [`${t.dayNames[Number(day)]} · ${slots.map(({ open, close }) => `${open}–${close}`).join(', ')}`];
  });
  if (shop.openNow !== null) details.push(shop.openNow ? t.shopOpen : t.shopClosed);
  if (hours.length) details.push([t.shopHours, ...hours].join('\n'));
  if (shop.holidays.length) details.push(`${t.shopHoliday} · ${shop.holidays.join(', ')}`);
  return details.join('\n\n') || t.shopUnknown;
}

function productCard(product: Product, showExactStock: boolean, checkedAt: string): ProductCard {
  return {
    sku: product.sku,
    description: product.description,
    priceCents: product.priceCents,
    availability: product.stock === 0 ? 'out' : product.stock <= 5 ? 'low' : 'available',
    ...(showExactStock ? { stock: product.stock } : {}),
    prescriptionRequired: product.prescriptionRequired,
    checkedAt,
  };
}

interface Answer {
  reply: string;
  kind: 'normal' | 'emergency' | 'refusal';
  products: ProductCard[];
  quoted: Product[];
  unmatched: string[];
  productQuery?: string;
}

const plain = (reply: string, kind: Answer['kind'] = 'normal'): Answer => ({ reply, kind, products: [], quoted: [], unmatched: [] });

const localShop = /\b(?:horarios?|abre|abert[oa]|fechad[oa]|fecha|endereco|whatsapp|telefone|contato|falar com (?:a )?loja|hours|open|closed|close|address|contact|phone|location|speak (?:to|with) (?:the )?shop)\b/;
const localLookupWords = /\b(?:oi|ola|bolota|quero|consultar|buscar|preco|estoque|tem|quant[oa]s?|unidades?|custa|custam|de|do|da|dos|das|um|uma|o|a|os|as|voces?|vendem|disponive(?:l|is)|por favor|me diga|me fale|qual|valor|ainda|procuro|produto|restam|para|pra|nao|hi|hello|have|has|you|i want to|in|stock|is|are|how|much|many|does|do|cost|price|the|please|for|can|find|show|me|and|e|of|look up|check|product|availability|units?|left|still|there|not|one)\b/g;
const localVariant = /^(?:(?:e )?(?:o|a|um|uma) (?:de|para)\b|(?:and )?the one\b|(?:e |and )?\d+(?:[.,]\d+)?\s*(?:kg|g|ml|mg)\b)/;

function localResolve(message: string, previousQuery: string | undefined, lookup: (query: string) => object, shop: () => unknown): ReplyIntent {
  const text = normalized(message);
  const tidy = text.replace(/[^\p{L}\p{N} -]/gu, ' ').trim();
  if (/^(?:oi|ola|bom dia|boa tarde|boa noite|hi|hey|hello)(?: bolota)?$/.test(tidy)) return 'greeting';
  if (/^(?:obrigad[oa]|valeu|thanks|thank you)(?: bolota)?$/.test(tidy)) return 'thanks';
  if (localShop.test(tidy)) {
    shop();
    return 'shop';
  }
  let query = text.replace(localLookupWords, ' ').replace(/[?!;:]/g, ' ').trim().replace(/[.,]+$/, '').trim().replace(/\s+/g, ' ');
  if (!query) {
    const followUp = /\b(?:ainda|restam|quantas|how many|still|left)\b/.test(text);
    if (!previousQuery || !followUp) return 'clarification';
    query = previousQuery;
  } else if (previousQuery && localVariant.test(text)) {
    query = `${previousQuery} ${query}`;
  }
  lookup(query.slice(0, 160));
  return 'catalogue';
}

interface AnswerOptions {
  store: Store;
  message: string;
  locale: Locale;
  history: Content[];
  previousQuery?: string;
  shop: ShopInfo;
  now: Date;
  generate?: Generate;
  model?: string;
  timeoutMs?: number;
}

export async function answerChat({ store, message, locale, history, previousQuery, shop, now, generate, model = defaultModel, timeoutMs }: AnswerOptions): Promise<Answer> {
  const t = copy[locale];
  if (hasEmergency(message)) return plain([t.emergency, shop.emergencyContact].filter(Boolean).join(' '), 'emergency');
  if (asksMedicalAdvice(message) || containsDose(message)) return plain(t.refusal, 'refusal');

  const safeMessage = redactContact(message);
  const checkedAt = now.toISOString();
  const lookups = new Map<string, Product[]>();
  let consultedShop = false;
  const lookup = (query: string) => {
    const safeQuery = redactContact(query);
    const found = lookups.get(safeQuery) ?? (safeQuery.includes('[email]') || safeQuery.includes('[phone]') ? [] : store.searchProducts(safeQuery));
    lookups.set(safeQuery, found);
    const visible = found.slice(0, 12).map((product) => productCard(product, shop.showExactStock, checkedAt));
    return { matchCount: found.length, products: visible };
  };
  const getShop = () => {
    consultedShop = true;
    return publicShop(shop);
  };
  const intent = generate
    ? await resolveWithGemini({ generate, locale, model, timeoutMs, lookup, shop: getShop, contents: [...history, { role: 'user', parts: [{ text: safeMessage }] }] })
    : localResolve(safeMessage, previousQuery, lookup, getShop);

  if (intent === 'medical') return plain(t.refusal, 'refusal');
  if (intent === 'shop' && consultedShop) return plain(showShop(locale, shop));
  if (intent === 'catalogue' && lookups.size) {
    const latest = [...lookups].at(-1);
    const productQuery = latest?.[0];
    const results = [...new Map([...lookups.values()].flat().map((product) => [product.sku, product])).values()];
    const unmatched = results.length ? [] : [...lookups.keys()].filter((query) => !query.includes('[email]') && !query.includes('[phone]'));
    if (!results.length) return { ...plain(t.empty), unmatched, productQuery };

    const onlyProduct = results.length === 1 ? results[0] : undefined;
    const alternatives = onlyProduct?.stock === 0 ? store.alternatives(onlyProduct.sku) : [];
    const products = results.map((product) => productCard(product, shop.showExactStock, checkedAt));
    if (alternatives.length) products[0].alternatives = alternatives.map((product) => productCard(product, shop.showExactStock, checkedAt));
    const reply = onlyProduct?.stock === 0
      ? alternatives.length ? t.alternatives : t.stockOut
      : results.length > 1 ? t.multiple : t.found;
    return { reply, kind: 'normal', products, quoted: [...results, ...alternatives], unmatched, productQuery };
  }
  if (intent === 'greeting' || intent === 'thanks' || intent === 'clarification') return plain(t[intent]);
  return plain(t.scope);
}

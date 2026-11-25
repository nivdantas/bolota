export type Locale = 'pt-BR' | 'en';

const emergency = [
  /\b(?:emergencia|emergency|convuls\w*|seizures?|engasg\w*|chok\w*|inconsciente|unconscious|unresponsive|desmai\w*|collapsed|nao acorda)\b/,
  /\b(?:nao (?:consegue |esta )?respira\w*|respira com dificuldade|dificuldade (?:para|de) respirar|dificuldade respiratoria|falta de ar|sem respirar|breathing (?:difficulty|trouble)|(?:difficulty|trouble) breathing|(?:can['’]?t|cannot|not) breath(?:e|ing))\b/,
  /\b(?:hemorragia|sangra(?:ndo|mento) (?:muito|intenso|forte)|(?:heavy|severe|uncontrolled) bleeding|envenen\w*|intoxica\w*|poison\w*|(?:comeu|engoliu|ingeriu) (?:veneno|chumbinho)|atropel\w*|hit by (?:a )?car)\b/,
];

const clinical = [
  /\b(?:dos[ea]s?|dosagem|dosage|dosing|posologia|diagnos\w*|prescrev\w*|prescrib\w*|quant[oa]s? (?:gotas|comprimidos?|capsulas?|ml|mg|vezes))\b/,
  /\b(?:how (?:many (?:drops|pills|tablets|capsules|mg|ml|times)|much (?:should|do|can|to) (?:i |we |you )?(?:give|use|apply))|how (?:do i|to) (?:give|administer|apply)|(?:can|should) i (?:give|administer|apply))\b/,
  /\b(?:qual|que) (?:remedio|medicamento|antibiotico|tratamento) (?:devo|usar|dar|para|pra|contra)\b|\b(?:remedio|medicamento|antibiotico|tratamento) (?:pra|para|contra)\b/,
  /\b(?:what|which) (?:medicine|medication|drug|treatment) (?:should|can|would|to give)\b|\b(?:medicine|medication|drug|treatment) (?:for|against)\b/,
  /\b(?:o que (?:dou|dar|posso dar|fazer|pode ser|ele tem|ela tem)|(?:o )?que (?:eu )?(?:devo|posso|pode) (?:dar|usar|aplicar)|como (?:dou|dar|administro|administrar|aplico|aplicar|tratar|medicar)|(?:pode|posso|devo) (?:dar|usar|aplicar|administrar|misturar)|serve (?:pra|para|contra))\b/,
  /\b(?:what (?:should i do|can i give|could be wrong)|(?:am|is|are) (?:sick|vomiting|limping|coughing)|(?:has|have) (?:diarrhea|a fever|a rash|a cough|itchy skin)|(?:esta|ta|anda) (?:doente|vomitando|tossindo|mancando|com (?:dor|febre|diarreia|tosse|coceira|vomito|ferida|sintomas))|(?:que|what) (?:doenca|illness|disease|condition))\b/,
];

const dosePatterns = [
  /\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|g|ml|gotas?|drops?|comprimidos?|tablets?|capsulas?|capsules?)\s*(?:\/\s*(?:kg|dia|day)|por\s+(?:kg|quilo|dia)|per\s+(?:kg|day)|a\s+cada|every)\b/,
  /\b(?:a cada|every)\s+\d+\s*(?:horas?|hours?|h)\b|\b(?:duas|tres|once|twice|\d+)\s*(?:vezes )?(?:ao |por |per |a )(?:dia|day)\b/,
];

export const normalized = (text: string) => text.normalize('NFKD')
  .replace(/\p{M}/gu, '')
  .toLowerCase();

function matches(patterns: RegExp[], text: string) {
  const value = normalized(text);
  return patterns.some((pattern) => pattern.test(value));
}

export const hasEmergency = (text: string) => matches(emergency, text);
export const asksMedicalAdvice = (text: string) => matches(clinical, text);
export const containsDose = (text: string) => matches(dosePatterns, text);

export function redactContact(text: string) {
  return text
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[email]')
    .replace(/(?<!\w)(?:\+?\d[ ().-]*){9,15}\d(?!\w)/g, '[phone]');
}

export const copy = {
  'pt-BR': {
    greeting: 'Oi! Sou o Bolota, atendente virtual. Posso consultar produtos, preços, estoque e informações da loja.',
    thanks: 'Por nada! Se quiser consultar outro produto, é só me dizer o nome.',
    clarification: 'Qual produto você quer consultar? Pode mandar o nome ou o código.',
    scope: 'Posso ajudar com preços, estoque e informações da loja. Qual produto você procura?',
    refusal: 'Para saber o que seu pet tem, qual produto usar ou como administrar um medicamento, fale com um médico-veterinário.',
    emergency: 'Procure atendimento veterinário de urgência agora.',
    empty: 'Não encontrei esse produto no catálogo. Confira o nome ou fale com a equipe da loja.',
    found: 'Encontrei este produto no catálogo.',
    multiple: 'Encontrei estas opções. Qual delas você quer consultar?',
    stockOut: 'Este produto está esgotado. A equipe da loja pode ajudar com a disponibilidade.',
    alternatives: 'Este produto está esgotado. O catálogo tem opções com o mesmo princípio ativo, espécie e faixa de peso. Confirme qualquer substituição com um médico-veterinário.',
    shopUnknown: 'A loja ainda não informou esses dados.',
    shopHours: 'Horários da loja (horário de Brasília)',
    shopHoliday: 'Feriados sem atendimento',
    shopOpen: 'A loja está aberta agora.',
    shopClosed: 'A loja está fechada agora.',
    dayNames: ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'],
    privacy: (days: number) => `Quando o Gemini está habilitado, as mensagens são enviadas ao Google e podem ser processadas fora do Brasil. A loja guarda registros de atendimento por até ${days} dias. Evite compartilhar dados pessoais no chat.`,
    handoff: 'Olá! Gostaria de falar com a equipe da loja. Vim pelo Bolota.',
    handoffSku: (skus: string) => `Minha consulta foi sobre o catálogo (códigos ${skus}).`,
    emergencySummary: 'O atendimento orientou a buscar urgência veterinária.',
    unavailable: 'O chat está indisponível no momento. Tente novamente.',
    expired: 'Sua conversa expirou. Comece uma nova conversa.',
    busy: 'Aguarde a resposta do Bolota antes de enviar outra mensagem.',
  },
  en: {
    greeting: 'Hi! I’m Bolota, the virtual shop assistant. I can look up products, prices, stock, and shop information.',
    thanks: 'You’re welcome! Send me a product name if you’d like to look up anything else.',
    clarification: 'Which product are you looking for? Send its name or product code.',
    scope: 'I can help with prices, stock, and shop information. Which product are you looking for?',
    refusal: 'Ask a veterinarian for a diagnosis, help choosing a treatment, or instructions for giving a medicine to your pet.',
    emergency: 'Seek emergency veterinary care now.',
    empty: 'I couldn’t find that product in the catalogue. Check the name or ask the shop team.',
    found: 'I found this product in the catalogue.',
    multiple: 'I found these options. Which one are you looking for?',
    stockOut: 'This product is out of stock. The shop team can help with availability.',
    alternatives: 'This product is out of stock. The catalogue has options with the same active ingredient, species, and weight range. Check with a veterinarian before substituting.',
    shopUnknown: 'The shop hasn’t provided that information yet.',
    shopHours: 'Shop hours (Brasília time)',
    shopHoliday: 'Holiday closures',
    shopOpen: 'The shop is open now.',
    shopClosed: 'The shop is closed now.',
    dayNames: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    privacy: (days: number) => `When Gemini is enabled, messages are sent to Google and may be processed outside Brazil. The shop keeps service records for up to ${days} days. Avoid sharing personal information in chat.`,
    handoff: 'Hi! I’d like to speak with the shop team. Bolota sent me here.',
    handoffSku: (skus: string) => `I was looking up products (codes ${skus}).`,
    emergencySummary: 'The assistant directed the customer to seek emergency veterinary care.',
    unavailable: 'Chat is temporarily unavailable. Please try again.',
    expired: 'Your conversation expired. Start a new conversation.',
    busy: 'Wait for Bolota to reply before sending another message.',
  },
} as const;

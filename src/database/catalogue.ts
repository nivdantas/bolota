export interface ProductFields {
  description: string;
  priceCents: number;
  stock: number;
  category: string | null;
  species: string | null;
  weightRange: string | null;
  prescriptionRequired: boolean | null;
  activeIngredient: string | null;
}

export interface Product extends ProductFields {
  sku: string;
  updatedAt: string;
}

export type Metadata = Pick<ProductFields, "category" | "species" | "weightRange" | "prescriptionRequired" | "activeIngredient">;

export class InputError extends Error {
  constructor(readonly code: string, readonly status = 400) {
    super(code);
  }
}

export const MAX_CSV_BYTES = 500_000;
export const MAX_CSV_ROWS = 1_000;
const SKU = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InputError("invalid_input");
  return value as Record<string, unknown>;
}

export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string" || value.trim().length > max || /\u0000/.test(value)) {
    throw new InputError("invalid_input");
  }
  return value.trim();
}

function optionalText(value: unknown, max: number): string | null {
  return value === null ? null : cleanText(value, max) || null;
}

function integer(value: unknown, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) {
    throw new InputError("invalid_input");
  }
  return value;
}

export function productFields(value: unknown): ProductFields {
  const item = record(value);
  const description = cleanText(item.description, 240);
  if (!description || (item.prescriptionRequired !== null && typeof item.prescriptionRequired !== "boolean")) {
    throw new InputError("invalid_input");
  }
  return {
    description,
    priceCents: integer(item.priceCents, 100_000_000),
    stock: integer(item.stock, 10_000_000),
    category: optionalText(item.category, 100),
    species: optionalText(item.species, 100),
    weightRange: optionalText(item.weightRange, 100),
    prescriptionRequired: item.prescriptionRequired,
    activeIngredient: optionalText(item.activeIngredient, 100),
  };
}

export function catalogueKey(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function productSuggestions(description: string): Partial<Metadata> {
  const name = catalogueKey(description);
  const categoryLabels = [
    ["antibiotico", "Antibiótico"], ["dermatologico", "Dermatológico"],
    ["antipulgas", "Antipulgas"], ["shampoo", "Shampoo"], ["suplemento", "Suplemento"],
  ];
  const category = categoryLabels.find(([term]) => name.split(" ").includes(term))?.[1];
  const species = /\b(?:felinos?|gatos?)\b/.test(name) ? "Gatos" :
    /\b(?:caninos?|caes)\b/.test(name) ? "Cães" : undefined;
  const weightRange = description.match(/\b\d+(?:[,.]\d+)?\s*(?:-|–|a)\s*\d+(?:[,.]\d+)?\s*kg\b/i)?.[0];
  const ingredient = description.match(/(?:princípio ativo|active ingredient)\s*:\s*([^);\n]+)/iu)?.[1].trim();
  const prescription = /\b(?:com receita|exige receita|venda sob prescricao)\b/.test(name) ? true :
    /\bsem receita\b/.test(name) ? false : undefined;
  return { category, species, weightRange, activeIngredient: ingredient, prescriptionRequired: prescription };
}

export function decodeCsv(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function csvRows(source: string, separator: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let closed = false;
  const endField = () => {
    row.push(field);
    field = "";
    closed = false;
  };
  const endRow = () => {
    endField();
    if (row.some((cell) => cell.trim())) rows.push(row);
    if (rows.length > MAX_CSV_ROWS + 1) throw new InputError("csv_too_many_rows");
    row = [];
  };
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (quoted) {
      if (character !== '"') field += character;
      else if (source[index + 1] === '"') {
        field += '"';
        index++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (character === separator) {
      endField();
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && source[index + 1] === "\n") index++;
      endRow();
    } else if (closed) {
      if (character !== " " && character !== "\t") throw new InputError("invalid_csv");
    } else if (character === '"') {
      if (field.trim()) throw new InputError("invalid_csv");
      field = "";
      quoted = true;
    } else {
      field += character;
    }
  }
  if (quoted) throw new InputError("invalid_csv");
  endRow();
  return rows;
}

function parsePrice(value: string): number {
  const format = /^(?:(\d+)(?:\.(\d{1,2}))?|(\d+|\d{1,3}(?:\.\d{3})+),(\d{1,2}))$/;
  const match = cleanText(value, 20).match(format);
  if (!match) throw new InputError("invalid_csv_price");
  const whole = (match[1] ?? match[3]).replace(/\./g, "");
  return Number(whole) * 100 + Number((match[2] ?? match[4] ?? "").padEnd(2, "0"));
}

const csvColumns = {
  sku: ["id", "sku"],
  description: ["descricao", "description"],
  price: ["preco", "price"],
  stock: ["estoque", "stock"],
  category: ["categoria", "category"],
  species: ["especie", "species"],
  weightRange: ["faixa de peso", "weight range"],
  prescriptionRequired: ["receita obrigatoria", "prescription required"],
  activeIngredient: ["principio ativo", "active ingredient"],
};
type CsvColumn = keyof typeof csvColumns;

export type CsvProduct = Pick<Product, "sku" | "description" | "priceCents" | "stock"> & Partial<Metadata>;

function cellText(value: string): string {
  // A leading apostrophe is used on export to keep Excel from interpreting text as a formula.
  return value.replace(/^'(?=[=+@\-\t\r\n']+)/, "");
}

export function parseCatalogueCsv(csv: string): CsvProduct[] {
  if (Buffer.byteLength(csv) > MAX_CSV_BYTES) throw new InputError("csv_too_large");
  const source = csv.replace(/^\uFEFF/, "").trimStart();
  const firstLine = source.split(/[\r\n]/, 1)[0];
  const [header, ...rows] = csvRows(source, firstLine.includes(";") ? ";" : ",");
  if (!header || !rows.length) throw new InputError("invalid_csv");
  const names = header.map(catalogueKey);
  const positions = Object.fromEntries(
    Object.entries(csvColumns).map(([field, aliases]) => [field, names.findIndex((name) => aliases.includes(name))]),
  ) as Record<CsvColumn, number>;
  const ambiguous = Object.values(csvColumns).some((aliases) => names.filter((name) => aliases.includes(name)).length > 1);
  if (ambiguous || new Set(names).size !== names.length || [positions.sku, positions.description, positions.price, positions.stock].includes(-1)) {
    throw new InputError("invalid_csv_header");
  }
  const seen = new Set<string>();
  return rows.map((row) => {
    if (row.length !== header.length) throw new InputError("invalid_csv_row");
    const read = (column: CsvColumn) => row[positions[column]].trim();
    const sku = read("sku");
    const stock = read("stock");
    if (!SKU.test(sku) || seen.has(sku) || !/^\d+$/.test(stock)) throw new InputError("invalid_csv_row");
    seen.add(sku);
    const base = {
      description: cellText(read("description")),
      priceCents: parsePrice(read("price")),
      stock: Number(stock),
    };
    const metadata: Partial<Metadata> = {};
    for (const field of ["category", "species", "weightRange", "activeIngredient"] as const) {
      if (positions[field] !== -1) metadata[field] = cellText(read(field)) || null;
    }
    if (positions.prescriptionRequired !== -1) {
      const value = catalogueKey(read("prescriptionRequired"));
      if (!["", "sim", "nao", "yes", "no", "true", "false", "1", "0"].includes(value)) {
        throw new InputError("invalid_csv_row");
      }
      metadata.prescriptionRequired = value === "" ? null : ["sim", "yes", "true", "1"].includes(value);
    }
    productFields({ ...emptyMetadata, ...base, ...metadata });
    return { sku, ...base, ...metadata };
  });
}

export const emptyMetadata: Metadata = {
  category: null, species: null, weightRange: null, prescriptionRequired: null, activeIngredient: null,
};

function csvField(text: string): string {
  const safe = /^[=+@'\-\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function exportCatalogueCsv(products: Product[]): string {
  const heading = "id;descricao;preco;estoque;categoria;especie;faixa_de_peso;receita_obrigatoria;principio_ativo";
  const rows = products.map((product) => [
    product.sku,
    csvField(product.description),
    (product.priceCents / 100).toFixed(2).replace(".", ","),
    product.stock,
    csvField(product.category ?? ""),
    csvField(product.species ?? ""),
    csvField(product.weightRange ?? ""),
    product.prescriptionRequired === null ? "" : product.prescriptionRequired ? "sim" : "não",
    csvField(product.activeIngredient ?? ""),
  ].join(";"));
  return "\uFEFF" + [heading, ...rows].join("\r\n") + "\r\n";
}

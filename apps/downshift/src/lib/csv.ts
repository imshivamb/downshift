import { keywordsFor, type Product } from './shop';

/** RFC 4180-style CSV: quoted fields, doubled quotes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim()));
}

const quote = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export const CSV_COLUMNS = ['product', 'price', 'stock', 'fit', 'care', 'keywords'] as const;

/** "S:4; M:3; XL:0" (also accepts commas or spaces between pairs). */
export function parseStock(value: string): Record<string, number> {
  const stock: Record<string, number> = {};
  for (const part of value.split(/[;|]|,(?=\s*[^,\d])/)) {
    const m = /^\s*([^:=]+?)\s*[:=]\s*(\d+)\s*$/.exec(part);
    if (m) stock[m[1]!.trim()] = Number(m[2]);
  }
  return stock;
}

export const formatStock = (stock: Record<string, number>) =>
  Object.entries(stock)
    .map(([s, n]) => `${s}:${n}`)
    .join('; ');

export interface CsvImport {
  products: Product[];
  /** Human-readable problems, one per skipped row. */
  skipped: string[];
}

const SIZE_COLUMN = /^(xs|s|m|l|xl|xxl|free ?size)$/i;
const normalise = (h: string) => h.trim().toLowerCase();

/**
 * Catalog rows from a CSV. Needs a header with `product` (or `name`) and `price`. Stock
 * comes from a `stock` column ("S:4; M:3") or from one column per size (S, M, L, XL).
 */
export function catalogFromCsv(text: string): CsvImport {
  const [header, ...rows] = parseCsv(text);
  if (!header) return { products: [], skipped: ['The file is empty.'] };
  const cols = header.map(normalise);
  const at = (...names: string[]) => cols.findIndex((c) => names.includes(c));
  const iName = at('product', 'name', 'title');
  const iPrice = at('price', 'price (inr)', 'price_inr', 'mrp');
  if (iName < 0 || iPrice < 0) {
    return { products: [], skipped: ['The header needs a "product" and a "price" column.'] };
  }
  const iStock = at('stock', 'sizes', 'inventory');
  const iFit = at('fit', 'fit notes');
  const iCare = at('care', 'care notes');
  const iKeywords = at('keywords', 'tags');
  const sizeCols = cols
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => SIZE_COLUMN.test(c))
    .map(({ i }) => ({ size: header[i]!.trim(), i }));

  const products: Product[] = [];
  const skipped: string[] = [];
  rows.forEach((r, n) => {
    const line = n + 2;
    const name = r[iName]?.trim() ?? '';
    const price = Number((r[iPrice] ?? '').replace(/[^\d.]/g, ''));
    if (!name) return skipped.push(`Row ${line}: no product name.`);
    if (!Number.isFinite(price) || price <= 0) return skipped.push(`Row ${line}: no valid price.`);
    let stock: Record<string, number> = {};
    if (iStock >= 0) stock = parseStock(r[iStock] ?? '');
    for (const { size, i } of sizeCols) {
      const v = (r[i] ?? '').trim();
      if (v !== '' && /^\d+$/.test(v)) stock[size] = Number(v);
    }
    const keywords =
      iKeywords >= 0 && r[iKeywords]?.trim()
        ? r[iKeywords]!.split(/[;,]/)
            .map((k) => k.trim().toLowerCase())
            .filter(Boolean)
        : keywordsFor(name);
    products.push({
      name,
      priceInr: Math.round(price),
      stock,
      fit: iFit >= 0 ? (r[iFit]?.trim() ?? '') : '',
      care: iCare >= 0 ? (r[iCare]?.trim() ?? '') : '',
      keywords,
    });
  });
  return { products, skipped };
}

export function catalogToCsv(products: Product[]): string {
  const lines = [CSV_COLUMNS.join(',')];
  for (const p of products) {
    lines.push(
      [p.name, String(p.priceInr), formatStock(p.stock), p.fit, p.care, p.keywords.join('; ')]
        .map(quote)
        .join(','),
    );
  }
  return lines.join('\n') + '\n';
}

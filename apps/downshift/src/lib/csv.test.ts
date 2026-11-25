import { describe, expect, it } from 'vitest';
import { catalogFromCsv, catalogToCsv, parseCsv, parseStock } from './csv';
import { DEMO_SHOP } from './shop';

describe('csv', () => {
  it('parses quotes, doubled quotes, CRLF and a BOM', () => {
    expect(parseCsv('﻿a,"b, c","say ""hi"""\r\n1,2,3\n')).toEqual([
      ['a', 'b, c', 'say "hi"'],
      ['1', '2', '3'],
    ]);
  });

  it('parses stock in either separator style', () => {
    expect(parseStock('S:4; M:3; XL:0')).toEqual({ S: 4, M: 3, XL: 0 });
    expect(parseStock('S:4, M:3, Free size:12')).toEqual({ S: 4, M: 3, 'Free size': 12 });
  });

  it('round-trips the demo catalog', () => {
    const { products, skipped } = catalogFromCsv(catalogToCsv(DEMO_SHOP.catalog));
    expect(skipped).toEqual([]);
    expect(products).toEqual(DEMO_SHOP.catalog);
  });

  it('reads one column per size, makes keywords, and skips bad rows', () => {
    const csv =
      'Name,Price (INR),S,M,L\nRaw Silk Saree,"₹3,200",1,0,2\n,500,1,1,1\nTote,abc,1,1,1\n';
    const { products, skipped } = catalogFromCsv(csv);
    expect(products).toEqual([
      {
        name: 'Raw Silk Saree',
        priceInr: 3200,
        stock: { S: 1, M: 0, L: 2 },
        fit: '',
        care: '',
        keywords: ['raw', 'silk', 'saree'],
      },
    ]);
    expect(skipped).toEqual(['Row 3: no product name.', 'Row 4: no valid price.']);
  });

  it('explains a missing header', () => {
    expect(catalogFromCsv('item,cost\nx,1').skipped[0]).toMatch(/"product" and a "price"/);
  });
});

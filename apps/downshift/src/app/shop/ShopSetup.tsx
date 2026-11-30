import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { catalogFromCsv, catalogToCsv } from '@/lib/csv';
import {
  DEMO_SHOP,
  inr,
  keywordsFor,
  SIZES,
  type Measure,
  type Policies,
  type Product,
  type ShopProfile,
  type Tone,
} from '@/lib/shop';
import { resetShop, saveShop, useShop } from '@/lib/shop-store';

type Section = 'voice' | 'catalog' | 'sizes' | 'policies' | 'privacy';
const SECTIONS: { value: Section; label: string; hint: string }[] = [
  { value: 'voice', label: 'Shop and tone', hint: 'How replies sound' },
  { value: 'catalog', label: 'Catalog', hint: 'Products, prices, stock' },
  { value: 'sizes', label: 'Size chart', hint: 'For size questions' },
  { value: 'policies', label: 'Delivery and policies', hint: 'Shipping, returns, payment' },
  { value: 'privacy', label: 'Privacy', hint: 'What never leaves this laptop' },
];

/**
 * The shop brain. Every change saves to this browser right away and applies to the next
 * reply Downshift drafts.
 */
export function ShopSetup() {
  const stored = useShop();
  const [shop, setLocal] = useState<ShopProfile>(stored);
  const [section, setSection] = useState<Section>('voice');
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const update = (patch: Partial<ShopProfile>) => {
    const next = { ...shop, ...patch };
    setLocal(next);
    setSaved('saving');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void saveShop(next).then(() => setSaved('saved'));
    }, 400);
  };
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const reset = async () => {
    await resetShop();
    setLocal(structuredClone(DEMO_SHOP));
    toast('Shop reset to Studio Meera');
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-8 md:grid-cols-[220px_1fr] md:px-8 md:py-10">
        <nav aria-label="Shop sections" className="md:sticky md:top-0 md:self-start">
          <h1 className="text-2xl font-semibold tracking-[-0.025em]">Your shop</h1>
          <p className="mt-1 text-[0.82rem] text-muted-foreground" aria-live="polite">
            {saved === 'saving'
              ? 'Saving…'
              : saved === 'saved'
                ? 'Saved in this browser'
                : 'Replies are drafted from these details.'}
          </p>
          <ul className="mt-6 flex gap-1 overflow-x-auto md:flex-col">
            {SECTIONS.map((s) => (
              <li key={s.value}>
                <button
                  type="button"
                  onClick={() => setSection(s.value)}
                  aria-current={section === s.value ? 'page' : undefined}
                  className={cn(
                    'w-full rounded-lg px-3 py-2 text-left whitespace-nowrap outline-none transition-colors hover:bg-background focus-visible:ring-2 focus-visible:ring-ring/50',
                    section === s.value && 'bg-background ring-1 ring-border',
                  )}
                >
                  <span className="block text-[0.88rem] font-medium">{s.label}</span>
                  <span className="hidden text-[0.75rem] text-muted-foreground md:block">
                    {s.hint}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Button
            variant="ghost"
            size="sm"
            className="mt-6 hidden text-muted-foreground md:inline-flex"
            onClick={() => void reset()}
          >
            <RotateCcw /> Reset to demo shop
          </Button>
        </nav>

        <div className="min-w-0">
          {section === 'voice' && <VoiceSection shop={shop} update={update} />}
          {section === 'catalog' && <CatalogSection shop={shop} update={update} />}
          {section === 'sizes' && <SizeSection shop={shop} update={update} />}
          {section === 'policies' && <PolicySection shop={shop} update={update} />}
          {section === 'privacy' && <PrivacySection shop={shop} update={update} />}
          <Button
            variant="ghost"
            size="sm"
            className="mt-8 text-muted-foreground md:hidden"
            onClick={() => void reset()}
          >
            <RotateCcw /> Reset to demo shop
          </Button>
        </div>
      </div>
    </div>
  );
}

type SectionProps = { shop: ShopProfile; update: (patch: Partial<ShopProfile>) => void };

function Panel({
  title,
  intro,
  children,
  actions,
}: {
  title: string;
  intro: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl bg-background ring-1 ring-border">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b px-5 py-4 md:px-6">
        <div className="max-w-[60ch]">
          <h2 className="text-lg font-semibold tracking-[-0.015em]">{title}</h2>
          <p className="mt-0.5 text-[0.85rem] text-muted-foreground">{intro}</p>
        </div>
        {actions}
      </header>
      <div className="px-5 py-5 md:px-6">{children}</div>
    </section>
  );
}

function Field({
  label,
  hint,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  htmlFor: string;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-[0.85rem] font-medium">
        {label}
      </label>
      {children}
      {hint && <p className="text-[0.75rem] text-muted-foreground">{hint}</p>}
    </div>
  );
}

const TONES: { value: Tone; label: string; sample: string }[] = [
  {
    value: 'friendly',
    label: 'Friendly',
    sample:
      'Hi Priya! Yes, the Indigo Kurta is in stock in M. It’s a relaxed fit, so your usual size works.',
  },
  {
    value: 'formal',
    label: 'Formal',
    sample:
      'Hello Priya, the Indigo Block-Print Kurta is available in size M. It has a relaxed fit; we recommend your usual size.',
  },
  {
    value: 'short',
    label: 'Short',
    sample: 'Yes, M is in stock. Relaxed fit, take your usual size.',
  },
];

function VoiceSection({ shop, update }: SectionProps) {
  return (
    <Panel title="Shop and tone" intro="Your shop’s name and how its replies should sound.">
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Shop name" htmlFor="shop-name">
          <Input
            id="shop-name"
            value={shop.name}
            onChange={(e) => update({ name: e.target.value })}
          />
        </Field>
        <Field label="Sign-off" htmlFor="shop-signoff" hint="Ends every reply.">
          <Input
            id="shop-signoff"
            value={shop.signOff}
            onChange={(e) => update({ signOff: e.target.value })}
          />
        </Field>
        <div className="sm:col-span-2">
          <Field
            label="About the shop"
            htmlFor="shop-about"
            hint="One line, e.g. “a small clothing shop on Instagram”."
          >
            <Input
              id="shop-about"
              value={shop.about}
              onChange={(e) => update({ about: e.target.value })}
            />
          </Field>
        </div>
      </div>
      <fieldset className="mt-7">
        <legend className="text-[0.85rem] font-medium">Tone</legend>
        <div role="radiogroup" className="mt-2 grid gap-3 sm:grid-cols-3">
          {TONES.map((t) => {
            const on = shop.tone === t.value;
            return (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => update({ tone: t.value })}
                className={cn(
                  'flex flex-col items-start justify-start rounded-xl p-4 text-left ring-1 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                  on ? 'bg-indigo-soft ring-indigo/40' : 'ring-border hover:bg-canvas',
                )}
              >
                <span className={cn('text-[0.9rem] font-semibold', on && 'text-indigo')}>
                  {t.label}
                </span>
                <span className="mt-1.5 block text-[0.8rem] leading-relaxed text-ink/65">
                  “{t.sample}”
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>
    </Panel>
  );
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function CatalogSection({ shop, update }: SectionProps) {
  const file = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const setProduct = (i: number, patch: Partial<Product>) =>
    update({ catalog: shop.catalog.map((p, j) => (j === i ? { ...p, ...patch } : p)) });

  const importCsv = async (f: File) => {
    const { products, skipped } = catalogFromCsv(await f.text());
    if (!products.length) {
      toast(skipped[0] ?? 'No products found in that file.');
      return;
    }
    update({ catalog: products });
    toast(
      `Imported ${products.length} ${products.length === 1 ? 'product' : 'products'}` +
        (skipped.length ? `. Skipped ${skipped.length}: ${skipped[0]}` : '.'),
    );
  };

  return (
    <Panel
      title="Catalog"
      intro="Prices and stock replies can quote. Import a CSV with product, price and stock columns, or edit here."
      actions={
        <div className="flex flex-wrap gap-2">
          <input
            ref={file}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            aria-label="CSV file to import"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importCsv(f);
              e.target.value = '';
            }}
          />
          <Button size="sm" onClick={() => file.current?.click()}>
            <Upload /> Import CSV
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => download('catalog.csv', catalogToCsv(shop.catalog))}
          >
            <Download /> Export
          </Button>
        </div>
      }
    >
      <p className="mb-4 text-[0.78rem] text-muted-foreground">
        CSV columns: <code className="font-mono">product, price, stock, fit, care, keywords</code>.
        Stock looks like <code className="font-mono">S:4; M:3; XL:0</code>, or use one column per
        size.{' '}
        <button
          type="button"
          className="font-medium text-indigo underline-offset-2 hover:underline"
          onClick={() => download('catalog-template.csv', catalogToCsv(DEMO_SHOP.catalog))}
        >
          Download a template
        </button>
      </p>

      <ul className="divide-y rounded-xl ring-1 ring-border">
        {shop.catalog.map((p, i) => (
          <li key={i} className="px-3 py-3 sm:px-4">
            <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 sm:grid-cols-[minmax(0,1.4fr)_7rem_minmax(0,1.6fr)_auto]">
              <Input
                aria-label="Product name"
                value={p.name}
                onChange={(e) => setProduct(i, { name: e.target.value })}
                onBlur={() =>
                  !p.keywords.length && setProduct(i, { keywords: keywordsFor(p.name) })
                }
                className="border-transparent font-medium shadow-none hover:border-input focus-visible:border-ring"
              />
              <div className="relative">
                <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm text-muted-foreground">
                  ₹
                </span>
                <Input
                  aria-label={`Price of ${p.name}`}
                  inputMode="numeric"
                  value={String(p.priceInr)}
                  onChange={(e) =>
                    setProduct(i, { priceInr: Number(e.target.value.replace(/\D/g, '')) || 0 })
                  }
                  className="tabular pl-6"
                />
              </div>
              <div className="col-span-2 flex flex-wrap gap-1.5 sm:col-span-1">
                {Object.entries(p.stock).map(([size, n]) => (
                  <label
                    key={size}
                    className={cn(
                      'flex h-8 items-center gap-1 rounded-lg pl-2 text-[0.75rem] ring-1 ring-inset',
                      n > 0 ? 'ring-border' : 'bg-urgent-soft text-urgent ring-urgent/20',
                    )}
                  >
                    <span className="font-medium">{size}</span>
                    <input
                      aria-label={`${p.name} stock in ${size}`}
                      inputMode="numeric"
                      value={String(n)}
                      onChange={(e) =>
                        setProduct(i, {
                          stock: {
                            ...p.stock,
                            [size]: Number(e.target.value.replace(/\D/g, '')) || 0,
                          },
                        })
                      }
                      className="tabular h-full w-8 rounded-r-lg bg-transparent px-1 text-center outline-none focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-ring/50"
                    />
                  </label>
                ))}
              </div>
              <div className="col-start-2 row-start-1 flex items-center sm:col-start-auto sm:row-start-auto">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Details for ${p.name}`}
                  aria-expanded={open === i}
                  onClick={() => setOpen(open === i ? null : i)}
                >
                  <ChevronDown className={cn('transition-transform', open === i && 'rotate-180')} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${p.name}`}
                  onClick={() => update({ catalog: shop.catalog.filter((_, j) => j !== i) })}
                >
                  <Trash2 />
                </Button>
              </div>
            </div>
            {open === i && (
              <div className="mt-3 grid gap-4 border-t pt-4 sm:grid-cols-2">
                <Field label="Fit" htmlFor={`fit-${i}`}>
                  <Textarea
                    id={`fit-${i}`}
                    rows={3}
                    value={p.fit}
                    onChange={(e) => setProduct(i, { fit: e.target.value })}
                  />
                </Field>
                <Field label="Care" htmlFor={`care-${i}`}>
                  <Textarea
                    id={`care-${i}`}
                    rows={3}
                    value={p.care}
                    onChange={(e) => setProduct(i, { care: e.target.value })}
                  />
                </Field>
                <Field
                  label="Sizes"
                  htmlFor={`sizes-${i}`}
                  hint="Comma-separated, e.g. S, M, L, XL or Free size."
                >
                  <Input
                    id={`sizes-${i}`}
                    defaultValue={Object.keys(p.stock).join(', ')}
                    onBlur={(e) => {
                      const sizes = e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean);
                      setProduct(i, {
                        stock: Object.fromEntries(sizes.map((s) => [s, p.stock[s] ?? 0])),
                      });
                    }}
                  />
                </Field>
                <Field
                  label="Words customers use for it"
                  htmlFor={`kw-${i}`}
                  hint="How Downshift spots this product in a message."
                >
                  <Input
                    id={`kw-${i}`}
                    defaultValue={p.keywords.join(', ')}
                    onBlur={(e) =>
                      setProduct(i, {
                        keywords: e.target.value
                          .split(',')
                          .map((k) => k.trim().toLowerCase())
                          .filter(Boolean),
                      })
                    }
                  />
                </Field>
              </div>
            )}
          </li>
        ))}
        {shop.catalog.length === 0 && (
          <li className="px-4 py-8 text-center text-sm text-muted-foreground">
            No products yet. Import a CSV or add one.
          </li>
        )}
      </ul>
      <div className="mt-3 flex items-center justify-between">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            update({
              catalog: [
                ...shop.catalog,
                {
                  name: 'New product',
                  priceInr: 0,
                  stock: { S: 0, M: 0, L: 0 },
                  fit: '',
                  care: '',
                  keywords: [],
                },
              ],
            });
            setOpen(shop.catalog.length);
          }}
        >
          <Plus /> Add product
        </Button>
        <span className="tabular text-[0.75rem] text-muted-foreground">
          {shop.catalog.length} products, from{' '}
          {shop.catalog.length ? inr(Math.min(...shop.catalog.map((p) => p.priceInr))) : '₹0'}
        </span>
      </div>
    </Panel>
  );
}

const MEASURES: Measure[] = ['bust', 'waist', 'hip'];

function SizeSection({ shop, update }: SectionProps) {
  return (
    <Panel
      title="Size chart"
      intro="Body measurements in inches. Size questions are matched against this chart and current stock."
    >
      <div className="overflow-x-auto">
        <table className="w-full max-w-lg text-sm">
          <thead>
            <tr className="text-left text-[0.8rem] text-muted-foreground">
              <th className="pb-2 font-medium">Size</th>
              {MEASURES.map((m) => (
                <th key={m} className="pb-2 font-medium capitalize">
                  {m}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SIZES.map((s) => (
              <tr key={s}>
                <th scope="row" className="py-1 pr-3 text-left font-semibold">
                  {s}
                </th>
                {MEASURES.map((m) => (
                  <td key={m} className="py-1 pr-3">
                    <Input
                      aria-label={`${s} ${m} in inches`}
                      inputMode="decimal"
                      value={String(shop.sizeChart[s][m])}
                      onChange={(e) =>
                        update({
                          sizeChart: {
                            ...shop.sizeChart,
                            [s]: {
                              ...shop.sizeChart[s],
                              [m]: Number(e.target.value.replace(/[^\d.]/g, '')) || 0,
                            },
                          },
                        })
                      }
                      className="tabular w-20"
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

const POLICY_FIELDS: { key: keyof Policies; label: string; hint: string }[] = [
  {
    key: 'shipping',
    label: 'Dispatch and shipping charges',
    hint: 'Delivery times are set above.',
  },
  {
    key: 'payment',
    label: 'Payment',
    hint: 'Methods you accept, and any cash-on-delivery charge.',
  },
  {
    key: 'returns',
    label: 'Returns and exchanges',
    hint: 'Replies never approve refunds; they say it will be reviewed.',
  },
  { key: 'damaged', label: 'Damaged or wrong items', hint: '' },
  { key: 'orders', label: 'Order changes', hint: '' },
  {
    key: 'contact',
    label: 'Contact',
    hint: 'Say what you don’t offer too, e.g. “There is no phone line.”',
  },
];

const cities = (s: string) =>
  s
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);

function PrivacySection({ shop, update }: SectionProps) {
  const on = shop.keepPersonalOnDevice ?? true;
  return (
    <Panel
      title="Privacy"
      intro="Customer messages are stored only in this browser. Most replies are written here too; these rules decide what the cloud may never see."
    >
      <label className="flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          className="mt-1 size-4 accent-indigo"
          checked={on}
          onChange={(e) => update({ keepPersonalOnDevice: e.target.checked })}
        />
        <span>
          <span className="block text-[0.9rem] font-medium">
            Keep messages with personal details on this laptop
          </span>
          <span className="mt-0.5 block text-[0.8rem] leading-relaxed text-muted-foreground">
            A message with a phone number, email address or postal address is answered by Gemini
            Nano only, and is never sent to the cloud, even for a spot-check. Without Gemini Nano,
            those messages are left for you to answer.
          </span>
        </span>
      </label>
      <ul className="mt-5 space-y-1.5 border-t pt-4 text-[0.8rem] text-ink/70">
        <li>
          Messages and replies are saved only in this browser. Your Firebase project gets anonymous
          counts, never message text.
        </li>
        <li>
          Cloud replies and spot-checks send the message and your shop details to Gemini through
          Firebase AI Logic.
        </li>
      </ul>
    </Panel>
  );
}

function PolicySection({ shop, update }: SectionProps) {
  const setPolicy = (key: keyof Policies, value: string) =>
    update({ policies: { ...shop.policies, [key]: value } });
  return (
    <Panel
      title="Delivery and policies"
      intro="Written the way you’d tell a customer. Replies quote these instead of saying “we’ll check”."
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Metro delivery, business days" htmlFor="days-metro" hint="A range, like 3-5.">
          <Input
            id="days-metro"
            value={shop.deliveryDays.metro}
            onChange={(e) =>
              update({ deliveryDays: { ...shop.deliveryDays, metro: e.target.value } })
            }
          />
        </Field>
        <Field
          label="Everywhere else, business days"
          htmlFor="days-other"
          hint="A range, like 5-7."
        >
          <Input
            id="days-other"
            value={shop.deliveryDays.other}
            onChange={(e) =>
              update({ deliveryDays: { ...shop.deliveryDays, other: e.target.value } })
            }
          />
        </Field>
        <div className="sm:col-span-2">
          <Field
            label="Metro cities"
            htmlFor="metros"
            hint="Comma-separated. A customer naming one of these gets the metro time."
          >
            <Textarea
              id="metros"
              rows={2}
              defaultValue={shop.metroCities.join(', ')}
              onBlur={(e) => update({ metroCities: cities(e.target.value) })}
            />
          </Field>
        </div>
        {POLICY_FIELDS.map((f) => (
          <div key={f.key} className="sm:col-span-2">
            <Field
              label={f.label}
              htmlFor={`policy-${f.key}`}
              {...(f.hint ? { hint: f.hint } : {})}
            >
              <Textarea
                id={`policy-${f.key}`}
                rows={2}
                value={shop.policies[f.key]}
                onChange={(e) => setPolicy(f.key, e.target.value)}
              />
            </Field>
          </div>
        ))}
      </div>
    </Panel>
  );
}

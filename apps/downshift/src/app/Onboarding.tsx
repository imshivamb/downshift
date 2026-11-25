import { useState } from 'react';
import { motion } from 'motion/react';
import { Check, ChevronDown, Cloud, Laptop, Loader2, Store } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { DEMO_MESSAGES } from '@/lib/demo-messages';
import type { Runtime } from '@/lib/downshift';
import { formatSeconds } from '@/lib/labels';
import { chromeVersion, downloadModel } from '@/lib/model';
import { finishOnboarding } from '@/lib/shop-store';
import { navigate, useApp, type ModelState } from '@/lib/store';
import { ChannelIcon } from './inbox/ChannelIcon';
import { Wordmark } from './Logo';

const EASE = [0.2, 0.8, 0.2, 1] as const;

/** First visit: check Gemini Nano, warm it, and get to the inbox in one click. */
export function Onboarding({ runtime, onDone }: { runtime: Runtime; onDone: () => void }) {
  const model = useApp((s) => s.model);

  const finish = async (view: 'inbox' | 'shop') => {
    await finishOnboarding();
    navigate(view);
    onDone();
  };

  return (
    <div className="min-h-svh overflow-y-auto bg-canvas">
      <div className="mx-auto grid min-h-svh max-w-6xl items-center gap-12 px-6 py-10 md:px-10 lg:grid-cols-[1fr_minmax(0,460px)] lg:gap-16">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: EASE }}
          className="max-w-xl"
        >
          <Wordmark />
          <h1 className="mt-10 text-[2.6rem] leading-[1.05] font-semibold tracking-[-0.035em] text-balance text-ink sm:text-[3.25rem]">
            Answer every customer from your own laptop.
          </h1>
          <p className="mt-5 max-w-[52ch] text-[1.05rem] leading-relaxed text-ink/70">
            Downshift drafts replies to your DMs from your catalog and policies. Most are written by
            Gemini Nano right here, free and private. Only the hard ones, like refunds and angry
            customers, go to the cloud.
          </p>

          <ModelCard model={model} runtime={runtime} />

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Button
              size="lg"
              className="h-11 px-5 text-[0.95rem]"
              onClick={() => void finish('inbox')}
            >
              Use demo shop
            </Button>
            <Button
              size="lg"
              variant="ghost"
              className="h-11 px-4 text-[0.95rem]"
              onClick={() => void finish('shop')}
            >
              <Store /> Set up my own shop
            </Button>
          </div>
          <p className="mt-3 text-[0.8rem] text-muted-foreground">
            The demo shop is Studio Meera, a small clothing label on Instagram. You can edit
            everything later. Customer messages stay in this browser.
          </p>
        </motion.div>

        <Preview />
      </div>
    </div>
  );
}

function ModelCard({ model, runtime }: { model: ModelState; runtime: Runtime }) {
  const download = () =>
    downloadModel(runtime).catch((e: unknown) =>
      toast(`Download didn’t start: ${e instanceof Error ? e.message : String(e)}`),
    );

  const status = (() => {
    switch (model.state) {
      case 'checking':
        return {
          tone: 'pending' as const,
          title: 'Checking this browser for Gemini Nano…',
          body: null,
        };
      case 'warming':
        return {
          tone: 'pending' as const,
          title: 'Gemini Nano found. Warming it up…',
          body: 'Loading the model now so your first reply is quick.',
        };
      case 'ready':
        return {
          tone: 'device' as const,
          title: 'Gemini Nano is ready on this laptop',
          body: `Most replies will be written here, with no cloud cost${
            model.warmMs !== null ? `. Warmed up in ${formatSeconds(model.warmMs)}.` : '.'
          }`,
        };
      case 'downloadable':
        return {
          tone: 'pending' as const,
          title: 'Gemini Nano needs a one-time download',
          body: 'Chrome downloads it once and keeps it on this laptop. It needs about 22 GB of free disk. You can start with the demo now; the download keeps going.',
        };
      case 'downloading':
        return {
          tone: 'pending' as const,
          title: 'Downloading Gemini Nano',
          body: 'You can open the inbox now. Replies use the cloud until the download finishes.',
        };
      case 'unsupported':
        return {
          tone: 'cloud' as const,
          title: 'This browser can’t run Gemini Nano',
          body: 'Downshift will write every reply in the cloud instead. Everything works; replies just aren’t free or available offline.',
        };
    }
  })();

  const icon =
    status.tone === 'device' ? (
      <Check className="size-4" />
    ) : status.tone === 'cloud' ? (
      <Cloud className="size-4" />
    ) : model.state === 'downloadable' ? (
      <Laptop className="size-4" />
    ) : (
      <Loader2 className="size-4 animate-spin" />
    );

  return (
    <motion.section
      layout
      aria-live="polite"
      transition={{ duration: 0.3, ease: EASE }}
      className="mt-9 rounded-2xl bg-background p-4 ring-1 ring-border sm:p-5"
    >
      <div className="flex gap-3.5">
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-xl',
            status.tone === 'device' && 'bg-device-soft text-device',
            status.tone === 'cloud' && 'bg-cloud-soft text-cloud',
            status.tone === 'pending' && 'bg-indigo-soft text-indigo',
          )}
        >
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold tracking-[-0.01em]">{status.title}</p>
          {status.body && (
            <p className="mt-1 text-[0.85rem] leading-relaxed text-ink/65">{status.body}</p>
          )}

          {model.state === 'downloadable' && (
            <Button size="sm" variant="outline" className="mt-3" onClick={() => void download()}>
              Download Gemini Nano
            </Button>
          )}
          {model.state === 'downloading' && (
            <div className="mt-3 flex items-center gap-3">
              <Progress value={(model.progress ?? 0) * 100} className="h-1.5 flex-1" />
              <span className="tabular w-10 text-right text-[0.8rem] text-muted-foreground">
                {model.progress === null ? '…' : `${Math.round(model.progress * 100)}%`}
              </span>
            </div>
          )}
          {model.state === 'unsupported' && <EnableHelp detail={model.detail} />}
        </div>
      </div>
    </motion.section>
  );
}

function EnableHelp({ detail }: { detail: string }) {
  const [open, setOpen] = useState(false);
  const v = chromeVersion();
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex items-center gap-1 rounded text-[0.8rem] font-medium text-indigo outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
        How to turn on Gemini Nano
      </button>
      {open && (
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[0.8rem] leading-relaxed text-ink/70">
          {detail && <li className="list-none -ml-5 pb-1 text-ink/60">{detail}</li>}
          <li>Use desktop Chrome 139 or later{v ? ` (this is Chrome ${v})` : ''}.</li>
          <li>
            Open{' '}
            <code className="font-mono text-[0.75rem]">
              chrome://flags/#prompt-api-for-gemini-nano-multimodal-input
            </code>
            , set it to Enabled, and relaunch.
          </li>
          <li>
            Check <code className="font-mono text-[0.75rem]">chrome://on-device-internals</code>{' '}
            shows the model, with about 22 GB of free disk.
          </li>
          <li>Reload this page.</li>
        </ol>
      )}
    </div>
  );
}

/** What the inbox does, with three real demo messages. */
function Preview() {
  const rows = [
    { m: DEMO_MESSAGES[0]!, side: 'device' as const, label: 'free' },
    { m: DEMO_MESSAGES[1]!, side: 'device' as const, label: 'free' },
    { m: DEMO_MESSAGES[2]!, side: 'cloud' as const, label: 'refund request' },
  ];
  return (
    <motion.div
      aria-hidden="true"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6, delay: 0.15, ease: EASE }}
      className="hidden overflow-hidden rounded-3xl bg-background ring-1 ring-border shadow-[0_30px_60px_-30px_rgb(43_58_143/0.35)] lg:block"
    >
      <div className="border-b px-5 py-3 text-[0.8rem] font-medium text-muted-foreground">
        Studio Meera’s inbox
      </div>
      <ul>
        {rows.map(({ m, side, label }, i) => (
          <motion.li
            key={m.id}
            initial={{ opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.45, delay: 0.35 + i * 0.18, ease: EASE }}
            className="border-b px-5 py-4 last:border-b-0"
          >
            <div className="flex items-center gap-2 text-[0.85rem]">
              <ChannelIcon channel={m.channel} className="text-ink/60" />
              <span className="font-semibold">{m.customer}</span>
            </div>
            <p className="mt-1 line-clamp-2 text-[0.82rem] leading-snug text-ink/65">{m.text}</p>
            <span
              className={cn(
                'mt-2.5 inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium ring-1 ring-inset',
                side === 'device'
                  ? 'bg-device-soft text-device ring-device/15'
                  : 'bg-cloud-soft text-cloud ring-cloud/20',
              )}
            >
              {side === 'device' ? <Laptop className="size-3.5" /> : <Cloud className="size-3.5" />}
              {side === 'device' ? 'On-device' : 'Cloud'}
              <span className="opacity-50">·</span>
              {label}
            </span>
          </motion.li>
        ))}
      </ul>
    </motion.div>
  );
}

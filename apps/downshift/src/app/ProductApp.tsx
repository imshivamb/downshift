import { useEffect, useState } from 'react';
import { Cloud, Laptop, Loader2, WifiOff } from 'lucide-react';
import { cn } from 'cn';
import { Toaster } from '@/components/ui/sonner';
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from '@/components/ui/tooltip';
import { getRuntime, type Runtime } from '@/lib/downshift';
import { getFirebase } from '@/lib/firebase';
import { startInbox } from '@/lib/inbox';
import { initModel } from '@/lib/model';
import { freshenDemoClock } from '@/lib/stream';
import { startTuning } from '@/lib/tuning';
import { Lab } from './lab/Lab';
import { Learning } from './learning/Learning';
import { isOnboarded, loadShop, useShop } from '@/lib/shop-store';
import { navigate, pathOf, useApp, type View } from '@/lib/store';
import { Inbox } from './inbox/Inbox';
import { Wordmark } from './Logo';
import { Onboarding } from './Onboarding';
import { ShopSetup } from './shop/ShopSetup';

type Boot =
  | { state: 'loading' }
  | { state: 'ready'; runtime: Runtime; onboarded: boolean }
  | { state: 'error'; title: string; message: string };

export function ProductApp() {
  const [boot, setBoot] = useState<Boot>(() => {
    const init = getFirebase();
    return init.ok
      ? { state: 'loading' }
      : {
          state: 'error',
          title: 'Firebase isn’t configured',
          message: `Set ${init.missing.join(', ')} in apps/downshift/.env.local and restart the dev server.`,
        };
  });

  useEffect(() => {
    if (!getFirebase().ok) return;
    void (async () => {
      try {
        await loadShop();
        const runtime = await getRuntime();
        void initModel(runtime);
        await freshenDemoClock();
        await startInbox(runtime);
        void startTuning(runtime);
        setBoot({ state: 'ready', runtime, onboarded: (await isOnboarded()) && !forceWelcome() });
      } catch (e) {
        setBoot({
          state: 'error',
          title: 'Downshift couldn’t start',
          message: e instanceof Error ? e.message : String(e),
        });
      }
    })();
  }, []);

  return (
    <TooltipProvider delayDuration={200}>
      {boot.state === 'ready' && !boot.onboarded ? (
        <Onboarding runtime={boot.runtime} onDone={() => setBoot({ ...boot, onboarded: true })} />
      ) : (
        <div className="flex h-svh flex-col bg-canvas text-ink">
          <TopBar />
          {boot.state === 'ready' && <Screen />}
          {boot.state === 'loading' && (
            <p className="m-auto flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Opening the inbox…
            </p>
          )}
          {boot.state === 'error' && (
            <div className="m-auto max-w-md px-6 text-center">
              <p className="font-semibold text-urgent">{boot.title}</p>
              <p className="mt-1 text-sm text-muted-foreground">{boot.message}</p>
            </div>
          )}
        </div>
      )}
      <Toaster position="bottom-center" />
    </TooltipProvider>
  );
}

/** `/?welcome` shows the welcome screen again, e.g. for a demo recording. */
const forceWelcome = () => new URLSearchParams(location.search).has('welcome');

function Screen() {
  const view = useApp((s) => s.view);
  if (view === 'shop') return <ShopSetup />;
  if (view === 'learning') return <Learning />;
  if (view === 'lab') return <Lab />;
  return <Inbox />;
}

const NAV: { value: View; label: string }[] = [
  { value: 'inbox', label: 'Inbox' },
  { value: 'learning', label: 'Learning' },
  { value: 'lab', label: 'Lab' },
  { value: 'shop', label: 'Shop' },
];

function TopBar() {
  const view = useApp((s) => s.view);
  const shop = useShop();
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-background px-3 md:gap-5 md:px-5">
      <Wordmark className="[&>span:last-child]:hidden sm:[&>span:last-child]:inline" />
      <span className="hidden h-5 w-px bg-border sm:block" />
      <span className="hidden truncate text-[0.88rem] font-medium text-ink/75 sm:block">
        {shop.name}
      </span>
      <nav aria-label="Main" className="ml-1 flex gap-0.5 md:ml-4">
        {NAV.map((n) => (
          <a
            key={n.value}
            href={pathOf(n.value)}
            onClick={(e) => {
              e.preventDefault();
              navigate(n.value);
            }}
            aria-current={view === n.value ? 'page' : undefined}
            className={cn(
              'flex h-8 items-center rounded-lg px-3 text-[0.88rem] font-medium text-muted-foreground outline-none transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-ring/50',
              view === n.value && 'bg-secondary text-ink',
            )}
          >
            {n.label}
          </a>
        ))}
        {import.meta.env.DEV && (
          <a
            href="/dev"
            className="hidden h-8 items-center rounded-lg px-3 text-[0.88rem] text-muted-foreground hover:text-ink md:flex"
          >
            Playground
          </a>
        )}
      </nav>
      <ModelPill />
    </header>
  );
}

function ModelPill() {
  const model = useApp((s) => s.model);
  const online = useApp((s) => s.online);

  const [icon, text, detail, tone] = ((): [
    React.ReactNode,
    string,
    string,
    'device' | 'cloud' | 'muted',
  ] => {
    if (!online) {
      return [
        <WifiOff key="i" />,
        'Offline',
        'Every reply is drafted on this laptop. Ones that usually need the cloud are flagged for review.',
        'cloud',
      ];
    }
    switch (model.state) {
      case 'ready':
        return [
          <Laptop key="i" />,
          'Gemini Nano ready',
          'Easy messages are answered on this laptop, free and private.',
          'device',
        ];
      case 'downloading':
        return [
          <Loader2 key="i" className="animate-spin" />,
          `Downloading${model.progress !== null ? ` ${Math.round(model.progress * 100)}%` : ''}`,
          'Gemini Nano is downloading. Replies use the cloud until it’s ready.',
          'muted',
        ];
      case 'unsupported':
        return [
          <Cloud key="i" />,
          'Cloud only',
          model.detail || 'Gemini Nano isn’t available in this browser.',
          'cloud',
        ];
      case 'downloadable':
        return [
          <Cloud key="i" />,
          'Cloud only',
          'Gemini Nano isn’t downloaded yet. Clear site data to see the setup screen again.',
          'cloud',
        ];
      default:
        return [
          <Loader2 key="i" className="animate-spin" />,
          'Checking Gemini Nano',
          'Looking for the on-device model.',
          'muted',
        ];
    }
  })();

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className={cn(
            'ml-auto flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[0.75rem] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-3.5',
            tone === 'device' && 'bg-device-soft text-device',
            tone === 'cloud' && 'bg-cloud-soft text-cloud',
            tone === 'muted' && 'bg-muted text-muted-foreground',
          )}
        >
          {icon}
          <span className="hidden sm:inline">{text}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-64">
        {detail}
      </TooltipContent>
    </Tooltip>
  );
}

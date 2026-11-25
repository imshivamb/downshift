import { useEffect, useState, type ReactNode } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { getRuntime, type Runtime } from '@/lib/downshift';
import { getFirebase } from '@/lib/firebase';
import { initModel } from '@/lib/model';
import { HybridTest } from './HybridTest';
import { RouterPlayground } from './RouterPlayground';
import { errorMessage, type Status } from './shared';

type Tab = 'playground' | 'hybrid';

export default function DevPage() {
  const init = getFirebase();
  const [tab, setTab] = useState<Tab>('playground');
  const [runtime, setRuntime] = useState<Status<Runtime>>({ state: 'loading' });

  useEffect(() => {
    if (!init.ok) return;
    getRuntime().then(
      (value) => {
        void initModel(value);
        setRuntime({ state: 'ok', value });
      },
      (e) => setRuntime({ state: 'error', message: errorMessage(e) }),
    );
  }, [init]);

  if (!init.ok) {
    return (
      <Shell>
        <Alert variant="destructive">
          <AlertTitle>Firebase config missing</AlertTitle>
          <AlertDescription>
            Set these in <code>apps/downshift/.env.local</code> (see <code>.env.example</code>) and
            restart <code>pnpm dev</code>: {init.missing.join(', ')}
          </AlertDescription>
        </Alert>
      </Shell>
    );
  }

  return (
    <Shell
      tabs={
        <div className="flex gap-1">
          {(
            [
              ['playground', 'Router playground'],
              ['hybrid', 'Hybrid test'],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={tab === value ? 'default' : 'ghost'}
              onClick={() => setTab(value)}
            >
              {label}
            </Button>
          ))}
        </div>
      }
    >
      {runtime.state === 'loading' && <p className="text-muted-foreground text-sm">Loading…</p>}
      {runtime.state === 'error' && <p className="text-destructive text-sm">{runtime.message}</p>}
      {runtime.state === 'ok' &&
        (tab === 'playground' ? (
          <RouterPlayground runtime={runtime.value} />
        ) : (
          <HybridTest runtime={runtime.value} debugToken={init.debugToken} />
        ))}
    </Shell>
  );
}

function Shell({ children, tabs }: { children: ReactNode; tabs?: ReactNode }) {
  return (
    <main className="mx-auto max-w-4xl space-y-4 p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Downshift dev</h1>
          <p className="text-muted-foreground text-sm">
            Dev-only · Firebase AI Logic hybrid inference
          </p>
        </div>
        {tabs}
      </header>
      {children}
    </main>
  );
}

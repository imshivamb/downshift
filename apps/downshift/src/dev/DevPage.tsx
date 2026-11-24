import { useCallback, useEffect, useState } from 'react';
import { getLimitedUseToken } from 'firebase/app-check';
import {
  checkDeviceAvailability,
  createHybridModels,
  loadRemoteValues,
  toModelHandle,
  type DeviceAvailability,
  type HybridModels,
} from '@imshivamb/downshift-firebase';
import type { ModelCallResult } from '@imshivamb/downshift';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { getFirebase } from '@/lib/firebase';

const DEFAULT_PROMPT =
  'A customer asks: "Is the blue cotton shirt available in size M?" ' +
  'Write a short, friendly reply saying yes, it is in stock and ships in 2 days.';

type Status<T> =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ok'; value: T }
  | { state: 'error'; message: string };

type ModelKey = 'deviceModel' | 'cloudModel';

const MODELS: { key: ModelKey; title: string; mode: string; expected: string }[] = [
  { key: 'deviceModel', title: 'Device model', mode: 'PREFER_ON_DEVICE', expected: 'on_device' },
  { key: 'cloudModel', title: 'Cloud model', mode: 'PREFER_IN_CLOUD', expected: 'in_cloud' },
];

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function formatMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

function chromeVersion(): string {
  const m = navigator.userAgent.match(/Chrome\/(\d+)/);
  return m ? m[1]! : 'not Chrome';
}

const AVAILABILITY_HINT: Record<DeviceAvailability, string> = {
  'no-api': 'window.LanguageModel is missing. Check Chrome version and flags.',
  unavailable: 'Chrome says this device or config cannot run Gemini Nano.',
  downloadable: 'Supported, not downloaded yet. Click Download.',
  downloading: 'Download in progress. Click Download to attach a progress bar.',
  available: 'Ready. The device model should report on_device.',
};

export default function DevPage() {
  const init = getFirebase();

  const [cloudModelName, setCloudModelName] = useState<Status<string>>({ state: 'loading' });
  const [models, setModels] = useState<HybridModels | null>(null);
  const [appCheck, setAppCheck] = useState<Status<string>>({ state: 'loading' });
  const [availability, setAvailability] = useState<Status<DeviceAvailability>>({
    state: 'loading',
  });
  const [download, setDownload] = useState<Status<true> & { progress?: number }>({ state: 'idle' });
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [results, setResults] = useState<Record<ModelKey, Status<ModelCallResult>>>({
    deviceModel: { state: 'idle' },
    cloudModel: { state: 'idle' },
  });

  const refreshAvailability = useCallback(() => {
    setAvailability({ state: 'loading' });
    checkDeviceAvailability().then(
      (value) => setAvailability({ state: 'ok', value }),
      (e) => setAvailability({ state: 'error', message: errorMessage(e) }),
    );
  }, []);

  useEffect(() => {
    if (!init.ok) return;
    const { app, appCheck: ac, ai } = init.fb;

    getLimitedUseToken(ac).then(
      (t) => setAppCheck({ state: 'ok', value: `token …${t.token.slice(-8)}` }),
      (e) => setAppCheck({ state: 'error', message: errorMessage(e) }),
    );

    checkDeviceAvailability().then(
      (value) => setAvailability({ state: 'ok', value }),
      (e) => setAvailability({ state: 'error', message: errorMessage(e) }),
    );

    // Cloud model name comes from Remote Config; empty means "SDK default".
    loadRemoteValues(app)
      .then(({ values }) => values.cloudModel)
      .catch((e: unknown) => {
        console.warn('[downshift] Remote Config fetch failed, using SDK default model', e);
        return '';
      })
      .then((name) => {
        setCloudModelName({ state: 'ok', value: name });
        setModels(createHybridModels(ai, { cloudModel: name }));
      });
  }, [init]);

  const startDownload = async () => {
    if (!models) return;
    setDownload({ state: 'loading', progress: 0 });
    try {
      // Must run from a user gesture; Chrome rejects downloads without one.
      await models.deviceModel.initializeDeviceModel((p) =>
        setDownload({ state: 'loading', progress: p }),
      );
      setDownload({ state: 'ok', value: true, progress: 1 });
    } catch (e) {
      setDownload({ state: 'error', message: errorMessage(e) });
    }
    refreshAvailability();
  };

  const runBoth = async () => {
    if (!models) return;
    setResults({ deviceModel: { state: 'loading' }, cloudModel: { state: 'loading' } });
    // Sequential so the two latencies don't compete for the same GPU / network.
    for (const { key } of MODELS) {
      try {
        const value = await toModelHandle(models[key]).generate(prompt);
        setResults((r) => ({ ...r, [key]: { state: 'ok', value } }));
      } catch (e) {
        setResults((r) => ({ ...r, [key]: { state: 'error', message: errorMessage(e) } }));
      }
    }
  };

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

  const running = Object.values(results).some((r) => r.state === 'loading');

  return (
    <Shell>
      <Card>
        <CardHeader>
          <CardTitle>Environment</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
          <span className="text-muted-foreground">Project</span>
          <code>{init.fb.app.options.projectId}</code>
          <span className="text-muted-foreground">Chrome</span>
          <code>{chromeVersion()}</code>
          <span className="text-muted-foreground">App Check debug</span>
          <code>{init.debugToken}</code>
          <span className="text-muted-foreground">App Check token</span>
          <StatusLine status={appCheck} render={(v) => <Badge>{v}</Badge>} />
          <span className="text-muted-foreground">Cloud model</span>
          <StatusLine
            status={cloudModelName}
            render={(v) => <code>{v || 'SDK default (ds_cloud_model is empty)'}</code>}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Gemini Nano</CardTitle>
          <CardDescription>Chrome Prompt API, English text in and out</CardDescription>
          <CardAction>
            <Button variant="outline" size="sm" onClick={refreshAvailability}>
              Recheck
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-4">
          <StatusLine
            status={availability}
            render={(v) => (
              <div className="flex items-center gap-3">
                <Badge variant={v === 'available' ? 'default' : 'secondary'}>{v}</Badge>
                <span className="text-muted-foreground text-sm">{AVAILABILITY_HINT[v]}</span>
              </div>
            )}
          />
          <div className="flex items-center gap-4">
            <Button onClick={startDownload} disabled={!models || download.state === 'loading'}>
              {download.state === 'loading' ? 'Downloading…' : 'Download model'}
            </Button>
            <Progress value={(download.progress ?? 0) * 100} className="flex-1" />
            <span className="w-12 text-right text-sm tabular-nums">
              {Math.round((download.progress ?? 0) * 100)}%
            </span>
          </div>
          {download.state === 'ok' && (
            <p className="text-sm text-muted-foreground">initializeDeviceModel() resolved.</p>
          )}
          {download.state === 'error' && (
            <p className="text-sm text-destructive">{download.message}</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Test prompt</CardTitle>
          <CardDescription>Sent to both models, one after the other</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <textarea
            className="border-input bg-background min-h-24 w-full rounded-md border p-3 text-sm"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <Button onClick={runBoth} disabled={!models || running || !prompt.trim()}>
            {running ? 'Running…' : 'Run on both models'}
          </Button>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {MODELS.map(({ key, title, mode, expected }) => (
          <ResultCard
            key={key}
            title={title}
            mode={mode}
            expected={expected}
            status={results[key]}
          />
        ))}
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-4xl space-y-4 p-6">
      <header>
        <h1 className="text-2xl font-semibold">Hybrid inference test</h1>
        <p className="text-muted-foreground text-sm">Dev-only · Firebase AI Logic hybrid models</p>
      </header>
      {children}
    </main>
  );
}

function StatusLine<T>({
  status,
  render,
}: {
  status: Status<T>;
  render: (v: T) => React.ReactNode;
}) {
  if (status.state === 'ok') return <>{render(status.value)}</>;
  if (status.state === 'error')
    return <span className="text-sm text-destructive break-all">{status.message}</span>;
  return <span className="text-muted-foreground text-sm">…</span>;
}

function ResultCard({
  title,
  mode,
  expected,
  status,
}: {
  title: string;
  mode: string;
  expected: string;
  status: Status<ModelCallResult>;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>
          <code>{mode}</code>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {status.state === 'idle' && <p className="text-muted-foreground">Not run yet.</p>}
        {status.state === 'loading' && <p className="text-muted-foreground">Waiting…</p>}
        {status.state === 'error' && <p className="text-destructive break-all">{status.message}</p>}
        {status.state === 'ok' && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">inferenceSource</span>
              <Badge variant={status.value.servedBy === expected ? 'default' : 'destructive'}>
                {status.value.servedBy ?? 'undefined'}
              </Badge>
              <span className="text-muted-foreground ml-auto tabular-nums">
                {formatMs(status.value.latencyMs)}
              </span>
            </div>
            {status.value.servedBy !== expected && (
              <p className="text-destructive">
                Expected <code>{expected}</code>; the SDK fell back.
              </p>
            )}
            <p className="whitespace-pre-wrap">{status.value.text}</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

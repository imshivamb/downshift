import { useCallback, useEffect, useState } from 'react';
import { getLimitedUseToken, getToken } from 'firebase/app-check';
import type { ModelResponse, Side } from '@imshivamb/downshift';
import type { DeviceAvailability } from '@imshivamb/downshift-firebase';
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
import type { Runtime } from '@/lib/downshift';
import { errorMessage, formatMs, type Status } from './shared';
import { StatusLine } from './StatusLine';

const DEFAULT_PROMPT =
  'A customer asks: "Is the blue cotton shirt available in size M?" ' +
  'Write a short, friendly reply saying yes, it is in stock and ships in 2 days.';

const SIDES: { side: Side; title: string; mode: string; expected: string }[] = [
  { side: 'device', title: 'Device model', mode: 'PREFER_ON_DEVICE', expected: 'ON_DEVICE' },
  { side: 'cloud', title: 'Cloud model', mode: 'PREFER_IN_CLOUD', expected: 'IN_CLOUD' },
];

function chromeVersion(): string {
  const m = navigator.userAgent.match(/Chrome\/(\d+)/);
  return m ? m[1]! : 'not Chrome';
}

const AVAILABILITY_HINT: Record<DeviceAvailability, string> = {
  'no-api': 'window.LanguageModel is missing. Check Chrome version and flags.',
  unavailable: 'Chrome says this device or config cannot run Gemini Nano.',
  downloadable: 'Supported, not downloaded yet. Click Download.',
  downloading: 'Download in progress. Click Download to attach a progress bar.',
  available: 'Ready. The device model should report ON_DEVICE.',
};

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

async function timeIt(fn: () => Promise<unknown>, runs: number): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await fn();
    out.push(performance.now() - start);
  }
  return out;
}

/** Milestone 1 check: both hybrid models, side by side, no routing. */
export function HybridTest({ runtime, debugToken }: { runtime: Runtime; debugToken: string }) {
  const { fb, rc, adapter } = runtime;
  const [appCheck, setAppCheck] = useState<Status<string>>({ state: 'loading' });
  const [availability, setAvailability] = useState<Status<DeviceAvailability>>({
    state: 'loading',
  });
  const [download, setDownload] = useState<Status<true> & { progress?: number }>({ state: 'idle' });
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [tokenTiming, setTokenTiming] = useState<Status<{ cached: number[]; limited: number[] }>>({
    state: 'idle',
  });
  const [results, setResults] = useState<Record<Side, Status<ModelResponse>>>({
    device: { state: 'idle' },
    cloud: { state: 'idle' },
  });

  const refreshAvailability = useCallback(() => {
    setAvailability({ state: 'loading' });
    adapter.deviceAvailability().then(
      (value) => setAvailability({ state: 'ok', value }),
      (e) => setAvailability({ state: 'error', message: errorMessage(e) }),
    );
  }, [adapter]);

  useEffect(() => {
    getToken(fb.appCheck).then(
      (t) => setAppCheck({ state: 'ok', value: `token …${t.token.slice(-8)}` }),
      (e) => setAppCheck({ state: 'error', message: errorMessage(e) }),
    );
    adapter.deviceAvailability().then(
      (value) => setAvailability({ state: 'ok', value }),
      (e) => setAvailability({ state: 'error', message: errorMessage(e) }),
    );
  }, [fb, adapter]);

  const startDownload = async () => {
    setDownload({ state: 'loading', progress: 0 });
    try {
      // Must run from a user gesture; Chrome rejects downloads without one.
      await adapter.initializeDeviceModel((p) => setDownload({ state: 'loading', progress: p }));
      setDownload({ state: 'ok', value: true, progress: 1 });
    } catch (e) {
      setDownload({ state: 'error', message: errorMessage(e) });
    }
    refreshAvailability();
    void runtime.ds.refreshDevice();
  };

  /** Each AI call pays one token fetch: cached reuse vs a fresh limited-use token. */
  const measureTokens = async () => {
    setTokenTiming({ state: 'loading' });
    try {
      await getToken(fb.appCheck); // warm the cache so we time reuse, not the first fetch
      const cached = await timeIt(() => getToken(fb.appCheck), 5);
      const limited = await timeIt(() => getLimitedUseToken(fb.appCheck), 5);
      setTokenTiming({ state: 'ok', value: { cached, limited } });
    } catch (e) {
      setTokenTiming({ state: 'error', message: errorMessage(e) });
    }
  };

  const runBoth = async () => {
    setResults({ device: { state: 'loading' }, cloud: { state: 'loading' } });
    // Sequential so the two latencies don't compete for the same GPU / network.
    for (const { side } of SIDES) {
      try {
        const value = await adapter.run(side, { system: '', prompt });
        setResults((r) => ({ ...r, [side]: { state: 'ok', value } }));
      } catch (e) {
        setResults((r) => ({ ...r, [side]: { state: 'error', message: errorMessage(e) } }));
      }
    }
  };

  const running = Object.values(results).some((r) => r.state === 'loading');

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Environment</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
          <span className="text-muted-foreground">Project</span>
          <code>{fb.app.options.projectId}</code>
          <span className="text-muted-foreground">Chrome</span>
          <code>{chromeVersion()}</code>
          <span className="text-muted-foreground">App Check debug</span>
          <code>{debugToken}</code>
          <span className="text-muted-foreground">App Check token</span>
          <StatusLine status={appCheck} render={(v) => <Badge>{v}</Badge>} />
          <span className="text-muted-foreground">AI Logic tokens</span>
          <code>{fb.limitedUseAppCheckTokens ? 'limited-use (fresh per call)' : 'cached'}</code>
          <span className="text-muted-foreground">Token cost per call</span>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant="outline" onClick={measureTokens}>
              Measure
            </Button>
            <StatusLine
              status={tokenTiming}
              render={({ cached, limited }) => (
                <span className="tabular-nums">
                  cached {formatMs(median(cached))} · limited-use {formatMs(median(limited))}{' '}
                  <span className="text-muted-foreground">(median of 5)</span>
                </span>
              )}
            />
          </div>
          <span className="text-muted-foreground">Cloud model</span>
          <code>{rc.cloudModel() || 'SDK default (ds_cloud_model is empty)'}</code>
          <span className="text-muted-foreground">Cloud thinking</span>
          <code>{rc.cloudThinking() || 'model default'}</code>
          {rc.lastError !== null && (
            <>
              <span className="text-muted-foreground">Remote Config</span>
              <span className="text-destructive">fetch failed, using defaults</span>
            </>
          )}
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
            <Button onClick={startDownload} disabled={download.state === 'loading'}>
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
          <Button onClick={runBoth} disabled={running || !prompt.trim()}>
            {running ? 'Running…' : 'Run on both models'}
          </Button>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {SIDES.map(({ side, title, mode, expected }) => {
          const status = results[side];
          return (
            <Card key={side}>
              <CardHeader>
                <CardTitle>{title}</CardTitle>
                <CardDescription>
                  <code>{mode}</code>
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {status.state === 'idle' && <p className="text-muted-foreground">Not run yet.</p>}
                {status.state === 'loading' && <p className="text-muted-foreground">Waiting…</p>}
                {status.state === 'error' && (
                  <p className="text-destructive break-all">{status.message}</p>
                )}
                {status.state === 'ok' && (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-muted-foreground">inferenceSource</span>
                      <Badge
                        variant={status.value.servedBy === expected ? 'default' : 'destructive'}
                      >
                        {status.value.servedBy}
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
        })}
      </div>
    </>
  );
}

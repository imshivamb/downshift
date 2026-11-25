import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DownshiftError, pricesKnown, type RouterMode, type RunResult } from '@imshivamb/downshift';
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
import { setThinkingOverride, type Runtime } from '@/lib/downshift';
import { SHOP_FACTS } from '@/lib/shop';
import type { TaskName } from '@/lib/tasks';
import { CallsTable } from './CallsTable';
import { PRESETS, type Preset } from './presets';
import { errorMessage, formatMs } from './shared';

const TASK_OPTIONS: { value: TaskName; label: string }[] = [
  { value: 'reply', label: 'reply (routed)' },
  { value: 'replyPrivate', label: 'reply · device-only' },
  { value: 'replyCloud', label: 'reply · pinned cloud' },
];

const LEVEL_STYLE: Record<Preset['level'], string> = {
  easy: 'border-emerald-500/40',
  medium: 'border-amber-500/40',
  hard: 'border-rose-500/40',
};

interface LogEntry {
  key: number;
  label: string;
  mode: RouterMode;
  result: RunResult | null;
  error: string | null;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** A cloud-routed request that ended up answered on-device: never a cloud success. */
const isCloudFallback = (r: RunResult | null) => r?.route === 'cloud->device';

type Live = { kind: 'draft'; text: string } | { kind: 'cascade'; failed: string } | null;

export function RouterPlayground({ runtime }: { runtime: Runtime }) {
  const { ds, rc } = runtime;
  const [task, setTask] = useState<TaskName>('reply');
  const [mode, setMode] = useState<RouterMode>('merged');
  const [thinking, setThinking] = useState<string>('rc');
  const [input, setInput] = useState(PRESETS[0]!.text);
  const [label, setLabel] = useState(PRESETS[0]!.label);
  const [running, setRunning] = useState(false);
  const [current, setCurrent] = useState<LogEntry | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [device, setDevice] = useState<boolean | null>(ds.deviceStatus());
  const [rcState, setRcState] = useState<'fetching' | 'fetched' | 'failed'>('fetching');
  const [live, setLive] = useState<Live>(null);
  const [warm, setWarm] = useState<string>('warming…');
  const [thinkingOk, setThinkingOk] = useState<string>('checking…');
  const finished = useRef(new Set<number>());

  useEffect(() => {
    rc.ready.then((ok) => setRcState(ok ? 'fetched' : 'failed'));
    runtime.warm.then((r) =>
      setWarm(r.ok ? `warm (${formatMs(r.ms)})` : `not warmed: ${r.reason ?? 'unknown'}`),
    );
    runtime.thinkingCheck.then((c) =>
      setThinkingOk(
        c.ok
          ? `${c.setting || 'default'} ok${c.error === 'cached today' ? ' (cached)' : ''}`
          : `${c.setting} rejected → default`,
      ),
    );
  }, [rc, runtime]);

  // While a request runs: show the device draft, or "double-checking" during a cascade.
  // Never show the device answer that failed its checks. Ignore late events.
  useEffect(() => {
    const offDraft = ds.on('draft', (d) => {
      if (!finished.current.has(d.id)) setLive({ kind: 'draft', text: d.text });
    });
    const offCascade = ds.on('cascade', (c) => {
      if (!finished.current.has(c.id)) setLive({ kind: 'cascade', failed: c.failed });
    });
    return () => {
      offDraft();
      offCascade();
    };
  }, [ds]);

  const config = rc.get();

  const run = async () => {
    setRunning(true);
    setLive(null);
    setCurrent(null);
    const entry: LogEntry = { key: Date.now(), label, mode, result: null, error: null };
    try {
      entry.result = await ds.run(task, { input, context: SHOP_FACTS, mode });
      finished.current.add(entry.result.id);
    } catch (e) {
      entry.error = e instanceof DownshiftError ? `${e.code}: ${e.message}` : errorMessage(e);
    }
    setLive(null);
    setCurrent(entry);
    setLog((l) => [entry, ...l].slice(0, 30));
    setDevice(ds.deviceStatus());
    setRunning(false);
  };

  const refreshDevice = async () => setDevice(await ds.refreshDevice());

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Router playground</CardTitle>
          <CardDescription>
            threshold {config.thresholdDefault} · pre-route &gt;{config.preRouteMaxChars} chars or ≥
            {config.preRouteMaxQuestions} questions · kill switch {String(config.deviceKillSwitch)}{' '}
            · prices {pricesKnown(config) ? 'set' : 'not set'} · thinking{' '}
            {rc.cloudThinking() || 'default'} · Remote Config {rcState}
          </CardDescription>
          <CardAction className="flex flex-wrap items-center justify-end gap-2">
            <Badge variant="outline">Nano {warm}</Badge>
            <Badge variant="outline">thinking {thinkingOk}</Badge>
            <Badge variant={device ? 'default' : 'secondary'}>
              device {device === null ? 'unchecked' : device ? 'available' : 'unavailable'}
            </Badge>
            <Button variant="outline" size="sm" onClick={refreshDevice}>
              Refresh
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <Button
                key={p.label}
                variant="outline"
                size="sm"
                className={LEVEL_STYLE[p.level]}
                onClick={() => {
                  setInput(p.text);
                  setLabel(p.label);
                }}
              >
                <span className="text-muted-foreground">{p.level}</span> {p.label}
              </Button>
            ))}
          </div>
          <textarea
            className="border-input bg-background min-h-28 w-full rounded-md border p-3 text-sm"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setLabel('custom');
            }}
          />
          <div className="flex flex-wrap items-center gap-3">
            <select
              className="border-input bg-background h-8 rounded-md border px-2 text-sm"
              value={task}
              onChange={(e) => setTask(e.target.value as TaskName)}
            >
              {TASK_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <select
              className="border-input bg-background h-8 rounded-md border px-2 text-sm"
              value={mode}
              onChange={(e) => setMode(e.target.value as RouterMode)}
            >
              <option value="merged">merged (1 device call)</option>
              <option value="two-call">two-call (triage + reply)</option>
            </select>
            <select
              className="border-input bg-background h-8 rounded-md border px-2 text-sm"
              value={thinking}
              title="Cloud thinking for the next runs"
              onChange={(e) => {
                setThinking(e.target.value);
                setThinkingOverride(e.target.value === 'rc' ? null : e.target.value);
              }}
            >
              <option value="rc">
                thinking: Remote Config ({rc.cloudThinking() || 'default'})
              </option>
              <option value="minimal">thinking: minimal</option>
              <option value="low">thinking: low</option>
              <option value="">thinking: model default</option>
            </select>
            <Button onClick={run} disabled={running || !input.trim()}>
              {running ? 'Running…' : 'Run'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {running && live?.kind === 'draft' && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Badge variant="secondary">draft · on-device</Badge>
              <span className="text-muted-foreground text-sm font-normal">
                cloud answer on its way
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground whitespace-pre-wrap text-sm">{live.text}</p>
          </CardContent>
        </Card>
      )}
      {running && live?.kind === 'cascade' && (
        <Card>
          <CardContent className="flex items-center gap-3 text-sm">
            <span className="bg-primary inline-block size-2 animate-pulse rounded-full" />
            Double-checking with cloud…
            <span className="text-muted-foreground font-mono text-xs">({live.failed})</span>
          </CardContent>
        </Card>
      )}

      {current?.error && (
        <Card>
          <CardContent className="text-sm text-destructive break-all">{current.error}</CardContent>
        </Card>
      )}
      {current?.result && <ResultPanel r={current.result} />}

      {log.length > 0 && <History log={log} />}
      <CallsTable adapter={runtime.adapter} />
    </>
  );
}

function History({ log }: { log: LogEntry[] }) {
  const results = log.map((e) => e.result).filter((r): r is RunResult => r !== null);
  const device = results.filter((r) => r.route === 'device');
  // Cloud successes only: explicit device fallbacks are counted separately.
  const cloud = results.filter((r) => r.route === 'cloud' || r.route === 'device->cloud');
  const fallbacks = results.filter(isCloudFallback);
  const pct = results.length ? Math.round((device.length / results.length) * 100) : 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>History</CardTitle>
        <CardDescription>
          Summary of {results.length} run{results.length === 1 ? '' : 's'}. A handful of presets is
          a sanity check, not an evaluation.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
          <Stat k="Routed to device" v={`${pct}% (${device.length}/${results.length})`} />
          <Stat k="Avg device total" v={formatMs(avg(device.map((r) => r.latencyMs)))} />
          <Stat k="Avg cloud total" v={formatMs(avg(cloud.map((r) => r.latencyMs)))} />
          <Stat k="Avg first text" v={formatMs(avg(results.map((r) => r.timings.firstTextMs)))} />
          <Stat k="Cloud fallbacks" v={String(fallbacks.length)} alert={fallbacks.length > 0} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-muted-foreground text-left">
              <tr>
                <th className="font-normal">message</th>
                <th className="font-normal">mode</th>
                <th className="font-normal">route</th>
                <th className="font-normal">reason</th>
                <th className="text-right font-normal">score</th>
                <th className="text-right font-normal">conf</th>
                <th className="text-right font-normal">dev in</th>
                <th className="text-right font-normal">cloud in</th>
                <th className="text-right font-normal">queue</th>
                <th className="text-right font-normal">decide</th>
                <th className="text-right font-normal">first text</th>
                <th className="text-right font-normal">answer</th>
                <th className="text-right font-normal">ttft</th>
                <th className="text-right font-normal">total</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {log.map((e) => {
                const r = e.result;
                return (
                  <tr
                    key={e.key}
                    className={isCloudFallback(r) ? 'border-t bg-destructive/10' : 'border-t'}
                    title={r?.notes.join('\n') || undefined}
                  >
                    <td className="py-1 pr-2">{e.label}</td>
                    <td className="pr-2">{r?.mode ?? (r ? 'rule' : e.mode)}</td>
                    <td className={isCloudFallback(r) ? 'pr-2 text-destructive' : 'pr-2'}>
                      {isCloudFallback(r) ? 'cloud-fallback' : (r?.route ?? 'error')}
                    </td>
                    <td className="pr-2 font-mono text-xs">
                      {r?.reason ?? e.error}
                      {r?.notes.length ? <span className="text-muted-foreground"> *</span> : null}
                    </td>
                    <td className="text-right">
                      {r?.decision ? r.decision.score.toFixed(3) : '—'}
                    </td>
                    <td className="text-right">—</td>
                    <td className="text-right">{r?.deviceInputTokens ?? '—'}</td>
                    <td className="text-right">
                      {r && r.route !== 'device' ? r.tokens.input : '—'}
                    </td>
                    <td className="text-right">
                      {r?.timings.deviceQueueMs ? formatMs(r.timings.deviceQueueMs) : '—'}
                    </td>
                    <td className="text-right">{formatMs(r?.timings.triageMs)}</td>
                    <td className="text-right">{formatMs(r?.timings.firstTextMs)}</td>
                    <td className="text-right">{formatMs(r?.timings.executeMs)}</td>
                    <td className="text-right">{formatMs(r?.timings.answerFirstTokenMs)}</td>
                    <td className="text-right">{formatMs(r?.latencyMs)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-muted-foreground text-xs">
          decide = time to a routing decision (merged: until Nano&apos;s classification fields
          arrived; two-call: the triage call). answer = the call that produced the final text. ttft
          = its time to first token. dev in = estimated input of the main on-device call (system
          prompt included); cloud in = input tokens the cloud reported. queue = waiting for the
          on-device model (one call at a time). conf is no longer collected. * = notes (hover the
          row). Red = cloud failed and a device answer was used.
        </p>
      </CardContent>
    </Card>
  );
}

function Stat({ k, v, alert = false }: { k: string; v: string; alert?: boolean }) {
  return (
    <div className={alert ? 'bg-destructive/10 rounded-md p-2' : 'bg-muted rounded-md p-2'}>
      <div className="text-muted-foreground text-xs">{k}</div>
      <div className={alert ? 'text-destructive tabular-nums' : 'tabular-nums'}>{v}</div>
    </div>
  );
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <>
      <span className="text-muted-foreground">{k}</span>
      <div className="min-w-0">{children}</div>
    </>
  );
}

function ResultPanel({ r }: { r: RunResult }) {
  const triageJson =
    r.triage === null
      ? null
      : r.triage.valid
        ? JSON.stringify(r.triage.signals, null, 2)
        : (r.triage.raw ?? '(no output)');

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <Badge
              variant={
                isCloudFallback(r) ? 'destructive' : r.route === 'device' ? 'default' : 'secondary'
              }
            >
              {isCloudFallback(r) ? 'cloud-fallback' : r.route}
            </Badge>
            <Badge variant="outline">servedBy {r.servedBy}</Badge>
            <Badge variant="outline">{r.mode ?? 'rule'}</Badge>
          </CardTitle>
          <CardDescription className="font-mono">{r.reason}</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-sm">
          <Row k="Decide">
            {formatMs(r.timings.triageMs)}
            {r.triage?.servedBy && (
              <span className="text-muted-foreground"> · {r.triage.servedBy}</span>
            )}
          </Row>
          <Row k="First text">{formatMs(r.timings.firstTextMs)}</Row>
          <Row k="Answer">
            {formatMs(r.timings.executeMs)}
            {r.timings.answerFirstTokenMs !== null && (
              <span className="text-muted-foreground">
                {' '}
                · first token {formatMs(r.timings.answerFirstTokenMs)}
              </span>
            )}
          </Row>
          {r.timings.cascadeMs !== null && <Row k="Cascade">{formatMs(r.timings.cascadeMs)}</Row>}
          <Row k="Rules">{formatMs(r.timings.rulesMs)}</Row>
          <Row k="Total">
            <strong>{formatMs(r.latencyMs)}</strong>
          </Row>
          <Row k="Tokens">
            {r.tokens.input} in / {r.tokens.output} out
            {r.tokens.estimated && <span className="text-muted-foreground"> (estimated)</span>}
          </Row>
          <Row k="Cost avoided">
            {r.costAvoidedUsd === null ? (
              <span className="text-muted-foreground">unknown (prices not set)</span>
            ) : (
              `$${r.costAvoidedUsd.toFixed(6)}`
            )}
          </Row>
          {r.decision && (
            <>
              <Row k="Score">
                {r.decision.score.toFixed(3)} vs {r.decision.threshold.toFixed(2)} (
                {r.decision.thresholdSource}
                {r.decision.learnedAdjustment !== 0 &&
                  `, learned ${r.decision.learnedAdjustment.toFixed(2)}`}
                )
              </Row>
              <Row k="Bucket">
                <code>{r.decision.bucket}</code>
              </Row>
            </>
          )}
          {r.checks && (
            <Row k={r.checks.advisory ? 'Checks (advisory)' : 'Checks'}>
              {r.checks.passed ? (
                'passed'
              ) : (
                <span className="text-destructive">
                  {r.checks.failed.map((f) => `${f.check}: ${f.detail}`).join('; ')}
                </span>
              )}
            </Row>
          )}
          {r.timings.deviceQueueMs > 0 && (
            <Row k="Device queue">{formatMs(r.timings.deviceQueueMs)}</Row>
          )}
          {r.cloudFallback && (
            <Row k="Cloud failed">
              <span className="text-destructive break-all">{r.cloudFallback.error}</span>
            </Row>
          )}
          {r.notes.length > 0 && (
            <Row k="Notes">
              <ul className="text-muted-foreground list-disc pl-4 text-xs">
                {r.notes.map((n, i) => (
                  <li key={i} className="break-all">
                    {n}
                  </li>
                ))}
              </ul>
            </Row>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Classification</CardTitle>
          <CardDescription>
            {r.triage === null
              ? 'skipped: a rule settled the route'
              : r.triage.valid
                ? 'valid'
                : `invalid: ${r.triage.errors.join('; ')}`}
          </CardDescription>
        </CardHeader>
        {triageJson && (
          <CardContent>
            <pre className="bg-muted overflow-x-auto rounded-md p-3 text-xs">{triageJson}</pre>
          </CardContent>
        )}
      </Card>

      {r.draft && (
        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Badge variant="secondary">draft · on-device</Badge>
              <span className="text-muted-foreground text-sm font-normal">
                shown at {formatMs(r.timings.firstTextMs)}, replaced by the cloud answer
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground whitespace-pre-wrap text-sm">{r.draft}</p>
          </CardContent>
        </Card>
      )}

      <Card className="md:col-span-2">
        <CardHeader>
          <CardTitle>Reply</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="whitespace-pre-wrap text-sm">{r.text}</p>
        </CardContent>
      </Card>
    </div>
  );
}

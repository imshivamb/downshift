import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Check, ChevronDown, Copy, Loader2, Play, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { getRuntime, type Runtime } from '@/lib/downshift';
import {
  LAB_ITEMS,
  loadResults,
  RUNS,
  runLab,
  saveResults,
  summarize,
  toMarkdown,
  type LabResults,
  type RunKind,
  type RunProgress,
  type RunSummary,
} from '@/lib/lab';
import { relativeTime } from '@/lib/labels';
import { pause } from '@/lib/stream';
import { useApp } from '@/lib/store';

const EASE = [0.2, 0.8, 0.2, 1] as const;

/** Chart colors per setup (validated for colorblind separation; every bar is also labeled). */
const RUN_COLOR: Record<RunKind, string> = {
  cloud: '#c98a1a',
  device: '#17784d',
  downshift: '#4a5bc4',
};

const fmtPct = (v: number | null) => (v === null ? '–' : `${Math.round(v)}%`);
const fmtMs = (v: number | null) =>
  v === null ? '–' : v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} s`;

const hard = LAB_ITEMS.filter((i) => i.difficulty === 'hard').length;
const languages = [...new Set(LAB_ITEMS.map((i) => i.language))];

export function Lab() {
  const [rt, setRt] = useState<Runtime | null>(null);
  const [results, setResults] = useState<LabResults | null>(null);
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [grade, setGrade] = useState(false);
  const signal = useRef({ stopped: false });
  const model = useApp((s) => s.model);
  const online = useApp((s) => s.online);

  useEffect(() => {
    void getRuntime().then(setRt);
    void loadResults().then(setResults);
  }, []);

  const running = progress !== null && progress.current !== null;

  const start = async (kinds: RunKind[]) => {
    if (!rt || running) return;
    pause(); // the demo stream would compete for Gemini Nano
    signal.current = { stopped: false };
    let all = { ...(results ?? {}) };
    for (const kind of kinds) {
      if (signal.current.stopped) break;
      const record = await runLab(rt, kind, {
        grade,
        signal: signal.current,
        onProgress: (p, rec) => {
          setProgress(p);
          setResults({ ...all, [kind]: { ...rec, items: [...rec.items] } });
        },
      });
      all = { ...all, [kind]: record };
      setResults(all);
      await saveResults(all);
    }
    setProgress(null);
    toast(signal.current.stopped ? 'Lab stopped.' : 'Lab finished.');
  };

  const sums = RUNS.flatMap((r) => (results?.[r.kind] ? [summarize(results[r.kind]!)] : []));
  const nanoMissing =
    model.state !== 'ready' && model.state !== 'checking' && model.state !== 'warming';
  const extraCalls = LAB_ITEMS.length * RUNS.length;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 py-8 md:px-8 md:py-10">
        <header className="max-w-2xl">
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.03em] text-ink md:text-[2rem]">
            Lab
          </h1>
          <p className="mt-2 text-[0.95rem] leading-relaxed text-ink/70">
            Downshift against all-cloud and all-on-device, on {LAB_ITEMS.length} hand-labeled
            messages: {LAB_ITEMS.length - hard} easy or medium, {hard} hard, in {languages.length}{' '}
            languages. It runs here because Gemini Nano only runs in this browser.
          </p>
        </header>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button
            size="lg"
            className="h-10"
            disabled={!rt || running || !online}
            onClick={() => void start(RUNS.map((r) => r.kind))}
          >
            <Play /> Run all three
          </Button>
          {running && (
            <Button
              variant="outline"
              size="lg"
              className="h-10"
              onClick={() => (signal.current.stopped = true)}
            >
              <Square /> Stop after this message
            </Button>
          )}
          <label className="flex cursor-pointer items-center gap-2 text-[0.85rem] text-ink/80">
            <input
              type="checkbox"
              className="size-4 accent-indigo"
              checked={grade}
              disabled={running}
              onChange={(e) => setGrade(e.target.checked)}
            />
            Grade every reply with the cloud
            <span className="text-muted-foreground">(+{extraCalls} cloud calls)</span>
          </label>
        </div>
        <p className="mt-2 text-[0.78rem] text-muted-foreground">
          Uses the demo shop’s catalog, which the dataset is labeled against, and pauses the demo
          stream. Lab replies don’t appear in the inbox.
          {nanoMissing && ' Gemini Nano isn’t ready, so the on-device run will fail every message.'}
          {!online && ' You’re offline: the Lab needs the cloud.'}
        </p>

        <div className="mt-6 grid gap-3 md:grid-cols-3">
          {RUNS.map((r) => (
            <RunCard
              key={r.kind}
              kind={r.kind}
              name={r.name}
              about={r.about}
              record={results?.[r.kind] ?? null}
              progress={progress?.kind === r.kind ? progress : null}
              disabled={!rt || running || !online}
              onRun={() => void start([r.kind])}
            />
          ))}
        </div>

        {sums.length > 0 && (
          <>
            <Charts sums={sums} />
            <ResultsTable sums={sums} results={results!} />
            <ItemTable results={results!} />
          </>
        )}
      </div>
    </div>
  );
}

function RunCard({
  kind,
  name,
  about,
  record,
  progress,
  disabled,
  onRun,
}: {
  kind: RunKind;
  name: string;
  about: string;
  record: LabResults[RunKind] | null;
  progress: RunProgress | null;
  disabled: boolean;
  onRun: () => void;
}) {
  const active = progress !== null && progress.current !== null;
  return (
    <section className="flex flex-col rounded-2xl bg-background p-4 ring-1 ring-border">
      <div className="flex items-center gap-2">
        <span className="size-2.5 rounded-[3px]" style={{ background: RUN_COLOR[kind] }} />
        <h2 className="font-semibold tracking-[-0.01em]">{name}</h2>
      </div>
      <p className="mt-1 text-[0.82rem] leading-snug text-ink/65">{about}</p>
      <div className="mt-auto pt-4">
        {active ? (
          <div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <motion.div
                className="h-full rounded-full"
                style={{ background: RUN_COLOR[kind] }}
                animate={{ width: `${(progress.done / progress.total) * 100}%` }}
                transition={{ duration: 0.3, ease: EASE }}
              />
            </div>
            <p className="mt-2 flex items-center gap-1.5 text-[0.75rem] text-muted-foreground">
              <Loader2 className="size-3 shrink-0 animate-spin" />
              <span className="tabular shrink-0">
                {progress.done + 1}/{progress.total}
              </span>
              <span className="truncate">{progress.current}</span>
            </p>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.75rem] text-muted-foreground">
              {record?.finishedAt
                ? `${record.items.length} replies, ${relativeTime(record.finishedAt)} ago${record.graded ? ', graded' : ''}`
                : record
                  ? 'Stopped early'
                  : 'Not run yet'}
            </span>
            <Button variant="outline" size="sm" disabled={disabled} onClick={onRun}>
              <Play /> {record ? 'Run again' : 'Run'}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

/** Small multiples: one panel per metric, one labeled bar per setup. */
function Charts({ sums }: { sums: RunSummary[] }) {
  const cloudCost = sums.find((s) => s.kind === 'cloud')?.costUsd ?? null;
  const cost = (s: RunSummary) =>
    s.costUsd === null || !cloudCost ? null : (s.costUsd / cloudCost) * 100;
  const panels: { title: string; note: string; value: (s: RunSummary) => number | null }[] = [
    {
      title: 'Written on-device',
      note: 'Higher is cheaper and more private',
      value: (s) => s.onDevicePct,
    },
    {
      title: 'Required facts present',
      note: 'Price, size, delivery time…',
      value: (s) => s.factsPct,
    },
    {
      title: 'Cloud cost vs all-cloud',
      note: cloudCost ? 'Lower is better' : 'Needs the all-cloud run and prices',
      value: cost,
    },
  ];
  const name = (k: RunKind) => RUNS.find((r) => r.kind === k)!.name;
  return (
    <section aria-label="Results chart" className="mt-8 grid gap-3 md:grid-cols-3">
      {panels.map((p) => (
        <figure key={p.title} className="rounded-2xl bg-background p-4 ring-1 ring-border">
          <figcaption>
            <p className="font-semibold tracking-[-0.01em]">{p.title}</p>
            <p className="text-[0.75rem] text-muted-foreground">{p.note}</p>
          </figcaption>
          <div className="mt-3 space-y-2.5">
            {sums.map((s) => {
              const v = p.value(s);
              return (
                <Tooltip key={s.kind}>
                  <TooltipTrigger asChild>
                    <div
                      tabIndex={0}
                      className="rounded outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      <div className="flex items-baseline justify-between text-[0.78rem]">
                        <span className="text-ink/75">{name(s.kind)}</span>
                        <span className="tabular font-semibold text-ink">{fmtPct(v)}</span>
                      </div>
                      <div className="mt-1 h-2 rounded-r-[4px] bg-muted/60">
                        <motion.div
                          className="h-full rounded-r-[4px]"
                          style={{ background: RUN_COLOR[s.kind] }}
                          initial={{ width: 0 }}
                          animate={{ width: `${Math.min(100, v ?? 0)}%` }}
                          transition={{ duration: 0.6, ease: EASE }}
                        />
                      </div>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent>
                    {name(s.kind)}: {fmtPct(v)} ({s.n - s.errors} replies)
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </div>
        </figure>
      ))}
    </section>
  );
}

function ResultsTable({ sums, results }: { sums: RunSummary[]; results: LabResults }) {
  const cloudCost = sums.find((s) => s.kind === 'cloud')?.costUsd ?? null;
  const rows: [string, (s: RunSummary) => string][] = [
    ['Replies', (s) => `${s.n - s.errors}/${s.n}`],
    ['Written on-device', (s) => fmtPct(s.onDevicePct)],
    ['Required facts present', (s) => fmtPct(s.factsPct)],
    ['Grader pass rate', (s) => fmtPct(s.gradePassPct)],
    ['Average grade (1–5)', (s) => (s.avgScore === null ? '–' : s.avgScore.toFixed(2))],
    ['Cloud calls', (s) => String(s.cloudCalls)],
    ['Cascades', (s) => String(s.cascades)],
    ['First text, p50', (s) => fmtMs(s.firstTextP50)],
    ['First text, p95', (s) => fmtMs(s.firstTextP95)],
    [
      'Cloud cost vs all-cloud',
      (s) =>
        s.costUsd === null || !cloudCost ? '–' : `${Math.round((s.costUsd / cloudCost) * 100)}%`,
    ],
    ['Route matches label', (s) => fmtPct(s.routingPct)],
  ];
  const copy = async () => {
    await navigator.clipboard.writeText(toMarkdown(results));
    toast('Results copied as Markdown');
  };
  return (
    <section
      aria-label="Results table"
      className="mt-6 overflow-x-auto rounded-2xl bg-background ring-1 ring-border"
    >
      <div className="flex items-center justify-between gap-3 border-b px-5 py-3">
        <h2 className="font-semibold tracking-[-0.01em]">Results</h2>
        <Button variant="outline" size="sm" onClick={() => void copy()}>
          <Copy /> Copy as Markdown
        </Button>
      </div>
      <table className="w-full min-w-[520px] text-[0.85rem]">
        <thead>
          <tr className="text-left text-[0.75rem] text-muted-foreground">
            <th className="px-5 py-2 font-normal">Metric</th>
            {sums.map((s) => (
              <th key={s.kind} className="px-3 py-2 text-right font-medium text-ink">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="size-2 rounded-[2px]"
                    style={{ background: RUN_COLOR[s.kind] }}
                  />
                  {RUNS.find((r) => r.kind === s.kind)!.name}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, f]) => (
            <tr key={k} className="border-t border-border/70">
              <td className="px-5 py-2 text-ink/75">{k}</td>
              {sums.map((s) => (
                <td key={s.kind} className="tabular px-3 py-2 text-right font-medium">
                  {f(s)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Every message, every setup: where it was written and whether the facts were there. */
function ItemTable({ results }: { results: LabResults }) {
  const [open, setOpen] = useState(false);
  const runs = RUNS.filter((r) => results[r.kind]);
  return (
    <section className="mt-6 rounded-2xl bg-background ring-1 ring-border">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-5 py-3 text-left font-semibold tracking-[-0.01em] outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
        Every message
      </button>
      {open && (
        <div className="overflow-x-auto border-t">
          <table className="w-full min-w-[720px] text-[0.8rem]">
            <thead>
              <tr className="text-left text-[0.72rem] text-muted-foreground">
                <th className="px-5 py-2 font-normal">Message</th>
                <th className="px-3 py-2 font-normal">Label</th>
                {runs.map((r) => (
                  <th key={r.kind} className="px-3 py-2 font-medium text-ink">
                    {r.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {LAB_ITEMS.map((item) => (
                <tr key={item.id} className="border-t border-border/70 align-top">
                  <td className="max-w-80 px-5 py-2 text-ink/80">
                    <span className="line-clamp-2">{item.text}</span>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                    {item.difficulty}, {item.expectedRoute}
                  </td>
                  {runs.map((r) => {
                    const res = results[r.kind]!.items.find((x) => x.id === item.id);
                    if (!res)
                      return (
                        <td key={r.kind} className="px-3 py-2 text-muted-foreground">
                          –
                        </td>
                      );
                    return (
                      <td key={r.kind} className="px-3 py-2">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span
                              tabIndex={0}
                              className="inline-flex items-center gap-1.5 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                            >
                              {res.error ? (
                                <span className="text-urgent">error</span>
                              ) : (
                                <>
                                  <span
                                    className={
                                      res.servedBy === 'ON_DEVICE' ? 'text-device' : 'text-cloud'
                                    }
                                  >
                                    {res.cascade
                                      ? 'cascade'
                                      : res.servedBy === 'ON_DEVICE'
                                        ? 'device'
                                        : 'cloud'}
                                  </span>
                                  {res.factsOk ? (
                                    <Check
                                      className="size-3.5 text-device"
                                      aria-label="facts present"
                                    />
                                  ) : (
                                    <X
                                      className="size-3.5 text-urgent"
                                      aria-label="facts missing"
                                    />
                                  )}
                                  {res.grade && (
                                    <span className="tabular text-muted-foreground">
                                      {res.grade.score}/5
                                    </span>
                                  )}
                                </>
                              )}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-80 whitespace-pre-wrap">
                            {res.error ??
                              `${res.text}${res.missingFacts.length ? `\n\nMissing: ${res.missingFacts.join(', ')}` : ''}`}
                          </TooltipContent>
                        </Tooltip>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

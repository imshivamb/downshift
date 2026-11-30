import { cloudCostUsd, type DownshiftConfig, type RunResult } from '@imshivamb/downshift';
import dataset from '../../../../eval/dataset/messages.json';
import { getMeta, setMeta } from './db';
import type { Runtime } from './downshift';
import { DEMO_SHOP, getShop, setShop, shopFacts } from './shop';
import type { TaskName } from './tasks';

/**
 * The Lab: runs the labeled dataset (eval/dataset/messages.json) through three setups in
 * this browser, because Gemini Nano only runs here, and measures the difference.
 */

export interface LabItem {
  id: string;
  language: string;
  intent: string;
  difficulty: 'easy' | 'medium' | 'hard';
  expectedRoute: 'device' | 'cloud';
  text: string;
  /** Every group must be met by at least one of its strings. */
  requiredFacts: string[][];
}

export const LAB_ITEMS = dataset.items as LabItem[];

export type RunKind = 'cloud' | 'device' | 'downshift';

export const RUNS: { kind: RunKind; name: string; task: TaskName; about: string }[] = [
  {
    kind: 'cloud',
    name: 'All cloud',
    task: 'replyCloud',
    about: 'Every reply from cloud Gemini. The quality and cost baseline.',
  },
  {
    kind: 'device',
    name: 'All on-device',
    task: 'replyPrivate',
    about: 'Every reply from Gemini Nano, no checks or fallback. Free, but how good?',
  },
  {
    kind: 'downshift',
    name: 'Downshift',
    task: 'reply',
    about: 'Rules, triage, fact checks with cascade, and learned thresholds.',
  },
];

export interface ItemResult {
  id: string;
  text: string;
  route: string;
  reason: string;
  servedBy: 'ON_DEVICE' | 'IN_CLOUD' | null;
  /** Writing time, not counting time waiting for Nano. */
  latencyMs: number;
  firstTextMs: number;
  cascade: boolean;
  /** Cloud calls this answer used (a cascade uses one after the device attempt). */
  cloudCalls: number;
  costUsd: number | null;
  factsOk: boolean;
  missingFacts: string[];
  grade: { score: number; passed: boolean; issue: string } | null;
  error: string | null;
}

export interface RunRecord {
  kind: RunKind;
  startedAt: number;
  finishedAt: number | null;
  graded: boolean;
  items: ItemResult[];
}

export type LabResults = Partial<Record<RunKind, RunRecord>>;

// --- Facts ---

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[,\s₹]/g, '')
    .replace(/–/g, '-');

/** Single letters (sizes) must stand alone: "M" must not match "Meera". */
function contains(text: string, fact: string): boolean {
  if (/^[a-z]{1,2}$/i.test(fact)) return new RegExp(`\\b${fact}\\b`).test(text);
  return norm(text).includes(norm(fact));
}

export function checkFacts(text: string, groups: string[][]): { ok: boolean; missing: string[] } {
  const missing = groups.filter((g) => !g.some((f) => contains(text, f))).map((g) => g[0]!);
  return { ok: missing.length === 0, missing };
}

// --- Summary ---

export function percentile(xs: number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
}

export interface RunSummary {
  kind: RunKind;
  n: number;
  errors: number;
  onDevicePct: number | null;
  cloudCalls: number;
  cascades: number;
  factsPct: number | null;
  /** Grader results, when the run was graded. */
  gradePassPct: number | null;
  avgScore: number | null;
  firstTextP50: number | null;
  firstTextP95: number | null;
  latencyP50: number | null;
  costUsd: number | null;
  /** Agreement with the dataset's expected route (Downshift only). */
  routingPct: number | null;
}

const pctOf = (k: number, n: number) => (n ? (k / n) * 100 : null);

export function summarize(run: RunRecord, items: LabItem[] = LAB_ITEMS): RunSummary {
  const ok = run.items.filter((r) => !r.error);
  const graded = ok.filter((r) => r.grade);
  const costs = ok.map((r) => r.costUsd);
  const byId = new Map(items.map((i) => [i.id, i]));
  const routed = ok.filter((r) => byId.has(r.id));
  return {
    kind: run.kind,
    n: run.items.length,
    errors: run.items.length - ok.length,
    onDevicePct: pctOf(ok.filter((r) => r.servedBy === 'ON_DEVICE').length, ok.length),
    cloudCalls: ok.reduce((a, r) => a + r.cloudCalls, 0),
    cascades: ok.filter((r) => r.cascade).length,
    factsPct: pctOf(ok.filter((r) => r.factsOk).length, ok.length),
    gradePassPct: graded.length
      ? pctOf(graded.filter((r) => r.grade!.passed).length, graded.length)
      : null,
    avgScore: graded.length ? graded.reduce((a, r) => a + r.grade!.score, 0) / graded.length : null,
    firstTextP50: percentile(
      ok.map((r) => r.firstTextMs),
      50,
    ),
    firstTextP95: percentile(
      ok.map((r) => r.firstTextMs),
      95,
    ),
    latencyP50: percentile(
      ok.map((r) => r.latencyMs),
      50,
    ),
    costUsd: costs.some((c) => c === null) ? null : costs.reduce<number>((a, c) => a + c!, 0),
    routingPct:
      run.kind === 'downshift'
        ? pctOf(
            routed.filter(
              (r) =>
                (r.servedBy === 'ON_DEVICE' ? 'device' : 'cloud') === byId.get(r.id)!.expectedRoute,
            ).length,
            routed.length,
          )
        : null,
  };
}

const fmtPct = (v: number | null) => (v === null ? '–' : `${Math.round(v)}%`);
const fmtMs = (v: number | null) =>
  v === null ? '–' : v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} s`;

/** The results table as Markdown, for the README and the writeup. */
export function toMarkdown(results: LabResults, items: LabItem[] = LAB_ITEMS): string {
  const runs = RUNS.filter((r) => results[r.kind]);
  const sums = runs.map((r) => summarize(results[r.kind]!, items));
  const cloudCost = results.cloud ? summarize(results.cloud, items).costUsd : null;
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
  const head = `| | ${runs.map((r) => r.name).join(' | ')} |\n|---|${runs.map(() => '---').join('|')}|`;
  const body = rows.map(([k, f]) => `| ${k} | ${sums.map(f).join(' | ')} |`).join('\n');
  return `${head}\n${body}\n\n${items.length} hand-labeled messages (eval/dataset/messages.json), run in Chrome with Gemini Nano.`;
}

// --- Running ---

const LAB_KEY = 'lab-results';

export const loadResults = async () => (await getMeta<LabResults>(LAB_KEY)) ?? {};
export const saveResults = (r: LabResults) => setMeta(LAB_KEY, r);

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isQuota = (e: unknown) => /429|quota|rate limit|resource.?exhausted/i.test(errorText(e));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function toItem(item: LabItem, r: RunResult, config: DownshiftConfig): ItemResult {
  const facts = checkFacts(r.text, item.requiredFacts);
  const cascade = r.route === 'device->cloud';
  const inCloud = r.servedBy === 'IN_CLOUD';
  return {
    id: item.id,
    text: r.text,
    route: r.route,
    reason: r.reason,
    servedBy: r.servedBy,
    latencyMs: Math.max(0, r.latencyMs - r.timings.deviceQueueMs),
    firstTextMs: Math.max(0, r.timings.firstTextMs - r.timings.deviceQueueMs),
    cascade,
    cloudCalls: inCloud ? 1 : 0,
    costUsd: inCloud ? cloudCostUsd(r.tokens, config) : 0,
    factsOk: facts.ok,
    missingFacts: facts.missing,
    grade: null,
    error: null,
  };
}

export interface RunProgress {
  kind: RunKind;
  done: number;
  total: number;
  current: string | null;
}

/**
 * Runs one setup over the dataset, one message at a time, with the demo shop's facts
 * (the dataset is labeled against them). Resolves with the record; `signal` stops early.
 */
export async function runLab(
  rt: Runtime,
  kind: RunKind,
  opts: {
    grade: boolean;
    signal: { stopped: boolean };
    onProgress: (p: RunProgress, record: RunRecord) => void;
    items?: LabItem[];
  },
): Promise<RunRecord> {
  const items = opts.items ?? LAB_ITEMS;
  const run = RUNS.find((r) => r.kind === kind)!;
  const record: RunRecord = {
    kind,
    startedAt: Date.now(),
    finishedAt: null,
    graded: opts.grade,
    items: [],
  };
  const sellerShop = getShop();
  setShop(DEMO_SHOP);
  try {
    for (const [i, item] of items.entries()) {
      if (opts.signal.stopped) break;
      opts.onProgress({ kind, done: i, total: items.length, current: item.text }, record);
      const context = shopFacts();
      let result: ItemResult;
      try {
        let r: RunResult;
        try {
          r = await rt.ds.run(run.task, { input: item.text, context });
        } catch (e) {
          if (!isQuota(e)) throw e;
          await sleep(20_000); // free-tier rate limit: wait once, then retry
          r = await rt.ds.run(run.task, { input: item.text, context });
        }
        result = toItem(item, r, rt.rc.get());
        if (opts.grade && result.text) {
          const o = await rt.ds.spotCheck({
            task: 'reply',
            input: item.text,
            context,
            text: result.text,
            bucket: null, // grade only: Lab answers don't teach the router
          });
          if (o.grade) {
            result.grade = { score: o.grade.score, passed: !!o.passed, issue: o.grade.issue };
          }
        }
      } catch (e) {
        result = {
          id: item.id,
          text: '',
          route: '',
          reason: '',
          servedBy: null,
          latencyMs: 0,
          firstTextMs: 0,
          cascade: false,
          cloudCalls: 0,
          costUsd: 0,
          factsOk: false,
          missingFacts: [],
          grade: null,
          error: errorText(e),
        };
      }
      record.items.push(result);
    }
    record.finishedAt = Date.now();
    opts.onProgress(
      { kind, done: record.items.length, total: items.length, current: null },
      record,
    );
    return record;
  } finally {
    setShop(sellerShop);
  }
}

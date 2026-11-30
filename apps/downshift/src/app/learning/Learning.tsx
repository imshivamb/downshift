import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { motion } from 'motion/react';
import { Laptop, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import type { DownshiftConfig } from '@imshivamb/downshift';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { db, type SpotCheckRecord } from '@/lib/db';
import { relativeTime, TYPE_NAMES } from '@/lib/labels';
import { resetLearning, typeLearning, type TypeLearning } from '@/lib/learning';
import { useNow } from '@/lib/use-now';
import { navigate, useApp, type Tuning } from '@/lib/store';
import { SELLER_INTENTS } from '@/lib/tasks';

const EASE = [0.2, 0.8, 0.2, 1] as const;
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** The intent of an answer's routing bucket (`reply:size:2` -> `size`). */
const bucketIntent = (bucket: string | null | undefined) => bucket?.split(':')[1] ?? null;

/**
 * What Downshift has learned: for each question type, how Gemini Nano's replies fared in
 * cloud spot-checks, and where that type is routed now as a result.
 */
export function Learning() {
  const tuning = useApp((s) => s.tuning);
  const buckets = useLiveQuery(() => db.buckets.toArray(), []);
  const checks = useLiveQuery(() => db.spotchecks.orderBy('at').reverse().toArray(), []);
  const messages = useLiveQuery(() => db.messages.toArray(), []);

  if (!tuning || !buckets || !checks || !messages) return <div className="flex-1" />;
  const config = tuning.config;

  const byKey = new Map(buckets.map((b) => [b.key, b]));
  const types = SELLER_INTENTS.filter((i) => i !== 'spam').map((intent) => ({
    learning: typeLearning(intent, byKey.get(`reply:${intent}`), config),
    onDevice: messages.filter(
      (m) =>
        m.reply?.servedBy === 'ON_DEVICE' &&
        (bucketIntent(m.reply.bucket) ?? m.intent) === intent &&
        !m.spam,
    ).length,
    recent: checks.filter((c) => c.intent === intent).slice(0, 14),
  }));
  types.sort((a, b) => b.learning.n - a.learning.n || b.onDevice - a.onDevice);

  const seen = types.filter((t) => t.learning.n > 0 || t.onDevice > 0);
  const unseen = types.filter((t) => !seen.includes(t));
  const graded = checks.length;
  const passed = checks.filter((c) => c.passed).length;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 py-8 md:px-8 md:py-10">
        <header className="max-w-2xl">
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.03em] text-ink md:text-[2rem]">
            What Gemini Nano handles well
          </h1>
          <p className="mt-2 text-[0.95rem] leading-relaxed text-ink/70">
            The cloud grades a sample of the replies written on this laptop. Question types that
            pass keep going to Nano. Types that fail go to the cloud more often, until Nano earns
            them back.
          </p>
          <p className="tabular mt-4 text-[0.85rem] text-ink/75">
            {graded === 0 ? (
              'No replies graded yet.'
            ) : (
              <>
                <span className="font-semibold text-ink">{graded}</span>{' '}
                {graded === 1 ? 'reply' : 'replies'} graded,{' '}
                <span
                  className={cn(
                    'font-semibold',
                    passed / graded >= config.targetPassRate ? 'text-device' : 'text-cloud',
                  )}
                >
                  {pct(passed / graded)} passed
                </span>
                , against a {pct(config.targetPassRate)} target.
              </>
            )}
          </p>
        </header>

        <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section
            aria-label="Question types"
            className="overflow-hidden rounded-2xl bg-background ring-1 ring-border"
          >
            <div className="hidden grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,0.9fr)] gap-4 border-b px-5 py-2.5 text-[0.72rem] text-muted-foreground md:grid">
              <span>Question type</span>
              <span>Spot-checks, newest first</span>
              <span>Where it goes now</span>
            </div>
            {graded === 0 && <NoGradesYet config={config} />}
            <ul>
              {seen.map((t) => (
                <TypeRow key={t.learning.intent} {...t} config={config} />
              ))}
            </ul>
            {unseen.length > 0 && (
              <p className="border-t px-5 py-3.5 text-[0.8rem] text-muted-foreground">
                Not seen on this laptop yet:{' '}
                {unseen.map((t) => TYPE_NAMES[t.learning.intent]?.toLowerCase()).join(', ')}.
              </p>
            )}
          </section>

          <aside className="flex flex-col gap-6">
            <TuningCard tuning={tuning} />
            <LatestGrades checks={checks.slice(0, 8)} />
          </aside>
        </div>

        <footer className="mt-8 flex flex-col gap-3 border-t pt-5 text-[0.78rem] text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p className="max-w-[62ch]">
            What Downshift learns stays in this browser. Firestore only gets anonymous counts per
            question type (graded, passed), never message text or replies.
          </p>
          <ResetButton disabled={graded === 0 && buckets.length === 0} />
        </footer>
      </div>
    </div>
  );
}

function NoGradesYet({ config }: { config: DownshiftConfig }) {
  return (
    <div className="border-b bg-canvas/60 px-5 py-4 text-[0.85rem] leading-relaxed text-ink/75">
      Downshift grades {pct(config.spotCheckRate)} of on-device replies in the background. Play the
      demo stream, or open a reply written on this laptop and choose{' '}
      <span className="font-medium text-ink">Ask cloud to grade</span>.
    </div>
  );
}

const VERDICT: Record<TypeLearning['verdict'], { label: string; className: string }> = {
  ungraded: { label: 'Not graded yet', className: 'text-muted-foreground' },
  learning: { label: 'Learning', className: 'bg-indigo-soft text-indigo' },
  device: { label: 'Nano handles these', className: 'bg-device-soft text-device' },
  cloud: { label: 'Going to cloud more', className: 'bg-cloud-soft text-cloud' },
};

function TypeRow({
  learning: l,
  onDevice,
  recent,
  config,
}: {
  learning: TypeLearning;
  onDevice: number;
  recent: SpotCheckRecord[];
  config: DownshiftConfig;
}) {
  const v = VERDICT[l.verdict];
  const moved = Math.abs(l.threshold - l.baseThreshold) >= 0.005;
  return (
    <li
      className={cn(
        'grid grid-cols-1 gap-x-4 gap-y-2.5 border-b px-5 py-4 last:border-b-0 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,0.9fr)] md:items-center',
      )}
    >
      <div className="min-w-0">
        <p className="font-semibold tracking-[-0.01em] text-ink">{TYPE_NAMES[l.intent]}</p>
        <p className="tabular mt-0.5 flex items-center gap-1.5 text-[0.78rem] text-muted-foreground">
          <Laptop className="size-3" />
          {onDevice} on this laptop
          <span aria-hidden="true">·</span>
          {l.n} graded
        </p>
      </div>

      <GradeTrail recent={recent} learning={l} config={config} />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span
          className={cn(
            'inline-flex h-6 items-center rounded-full px-2.5 text-xs font-medium',
            v.className,
            l.verdict === 'ungraded' && 'px-0',
          )}
        >
          {l.verdict === 'learning' ? `Learning, ${l.n} of ${config.learningMinSamples}` : v.label}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              tabIndex={0}
              className="tabular rounded text-[0.75rem] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              {moved ? (
                <>
                  needs {l.baseThreshold.toFixed(2)} →{' '}
                  <span
                    className={cn(
                      'font-semibold',
                      l.threshold > l.baseThreshold ? 'text-cloud' : 'text-device',
                    )}
                  >
                    {l.threshold.toFixed(2)}
                  </span>
                </>
              ) : (
                `needs ${l.threshold.toFixed(2)}`
              )}
            </span>
          </TooltipTrigger>
          <TooltipContent className="max-w-64">
            Gemini Nano writes the reply when the message scores at least this.{' '}
            {moved
              ? l.threshold > l.baseThreshold
                ? 'Spot-checks raised it, so fewer of these go to Nano.'
                : 'Spot-checks lowered it, so more of these go to Nano.'
              : `It moves once a type has ${config.learningMinSamples} grades.`}
          </TooltipContent>
        </Tooltip>
      </div>
    </li>
  );
}

/** One tick per grade, newest first: green passed, marigold failed. Plus the pass rate. */
function GradeTrail({
  recent,
  learning: l,
  config,
}: {
  recent: SpotCheckRecord[];
  learning: TypeLearning;
  config: DownshiftConfig;
}) {
  if (l.n === 0) {
    return <span className="text-[0.78rem] text-muted-foreground/80">No spot-checks yet</span>;
  }
  const above = (l.passRate ?? 0) >= config.targetPassRate;
  return (
    <div className="flex items-center gap-3">
      <div
        className="flex h-5 items-end gap-[3px]"
        role="img"
        aria-label={`${l.passes} of ${l.n} spot-checks passed`}
      >
        {recent.map((c) => (
          <Tooltip key={c.id}>
            <TooltipTrigger asChild>
              <motion.span
                initial={{ scaleY: 0 }}
                animate={{ scaleY: 1 }}
                transition={{ type: 'spring', stiffness: 380, damping: 26 }}
                className={cn(
                  'block h-full w-[7px] origin-bottom rounded-[2px]',
                  c.passed ? 'bg-device' : 'bg-cloud',
                )}
              />
            </TooltipTrigger>
            <TooltipContent className="max-w-60">
              {c.grade.score}/5{c.grade.issue ? `: ${c.grade.issue}` : ', no issues'}
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
      <span
        className={cn('tabular text-[0.85rem] font-semibold', above ? 'text-device' : 'text-cloud')}
      >
        {pct(l.passRate ?? 0)}
      </span>
    </div>
  );
}

function TuningCard({ tuning }: { tuning: Tuning }) {
  const c = tuning.config;
  const rows: { key: keyof DownshiftConfig; label: string; value: string; hint: string }[] = [
    {
      key: 'thresholdDefault',
      label: 'Score Nano needs',
      value: c.thresholdDefault.toFixed(2),
      hint: 'ds_threshold_default',
    },
    {
      key: 'spotCheckRate',
      label: 'Replies graded',
      value: pct(c.spotCheckRate),
      hint: 'ds_spotcheck_rate',
    },
    {
      key: 'targetPassRate',
      label: 'Quality target',
      value: pct(c.targetPassRate),
      hint: 'ds_target_pass_rate',
    },
    {
      key: 'learningMinSamples',
      label: 'Grades before a type moves',
      value: String(c.learningMinSamples),
      hint: 'ds_learning_min_samples',
    },
  ];
  return (
    <section
      aria-label="Tuning from Remote Config"
      className="rounded-2xl bg-background p-5 ring-1 ring-border"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold tracking-[-0.01em]">Tuning</h2>
        <span className="flex items-center gap-1.5 text-[0.72rem] text-muted-foreground">
          <span
            className={cn(
              'size-1.5 rounded-full',
              tuning.live ? 'animate-pulse bg-device' : 'bg-muted-foreground/40',
            )}
          />
          {tuning.live ? 'Live from Remote Config' : 'Remote Config, not live'}
        </span>
      </div>
      <dl className="mt-3 space-y-0.5">
        {rows.map((r) => {
          const changed = tuning.changed.includes(r.key);
          return (
            <motion.div
              key={`${r.key}-${changed ? tuning.updatedAt : 0}`}
              initial={changed ? { backgroundColor: 'rgb(227 242 234 / 1)' } : false}
              animate={{ backgroundColor: 'rgb(227 242 234 / 0)' }}
              transition={{ duration: 2.4, ease: EASE }}
              className="-mx-2 flex items-baseline justify-between gap-3 rounded-md px-2 py-1.5"
            >
              <dt className="text-[0.82rem] text-ink/75">
                {r.label}
                <span className="block font-mono text-[0.66rem] text-muted-foreground">
                  {r.hint}
                </span>
              </dt>
              <dd className="tabular text-[0.95rem] font-semibold">{r.value}</dd>
            </motion.div>
          );
        })}
      </dl>
      <p className="mt-3 text-[0.75rem] leading-relaxed text-muted-foreground">
        {tuning.updatedAt
          ? `Updated ${relativeTime(tuning.updatedAt)} ago from the Firebase console. `
          : ''}
        Publish new values in the Firebase console and the next message uses them, no redeploy.
      </p>
    </section>
  );
}

function LatestGrades({ checks }: { checks: SpotCheckRecord[] }) {
  const set = useApp((s) => s.set);
  const now = useNow(checks[0]?.at ?? null);
  if (!checks.length) return null;
  return (
    <section
      aria-label="Latest grades"
      className="rounded-2xl bg-background p-5 ring-1 ring-border"
    >
      <h2 className="font-semibold tracking-[-0.01em]">Latest grades</h2>
      <ul className="mt-2 -mx-2">
        {checks.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              disabled={!c.messageId}
              onClick={() => {
                if (!c.messageId) return;
                set({ selectedId: c.messageId, showDetail: true, filter: 'all' });
                navigate('inbox');
              }}
              className="flex w-full gap-3 rounded-lg px-2 py-2 text-left outline-none hover:bg-canvas focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <span
                className={cn(
                  'tabular mt-0.5 flex h-6 w-9 shrink-0 items-center justify-center rounded-md text-[0.75rem] font-semibold',
                  c.passed ? 'bg-device-soft text-device' : 'bg-cloud-soft text-cloud',
                )}
              >
                {c.grade.score}/5
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2 text-[0.82rem]">
                  <span className="truncate font-medium text-ink">
                    {c.customer?.split(' ')[0] ?? 'A reply'}
                  </span>
                  <span className="truncate text-muted-foreground">
                    {TYPE_NAMES[c.intent] ?? c.intent}
                  </span>
                  <span className="tabular ml-auto shrink-0 text-[0.7rem] text-muted-foreground">
                    {relativeTime(c.at, now)}
                  </span>
                </span>
                <span className="mt-0.5 line-clamp-2 block text-[0.78rem] leading-snug text-ink/65">
                  {c.grade.issue || 'Correct and complete.'}
                  {c.manual && <span className="text-muted-foreground"> Asked by you.</span>}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ResetButton({ disabled }: { disabled: boolean }) {
  const [confirming, setConfirming] = useState(false);
  if (confirming) {
    return (
      <span className="flex items-center gap-2">
        <span className="text-ink/75">Forget every grade on this laptop?</span>
        <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
          Keep
        </Button>
        <Button
          size="sm"
          variant="destructive"
          onClick={async () => {
            await resetLearning();
            setConfirming(false);
            toast('Learning reset. Every question type starts from the default score.');
          }}
        >
          Forget
        </Button>
      </span>
    );
  }
  return (
    <Button variant="ghost" size="sm" disabled={disabled} onClick={() => setConfirming(true)}>
      <RotateCcw /> Reset learning
    </Button>
  );
}

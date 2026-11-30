import { motion } from 'motion/react';
import { cn } from 'cn';
import type { StoredMessage } from '@/lib/db';
import { markRead } from '@/lib/inbox';
import { formatSeconds } from '@/lib/labels';
import { navigate, useApp } from '@/lib/store';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * Live savings: what Downshift did with today's messages. The ribbon has one tick per
 * message in arrival order, coloured by where its reply was written.
 */
export function SavingsStrip({ messages }: { messages: StoredMessage[] }) {
  const live = useApp((s) => s.live);
  const selectedId = useApp((s) => s.selectedId);
  const set = useApp((s) => s.set);
  const open = (id: string) => {
    set({ selectedId: id, showDetail: true, filter: 'all' });
    void markRead(id);
  };
  const replies = messages.flatMap((m) => (m.reply && !m.spam ? [m.reply] : []));
  // Spam is handled on this laptop too: screened, with no reply and no cloud call.
  const screened = messages.filter((m) => m.spam).length;
  const handled = replies.length + screened;
  const onDevice = replies.filter((r) => r.servedBy === 'ON_DEVICE').length + screened;
  const cloudCalls = replies.filter(
    (r) => r.route === 'cloud' || r.route === 'device->cloud',
  ).length;
  const n = replies.length;
  const avg = (f: (r: (typeof replies)[number]) => number) =>
    n ? replies.reduce((a, r) => a + f(r), 0) / n : null;
  // latencyMs includes time spent waiting for Nano, which runs one call at a time.
  const avgTotalMs = avg((r) => r.latencyMs);
  const avgWaitMs = avg((r) => r.deviceQueueMs);
  const avgMs = avg((r) => Math.max(0, r.latencyMs - r.deviceQueueMs));
  const avgFirstMs = avg((r) => Math.max(0, r.firstTextMs - r.deviceQueueMs));
  const cascades = replies.some((r) => r.route === 'device->cloud');
  const graded = replies.filter((r) => r.spotCheck?.state === 'done');
  const gradedPass = graded.filter((r) => r.spotCheck?.passed).length;
  const gradePct = graded.length ? Math.round((gradedPass / graded.length) * 100) : null;
  const target = useApp((s) => s.tuning?.config.targetPassRate ?? 0.9);
  const pct = handled ? Math.round((onDevice / handled) * 100) : null;

  const ordered = [...messages].sort((a, b) => a.seq - b.seq);

  return (
    <section
      aria-label="Today's savings"
      className="flex flex-col gap-3 border-b bg-background px-4 py-3 md:flex-row md:items-center md:gap-6 md:px-5"
    >
      <dl className="grid shrink-0 grid-cols-3 gap-x-5 gap-y-2 sm:grid-cols-5 sm:gap-x-7">
        <Metric label="Handled" value={handled ? String(handled) : '0'} />
        <Metric
          label="On this laptop"
          value={pct === null ? '–' : `${pct}%`}
          tone={pct === null ? undefined : 'device'}
        />
        <Metric
          label="Cloud calls"
          value={String(cloudCalls)}
          tone={cloudCalls ? 'cloud' : undefined}
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <div
              tabIndex={0}
              className="rounded outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <Metric
                label="Avg reply"
                value={avgMs === null ? '–' : formatSeconds(avgMs)}
                note={
                  avgTotalMs !== null && avgWaitMs !== null && avgWaitMs >= 100
                    ? `${formatSeconds(avgTotalMs)} incl. ${formatSeconds(avgWaitMs)} waiting`
                    : undefined
                }
              />
            </div>
          </TooltipTrigger>
          <TooltipContent className="max-w-64">
            {avgMs === null
              ? 'Time to write a reply, not counting time waiting for Gemini Nano'
              : `Writing time per reply. Gemini Nano drafts one message at a time, so at speed messages also wait their turn${
                  avgFirstMs !== null ? `. First words after ${formatSeconds(avgFirstMs)}` : ''
                }.`}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={() => navigate('learning')}
              className="rounded text-left outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <Metric
                label="Spot-checks"
                value={gradePct === null ? '–' : `${gradePct}%`}
                tone={gradePct === null ? undefined : gradePct >= target * 100 ? 'device' : 'cloud'}
                note={graded.length ? `passed, of ${graded.length} graded` : undefined}
              />
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-64">
            The cloud grades a sample of on-device replies, and Downshift learns from the grades.
            Open Learning to see which questions Nano handles well.
          </TooltipContent>
        </Tooltip>
      </dl>

      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex items-center justify-between gap-3 text-[0.72rem] text-muted-foreground">
          <span>Every message today, oldest first</span>
          <span className="flex items-center gap-3">
            <Key className="bg-device" label="On this laptop" />
            <Key className="bg-cloud" label="Cloud" />
            {cascades && <Key className="bg-cloud" split label="Double-checked by cloud" />}
            {screened > 0 && <Key className="bg-device/30" label="Spam, no reply" />}
          </span>
        </div>
        <div
          className="flex h-5 items-end gap-[3px]"
          role="group"
          aria-label={`${onDevice} of ${handled} messages handled on this laptop. Select a tick to open its message.`}
        >
          {ordered.length === 0 && <div className="h-1.5 w-full rounded-full bg-muted" />}
          {ordered.map((m) => {
            const r = m.spam ? null : m.reply;
            const working = !!live[m.id];
            const cascade = r?.route === 'device->cloud';
            return (
              <motion.button
                type="button"
                key={m.id}
                onClick={() => open(m.id)}
                title={`${m.customer}${r ? (cascade ? ': double-checked by cloud' : r.servedBy === 'ON_DEVICE' ? ': on this laptop' : ': cloud') : m.spam ? ': spam' : ''}`}
                aria-label={`Open ${m.customer}'s message`}
                initial={{ scaleY: 0, opacity: 0 }}
                animate={{ scaleY: 1, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 380, damping: 26 }}
                className={cn(
                  'relative h-full max-w-6 min-w-[3px] flex-1 origin-bottom cursor-pointer overflow-hidden rounded-[3px] outline-none transition-[filter] hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring/60',
                  m.id === selectedId && 'ring-2 ring-ink/70 ring-offset-1',
                  !r &&
                    (working ? 'animate-pulse bg-indigo/30' : m.spam ? 'bg-device/30' : 'bg-muted'),
                  r && (r.servedBy === 'ON_DEVICE' ? 'bg-device' : 'bg-cloud'),
                )}
              >
                {cascade && <span className="absolute inset-x-0 bottom-0 h-1/3 bg-device" />}
              </motion.button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function Metric({
  label,
  value,
  tone,
  note,
}: {
  label: string;
  value: string;
  tone?: 'device' | 'cloud';
  note?: string | undefined;
}) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-[0.72rem] text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'tabular text-xl leading-tight font-semibold tracking-[-0.02em]',
          tone === 'device' && 'text-device',
          tone === 'cloud' && 'text-cloud',
        )}
      >
        {value}
      </dd>
      {note && <dd className="tabular truncate text-[0.68rem] text-muted-foreground">{note}</dd>}
    </div>
  );
}

function Key({ className, label, split }: { className: string; label: string; split?: boolean }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn('relative size-2 overflow-hidden rounded-[2px]', className)}>
        {split && <span className="absolute inset-x-0 bottom-0 h-1/3 bg-device" />}
      </span>
      {label}
    </span>
  );
}

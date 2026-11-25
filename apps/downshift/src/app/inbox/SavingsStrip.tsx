import { motion } from 'motion/react';
import { cn } from 'cn';
import type { StoredMessage } from '@/lib/db';
import { formatSeconds } from '@/lib/labels';
import { useApp } from '@/lib/store';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * Live savings: what Downshift did with today's messages. The ribbon has one tick per
 * message in arrival order, coloured by where its reply was written.
 */
export function SavingsStrip({ messages }: { messages: StoredMessage[] }) {
  const live = useApp((s) => s.live);
  const replies = messages.flatMap((m) => (m.reply && !m.spam ? [m.reply] : []));
  // Spam is handled on this laptop too: screened, with no reply and no cloud call.
  const screened = messages.filter((m) => m.spam).length;
  const handled = replies.length + screened;
  const onDevice = replies.filter((r) => r.servedBy === 'ON_DEVICE').length + screened;
  const cloudCalls = replies.filter(
    (r) => r.route === 'cloud' || r.route === 'device->cloud',
  ).length;
  const n = replies.length;
  const avgMs = n ? replies.reduce((a, r) => a + r.latencyMs, 0) / n : null;
  const avgFirstMs = n ? replies.reduce((a, r) => a + r.firstTextMs, 0) / n : null;
  const pct = handled ? Math.round((onDevice / handled) * 100) : null;

  const ordered = [...messages].sort((a, b) => a.seq - b.seq);

  return (
    <section
      aria-label="Today's savings"
      className="flex flex-col gap-3 border-b bg-background px-4 py-3 md:flex-row md:items-center md:gap-6 md:px-5"
    >
      <dl className="grid shrink-0 grid-cols-4 gap-x-5 gap-y-1 sm:gap-x-7">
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
              <Metric label="Avg reply" value={avgMs === null ? '–' : formatSeconds(avgMs)} />
            </div>
          </TooltipTrigger>
          <TooltipContent>
            {avgFirstMs === null
              ? 'Time from arrival in the queue to a finished reply'
              : `First words appear after ${formatSeconds(avgFirstMs)} on average`}
          </TooltipContent>
        </Tooltip>
      </dl>

      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex items-center justify-between gap-3 text-[0.72rem] text-muted-foreground">
          <span>Every message today, oldest first</span>
          <span className="flex items-center gap-3">
            <Key className="bg-device" label="On this laptop" />
            <Key className="bg-cloud" label="Cloud" />
            {screened > 0 && <Key className="bg-device/30" label="Spam, no reply" />}
          </span>
        </div>
        <div
          className="flex h-5 items-end gap-[3px]"
          role="img"
          aria-label={`${onDevice} of ${handled} messages handled on this laptop`}
        >
          {ordered.length === 0 && <div className="h-1.5 w-full rounded-full bg-muted" />}
          {ordered.map((m) => {
            const r = m.spam ? null : m.reply;
            const working = !!live[m.id];
            const cascade = r?.route === 'device->cloud';
            return (
              <motion.span
                key={m.id}
                initial={{ scaleY: 0, opacity: 0 }}
                animate={{ scaleY: 1, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 380, damping: 26 }}
                className={cn(
                  'relative h-full max-w-6 min-w-[3px] flex-1 origin-bottom overflow-hidden rounded-[3px]',
                  !r &&
                    (working ? 'animate-pulse bg-indigo/30' : m.spam ? 'bg-device/30' : 'bg-muted'),
                  r && (r.servedBy === 'ON_DEVICE' ? 'bg-device' : 'bg-cloud'),
                )}
              >
                {cascade && <span className="absolute inset-x-0 bottom-0 h-1/3 bg-device" />}
              </motion.span>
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
}: {
  label: string;
  value: string;
  tone?: 'device' | 'cloud';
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
    </div>
  );
}

function Key({ className, label }: { className: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn('size-2 rounded-[2px]', className)} />
      {label}
    </span>
  );
}

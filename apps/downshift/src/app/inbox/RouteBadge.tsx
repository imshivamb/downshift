import { Cloud, Laptop, Loader2 } from 'lucide-react';
import { motion } from 'motion/react';
import { cn } from 'cn';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import type { Language, ReplyRecord } from '@/lib/db';
import { formatSeconds, routeLabel } from '@/lib/labels';
import type { LiveDraft } from '@/lib/store';

const SIDE_STYLE = {
  device: 'bg-device-soft text-device ring-device/15',
  cloud: 'bg-cloud-soft text-cloud ring-cloud/20',
  pending: 'bg-muted text-muted-foreground ring-border',
} as const;

function Pill({
  tone,
  icon,
  children,
  className,
  layoutId,
}: {
  tone: keyof typeof SIDE_STYLE;
  icon: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  layoutId?: string;
}) {
  return (
    <motion.span
      layout
      {...(layoutId ? { layoutId } : {})}
      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
      className={cn(
        'inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset',
        SIDE_STYLE[tone],
        className,
      )}
    >
      {icon}
      {children}
    </motion.span>
  );
}

/** The badge for a finished reply, with the routing details on hover. */
export function RouteBadge({
  reply,
  language,
  layoutId,
}: {
  reply: ReplyRecord;
  language?: Language;
  layoutId?: string;
}) {
  const label = routeLabel(reply.route, reply.reason, language);
  const device = label.side === 'device';
  return (
    <HoverCard openDelay={150} closeDelay={80}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          className="rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          aria-label={`${device ? 'On-device' : 'Cloud'}, ${label.short}. Show routing details`}
        >
          <Pill
            tone={label.side}
            {...(layoutId ? { layoutId } : {})}
            icon={device ? <Laptop className="size-3.5" /> : <Cloud className="size-3.5" />}
          >
            {device ? 'On-device' : 'Cloud'}
            <span className="opacity-50">·</span>
            {label.short}
          </Pill>
        </button>
      </HoverCardTrigger>
      <HoverCardContent align="start" className="w-80 p-0">
        <RouteDetails reply={reply} {...(language ? { language } : {})} />
      </HoverCardContent>
    </HoverCard>
  );
}

function RouteDetails({ reply, language }: { reply: ReplyRecord; language?: Language }) {
  const label = routeLabel(reply.route, reply.reason, language);
  const device = label.side === 'device';
  const failed = reply.checks?.failed ?? [];
  const wait = reply.deviceQueueMs;
  const rows: [string, string][] = [
    ['Written in', formatSeconds(Math.max(0, reply.latencyMs - wait))],
    ['First words after', formatSeconds(Math.max(0, reply.firstTextMs - wait))],
  ];
  if (wait >= 100) {
    rows.push(['Waited for Nano', formatSeconds(wait)]);
    rows.push(['Ready after', formatSeconds(reply.latencyMs)]);
  }
  if (reply.checks) {
    rows.push([
      reply.checks.advisory ? 'Checks (for info)' : 'Fact checks',
      failed.length ? `${failed.length} flagged` : 'all passed',
    ]);
  }
  rows.push([
    device ? 'Cloud call it replaced' : 'Tokens',
    `${reply.tokens.input} in, ${reply.tokens.output} out${reply.tokens.estimated ? ' (est.)' : ''}`,
  ]);
  const d = reply.decision;
  if (d) {
    rows.push(['Router score', `${d.score.toFixed(2)} (needs ${d.threshold.toFixed(2)})`]);
    if (Math.abs(d.learnedAdjustment) >= 0.005) {
      rows.push([
        'Learned from spot-checks',
        `${d.learnedAdjustment > 0 ? '+' : ''}${d.learnedAdjustment.toFixed(2)} to the score needed`,
      ]);
    }
  }
  const sc = reply.spotCheck;
  if (sc?.state === 'done') rows.push(['Cloud spot-check', `${sc.score}/5`]);
  if (sc?.state === 'queued') rows.push(['Cloud spot-check', 'grading…']);
  if (reply.costAvoidedUsd !== null && reply.costAvoidedUsd > 0) {
    rows.push(['Cloud cost avoided', `$${reply.costAvoidedUsd.toFixed(5)}`]);
  }
  return (
    <div className="text-sm">
      <div
        className={cn('rounded-t-lg px-4 pt-3.5 pb-3', device ? 'bg-device-soft' : 'bg-cloud-soft')}
      >
        <p className={cn('font-semibold', device ? 'text-device' : 'text-cloud')}>
          {device ? 'Written on this laptop' : 'Written in the cloud'}
        </p>
        <p className="mt-0.5 text-[0.8rem] leading-snug text-ink/75">{label.explain}</p>
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 px-4 py-3 text-[0.8rem]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="tabular text-right font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      {failed.length > 0 && (
        <ul className="space-y-1 border-t px-4 py-2.5 text-[0.78rem] text-muted-foreground">
          {failed.map((f) => (
            <li key={f.check}>
              <span className="font-medium text-ink">{f.check}</span>: {f.detail}
            </li>
          ))}
        </ul>
      )}
      {reply.cloudFallback && (
        <p className="border-t px-4 py-2.5 text-[0.78rem] text-muted-foreground">
          Cloud error: {reply.cloudFallback}
        </p>
      )}
      <p className="border-t px-4 py-2 text-[0.72rem] text-muted-foreground">
        Router reason <code className="rounded bg-muted px-1 py-px font-mono">{reply.reason}</code>
      </p>
    </div>
  );
}

/** The badge while Downshift is still working on the message. */
export function LiveBadge({
  live,
  language,
  layoutId,
}: {
  live: LiveDraft;
  language?: Language;
  layoutId?: string;
}) {
  const lid = layoutId ? { layoutId } : {};
  if (live.reason?.startsWith('triage:skip')) {
    return (
      <Pill tone="device" {...lid} icon={<Loader2 className="size-3.5 animate-spin" />}>
        On-device<span className="opacity-50">·</span>screening
      </Pill>
    );
  }
  if (live.phase === 'cascade') {
    return (
      <Pill tone="cloud" {...lid} icon={<Loader2 className="size-3.5 animate-spin" />}>
        Double-checking with cloud
      </Pill>
    );
  }
  if (live.side === 'cloud') {
    const label = routeLabel('cloud', live.reason ?? '', language);
    return (
      <Pill tone="cloud" {...lid} icon={<Loader2 className="size-3.5 animate-spin" />}>
        Cloud<span className="opacity-50">·</span>
        {label.short}
      </Pill>
    );
  }
  if (live.side === 'device') {
    return (
      <Pill tone="device" {...lid} icon={<Loader2 className="size-3.5 animate-spin" />}>
        On-device<span className="opacity-50">·</span>writing
      </Pill>
    );
  }
  return (
    <Pill tone="pending" {...lid} icon={<Loader2 className="size-3.5 animate-spin" />}>
      Reading the message
    </Pill>
  );
}

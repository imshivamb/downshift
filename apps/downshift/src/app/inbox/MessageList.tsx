import { AnimatePresence, motion } from 'motion/react';
import { Archive, Ban, Check, Cloud, Flag, Laptop } from 'lucide-react';
import { cn } from 'cn';
import type { StoredMessage } from '@/lib/db';
import { INTENT_LABELS, LANGUAGE_LABELS, relativeTime } from '@/lib/labels';
import { useShop } from '@/lib/shop-store';
import { useNow } from '@/lib/use-now';
import { useApp, type Filter } from '@/lib/store';
import { ChannelIcon } from './ChannelIcon';
import { StreamControls } from './StreamControls';

const needsReview = (m: StoredMessage) => m.status === 'ready';
const isDone = (m: StoredMessage) => m.status === 'sent' || m.status === 'archived';

const FILTERS: { value: Filter; label: string; test: (m: StoredMessage) => boolean }[] = [
  { value: 'all', label: 'All', test: () => true },
  { value: 'review', label: 'Needs review', test: needsReview },
  { value: 'done', label: 'Done', test: isDone },
];

export function MessageList({
  messages,
  onSelect,
}: {
  messages: StoredMessage[];
  onSelect: (id: string) => void;
}) {
  const filter = useApp((s) => s.filter);
  const selectedId = useApp((s) => s.selectedId);
  const set = useApp((s) => s.set);
  const now = useNow(messages.length ? Math.max(...messages.map((m) => m.receivedAt)) : null);

  const active = FILTERS.find((f) => f.value === filter)!;
  const shown = messages.filter(active.test).sort((a, b) => b.receivedAt - a.receivedAt);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5">
        <div role="tablist" aria-label="Filter messages" className="flex gap-0.5">
          {FILTERS.map((f) => {
            const count = messages.filter(f.test).length;
            const selected = f.value === filter;
            return (
              <button
                key={f.value}
                role="tab"
                aria-selected={selected}
                onClick={() => set({ filter: f.value })}
                className={cn(
                  'flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[0.8rem] font-medium text-muted-foreground transition-colors outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-ring/50',
                  selected && 'bg-indigo-soft text-indigo hover:text-indigo',
                )}
              >
                {f.label}
                {f.value !== 'all' && count > 0 && (
                  <span className="tabular text-[0.7rem] opacity-70">{count}</span>
                )}
              </button>
            );
          })}
        </div>
        <StreamControls />
      </div>

      <ul className="min-h-0 flex-1 overflow-y-auto" aria-label="Messages">
        <AnimatePresence initial={false}>
          {shown.map((m) => (
            <motion.li
              key={m.id}
              layout="position"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            >
              <Row msg={m} selected={m.id === selectedId} now={now} onSelect={onSelect} />
            </motion.li>
          ))}
        </AnimatePresence>
        {shown.length === 0 && <EmptyList filter={filter} total={messages.length} />}
      </ul>
    </div>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

function Row({
  msg,
  selected,
  now,
  onSelect,
}: {
  msg: StoredMessage;
  selected: boolean;
  now: number;
  onSelect: (id: string) => void;
}) {
  const live = useApp((s) => s.live[msg.id]);
  const position = useApp((s) => s.queue.indexOf(msg.id));
  return (
    <button
      type="button"
      onClick={() => onSelect(msg.id)}
      aria-current={selected ? 'true' : undefined}
      className={cn(
        'relative flex w-full gap-3 border-b border-border/70 px-3.5 py-3 text-left transition-colors outline-none hover:bg-canvas focus-visible:bg-canvas focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset',
        selected && 'bg-indigo-soft/70 hover:bg-indigo-soft/70',
      )}
    >
      {selected && <span className="absolute inset-y-2 left-0 w-[3px] rounded-r bg-indigo" />}
      <span className="relative mt-0.5 block h-9 shrink-0">
        <span className="flex size-9 items-center justify-center rounded-full bg-secondary text-[0.75rem] font-semibold text-ink/70">
          {initials(msg.customer)}
        </span>
        <span className="absolute -right-1 -bottom-1 flex size-[18px] items-center justify-center rounded-full bg-background text-ink/70 ring-1 ring-border">
          <ChannelIcon channel={msg.channel} className="size-[11px]" />
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span
            className={cn(
              'truncate text-[0.9rem]',
              msg.unread ? 'font-semibold text-ink' : 'font-medium text-ink/85',
            )}
          >
            {msg.customer}
          </span>
          {msg.unread && (
            <span
              className="size-1.5 shrink-0 translate-y-[-2px] rounded-full bg-indigo"
              aria-label="Unread"
            />
          )}
          <span className="tabular ml-auto shrink-0 text-[0.72rem] text-muted-foreground">
            {relativeTime(msg.receivedAt, now)}
          </span>
        </span>
        <span
          className={cn(
            'mt-0.5 line-clamp-2 text-[0.82rem] leading-snug',
            msg.unread ? 'text-ink/80' : 'text-muted-foreground',
          )}
        >
          {msg.text}
        </span>
        <span className="mt-2 flex items-center gap-1.5 text-[0.7rem]">
          <Tag>{INTENT_LABELS[msg.intent] ?? msg.intent}</Tag>
          {msg.priority === 'high' && (
            <span className="flex items-center gap-1 font-medium text-urgent">
              <span className="size-1.5 rounded-full bg-urgent" />
              Urgent
            </span>
          )}
          {msg.priority === 'low' && <span className="text-muted-foreground">Low</span>}
          {msg.language !== 'en' && (
            <span className="text-muted-foreground">{LANGUAGE_LABELS[msg.language]}</span>
          )}
          <span className="ml-auto">
            <RowStatus msg={msg} working={!!live} side={live?.side ?? null} position={position} />
          </span>
        </span>
      </span>
    </button>
  );
}

function Tag({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-[5px] bg-secondary px-1.5 py-px font-medium text-ink/70">
      {children}
    </span>
  );
}

function RowStatus({
  msg,
  working,
  side,
  position,
}: {
  msg: StoredMessage;
  working: boolean;
  side: 'device' | 'cloud' | null;
  position: number;
}) {
  if (working) {
    return (
      <span
        className={cn(
          'ds-shimmer rounded px-1 font-medium',
          side === 'cloud' ? 'text-cloud' : 'text-indigo',
        )}
      >
        Drafting…
      </span>
    );
  }
  if (msg.status === 'queued') {
    return (
      <span className="text-muted-foreground">
        {position >= 0 ? `In line, ${position + 1}` : 'In line'}
      </span>
    );
  }
  if (msg.status === 'archived') {
    return (
      <span className="flex items-center gap-1 text-muted-foreground">
        <Archive className="size-3" /> Archived
      </span>
    );
  }
  if (msg.spam) {
    return (
      <span className="flex items-center gap-1 text-muted-foreground">
        <Ban className="size-3" /> No reply
      </span>
    );
  }
  if (msg.status === 'sent') {
    return (
      <span className="flex items-center gap-1 text-muted-foreground">
        <Check className="size-3" /> Sent
      </span>
    );
  }
  if (msg.error) return <span className="font-medium text-urgent">Needs a retry</span>;
  if (msg.needsReview) {
    return (
      <span className="flex items-center gap-1 font-medium text-cloud">
        <Flag className="size-3" /> Review
      </span>
    );
  }
  if (!msg.reply) return null;
  return msg.reply.servedBy === 'ON_DEVICE' ? (
    <span className="flex items-center gap-1 font-medium text-device">
      <Laptop className="size-3" /> On-device
    </span>
  ) : (
    <span className="flex items-center gap-1 font-medium text-cloud">
      <Cloud className="size-3" /> Cloud
    </span>
  );
}

function EmptyList({ filter, total }: { filter: Filter; total: number }) {
  const shop = useShop();
  const text =
    total === 0
      ? `No messages yet. Press Play live to replay a day of ${shop.name}’s DMs.`
      : filter === 'review'
        ? 'Nothing waiting. Every drafted reply has been sent.'
        : 'Nothing done yet. Replies you mark as sent and spam you archive land here.';
  return <li className="px-6 py-12 text-center text-sm text-muted-foreground">{text}</li>;
}

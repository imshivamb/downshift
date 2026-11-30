import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Archive,
  ArrowLeft,
  Ban,
  Check,
  ChevronDown,
  CircleCheck,
  CircleAlert,
  GraduationCap,
  Loader2,
  Copy,
  Flag,
  Laptop,
  PenLine,
  RefreshCw,
  Send,
  Undo2,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { StoredMessage } from '@/lib/db';
import { archive, gradeReply, markSent, regenerate, replyAnyway, saveEdit } from '@/lib/inbox';
import { CHANNEL_NAMES, INTENT_LABELS, LANGUAGE_LABELS, timeAgo, TYPE_NAMES } from '@/lib/labels';
import { useApp, type LiveDraft } from '@/lib/store';
import { useNow } from '@/lib/use-now';
import { ChannelIcon } from './ChannelIcon';
import { LiveBadge, RouteBadge } from './RouteBadge';

const EASE = [0.2, 0.8, 0.2, 1] as const;

export function MessageDetail({ msg, onBack }: { msg: StoredMessage; onBack: () => void }) {
  const live = useApp((s) => s.live[msg.id]);
  const position = useApp((s) => s.queue.indexOf(msg.id));
  const hindi = msg.language === 'hi';
  const now = useNow(msg.receivedAt);

  return (
    <article className="flex h-full min-h-0 flex-col" aria-label={`Message from ${msg.customer}`}>
      <header className="flex items-center gap-3 border-b px-4 py-3 md:px-6">
        <Button
          variant="ghost"
          size="icon-sm"
          className="md:hidden"
          onClick={onBack}
          aria-label="Back to messages"
        >
          <ArrowLeft />
        </Button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold tracking-[-0.01em]">{msg.customer}</h2>
          <p className="flex items-center gap-1.5 truncate text-[0.78rem] text-muted-foreground">
            <ChannelIcon channel={msg.channel} className="size-3" />
            {CHANNEL_NAMES[msg.channel]}
            <span aria-hidden="true">/</span>
            <span className="truncate">{msg.handle}</span>
          </p>
        </div>
        <div className="hidden items-center gap-2 text-[0.75rem] sm:flex">
          <span className="rounded-md bg-secondary px-2 py-0.5 font-medium text-ink/75">
            {INTENT_LABELS[msg.intent] ?? msg.intent}
          </span>
          {msg.priority === 'high' && (
            <span className="rounded-md bg-urgent-soft px-2 py-0.5 font-medium text-urgent">
              Urgent
            </span>
          )}
          {msg.language !== 'en' && (
            <span className="rounded-md bg-secondary px-2 py-0.5 text-ink/75">
              {LANGUAGE_LABELS[msg.language]}
            </span>
          )}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-2xl flex-col gap-7 px-4 py-6 md:px-8 md:py-8">
          <section aria-label="Customer message">
            <p className="mb-2 text-[0.75rem] text-muted-foreground">
              {msg.customer.split(' ')[0]} wrote {timeAgo(msg.receivedAt, now)}
            </p>
            <div
              lang={hindi ? 'hi' : undefined}
              className={cn(
                'max-w-[60ch] rounded-2xl rounded-tl-md bg-canvas px-4 py-3 text-[0.95rem] leading-relaxed text-ink whitespace-pre-wrap',
                hindi && 'leading-loose',
              )}
            >
              {msg.text}
            </div>
          </section>

          {(msg.spam || msg.status === 'archived') && !live ? (
            <SpamPanel key={msg.id} msg={msg} />
          ) : (
            <ReplyPanel key={msg.id} msg={msg} live={live} position={position} />
          )}
        </div>
      </div>
    </article>
  );
}

function ReplyPanel({
  msg,
  live,
  position,
}: {
  msg: StoredMessage;
  live: LiveDraft | undefined;
  position: number;
}) {
  const [editing, setEditing] = useState(false);
  const [showDraft, setShowDraft] = useState(false);
  const reply = msg.reply;
  const working = !!live || msg.status === 'queued' || msg.status === 'drafting';
  const text = msg.edited ?? reply?.text ?? '';
  const sent = msg.status === 'sent';

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    toast('Reply copied');
  };

  return (
    <section aria-label="Drafted reply" aria-live="polite" aria-busy={working}>
      <div className="mb-2 flex min-h-6 flex-wrap items-center gap-2">
        <p className="text-[0.75rem] text-muted-foreground">Your reply</p>
        <span className="ml-auto flex items-center gap-2">
          {msg.edited && !working && (
            <span className="flex items-center gap-1 text-[0.72rem] text-muted-foreground">
              <PenLine className="size-3" /> Edited by you
            </span>
          )}
          {live ? (
            <LiveBadge live={live} language={msg.language} layoutId={`badge-${msg.id}`} />
          ) : reply && !working ? (
            <RouteBadge reply={reply} language={msg.language} layoutId={`badge-${msg.id}`} />
          ) : null}
        </span>
      </div>

      <div
        className={cn(
          'relative overflow-hidden rounded-2xl rounded-tr-md bg-background ring-1 ring-border transition-shadow',
          'shadow-[0_1px_2px_rgb(23_27_52/0.05),0_12px_32px_-18px_rgb(43_58_143/0.35)]',
          sent && 'opacity-80',
        )}
      >
        <motion.div layout transition={{ duration: 0.35, ease: EASE }} className="px-5 py-4">
          <AnimatePresence mode="popLayout" initial={false}>
            {working ? (
              <WorkingBody key="working" msg={msg} live={live} position={position} />
            ) : msg.error ? (
              <motion.div key="error" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                <p className="text-sm font-medium text-urgent">This reply couldn’t be drafted.</p>
                <p className="mt-1 text-sm text-muted-foreground">{msg.error}</p>
              </motion.div>
            ) : editing ? (
              <EditBody
                key="edit"
                initial={text}
                onCancel={() => setEditing(false)}
                onSave={async (t) => {
                  await saveEdit(msg, t);
                  setEditing(false);
                  toast('Edit saved');
                }}
              />
            ) : (
              <motion.p
                key={`final-${reply?.at ?? 0}`}
                initial={{ opacity: 0, filter: 'blur(6px)', y: 4 }}
                animate={{ opacity: 1, filter: 'blur(0px)', y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.45, ease: EASE }}
                className="text-[0.95rem] leading-relaxed whitespace-pre-wrap text-ink"
              >
                {text}
              </motion.p>
            )}
          </AnimatePresence>
        </motion.div>
      </div>

      {msg.needsReview && !working && !sent && (
        <div className="mt-3 flex items-start gap-2.5 rounded-xl bg-cloud-soft px-3.5 py-2.5 text-[0.82rem] text-ink/85">
          <Flag className="mt-0.5 size-3.5 shrink-0 text-cloud" />
          <p>
            <span className="font-semibold text-cloud">Review before sending.</span>{' '}
            {msg.needsReview}
          </p>
        </div>
      )}

      {!working && !editing && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {reply && !msg.error && (
            <>
              <Button variant="outline" size="sm" onClick={() => void copy()}>
                <Copy /> Copy
              </Button>
              {!sent && (
                <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                  <PenLine /> Edit
                </Button>
              )}
            </>
          )}
          {!sent && (
            <Button variant="ghost" size="sm" onClick={() => void regenerate([msg.id])}>
              <RefreshCw /> {msg.error ? 'Try again' : 'Regenerate'}
            </Button>
          )}
          <span className="ml-auto" />
          {reply &&
            !msg.error &&
            (sent ? (
              <span className="flex items-center gap-2 text-[0.8rem] text-muted-foreground">
                <Check className="size-4 text-device" />
                Sent {msg.sentAt ? timeAgo(msg.sentAt) : ''}
                <Button variant="ghost" size="sm" onClick={() => void markSent(msg.id, false)}>
                  <Undo2 /> Undo
                </Button>
              </span>
            ) : (
              <Button size="sm" onClick={() => void markSent(msg.id)}>
                <Send /> Mark as sent
              </Button>
            ))}
        </div>
      )}

      {reply && !working && !msg.error && <SpotCheckLine msg={msg} />}

      {reply?.draft && !working && (
        <div className="mt-6 border-t pt-3">
          <button
            type="button"
            onClick={() => setShowDraft((v) => !v)}
            aria-expanded={showDraft}
            className="flex items-center gap-1.5 rounded text-[0.78rem] text-muted-foreground outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <ChevronDown
              className={cn('size-3.5 transition-transform', showDraft && 'rotate-180')}
            />
            Instant draft from this laptop
          </button>
          <AnimatePresence initial={false}>
            {showDraft && (
              <motion.p
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.25, ease: EASE }}
                className="overflow-hidden text-[0.85rem] leading-relaxed whitespace-pre-wrap text-muted-foreground"
              >
                <span className="block pt-2">{reply.draft}</span>
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      )}
    </section>
  );
}

/**
 * The cloud's grade of an on-device reply: being graded, the verdict, or an offer to
 * grade it now. Grades teach Downshift which question types Nano handles well.
 */
function SpotCheckLine({ msg }: { msg: StoredMessage }) {
  const online = useApp((s) => s.online);
  const reply = msg.reply!;
  const check = reply.spotCheck;
  const onDevice = reply.servedBy === 'ON_DEVICE' && reply.route === 'device';
  if (!onDevice) return null;
  const intent = reply.bucket?.split(':')[1];
  const type = intent ? (TYPE_NAMES[intent] ?? intent).toLowerCase() : null;

  if (check?.state === 'queued') {
    return (
      <p className="mt-4 flex items-center gap-2 text-[0.8rem] text-cloud">
        <Loader2 className="size-3.5 animate-spin" />
        <span className="ds-shimmer rounded px-0.5">
          {check.manual
            ? 'The cloud is grading this reply…'
            : 'Spot-check: the cloud is grading this reply…'}
        </span>
      </p>
    );
  }
  if (check?.state === 'done') {
    return (
      <motion.div
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: EASE }}
        className={cn(
          'mt-4 flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-[0.82rem]',
          check.passed ? 'bg-device-soft' : 'bg-cloud-soft',
        )}
      >
        {check.passed ? (
          <CircleCheck className="mt-0.5 size-4 shrink-0 text-device" />
        ) : (
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-cloud" />
        )}
        <p className="text-ink/80">
          <span className={cn('font-semibold', check.passed ? 'text-device' : 'text-cloud')}>
            Cloud grade {check.score}/5.
          </span>{' '}
          {check.issue ?? (check.passed ? 'Correct and complete.' : '')}{' '}
          {reply.bucket && (
            <span className="text-ink/60">
              {check.passed
                ? `Counts toward keeping ${type} on this laptop.`
                : `Downshift will send more ${type} to the cloud if this keeps happening.`}
            </span>
          )}
        </p>
      </motion.div>
    );
  }
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 text-[0.78rem] text-muted-foreground">
      {check?.state === 'failed' && <span>The grade didn’t come back ({check.issue}).</span>}
      {online && (
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 text-muted-foreground"
          onClick={() => void gradeReply(msg.id)}
        >
          <GraduationCap /> Ask cloud to grade
        </Button>
      )}
    </div>
  );
}

/** Spam gets no draft: the seller archives it, or asks for a reply anyway. */
function SpamPanel({ msg }: { msg: StoredMessage }) {
  const archived = msg.status === 'archived';
  return (
    <motion.section
      aria-label="Spam screening"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: EASE }}
    >
      <p className="mb-2 text-[0.75rem] text-muted-foreground">Your reply</p>
      <div className="flex gap-3.5 rounded-2xl rounded-tr-md border border-dashed border-ink/15 px-5 py-4">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-ink/60">
          {archived ? <Archive className="size-4" /> : <Ban className="size-4" />}
        </span>
        <div className="min-w-0">
          <p className="font-semibold tracking-[-0.01em] text-ink">
            {archived ? 'Archived without a reply' : 'Looks like spam, no reply needed'}
          </p>
          <p className="mt-1 max-w-[52ch] text-[0.85rem] leading-relaxed text-ink/65">
            Screened on this laptop. No reply was drafted, so nothing from your catalog or policies
            goes to this sender.
          </p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => void replyAnyway(msg.id)}>
          <PenLine /> Reply anyway
        </Button>
        <span className="ml-auto" />
        {archived ? (
          <Button variant="ghost" size="sm" onClick={() => void archive(msg.id, false)}>
            <Undo2 /> Undo
          </Button>
        ) : (
          <Button
            size="sm"
            onClick={() => {
              void archive(msg.id);
              toast('Archived');
            }}
          >
            <Archive /> Archive
          </Button>
        )}
      </div>
    </motion.section>
  );
}

function WorkingBody({
  msg,
  live,
  position,
}: {
  msg: StoredMessage;
  live: LiveDraft | undefined;
  position: number;
}) {
  const draftText = live?.phase === 'cascade' ? live.deviceText : live?.draft;
  const caption = !live
    ? position > 0
      ? `In line for Gemini Nano: ${position} ${position === 1 ? 'message' : 'messages'} ahead.`
      : 'Next in line for Gemini Nano.'
    : live.phase === 'cascade'
      ? 'Double-checking with cloud…'
      : live.side === 'cloud'
        ? draftText
          ? 'Instant draft from this laptop. The cloud is writing the final reply.'
          : 'Writing an instant draft on this laptop while the cloud works.'
        : live.side === 'device'
          ? 'Writing on this laptop with Gemini Nano.'
          : 'Reading the message on this laptop.';

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, filter: 'blur(6px)', transition: { duration: 0.3 } }}
    >
      {draftText ? (
        <p
          className={cn(
            'text-[0.95rem] leading-relaxed whitespace-pre-wrap',
            live?.phase === 'cascade'
              ? 'text-muted-foreground/70 line-through decoration-cloud/40'
              : 'text-ink/60',
          )}
        >
          {draftText}
        </p>
      ) : (
        <div className="space-y-2.5 py-1" aria-hidden="true">
          <div className="ds-shimmer h-3 w-11/12 rounded bg-muted text-indigo" />
          <div className="ds-shimmer h-3 w-9/12 rounded bg-muted text-indigo" />
          <div className="ds-shimmer h-3 w-5/12 rounded bg-muted text-indigo" />
        </div>
      )}
      <p
        className={cn(
          'mt-3 flex items-center gap-1.5 text-[0.78rem]',
          live?.side === 'cloud' || live?.phase === 'cascade'
            ? 'text-cloud'
            : 'text-muted-foreground',
        )}
      >
        {(!live || live.side !== 'cloud') && <Laptop className="size-3.5" />}
        <span className={cn(live && 'ds-shimmer rounded px-0.5')}>{caption}</span>
      </p>
      <span className="sr-only">{msg.customer}: reply in progress</span>
    </motion.div>
  );
}

function EditBody({
  initial,
  onSave,
  onCancel,
}: {
  initial: string;
  onSave: (text: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <Textarea
        ref={ref}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void onSave(value);
          if (e.key === 'Escape') onCancel();
        }}
        rows={Math.min(14, Math.max(4, value.split('\n').length + 2))}
        aria-label="Edit reply"
        className="resize-y border-0 bg-transparent p-0 text-[0.95rem] leading-relaxed shadow-none focus-visible:ring-0"
      />
      <div className="mt-3 flex items-center justify-end gap-2 border-t pt-3">
        <span className="mr-auto text-[0.72rem] text-muted-foreground">
          Cmd/Ctrl + Enter to save
        </span>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" onClick={() => void onSave(value)} disabled={!value.trim()}>
          Save edit
        </Button>
      </div>
    </motion.div>
  );
}

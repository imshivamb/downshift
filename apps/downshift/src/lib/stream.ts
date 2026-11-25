import { db } from './db';
import { DEMO_MESSAGES, type DemoMessage } from './demo-messages';
import { clearQueue, enqueue, receive } from './inbox';
import { useApp, type Speed } from './store';

/**
 * Replays the demo messages as a live feed. Each message arrives `gap` seconds after the
 * previous one (divided by the speed) and goes straight into the drafting queue.
 */

let timer: ReturnType<typeof setTimeout> | null = null;

const setStream = (patch: Partial<ReturnType<typeof useApp.getState>['stream']>) => {
  const { stream, set } = useApp.getState();
  set({ stream: { ...stream, ...patch } });
};

async function remaining(): Promise<DemoMessage[]> {
  const have = new Set(await db.messages.toCollection().primaryKeys());
  return DEMO_MESSAGES.filter((d) => !have.has(d.id));
}

export async function refreshRemaining() {
  setStream({ remaining: (await remaining()).length });
}

async function scheduleNext(first = false) {
  const next = (await remaining())[0];
  setStream({ remaining: (await remaining()).length });
  if (!next) {
    setStream({ playing: false });
    return;
  }
  const { speed } = useApp.getState().stream;
  const wait = first ? 300 : Math.max(250, (next.gap * 1000) / speed);
  timer = setTimeout(() => {
    timer = null;
    if (!useApp.getState().stream.playing) return;
    void receive(next).then((msg) => {
      if (msg.status === 'queued') enqueue([msg.id]);
      void scheduleNext();
    });
  }, wait);
}

export function play() {
  if (useApp.getState().stream.playing) return;
  setStream({ playing: true });
  void scheduleNext(true);
}

export function pause() {
  if (timer) clearTimeout(timer);
  timer = null;
  setStream({ playing: false });
}

export function setSpeed(speed: Speed) {
  setStream({ speed });
  if (useApp.getState().stream.playing) {
    // Apply the new speed to the message that's waiting.
    if (timer) clearTimeout(timer);
    timer = null;
    void scheduleNext();
  }
}

/** Every remaining message arrives now, with arrival times spread over the last hour. */
export async function loadAll() {
  pause();
  const rest = await remaining();
  const now = Date.now();
  const msgs = [];
  for (const [i, d] of rest.entries()) {
    msgs.push(await receive(d, now - (rest.length - 1 - i) * 70_000));
  }
  enqueue(msgs.filter((m) => m.status === 'queued').map((m) => m.id));
  setStream({ remaining: 0 });
}

/**
 * A demo inbox left from an earlier session reads "2h" on every row. On load, if the
 * newest message is over 30 minutes old, shift the whole day forward so it ends now,
 * keeping the gaps between messages.
 */
export async function freshenDemoClock() {
  const all = await db.messages.toArray();
  if (!all.length) return;
  const shift = Date.now() - Math.max(...all.map((m) => m.receivedAt));
  if (shift < 30 * 60_000) return;
  await db.messages.bulkUpdate(
    all.map((m) => ({
      key: m.id,
      changes: {
        receivedAt: m.receivedAt + shift,
        sentAt: m.sentAt === null ? null : m.sentAt + shift,
      },
    })),
  );
}

/** Empties the inbox so the demo can be replayed. Seller edits stay in the edit log. */
export async function resetDemo() {
  pause();
  clearQueue();
  await db.messages.clear();
  useApp.getState().set({ selectedId: null, showDetail: false, live: {} });
  await refreshRemaining();
}

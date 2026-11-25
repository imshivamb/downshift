import type {
  ModelAdapter,
  ModelRequest,
  ModelResponse,
  ModelStream,
  ServedBy,
  Side,
} from '../src';

type Reply = string | Error | Partial<ModelResponse>;
type Handler = Reply | ((req: ModelRequest) => Reply);
export type CallKind = 'triage' | 'merged' | 'answer';

export interface FakeOptions {
  deviceAvailable?: boolean | Error;
  /** two-call triage response. */
  triage?: Handler;
  /** merged (classify + reply) device response. */
  merged?: Handler;
  /** Plain device answers and drafts. */
  device?: Handler;
  cloud?: Handler;
  /** 'chunks' (default) streams device calls; 'none' has no stream(); 'throws' rejects it. */
  streaming?: 'chunks' | 'none' | 'throws';
  chunkSize?: number;
  /** Make a streamed merged call throw after this many chunks. */
  failMergedAfterChunks?: number;
  /** Cloud calls wait for this before answering. */
  cloudGate?: Promise<void>;
}

export const isTriage = (req: ModelRequest) => req.system.startsWith('You classify');
export const isMerged = (req: ModelRequest) => req.schema?.properties?.reply !== undefined;

const signals = (over: Record<string, unknown>) => ({
  intent: 'question',
  complexity: 1,
  sentiment: 'neu',
  ...over,
});

export const triageJson = (over: Record<string, unknown> = {}) => JSON.stringify(signals(over));

/** A merged response: classification fields first, then the reply, like the real schema. */
export const mergedJson = (over: Record<string, unknown> = {}, reply = 'device answer') =>
  JSON.stringify({ ...signals(over), reply });

export function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

/** A scriptable ModelAdapter that records every call and a timeline of events. */
export function fakeAdapter(opts: FakeOptions = {}) {
  const calls: { side: Side; req: ModelRequest; kind: CallKind; streamed: boolean }[] = [];
  const timeline: string[] = [];
  let checkDeviceCalls = 0;
  let deviceAvailable = opts.deviceAvailable ?? true;

  const kindOf = (req: ModelRequest): CallKind =>
    isTriage(req) ? 'triage' : isMerged(req) ? 'merged' : 'answer';

  const resolve = (side: Side, req: ModelRequest): ModelResponse => {
    const kind = kindOf(req);
    const [h, fallback, servedBy]: [Handler | undefined, string, ServedBy] =
      side === 'cloud'
        ? [opts.cloud, 'cloud answer', 'IN_CLOUD']
        : kind === 'triage'
          ? [opts.triage, triageJson(), 'ON_DEVICE']
          : kind === 'merged'
            ? [opts.merged, mergedJson(), 'ON_DEVICE']
            : [opts.device, 'device answer', 'ON_DEVICE'];
    const reply = typeof h === 'function' ? h(req) : (h ?? fallback);
    if (reply instanceof Error) throw reply;
    const base: ModelResponse = { text: '', servedBy, latencyMs: 5 };
    return typeof reply === 'string' ? { ...base, text: reply } : { ...base, ...reply };
  };

  const adapter: ModelAdapter = {
    async run(side, req) {
      calls.push({ side, req, kind: kindOf(req), streamed: false });
      timeline.push(`${side}:${kindOf(req)}:start`);
      if (side === 'cloud' && opts.cloudGate) await opts.cloudGate;
      const res = resolve(side, req);
      timeline.push(`${side}:${kindOf(req)}:end`);
      return res;
    },
    async checkDevice() {
      checkDeviceCalls++;
      if (deviceAvailable instanceof Error) throw deviceAvailable;
      return deviceAvailable;
    },
  };

  if (opts.streaming !== 'none') {
    adapter.stream = async (side, req): Promise<ModelStream> => {
      if (opts.streaming === 'throws') throw new Error('streaming unsupported');
      const kind = kindOf(req);
      const res = resolve(side, req); // throws on Error handlers: stream setup fails
      calls.push({ side, req, kind, streamed: true });
      timeline.push(`${side}:${kind}:start`);
      const size = opts.chunkSize ?? 8;
      const pieces: string[] = [];
      for (let i = 0; i < res.text.length; i += size) pieces.push(res.text.slice(i, i + size));
      let finish!: (r: ModelResponse) => void;
      let fail!: (e: unknown) => void;
      const response = new Promise<ModelResponse>((ok, ko) => {
        finish = ok;
        fail = ko;
      });
      response.catch(() => {});
      const failAfter = kind === 'merged' ? opts.failMergedAfterChunks : undefined;
      async function* chunks() {
        let n = 0;
        for (const piece of pieces) {
          await new Promise((r) => setTimeout(r, 0));
          if (failAfter !== undefined && n >= failAfter) {
            const err = new Error('stream broke');
            fail(err);
            throw err;
          }
          n++;
          yield piece;
        }
        timeline.push(`${side}:${kind}:end`);
        finish({ ...res, firstTokenMs: 1 });
      }
      return { chunks: chunks(), response };
    };
  }

  return {
    adapter,
    calls,
    timeline,
    get checkDeviceCalls() {
      return checkDeviceCalls;
    },
    setDeviceAvailable(v: boolean) {
      deviceAvailable = v;
    },
    cloudCalls: () => calls.filter((c) => c.side === 'cloud'),
    deviceCalls: () => calls.filter((c) => c.side === 'device'),
    ofKind: (kind: CallKind) => calls.filter((c) => c.kind === kind),
  };
}

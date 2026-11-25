import type { ModelAdapter, ModelRequest, ModelResponse, ServedBy, Side } from '../src';

type Reply = string | Error | Partial<ModelResponse>;
type Handler = Reply | ((req: ModelRequest) => Reply);

export interface FakeOptions {
  deviceAvailable?: boolean | Error;
  /** Response to the triage call. */
  triage?: Handler;
  /** Response to device answer calls. */
  device?: Handler;
  /** Response to cloud calls. */
  cloud?: Handler;
}

export const isTriage = (req: ModelRequest) => req.system.startsWith('You classify');

export const triageJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    intent: 'question',
    complexity: 1,
    sentiment: 'neutral',
    needsReasoning: false,
    confidence: 0.9,
    ...over,
  });

/** A scriptable ModelAdapter that records every call. */
export function fakeAdapter(opts: FakeOptions = {}) {
  const calls: { side: Side; req: ModelRequest; kind: 'triage' | 'answer' }[] = [];
  let checkDeviceCalls = 0;
  let deviceAvailable = opts.deviceAvailable ?? true;

  const resolve = (
    h: Handler | undefined,
    req: ModelRequest,
    fallback: string,
    servedBy: ServedBy,
  ) => {
    const reply = typeof h === 'function' ? h(req) : (h ?? fallback);
    if (reply instanceof Error) throw reply;
    const base: ModelResponse = { text: '', servedBy, latencyMs: 5 };
    return typeof reply === 'string' ? { ...base, text: reply } : { ...base, ...reply };
  };

  const adapter: ModelAdapter = {
    async run(side, req) {
      const kind = isTriage(req) ? 'triage' : 'answer';
      calls.push({ side, req, kind });
      if (side === 'cloud') return resolve(opts.cloud, req, 'cloud answer', 'IN_CLOUD');
      if (kind === 'triage') return resolve(opts.triage, req, triageJson(), 'ON_DEVICE');
      return resolve(opts.device, req, 'device answer', 'ON_DEVICE');
    },
    async checkDevice() {
      checkDeviceCalls++;
      if (deviceAvailable instanceof Error) throw deviceAvailable;
      return deviceAvailable;
    },
  };

  return {
    adapter,
    calls,
    get checkDeviceCalls() {
      return checkDeviceCalls;
    },
    setDeviceAvailable(v: boolean) {
      deviceAvailable = v;
    },
    cloudCalls: () => calls.filter((c) => c.side === 'cloud'),
    deviceCalls: () => calls.filter((c) => c.side === 'device'),
  };
}

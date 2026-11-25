import { useEffect, useState } from 'react';
import type { CallLog, FirebaseModelAdapter } from '@imshivamb/downshift-firebase';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatMs } from './shared';

/** Every model call the adapter made, newest first, with per-phase timings. */
export function CallsTable({ adapter }: { adapter: FirebaseModelAdapter }) {
  const [calls, setCalls] = useState<CallLog[]>(adapter.callLog());
  useEffect(() => adapter.onCall(() => setCalls(adapter.callLog())), [adapter]);
  if (!calls.length) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Model calls</CardTitle>
        <CardDescription>
          Times are from the start of each call. first chunk = SDK returned the stream; first text =
          first chunk with text; thought = thinking tokens the model reported (cloud).
        </CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-muted-foreground text-left">
            <tr>
              <th className="font-normal">#</th>
              <th className="font-normal">call</th>
              <th className="font-normal">served</th>
              <th className="font-normal">thinking</th>
              <th className="text-right font-normal">app check</th>
              <th className="text-right font-normal">first chunk</th>
              <th className="text-right font-normal">first text</th>
              <th className="text-right font-normal">last chunk</th>
              <th className="text-right font-normal">total</th>
              <th className="text-right font-normal">in</th>
              <th className="text-right font-normal">out</th>
              <th className="text-right font-normal">thought</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {calls.slice(0, 40).map((c) => (
              <tr key={c.id} className="border-t" title={c.error ?? c.model}>
                <td className="py-1 pr-2">{c.id}</td>
                <td className="pr-2">
                  {c.side}/{c.label}
                  {c.hedgeOf !== null && (
                    <span className="text-amber-600"> (hedge of #{c.hedgeOf})</span>
                  )}
                  {c.outcome && (
                    <span
                      className={c.outcome === 'won' ? 'text-emerald-600' : 'text-muted-foreground'}
                    >
                      {' '}
                      {c.outcome}
                    </span>
                  )}
                  {!c.streamed && <span className="text-muted-foreground"> (unstreamed)</span>}
                </td>
                <td className={c.error ? 'text-destructive pr-2' : 'pr-2'}>
                  {c.error ? 'error' : (c.servedBy ?? '…')}
                </td>
                <td className="pr-2">{c.side === 'cloud' ? c.thinking || 'default' : '—'}</td>
                <td className="text-right">{formatMs(c.appCheckMs)}</td>
                <td className="text-right">{formatMs(c.firstChunkMs)}</td>
                <td className="text-right">{formatMs(c.firstTextMs)}</td>
                <td className="text-right">{formatMs(c.lastChunkMs)}</td>
                <td className="text-right">{formatMs(c.totalMs)}</td>
                <td className="text-right">{c.inputTokens ?? '—'}</td>
                <td className="text-right">{c.outputTokens ?? '—'}</td>
                <td className="text-right">{c.thoughtTokens ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

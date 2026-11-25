import type { ReactNode } from 'react';
import type { Status } from './shared';

export function StatusLine<T>({
  status,
  render,
}: {
  status: Status<T>;
  render: (v: T) => ReactNode;
}) {
  if (status.state === 'idle') return null;
  if (status.state === 'ok') return <>{render(status.value)}</>;
  if (status.state === 'error')
    return <span className="text-sm text-destructive break-all">{status.message}</span>;
  return <span className="text-muted-foreground text-sm">…</span>;
}

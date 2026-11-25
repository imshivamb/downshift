import { useLiveQuery } from 'dexie-react-hooks';
import { Inbox as InboxIcon } from 'lucide-react';
import { cn } from 'cn';
import { db } from '@/lib/db';
import { markRead } from '@/lib/inbox';
import { useShop } from '@/lib/shop-store';
import { useApp } from '@/lib/store';
import { MessageDetail } from './MessageDetail';
import { MessageList } from './MessageList';
import { SavingsStrip } from './SavingsStrip';
import { StreamControls } from './StreamControls';

export function Inbox() {
  const messages = useLiveQuery(() => db.messages.toArray(), []) ?? [];
  const selectedId = useApp((s) => s.selectedId);
  const showDetail = useApp((s) => s.showDetail);
  const set = useApp((s) => s.set);
  const selected = messages.find((m) => m.id === selectedId) ?? null;

  const select = (id: string) => {
    set({ selectedId: id, showDetail: true });
    void markRead(id);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SavingsStrip messages={messages} />
      <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(300px,380px)_1fr]">
        <aside
          className={cn(
            'min-h-0 border-r bg-background md:block',
            showDetail && selected ? 'hidden' : 'block',
          )}
        >
          <MessageList messages={messages} onSelect={select} />
        </aside>
        <main
          className={cn(
            'min-h-0 bg-background md:block',
            showDetail && selected ? 'block' : 'hidden',
          )}
        >
          {selected ? (
            <MessageDetail msg={selected} onBack={() => set({ showDetail: false })} />
          ) : (
            <NothingSelected empty={messages.length === 0} />
          )}
        </main>
      </div>
    </div>
  );
}

function NothingSelected({ empty }: { empty: boolean }) {
  const shop = useShop();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 bg-canvas/60 px-8 text-center">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-background text-indigo ring-1 ring-border">
        <InboxIcon className="size-5" />
      </span>
      {empty ? (
        <>
          <div className="max-w-sm">
            <p className="text-lg font-semibold tracking-[-0.01em]">{shop.name}’s inbox is empty</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Play the demo stream and watch a day of customer messages arrive. Each one gets a
              reply drafted from the shop’s own catalog and policies.
            </p>
          </div>
          <StreamControls />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Pick a message to see its drafted reply.</p>
      )}
    </div>
  );
}

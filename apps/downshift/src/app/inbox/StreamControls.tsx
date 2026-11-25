import { useEffect } from 'react';
import { ListPlus, MoreHorizontal, Pause, Play, RotateCcw } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useApp, type Speed } from '@/lib/store';
import { loadAll, pause, play, refreshRemaining, resetDemo, setSpeed } from '@/lib/stream';

/** Play the seeded demo inbox as a live feed. */
export function StreamControls({ className }: { className?: string }) {
  const { playing, speed, remaining } = useApp((s) => s.stream);
  useEffect(() => void refreshRemaining(), []);

  return (
    <div className={cn('flex items-center gap-1.5', className)}>
      <Button
        size="sm"
        variant={playing ? 'secondary' : 'default'}
        onClick={playing ? pause : play}
        disabled={!playing && remaining === 0}
        className="min-w-[5.5rem]"
      >
        {playing ? <Pause /> : <Play />}
        {playing ? 'Pause' : 'Play live'}
      </Button>
      <div role="radiogroup" aria-label="Stream speed" className="flex rounded-lg bg-muted p-0.5">
        {([1, 5] as Speed[]).map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={speed === s}
            onClick={() => setSpeed(s)}
            className={cn(
              'tabular h-6 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              speed === s && 'bg-background text-ink shadow-[0_1px_2px_rgb(23_27_52/0.08)]',
            )}
          >
            {s}x
          </button>
        ))}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label="More demo options">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem disabled={remaining === 0} onSelect={() => void loadAll()}>
            <ListPlus />
            Load all at once
            <span className="tabular ml-auto text-xs text-muted-foreground">{remaining}</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => void resetDemo()}>
            <RotateCcw />
            Empty the inbox
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

import { Mail } from 'lucide-react';
import { cn } from 'cn';
import type { Channel } from '@/lib/db';
import { CHANNEL_NAMES } from '@/lib/labels';

/** Simple line glyphs for each channel (not the brands' logos). */
export function ChannelIcon({ channel, className }: { channel: Channel; className?: string }) {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: cn('size-3.5', className),
    'aria-label': CHANNEL_NAMES[channel],
    role: 'img',
  };
  if (channel === 'email') return <Mail {...common} />;
  if (channel === 'instagram') {
    return (
      <svg {...common}>
        <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
        <circle cx="12" cy="12" r="3.8" />
        <circle cx="17.2" cy="6.8" r=".6" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M4.2 19.8 5.3 16A8.2 8.2 0 1 1 8.4 19z" />
      <path d="M9.3 8.6c.2 2.9 2.6 5.5 5.9 6.1l1-1.3-1.9-1-.8.8c-1-.5-1.9-1.4-2.4-2.4l.8-.8-1-1.9z" />
    </svg>
  );
}

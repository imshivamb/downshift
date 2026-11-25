import { cn } from 'cn';

/**
 * The Downshift mark: two chevrons shifting down. The lower one is the device green,
 * the gear most replies end up in.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn('size-7 shrink-0', className)}>
      <rect width="32" height="32" rx="9" fill="var(--indigo)" />
      <path
        d="M9.5 9.5 16 15l6.5-5.5"
        fill="none"
        stroke="#fff"
        strokeOpacity=".55"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9.5 16.5 16 22l6.5-5.5"
        fill="none"
        stroke="#7fe0b0"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('flex items-center gap-2', className)}>
      <LogoMark />
      <span className="text-[1.05rem] font-semibold tracking-[-0.02em] text-ink">Downshift</span>
    </span>
  );
}

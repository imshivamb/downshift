import type { CSSProperties } from 'react';
import type { Downshift, TaskDefinition } from '@imshivamb/downshift';
import { useDownshiftStats } from './hooks';

const pct = (v: number | null) => (v === null ? '–' : `${Math.round(v)}%`);
const ms = (v: number | null) =>
  v === null ? '–' : v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} s`;
const usd = (v: number | null) => (v === null ? 'prices not set' : `$${v.toFixed(4)}`);

const styles = {
  root: {
    fontFamily: 'inherit',
    color: 'var(--ds-ink, #171b34)',
    background: 'var(--ds-surface, #ffffff)',
    border: '1px solid var(--ds-border, #e4e6ee)',
    borderRadius: 12,
    padding: 16,
  },
  title: { margin: 0, fontSize: 15, fontWeight: 600 },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
    gap: 12,
    margin: '12px 0 0',
  },
  label: { fontSize: 12, color: 'var(--ds-muted, #6b6f85)', margin: 0 },
  value: {
    fontSize: 20,
    fontWeight: 600,
    margin: '2px 0 0',
    fontVariantNumeric: 'tabular-nums',
  },
} satisfies Record<string, CSSProperties>;

/**
 * Drop-in dashboard for any app using Downshift: requests, on-device share, cascades,
 * cloud cost avoided, latency by route and spot-check quality, live. Restyle it with the
 * `--ds-ink`, `--ds-surface`, `--ds-border`, `--ds-muted`, `--ds-device` and `--ds-cloud`
 * CSS variables, or build your own from `useDownshiftStats`.
 */
export function DownshiftDashboard<T extends Record<string, TaskDefinition>>({
  ds,
  title = 'Downshift',
  className,
  style,
}: {
  ds: Downshift<T>;
  title?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const { summary: s } = useDownshiftStats(ds);
  const items: [string, string, string?][] = [
    ['Requests', String(s.requests)],
    ['On-device', pct(s.onDevicePct), 'var(--ds-device, #17784d)'],
    ['Cloud calls', String(s.cloudCalls), 'var(--ds-cloud, #a5670b)'],
    ['Cascades', String(s.cascades)],
    ['Cost avoided', usd(s.costAvoidedUsd)],
    ['Device p50', ms(s.deviceP50Ms)],
    ['Cloud p50', ms(s.cloudP50Ms)],
    ['Spot-checks passed', s.spotChecks ? `${pct(s.spotCheckPassPct)} of ${s.spotChecks}` : '–'],
  ];
  return (
    <section className={className} style={{ ...styles.root, ...style }} aria-label={title}>
      <h2 style={styles.title}>{title}</h2>
      <dl style={styles.grid}>
        {items.map(([label, value, color]) => (
          <div key={label}>
            <dt style={styles.label}>{label}</dt>
            <dd style={{ ...styles.value, ...(color ? { color } : {}) }}>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

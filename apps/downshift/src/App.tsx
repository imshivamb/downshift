import { lazy, Suspense } from 'react';

// Dev-only hybrid inference test page. `import.meta.env.DEV` is statically false in
// production builds, so this chunk is never shipped.
const DevPage = import.meta.env.DEV ? lazy(() => import('./dev/DevPage')) : null;

export function App() {
  if (DevPage) {
    return (
      <Suspense fallback={null}>
        <DevPage />
      </Suspense>
    );
  }
  return (
    <main className="flex min-h-svh items-center justify-center">
      <p className="text-muted-foreground">Downshift is coming soon.</p>
    </main>
  );
}

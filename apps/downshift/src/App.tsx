import { lazy, Suspense } from 'react';
import { ProductApp } from './app/ProductApp';

// Dev-only router playground at /dev. `import.meta.env.DEV` is statically false in
// production builds, so this chunk is never shipped.
const DevPage = import.meta.env.DEV ? lazy(() => import('./dev/DevPage')) : null;

export function App() {
  if (DevPage && location.pathname.startsWith('/dev')) {
    return (
      <Suspense fallback={null}>
        <DevPage />
      </Suspense>
    );
  }
  return <ProductApp />;
}

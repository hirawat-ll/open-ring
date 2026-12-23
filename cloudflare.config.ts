import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './worker/index.ts' with { type: 'cf-worker' };

// The site is static files, built by Vite. The Worker runs only for /api/, which handles optional accounts.
export default defineConfig({
  worker: {
    name: 'open-ring',
    entrypoint,
    compatibilityDate: '2026-12-17',
    // Unknown addresses get public/404.html, with a 404 status.
    assets: { runWorkerFirst: ['/api/*'], notFoundHandling: '404-page' },
    env: {
      // The scripts in package.json name this database too: cf takes its ID, not its name.
      DB: bindings.d1({ name: 'open-ring', id: '365e3354-ab79-4780-a4fa-ced3a21f1420' }),
      SIGN_IN_LIMIT: bindings.rateLimit({ namespace: '1001', simple: { limit: 10, period: 60 } }),
    },
    // Errors only. Request logs would record who visits.
    observability: {
      logs: { enabled: true, headSamplingRate: 1, invocationLogs: false, persist: true },
      traces: { enabled: false, headSamplingRate: 1, persist: true },
    },
  },
});

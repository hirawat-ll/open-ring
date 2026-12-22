import { readFileSync } from 'node:fs';
import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vitest/config';

// Background requests may go only to this site's own server, which handles optional accounts. Form posts are blocked.
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self' data:; img-src 'self' data:; manifest-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'";

export default defineConfig({
  base: './',
  build: { target: 'es2023', modulePreload: { polyfill: false } },
  // Runs and builds the Worker, using cloudflare.config.ts. The tests start their own database.
  plugins: [...(process.env.VITEST ? [] : [cloudflare()]), {
    name: 'content-security-policy', apply: 'build', applyToEnvironment: (e) => e.name === 'client',
    // The font's licence has to travel with the font.
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'assets/familjen-grotesk-LICENSE.txt', source: readFileSync('node_modules/@fontsource-variable/familjen-grotesk/LICENSE', 'utf8') });
    },
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }],
  }],
});

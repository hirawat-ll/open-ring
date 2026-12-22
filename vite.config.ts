import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Blocks background requests (fetch, XHR, WebSocket, beacons) and form posts from the built page.
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self' data:; img-src 'self' data:; manifest-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'";

export default defineConfig({
  base: './',
  build: { target: 'es2023', modulePreload: { polyfill: false } },
  plugins: [{
    name: 'content-security-policy', apply: 'build',
    // The font's licence has to travel with the font.
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'assets/familjen-grotesk-LICENSE.txt', source: readFileSync('node_modules/@fontsource-variable/familjen-grotesk/LICENSE', 'utf8') });
    },
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }],
  }],
});

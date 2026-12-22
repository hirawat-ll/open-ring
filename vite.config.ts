import { defineConfig } from 'vitest/config';

// Stops scripts in the built page from sending data anywhere (fetch, XHR, WebSocket, beacons).
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self' data:; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'";

export default defineConfig({
  base: './',
  build: { target: 'es2023', modulePreload: { polyfill: false } },
  plugins: [{
    name: 'content-security-policy', apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }],
  }],
});

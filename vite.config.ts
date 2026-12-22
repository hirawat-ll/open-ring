import { readFileSync } from 'node:fs';
import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vitest/config';
import { fileOf, headTags, llms, pages, robots, sitemap, wordsOf } from './src/site.ts';
import { footer, header } from './src/frame.ts';

// Background requests may go only to this site's own server, which handles optional accounts. Form posts are blocked.
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self' data:; img-src 'self' data:; manifest-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'";

export default defineConfig({
  base: './',
  build: { target: 'es2023', modulePreload: { polyfill: false } },
  environments: { client: { build: { rolldownOptions: { input: pages.map(fileOf) } } } },
  // Runs and builds the Worker, using cloudflare.config.ts. The tests start their own database.
  plugins: [...(process.env.VITEST ? [] : [cloudflare()]), {
    name: 'content-security-policy', apply: 'build', applyToEnvironment: (e) => e.name === 'client',
    // Each font's licence has to travel with it.
    generateBundle() {
for (const font of ['familjen-grotesk', 'imbue']) {
        this.emitFile({ type: 'asset', fileName: `assets/${font}-LICENSE.txt`, source: readFileSync(`node_modules/@fontsource-variable/${font}/LICENSE`, 'utf8') });
      }
    },
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }],
  }, {
    // The shared top and bottom of the reading pages, and what search engines are told. See src/site.ts.
    name: 'site-pages', applyToEnvironment: (e) => e.name === 'client',
    transformIndexHtml: { order: 'pre', handler(html, { path }) {
      const page = pages.find((p) => `/${fileOf(p)}` === path);
      return page ? { html: html.replace('<!--header-->', header).replace('<!--footer-->', footer), tags: headTags(page, html) } : html;
    } },
    generateBundle() {
      const files = { 'sitemap.xml': sitemap(), 'robots.txt': robots(), 'llms.txt': llms((p) => wordsOf(readFileSync(fileOf(p), 'utf8'))) };
      for (const [fileName, source] of Object.entries(files)) this.emitFile({ type: 'asset', fileName, source });
    },
  }],
});

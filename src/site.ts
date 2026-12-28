/**
 * What search engines and AI assistants are told about each page. The build adds it: see vite.config.ts.
 * Moving to another address means changing SITE here, and nothing else.
 */
export const SITE = 'https://open-ring.senseai.workers.dev';
export const SOURCE = 'https://github.com/hirawat-ll/open-ring';

export interface Page {
  /** Address on the site. The file is this plus index.html. */
  path: string;
  /** Short name, for breadcrumbs and lists. */
  name: string;
  /** When its words last changed in a way a reader would notice. */
  updated: string;
  guide?: true;
}
export const pages: readonly Page[] = [
  { path: '/', name: 'open-ring', updated: '2026-12-28' },
  { path: '/app/', name: 'App', updated: '2026-12-28' },
  { path: '/rings/', name: 'Supported rings', updated: '2026-12-28' },
  { path: '/guides/', name: 'Guides', updated: '2026-12-22' },
  { path: '/guides/export-aaboring-data/', name: 'Export aaboRing data', updated: '2026-12-23', guide: true },
  { path: '/guides/aaboring-app-readings/', name: 'Does the aaboRing app change readings?', updated: '2026-12-22', guide: true },
  { path: '/guides/aaboring-not-connecting/', name: 'aaboRing not connecting', updated: '2026-12-22', guide: true },
  { path: '/guides/smart-ring-without-app/', name: 'Use a smart ring without its app', updated: '2026-12-28', guide: true },
  { path: '/privacy/', name: 'Privacy', updated: '2026-12-23' },
];
export const fileOf = (page: Page): string => `${page.path.slice(1)}index.html`;

const plain = (s: string) => s.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&#39;', "'").trim();
/** The title and description written in the page itself, so they are only written once. */
export function wordsOf(html: string): { title: string; description: string } {
  const title = /<title>([^<]+)<\/title>/.exec(html)?.[1]; const description = /<meta name="description" content="([^"]+)">/.exec(html)?.[1];
  if (!title || !description) throw new Error('Every page needs a title and a description.');
  return { title: plain(title), description: plain(description) };
}

const publisher = { '@type': 'Organization', '@id': `${SITE}/#project`, name: 'open-ring', url: `${SITE}/`, logo: `${SITE}/icon-512.png`, sameAs: [SOURCE] };

/** Facts for machines. Only what the page also says: no ratings, because there are none. */
export function facts(page: Page, { title, description }: ReturnType<typeof wordsOf>): object {
  const url = SITE + page.path;
  if (page.path === '/') return { '@context': 'https://schema.org', '@graph': [
    publisher,
    { '@type': 'WebSite', '@id': `${SITE}/#site`, name: 'open-ring', url, description, inLanguage: 'en', publisher: { '@id': publisher['@id'] } },
    { '@type': 'WebApplication', name: 'open-ring', url: `${SITE}/app/`, description, applicationCategory: 'HealthApplication', operatingSystem: 'Windows, macOS, Linux, ChromeOS, Android',
      browserRequirements: 'Needs Web Bluetooth: Chrome or Edge', isAccessibleForFree: true, offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' }, license: 'https://opensource.org/license/mit', publisher: { '@id': publisher['@id'] } },
  ] };
  const trail = [pages[0]!, ...(page.guide ? pages.filter((p) => p.path === '/guides/') : []), page];
  const crumbs = { '@type': 'BreadcrumbList', itemListElement: trail.map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: p.name, item: SITE + p.path })) };
  const about = page.guide
    ? { '@type': 'TechArticle', headline: title, description, url, image: `${SITE}/social.png`, dateModified: page.updated, inLanguage: 'en', author: publisher, publisher }
    : { '@type': 'WebPage', name: title, description, url, dateModified: page.updated, inLanguage: 'en', publisher };
  return { '@context': 'https://schema.org', '@graph': [about, crumbs] };
}

export interface Tag { tag: string; attrs?: Record<string, string>; children?: string; injectTo: 'head' }
export function headTags(page: Page, html: string): Tag[] {
  const words = wordsOf(html); const url = SITE + page.path;
  const meta = (key: 'name' | 'property', name: string, content: string): Tag => ({ tag: 'meta', attrs: { [key]: name, content }, injectTo: 'head' });
  return [
    { tag: 'link', attrs: { rel: 'canonical', href: url }, injectTo: 'head' },
    meta('property', 'og:site_name', 'open-ring'), meta('property', 'og:type', page.guide ? 'article' : 'website'), meta('property', 'og:url', url),
    meta('property', 'og:title', words.title), meta('property', 'og:description', words.description),
    meta('property', 'og:image', `${SITE}/social.png`), meta('property', 'og:image:width', '1280'), meta('property', 'og:image:height', '640'),
    meta('property', 'og:image:alt', 'open-ring. See what your ring actually recorded.'), meta('name', 'twitter:card', 'summary_large_image'),
    // Browsers don't run this type of script, so the security policy allows it.
    { tag: 'script', attrs: { type: 'application/ld+json' }, children: JSON.stringify(facts(page, words)).replaceAll('<', '\\u003c'), injectTo: 'head' },
  ];
}

export const sitemap = (): string => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((p) => `  <url><loc>${SITE}${p.path}</loc><lastmod>${p.updated}</lastmod></url>`).join('\n')}
</urlset>
`;

/** Everyone may read the site, AI crawlers included. The account server has nothing to index. */
export const robots = (): string => `User-agent: *
Disallow: /api/

Sitemap: ${SITE}/sitemap.xml
`;

/** A plain list of pages for AI tools that look for one. Google ignores it. */
export const llms = (words: (page: Page) => ReturnType<typeof wordsOf>): string => `# open-ring

> ${words(pages[0]!).description}

Unofficial and open source (MIT). Not a medical device, and not connected with aabo, boAt or Ultrahuman. Tested on one ring, an aaboRing Plus (SR09). Early support for the boAt Smart Ring Active.

## Pages

${pages.slice(1).map((p) => `- [${p.name}](${SITE}${p.path}): ${words(p).description}`).join('\n')}

## Source

- [Code](${SOURCE})
- [Bluetooth protocol](${SOURCE}/blob/main/docs/PROTOCOL.md): every message open-ring sends or reads
`;

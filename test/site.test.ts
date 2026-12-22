import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { facts, fileOf, headTags, llms, pages, robots, SITE, sitemap, wordsOf } from '../src/site';
import { footer, header } from '../src/frame';

const html = (path: string) => readFileSync(path, 'utf8').replace('<!--header-->', header).replace('<!--footer-->', footer);
const known = new Set(pages.map((p) => p.path));

describe.each(pages.map((p) => [p.path, p] as const))('%s', (_, page) => {
  const text = html(fileOf(page));
  it('has a title and description that fit in a search result', () => {
    const { title, description } = wordsOf(text);
    expect(title.length).toBeLessThanOrEqual(60);
    expect(description.length).toBeGreaterThan(70); expect(description.length).toBeLessThanOrEqual(160);
  });
  it('has one main heading', () => expect(text.match(/<h1[\s>]/g)).toHaveLength(1));
  it('links only to pages that exist', () => {
    const links = [...text.matchAll(/href="(\/[^"#]*)/g)].map((m) => m[1]!).filter((l) => !/\.\w+$/.test(l));
    expect(links.filter((l) => !known.has(l))).toEqual([]);
  });
  it('has one canonical address and valid facts', () => {
    const tags = headTags(page, text);
    expect(tags.filter((t) => t.attrs?.rel === 'canonical').map((t) => t.attrs!.href)).toEqual([SITE + page.path]);
    expect(JSON.parse(tags.find((t) => t.tag === 'script')!.children!)).toEqual(JSON.parse(JSON.stringify(facts(page, wordsOf(text)))));
  });
  it('claims no ratings or reviews', () => expect(JSON.stringify(facts(page, wordsOf(text)))).not.toMatch(/"(aggregateRating|review)"/));
});

it('has a unique title for every page', () => expect(new Set(pages.map((p) => wordsOf(html(fileOf(p))).title)).size).toBe(pages.length));
it('lists every page for crawlers', () => {
  const list = llms((p) => wordsOf(html(fileOf(p))));
  for (const p of pages) { expect(sitemap()).toContain(`<loc>${SITE}${p.path}</loc>`); if (p.path !== '/') expect(list).toContain(`(${SITE}${p.path})`); }
  expect(robots()).toContain(`Sitemap: ${SITE}/sitemap.xml`);
});
it('links every page from another page', () => {
  const all = pages.map((p) => [p.path, html(fileOf(p))] as const);
  for (const p of pages) if (p.path !== '/') expect(all.some(([from, text]) => from !== p.path && (text.includes(`href="${p.path}`) || text.includes(`href=".${p.path}`))), p.path).toBe(true);
});
it('has a page for wrong addresses that search engines skip', () => { expect(existsSync('public/404.html')).toBe(true); expect(html('public/404.html')).toContain('noindex'); });

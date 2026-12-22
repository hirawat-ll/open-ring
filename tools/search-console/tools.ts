// What the server offers. Each tool asks Search Console and returns plain data.
import type { Api } from './google.ts';

const V3 = 'https://www.googleapis.com/webmasters/v3/sites';
const INSPECT = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const DIMENSIONS = ['query', 'page', 'country', 'device', 'date', 'searchAppearance'] as const;
const TYPES = ['web', 'image', 'video', 'news', 'discover', 'googleNews', 'webMultimodal'] as const;
const OPERATORS = ['equals', 'contains', 'notEquals', 'notContains', 'includingRegex', 'excludingRegex'] as const;
const LIMIT = 25_000;

export interface Row { keys?: string[]; clicks: number; impressions: number; ctr: number; position: number }
type Args = Record<string, unknown>;
interface Context { api: Api; site: string | undefined; now: number }
export interface Tool { name: string; description: string; inputSchema: object; run: (args: Args, context: Context) => Promise<unknown> }

const day = (time: number) => new Date(time).toISOString().slice(0, 10);
const DAY = 86_400_000;
/** Search Console counts days in Pacific time, and final numbers take about three days. */
export function range(args: Args, now: number): { startDate: string; endDate: string } {
  const valid = (v: unknown, name: string) => {
    if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(v) || Number.isNaN(Date.parse(v)) || day(Date.parse(v)) !== v) throw new Error(`${name} must be a date like 2026-12-01.`);
    return v;
  };
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);
  const endDate = args.end_date === undefined ? day(Date.parse(today) - (args.include_fresh ? 0 : 3 * DAY)) : valid(args.end_date, 'end_date');
  const days = args.days === undefined ? 28 : whole(args.days, 'days', 1, 480);
  const startDate = args.start_date === undefined ? day(Date.parse(endDate) - (days - 1) * DAY) : valid(args.start_date, 'start_date');
  if (startDate > endDate) throw new Error('start_date is after end_date.');
  return { startDate, endDate };
}
export function before({ startDate, endDate }: { startDate: string; endDate: string }): { startDate: string; endDate: string } {
  const length = Date.parse(endDate) - Date.parse(startDate) + DAY;
  return { startDate: day(Date.parse(startDate) - length), endDate: day(Date.parse(startDate) - DAY) };
}

function whole(v: unknown, name: string, low: number, high: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < low || v > high) throw new Error(`${name} must be a whole number from ${low} to ${high}.`);
  return v;
}
function oneOf<T extends string>(v: unknown, name: string, allowed: readonly T[]): T {
  if (!allowed.includes(v as T)) throw new Error(`${name} must be one of: ${allowed.join(', ')}.`);
  return v as T;
}
function siteOf(args: Args, context: Context): string {
  const site = args.site ?? context.site;
  if (typeof site !== 'string' || !/^(https?:\/\/.+\/|sc-domain:.+)$/.test(site)) throw new Error('site must look like https://example.com/ (with the last slash) or sc-domain:example.com. list_sites shows yours.');
  return site;
}
function dimensionsOf(v: unknown, fallback: readonly string[]): string[] {
  if (v === undefined) return [...fallback];
  if (!Array.isArray(v)) throw new Error('dimensions must be a list.');
  return v.map((d) => oneOf(d, 'Each dimension', DIMENSIONS));
}
function filtersOf(v: unknown): object {
  if (v === undefined) return {};
  if (!Array.isArray(v)) throw new Error('filters must be a list.');
  const filters = v.map((f: Args) => {
    if (typeof f?.expression !== 'string') throw new Error('Each filter needs an expression.');
    return { dimension: oneOf(f.dimension, 'Each filter dimension', DIMENSIONS), operator: oneOf(f.operator ?? 'equals', 'Each filter operator', OPERATORS), expression: f.expression };
  });
  return filters.length ? { dimensionFilterGroups: [{ groupType: 'and', filters }] } : {};
}

interface Query { dates: { startDate: string; endDate: string }; dimensions: string[]; limit: number }
/** One request holds up to 25,000 rows, so a full page means there may be more. */
async function query(args: Args, context: Context, { dates, dimensions, limit }: Query): Promise<Row[]> {
  const reply = await context.api(`${V3}/${encodeURIComponent(siteOf(args, context))}/searchAnalytics/query`, {
    ...dates, dimensions, rowLimit: limit, dataState: args.include_fresh ? 'all' : 'final',
    type: args.type === undefined ? 'web' : oneOf(args.type, 'type', TYPES),
    ...(args.ai_only ? { scope: 'generativeAi' } : {}), ...filtersOf(args.filters),
  }) as { rows?: Row[] };
  return reply.rows ?? [];
}

const round = (n: number, digits: number) => Number(n.toFixed(digits));
const tidy = (row: Row, dimensions: string[]) => ({ ...Object.fromEntries(dimensions.map((d, i) => [d, row.keys?.[i]])), clicks: row.clicks, impressions: row.impressions, ctr_percent: round(row.ctr * 100, 2), position: round(row.position, 1) });
const HIDDEN = 'Google leaves out rare queries to protect privacy, so query rows add up to less than the totals.';

export interface Change { key: string; now: Row | null; before: Row | null; clicks: number; impressions: number }
export function changes(now: Row[], then: Row[]): Change[] {
  const name = (r: Row) => (r.keys ?? []).join(' | ');
  const a = new Map(now.map((r) => [name(r), r])); const b = new Map(then.map((r) => [name(r), r]));
  return [...new Set([...a.keys(), ...b.keys()])].map((key) => {
    const x = a.get(key) ?? null; const y = b.get(key) ?? null;
    return { key, now: x, before: y, clicks: (x?.clicks ?? 0) - (y?.clicks ?? 0), impressions: (x?.impressions ?? 0) - (y?.impressions ?? 0) };
  }).sort((p, q) => Math.abs(q.clicks) - Math.abs(p.clicks) || Math.abs(q.impressions) - Math.abs(p.impressions));
}

/** `rows` are by query then page. The thresholds are rules of thumb, so they are returned with the answer. */
export function opportunities(rows: Row[], least: number) {
  const shown = rows.filter((r) => r.impressions >= least).sort((a, b) => b.impressions - a.impressions);
  const pagesFor = new Map<string, Row[]>();
  for (const r of shown) { const q = r.keys?.[0] ?? ''; pagesFor.set(q, [...(pagesFor.get(q) ?? []), r]); }
  return {
    nearly_there: shown.filter((r) => r.position > 3 && r.position <= 20),
    seen_but_not_chosen: shown.filter((r) => r.position <= 10 && r.ctr < 0.02),
    several_pages_for_one_query: [...pagesFor].filter(([, list]) => list.length > 1).map(([q, list]) => ({ query: q, pages: list.map((r) => tidy({ ...r, keys: [r.keys?.[1] ?? ''] }, ['page'])) })),
  };
}

const text = (description: string) => ({ type: 'string', description });
const site = text('The property: https://example.com/ with the last slash, or sc-domain:example.com. Leave out for the default.');
const period = {
  days: { type: 'integer', minimum: 1, maximum: 480, description: 'How many days, ending at end_date. Default 28.' },
  start_date: text('First day, as YYYY-MM-DD. Replaces days.'), end_date: text('Last day, as YYYY-MM-DD, Pacific time. Default: three days ago, when numbers are final, or today with include_fresh.'),
};
const narrow = {
  type: { type: 'string', enum: TYPES, description: 'Where in Google. Default web.' },
  ai_only: { type: 'boolean', description: 'Only Google\'s generative AI features, such as AI Overviews and AI Mode. Data starts on 18 May 2026. For web, webMultimodal and discover.' },
  filters: { type: 'array', description: 'All must match.', items: { type: 'object', required: ['dimension', 'expression'], properties: { dimension: { type: 'string', enum: DIMENSIONS }, operator: { type: 'string', enum: OPERATORS }, expression: text('For country, three letters such as ind. For device, MOBILE, DESKTOP or TABLET.') } } },
  include_fresh: { type: 'boolean', description: 'Include the last three days, whose numbers may still change.' },
};
const schema = (properties: object, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });

export const tools: Tool[] = [
  {
    name: 'list_sites', description: 'List the Search Console properties this sign-in can read. Use it first if a call says the site is not found.', inputSchema: schema({}),
    run: async (_, { api }) => ((await api(V3)) as { siteEntry?: object[] }).siteEntry ?? [],
  },
  {
    name: 'search_performance', description: 'Clicks, impressions, click rate and average position from Google Search, with totals. Group by query, page, country, device, date or searchAppearance. Set ai_only for AI Overviews and AI Mode.',
    inputSchema: schema({ site, ...period, dimensions: { type: 'array', items: { type: 'string', enum: DIMENSIONS }, description: 'Default ["query"]. Use [] for totals only.' }, limit: { type: 'integer', minimum: 1, maximum: LIMIT, description: 'Default 100.' }, ...narrow }),
    async run(args, context) {
      const dates = range(args, context.now); const dimensions = dimensionsOf(args.dimensions, ['query']);
      const limit = args.limit === undefined ? 100 : whole(args.limit, 'limit', 1, LIMIT);
      const [totals, rows] = await Promise.all([query(args, context, { dates, dimensions: [], limit: 1 }), dimensions.length ? query(args, context, { dates, dimensions, limit }) : []]);
      return { ...dates, totals: totals[0] ? tidy(totals[0], []) : 'No data for these dates.', rows: rows.map((r) => tidy(r, dimensions)), more_rows_may_exist: rows.length === limit, ...(dimensions.includes('query') && { note: HIDDEN }) };
    },
  },
  {
    name: 'compare_periods', description: 'Compare a period with the one just before it, of the same length. Lists the biggest changes in clicks, then impressions. Use it to explain a rise or a drop.',
    inputSchema: schema({ site, ...period, dimension: { type: 'string', enum: DIMENSIONS.filter((d) => d !== 'date'), description: 'Default page.' }, limit: { type: 'integer', minimum: 1, maximum: 1000, description: 'Default 25.' }, ...narrow }),
    async run(args, context) {
      const dates = range(args, context.now); const earlier = before(dates);
      const dimension = args.dimension === undefined ? 'page' : oneOf(args.dimension, 'dimension', DIMENSIONS.filter((d) => d !== 'date'));
      const limit = args.limit === undefined ? 25 : whole(args.limit, 'limit', 1, 1000);
      const [now, then, total, totalThen] = await Promise.all([
        query(args, context, { dates, dimensions: [dimension], limit: LIMIT }), query(args, context, { dates: earlier, dimensions: [dimension], limit: LIMIT }),
        query(args, context, { dates, dimensions: [], limit: 1 }), query(args, context, { dates: earlier, dimensions: [], limit: 1 }),
      ]);
      const side = (r: Row | null | undefined) => (r ? tidy(r, []) : null);
      return { period: { ...dates, totals: side(total[0]) }, before: { ...earlier, totals: side(totalThen[0]) },
        changes: changes(now, then).slice(0, limit).map((c) => ({ [dimension]: c.key, clicks_change: c.clicks, impressions_change: c.impressions, now: side(c.now), before: side(c.before) })), ...(dimension === 'query' && { note: HIDDEN }) };
    },
  },
  {
    name: 'find_opportunities', description: 'Find queries worth working on: ones ranking 4th to 20th, ones on the first page that few people click, and ones where several pages compete.',
    inputSchema: schema({ site, ...period, min_impressions: { type: 'integer', minimum: 1, maximum: 1_000_000, description: 'Ignore rows seen less often than this. Default 10. Raise it for a busy site.' }, limit: { type: 'integer', minimum: 1, maximum: 500, description: 'For each list. Default 25.' }, ...narrow }),
    async run(args, context) {
      const dates = range(args, context.now); const least = args.min_impressions === undefined ? 10 : whole(args.min_impressions, 'min_impressions', 1, 1_000_000);
      const limit = args.limit === undefined ? 25 : whole(args.limit, 'limit', 1, 500);
      const rows = await query(args, context, { dates, dimensions: ['query', 'page'], limit: LIMIT });
      const found = opportunities(rows, least); const show = (list: Row[]) => list.slice(0, limit).map((r) => tidy(r, ['query', 'page']));
      return { ...dates, rows_checked: rows.length, rules: `At least ${least} impressions. nearly_there: position 3 to 20. seen_but_not_chosen: position 10 or better and under 2% clicked. These are rules of thumb. Few impressions mean little evidence.`,
        nearly_there: show(found.nearly_there), seen_but_not_chosen: show(found.seen_but_not_chosen), several_pages_for_one_query: found.several_pages_for_one_query.slice(0, limit), note: HIDDEN };
    },
  },
  {
    name: 'inspect_url', description: 'Ask what Google knows about up to 10 pages: whether each is indexed and why not, last crawl, chosen canonical address, and structured data. This is the indexed copy, not a live test.',
    inputSchema: schema({ site, urls: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 10, description: 'Full addresses inside the property.' } }, ['urls']),
    async run(args, context) {
      const siteUrl = siteOf(args, context); const urls = args.urls;
      if (!Array.isArray(urls) || !urls.length || urls.length > 10 || !urls.every((u) => typeof u === 'string' && /^https?:\/\//.test(u))) throw new Error('urls must be 1 to 10 full addresses.');
      // One bad address shouldn't hide the answers for the others.
      return Promise.all((urls as string[]).map(async (url) => {
        try { return { url, ...((await context.api(INSPECT, { inspectionUrl: url, siteUrl })) as { inspectionResult?: object }).inspectionResult }; } catch (e) { return { url, error: e instanceof Error ? e.message : String(e) }; }
      }));
    },
  },
  {
    name: 'list_sitemaps', description: 'List the sitemaps sent to Search Console, with when Google last read them, and any errors.', inputSchema: schema({ site }),
    run: async (args, context) => ((await context.api(`${V3}/${encodeURIComponent(siteOf(args, context))}/sitemaps`)) as { sitemap?: object[] }).sitemap ?? [],
  },
];

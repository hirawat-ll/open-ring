# Search and AI answers plan

How people should find open-ring through Google, Bing, ChatGPT and similar tools, what is done, and what comes next. Written on 22 December 2026.

AEO means answer engine optimisation: being the source an AI assistant quotes. Google says this is ordinary search work, with no special files or markup ([its guide](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide)). So this is one plan, not two.

## Where we start

Found on the live site on 22 December 2026, before this work was published:

| Finding | Effect |
|---|---|
| The live site was an older build: no landing page, and `/app/` was missing | Search engines saw an almost empty app page |
| Title "open-ring", with no canonical address, sitemap or link preview | Nothing says what the page is for |
| Wrong addresses returned JSON | A dead end for people |
| The site is on `workers.dev` | A borrowed address: moving later means earning trust again |
| Another GitHub project is called [open-ring](https://github.com/stawiski/open-ring) (ring hardware) | The name alone is a weak search. Pair it with "aaboRing" or "smart ring". |
| Three searches about exporting or checking aaboRing data found no page that answers them | An open gap |

We have no Search Console numbers and no search volumes yet. The priorities below are judgement. Check them against real queries after four weeks.

## Who we want to reach

| They search for | Page | Priority |
|---|---|---|
| Export aaboRing data, aaboRing CSV | [`/guides/export-aaboring-data/`](../guides/export-aaboring-data/index.html) | 1 |
| aaboRing not connecting, not showing up | [`/guides/aaboring-not-connecting/`](../guides/aaboring-not-connecting/index.html) | 1 |
| Is aaboRing accurate, aaboRing oxygen always 95 to 98 | [`/guides/aaboring-app-readings/`](../guides/aaboring-app-readings/index.html) | 1 |
| Smart ring without app, open source smart ring app | [`/guides/smart-ring-without-app/`](../guides/smart-ring-without-app/index.html) | 2 |
| Does open-ring work with my ring | [`/rings/`](../rings/index.html) | 2 |
| Smart ring app privacy | [`/privacy/`](../privacy/index.html) | 3 |

We don't chase "best smart ring" or "what is SpO2". Large sites own those, and we have nothing new to add.

## What makes us worth quoting

First-hand facts nobody else has published: what an SR09 sends, what the app's code changes, and which parts are proven. Every page should:

1. Answer the question in the first two sentences, in words that make sense when quoted alone.
2. Say how we know, and what we haven't checked.
3. Use a table when comparing things, and link to the evidence.
4. Never claim more than the app does. No made-up ratings, reviews or medical claims.

## Phase 1: foundations (done)

- Titles, descriptions, canonical addresses and link previews on every page
- `sitemap.xml`, `robots.txt` and `llms.txt`, made by the build from [`src/site.ts`](../src/site.ts)
- Structured data: the project, the web app, articles and breadcrumbs. It has no ratings, so Google won't show the app rich result. FAQ markup is left out because Google [stopped showing it](https://developers.google.com/search/updates) in May 2026.
- Six new pages, readable without JavaScript, and questions on the landing page that link to them
- A real "not found" page with a 404 status
- All crawlers allowed, including `OAI-SearchBot`, which decides whether ChatGPT search can show us, and `GPTBot`, which is for training
- Tests that fail on a missing title, a dead link or an unlisted page
- A [Search Console server](../tools/search-console/README.md), so an AI assistant can read the results

`llms.txt` costs nothing because the build writes it, but Google ignores it. Don't spend time on it.

## Phase 2: launch (the owner's steps)

In this order:

1. **Done:** a real ring connected from Chrome, and the "Not proven yet" notices are gone.
2. **Decided:** the site stays on `workers.dev` for now (22 December 2026). To move later, change `SITE` in `src/site.ts` and the address in `.mcp.json`, redirect the old address, and add the new one to Search Console.
3. **Done:** published by merging to `main`.
4. **Done:** the sitemap is in Search Console and Bing, and the home page is indexed. Indexing was requested for the three priority 1 guides on 23 December 2026. Check in Search Console that they are indexed.
5. **Done:** the GitHub repository links to the site.

## Phase 3: first eight weeks

| Work | Why |
|---|---|
| Send aabo the findings and offer to publish their reply | Fair, and a page with both sides is more trustworthy |
| Compare the app's screens with raw data on a real ring | Turns our strongest page from "the code does" into "we saw" |
| Compare oxygen readings with a fingertip oximeter | Original test data, which others can cite |
| Protocol page for the SR09, for developers | Nobody else documents it. The GitHub copy should link to it. |
| Ring pages for boAt and Ultrahuman, **only once they work** | A page for an unsupported ring wastes the visit |
| Posts where owners and tinkerers are: Hacker News, r/SmartRings, the Gadgetbridge community, Hackaday tips | Links and mentions. Say who you are, and follow each place's rules. |

Don't buy links, post fake reviews, or make many near-identical pages.

## Phase 4: ongoing

Every month:

1. `compare_periods` by page and by query: what moved?
2. `find_opportunities`: improve pages ranking 4th to 20th, and rewrite titles that are seen but not chosen.
3. `search_performance` with `ai_only`: which pages appear in AI Overviews and AI Mode?
4. `inspect_url` on new or changed pages.
5. Ask ChatGPT, Gemini, Claude and Perplexity the five questions below. Note whether they mention or link to us, and whether what they say is right.

> How do I export data from an aaboRing? · Why won't my aaboRing connect? · Does the aaboRing app change oxygen readings? · Is there an open source app for aaboRing? · Can I use a smart ring without its app?

Change `updated` in `src/site.ts` only when the words change in a way that matters.

## How we judge it

| When | Good sign |
|---|---|
| 2 weeks after launch | All 9 pages in the sitemap are indexed |
| 8 weeks | Impressions for "aaboring" queries, and first page for at least one priority 1 query |
| 12 weeks | Cited by at least one AI assistant for one of the five questions |

These are targets, not forecasts. The aaboRing audience is small, so expect small numbers. The site has no analytics, by choice, so we see searches and clicks but not what people do afterwards.

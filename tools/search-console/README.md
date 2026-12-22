# Search Console server

Lets an AI assistant such as Claude Code read this site's Google Search data, over MCP. It has no dependencies, runs on your computer, and can only read.

| Tool | Answers |
|---|---|
| `search_performance` | Which searches and pages bring people? Set `ai_only` for AI Overviews and AI Mode. |
| `compare_periods` | What changed since the period before? |
| `find_opportunities` | Which queries are nearly on top, seen but not chosen, or split between pages? |
| `inspect_url` | Is this page indexed, and if not, why? |
| `list_sitemaps` | Has Google read the sitemap? |
| `list_sites` | Which properties can this sign-in read? |

## Set it up once

You need a [Search Console](https://search.google.com/search-console) property for the site.

1. In [Google Cloud](https://console.cloud.google.com/), create a project and turn on the **Google Search Console API**.
2. Choose one way to sign in.

**A service account** suits most people:

1. Under IAM & Admin, then Service Accounts, create one. It needs no roles.
2. Under Keys, add a JSON key and move the file to `~/.config/open-ring/search-console.json`.
3. In Search Console, under Settings, then Users and permissions, add the service account's email as a **Restricted** user.

**Your own Google account**, if your organisation blocks service account keys:

1. Under Google Auth Platform, set up the consent screen. Choose **Internal** if you have Google Workspace. An **External** app in testing signs you out every 7 days.
2. Create an OAuth client of type **Desktop app** and download its JSON file.
3. Run this, and open the address it prints:
   ```bash
   node tools/search-console/server.ts login path/to/client.json
   ```

Then protect the file. `login` already does this.

```bash
chmod 600 ~/.config/open-ring/search-console.json
```

Never put the key in this repository.

## Use it

Claude Code finds the server through [`.mcp.json`](../../.mcp.json). Start a new session in this folder and approve `search-console`. Then ask, for example, "Which searches nearly reach the first page?"

For another MCP client, run `node tools/search-console/server.ts` from this folder.

| Setting | Use |
|---|---|
| `SEARCH_CONSOLE_SITE` | The default property, written exactly as Search Console shows it: `https://example.com/` or `sc-domain:example.com` |
| `SEARCH_CONSOLE_KEY` | Another place for the key file |

## Good to know

- Default dates end three days ago, because newer numbers still change. Days are in Pacific time.
- Google hides rare queries, so query rows add up to less than the totals. On a small site most queries may be hidden.
- A new property has no history, so expect empty answers at first.
- The tests use made-up replies. A real sign-in has not been tested yet.

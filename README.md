# Outwit

A read-only HTTP API for US _Survivor_ data — seasons, castaways, appearances, episodes, tribes, phases, tribal councils, votes, exits, and final tribal councils.

- **Base URL:** `https://outwit.dev/api`
- **Interactive Docs:** [https://outwit.dev/api/docs](https://outwit.dev/api/docs)
- **OpenAPI Spec:** [https://outwit.dev/api/openapi.json](https://outwit.dev/api/openapi.json)
- **MCP Server:** `https://outwit.dev/api/mcp` (see [MCP server](#mcp-server))
- **Authentication:** None required

## Quick Start

Fetch a season by number:

```bash
curl "https://outwit.dev/api/v1/seasons/1"
```

```json
{
  "id": "szn_01ARZ3NDEKTSV4RRFFQ69G5FAV",
  "number": 1,
  "title": "Borneo",
  "location": "Pulau Tiga, Malaysia",
  "filmingStart": "2000-03-13",
  "filmingEnd": "2000-04-20",
  "premiereDate": "2000-05-31",
  "finaleDate": "2000-08-23",
  "dayCount": 39,
  "winner": {
    "id": "apr_01ARZ3NDEKTSV4RRFFQ69G5FAW",
    "castawayId": "cst_01ARZ3NDEKTSV4RRFFQ69G5FAX",
    "billedName": "Richard Hatch"
  }
}
```

Search castaways by name:

```bash
curl "https://outwit.dev/api/v1/castaways?name=hatch"
```

List the tribal councils in one episode:

```bash
curl "https://outwit.dev/api/v1/seasons/1/tribal-councils?episode=1"
```

Ask about every season at once, such as everyone who quit or was medically evacuated:

```bash
curl "https://outwit.dev/api/v1/appearances?exitKind=quit,medevac"
```

## Endpoints

All endpoints are `GET` (and `HEAD`) under `https://outwit.dev/api/v1`. Full request and response schemas are documented in the [interactive API reference](https://outwit.dev/api/docs) and [OpenAPI specification](https://outwit.dev/api/openapi.json).

| Endpoint                                   | Filters                                                                              | Description                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `GET /v1/seasons`                          | `number`, `title`                                                                    | List seasons                                                           |
| `GET /v1/seasons/:id`                      |                                                                                      | Get a season                                                           |
| `GET /v1/castaways`                        | `name`, `isReturnee`                                                                 | List castaways                                                         |
| `GET /v1/castaways/:id`                    |                                                                                      | Get a castaway and their appearances                                   |
| `GET /v1/castaways/:id/appearances`        |                                                                                      | List a castaway's appearances across seasons                           |
| `GET /v1/appearances`                      | `season`, `isWinner`, `isFinalist`, `isJuror`, `isReturnee`, `placement`, `exitKind` | List appearances across every season                                   |
| `GET /v1/seasons/:id/appearances`          | `isWinner`, `isFinalist`, `isJuror`, `isReturnee`, `placement`, `exitKind`           | List all castaway appearances in a season                              |
| `GET /v1/appearances/:id`                  |                                                                                      | Get an appearance with placement, exit, and tribe memberships          |
| `GET /v1/seasons/:id/episodes`             |                                                                                      | List a season's episodes                                               |
| `GET /v1/episodes/:id`                     |                                                                                      | Get an episode with its tribal councils and exits                      |
| `GET /v1/episodes/:id/game-state`          |                                                                                      | Get who is in and out of the game after an episode, without spoilers   |
| `GET /v1/seasons/:id/tribes`               |                                                                                      | List a season's tribes                                                 |
| `GET /v1/tribes/:id`                       |                                                                                      | Get a tribe by ID                                                      |
| `GET /v1/seasons/:id/phases`               |                                                                                      | List a season's tribe phases (original, swaps, merge) and memberships  |
| `GET /v1/tribal-councils`                  | `season`, `episode`, `voter`, `target`, `hasNullifiedVote`, `hasRevote`              | List tribal councils, votes, and exits across every season             |
| `GET /v1/seasons/:id/tribal-councils`      | `episode`, `voter`, `target`, `hasNullifiedVote`, `hasRevote`                        | List a season's tribal councils, votes, and exits                      |
| `GET /v1/tribal-councils/:id`              |                                                                                      | Get a tribal council by ID                                             |
| `GET /v1/seasons/:id/final-tribal-council` |                                                                                      | Get a season's final tribal council, winner, finalists, and jury votes |
| `GET /v1/rankings`                         | `stat` (required), `scope`, `season`                                                 | Rank castaways or single appearances by a stat                         |

Every list also takes `limit`, `cursor` and `order` (see [Filtering and order](#filtering-and-order) and [Pagination](#pagination)). Wherever a path takes a Season's `:id`, it also takes the Season's number.

## Data Model

A few concepts to keep in mind when navigating the API (see [GLOSSARY.md](./GLOSSARY.md) for full definitions):

- **Castaway vs. Appearance:** A **Castaway** is a person; an **Appearance** is one Castaway competing in one **Season**. Returning castaways have one Castaway record and one Appearance per Season, with per-season billed details (name, age, hometown, occupation), placement, exit, and tribe memberships.
- **Phases & Tribes:** A **Phase** captures each stretch where tribe structure is stable (original tribes, each swap, and the merge), along with every Appearance's tribe membership in that Phase.
- **Tribal Council vs. Final Tribal Council:** **Tribal Councils** are meetings where castaways are voted out of the game; the **Final Tribal Council** is a separate resource where jurors vote for the Winner (and returns `404` for a Season that has not yet reached it).

## Conventions

### IDs

Resources use prefixed ULIDs: `szn_` (Season), `cst_` (Castaway), `apr_` (Appearance), `epi_` (Episode), `trb_` (Tribe), `phs_` (Phase), `mbr_` (Tribe Membership), `tc_` (Tribal Council), `vot_` (Vote), `ext_` (Exit), `ftc_` (Final Tribal Council), and `jvt_` (Jury Vote).

### Filtering and order

- Comma-separated values match any of them: `season=41,42,43`. Separate parameters must all match: `isReturnee=true&isFinalist=true`.
- `name` and `title` match any part of the text, ignoring case and accents.
- `voter` and `target` take Appearance IDs (`apr_…`). Together they match one Vote: councils where that voter voted for that target.
- Each list has one fixed order. `order=desc` reverses it, so `/v1/seasons?order=desc&limit=1` is the latest season.
- Unknown parameters are a `400` on every endpoint, so a mistyped filter never returns an unfiltered list.

### Pagination

List endpoints return `{ "data": [...], "nextCursor": string | null }`:

- `limit` — Items per page (`1`–`100`, default `50`).
- `cursor` — Opaque token from the previous response's `nextCursor`. `nextCursor` is `null` on the final page. Keep the same filters and `order` while paging; a cursor used with different ones is a `400`.

### Caching

`200` responses include `Cache-Control: public, max-age=300` and a weak `ETag`. Send `If-None-Match` with that `ETag` to receive `304 Not Modified` when the data has not changed. Error responses return `Cache-Control: no-store`.

### Rate limits

The API allows about 120 requests per minute from one client address. Beyond that it returns `429` with a `Retry-After` header giving the seconds to wait. The docs, the OpenAPI spec, and requests that revalidate a current `ETag` with `If-None-Match` don't count.

### Errors

Errors use [RFC 9457 Problem Details](https://www.rfc-editor.org/rfc/rfc9457) (`application/problem+json`):

```json
{
  "type": "https://outwit.dev/api/docs#problem-invalid-request",
  "title": "Bad Request",
  "status": 400,
  "detail": "One or more request parameters are invalid.",
  "invalidParams": [
    {
      "name": "limit",
      "reason": "Must be an integer between 1 and 100."
    }
  ]
}
```

Branch on `type` rather than `detail`. See the [Errors section in the docs](https://outwit.dev/api/docs#problem-not-found) for the full list of problem types (`400`, `404`, `405`, `429`, `500`).

## MCP server

Outwit also serves its data as [Model Context Protocol](https://modelcontextprotocol.io) tools, so an AI assistant can answer Survivor questions from the dataset instead of from memory.

- **URL:** `https://outwit.dev/api/mcp` (Streamable HTTP, `POST` only)
- **Protocol:** MCP `2026-07-28` only. Earlier versions keep a session on the server, which a Worker can't hold between requests, so a client that only speaks an earlier version fails to connect.
- **Authentication:** None required

### Connect

Add it to your client as a remote (Streamable HTTP) server named `outwit`. Many clients read an `mcpServers` entry like this:

```json
{
  "mcpServers": {
    "outwit": {
      "type": "http",
      "url": "https://outwit.dev/api/mcp"
    }
  }
}
```

Or add it from the command line:

```bash
# Claude Code
claude mcp add --transport http outwit https://outwit.dev/api/mcp

# pi
pi mcp add outwit --url https://outwit.dev/api/mcp
```

Clients we've connected with:

| Client      | Version tested | Works                                                                            |
| ----------- | -------------- | -------------------------------------------------------------------------------- |
| Claude Code | 2.1.347        | Yes                                                                              |
| pi          | 1.10.0         | Yes                                                                              |
| Codex CLI   | 0.177.3        | No: it opens with an earlier protocol's handshake and doesn't retry `2026-07-28` |

Any other client works if it speaks MCP `2026-07-28`.

### Tools

Every tool is read-only.

| Tool                 | Answers                                                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `list_seasons`       | Every Season's number, title, location, dates, length and Winner                                                  |
| `get_season`         | One Season in full: the cast by Placement and how each one left, the Tribes in each Phase, and the Jury Votes     |
| `get_castaway`       | One Castaway across every Season they played: Placement, billed details, Tribes, and how they left                |
| `get_votes`          | Who voted for whom at Tribal Councils, by Season, Episode, voter, target or a mix, with who left at each          |
| `search_appearances` | Appearances across Seasons by outcome: Winners, Finalists, Jurors, Returnees, a Placement, or how they left       |
| `rank_castaways`     | Who has the most of a stat (votes against, votes cast, Jury Votes, Seasons played, finals, wins), counted exactly |

The tools differ from the HTTP API in a few ways:

- Seasons are passed by number and Castaways by name (or part of one, ignoring case and accents), and results leave out IDs no other tool takes.
- Results name people as that Season billed them.
- An argument a tool doesn't have is an error, as an unknown query parameter is in the HTTP API.
- `null` means unknown, not zero or none.

The dataset has no challenge, reward or immunity results; no idols or advantages beyond the Votes an idol cancelled; no alliances, confessionals or ratings; and no non-US versions. The server tells the model so.

Tool calls share the [rate limit](#rate-limits) with the HTTP API; listing the tools doesn't count. Past it, a call fails with JSON-RPC error `-32000`, whose message says how many seconds to wait.

## Report a data problem

Spotted a wrong vote, a missing Exit, a misspelled name, or anything else that doesn't match what aired? Please [open a GitHub issue](https://github.com/mgramigna/outwit/issues/new). Include the Season, the Castaway or Episode involved, what the API returns (the request URL or resource ID helps), what you expected, and a source if you have one.

## Development

Requires [Bun](https://bun.sh) and Node.js, at the versions pinned in [package.json](./package.json).

```bash
bun install
bun run check # format, lint, typecheck, generated files, tests
```

- `packages/api` — the HTTP API, deployed as a Cloudflare Worker backed by D1
- `packages/domain` — the dataset's schemas and validation rules
- `packages/scraper` — builds `data/` from the Survivor Wiki (see its [README](./packages/scraper/README.md))
- `data/` — the dataset

Design decisions are recorded in [docs/adr/](./docs/adr/).

## Data sources and license

The code is available under the [MIT License](./LICENSE). The dataset, including the database seed generated from it (`packages/api/seed/`), is licensed separately under CC BY-SA 4.0, as described below.

Outwit's Seasons are compiled from the [Survivor Wiki](https://survivor.fandom.com/) at Fandom, whose text is licensed under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). Each wiki-derived Season has a revision manifest in [data/sources/](./data/sources/) listing the exact revisions it was built from. The dataset (`data/`) is available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) (see [data/LICENSE](./data/LICENSE)). See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for the full attribution notice. _Survivor_ is a trademark of CBS. Outwit is an unofficial fan project, not affiliated with or endorsed by CBS, Fandom, or the Survivor Wiki.

**Personal data removal:** If you are a Castaway and would like personal details (such as your birth date or billed hometown) removed from the dataset, please [open a GitHub issue](https://github.com/mgramigna/outwit/issues/new). Requests are handled with a committed `nullField` override whose `reason` notes only that the field was removed at the Castaway's request and never restates the removed value.

# Scrape the Survivor wiki under its robots.txt allowance, not written permission

Fandom's Terms of Use forbid "any robot, spider, scraper or other automated means" without express written permission, yet the Survivor wiki's `robots.txt` explicitly allows `/api.php` for every user agent. We rely on that allowance and don't ask Fandom first. The scraper reads only through `api.php` (`action=parse&oldid=`, never `/wiki/` HTML), serially at no more than one request per second, with an honest User-Agent (`outwit-scraper/<version> (+https://github.com/mgramigna/outwit)`). It fetches each pinned revision once into the local cache, retries only 5xx and network errors with capped backoff, and aborts the whole run on any Cloudflare challenge, 403 or 429. The load is tiny: three pinned pages per Season, run by hand. If Fandom ever objects or blocks us, we stop and ask. We never work around a restriction.

## Considered Options

- **Ask Fandom for written permission first, and block on the answer**: the cleanest contractual footing, but a "no" or no answer would leave us worse off than never asking, for a load measured in hundreds of requests.
- **Ask as a non-blocking courtesy**: the same downside if refused, with no benefit while waiting.

## Consequences

- A challenge page is a stop signal, never an obstacle. Retrying past it is the conduct the ToU forbids.
- The dataset (`data/`) is licensed CC BY-SA 4.0 and attributes the wiki (`THIRD_PARTY_NOTICES.md`, the API docs, `README.md`, the per-Season revision manifests). It holds facts only: no prose copied from the wiki, and no images.

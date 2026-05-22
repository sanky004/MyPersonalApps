// IBJA Rates Worker
// Fetches https://ibjarates.com/ , parses the daily rate table, returns JSON.
// Cached at the edge for 15 minutes. CORS open so the app can hit it directly.

const IBJA_URL = "https://ibjarates.com/";
const CACHE_SECONDS = 900; // 15 min

const PRIVACY_HTML = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Bullion Tracker — Privacy Policy</title>
<style>
  body{font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;line-height:1.6;color:#222;background:#fafafa}
  h1{color:#b8860b}h2{margin-top:1.8em;color:#333}small{color:#666}
  .box{background:#fff;border:1px solid #eee;border-radius:8px;padding:24px;margin-top:20px}
</style></head><body>
<h1>Bullion Tracker — Privacy Policy</h1>
<small>Last updated: 22 May 2026</small>
<div class="box">
<p><strong>Bullion Tracker</strong> ("the App") is a free Android application that displays daily gold, silver and platinum reference rates published by the India Bullion and Jewellers Association (IBJA). This policy explains what data the App handles.</p>

<h2>1. Data we collect</h2>
<p><strong>We collect nothing.</strong> The App has no user accounts, no sign-up, no login, no analytics SDK, no advertising SDK, and no crash reporter. We do not track you.</p>

<h2>2. Data the App accesses on your device</h2>
<p>The App only requires the standard <em>Internet</em> permission so it can fetch publicly published IBJA rates from our server. No contacts, photos, location, files, microphone, camera, calendar, SMS or call data are accessed.</p>

<h2>3. Network requests</h2>
<p>The App makes outbound HTTPS requests to <code>https://ibja-rates.sankeertan.workers.dev</code> (a Cloudflare Worker we operate) and to Expo's update servers (so we can deliver code updates). These requests do not contain any personal data. Standard server logs (anonymised IP, user-agent, timestamp) may be retained by Cloudflare and Expo for up to 30 days for routine network operations.</p>

<h2>4. Third-party services</h2>
<ul>
<li><strong>Cloudflare Workers</strong> — hosts our IBJA rate proxy. <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare privacy policy</a>.</li>
<li><strong>Expo (Application Services)</strong> — delivers over-the-air JavaScript updates. <a href="https://expo.dev/privacy">Expo privacy policy</a>.</li>
<li><strong>IBJA (ibjarates.com)</strong> — original publisher of the rate data; we re-publish only the publicly available numeric rates.</li>
</ul>

<h2>5. Children</h2>
<p>The App is suitable for all ages and does not knowingly collect any data from anyone, including children under 13.</p>

<h2>6. Data deletion</h2>
<p>Because we don't collect any data, there is nothing to delete. Uninstalling the App removes all locally cached rate data.</p>

<h2>7. Accuracy of rates</h2>
<p>Rates are provided by IBJA and shown for informational purposes only. They exclude 3% GST and making charges. The App does not facilitate buying, selling, or trading of any metal.</p>

<h2>8. Changes to this policy</h2>
<p>If we ever start collecting data (e.g. add analytics), we will update this page and bump the "Last updated" date above before the change ships.</p>

<h2>9. Contact</h2>
<p>For privacy questions, email <a href="mailto:sanky004@gmail.com">sanky004@gmail.com</a>.</p>
</div>
</body></html>`;

const METALS = [
  { key: "gold999", label: "Gold 999", id: "Gold999", unit: "per_10g" },
  { key: "gold995", label: "Gold 995", id: "Gold995", unit: "per_10g" },
  { key: "gold916", label: "Gold 916", id: "Gold916", unit: "per_10g" },
  { key: "gold750", label: "Gold 750", id: "Gold750", unit: "per_10g" },
  { key: "gold585", label: "Gold 585", id: "Gold585", unit: "per_10g" },
  { key: "silver999", label: "Silver 999", id: "Silver999", unit: "per_kg" },
  { key: "platinum999", label: "Platinum 999", id: "Platinum999", unit: "per_10g" },
];

function parseIBJA(html) {
  const result = {
    date: null,
    rates: {},
    raw: { fetchedAt: new Date().toISOString() },
  };

  // Date: dd/mm/yyyy
  const dateMatch = html.match(/(\d{2}\/\d{2}\/\d{4})/);
  if (dateMatch) result.date = dateMatch[1];

  // IBJA renders rates inside <span id="lblGold999_AM">158354</span>
  // (and ..._PM). Empty span = not yet published.
  const toNum = (s) => {
    if (!s) return null;
    const n = parseInt(s.replace(/,/g, ""), 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const extract = (id, session) => {
    const re = new RegExp(
      `<span[^>]*id="lbl${id}_${session}"[^>]*>([\\s\\S]*?)<\\/span>`,
      "i"
    );
    const m = html.match(re);
    if (!m) return null;
    return toNum(m[1].trim());
  };

  for (const m of METALS) {
    result.rates[m.key] = {
      label: m.label,
      unit: m.unit,
      am: extract(m.id, "AM"),
      pm: extract(m.id, "PM"),
    };
  }

  // Session = PM if any PM value present today, else AM
  const anyPM = Object.values(result.rates).some((r) => r.pm != null);
  result.session = anyPM ? "PM" : "AM";

  // "Current" convenience: prefer PM, fall back to AM
  result.current = {};
  for (const [k, v] of Object.entries(result.rates)) {
    result.current[k] = v.pm ?? v.am ?? null;
  }

  return result;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
};

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: CORS });
    }

    const url = new URL(request.url);

    // Privacy policy page (required by Google Play)
    if (url.pathname === "/privacy" || url.pathname === "/privacy.html") {
      return new Response(PRIVACY_HTML, {
        headers: { "content-type": "text/html; charset=utf-8", ...CORS },
      });
    }

    // Friendly install redirect — short URL to share with friends
    if (url.pathname === "/install" || url.pathname === "/get") {
      return Response.redirect(
        "https://expo.dev/accounts/sankeertan/projects/bullion-tracker/builds/151303a8-7f01-408e-aeac-10e564bbd277",
        302
      );
    }

    // Stock quote(s) endpoint: /stock?symbols=RELIANCE.NS,TCS.NS
    // Returns: { quotes: [ { symbol, name, price, prevClose, change, changePct, currency, series: [...7 day closes] } ] }
    if (url.pathname === "/stock") {
      const raw = (url.searchParams.get("symbols") || "").trim();
      if (!raw) {
        return new Response(JSON.stringify({ error: "missing_symbols" }), {
          status: 400, headers: { "content-type": "application/json", ...CORS },
        });
      }
      const symbols = raw.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 25);
      try {
        const quotes = await Promise.all(symbols.map(async (sym) => {
          const yurl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=14d`;
          const r = await fetch(yurl, {
            headers: {
              "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
              "accept": "application/json",
            },
            cf: { cacheTtl: 60, cacheEverything: true },
          });
          if (!r.ok) return { symbol: sym, error: "fetch_failed", status: r.status };
          const j = await r.json();
          const res = j?.chart?.result?.[0];
          if (!res) return { symbol: sym, error: "no_data" };
          const meta = res.meta || {};
          const closes = (res.indicators?.quote?.[0]?.close || []).filter((x) => x != null);
          const series = closes.slice(-7);
          const price = meta.regularMarketPrice ?? closes[closes.length - 1] ?? null;
          const prev = meta.chartPreviousClose ?? meta.previousClose ?? closes[closes.length - 2] ?? null;
          const change = price != null && prev != null ? price - prev : null;
          const changePct = change != null && prev ? (change / prev) * 100 : null;
          return {
            symbol: meta.symbol || sym,
            name: meta.shortName || meta.longName || meta.symbol || sym,
            exchange: meta.exchangeName || meta.fullExchangeName || null,
            price,
            prevClose: prev,
            change,
            changePct,
            currency: meta.currency || "INR",
            marketState: meta.marketState || null,
            series,
          };
        }));
        return new Response(JSON.stringify({ quotes }), {
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "public, max-age=60",
            ...CORS,
          },
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: "stock_failed", detail: String(e) }), {
          status: 500, headers: { "content-type": "application/json", ...CORS },
        });
      }
    }

    // Stock search endpoint: /search?q=relian&region=india|usa
    if (url.pathname === "/search") {
      const q = (url.searchParams.get("q") || "").trim();
      const region = (url.searchParams.get("region") || "india").toLowerCase();
      if (!q || q.length < 2) {
        return new Response(JSON.stringify({ results: [] }), {
          headers: { "content-type": "application/json", ...CORS },
        });
      }
      try {
        const yurl = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=20&newsCount=0&listsCount=0`;
        const r = await fetch(yurl, {
          headers: {
            "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            "accept": "application/json",
          },
          cf: { cacheTtl: 3600, cacheEverything: true },
        });
        if (!r.ok) {
          return new Response(JSON.stringify({ error: "search_failed", status: r.status }), {
            status: 502, headers: { "content-type": "application/json", ...CORS },
          });
        }
        const j = await r.json();
        const quotes = Array.isArray(j?.quotes) ? j.quotes : [];
        const isIndian = (sym) => /\.(NS|BO)$/.test(sym);
        const isUS = (sym, exch) => {
          if (/\.(NS|BO|L|AX|TO|HK|SS|SZ|T|DE|PA|MI|MC|AS|BR|VI|SW|OL|HE|ST|CO|WA|JK|KS|KQ|TW|SI|MX|SA)$/.test(sym)) return false;
          if (!sym.includes(".")) return true; // bare ticker = US
          const e = (exch || "").toUpperCase();
          return e.includes("NYSE") || e.includes("NASDAQ") || e === "NMS" || e === "NYQ" || e === "ASE";
        };
        const ranked = quotes
          .filter((x) => x.symbol && (x.quoteType === "EQUITY" || x.quoteType === "ETF" || x.quoteType === "INDEX" || x.quoteType === "MUTUALFUND"))
          .map((x) => ({
            symbol: x.symbol,
            name: x.shortname || x.longname || x.symbol,
            exchange: x.exchDisp || x.exchange || "",
            type: x.quoteType || "",
            isIndian: isIndian(x.symbol),
            isUS: isUS(x.symbol, x.exchDisp || x.exchange),
          }))
          .sort((a, b) => {
            if (region === "usa") {
              return (b.isUS ? 1 : 0) - (a.isUS ? 1 : 0);
            }
            return (b.isIndian ? 1 : 0) - (a.isIndian ? 1 : 0);
          })
          .slice(0, 12);
        return new Response(JSON.stringify({ results: ranked }), {
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "public, max-age=3600",
            ...CORS,
          },
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: "search_failed", detail: String(e) }), {
          status: 500, headers: { "content-type": "application/json", ...CORS },
        });
      }
    }

    // Price history endpoint: /history?days=7
    if (url.pathname === "/history") {
      const days = Math.max(1, Math.min(30, parseInt(url.searchParams.get("days") || "7", 10)));
      try {
        const list = await env.HISTORY.list({ prefix: "snap:", limit: 1000 });
        // Keys look like snap:YYYY-MM-DD:AM|PM — lexicographic sort = chronological
        const sorted = list.keys.map((k) => k.name).sort();
        const cutoff = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
        const recent = sorted.filter((name) => name.slice(5, 15) >= cutoff);
        const points = [];
        for (const name of recent) {
          const val = await env.HISTORY.get(name, "json");
          if (val) points.push({ key: name.slice(5), ...val });
        }
        return new Response(
          JSON.stringify({ days, count: points.length, points }),
          { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300", ...CORS } }
        );
      } catch (e) {
        return new Response(
          JSON.stringify({ error: "history_failed", detail: String(e) }),
          { status: 500, headers: { "content-type": "application/json", ...CORS } }
        );
      }
    }

    const cache = caches.default;
    const cacheKey = new Request("https://ibja-rates-cache/v1", request);

    // 1. Try edge cache (unless ?fresh=1)
    if (!url.searchParams.has("fresh")) {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const r = new Response(cached.body, cached);
        r.headers.set("x-cache", "HIT");
        return r;
      }
    }

    // 2. Fetch IBJA
    let html;
    try {
      const res = await fetch(IBJA_URL, {
        headers: {
          "user-agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
          "accept":
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "accept-language": "en-IN,en;q=0.9",
        },
        cf: { cacheTtl: 300, cacheEverything: true },
      });
      if (!res.ok) throw new Error(`IBJA HTTP ${res.status}`);
      html = await res.text();
    } catch (e) {
      return new Response(
        JSON.stringify({ error: "fetch_failed", detail: String(e) }),
        { status: 502, headers: { "content-type": "application/json", ...CORS } }
      );
    }

    // 3. Parse
    let parsed;
    try {
      parsed = parseIBJA(html);
    } catch (e) {
      return new Response(
        JSON.stringify({ error: "parse_failed", detail: String(e) }),
        { status: 500, headers: { "content-type": "application/json", ...CORS } }
      );
    }

    // 4. Respond + cache
    const body = JSON.stringify({
      source: "IBJA",
      sourceUrl: IBJA_URL,
      ...parsed,
    });

    const resp = new Response(body, {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": `public, max-age=${CACHE_SECONDS}`,
        "x-cache": "MISS",
        ...CORS,
      },
    });
    ctx.waitUntil(cache.put(cacheKey, resp.clone()));

    // 5. Save snapshot to KV (one per session per day)
    if (env.HISTORY && parsed.date && parsed.current) {
      // parsed.date is dd/mm/yyyy — convert to YYYY-MM-DD for lex sort
      const [dd, mm, yyyy] = parsed.date.split("/");
      const isoDate = `${yyyy}-${mm}-${dd}`;
      const key = `snap:${isoDate}:${parsed.session}`;
      const snap = {
        date: parsed.date,
        session: parsed.session,
        current: parsed.current,
        savedAt: new Date().toISOString(),
      };
      ctx.waitUntil(env.HISTORY.put(key, JSON.stringify(snap)));
    }

    return resp;
  },
};

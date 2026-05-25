// IBJA Rates Worker
// Fetches https://ibjarates.com/ , parses the daily rate table, returns JSON.
// Cached at the edge for 15 minutes. CORS open so the app can hit it directly.

const IBJA_URL = "https://ibjarates.com/";
const CACHE_SECONDS = 900; // 15 min

const PRIVACY_HTML = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>GoldSilver — Privacy Policy</title>
<style>
  body{font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;line-height:1.6;color:#222;background:#fafafa}
  h1{color:#b8860b}h2{margin-top:1.8em;color:#333}small{color:#666}
  .box{background:#fff;border:1px solid #eee;border-radius:8px;padding:24px;margin-top:20px}
</style></head><body>
<h1>GoldSilver — Privacy Policy</h1>
<small>Last updated: 23 May 2026 · Published by VibeCo</small>
<div class="box">
<p><strong>GoldSilver: Rate &amp; Calculator</strong> ("the App") is a free Android application published by <strong>VibeCo</strong> that displays daily gold, silver and platinum reference rates published by the India Bullion and Jewellers Association (IBJA). This policy explains what data the App handles.</p>

<h2>1. Data we collect</h2>
<p><strong>We collect nothing.</strong> The App has no user accounts, no sign-up, no login, no analytics SDK, no advertising SDK, and no crash reporter. We do not track you.</p>

<h2>2. Data the App accesses on your device</h2>
<p>The App only requires the standard <em>Internet</em> permission so it can fetch publicly published IBJA rates from our server. No contacts, photos, location, files, microphone, camera, calendar, SMS or call data are accessed.</p>

<h2>3. Network requests</h2>
<p>The App makes outbound HTTPS requests to our backend API (a Cloudflare Worker operated by VibeCo) and to Expo's update servers (so we can deliver code updates). These requests do not contain any personal data. Standard server logs (anonymised IP, user-agent, timestamp) may be retained by Cloudflare and Expo for up to 30 days for routine network operations.</p>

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
  { key: "gold916", label: "Gold 916", id: "Gold916", unit: "per_10g" },
  { key: "silver999", label: "Silver 999", id: "Silver999", unit: "per_kg" },
  { key: "platinum999", label: "Platinum 999", id: "Platinum999", unit: "per_10g" },
];

function parseIBJA(html) {
  const fetchedAt = new Date();
  const result = {
    date: null,
    rates: {},
    raw: { fetchedAt: fetchedAt.toISOString() },
    asOf: {
      fetchedAt: fetchedAt.toISOString(),
      istDate: fetchedAt.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      }),
      istTime: fetchedAt.toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: true,
        timeZone: "Asia/Kolkata",
      }),
    },
  };

  // Date: IBJA includes several historical dates on the page; use latest valid dd/mm/yyyy.
  const dates = [...html.matchAll(/(\d{2})\/(\d{2})\/(\d{4})/g)]
    .map((m) => ({ text: m[0], time: Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])) }))
    .filter((d) => Number.isFinite(d.time))
    .sort((a, b) => b.time - a.time);
  if (dates.length) result.date = dates[0].text;
  result.asOf.ibjaDate = result.date;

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

async function pruneHistoryToLatestDates(history, keepDates = 7) {
  const list = await history.list({ prefix: "snap:", limit: 1000 });
  const names = list.keys.map((k) => k.name).sort();
  const dates = [...new Set(names.map((name) => name.slice(5, 15)))].sort();
  const keep = new Set(dates.slice(-keepDates));
  const stale = names.filter((name) => !keep.has(name.slice(5, 15)));
  await Promise.all(stale.map((name) => history.delete(name)));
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
        "https://expo.dev/accounts/sankeertan/projects/bullion-tracker/builds/dfc2aa75-1807-450f-9566-f6a55c20f7d2",
        302
      );
    }

    // FX endpoint: /fx?pair=USDINR  -> { pair, rate, asOf }
    if (url.pathname === "/fx") {
      const pair = (url.searchParams.get("pair") || "USDINR").toUpperCase();
      // Yahoo uses e.g. "INR=X" for USD->INR
      const ySym = pair === "USDINR" ? "INR=X" : `${pair.slice(3)}${pair.slice(0,3)}=X`;
      try {
        const yurl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ySym)}?interval=1d&range=5d`;
        const r = await fetch(yurl, {
          headers: {
            "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            "accept": "application/json",
          },
          cf: { cacheTtl: 60, cacheEverything: true },
        });
        if (!r.ok) {
          return new Response(JSON.stringify({ error: "fetch_failed", status: r.status }), {
            status: 502, headers: { "content-type": "application/json", ...CORS },
          });
        }
        const j = await r.json();
        const meta = j?.chart?.result?.[0]?.meta || {};
        const rate = meta.regularMarketPrice ?? null;
        return new Response(JSON.stringify({
          pair,
          rate,
          fetchedAt: new Date().toISOString(),
          asOf: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null,
        }), {
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "public, max-age=60",
            ...CORS,
          },
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: "fx_failed", detail: String(e) }), {
          status: 500, headers: { "content-type": "application/json", ...CORS },
        });
      }
    }

    // Stock quote(s) endpoint: /stock?symbols=RELIANCE.NS,TCS.NS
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
          const prev = closes[closes.length - 2] ?? meta.previousClose ?? meta.chartPreviousClose ?? null;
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

    // News + sentiment endpoint:
    //   /news?metal=gold|silver|platinum   (commodity)
    //   /news?symbol=AAPL                  (any stock ticker)
    // Returns: { metal?, symbol?, label, ticker, sentiment, reasoning, trend, articles }
    if (url.pathname === "/news") {
      const symbol = url.searchParams.get("symbol");
      const metal = (url.searchParams.get("metal") || "").toLowerCase();
      const map = {
        gold:     { ticker: "GC=F", query: "GC=F", label: "Gold" },
        silver:   { ticker: "SI=F", query: "SI=F", label: "Silver" },
        platinum: { ticker: "PL=F", query: "PL=F", label: "Platinum" },
      };
      let cfg;
      if (symbol) {
        cfg = { ticker: symbol, query: symbol, label: symbol };
      } else {
        cfg = map[metal || "gold"];
        if (!cfg) {
          return new Response(JSON.stringify({ error: "invalid_metal" }), {
            status: 400, headers: { "content-type": "application/json", ...CORS },
          });
        }
      }
      try {
        const headers = {
          "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          "accept": "application/json",
        };
        // 1. Chart for 3mo to compute momentum
        const chartUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(cfg.ticker)}?interval=1d&range=3mo`;
        // 2. News via Yahoo search
        const newsUrl = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(cfg.query)}&quotesCount=0&newsCount=10&listsCount=0`;
        const [cRes, nRes] = await Promise.all([
          fetch(chartUrl, { headers, cf: { cacheTtl: 900, cacheEverything: true } }),
          fetch(newsUrl,  { headers, cf: { cacheTtl: 900, cacheEverything: true } }),
        ]);

        // Trend
        let d1 = null, d7 = null, d30 = null, last = null;
        if (cRes.ok) {
          const cj = await cRes.json();
          const closes = (cj?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || []).filter((x) => x != null);
          if (closes.length >= 2) {
            last = closes[closes.length - 1];
            const prev = closes[closes.length - 2];
            d1 = ((last - prev) / prev) * 100;
            if (closes.length >= 8) {
              const p7 = closes[closes.length - 8];
              d7 = ((last - p7) / p7) * 100;
            }
            if (closes.length >= 31) {
              const p30 = closes[closes.length - 31];
              d30 = ((last - p30) / p30) * 100;
            } else if (closes.length >= 2) {
              const p0 = closes[0];
              d30 = ((last - p0) / p0) * 100;
            }
          }
        }

        // Simple momentum-based sentiment
        let sentiment = "HOLD";
        let reasoning = "Mixed signals — waiting for a clearer trend.";
        if (d7 != null && d30 != null) {
          if (d7 > 1.5 && d30 > 3) {
            sentiment = "BUY";
            reasoning = `Strong uptrend — up ${d7.toFixed(1)}% this week and ${d30.toFixed(1)}% this month. Momentum favours accumulation.`;
          } else if (d7 < -2 && d30 < -3) {
            sentiment = "WAIT";
            reasoning = `Downtrend — ${d7.toFixed(1)}% this week, ${d30.toFixed(1)}% this month. Better entries may follow.`;
          } else if (d7 > 0 && d30 > 0) {
            sentiment = "HOLD";
            reasoning = `Modest gains (${d7.toFixed(1)}% / ${d30.toFixed(1)}%). Existing positions look healthy.`;
          } else if (d7 < 0 && d30 > 0) {
            sentiment = "HOLD";
            reasoning = `Short-term dip (${d7.toFixed(1)}%) inside a longer uptrend (${d30.toFixed(1)}%). Likely consolidation.`;
          } else if (d7 > 0 && d30 < 0) {
            sentiment = "WATCH";
            reasoning = `Bounce of ${d7.toFixed(1)}% off a ${d30.toFixed(1)}% monthly drop. Confirm before adding.`;
          } else {
            sentiment = "WAIT";
            reasoning = `Weak action (${d7.toFixed(1)}% / ${d30.toFixed(1)}%). Patience may pay.`;
          }
        }

        // News
        let articles = [];
        if (nRes.ok) {
          const nj = await nRes.json();
          const news = Array.isArray(nj?.news) ? nj.news : [];
          articles = news.slice(0, 8).map((a) => ({
            title: a.title || "",
            link: a.link || "",
            publisher: a.publisher || "",
            publishedAt: a.providerPublishTime ? new Date(a.providerPublishTime * 1000).toISOString() : null,
          })).filter((a) => a.title && a.link);
        }

        return new Response(JSON.stringify({
          metal: symbol ? null : metal,
          symbol: symbol || null,
          label: cfg.label,
          ticker: cfg.ticker,
          sentiment,
          reasoning,
          trend: { d1, d7, d30 },
          articles,
        }), {
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "public, max-age=900",
            ...CORS,
          },
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: "news_failed", detail: String(e) }), {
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
      ctx.waitUntil(
        env.HISTORY.put(key, JSON.stringify(snap))
          .then(() => pruneHistoryToLatestDates(env.HISTORY, 7))
      );
    }

    return resp;
  },
};

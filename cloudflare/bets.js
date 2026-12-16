// Kalshi bets -> Discord. Runs from the Worker's cron every minute.
// Shows WHAT was bet on and the entry price, later whether it WON or LOST. Never the amount
// (contracts or money) nor the profit.
// Secrets (Cloudflare -> radar-live -> Settings -> Variables and Secrets, type Secret):
//   DISCORD_WEBHOOK     Discord channel webhook URL
//   KALSHI_KEY_ID       Kalshi API key id
//   KALSHI_PRIVATE_KEY  Kalshi API private key (the whole PEM text)
// State lives in KV (STATUS): "bets-state" = { cursor, pending: { ticker: { side, label, at } } }.

var KAPI = "https://api.elections.kalshi.com";
var KBASE = "/trade-api/v2";
var SPORTS = { KXESOCCERGAME: "⚽ eSoccer", KXEBASKETBALLGAME: "🏀 eBasketball", KXNHLGAME: "🏒 NHL", KXNHLGOAL: "🏒 NHL", KXNHLPTS: "🏒 NHL", KXNHLAST: "🏒 NHL", KXNHLSAVE: "🏒 NHL" };

function b64ToBytes(b64) {
  var bin = atob(b64);
  var out = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function derLen(n) {
  if (n < 128) return [n];
  var bytes = [];
  while (n > 0) { bytes.unshift(n & 255); n = n >> 8; }
  return [128 | bytes.length].concat(bytes);
}
function der(tag, body) {
  var head = [tag].concat(derLen(body.length));
  var out = new Uint8Array(head.length + body.length);
  out.set(head, 0); out.set(body, head.length);
  return out;
}
function concat(parts) {
  var len = 0; parts.forEach(function (p) { len += p.length; });
  var out = new Uint8Array(len); var o = 0;
  parts.forEach(function (p) { out.set(p, o); o += p.length; });
  return out;
}
// Kalshi hands out PKCS#1 keys ("BEGIN RSA PRIVATE KEY"); WebCrypto needs PKCS#8.
function pemToPkcs8(pem) {
  var isPkcs1 = pem.indexOf("BEGIN RSA PRIVATE KEY") >= 0;
  var body = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  var raw = b64ToBytes(body);
  if (!isPkcs1) return raw;
  var version = new Uint8Array([2, 1, 0]);
  var algo = new Uint8Array([48, 13, 6, 9, 42, 134, 72, 134, 247, 13, 1, 1, 1, 5, 0]);
  return der(48, concat([version, algo, der(4, raw)]));
}
async function importKey(pem) {
  var algo = { name: "RSA-PSS", hash: "SHA-256" };
  var text = pem.replace(/\\n/g, "\n");
  // keep only what is between BEGIN and END (labels or notes around the key are ignored)
  var mm = text.match(/-----BEGIN[^-]*-----([\s\S]*?)-----END[^-]*-----/);
  var core = mm ? mm[1] : text.replace(/-----[^-]+-----/g, "");
  var body = b64ToBytes(core.replace(/[^A-Za-z0-9+\/=]/g, ""));
  // Ed25519 keys (newer Kalshi keys): PKCS#8 of 48 bytes with OID 1.3.101.112 (06 03 2B 65 70)
  for (var i = 0; i + 4 < body.length && i < 20; i++) {
    if (body[i] === 6 && body[i + 1] === 3 && body[i + 2] === 43 && body[i + 3] === 101 && body[i + 4] === 112) {
      var ek = await crypto.subtle.importKey("pkcs8", body, { name: "Ed25519" }, false, ["sign"]);
      return ek;
    }
  }
  // the header may be missing or not match the content: try both encodings
  try { return await crypto.subtle.importKey("pkcs8", body, algo, false, ["sign"]); } catch (e) { /* try PKCS#1 */ }
  var version = new Uint8Array([2, 1, 0]);
  var rsa = new Uint8Array([48, 13, 6, 9, 42, 134, 72, 134, 247, 13, 1, 1, 1, 5, 0]);
  return crypto.subtle.importKey("pkcs8", der(48, concat([version, rsa, der(4, body)])), algo, false, ["sign"]);
}
export async function signer(env) {
  var key = await importKey(String(env.KALSHI_PRIVATE_KEY));
  return async function (method, path) {
    var ts = String(Date.now());
    var data = new TextEncoder().encode(ts + method + path);
    var alg = key.algorithm && key.algorithm.name === "Ed25519" ? { name: "Ed25519" } : { name: "RSA-PSS", saltLength: 32 };
    var sig = new Uint8Array(await crypto.subtle.sign(alg, key, data));
    var s = ""; for (var i = 0; i < sig.length; i++) s += String.fromCharCode(sig[i]);
    return { "KALSHI-ACCESS-KEY": String(env.KALSHI_KEY_ID).trim(), "KALSHI-ACCESS-TIMESTAMP": ts, "KALSHI-ACCESS-SIGNATURE": btoa(s) };
  };
}
export async function kalshi(sign, path, query) {
  var headers = await sign("GET", KBASE + path);
  headers["Accept"] = "application/json";
  var r = await fetch(KAPI + KBASE + path + (query ? "?" + query : ""), { headers: headers });
  if (!r.ok) throw new Error("Kalshi " + path + " " + r.status + " " + (await r.text()).slice(0, 200));
  return r.json();
}
var PUB = { headers: { "User-Agent": "radar-live-bets/1.0", "Accept": "application/json" } };
async function marketInfo(ticker, sign) {
  // public endpoints need a User-Agent from Cloudflare; fall back to the signed request
  var get = async function (path) {
    var r0 = await fetch(KAPI + KBASE + path, PUB);
    if (r0.ok) return r0.json();
    if (sign) { try { return await kalshi(sign, path, ""); } catch (e) { return null; } }
    return null;
  };
  var mj = await get("/markets/" + encodeURIComponent(ticker));
  var r = { ok: !!mj, json: async function () { return mj; } };
  if (!r.ok) return null;
  var m = (await r.json()).market || {};
  var ev = null;
  if (m.event_ticker) {
    var ej = await get("/events/" + encodeURIComponent(m.event_ticker));
    ev = ej ? ej.event || null : null;
  }
  var slug = "market";
  var series = (ev && ev.series_ticker) || String(ticker).split("-")[0];
  var sj = await get("/series/" + encodeURIComponent(series));
  if (sj) {
    var title = (sj.series || {}).title || "";
    slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "market";
  }
  return { m: m, ev: ev, slug: slug };
}
function sportOf(ticker, ev) {
  var series = (ev && ev.series_ticker) || String(ticker).split("-")[0];
  return { name: SPORTS[series] || "🎯 " + series, series: series };
}
function describe(ticker, side, info) {
  var m = info ? info.m : {};
  var ev = info ? info.ev : null;
  // "eSoccer: Palmeiras (Vini) vs Flamengo (Bradley)" -> "Palmeiras (Vini) vs Flamengo (Bradley)"
  // keep the "A vs B" part: "eSoccer: A vs B" -> "A vs B"; "Winnipeg vs New Jersey: Points" -> "Winnipeg vs New Jersey"
  var rawTitle = (ev && ev.title) || m.title || ticker;
  var game = rawTitle.split(/:\s*/).filter(function (x) { return / vs /i.test(x); })[0] || rawTitle;
  var pickName = m.yes_sub_title || m.subtitle || m.title || ticker;
  var pick = side === "yes" ? pickName : "NO on " + pickName;
  var sp = sportOf(ticker, ev);
  // same pattern as the Radar pages: kalshi.com/markets/<series>/<slug of series title>/<event>
  var evt = (m && m.event_ticker) || (ev && ev.event_ticker) || String(ticker).split("-").slice(0, 2).join("-");
  var link = "https://kalshi.com/markets/" + sp.series.toLowerCase() + (evt ? "/" + ((info && info.slug) || "market") + "/" + evt.toLowerCase() : "");
  // market name for the channel's format, e.g. "Palmeiras (Vini) vs Flamengo (Bradley): Flamengo (Bradley) wins"
  var market = (game + ": " + (m.title || pickName)).replace(/\|/g, "/");
  return { game: game, pick: pick, market: market, yesNo: side === "yes" ? "YES" : "NO", side: (side === "yes" ? "YES " : "NO ") + pickName, sport: sp.name, series: sp.series, link: link };
}
// Kalshi's pages block Discord's link preview, so new bets carry the bot's own card (embed) with a picture
var SITE = "https://kennethtp-maker.github.io/Condor_bet3.0/";
function artOf(series) {
  var s = String(series || "").toUpperCase();
  if (s.indexOf("ESOCCER") >= 0) return { icon: SITE + "esoccer/icon-512.png", color: 0x1f9d55 };
  if (s.indexOf("EBASKETBALL") >= 0) return { icon: SITE + "ebasketball/icon-512.png", color: 0xe8590c };
  if (s.indexOf("CS2") >= 0) return { icon: SITE + "cs2/icon-512.png", color: 0xf59f00 };
  if (s.indexOf("NBA") >= 0) return { icon: SITE + "nba/icon-512.png", color: 0x1d428a };
  if (s.indexOf("NHL") >= 0) return { icon: SITE + "icon-512.png", color: 0x4c6ef5 };
  return { icon: SITE + "parlays/icon-512.png", color: 0x7048e8 };
}
function betCard(d, price, conf) {
  var a = artOf(d.series);
  return {
    title: String(d.game).slice(0, 250), url: d.link, color: a.color,
    description: "**" + d.yesNo + "** · " + String(d.side.replace(/^(YES|NO) /, "")).slice(0, 200) + (price ? " @ " + price : ""),
    thumbnail: { url: a.icon },
    fields: [{ name: "Confidence", value: cap(conf), inline: true }, { name: "Sport", value: String(d.sport).slice(0, 60), inline: true }]
  };
}
export async function discord(env, content, embeds) {
  if (env.STATUS && (await env.STATUS.get("bets-stop"))) return;   // stopped: send nothing
  var r = await fetch(String(env.DISCORD_WEBHOOK).trim(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // Discord groups consecutive messages from the same sender: an invisible first line keeps them apart
    body: JSON.stringify(Object.assign({ username: "KJTP's PICK", avatar_url: "https://radar-live.kenneth-tp.workers.dev/avatar.jpg?v=1", content: content, allowed_mentions: { parse: [] } }, embeds ? { embeds: embeds } : {}))
  });
  if (!r.ok) throw new Error("Discord " + r.status + " " + (await r.text()).slice(0, 200));
}

// Kalshi keys set but no Discord yet: only check that Kalshi accepts the keys (no bet details kept).
async function connectionCheck(env) {
  var note;
  try {
    var sign = await signer(env);
    var f = await kalshi(sign, "/portfolio/fills", "limit=5");
    note = { ok: true, fillsVisible: (f.fills || []).length };
  } catch (e) {
    // shape of the key only (never its content) to help fix a bad paste
    var k = String(env.KALSHI_PRIVATE_KEY || "");
    var core = (k.match(/-----BEGIN[^-]*-----([\s\S]*?)-----END[^-]*-----/) || [null, k])[1].replace(/[^A-Za-z0-9+\/=]/g, "");
    note = { ok: false, error: String(e).slice(0, 300), keyShape: { chars: k.length, lines: k.split(/\n/).length,
      hasBegin: /-----BEGIN/.test(k), hasEnd: /-----END/.test(k), header: (k.match(/-----BEGIN ([A-Z ]+)-----/) || [])[1] || null,
      base64Chars: core.length }, keyIdChars: String(env.KALSHI_KEY_ID || "").trim().length };
  }
  var txt = JSON.stringify(note);
  if ((await env.STATUS.get("bets-check")) !== txt) await env.STATUS.put("bets-check", txt);
  return "check " + txt;
}

// entry price in cents for the side bought (Kalshi gives cents or dollars depending on the field)
export function priceCents(f) {
  var yes = f.yes_price != null ? Number(f.yes_price) : f.yes_price_dollars != null ? Number(f.yes_price_dollars) * 100 : null;
  var no = f.no_price != null ? Number(f.no_price) : f.no_price_dollars != null ? Number(f.no_price_dollars) * 100 : (yes != null ? 100 - yes : null);
  var v = f.side === "no" ? no : yes;
  return v == null || isNaN(v) ? null : v;
}

// "high" / "medium" / "low" from the Radar model: our probability for the side bought minus the entry price.
// Only for eSoccer and eBasketball match markets; otherwise no confidence is added.
var RADAR = { KXESOCCERGAME: "https://kennethtp-maker.github.io/Condor_bet3.0/esoccer/data/esoccer.json",
              KXEBASKETBALLGAME: "https://kennethtp-maker.github.io/Condor_bet3.0/ebasketball/data/ebasketball.json",
              KXCS2GAME: "https://kennethtp-maker.github.io/Condor_bet3.0/cs2/data/cs2.json" };
var NBA_DATA = "https://kennethtp-maker.github.io/Condor_bet3.0/nba/data/nba.json";
var NBA_SERIES = ["KXNBAPTS", "KXNBAREB", "KXNBAAST", "KXNBA3PT", "KXNBAPRA"];
function confFromEdge(p, priceC) { var edge = p - priceC / 100; return edge >= 0.06 ? "high" : edge >= 0.02 ? "medium" : "low"; }
async function confidence(ticker, side, priceC, d) {
  try {
    var series = String(ticker).split("-")[0];
    if (priceC == null) return null;
    if (NBA_SERIES.indexOf(series) >= 0) {   // NBA props: our probability for this exact market
      var nr = await fetch(NBA_DATA, { cf: { cacheTtl: 120 } });
      if (!nr.ok) return null;
      var nm = ((await nr.json()).markets || []).find(function (x) { return x.t === ticker; });
      if (!nm) return null;
      return confFromEdge(side === "no" ? 1 - nm.p : nm.p, priceC);
    }
    if (!RADAR[series]) return null;
    var r = await fetch(RADAR[series], { cf: { cacheTtl: 120 } });
    if (!r.ok) return null;
    var data = await r.json();
    var evt = String(ticker).split("-").slice(0, 2).join("-");
    var m = (data.upcoming || []).concat(data.justStarted || []).find(function (x) { return x.id === evt; });
    if (!m) return null;
    var suffix = String(ticker).split("-")[2] || "";
    var name = (d.side || "").replace(/^(YES|NO) /, "");
    var inPar = (name.match(/\(([^)]+)\)/) || [])[1];
    if (inPar) name = inPar;
    var code = function (n) { return String(n || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4); };
    var isA = name === m.a || code(m.a) === suffix, isB = name === m.b || code(m.b) === suffix;
    var p = suffix === "TIE" ? m.md : isA ? m.ma : isB ? m.mb : null;
    if (p == null) return null;
    if (side === "no") p = 1 - p;
    var edge = p - priceC / 100;
    return edge >= 0.06 ? "high" : edge >= 0.02 ? "medium" : "low";
  } catch (e) { return null; }
}

// Resumed on Dec 2 (2:15 pm, the user's time) without replaying the bets made while paused: buys before RESUME_FROM are
// skipped and the old open bets are forgotten (no WIN/LOSS for them). Messages start at START_AFTER, when KV's daily
// write limit resets (it was used up on Dec 2; without saving its state the bot could post a bet twice). Bets made in
// between are posted then.
// Resumed again on Dec 14 (≈11:15 am the user's time), eSoccer and eBasketball only: the buys made while paused are
// skipped (never posted) and the old open bets are forgotten. The old KV switch "bets-paused" is no longer read;
// KV "bets-stop" (any value) stops every message.
var RESUME_FROM = 1797264808;                  // 2026-12-14 16:13 UTC
var START_AFTER = Date.parse("2026-12-03T00:05:00Z");
// only these Kalshi series reach Discord (the user's choice, Dec 14): eSoccer and eBasketball matches
export var BETS_VERSION = "2026-12-16a";   // shown by /bets-status, to confirm Cloudflare runs this code

// /bets-status: counts and switches only (never tickers, games, prices or amounts)
export async function betsStatus(env) {
  if (!env.STATUS) return { version: BETS_VERSION, kv: false };
  var raw = await env.STATUS.get("bets-state"), st = raw ? JSON.parse(raw) : null;
  var j = async function (k) { var v = await env.STATUS.get(k); try { return v ? JSON.parse(v) : null; } catch (e) { return v; } };
  return {
    version: BETS_VERSION, now: new Date().toISOString(),
    configured: { kalshiKey: !!env.KALSHI_KEY_ID, kalshiPrivateKey: !!env.KALSHI_PRIVATE_KEY, discordWebhook: !!env.DISCORD_WEBHOOK },
    switches: { stop: !!(await env.STATUS.get("bets-stop")), oldPausedKey: !!(await env.STATUS.get("bets-paused")), resumeFrom: (await env.STATUS.get("bets-resume-from")) || null },
    state: st ? { cursor: new Date(st.cursor * 1000).toISOString(), open: Object.keys(st.pending || {}).length, webhookChecked: !!st.webhookChecked } : null,
    resumeFrom: new Date(RESUME_FROM * 1000).toISOString(),
    last: await j("bets-last"), lastError: await j("last-bets-error"), webhook: await j("bets-webhook")
  };
}

export function allowedSeries(ticker) { return /^KX(ESOCCER|EBASKETBALL)/.test(String(ticker || "")); }

function cap(c) { return c ? c.charAt(0).toUpperCase() + c.slice(1) : "N/A"; }

export async function checkBets(env) {
  if (!env.KALSHI_KEY_ID || !env.KALSHI_PRIVATE_KEY || !env.STATUS) return "not configured";
  if (!env.DISCORD_WEBHOOK) return connectionCheck(env);
  // pause switch: KV key "bets-paused" (any value) stops every Discord message. To resume: set "bets-resume-from"
  // to the current unix time, then delete "bets-paused", so the bets made while paused are never posted
  if (await env.STATUS.get("bets-stop")) return "stopped";
  if (Date.now() < START_AFTER) return "waiting for " + new Date(START_AFTER).toISOString();
  var raw = await env.STATUS.get("bets-state");
  var st = raw ? JSON.parse(raw) : null;
  var nowS = Math.floor(Date.now() / 1000);
  // resume without replay: KV "bets-resume-from" = unix seconds; buys before it are skipped (set it when deleting "bets-paused")
  var rf = parseInt((await env.STATUS.get("bets-resume-from")) || "0", 10);
  if (st && rf && st.cursor < rf) {
    st.cursor = rf;
    Object.keys(st.pending).forEach(function (t) { if (st.pending[t].at < rf) delete st.pending[t]; });
  }
  if (st && st.cursor < RESUME_FROM) {   // paused before: skip what was bought meanwhile, forget the old open bets
    st.cursor = RESUME_FROM;
    Object.keys(st.pending).forEach(function (t) { if (st.pending[t].at < RESUME_FROM) delete st.pending[t]; });
  }
  if (!st) {  // first run: start from now, do not replay old bets
    await env.STATUS.put("bets-state", JSON.stringify({ cursor: nowS, pending: {} }));
    return "initialised";
  }
  var sign = await signer(env);
  var changed = false;
  if (!st.webhookChecked) {  // check the webhook once without posting anything (GET returns its info)
    var wr = await fetch(String(env.DISCORD_WEBHOOK).trim());
    await env.STATUS.put("bets-webhook", JSON.stringify({ at: new Date().toISOString(), status: wr.status }));
    st.webhookChecked = wr.ok;
    changed = true;
  }
  var log = [];

  // 1) new buys since the cursor -> one message per market and side
  var fills = (await kalshi(sign, "/portfolio/fills", "limit=200&min_ts=" + (st.cursor - 5))).fills || [];
  var seen = st.seen || [];
  var groups = {};
  var maxTs = st.cursor;
  fills.forEach(function (f) {
    var id = f.fill_id || f.trade_id || (f.ticker + f.created_time);
    var t = Math.floor(new Date(f.created_time).getTime() / 1000);
    if (t > maxTs) maxTs = t;
    if (seen.indexOf(id) >= 0 || f.action !== "buy" || !allowedSeries(f.ticker)) return;
    seen.push(id);
    var g0 = groups[f.ticker + "|" + f.side] || { ticker: f.ticker, side: f.side, w: 0, px: 0 };
    var px = priceCents(f);
    var c = Number(f.count || f.count_fp || 1) || 1;   // used only to average the entry price, never shown
    if (px != null) { g0.px += px * c; g0.w += c; }
    groups[f.ticker + "|" + f.side] = g0;
  });
  for (var k in groups) {
    var g = groups[k];
    if (st.pending[g.ticker] && st.pending[g.ticker].side === g.side) continue;  // already announced
    var d = describe(g.ticker, g.side, await marketInfo(g.ticker, sign));
    var price = g.w ? Math.round(g.px / g.w) + "¢" : null;
    var conf = await confidence(g.ticker, g.side, g.w ? g.px / g.w : null, d);
    // channel format: 🎯 KALSHI PICK | <market> | YES @ 42¢ | Confidence: High
    var line = "🎯 KALSHI PICK | " + d.market + " | " + d.yesNo + (price ? " @ " + price : "");
    // new bet: the text line keeps the channel's format; the bot's own card adds the picture
    await discord(env, line + " | Confidence: " + cap(conf) + "\n<" + d.link + ">", [betCard(d, price, conf)]);
    st.pending[g.ticker] = { side: g.side, pick: d.pick, game: d.game, sport: d.sport, link: d.link, at: nowS, line: line, price: price };
    changed = true; log.push("bet " + g.ticker);
  }
  if (maxTs > st.cursor) { st.cursor = maxTs; changed = true; }
  st.seen = seen.slice(-300);

  // resend the open bets once when the KV key "bets-resend" is set (e.g. after fixing a bad message)
  var only = await env.STATUS.get("bets-resend");   // "1" = all open bets, or one market ticker
  if (only) {
    await env.STATUS.delete("bets-resend");
    for (var tk in st.pending) {
      if ((only !== "1" && only !== tk) || !allowedSeries(tk)) continue;
      var pp = st.pending[tk];
      var pc = pp.price ? parseFloat(pp.price) : null;
      var cf = await confidence(tk, pp.side, pc, { side: (pp.line || "").split(" — ").slice(-1)[0].replace(/ @ .*$/, "") });
      var yn = / \| NO( @|$)/.test(pp.line || "") ? "NO" : "YES";
      var dd = { game: pp.game, link: pp.link, sport: pp.sport, series: String(tk).split("-")[0], yesNo: yn,
                 side: yn + " " + String(pp.pick || "").replace(/^NO on /, "") };
      await discord(env, pp.line + " | Confidence: " + cap(cf) + "\n<" + pp.link + ">", [betCard(dd, pp.price, cf)]);
      log.push("resent " + tk);
    }
  }

  // 2) settlements of announced bets -> won / lost
  var tickers = Object.keys(st.pending);
  if (tickers.length) {
    var oldest = Math.min.apply(null, tickers.map(function (t) { return st.pending[t].at; }));
    var sets = (await kalshi(sign, "/portfolio/settlements", "limit=200&min_ts=" + (oldest - 60))).settlements || [];
    for (var i = 0; i < sets.length; i++) {
      var s = sets[i];
      var p = st.pending[s.ticker];
      if (!p || !s.market_result || !allowedSeries(s.ticker)) continue;
      var won = s.market_result === p.side;
      var voided = s.market_result !== "yes" && s.market_result !== "no";
      await discord(env, (p.line ? p.line.split("\n")[0] : "🎯 KALSHI PICK | " + p.game) + " | " + (voided ? "VOID" : won ? "WIN" : "LOSS") + "\n<" + p.link + ">");
      delete st.pending[s.ticker];
      changed = true; log.push((won ? "won " : "lost ") + s.ticker);
    }
    // forget bets older than 7 days that never settled
    Object.keys(st.pending).forEach(function (t) { if (nowS - st.pending[t].at > 7 * 86400) { delete st.pending[t]; changed = true; } });
  }
  if (changed) await env.STATUS.put("bets-state", JSON.stringify(st));  // KV writes only when something happened
  return log.join(", ") || "no news";
}

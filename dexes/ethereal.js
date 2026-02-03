/**
 * Ethereal DEX module
 * Fetches positions from Ethereal DEX
 *
 * Key behavior:
 * - If subaccountName is NOT provided, we resolve the first subaccount by sender (no name filter).
 * - If subaccountName is provided:
 *   - If it looks like bytes32 hex (0x + 64 hex chars), we use it as-is.
 *   - Otherwise we encode ASCII name to bytes32 (zero-padded).
 * - 404 "Position not found" is treated as "no active position" (returns null), not as an error.
 */

const ETHEREAL_API_BASE = "https://api.ethereal.trade";

/* ================== HELPERS ================== */

function etherealBytes32Name(name) {
  // bytes32 = ascii string hex, zero-padded to 32 bytes
  const hex = Buffer.from(String(name || ""), "utf8").toString("hex");
  const padded = hex.length > 64 ? hex.slice(0, 64) : hex.padEnd(64, "0");
  return "0x" + padded;
}

function isBytes32Hex(v) {
  const s = String(v || "").trim().toLowerCase();
  return /^0x[0-9a-f]{64}$/.test(s);
}

function normalizeEtherealTicker(input) {
  // Accept "ethusd", "ETH-USD", "eth-usd", "eth_perp" (mapped to ETHUSD) etc.
  const raw = String(input || "").trim();
  if (!raw) return "";

  const up = raw.toUpperCase();
  const alnum = up.replace(/[^A-Z0-9]/g, "");

  // Common alias: BTC-PERP -> BTCUSD (best-effort)
  if (alnum.endsWith("PERP")) {
    const base = alnum.slice(0, -4);
    if (base) return base + "USD";
  }

  return alnum;
}

async function etherealGet(path, params) {
  const base = String(ETHEREAL_API_BASE || "").replace(/\/$/, "");
  const url = new URL(base + path);

  if (params && typeof params === "object") {
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null || v === "") continue;

      // allow arrays: { productIds: ["id1","id2"] } -> ?productIds=id1&productIds=id2
      if (Array.isArray(v)) {
        for (const item of v) {
          if (item === undefined || item === null || item === "") continue;
          url.searchParams.append(k, String(item));
        }
        continue;
      }

      url.searchParams.set(k, String(v));
    }
  }

  const r = await fetch(url.toString(), { method: "GET" });
  const text = await r.text();

  if (!r.ok) {
    throw new Error(`Ethereal HTTP ${r.status}: ${text}`);
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Ethereal: cannot parse JSON: ${text.slice(0, 300)}`);
  }
}

function pickFirstId(res) {
  if (!res) return null;

  if (Array.isArray(res)) {
    return res?.[0]?.id ?? null;
  }

  if (Array.isArray(res.data)) {
    return res.data?.[0]?.id ?? null;
  }

  if (res.id) return res.id;

  return null;
}

/* ================== SUBACCOUNT / PRODUCT ================== */

async function getEtherealSubaccountId(sender, subaccountName) {
  if (!sender) return null;

  // If subaccountName is not provided, resolve by sender only and pick first
  const params = { sender, order: "desc", limit: 1 };

  // If provided: allow bytes32 hex or ascii name
  if (subaccountName) {
    params.name = isBytes32Hex(subaccountName)
      ? String(subaccountName).trim()
      : etherealBytes32Name(subaccountName);
  }

  // Swagger: GET /v1/subaccount?sender=...&name=... (name is optional here)
  const res = await etherealGet("/v1/subaccount", params);

  return pickFirstId(res);
}

async function getEtherealProductId(ticker) {
  const t = normalizeEtherealTicker(ticker);
  if (!t) return null;

  // /v1/product?orderBy=createdAt&ticker=ETHUSD
  const res = await etherealGet("/v1/product", { orderBy: "createdAt", ticker: t });

  return pickFirstId(res);
}

async function getEtherealMarketPrices(productIds = []) {
  const ids = (productIds || []).filter(Boolean);
  if (!ids.length) return new Map();

  // GET /v1/product/market-price?productIds=... (repeated params supported)
  const res = await etherealGet("/v1/product/market-price", { productIds: ids });

  const map = new Map();
  const rows = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
  for (const row of rows) {
    if (!row?.productId) continue;
    map.set(String(row.productId), row);
  }
  return map;
}

/* ================== POSITION NORMALIZATION ================== */

function etherealSideToString(side) {
  // Swagger examples often use numeric side: 0/1
  // NOTE: This mapping assumes 0=LONG, 1=SHORT. If Ethereal uses the opposite,
  // adjust here after verifying in UI.
  if (side === 0 || side === "0") return "LONG";
  if (side === 1 || side === "1") return "SHORT";

  const s = String(side || "").toUpperCase().trim();
  if (s === "LONG" || s === "SHORT") return s;

  return null;
}

async function getEtherealActivePosition(subaccountId, productId) {
  if (!subaccountId || !productId) return null;

  try {
    const res = await etherealGet("/v1/position/active", {
      subaccountId,
      productId,
    });

    // Some APIs return {} when no position. Handle both.
    if (Array.isArray(res)) return res[0] || null;
    if (res && typeof res === "object" && Object.keys(res).length === 0) return null;
    return res;
  } catch (e) {
    const msg = String(e?.message || e);
    // 404 "Position not found ..." is normal when there is no active position
    if (msg.includes("Ethereal HTTP 404")) return null;
    throw e;
  }
}

function normalizeEtherealPosition(p, ticker, marketPriceRow = null) {
  const sideStr = etherealSideToString(p?.side);
  const sizeAbs = Math.abs(Number(p?.size ?? 0));
  const sign = sideStr === "SHORT" ? -1 : 1;

  const cost = Number(p?.cost ?? 0);
  const incNotional = Number(p?.totalIncreaseNotional ?? 0);
  const decNotional = Number(p?.totalDecreaseNotional ?? 0);

  // "value" proxy: prefer net increase-decrease notional if available, otherwise fallback to cost.
  let positionValue = Math.abs(incNotional - decNotional);
  if (!positionValue || !Number.isFinite(positionValue)) {
    positionValue = Math.abs(cost);
  }

  const entryPx = sizeAbs > 0 ? Math.abs(cost) / sizeAbs : 0;

  // Market/mark price: prefer oraclePrice, then bestBid/bestAsk.
  const oraclePrice = Number(marketPriceRow?.oraclePrice ?? 0);
  const bestBid = Number(marketPriceRow?.bestBidPrice ?? 0);
  const bestAsk = Number(marketPriceRow?.bestAskPrice ?? 0);
  const markPx = oraclePrice || bestBid || bestAsk || 0;

  // Funding/fees: include them so "loss threshold" sees them.
  const fees = Number(p?.feesAccruedUsd ?? 0);
  const fundingAccrued = Number(p?.fundingAccruedUsd ?? p?.fundingUsd ?? 0);

  // Unrealized PnL approximation based on markPx and entryPx.
  let unrealized = 0;
  if (markPx && sizeAbs) {
    if (sideStr === "SHORT") unrealized = (entryPx - markPx) * sizeAbs;
    else unrealized = (markPx - entryPx) * sizeAbs;
  }

  const uPnl = unrealized + fundingAccrued - fees;

  return {
    source: "ethereal",
    dex: "ethereal",
    token: normalizeEtherealTicker(ticker) || String(p?.productId || ""),
    side: sideStr || (sign > 0 ? "LONG" : "SHORT"),
    size: sign * sizeAbs,
    positionValue,
    entryPx,
    markPx,
    uPnl,
    liquidationPx: Number(p?.liquidationPrice ?? 0),
  };
}

/* ================== SELECTION ================== */

function isEtherealSelected(tokenADex, tokenBDex) {
  const normalizeDex = (d) => String(d || "").toLowerCase().trim();
  const a = normalizeDex(tokenADex);
  const b = normalizeDex(tokenBDex);
  return a === "ethereal" || b === "ethereal";
}

/* ================== PUBLIC API ================== */

/**
 * Fetches watched positions from Ethereal DEX.
 *
 * config:
 * - sender (required when ethereal leg is used)
 * - subaccountName (optional)
 *   - if omitted: first subaccount for sender is used
 *   - if provided:
 *     - bytes32 hex is accepted (0x + 64 hex chars)
 *     - otherwise treated as ASCII name and encoded to bytes32
 * - tokenA/tokenADex, tokenB/tokenBDex: used to decide which tickers to query
 */
export async function getEtherealPositions(config = {}) {
  const { sender, subaccountName, tokenA, tokenADex, tokenB, tokenBDex } = config;

  if (!isEtherealSelected(tokenADex, tokenBDex)) return [];

  if (!sender) {
    console.log("Ethereal: sender missing");
    return [];
  }

  // Only request positions for the tokens we actually watch (TOKEN_A/TOKEN_B),
  // but only if their DEX is ethereal.
  const normalizeDex = (d) => String(d || "").toLowerCase().trim();
  const watch = [];
  if (normalizeDex(tokenADex) === "ethereal") watch.push(tokenA);
  if (normalizeDex(tokenBDex) === "ethereal") watch.push(tokenB);

  const uniq = Array.from(new Set(watch.map((x) => normalizeEtherealTicker(x)).filter(Boolean)));
  if (!uniq.length) return [];

  const subaccountId = await getEtherealSubaccountId(sender, subaccountName);
  if (!subaccountId) {
    console.log("Ethereal: cannot resolve subaccountId (check sender/subaccount)");
    return [];
  }

  // 1) resolve productIds for watched tickers
  const tickerToProductId = new Map();
  for (const ticker of uniq) {
    const productId = await getEtherealProductId(ticker);
    if (!productId) {
      console.log(`Ethereal: product not found for ticker=${ticker}`);
      continue;
    }
    tickerToProductId.set(ticker, productId);
  }

  const productIds = Array.from(new Set(Array.from(tickerToProductId.values())));
  const priceMap = await getEtherealMarketPrices(productIds);

  // 2) fetch active positions per productId
  const out = [];
  for (const [ticker, productId] of tickerToProductId.entries()) {
    let pos = null;
    try {
      pos = await getEtherealActivePosition(subaccountId, productId);
    } catch (e) {
      console.log(`Ethereal position fetch failed for ${ticker}:`, e?.message || e);
      continue;
    }

    if (!pos) continue;

    const mpRow = priceMap.get(String(productId)) || null;
    const norm = normalizeEtherealPosition(pos, ticker, mpRow);
    if (norm.size !== 0 || norm.positionValue !== 0) out.push(norm);
  }

  return out;
}
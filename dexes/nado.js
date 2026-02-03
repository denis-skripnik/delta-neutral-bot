/**
 * Nado DEX module
 * Fetches positions from Nado DEX
 */

const NADO_GATEWAY_REST_ENDPOINT = "https://gateway.prod.nado.xyz/v1";

function hexNo0x(s) {
  return String(s || "").toLowerCase().replace(/^0x/, "");
}

function isBytes32Hex(s) {
  const h = hexNo0x(s);
  return /^[0-9a-f]{64}$/.test(h);
}

function asciiToHex(str) {
  return Buffer.from(str, "utf8").toString("hex");
}

// subaccount bytes32 = bytes20(address) + bytes12(subId)
// subId default = "default" padded with zeros to 12 bytes
function buildNadoSubaccountBytes32(addressHex, label = "default") {
  const addr = hexNo0x(addressHex);
  if (!/^[0-9a-f]{40}$/.test(addr)) {
    throw new Error(`Bad address for Nado subaccount: ${addressHex}`);
  }

  const labelHex = asciiToHex(label);
  // bytes12 = 24 hex chars
  const subIdHex = labelHex.length > 24 ? labelHex.slice(0, 24) : labelHex.padEnd(24, "0");
  return "0x" + addr + subIdHex;
}

/**
 * Parses Nado subaccount from env variable
 * Supports formats:
 * - full bytes32: 0x...
 * - address:label
 * - address (default label used)
 * @param {string} value - NADO_SUBACCOUNT env value
 * @returns {string} bytes32 subaccount
 */
function parseNadoSubaccountEnv(value) {
  if (!value) throw new Error("Set NADO_SUBACCOUNT");

  if (isBytes32Hex(value)) return "0x" + hexNo0x(value);

  const parts = String(value).split(":").map((x) => x.trim()).filter(Boolean);
  if (parts.length === 1) {
    return buildNadoSubaccountBytes32(parts[0], "default");
  }
  if (parts.length === 2) {
    return buildNadoSubaccountBytes32(parts[0], parts[1]);
  }

  throw new Error(`Bad NADO_SUBACCOUNT format: ${value}`);
}

async function nadoQueryIsolatedPositions(subaccount, endpoint) {
  const base = String(endpoint || "").replace(/\/$/, "");
  if (!base) return [];

  const url =
    `${base}/query` +
    `?type=isolated_positions&subaccount=${encodeURIComponent(subaccount)}`;

  const r = await fetch(url, { method: "GET" });
  const text = await r.text();

  if (!r.ok) {
    throw new Error(`Nado HTTP ${r.status}: ${text}`);
  }

  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Nado: cannot parse JSON: ${text.slice(0, 300)}`);
  }

  if (json.status !== "success") {
    throw new Error(`Nado API error status: ${json.status}`);
  }

  return json.data?.isolated_positions || [];
}


async function nadoQuerySubaccountInfo(subaccount, endpoint) {
  const base = String(endpoint || "").replace(/\/$/, "");
  if (!base) return null;

  const url =
    `${base}/query` +
    `?type=subaccount_info&subaccount=${encodeURIComponent(subaccount)}`;

  const r = await fetch(url, { method: "GET" });
  const text = await r.text();

  if (!r.ok) {
    throw new Error(`Nado HTTP ${r.status}: ${text}`);
  }

  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Nado: cannot parse JSON: ${text.slice(0, 300)}`);
  }

  if (json.status !== "success") {
    throw new Error(`Nado API error status: ${json.status}`);
  }

  return json.data || null;
}

function normalizeNadoPerpBalance(pb, perpProductsById) {
  const productId = pb?.product_id ?? pb?.productId;
  const bal = pb?.balance || {};
  if (productId == null) return null;

  const amountX18 = BigInt(bal.amount || "0");
  if (amountX18 === 0n) return null;

  const vQuoteX18 = BigInt(bal.v_quote_balance || "0");

  const prod = perpProductsById?.get(Number(productId)) || {};
  const oraclePxX18 = BigInt(prod?.oracle_price_x18 || "0");

  const absSize = Math.abs(Number(amountX18) / 1e18);
  const markPx = Number(oraclePxX18) / 1e18;

  // For perp_balances the sign of amount usually indicates direction
  const side = amountX18 > 0n ? "LONG" : "SHORT";

  // Docs: v_quote_balance is typically "negative of entry cost"
  const entryCostUsd = Math.abs(Number(vQuoteX18) / 1e18);
  const positionValue = absSize * markPx;

  // Approximate unrealized PnL using entryCost vs current value
  const uPnl =
    side === "LONG"
      ? positionValue - entryCostUsd
      : entryCostUsd - positionValue;

  return {
    source: "nado",
    dex: "nado",
    token: nadoTokenFromProductId(productId),
    side,
    size: side === "LONG" ? absSize : -absSize,
    positionValue,
    entryPx: absSize > 0 ? entryCostUsd / absSize : 0,
    markPx,
    uPnl,
  };
}

/**
 * Checks if Nado is selected in config
 * @param {string} tokenADex - TOKEN_A_DEX
 * @param {string} tokenBDex - TOKEN_B_DEX
 * @returns {boolean}
 */
function isNadoSelected(tokenADex, tokenBDex) {
  const normalizeDex = (d) => String(d || "").toLowerCase().trim();
  const a = normalizeDex(tokenADex);
  const b = normalizeDex(tokenBDex);
  return a === "nado" || b === "nado";
}

// in-memory cache: product_id -> symbol
let nadoSymbolsMap = null;
let nadoSymbolsLoadedAt = 0;

/**
 * Loads and caches Nado symbols mapping
 * Cache TTL: 6 hours
 */
async function loadNadoSymbolsMapIfNeeded(endpoint) {
  if (!endpoint) return null;

  // кеш на 6 часов, чтобы не дергать каждый цикл
  const TTL_MS = 6 * 60 * 60 * 1000;
  const now = Date.now();
  if (nadoSymbolsMap && now - nadoSymbolsLoadedAt < TTL_MS) return nadoSymbolsMap;

  const base = String(endpoint || "").replace(/\/$/, "");
  const url = `${base}/symbols`;

  const r = await fetch(url, { method: "GET" });
  const text = await r.text();
  if (!r.ok) throw new Error(`Nado symbols HTTP ${r.status}: ${text}`);

  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Nado symbols: cannot parse JSON: ${text.slice(0, 300)}`);
  }

  const map = new Map();
  for (const row of json || []) {
    const pid = Number(row?.product_id);
    const sym = String(row?.symbol || "").trim();
    if (Number.isFinite(pid) && sym) map.set(pid, sym);
  }

  nadoSymbolsMap = map;
  nadoSymbolsLoadedAt = now;
  return nadoSymbolsMap;
}

function nadoTokenFromProductId(productId) {
  const pid = Number(productId);
  if (nadoSymbolsMap && Number.isFinite(pid)) {
    const sym = nadoSymbolsMap.get(pid);
    if (sym) return sym;
  }
  return `product:${productId}`;
}

function normalizeNadoIsolatedPosition(ip) {
  const baseBal = ip?.base_balance?.balance || {};
  const productId = ip?.base_balance?.product_id ?? ip?.base_balance?.productId ?? "?";
  const baseProd = ip?.base_product || {};

  const amountX18 = BigInt(baseBal.amount || "0");
  const vQuoteX18 = BigInt(baseBal.v_quote_balance || "0");
  const oraclePxX18 = BigInt(baseProd.oracle_price_x18 || "0");

  const absSize = Math.abs(Number(amountX18) / 1e18);
  const markPx = Number(oraclePxX18) / 1e18;

  // Эвристика стороны: v_quote_balance обычно "negative of entry cost"
  const side = vQuoteX18 < 0n ? "LONG" : "SHORT";

  const entryCostUsd = Math.abs(Number(vQuoteX18) / 1e18);
  const positionValue = absSize * markPx;

  // Приближение uPnL через entryCost vs текущая стоимость
  const uPnl = side === "LONG" ? positionValue - entryCostUsd : entryCostUsd - positionValue;

  return {
    source: "nado",
    dex: "nado",
    token: nadoTokenFromProductId(productId),
    side,
    size: side === "LONG" ? absSize : -absSize,
    positionValue,
    entryPx: absSize > 0 ? entryCostUsd / absSize : 0,
    markPx,
    uPnl,
  };
}

/**
 * Fetches all positions from Nado DEX
 * @param {Object} config - Configuration object
 * @param {string} config.subaccount - NADO_SUBACCOUNT env value
 * @param {string} config.endpoint - Nado gateway endpoint
 * @param {string} config.tokenADex - TOKEN_A_DEX
 * @param {string} config.tokenBDex - TOKEN_B_DEX
 * @returns {Promise<Array>} Array of position objects
 */
export async function getNadoPositions(config = {}) {
  const { subaccount, endpoint = NADO_GATEWAY_REST_ENDPOINT, tokenADex, tokenBDex } = config;

  if (!endpoint || !subaccount) return [];
  if (!isNadoSelected(tokenADex, tokenBDex)) return [];

  await loadNadoSymbolsMapIfNeeded(endpoint);

  const parsedSubaccount = parseNadoSubaccountEnv(subaccount);
  const isolated = await nadoQueryIsolatedPositions(parsedSubaccount, endpoint);

  const isoPositions = isolated
    .map(normalizeNadoIsolatedPosition)
    .filter((p) => p.size !== 0 || p.positionValue !== 0);

  if (isoPositions.length > 0) return isoPositions;

  // Fallback for cross-margin / general perp positions
  const info = await nadoQuerySubaccountInfo(parsedSubaccount, endpoint);
  if (!info) return [];

  const perpBalances = info?.perp_balances || [];
  const perpProducts = info?.perp_products || [];

  const perpProductsById = new Map(
    perpProducts
      .map((p) => [Number(p?.product_id ?? p?.productId), p])
      .filter(([k]) => Number.isFinite(k))
  );

  return perpBalances
    .map((pb) => normalizeNadoPerpBalance(pb, perpProductsById))
    .filter(Boolean);
}

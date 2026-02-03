/**
 * Paradex DEX module (read-only token)
 *
 * Use-case:
 * - User copies a Readonly Token from Paradex UI
 * - Bot uses it directly as JWT: Authorization: Bearer <token>
 *
 * Docs:
 * - Readonly Tokens are JWTs with extended expiry
 * - Positions endpoint: GET https://api.prod.paradex.trade/v1/positions
 */

const PARADEX_API_BASE = "https://api.prod.paradex.trade/v1";

function safeNum(x) {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}

function parseTokenFromMarket(market) {
  // Example market: "BTC-USD-PERP" -> "BTC"
  const m = String(market || "").trim();
  if (!m) return "";
  return (m.split("-")[0] || "").toUpperCase();
}

function computeMarkPx(entryPx, sizeSigned, pricePnl) {
  // If unrealized_pnl is price PnL (excluding funding), then:
  // pricePnl = (mark - entry) * sizeSigned  =>  mark = entry + pricePnl/sizeSigned
  if (!Number.isFinite(entryPx) || entryPx <= 0) return 0;
  if (!Number.isFinite(sizeSigned) || sizeSigned === 0) return entryPx;

  const mark = entryPx + (pricePnl / sizeSigned);
  return Number.isFinite(mark) && mark > 0 ? mark : entryPx;
}

/**
 * Main export function returning normalized positions.
 *
 * @param {Object} config
 * @param {string} config.readonlyToken - Paradex Readonly Token (JWT) from UI
 * @returns {Promise<Array>} normalized positions
 */
export async function getParadexPositions(config = {}) {
  const readonlyToken = String(config.readonlyToken || "").trim();
  if (!readonlyToken) return [];

  const url = `${PARADEX_API_BASE}/positions`;

  const r = await fetch(url, {
    method: "GET",
    headers: {
      "Accept": "application/json",
      "Authorization": `Bearer ${readonlyToken}`,
    },
  });

  if (!r.ok) {
    const t = await r.text().catch(() => "");
    throw new Error(`Paradex HTTP ${r.status}: ${t}`);
  }

  const json = await r.json();
  const rows = Array.isArray(json?.results) ? json.results : [];
  if (!rows.length) return [];

  return rows
    .filter((p) => String(p?.status || "").toUpperCase() === "OPEN")
    .map((p) => {
      const sideRaw = String(p?.side || "").toUpperCase();
      const side =
        sideRaw === "LONG" ? "LONG" :
        sideRaw === "SHORT" ? "SHORT" :
        null;

      if (!side) return null;

      // Paradex returns signed size (negative for SHORT)
      const sizeSigned = safeNum(p?.size);
      if (!sizeSigned) return null;

      const entryPx =
        safeNum(p?.average_entry_price_usd) ||
        safeNum(p?.average_entry_price);

      if (!entryPx) return null;

      // Paradex provides:
      // - unrealized_pnl (price PnL)
      // - unrealized_funding_pnl (funding component)
      // Keep a single uPnl number as total = price + funding.
      const pricePnl = safeNum(p?.unrealized_pnl);
      const fundingPnl = safeNum(p?.unrealized_funding_pnl);
      const uPnl = pricePnl + fundingPnl;

      const markPx = computeMarkPx(entryPx, sizeSigned, pricePnl);
      const positionValue = Math.abs(sizeSigned) * markPx;

      return {
        source: "paradex",
        dex: "paradex",
        token: parseTokenFromMarket(p?.market),
        side,
        size: sizeSigned,
        positionValue,
        entryPx,
        markPx,
        uPnl,
        liquidationPx: safeNum(p?.liquidation_price),
      };
    })
    .filter(Boolean);
}

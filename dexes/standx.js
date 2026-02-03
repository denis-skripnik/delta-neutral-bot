/**
 * StandX Perps DEX module
 *
 * Docs:
 * - Base URL: https://perps.standx.com
 * - Query user positions: GET /api/query_positions (JWT auth required)
 *   Authorization: Bearer <your_jwt_token>
 *
 * Reference:
 * https://docs.standx.com/standx-api/perps-http
 */

const STANDX_API_BASE = "https://perps.standx.com";

function safeNum(x) {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}

function parseTokenFromSymbol(symbol) {
  // Example: "BTC-USD" -> "BTC"
  const s = String(symbol || "").trim();
  if (!s) return "";
  return (s.split("-")[0] || "").toUpperCase();
}

/**
 * Fetch StandX positions
 *
 * @param {Object} config
 * @param {string} config.token - StandX API token (JWT) from UI sessions
 * @param {string} [config.symbol] - optional trading pair, e.g. "BTC-USD"
 * @returns {Promise<Array>} normalized positions
 */
export async function getStandxPositions(config = {}) {
  const { token, symbol } = config;
  if (!token) return [];

  const qs = symbol ? `?symbol=${encodeURIComponent(symbol)}` : "";
  const url = `${STANDX_API_BASE}/api/query_positions${qs}`;

  const r = await fetch(url, {
    method: "GET",
    headers: {
      "Accept": "application/json",
      "Authorization": `Bearer ${token}`,
    },
  });

  if (!r.ok) {
    const t = await r.text().catch(() => "");
    throw new Error(`StandX HTTP ${r.status}: ${t}`);
  }

  const json = await r.json();
  const rows = Array.isArray(json) ? json : [];

  if (!rows.length) return [];

  return rows
    .filter((p) => String(p?.status || "").toLowerCase() === "open")
    .map((p) => {
      const qtySigned = safeNum(p?.qty);
      if (!qtySigned) return null;

      const side = qtySigned < 0 ? "SHORT" : "LONG";
      const qtyAbs = Math.abs(qtySigned);

      const entryPx = safeNum(p?.entry_price);
      const markPx = safeNum(p?.mark_price) || entryPx;

      // StandX returns signed position_value, normalize to positive
      const positionValueApi = safeNum(p?.position_value);
      const positionValue =
        positionValueApi ? Math.abs(positionValueApi) : (qtyAbs * markPx);

      const uPnl = safeNum(p?.upnl);
      const liquidationPx =
        safeNum(p?.liq_price) || safeNum(p?.bankruptcy_price);

      // size convention: LONG positive, SHORT negative
      const size = side === "LONG" ? qtyAbs : -qtyAbs;

      return {
        source: "standx",
        dex: "standx",
        token: parseTokenFromSymbol(p?.symbol),
        side,
        size,
        positionValue,
        entryPx,
        markPx,
        uPnl,
        liquidationPx,
      };
    })
    .filter(Boolean);
}

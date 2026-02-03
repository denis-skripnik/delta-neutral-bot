/**
 * Extended DEX module
 * Fetches positions from Extended DEX on StarkNet
 */

const EXTENDED_API_BASE = "https://api.starknet.extended.exchange";

/**
 * Fetches all positions from Extended DEX
 * @param {string} extendedApiKey - API key for Extended
 * @returns {Promise<Array>} Array of position objects
 */
export async function getExtendedPositions(extendedApiKey) {
  if (!extendedApiKey) return [];

  const url = `${EXTENDED_API_BASE}/api/v1/user/positions`;

  const r = await fetch(url, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      "X-API-KEY": extendedApiKey,
    },
  });

  if (!r.ok) {
    const t = await r.text();
    throw new Error(`Extended HTTP ${r.status}: ${t}`);
  }

  const json = await r.json();
  if (json.status !== "OK") {
    throw new Error(`Extended API error: ${json.status}`);
  }

  return (json.data || []).map((p) => ({
    source: "extended",
    dex: "extended",
    token: p.market,
    side: p.side,
    size: Number(p.size) * (p.side === "LONG" ? 1 : -1),
    positionValue: Number(p.value),
    entryPx: Number(p.openPrice),
    markPx: Number(p.markPrice),
    uPnl: Number(p.unrealisedPnl),
    leverage: Number(p.leverage),
    liquidationPx: Number(p.liquidationPrice),
  }));
}

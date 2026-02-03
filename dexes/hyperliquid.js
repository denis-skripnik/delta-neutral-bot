/**
 * Hyperliquid DEX module
 * Fetches positions from Hyperliquid perpetual DEXes
 */

const HL_INFO_URL = "https://api.hyperliquid.xyz/info";

async function hlInfo(body) {
  const r = await fetch(HL_INFO_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!r.ok) throw new Error(`HL HTTP ${r.status}`);
  return r.json();
}

async function getPerpDexNames() {
  const res = await hlInfo({ type: "perpDexs" });
  return (res || []).map((x) => x?.name ?? null).filter(Boolean);
}

async function getClearinghouseState(user, dexName) {
  return hlInfo({
    type: "clearinghouseState",
    user,
    dex: dexName,
  });
}

function extractHlPositions(chState, dex) {
  const assetPositions =
    chState?.assetPositions || chState?.state?.assetPositions || [];

  return assetPositions
    .map((p) => {
      const pos = p?.position || p;
      const szi = Number(pos?.szi ?? pos?.size ?? 0);
      const positionValue = Number(pos?.positionValue ?? 0);

      return {
        source: "hyperliquid",
        dex,
        token: pos?.coin ?? pos?.asset ?? null,
        side: szi > 0 ? "LONG" : "SHORT",
        size: szi,
        positionValue,
        entryPx: Number(pos?.entryPx ?? 0),
        markPx: Number(pos?.markPx ?? 0),
        uPnl: Number(pos?.unrealizedPnl ?? 0),
      };
    })
    .filter((p) => p.size !== 0 || p.positionValue !== 0);
}

/**
 * Fetches all positions from Hyperliquid perpetual DEXes
 * @param {string} userAddress - Hyperliquid account address
 * @returns {Promise<Array>} Array of position objects
 */
export async function getHyperliquidPositions(userAddress) {
  if (!userAddress) return [];

  const dexes = await getPerpDexNames();
  const out = [];

  for (const dex of dexes) {
    const st = await getClearinghouseState(userAddress, dex);
    out.push(...extractHlPositions(st, dex));
  }

  return out;
}

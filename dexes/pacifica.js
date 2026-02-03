import fetch from "node-fetch";

const PACIFICA_API_BASE = "https://api.pacifica.fi/api/v1";

function normalizePacificaPosition(p) {
  const side =
    p?.side === "bid" ? "LONG" :
    p?.side === "ask" ? "SHORT" :
    null;

  if (!side) return null;

  const amt = Number(p?.amount);
  const entryPx = Number(p?.entry_price);

  // amount должен быть > 0, entry_price должен быть > 0
  if (!Number.isFinite(amt) || amt <= 0) return null;
  if (!Number.isFinite(entryPx) || entryPx <= 0) return null;

  return {
    source: "pacifica",
    dex: "pacifica",
    token: String(p?.symbol || "").toUpperCase(), // BTC, ETH, etc
    side,
    size: side === "LONG" ? amt : -amt,
    entryPx,
    liquidationPx: Number(p?.liquidation_price || 0),
    isolated: Boolean(p?.isolated),
    // никаких markPx/positionValue/uPnl тут больше не считаем
  };
}

function buildPacificaPricesMap(pricesResponseData) {
  // pricesResponseData: array of rows from /api/v1/info/prices
  // returns: { [SYMBOL]: row }
  const map = Object.create(null);

  const arr = Array.isArray(pricesResponseData) ? pricesResponseData : [];
  for (const row of arr) {
    const sym = String(row?.symbol || "").trim().toUpperCase();
    if (!sym) continue;
    map[sym] = row;
  }

  return map;
}

function computePacificaMarkAndPnl(base, priceRow) {
  // base: normalized position
  // priceRow: one element from /info/prices or null

  const sym = String(base?.token || "").toUpperCase();

  const entryPx = Number(base?.entryPx || 0);
  const absSize = Math.abs(Number(base?.size || 0));

  // pick mark first, then mid, then oracle
  const markRaw =
    priceRow?.mark ??
    priceRow?.mid ??
    priceRow?.oracle ??
    null;

  const markCandidate = markRaw != null ? Number(markRaw) : NaN;
  const safeMarkPx =
    Number.isFinite(markCandidate) && markCandidate > 0
      ? markCandidate
      : Number.isFinite(entryPx) && entryPx > 0
        ? entryPx
        : 0;

  const positionValue = absSize * safeMarkPx;

  let uPnl = 0;
  if (absSize > 0 && entryPx > 0 && safeMarkPx > 0) {
    uPnl =
      base.side === "LONG"
        ? (safeMarkPx - entryPx) * absSize
        : (entryPx - safeMarkPx) * absSize;
  }
const fundingPnl = Number(p?.funding ?? 0);
if (Number.isFinite(fundingPnl) && fundingPnl !== 0) {
  uPnl += fundingPnl;
}

  const priceSource =
    markRaw != null
      ? "pacifica_info_prices"
      : "entry_price_fallback";

  return {
    markPx: safeMarkPx,
    positionValue,
    uPnl,
    priceSource,
    priceSymbol: sym || null,
    // можешь оставить, если полезно для дебага
    markFieldsUsed: markRaw != null ? (priceRow?.mark != null ? "mark" : priceRow?.mid != null ? "mid" : "oracle") : null,
    markTimestamp: priceRow?.timestamp ?? null,
  };
}

export async function getPacificaPositions(config = {}) {
  const { account } = config;
  if (!account) return [];

  // 1) Fetch positions
  const posUrl =
    `${PACIFICA_API_BASE}/positions?account=${encodeURIComponent(account)}`;

  const r = await fetch(posUrl);
  if (!r.ok) {
    const t = await r.text();
    throw new Error(`Pacifica HTTP ${r.status}: ${t}`);
  }

  const json = await r.json();
  if (!json?.success || !Array.isArray(json?.data)) return [];

  const rawPositions = json.data || [];
  if (!rawPositions.length) return [];

  // 2) Fetch mark prices
  // Docs: GET /api/v1/info/prices
  // Если PACIFICA_API_BASE уже содержит "/api/v1", то будет ".../api/v1/info/prices"
  // Если PACIFICA_API_BASE это "https://.../api/v1", используй "/info/prices"
  let pricesMap = Object.create(null);

  try {
    const pricesUrl = `${PACIFICA_API_BASE}/info/prices`;
    const pr = await fetch(pricesUrl);

    if (pr.ok) {
      const pj = await pr.json();
      if (pj?.success && Array.isArray(pj?.data)) {
        pricesMap = buildPacificaPricesMap(pj.data);
      }
    } else {
      await pr.text().catch(() => null);
    }
  } catch {
    // keep pricesMap empty, fallback to entry_price
  }

  // 3) Normalize + compute
  return rawPositions
    .map((p) => {
      const base = normalizePacificaPosition(p);
      if (!base) return null;

      const sym = String(base.token || "").toUpperCase();
      const priceRow = pricesMap?.[sym] || null;

      const computed = computePacificaMarkAndPnl(base, priceRow);

      return {
        ...base,
        ...computed,
      };
    })
    .filter(Boolean);
}
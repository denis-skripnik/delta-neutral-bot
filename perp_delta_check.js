/* ================== ENV ================== */
import "dotenv/config";
import { initializeBot, sendTelegramAlert, updateLastReport } from "./bot.js";
import { getHyperliquidPositions } from "./dexes/hyperliquid.js";
import { getExtendedPositions } from "./dexes/extended.js";
import { getEtherealPositions } from "./dexes/ethereal.js";
import { getNadoPositions } from "./dexes/nado.js";
import { getPacificaPositions } from "./dexes/pacifica.js";
import { getParadexPositions } from "./dexes/paradex.js";
import { getStandxPositions } from "./dexes/standx.js";
import { loadState, saveState } from "./state.js";
import { loadConfig } from "./config_store.js";

/* ================== CREDENTIALS (ENV) ================== */

// Core parameters
const HL_ACCOUNT_ADDRESS = process.env.HL_ACCOUNT_ADDRESS;
const EXTENDED_API_KEY = process.env.EXTENDED_API_KEY;

// Ethereal parameters
const ETHEREAL_SENDER = process.env.ETHEREAL_SENDER;
const ETHEREAL_SUBACCOUNT_NAME = process.env.ETHEREAL_SUBACCOUNT || "";

// Nado parameters
const NADO_SUBACCOUNT = process.env.NADO_SUBACCOUNT;

// Pacifica parameters
const PACIFICA_ACCOUNT = process.env.PACIFICA_ACCOUNT;

// Paradex parameters
const PARADEX_READONLY_TOKEN = process.env.PARADEX_READONLY_TOKEN;

// StandX parameters
const STANDX_API_TOKEN = process.env.STANDX_API_TOKEN;

// Telegram
const BOT_API_KEY = process.env.BOT_API_KEY;
const TG_CHAT_ID = process.env.TG_CHAT_ID;

// Initialize bot (bot edits config.json, no restart required)
initializeBot(BOT_API_KEY);

/* ================== AGGREGATION ================== */

function normalizeDex(d) {
  return String(d || "").toLowerCase().trim();
}

async function getPositionsByDex(dexKey) {
  const dex = normalizeDex(dexKey);

  if (dex === "hyperliquid") {
    if (!HL_ACCOUNT_ADDRESS) return [];
    return getHyperliquidPositions(HL_ACCOUNT_ADDRESS);
  }

  if (dex === "extended") {
    if (!EXTENDED_API_KEY) return [];
    return getExtendedPositions(EXTENDED_API_KEY);
  }

  if (dex === "paradex") {
    if (!PARADEX_READONLY_TOKEN) return [];
    return getParadexPositions({ readonlyToken: PARADEX_READONLY_TOKEN });
  }

  if (dex === "standx") {
    if (!STANDX_API_TOKEN) return [];
    return getStandxPositions({ token: STANDX_API_TOKEN });
  }

  return [];
}

async function getAllPositions(cfg) {
  const dexA = normalizeDex(cfg?.legs?.A?.dex);
  const dexB = normalizeDex(cfg?.legs?.B?.dex);

  const uniqueDexes = Array.from(new Set([dexA, dexB].filter(Boolean)));
  const out = [];

  // Fetch single-dex modules directly
  for (const d of uniqueDexes) {
    if (d === "ethereal" || d === "nado" || d === "pacifica") continue;
    const rows = await getPositionsByDex(d);
    if (Array.isArray(rows) && rows.length) out.push(...rows);
  }

  // Fetch dual-context modules only if needed
  if (uniqueDexes.includes("ethereal")) {
    const eth = await getEtherealPositions({
      sender: ETHEREAL_SENDER,
      subaccountName: ETHEREAL_SUBACCOUNT_NAME,
      tokenA: String(cfg?.legs?.A?.symbol || ""),
      tokenADex: String(cfg?.legs?.A?.dex || ""),
      tokenB: String(cfg?.legs?.B?.symbol || ""),
      tokenBDex: String(cfg?.legs?.B?.dex || ""),
    });
    if (Array.isArray(eth) && eth.length) out.push(...eth);
  }

  if (uniqueDexes.includes("nado")) {
    const nado = await getNadoPositions({
      subaccount: NADO_SUBACCOUNT,
      tokenADex: String(cfg?.legs?.A?.dex || ""),
      tokenBDex: String(cfg?.legs?.B?.dex || ""),
    });
    if (Array.isArray(nado) && nado.length) out.push(...nado);
  }

  if (uniqueDexes.includes("pacifica")) {
    const pacifica = await getPacificaPositions({
      account: PACIFICA_ACCOUNT,
      tokenADex: String(cfg?.legs?.A?.dex || ""),
      tokenBDex: String(cfg?.legs?.B?.dex || ""),
    });
    if (Array.isArray(pacifica) && pacifica.length) out.push(...pacifica);
  }

  return out;
}

/* ================== DELTA CHECK ================== */

function normalizeToken(t) {
  return String(t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function findPosition(positions, token, dex) {
  const t = normalizeToken(token);
  const wantDex = normalizeDex(dex);

  if (!t) return null;

  return positions.find((p) => {
    if (wantDex) {
      const pSource = normalizeDex(p.source);
      const pDex = normalizeDex(p.dex);
      if (pSource !== wantDex && pDex !== wantDex) return false;
    }
    return normalizeToken(p.token).includes(t);
  });
}

function checkDeltaNeutral(positions, cfg) {
  const tokenA = String(cfg?.legs?.A?.symbol || "");
  const tokenB = String(cfg?.legs?.B?.symbol || "");
  const dexA = String(cfg?.legs?.A?.dex || "");
  const dexB = String(cfg?.legs?.B?.dex || "");

  const a = findPosition(positions, tokenA, dexA);
  const b = findPosition(positions, tokenB, dexB);

  // If BOTH legs are missing, that usually means "no active positions" (FLAT)
  if (!a && !b) {
    return { status: "FLAT", tokenA: null, tokenB: null };
  }

  if (!a || !b) {
    return { status: "MISSING_LEG", tokenA: a, tokenB: b };
  }

  const opposite =
    (a.side === "LONG" && b.side === "SHORT") ||
    (a.side === "SHORT" && b.side === "LONG");

  const maxNotional = Math.max(Math.abs(a.positionValue), Math.abs(b.positionValue), 1);
  const diffPct = Math.abs(a.positionValue - b.positionValue) / maxNotional;

  return {
    status: opposite ? "OK" : "NOT_NEUTRAL",
    tokenA: a,
    tokenB: b,
    diffPct,
    sumPnl: (a.uPnl || 0) + (b.uPnl || 0),
  };
}

/* ================== DECISION ================== */

function evaluateDecision(res, state, now, settings) {
  const WARN_DIFF_PCT = Number(settings?.warnDiffPct || 0.03);
  const FAIL_DIFF_PCT = Number(settings?.failDiffPct || 0.05);
  const MAX_LOSS_USD = Number(settings?.maxLossUsd || 20);
  const MAX_HOLD_HOURS = Number(settings?.maxHoldHours || 12);
  const ALLOW_TEMP_UNBALANCED_MIN = Number(settings?.allowTempUnbalancedMin || 0);

  if (res.status === "FLAT") {
    return { decision: "HOLD", reason: "no active positions" };
  }

  if (res.status === "MISSING_LEG") {
    return { decision: "WIND DOWN", reason: "one leg missing" };
  }

  if (res.diffPct > FAIL_DIFF_PCT) {
    return { decision: "WIND DOWN", reason: "notional diff too large" };
  }

  if (res.sumPnl < -MAX_LOSS_USD) {
    return { decision: "WIND DOWN", reason: "max loss exceeded" };
  }

  if (state.openedAt && now - state.openedAt > MAX_HOLD_HOURS * 60 * 60 * 1000) {
    return { decision: "WIND DOWN", reason: "max hold time reached" };
  }

  if (res.diffPct > WARN_DIFF_PCT) {
    return { decision: "WARNING", reason: "diffPct above warning level" };
  }

  // Optional: allow short-lived imbalance after opening (kept for compatibility)
  if (
    res.status === "UNBALANCED" &&
    state.openedAt &&
    ALLOW_TEMP_UNBALANCED_MIN > 0
  ) {
    const minutes = (now - state.openedAt) / 60000;
    if (minutes < ALLOW_TEMP_UNBALANCED_MIN) {
      return { decision: "HOLD", reason: `legs syncing (${minutes.toFixed(1)} min)` };
    }
  }

  return { decision: "HOLD", reason: "within limits" };
}

/* ================== OUTPUT ================== */

function formatReport(res, decision, state = {}, now = Date.now()) {
  const lines = [];

  lines.push(`DECISION: ${decision.decision}`);
  lines.push(`Reason: ${decision.reason}`);
  lines.push("");

  lines.push(`STATUS: ${res.status}`);

  if (res.diffPct != null) {
    lines.push(`Notional diff: ${(res.diffPct * 100).toFixed(2)}%`);
  }

  if (res.sumPnl != null) {
    lines.push(`Total PnL: ${res.sumPnl.toFixed(2)} USD`);
  }

  if (state.openedAt) {
    const hours = ((now - state.openedAt) / (60 * 60 * 1000)).toFixed(2);
    lines.push(`Hold time: ${hours} h`);
  }

  lines.push("");

  if (res.tokenA) {
    lines.push(`A: ${res.tokenA.source} ${res.tokenA.token} ${res.tokenA.side}`);
    lines.push(
      `   Value: ${Math.abs(res.tokenA.positionValue).toFixed(2)} USD | PnL: ${(res.tokenA.uPnl || 0).toFixed(2)}`
    );
    lines.push("");
  }

  if (res.tokenB) {
    lines.push(`B: ${res.tokenB.source} ${res.tokenB.token} ${res.tokenB.side}`);
    lines.push(
      `   Value: ${Math.abs(res.tokenB.positionValue).toFixed(2)} USD | PnL: ${(res.tokenB.uPnl || 0).toFixed(2)}`
    );
  }

  return lines.join("\n");
}

/* ================== MAIN ================== */

async function main() {
  const cfg = loadConfig();
  const settings = cfg?.settings || {};

  const CHECK_INTERVAL_MS = Number(settings.checkIntervalMin || 5) * 60 * 1000;

  const positions = await getAllPositions(cfg);
  const res = checkDeltaNeutral(positions, cfg);

  const state = loadState();
  const now = Date.now();

  const bothLegsPresent = Boolean(res.tokenA && res.tokenB);

  if (bothLegsPresent && !state.openedAt) {
    state.openedAt = now;
    saveState(state);
  }

  if (!bothLegsPresent && state.openedAt) {
    delete state.openedAt;
    saveState(state);
  }

  const MAX_HOLD_HOURS = Number(settings.maxHoldHours || 12);
  const FLAT_REMINDER_HOURS = Math.max(1, 24 - MAX_HOLD_HOURS);

  if (res.status === "FLAT") {
    if (!state.flatSince) {
      state.flatSince = now;
      delete state.flatReminderSentAt;
      saveState(state);
    } else {
      const flatMs = now - state.flatSince;
      const thresholdMs = FLAT_REMINDER_HOURS * 60 * 60 * 1000;

      if (flatMs >= thresholdMs && !state.flatReminderSentAt) {
        const hours = (flatMs / (60 * 60 * 1000)).toFixed(1);

        const text =
          `Reminder: no active positions for ${hours} h\n` +
          `STATUS: FLAT\n` +
          `Note: points are not accruing`;

        await sendTelegramAlert(text, TG_CHAT_ID);

        state.flatReminderSentAt = now;
        saveState(state);
      }
    }
  } else {
    if (state.flatSince || state.flatReminderSentAt) {
      delete state.flatSince;
      delete state.flatReminderSentAt;
      saveState(state);
    }
  }

  const decision = evaluateDecision(res, state, now, settings);
  const report = formatReport(res, decision, state, now);

  if (decision.decision === "WIND DOWN") {
    if (!state.alertSent) {
      await sendTelegramAlert(report, TG_CHAT_ID);
      state.alertSent = true;
      saveState(state);
    }
  } else {
    if (state.alertSent) {
      delete state.alertSent;
      saveState(state);
    }
  }

  updateLastReport(report);

  return CHECK_INTERVAL_MS;
}

async function loop() {
  try {
    const nextMs = await main();
    setTimeout(loop, nextMs || 5 * 60 * 1000);
  } catch (e) {
    console.error("Loop error:", e);
    setTimeout(loop, 5 * 60 * 1000);
  }
}

loop();

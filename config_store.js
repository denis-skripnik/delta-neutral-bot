/**
 * Config store (file-based)
 * Stores user-facing settings that are edited via Telegram UI.
 *
 * Notes:
 * - Users should not edit this file manually.
 * - Secrets (API keys / JWT tokens) stay in .env.
 */

import fs from "node:fs";
import path from "node:path";

const DEFAULT_CONFIG_PATH = path.resolve(process.cwd(), "config.json");

function safeNum(x, fallback) {
  const n = Number(x);
  return Number.isFinite(n) ? n : fallback;
}

function deepMerge(base, patch) {
  if (!patch || typeof patch !== "object") return base;
  const out = Array.isArray(base) ? [...base] : { ...(base || {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      out[k] = deepMerge(out[k] || {}, v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

export function getConfigPath() {
  return process.env.CONFIG_PATH
    ? path.resolve(process.cwd(), String(process.env.CONFIG_PATH))
    : DEFAULT_CONFIG_PATH;
}

export function buildDefaultConfigFromEnv() {
  // Legacy env fallbacks (so existing users do not break)
  const TOKEN_A = process.env.TOKEN_A;
  const TOKEN_B = process.env.TOKEN_B;
  const TOKEN_A_DEX = process.env.TOKEN_A_DEX;
  const TOKEN_B_DEX = process.env.TOKEN_B_DEX;

  const WARN_DIFF_PCT = safeNum(process.env.WARN_DIFF_PCT, 0.03);
  const FAIL_DIFF_PCT = safeNum(process.env.FAIL_DIFF_PCT, 0.05);
  const MAX_LOSS_USD = safeNum(process.env.MAX_LOSS_USD, 20);
  const MAX_HOLD_HOURS = safeNum(process.env.MAX_HOLD_HOURS, 12);
  const CHECK_INTERVAL_MIN = safeNum(process.env.CHECK_INTERVAL_MIN, 5);

  return {
    version: 1,
    legs: {
      A: {
        dex: String(TOKEN_A_DEX || "hyperliquid"),
        symbol: String(TOKEN_A || "BTC"),
      },
      B: {
        dex: String(TOKEN_B_DEX || "extended"),
        symbol: String(TOKEN_B || "BTC"),
      },
    },
    settings: {
      warnDiffPct: WARN_DIFF_PCT,
      failDiffPct: FAIL_DIFF_PCT,
      maxLossUsd: MAX_LOSS_USD,
      maxHoldHours: MAX_HOLD_HOURS,
      checkIntervalMin: CHECK_INTERVAL_MIN,
      // Optional: allow short-lived imbalance after opening
      allowTempUnbalancedMin: safeNum(process.env.ALLOW_TEMP_UNBALANCED_MIN, 0),
    },
  };
}

export function loadConfig() {
  const cfgPath = getConfigPath();
  const defaults = buildDefaultConfigFromEnv();

  try {
    if (!fs.existsSync(cfgPath)) {
      saveConfig(defaults);
      return defaults;
    }

    const raw = fs.readFileSync(cfgPath, "utf-8");
    const parsed = JSON.parse(raw);

    // Merge so new fields appear automatically
    const merged = deepMerge(defaults, parsed || {});
    // Ensure critical structure
    if (!merged.legs) merged.legs = defaults.legs;
    if (!merged.legs.A) merged.legs.A = defaults.legs.A;
    if (!merged.legs.B) merged.legs.B = defaults.legs.B;
    if (!merged.settings) merged.settings = defaults.settings;

    // Persist normalized merged config (keeps file up-to-date)
    saveConfig(merged);
    return merged;
  } catch (e) {
    // If config is corrupted, keep a copy and recreate from env defaults
    try {
      const ts = Date.now();
      const brokenPath = cfgPath + `.broken.${ts}`;
      if (fs.existsSync(cfgPath)) {
        fs.renameSync(cfgPath, brokenPath);
        console.error(`[config] config.json is invalid. Renamed to ${brokenPath}`);
      }
      saveConfig(defaults);
    } catch (e2) {
      console.error("[config] failed to recreate config.json:", e2?.message || e2);
    }

    console.error("[config] failed to load config.json, recreated from env defaults:", e?.message || e);
    return defaults;
  }
}

export function saveConfig(cfg) {
  const cfgPath = getConfigPath();
  const dir = path.dirname(cfgPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const tmpPath = cfgPath + ".tmp";
  const text = JSON.stringify(cfg, null, 2);

  fs.writeFileSync(tmpPath, text, "utf-8");
  fs.renameSync(tmpPath, cfgPath);
}

export function updateConfig(patch) {
  const current = loadConfig();
  const next = deepMerge(current, patch);
  saveConfig(next);
  return next;
}

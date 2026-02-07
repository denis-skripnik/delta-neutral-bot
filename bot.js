/**
 * Telegram Bot Module
 * Handles all Telegram bot functionality and messaging
 */

import { Bot, InlineKeyboard } from "grammy";
import { loadConfig, updateConfig } from "./config_store.js";

let bot = null;
let lastReport = "Report is not ready yet. Please wait for the first check.";

// In-memory per-chat UI state
// { [chatId]: { mode: "leg"|"setting", leg: "A"|"B", step: "await_symbol"|"await_number", pendingDex?: string, settingKey?: string } }
const uiState = new Map();

const DEX_OPTIONS = [
  { key: "hyperliquid", label: "hyperliquid" },
  { key: "extended", label: "extended" },
  { key: "ethereal", label: "ethereal" },
  { key: "nado", label: "nado" },
  { key: "pacifica", label: "pacifica" },
  { key: "paradex", label: "paradex" },
  { key: "standx", label: "standx" },
];

function getChatId(ctx) {
  return String(ctx.chat?.id || "");
}

function renderMainMenu(withSettings = false) {
  const kb = new InlineKeyboard()
    .text("Dex A settings", "menu:leg:A")
    .text("Dex B settings", "menu:leg:B")
    .row()
    .text("Strategy settings", "menu:strategy")
    .text("Show config", "menu:show_config");

  if (withSettings) {
    kb.row().text("Settings", "menu:home");
  }

  return kb;
}

function renderDexMenu(leg) {
  const kb = new InlineKeyboard();
  for (const d of DEX_OPTIONS) {
    kb.text(d.label, `leg:${leg}:dex:${d.key}`).row();
  }
  kb.text("Back", "menu:back").row();
  kb.text("Settings", "menu:home");
  return kb;
}

function renderStrategyMenu() {
  return new InlineKeyboard()
    .text("warnDiffPct", "set:warnDiffPct")
    .text("failDiffPct", "set:failDiffPct")
    .row()
    .text("maxLossUsd", "set:maxLossUsd")
    .text("maxHoldHours", "set:maxHoldHours")
    .row()
    .text("checkIntervalMin", "set:checkIntervalMin")
    .text("allowTempUnbalancedMin", "set:allowTempUnbalancedMin")
    .row()
    .text("Back", "menu:back")
    .text("Settings", "menu:home");
}

function formatConfigSummary(cfg) {
  const a = cfg?.legs?.A || {};
  const b = cfg?.legs?.B || {};
  const s = cfg?.settings || {};

  const lines = [];
  lines.push("Current config:");
  lines.push("");
  lines.push(`A: dex=${String(a.dex || "")}, symbol=${String(a.symbol || "")}`);
  lines.push(`B: dex=${String(b.dex || "")}, symbol=${String(b.symbol || "")}`);
  lines.push("");
  lines.push("Strategy:");
  lines.push(`- warnDiffPct: ${Number(s.warnDiffPct || 0)}`);
  lines.push(`- failDiffPct: ${Number(s.failDiffPct || 0)}`);
  lines.push(`- maxLossUsd: ${Number(s.maxLossUsd || 0)}`);
  lines.push(`- maxHoldHours: ${Number(s.maxHoldHours || 0)}`);
  lines.push(`- checkIntervalMin: ${Number(s.checkIntervalMin || 0)}`);
  lines.push(`- allowTempUnbalancedMin: ${Number(s.allowTempUnbalancedMin || 0)}`);
  return lines.join("\n");
}

function promptSymbolText(leg, dex) {
  const examples = {
    // Keep hints aligned with .env.example conventions
    hyperliquid: "Use exact HL coin string: BTC, ETH, HYPE, xyz:GOLD, etc.",
    extended: "Usually base asset is enough: BTC, ETH, XAU. Full market like BTC-USD also works if you prefer.",
    nado: "Perp symbol like BTC, ETH or BTC-PERP, ETH-PERP.",
    ethereal: "Ticker like BTC, ETH, XAU. Variants like eth-usd / ETHUSD are usually ok.",
    pacifica: "Base symbol like BTC, ETH (matches Pacifica symbol field).",
    paradex: "Market like BTC, ETH.",
    standx: "Trading pair like BTC-USD, ETH-USD."
  };

  const hint = examples[dex] ? `Examples: ${examples[dex]}` : "";
  return [
    `Leg ${leg}: selected dex = ${dex}`,
    "",
    "Send the symbol/market for this leg as a plain message.",
    hint ? hint : "",
    "",
    "Send /cancel to abort.",
  ].filter(Boolean).join("\n");
}

function promptNumberText(key) {
  const hints = {
    warnDiffPct: "Example: 0.03 (3%)",
    failDiffPct: "Example: 0.05 (5%)",
    maxLossUsd: "Example: 20",
    maxHoldHours: "Example: 12",
    checkIntervalMin: "Example: 5",
    allowTempUnbalancedMin: "Example: 60",
  };
  return [
    `Send a new value for "${key}" as a number.`,
    hints[key] ? hints[key] : "",
    "",
    "Send /cancel to abort.",
  ].filter(Boolean).join("\n");
}

/**
 * Initialize Telegram bot with commands and handlers
 * @param {string} botApiKey - Telegram bot API key
 * @returns {void}
 */
export function initializeBot(botApiKey) {
  if (!botApiKey) return;

  bot = new Bot(botApiKey);

function clearUiState(ctx) {
  const chatId = getChatId(ctx);
  if (chatId) uiState.delete(chatId);
}

async function showHome(ctx, { edit = false } = {}) {
  const cfg = loadConfig();
clearUiState(ctx)
  const text = [
    "Delta-neutral monitor bot.",
    "",
    "Commands:",
    "/report - show current delta-neutral status",
    "/start - open settings menu",
    "/cancel - cancel current input",
    "",
    formatConfigSummary(cfg),
  ].join("\n");

  const opts = { reply_markup: renderMainMenu() };

  if (edit) {
    await ctx.editMessageText(text, opts);
  } else {
    await ctx.reply(text, opts);
  }
}

bot.command("start", async (ctx) => showHome(ctx));

  bot.command("cancel", async (ctx) => {
    const chatId = getChatId(ctx);
    uiState.delete(chatId);
    await ctx.reply("Canceled. Returning to main menu.", { reply_markup: renderMainMenu() });
  });

bot.command("report", async (ctx) => {
  const kb = new InlineKeyboard().text("Settings", "menu:home");

  if (!lastReport) {
    await ctx.reply("Report is not ready yet. Please wait.", {
      reply_markup: kb,
    });
    return;
  }

  await ctx.reply(lastReport, {
    reply_markup: kb,
  });
});

  // Main menu actions
  bot.callbackQuery(/^menu:(.+)$/i, async (ctx) => {
    const action = String(ctx.match?.[1] || "");
    const cfg = loadConfig();

if (action === "home") {
  await showHome(ctx, { edit: true });
  await ctx.answerCallbackQuery();
  return;
}

    if (action === "back") {
      uiState.delete(getChatId(ctx));
      await ctx.editMessageText(formatConfigSummary(cfg), { reply_markup: renderMainMenu() });
      await ctx.answerCallbackQuery();
      return;
    }

    if (action === "show_config") {
      await ctx.editMessageText(formatConfigSummary(cfg), { reply_markup: renderMainMenu() });
      await ctx.answerCallbackQuery();
      return;
    }

    if (action === "strategy") {
      uiState.delete(getChatId(ctx));
      await ctx.editMessageText("Strategy settings:", { reply_markup: renderStrategyMenu() });
      await ctx.answerCallbackQuery();
      return;
    }

    if (action.startsWith("leg:")) {
      const leg = action.split(":")[1]; // A or B
      uiState.set(getChatId(ctx), { mode: "leg", leg, step: "" });
      await ctx.editMessageText(`Select dex for leg ${leg}:`, { reply_markup: renderDexMenu(leg) });
      await ctx.answerCallbackQuery();
      return;
    }

    await ctx.answerCallbackQuery();
  });

  // Dex selection
  bot.callbackQuery(/^leg:(A|B):dex:([a-z0-9_]+)$/i, async (ctx) => {
    const leg = String(ctx.match?.[1] || "");
    const dex = String(ctx.match?.[2] || "");
    const chatId = getChatId(ctx);

    // Save dex immediately, symbol can be changed next
    updateConfig({ legs: { [leg]: { dex } } });

    uiState.set(chatId, { mode: "leg", leg, step: "await_symbol", pendingDex: dex });

    await ctx.editMessageText(promptSymbolText(leg, dex));
    await ctx.answerCallbackQuery();
  });

  // Strategy setting selection
  bot.callbackQuery(/^set:([a-zA-Z0-9_]+)$/i, async (ctx) => {
    const key = String(ctx.match?.[1] || "");
    const chatId = getChatId(ctx);

    uiState.set(chatId, { mode: "setting", step: "await_number", settingKey: key });

    await ctx.editMessageText(promptNumberText(key));
    await ctx.answerCallbackQuery();
  });

  // Text input handler for symbol / numbers
  bot.on("message:text", async (ctx) => {
    const chatId = getChatId(ctx);
    const st = uiState.get(chatId);
    if (!st) return;

    const raw = String(ctx.message?.text || "").trim();
    if (!raw) return;

    if (st.step === "await_symbol" && st.mode === "leg") {
      const leg = st.leg;
      const symbol = raw;

      updateConfig({ legs: { [leg]: { symbol } } });
      uiState.delete(chatId);

      const cfg = loadConfig();
      await ctx.reply(
        [
          `Saved: leg ${leg} symbol = ${symbol}`,
          "",
          formatConfigSummary(cfg),
        ].join("\n"),
        { reply_markup: renderMainMenu(true) }
      );
      return;
    }

    if (st.step === "await_number" && st.mode === "setting") {
      const key = String(st.settingKey || "");
      const val = Number(raw.replace(",", "."));

      if (!Number.isFinite(val)) {
        await ctx.reply(`Invalid number. Try again.\n\n${promptNumberText(key)}`);
        return;
      }

      updateConfig({ settings: { [key]: val } });
      uiState.delete(chatId);

      const cfg = loadConfig();
      await ctx.reply(
        [
          `Saved: ${key} = ${val}`,
          "",
          formatConfigSummary(cfg),
        ].join("\n"),
        { reply_markup: renderMainMenu(true) }
      );
      return;
    }
  });

  bot.catch((err) => {
    console.error("Bot error:", err?.error || err);
  });

  bot.start();
}

/**
 * Update the last report displayed by /report command
 * @param {string} report - The new report text
 */
export function updateLastReport(report) {
  lastReport = report;
}

/**
 * Send alert message to Telegram chat
 * @param {string} text - Message text to send
 * @param {string} chatId - Telegram chat ID
 * @returns {Promise<void>}
 */
export async function sendTelegramAlert(text, chatId) {
  if (!bot) return;
  if (!chatId) return;
  const kb = new InlineKeyboard()
    .text("Settings", "menu:home");

  try {
  await bot.api.sendMessage(chatId, text, {
    reply_markup: kb,
  });
  } catch (e) {
    console.error("Telegram send error:", e.message);
  }
}

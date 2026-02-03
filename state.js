/**
 * State Management Module
 * Handles loading and saving dn_state.json for delta-neutral position tracking
 */

import fs from "fs";

const STATE_FILE = "./dn_state.json";

/**
 * Load state from dn_state.json
 * @returns {Object} Parsed state object, or empty object if file doesn't exist
 */
export function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {
    return {};
  }
}

/**
 * Save state to dn_state.json
 * @param {Object} state - State object to save
 * @returns {void}
 */
export function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

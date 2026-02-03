/**
 * Template for adding a new DEX module
 * Copy this file and rename it to your DEX name (e.g., dexes/mynewdex.js)
 */

// Import any required dependencies at the top
// const SOME_API_BASE = "https://api.example.com";

/**
 * Helper functions go here (if needed)
 * Keep them private to this module unless you need to export them
 */

/**
 * Main export function that returns positions
 * This function is called from perp_delta_check.js
 * 
 * @param {Object} config - Configuration object passed from main file
 * @param {string} config.apiKey - API key for this DEX (if applicable)
 * @param {string} config.userAddress - User address (if applicable)
 * @param {string} config.tokenA - Token A being monitored
 * @param {string} config.tokenADex - DEX for Token A
 * @param {string} config.tokenB - Token B being monitored
 * @param {string} config.tokenBDex - DEX for Token B
 * @returns {Promise<Array>} Array of position objects with this structure:
 * {
 *   source: "mydex",          // lowercase DEX identifier
 *   dex: "mydex",             // same as source
 *   token: "SYMBOL",          // Token symbol/identifier
 *   side: "LONG" | "SHORT",   // Position side
 *   size: 123.45,             // Position size (negative for SHORT)
 *   positionValue: 5000,       // USD value of position
 *   entryPx: 40.5,            // Entry price
 *   markPx: 41.2,             // Current market price
 *   uPnl: 35.5,               // Unrealized PnL in USD
 * }
 */
export async function getMyDexPositions(config = {}) {
  // Example config destructuring:
  // const { apiKey, userAddress, tokenA, tokenADex, tokenB, tokenBDex } = config;
  
  // Return empty array if not configured
  return [];
  
  // Your implementation here:
  // 1. Check if your DEX is configured
  // 2. Fetch positions from your API
  // 3. Normalize the response to the standard position format
  // 4. Return array of positions
}

import { createPublicClient, http, parseAbi, formatUnits, defineChain } from "viem";

const ethereum = defineChain({ id: 1, name: "Ethereum", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [process.env.ETHEREUM_RPC_URL || "https://ethereum-rpc.publicnode.com"] } } });
const base = defineChain({ id: 8453, name: "Base", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [process.env.BASE_RPC_URL || "https://base-rpc.publicnode.com"] } } });
const genClient = createPublicClient({ chain: ethereum, transport: http() });
const cookieClient = createPublicClient({ chain: base, transport: http() });

const GEN = "0x4242424228c275c5b44e24c53f081e9246025a2f";
const COOKIE = "0xc0041ef357b183448b235a8ea73ce4e4ec8c265f";
const tokenAbi = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
const fs = await import("node:fs/promises");
const statePath = ".state/monitor.json";
const genWhaleThreshold = BigInt(Math.floor(Number(process.env.WHALE_THRESHOLD || "50000") * 1e18));
const cookieWhaleThreshold = BigInt(Math.floor(Number(process.env.COOKIE_WHALE_THRESHOLD || "50000") * 1e18));
const priceChangeLimit = Number(process.env.PRICE_CHANGE_PCT || "5");

async function notify(message) {
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) {
    console.log("[Telegram secrets missing; alert logged]\n" + message);
    return;
  }
  const response = await fetch("https://api.telegram.org/bot" + process.env.TELEGRAM_BOT_TOKEN + "/sendMessage", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text: message, disable_web_page_preview: true })
  });
  if (!response.ok) throw new Error("Telegram API error: " + response.status + " " + await response.text());
}

async function scanTransfers({ client, token, symbol, explorer, latest, previousBlock, threshold }) {
  const fromBlock = previousBlock ? BigInt(previousBlock) + 1n : (latest > 1000n ? latest - 1000n : 0n);
  const safeToBlock = latest > 2n ? latest - 2n : latest;
  const maxCatchupBlocks = 5000n;
  let scanFrom = fromBlock;
  if (scanFrom <= safeToBlock && safeToBlock - scanFrom + 1n > maxCatchupBlocks) {
    const oldFrom = scanFrom;
    scanFrom = safeToBlock - maxCatchupBlocks + 1n;
    console.warn(symbol + " backlog exceeded " + maxCatchupBlocks + " blocks; skipping stale history " + oldFrom + "-" + (scanFrom - 1n) + ".");
  }
  let lastProcessed = previousBlock || null;
  if (scanFrom > safeToBlock) return lastProcessed;

  let transferVolume = 0n;
  const chunkSize = 500n;
  for (let chunkFrom = scanFrom; chunkFrom <= safeToBlock; chunkFrom += chunkSize) {
    const chunkTo = chunkFrom + chunkSize - 1n < safeToBlock ? chunkFrom + chunkSize - 1n : safeToBlock;
    const logs = await client.getLogs({ address: token, event: tokenAbi[0], fromBlock: chunkFrom, toBlock: chunkTo });
    for (const log of logs) {
      const { from, to, value } = log.args;
      transferVolume += value;
      if (value >= threshold) {
        await notify("🐋 " + symbol + " WHALE TRANSFER ALERT\nAmount: " + Number(formatUnits(value, 18)).toLocaleString("en-US") + " " + symbol + "\nNetwork: " + (symbol === "GEN" ? "Ethereum" : "Base") + "\nFrom: " + from + "\nTo: " + to + "\nTx: " + explorer + "/tx/" + log.transactionHash);
      }
    }
  }
  if (transferVolume >= threshold) {
    await notify("📊 " + symbol + " TRANSFER ACTIVITY\nNetwork: " + (symbol === "GEN" ? "Ethereum" : "Base") + "\nBlock range: " + scanFrom + "-" + safeToBlock + "\nAggregate transferred: " + Number(formatUnits(transferVolume, 18)).toLocaleString("en-US") + " " + symbol + "\nMinimum alert: " + Number(formatUnits(threshold, 18)).toLocaleString("en-US") + " " + symbol + "\nNote: transfer volume is not verified DEX swap volume.");
  }
  lastProcessed = safeToBlock.toString();
  return lastProcessed;
}

async function checkPrice({ coinId, symbol, network, token, explorer, stateKey }) {
  try {
    const response = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=" + coinId + "&vs_currencies=usd");
    if (!response.ok) throw new Error("CoinGecko price API error: " + response.status);
    const data = await response.json();
    const priceUsd = Number(data && data[coinId] && data[coinId].usd);
    if (!Number.isFinite(priceUsd) || priceUsd <= 0) throw new Error("Invalid " + symbol + "/USD price from CoinGecko");
    const previous = Number(state[stateKey] || 0);
    await notify("💹 " + symbol + " CURRENT PRICE\nPrice: $" + priceUsd.toFixed(8) + " USD per " + symbol + "\nNetwork: " + network + "\nContract: " + token + "\nExplorer: " + explorer + "/token/" + token + "\nSource: CoinGecko " + coinId + "/USD");
    if (previous > 0) {
      const change = ((priceUsd - previous) / previous) * 100;
      if (Math.abs(change) >= priceChangeLimit) {
        await notify("📈 " + symbol + " PRICE ALERT\nChange: " + (change >= 0 ? "+" : "") + change.toFixed(2) + "% since previous check\nCurrent price: $" + priceUsd.toFixed(8) + " USD\nThreshold: " + priceChangeLimit + "%\nSource: CoinGecko " + coinId + "/USD");
      }
    }
    state[stateKey] = priceUsd;
  } catch (error) {
    console.warn(symbol + " price read unavailable:", error.message);
  }
}

await fs.mkdir(".state", { recursive: true });
let state = {};
try { state = JSON.parse(await fs.readFile(statePath, "utf8")); } catch {}

const genLatest = await genClient.getBlockNumber();
try {
  state.lastGenBlock = await scanTransfers({ client: genClient, token: GEN, symbol: "GEN", explorer: "https://etherscan.io", latest: genLatest, previousBlock: state.lastGenBlock, threshold: genWhaleThreshold });
} catch (error) {
  console.warn("GEN transfer log scan incomplete; will retry from the last saved block:", error.message);
}
await checkPrice({ coinId: "genlayer", symbol: "GEN", network: "Ethereum", token: GEN, explorer: "https://etherscan.io", stateKey: "lastGenPriceUsd" });

const cookieLatest = await cookieClient.getBlockNumber();
try {
  state.lastCookieBlock = await scanTransfers({ client: cookieClient, token: COOKIE, symbol: "COOKIE", explorer: "https://basescan.org", latest: cookieLatest, previousBlock: state.lastCookieBlock, threshold: cookieWhaleThreshold });
} catch (error) {
  console.warn("COOKIE transfer log scan incomplete; will retry from the last saved block:", error.message);
}
await checkPrice({ coinId: "cookie", symbol: "COOKIE", network: "Base", token: COOKIE, explorer: "https://basescan.org", stateKey: "lastCookiePriceUsd" });

await fs.writeFile(statePath, JSON.stringify(state, null, 2));
console.log("Processed GEN through block " + (state.lastGenBlock || "unchanged") + " and COOKIE through Base block " + (state.lastCookieBlock || "unchanged") + ".");

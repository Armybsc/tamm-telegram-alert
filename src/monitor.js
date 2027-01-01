import { createPublicClient, http, parseAbi, formatUnits, defineChain } from "viem";
const chain = defineChain({ id: 1, name: "Ethereum", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [process.env.ETHEREUM_RPC_URL || "https://ethereum-rpc.publicnode.com"] } } });
const client = createPublicClient({ chain, transport: http() });
const TOKEN = "0x4242424228c275c5b44e24c53f081e9246025a2f";
const tokenAbi = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
const fs = await import("node:fs/promises");
const statePath = ".state/monitor.json";
const whaleThreshold = BigInt(Math.floor(Number(process.env.WHALE_THRESHOLD || "50000") * 1e18));
const priceChangeLimit = Number(process.env.PRICE_CHANGE_PCT || "5");
async function notify(message) {
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) { console.log("[Telegram secrets missing; alert logged]\n" + message); return; }
  const response = await fetch("https://api.telegram.org/bot" + process.env.TELEGRAM_BOT_TOKEN + "/sendMessage", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text: message, disable_web_page_preview: true }) });
  if (!response.ok) throw new Error("Telegram API error: " + response.status + " " + await response.text());
}
await fs.mkdir(".state", { recursive: true });
let state = {}; try { state = JSON.parse(await fs.readFile(statePath, "utf8")); } catch {}
const latest = await client.getBlockNumber();
let fromBlock = state.lastBlock ? BigInt(state.lastBlock) + 1n : (latest > 1000n ? latest - 1000n : 0n);
const safeToBlock = latest > 2n ? latest - 2n : latest;
const maxCatchupBlocks = 5000n;
if (fromBlock <= safeToBlock && safeToBlock - fromBlock + 1n > maxCatchupBlocks) { const skippedFrom = fromBlock; fromBlock = safeToBlock - maxCatchupBlocks + 1n; console.warn("Backlog exceeded " + maxCatchupBlocks + " blocks; skipping stale history " + skippedFrom + "-" + (fromBlock - 1n) + "."); }
if (fromBlock <= safeToBlock) {
  try {
    let transferVolume = 0n; const chunkSize = 500n;
    for (let chunkFrom = fromBlock; chunkFrom <= safeToBlock; chunkFrom += chunkSize) {
      const chunkTo = chunkFrom + chunkSize - 1n < safeToBlock ? chunkFrom + chunkSize - 1n : safeToBlock;
      const logs = await client.getLogs({ address: TOKEN, event: tokenAbi[0], fromBlock: chunkFrom, toBlock: chunkTo });
      for (const log of logs) {
        const { from, to, value } = log.args; transferVolume += value;
        if (value >= whaleThreshold) await notify("🐋 GEN WHALE TRANSFER ALERT\nAmount: " + Number(formatUnits(value, 18)).toLocaleString("en-US") + " GEN\nFrom: " + from + "\nTo: " + to + "\nTx: https://etherscan.io/tx/" + log.transactionHash);
      }
    }
    if (transferVolume >= whaleThreshold) await notify("📊 GEN TRANSFER ACTIVITY\nBlock range: " + fromBlock + "-" + safeToBlock + "\nAggregate transferred: " + Number(formatUnits(transferVolume, 18)).toLocaleString("en-US") + " GEN\nMinimum alert: 50,000 GEN\nNote: transfer volume is not verified DEX swap volume.");
    state.lastBlock = safeToBlock.toString();
  } catch (error) { console.warn("Transfer log scan incomplete; will retry from the last saved block:", error.message); }
}
try {
  const response = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=genlayer&vs_currencies=usd");
  if (!response.ok) throw new Error("CoinGecko price API error: " + response.status);
  const data = await response.json(); const priceUsd = Number(data && data.genlayer && data.genlayer.usd);
  if (!Number.isFinite(priceUsd) || priceUsd <= 0) throw new Error("Invalid GEN/USD price from CoinGecko");
  const previous = Number(state.lastPriceUsd || 0);
  await notify("💹 GEN CURRENT PRICE\nPrice: $" + priceUsd.toFixed(8) + " USD per GEN\nNetwork: Ethereum\nContract: " + TOKEN + "\nSource: CoinGecko GEN/USD");
  if (previous > 0) { const change = ((priceUsd - previous) / previous) * 100; if (Math.abs(change) >= priceChangeLimit) await notify("📈 GEN PRICE ALERT\nChange: " + (change >= 0 ? "+" : "") + change.toFixed(2) + "% since previous check\nCurrent price: $" + priceUsd.toFixed(8) + " USD\nThreshold: " + priceChangeLimit + "%\nSource: CoinGecko GEN/USD"); }
  state.lastPriceUsd = priceUsd;
} catch (error) { console.warn("GEN price read unavailable:", error.message); }

// FadePad (FADE) on X Layer mainnet
const FADE = "0x2d75a31e7aa5149b4fd9633472640c083629fade";
const xLayer = defineChain({ id: 196, name: "X Layer", nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 }, rpcUrls: { default: { http: [process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech"] } }, blockExplorers: { default: { name: "OKX X Layer Explorer", url: "https://www.okx.com/web3/explorer/xlayer" } } });
const xClient = createPublicClient({ chain: xLayer, transport: http() });
const fadeAbi = parseAbi([
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)"
]);
const fadeState = state.fade || {};
try {
  const [fadeDecimals, fadeSymbol, xLatest] = await Promise.all([
    xClient.readContract({ address: FADE, abi: fadeAbi, functionName: "decimals" }),
    xClient.readContract({ address: FADE, abi: fadeAbi, functionName: "symbol" }),
    xClient.getBlockNumber()
  ]);
  const threshold = BigInt(process.env.FADE_WHALE_THRESHOLD || "50000") * (10n ** BigInt(Number(fadeDecimals)));
  let xFrom = fadeState.lastBlock ? BigInt(fadeState.lastBlock) + 1n : (xLatest > 1000n ? xLatest - 1000n : 0n);
  const xSafeTo = xLatest > 2n ? xLatest - 2n : xLatest;
  const maxXCatchup = 5000n;
  if (xFrom <= xSafeTo && xSafeTo - xFrom + 1n > maxXCatchup) xFrom = xSafeTo - maxXCatchup + 1n;
  if (xFrom <= xSafeTo) {
    let transferVolume = 0n;
    for (let start = xFrom; start <= xSafeTo; start += 500n) {
      const end = start + 499n < xSafeTo ? start + 499n : xSafeTo;
      const logs = await xClient.getLogs({ address: FADE, event: fadeAbi[0], fromBlock: start, toBlock: end });
      for (const log of logs) {
        const { from, to, value } = log.args;
        transferVolume += value;
        if (value >= threshold) await notify("🐋 FADE WHALE TRANSFER ALERT\nAmount: " + Number(formatUnits(value, Number(fadeDecimals))).toLocaleString("en-US") + " " + fadeSymbol + "\nFrom: " + from + "\nTo: " + to + "\nTx: https://www.okx.com/web3/explorer/xlayer/tx/" + log.transactionHash);
      }
    }
    if (transferVolume >= threshold) await notify("📊 FADE TRANSFER ACTIVITY\nBlock range: " + xFrom + "-" + xSafeTo + "\nAggregate transferred: " + Number(formatUnits(transferVolume, Number(fadeDecimals))).toLocaleString("en-US") + " " + fadeSymbol + "\nMinimum alert: " + Number(process.env.FADE_WHALE_THRESHOLD || "50000") + " " + fadeSymbol + "\nNote: transfer volume is not verified DEX swap volume.");
    fadeState.lastBlock = xSafeTo.toString();
  }
  state.fade = fadeState;
  const pairsResponse = await fetch("https://api.dexscreener.com/token-pairs/v1/x-layer/" + FADE);
  if (!pairsResponse.ok) throw new Error("DexScreener FADE API error: " + pairsResponse.status);
  const pairs = await pairsResponse.json();
  if (!Array.isArray(pairs) || pairs.length === 0) throw new Error("No indexed FADE/X Layer DEX pair returned by DexScreener");
  const bestPair = pairs.filter(p => p && p.priceUsd && Number(p.priceUsd) > 0).sort((a,b) => Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0))[0];
  if (!bestPair) throw new Error("No FADE pair with a valid USD price returned by DexScreener");
  const fadePrice = Number(bestPair.priceUsd);
  const previousFadePrice = Number(fadeState.lastPriceUsd || 0);
  await notify("💹 FADE CURRENT PRICE\nPrice: $" + fadePrice.toFixed(10) + " USD per " + fadeSymbol + "\nNetwork: X Layer (Chain ID 196)\nContract: " + FADE + "\nDEX: " + (bestPair.dexId || "unknown") + "\nLiquidity: $" + Number(bestPair.liquidity?.usd || 0).toLocaleString("en-US") + "\n24h volume: $" + Number(bestPair.volume?.h24 || 0).toLocaleString("en-US") + "\nSource: DexScreener");
  if (previousFadePrice > 0) {
    const change = ((fadePrice - previousFadePrice) / previousFadePrice) * 100;
    if (Math.abs(change) >= priceChangeLimit) await notify("📈 FADE PRICE ALERT\nChange: " + (change >= 0 ? "+" : "") + change.toFixed(2) + "% since previous check\nCurrent price: $" + fadePrice.toFixed(10) + " USD\nThreshold: " + priceChangeLimit + "%\nSource: DexScreener");
  }
  fadeState.lastPriceUsd = fadePrice;
  state.fade = fadeState;
} catch (error) {
  console.warn("FADE/X Layer monitor unavailable:", error.message);
}

await fs.writeFile(statePath, JSON.stringify(state, null, 2));
console.log("Processed through block " + (state.lastBlock || "unchanged") + "; latest block " + latest + ".");

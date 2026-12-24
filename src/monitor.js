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
await fs.writeFile(statePath, JSON.stringify(state, null, 2));
console.log("Processed through block " + (state.lastBlock || "unchanged") + "; latest block " + latest + ".");

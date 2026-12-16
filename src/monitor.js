import { createPublicClient, http, parseAbi, formatUnits, formatEther } from "viem";
import { defineChain } from "viem";

const chain = defineChain({
  id: 91342,
  name: "GIWA Sepolia",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [process.env.GIWA_RPC_URL || "https://sepolia-rpc.giwa.io"] } },
  testnet: true
});
const client = createPublicClient({ chain, transport: http() });

const TOKEN = "0x10B3Cc2fc981277Ada576891CF649D0ABA768B06";
const CURVE = "0x1FD82a1BeAff168BdeFC790EB0f1A50f7C53b978";
const tokenAbi = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
const curveAbi = parseAbi([
  "function virtualCollateralReserves() view returns (uint256)",
  "function virtualTokenReserves() view returns (uint256)",
  "function tradingStopped() view returns (bool)",
  "function getCurveProgressBps() view returns (uint256)"
]);
const fs = await import("node:fs/promises");
const path = ".state/monitor.json";
const whaleThreshold = BigInt(Math.floor(Number(process.env.WHALE_THRESHOLD || "50000") * 1e6));
const buySellThreshold = 50_000n * 1_000_000n;
const priceChangeLimit = Number(process.env.PRICE_CHANGE_PCT || "5");

async function notify(message) {
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) {
    console.log("[Telegram secrets missing; alert logged]\n" + message);
    return;
  }
  const response = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text: message, disable_web_page_preview: true })
  });
  if (!response.ok) throw new Error(`Telegram API error: ${response.status} ${await response.text()}`);
}

await fs.mkdir(".state", { recursive: true });
let state = {};
try { state = JSON.parse(await fs.readFile(path, "utf8")); } catch {}
const latest = await client.getBlockNumber();
let fromBlock = state.lastBlock ? BigInt(state.lastBlock) + 1n : (latest > 1000n ? latest - 1000n : 0n);
const safeToBlock = latest > 2n ? latest - 2n : latest;
const maxCatchupBlocks = 5_000n;
if (fromBlock <= safeToBlock && safeToBlock - fromBlock + 1n > maxCatchupBlocks) {
  const skippedFrom = fromBlock;
  fromBlock = safeToBlock - maxCatchupBlocks + 1n;
  console.warn(`Backlog exceeded ${maxCatchupBlocks} blocks; skipping stale history ${skippedFrom}-${fromBlock - 1n} and resuming near the chain tip.`);
}

if (fromBlock <= safeToBlock) {
  // GIWA RPC rejects eth_getLogs ranges larger than 10,000 blocks.
  // Use inclusive chunks of at most 9,999 blocks.
  try {
    let transferVolume = 0n;
    const chunkSize = 500n;

    for (let chunkFrom = fromBlock; chunkFrom <= safeToBlock; chunkFrom += chunkSize) {
      const chunkTo = chunkFrom + chunkSize - 1n < safeToBlock
        ? chunkFrom + chunkSize - 1n
        : safeToBlock;
      const logs = await client.getLogs({
        address: TOKEN, event: tokenAbi[0], fromBlock: chunkFrom, toBlock: chunkTo
      });

      for (const log of logs) {
        const { from, to, value } = log.args;
        transferVolume += value;
        const amount = Number(formatUnits(value, 6)).toLocaleString("en-US");
        const fromIsCurve = from?.toLowerCase() === CURVE.toLowerCase();
        const toIsCurve = to?.toLowerCase() === CURVE.toLowerCase();

        if (value >= buySellThreshold && fromIsCurve) {
          await notify(
            "🟢 tAMM BUY ALERT\nAmount: " + amount + " tAMM\nBuyer: " + to +
            "\nMinimum: 50,000 tAMM\nTx: https://sepolia-explorer.giwa.io/tx/" + log.transactionHash
          );
        } else if (value >= buySellThreshold && toIsCurve) {
          await notify(
            "🔴 tAMM SELL ALERT\nAmount: " + amount + " tAMM\nSeller: " + from +
            "\nMinimum: 50,000 tAMM\nTx: https://sepolia-explorer.giwa.io/tx/" + log.transactionHash
          );
        } else if (value >= whaleThreshold && !fromIsCurve && !toIsCurve) {
          await notify(
            "🐋 tAMM whale transfer\nAmount: " + amount + " tAMM\nFrom: " + from +
            "\nTo: " + to + "\nTx: https://sepolia-explorer.giwa.io/tx/" + log.transactionHash
          );
        }
      }
    }

    if (transferVolume >= whaleThreshold) {
      await notify(
        "📊 tAMM transfer activity (minimum 50,000 tAMM)\nBlock range: " +
        fromBlock + "-" + safeToBlock + "\nTransferred: " +
        Number(formatUnits(transferVolume, 6)).toLocaleString("en-US") +
        " tAMM\nNote: this is aggregate ERC-20 transfer volume in this block range, not verified swap volume."
      );
    }
    state.lastBlock = safeToBlock.toString();
  } catch (error) {
    // Keep lastBlock unchanged so the incomplete range is retried next run.
    // Price checks below still run independently.
    console.warn("Transfer log scan incomplete; will retry from the last saved block:", error.message);
  }
}

try {
  const [collateral, tokens, stopped, progress] = await Promise.all([
    client.readContract({ address: CURVE, abi: curveAbi, functionName: "virtualCollateralReserves" }),
    client.readContract({ address: CURVE, abi: curveAbi, functionName: "virtualTokenReserves" }),
    client.readContract({ address: CURVE, abi: curveAbi, functionName: "tradingStopped" }),
    client.readContract({ address: CURVE, abi: curveAbi, functionName: "getCurveProgressBps" })
  ]);
  if (!stopped && tokens > 0n) {
    const price = Number(formatEther(collateral)) / Number(formatUnits(tokens, 6));
    if (Number.isFinite(price) && price > 0) {
      const previous = Number(state.lastCurvePriceEth || 0);
      const ethUsdResponse = await fetch("https://api.coinbase.com/v2/exchange-rates?currency=ETH");
      if (!ethUsdResponse.ok) throw new Error(`ETH/USD price API error: ${ethUsdResponse.status}`);
      const ethUsdData = await ethUsdResponse.json();
      const ethUsd = Number(ethUsdData?.data?.rates?.USD);
      if (!Number.isFinite(ethUsd) || ethUsd <= 0) throw new Error("Invalid ETH/USD rate from Coinbase");
      const priceUsd = price * ethUsd;
      const priceText = price.toExponential(8);
      const progressText = (Number(progress) / 100).toFixed(2);
      await notify(`💹 tAMM CURRENT PRICE
Price: ${priceUsd.toFixed(8)} USD per tAMM
Price: ${priceText} ETH per tAMM
ETH/USD: ${ethUsd.toFixed(2)}
Curve progress: ${progressText}%
Network: GIWA Sepolia
Source: bonding-curve virtual reserves × Coinbase ETH/USD (estimate)`);

      const belowUsdThreshold = priceUsd <= 4;
      if (belowUsdThreshold && state.lastBelowUsd4 !== true) {
        await notify(`🚨 tAMM PRICE ALERT: $4 OR BELOW
Current price: ${priceUsd.toFixed(8)} USD per tAMM
Threshold: $4.00
ETH/USD: ${ethUsd.toFixed(2)}
Network: GIWA Sepolia`);
      }
      state.lastBelowUsd4 = belowUsdThreshold;

      if (previous > 0) {
        const change = ((price - previous) / previous) * 100;
        if (Math.abs(change) >= priceChangeLimit) {
          await notify(`📈 tAMM price changed ${change >= 0 ? "+" : ""}${change.toFixed(2)}% since previous check
Current price: ${priceUsd.toFixed(8)} USD (${priceText} ETH)`);
        }
      }
      state.lastCurvePriceEth = price;
    }
  } else {
    console.log("Bonding curve is stopped/migrated; curve price alerts paused pending live pool integration.");
  }
} catch (error) {
  console.warn("Curve price read unavailable:", error.message);
}

await fs.writeFile(path, JSON.stringify(state, null, 2));
console.log(`Processed through block ${state.lastBlock || "unchanged"}; latest block ${latest}.`);

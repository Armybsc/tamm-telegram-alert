# Telegram Token Alerts (GEN + FADE)

Read-only Telegram monitoring for GenLayer (GEN) on Ethereum and FadePad (FADE) on X Layer. GitHub Actions runs every five minutes.

## Monitored token

- Network: Ethereum Mainnet (Chain ID 1)
- Token: `0x4242424228c275c5b44e24c53f081e9246025a2f`
- Token decimals: 18
- RPC: `https://ethereum-rpc.publicnode.com`
- Explorer: https://etherscan.io/token/0x4242424228c275c5b44e24c53f081e9246025a2f

## Additional token: FadePad (FADE)

- Network: X Layer Mainnet (Chain ID 196)
- Token: `0x2d75a31e7aa5149b4fd9633472640c083629fade`
- Symbol/name: FADE / FadePad (resolved from the token contract)
- RPC: `https://rpc.xlayer.tech`
- Explorer: https://www.okx.com/web3/explorer/xlayer/address/0x2d75a31e7aa5149b4fd9633472640c083629fade
- Current USD price, liquidity and 24h volume: DexScreener, selecting the highest-liquidity indexed pair
- Price movement alert: default 5% since previous successful check
- Whale and aggregate ERC-20 transfer alerts: default 50,000 FADE; decimals are read from the contract

FADE transfer volume is not the same as DEX buy/sell volume. DexScreener market data is used for price/liquidity/24h volume; transfer events are read directly from X Layer RPC.

## Alerts

1. **Current GEN/USD price** — fetched from CoinGecko on every scheduled run.
2. **Price movement** — alert when the price changes by the configured percentage since the previous successful check; default 5%.
3. **Whale transfers** — ERC-20 transfers of at least 50,000 GEN.
4. **Aggregate transfer activity** — alert when aggregate transfer volume in a polling window reaches 50,000 GEN.

Transfer volume is not verified DEX swap volume. BUY/SELL alerts are not enabled because an Ethereum DEX pool address has not been verified for this deployment. The old GIWA bonding-curve price logic and obsolete $4 price floor have been removed.

## GitHub setup

In repository **Settings → Secrets and variables → Actions**, configure:

| Name | Type | Value |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Secret | Telegram bot token from BotFather |
| `TELEGRAM_CHAT_ID` | Secret | Telegram chat/group ID |
| `PRICE_CHANGE_PCT` | Variable (optional) | Price movement threshold; default `5` |

The workflow runs every five minutes. You can also start it manually from **Actions → GenLayer GEN Telegram Alerts → Run workflow**.

## Safety and state

- Read-only: no wallet, private key, approvals, or transactions are used.
- Transfer logs use a two-block confirmation buffer and 500-block query chunks.
- The last processed block and last observed GEN/USD price are persisted using GitHub Actions cache.
- If Telegram credentials are absent, messages are printed to workflow logs instead of being sent.

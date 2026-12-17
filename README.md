# GenLayer GEN + Cookie DAO COOKIE Telegram Alerts

Read-only Telegram monitoring for GEN on Ethereum Mainnet and Cookie DAO (COOKIE) on Base. GitHub Actions runs every five minutes.

## Monitored tokens

### GEN
- Network: Ethereum Mainnet (Chain ID 1)
- Token: `0x4242424228c275c5b44e24c53f081e9246025a2f`
- Decimals: 18
- Explorer: https://etherscan.io/token/0x4242424228c275c5b44e24c53f081e9246025a2f

### COOKIE
- Network: Base (Chain ID 8453)
- Token: `0xc0041ef357b183448b235a8ea73ce4e4ec8c265f`
- Decimals: 18
- CoinGecko API ID: `cookie`
- RPC: `https://base-rpc.publicnode.com`
- Explorer: https://basescan.org/token/0xc0041ef357b183448b235a8ea73ce4e4ec8c265f

## Alerts

For both tokens:
1. Current USD price from CoinGecko on every scheduled run.
2. Price movement alert when the price changes by the configured percentage since the previous successful check; default 5%.
3. Individual ERC-20 transfers of at least 50,000 tokens.
4. Aggregate transfer activity of at least 50,000 tokens in a polling window.

Transfer volume is not verified DEX swap volume. BUY/SELL alerts are not enabled because a verified DEX pool address has not been configured.

## GitHub setup

In repository **Settings → Secrets and variables → Actions**, configure:

| Name | Type | Value |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Secret | Telegram bot token from BotFather |
| `TELEGRAM_CHAT_ID` | Secret | Telegram chat/group ID |
| `PRICE_CHANGE_PCT` | Variable (optional) | Price movement threshold; default `5` |

The workflow runs every five minutes. Start it manually from **Actions → GenLayer GEN + COOKIE Telegram Alerts → Run workflow**.

## Safety and state

- Read-only: no wallet, private key, approvals, or transactions are used.
- Transfer logs use a two-block confirmation buffer and 500-block query chunks.
- GEN and COOKIE each maintain independent last-processed blocks and last-observed prices in the GitHub Actions cache.
- If Telegram credentials are absent, messages are printed in workflow logs instead of being sent.

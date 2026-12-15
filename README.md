# tAMM Telegram Alerts

Automated read-only monitoring for tAMM on **GIWA Sepolia**. Runs every five minutes with GitHub Actions.

## Monitored contract

- Chain: GIWA Sepolia (91342)
- RPC: https://sepolia-rpc.giwa.io
- Token: `0x10B3Cc2fc981277Ada576891CF649D0ABA768B06`
- Bonding curve: `0x1FD82a1BeAff168BdeFC790EB0f1A50f7C53b978`
- Token decimals: 6

## Alerts

1. **Whale transfers** — ERC-20 Transfer events at or above 50,000 tAMM.
2. **Transfer activity** — aggregate token transfer volume per polling window; alerts at 50,000 tAMM or more.
3. **Curve price movement** — estimated spot price from the bonding curve's virtual reserves, alerting when the percentage move reaches the configured threshold.

Important: transfer volume is not the same as swap/trading volume. Curve price monitoring pauses when the curve is stopped or migrated. The monitor deliberately does not guess a pool address; post-migration pool price and actual swap volume need the live pool/router integration before they can be reported accurately.

## GitHub setup

In repository **Settings → Secrets and variables → Actions**, add:

| Name | Type | Value |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Secret | Token from BotFather |
| `TELEGRAM_CHAT_ID` | Secret | Your Telegram chat/group ID |
| Transfer alert threshold | Fixed | `50,000 tAMM` (whale and aggregate transfer alerts) |
| `PRICE_CHANGE_PCT` | Variable (optional) | Price-change threshold in percent; default `5` |

Then open **Actions → tAMM Telegram Alerts → Run workflow** to test. Scheduled runs follow every five minutes.

## State and safety

- Read-only: no wallet, private key, approvals, or transactions are used.
- A two-block confirmation buffer is used when reading transfer logs.
- The last processed block and last curve price are persisted using GitHub Actions cache.
- If Telegram credentials are absent, messages are printed to the workflow log instead of being sent.

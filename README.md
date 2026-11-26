# Z4BCT — BTC + Polymarket terminal

Responsive Node.js web app/PWA for desktop and iPhone. It includes public BTC feeds, 5m/15m charts, 60-second executed aggressor-side buy/sell volume, order-book depth, RSI/momentum signal labels, futures funding/open interest, Polymarket BTC market discovery and order books, a simple historical RSI/momentum backtest, risk controls, and a server-side Polymarket CLOB order adapter.

## Important — live orders are OFF by default

The order adapter is wired to Polymarket’s current unified `@polymarket/client` SDK and its viem private-key signer helper. The older `@polymarket/clob-client` package is archived and should not be used for new integrations. **This ZIP is not connected to your account and no live order has been tested.** Real trading requires all of the following before the order endpoint will work:

- `POLY_API_KEY`, `POLY_SECRET`, and `POLY_PASSPHRASE` from your Polymarket API credentials.
- `POLY_PRIVATE_KEY` for the wallet that signs orders. API key + secret alone are not sufficient. Never share this key with anyone or put it in browser code, chat, source control, or a public host.
- Correct `POLY_SIGNATURE_TYPE` and, if applicable, `POLY_FUNDER_ADDRESS` for the wallet/account setup.
- A successful live Polymarket geoblock check from the same computer/network running this backend.
- The backend must be physically operated from your actual location. This project defaults to `LOCAL_ONLY_LIVE=true` so order routes accept only localhost/private-LAN clients. Do not use a VPN, proxy, remote server in another country, or IP spoofing to evade Polymarket restrictions.
- Manual review of the order and explicit confirmation in the order ticket.

`LIVE_TRADING_ENABLED=false` is intentional. Only change it to `true` after verifying that you are physically in a location where Polymarket allows the activity, that your account is eligible, and that all keys/wallet settings are correct. Spain does not appear in Polymarket's currently published blocked-country list, but the official live geoblock endpoint and local rules control; do not rely on a country list alone. If the geoblock endpoint fails or is ambiguous, the app refuses to submit.

## Run on a computer

1. Install Node.js 24 or later (the current official Polymarket TypeScript SDK requirement).
2. Extract the ZIP and open Terminal/PowerShell in `Z4BCT-final`.
3. Run `npm install`.
4. Copy `.env.example` to `.env`.
5. Add credentials only to the local server `.env` file. Never send them in this chat.
6. Run `npm start` and open `http://localhost:8080`.
7. Press **CHECK LOCATION ELIGIBILITY**. Turn off any VPN or proxy first. The check is based on the public IP of the computer running the server; the server should be running on your own device/network in your actual physical location. A VPN-based IP result is not proof of eligibility and must not be used to evade restrictions.
8. Keep live trading disabled until the wallet signer, account type, local eligibility, and risk settings have been reviewed.

## iPhone

For initial use, run the backend on your computer and open it from Safari on the same private Wi-Fi network using the computer's local network address and port 8080. For use away from that network, a secure private deployment is required; live trading is deliberately local-only by default. Do not expose this server directly to the public internet without adding user authentication, TLS, rate limiting, CSRF protection, and a hardened secrets manager.

## Live order functions

- `POST /api/polymarket/order` submits a GTC limit order after server-side checks.
- `GET /api/polymarket/orders` lists open orders.
- `GET /api/polymarket/trades` lists recent account trades/fills.
- `POST /api/polymarket/cancel/:id` requests cancellation of one order.
- Kill switch blocks new submissions and attempts to cancel all open orders; it does not liquidate existing positions.

The CLOB SDK interface and authentication requirements can change. Install dependencies and verify the account-specific wallet/funder/signature type before enabling live orders. An API response is not a guarantee of a fill; always reconcile the order on Polymarket itself.

## Risk and model limitations

- Maximum per-order notional and maximum open-order count are enforced server-side.
- The daily realized-loss value is currently a placeholder and is not enforced; complete fill/position reconciliation is required before treating it as a daily loss stop. Do not rely on it as a live loss limit.
- Kill switch is a submission lock and open-order cancellation attempt, not a position liquidation mechanism.
- The signal model is an illustrative RSI/momentum rule, not a validated predictor.
- The backtest is a simple historical candle simulation with assumed per-side fees. It does not model queue priority, spread, market impact, partial fills, latency, funding, or actual Polymarket contract settlement. Results are not proof of profitability.
- Whale intelligence (Arkham + Bitquery) and news/macro (news provider + FRED) are provider configuration placeholders in this build. API keys and provider-specific endpoint/schema setup are still required. Large transfers are not automatically attributed to named whales or treated as trading intent.

## Data definitions

- Buy/sell volume is Binance BTCUSDT aggregate-trade quote volume classified by aggressor side over a rolling 60-second window; it is executed volume, not resting liquidity.
- Order book shows the top 20 Binance spot bid/ask levels.
- Futures funding/open interest come from Binance USD-M futures public endpoints.
- Polymarket markets are discovered through the public Gamma API; order books use the public CLOB API.

## Official references

- Geographic restrictions: https://help.polymarket.com/en/articles/13364163-geographic-restrictions
- Geoblock endpoint: https://docs.polymarket.com/developers/CLOB/geoblock
- CLOB client: https://github.com/Polymarket/ts-sdk
- CLOB authentication: https://github.com/Polymarket/ts-sdk/blob/main/README.md

## API routes

`/api/health`, `/api/btc/klines`, `/api/btc/ticker`, `/api/btc/book`, `/api/btc/volume`, `/api/btc/derivatives`, `/api/backtest`, `/api/polymarket/markets`, `/api/polymarket/book/:token`, `/api/polymarket/eligibility`, `/api/polymarket/orders`, `/api/polymarket/trades`, `/api/polymarket/order`, `/api/polymarket/cancel/:id`, `/api/risk`, `/api/risk/kill`, `/api/integrations`.

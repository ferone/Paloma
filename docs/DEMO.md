# Online demo (password-protected tunnel)

Shows the app to a guest over the internet. The demo runs as its own **live dev stack** from
this working tree, on the full seeded demo database. Every code change reaches the guest
(Vite hot reload, and `tsx watch` restarts the API), and your own `npm run dev` stays untouched.

```
guest → https://com.ikutu.app → Cloudflare tunnel → gate :3200 → Vite dev :5180 → API :3010 (DB_PATH=data/demo.db)
                                 (commodity-desktop)  (Basic auth)
your own dev, unchanged:                               Vite dev :5173 → API :3001 (gold.db)
```

- **Stack:** the `PalomaDemo` logon task runs api, web and gate under `concurrently`
  (`pwsh -File scripts/demo/register-gate-task.ps1 -Start`, `-Restart`, `-Remove`). The API runs with
  `SCHEDULER=0`. Log: `data/logs/demo-stack.log`.
- **Data:** `data/demo.db`, the same database as the `:3003` build server: procurement demo book, demo
  ledger and market history. A procurement command run with `DB_PATH=data/demo.db` shows up for the guest
  on their next page load.
- **Credentials:** `%USERPROFILE%\.cloudflared\paloma-demo.auth`, one line `user:password`, outside
  the repo. Only the gate reads it (`DEMO_AUTH_FILE`). Never set `DEMO_BASIC_AUTH` for the stack, or
  the API turns on its own check and rejects what the gate forwards. To change the password, edit the
  file, then run `-Restart`.
- **Tunnel:** the `commodity-desktop` tunnel (remotely managed; its connector is the
  CommodityFutures `CommodityTunnel` task), whose ingress has `com.ikutu.app` → `http://127.0.0.1:3200`
  between `mr.ikutu.app` and the 404 catch-all (set through the API on 2026-11-12, configuration
  version 2), plus a proxied DNS CNAME `com` → `<tunnel id>.cfargotunnel.com`. No Access application
  covers `com.ikutu.app` (Access covers `mr` and `romm` only), so the gate's password is the only login.
- **Local use is unchanged:** `localhost:5173` never asks for a password. You can also open
  `http://127.0.0.1:5180` to see exactly what the guest sees, without the password.

## What the guest can and cannot do
- Wrong passwords are throttled: 10 per IP, or 100 in total, per 15 minutes; after that the gate answers 429.
  Requests without credentials (the browser's first try) do not count.
- Remote visitors are refused (`403 demo_read_only`): Databento calls, every
  `…/run`, `…/refresh`, `…/train`, `…/infer`, `…/recompute`, `…/backfill`, and any write to
  `/api/settings` or `/api/admin` (`remoteForbidden` in `server/lib/basic-auth.ts`).
- Everything else works, including AI readings and the assistant (OpenRouter, about $0.02 each, under the
  monthly cap) and ledger edits on the demo database.
- When the demo API restarts after a server edit (tsx watch), the guest briefly sees "restarting or offline".
  A new migration file is applied to `data/demo.db` on that restart.

## Ending the demo
`pwsh -File scripts/demo/register-gate-task.ps1 -Remove`, then remove the `com.ikutu.app` ingress
rule from the `commodity-desktop` tunnel and delete the `com` DNS record (dashboard or API).
Without the gate, the hostname only returns a 502 error.

`DEMO_BASIC_AUTH` also works on the API server itself (`server/index.ts`), for publishing an
`npm start` build instead of the dev app.

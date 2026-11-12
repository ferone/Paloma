# Online demo (password-protected tunnel)

Shows the **running dev app** to a guest over the internet. Whatever `npm run dev` serves is
what they see, so every new feature appears on their next page load.

```
guest → https://com.ikutu.app → Cloudflare tunnel → demo gate 127.0.0.1:3200 → Vite 127.0.0.1:5173 → API :3001
                                 (commodity-desktop)  (Basic auth)                   (your dev server)
```

- **Gate:** `scripts/demo/proxy.ts`, run at logon by the `PalomaDemoGate` task
  (`pwsh -File scripts/demo/register-gate-task.ps1 -Start`). Log: `data/logs/demo-gate.log`.
- **Credentials:** `%USERPROFILE%\.cloudflared\paloma-demo.auth`, one line `user:password`,
  outside the repo. To change the password, edit the file, then run
  `Stop-ScheduledTask PalomaDemoGate; Start-ScheduledTask PalomaDemoGate`.
- **Tunnel:** the `commodity-desktop` tunnel (remotely managed; its connector is the
  CommodityFutures `CommodityTunnel` task), whose ingress has `com.ikutu.app` → `http://127.0.0.1:3200`
  between `mr.ikutu.app` and the 404 catch-all (set through the API on 2026-11-12, configuration
  version 2), plus a proxied DNS CNAME `com` → `<tunnel id>.cfargotunnel.com`. No Access application
  covers `com.ikutu.app` (Access covers `mr` and `romm` only), so the gate's password is the only login.
- **Local use is unchanged:** `localhost:5173` never asks for a password.

## What the guest can and cannot do
- Wrong passwords are throttled: 10 per IP, or 100 in total, per 15 minutes; after that the gate answers 429.
  Requests without credentials (the browser's first try) do not count.
- Remote visitors are refused (`403 demo_read_only`): Databento calls, every
  `…/run`, `…/refresh`, `…/train`, `…/infer`, `…/recompute`, `…/backfill`, and any write to
  `/api/settings` or `/api/admin` (`remoteForbidden` in `server/lib/basic-auth.ts`).
- Everything else works, including AI readings and the assistant (OpenRouter, about $0.02 each, under the
  monthly cap) and ledger edits on the dev database.
- When the dev server restarts (tsx watch), the guest briefly sees "restarting or offline".

## Ending the demo
`pwsh -File scripts/demo/register-gate-task.ps1 -Remove`, then remove the `com.ikutu.app` ingress
rule from the `commodity-desktop` tunnel and delete the `com` DNS record (dashboard or API).
Without the gate, the hostname only returns a 502 error.

`DEMO_BASIC_AUTH` also works on the API server itself (`server/index.ts`), for publishing an
`npm start` build instead of the dev app.

# Transaction Trust Agent

**Transaction Trust Agent** is a standalone, zero-dependency, browser-loadable trust runtime that turns messy chat-based SME commerce into verifiable, tamper-evident transactions. Built around a real South African solar installation scenario (Apex Energy Solutions), it runs entirely client-side with `BigInt` integer-cent pricing, versioned SHA-256 offer digests, a strict non-settlement redirect guard (ensuring browser callbacks, screenshots, or emulator proofs can never mark an obligation `PAID`), Web Crypto SHA-256 hash-chained audit logs, and POPIA Section 23/24 privacy redaction that preserves statutory financial totals. External agents and browsers can discover its capabilities via `/.well-known/agent-card.json` and invoke all five deterministic actions directly through `/runtime.js` or `window.__transactionTrustAgent` — no backend or API keys required.

## Live Manifest & Runtime URLs

| Resource | Relative Path | Shared Deployment URL |
| --- | --- | --- |
| **App** | `/` | https://ais-pre-vdu24p2pfw3ho6rf4e5kms-388351512391.europe-west2.run.app/ |
| **Agent Card Manifest** | `/.well-known/agent-card.json` | https://ais-pre-vdu24p2pfw3ho6rf4e5kms-388351512391.europe-west2.run.app/.well-known/agent-card.json |
| **Browser ES Runtime** | `/runtime.js` | https://ais-pre-vdu24p2pfw3ho6rf4e5kms-388351512391.europe-west2.run.app/runtime.js |

## 5-Line External Caller Snippet

```js
const card = await fetch('/.well-known/agent-card.json').then((r) => r.json());
const action = card.actions.find((a) => a.name === 'calculate_offer_totals').name;
const res = await window.__transactionTrustAgent.invoke(action, {
  lineItems: [{ name: '5kVA Inverter', description: 'Hybrid', quantity: 1, unitPriceCents: 1450000 }],
});
console.log(res.result.totalCents, res.result.depositCents, res.result.balanceCents);
```

Direct ES module consumers can also load `/runtime.js` directly without mounting the UI:

```js
import { calculate_offer_totals, verify_offer_version, check_settlement_boundary, redact_pii_popia, verify_audit_chain } from '/runtime.js';
```

## Exported Runtime Actions

1. `calculate_offer_totals` — `BigInt` minor-unit subtotal, VAT, total, deposit, and balance splits (zero floating-point math).
2. `verify_offer_version` — validates active version pointer, lifecycle status, expiry window, and Web Crypto SHA-256 content digest.
3. `check_settlement_boundary` — enforces the non-settlement redirect guard (blocks callbacks, screenshots, messages, buyer approvals, and `LOCAL_TEST_EMULATOR`).
4. `redact_pii_popia` — POPIA Section 24 PII pseudonymization while preserving statutory financial totals and audit-chain integrity.
5. `verify_audit_chain` — verifies every SHA-256 chain link and event digest via standard Web Crypto (`crypto.subtle.digest`).

## Architecture: Deterministic Runtime vs. Optional Adapters

| Layer | Files | Purpose | Required? |
| --- | --- | --- | --- |
| **Deterministic Browser Runtime** | `src/runtime/*`, `public/runtime.js`, `public/.well-known/agent-card.json`, `src/fixtures/scenarios.ts` | Zero-dependency, zero-Node-import trust engine + Apex Energy demo fixture + `window.__transactionTrustAgent` / `registerActions` hook. | **Yes (default)** |
| **Optional BYOK LLM Adapter** | `src/components/LlmConfig.tsx` | In-memory-only provider/endpoint/API key configuration (cleared on refresh, never persisted or bundled). Defaults to **Deterministic / Offline Fallback**. | No |
| **Optional Express Backend Adapter** | `server.ts`, `src/server/*`, `src/PilotValidationDashboard.tsx` | Optional live Paystack/PayPal webhook verification, Gemini brief extraction, 21 automated integration tests, and 13-gate Go/No-Go pilot compliance dashboard (demoted to the secondary **Compliance / Pilot Spec** view). | No |

## Local Build & Verification

```bash
npm install
npm run build                               # emits public/runtime.js, dist/runtime.js, dist/.well-known/agent-card.json
npx tsx scripts/verify-runtime-parity.ts    # verifies zero Node imports & exact parity with server logic
npx tsx scripts/verify-hosting-config.ts    # verifies vercel.json CORS & Content-Type headers against dist/
npm run lint                                # runs tsc --noEmit
```

Static deployment uses `vercel.json` to serve `dist/` with `Access-Control-Allow-Origin: *` and explicit `Content-Type` headers on both `/.well-known/agent-card.json` (`application/json; charset=utf-8`) and `/runtime.js` (`application/javascript; charset=utf-8`).

## License

MIT — see [`LICENSE`](./LICENSE).

### WhatsApp Pre-Sales & Proof-Gate Simulator (Reference Caller)
Standalone non-authoritative demo at `examples/whatsapp-simulator.html`. It fetches `https://d360transaction-agent.vercel.app/.well-known/agent-card.json`, loads `/runtime.js`, maps three WhatsApp pre-sales threads (Redirect, Emulator, Verified) into `check_settlement_boundary`, and renders a human-in-the-loop CRM reply + audit log. The live Vercel deployment remains the sole trust source of truth.

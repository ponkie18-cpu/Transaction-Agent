import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Play,
  Terminal,
  CheckCircle2,
  XCircle,
  ShieldAlert,
  ShieldCheck,
  Globe,
} from 'lucide-react';
import type {
  AgentActionInvocationResult,
  RuntimeLedgerState,
  TransactionTrustActionName,
} from '../runtime/index.ts';
import { registerTransactionTrustAgent } from '../runtime/index.ts';

interface AgentBridgeProps {
  ledger: RuntimeLedgerState | null;
}

interface ManifestSummary {
  specVersion?: string;
  version?: string;
  runtime?: {
    moduleUrl?: string;
    requiresBackend?: boolean;
    dependencies?: string[];
  };
  actions?: Array<{ name: string; description?: string; async?: boolean }>;
}

const ACTION_ORDER: TransactionTrustActionName[] = [
  'check_settlement_boundary',
  'calculate_offer_totals',
  'verify_offer_version',
  'redact_pii_popia',
  'verify_audit_chain',
];

type BoundaryPreset = 'redirect' | 'emulator' | 'verified';

function buildBoundaryPreset(
  preset: BoundaryPreset,
  ledger: RuntimeLedgerState | null
) {
  const sampleObligation = ledger?.obligations[0] || {
    id: 'obl_dep_demo',
    amountCents: 2409250,
    currency: 'ZAR',
    status: 'UNPAID' as const,
  };
  const base = {
    provider: 'PAYSTACK',
    providerReference: preset === 'emulator' ? 'pstk_emu_001' : 'pstk_demo_001',
    verifiedStatus: 'charge.success',
    verifiedAmountCents: sampleObligation.amountCents,
    verifiedCurrency: sampleObligation.currency,
    serverVerified: true,
    obligation: {
      id: sampleObligation.id,
      amountCents: sampleObligation.amountCents,
      currency: sampleObligation.currency,
      status: sampleObligation.status,
    },
  };
  if (preset === 'redirect') {
    return {
      ...base,
      evidenceType: 'SUPPORTING_REDIRECT',
      mode: 'REAL_PROVIDER_SANDBOX',
    };
  }
  if (preset === 'emulator') {
    return {
      ...base,
      evidenceType: 'SETTLEMENT_VERIFIED',
      mode: 'LOCAL_TEST_EMULATOR',
      checkoutUrl: 'https://checkout.paystack.com/emulator-checkout?ref=pstk_emu_001',
    };
  }
  return {
    ...base,
    evidenceType: 'SETTLEMENT_VERIFIED',
    mode: 'REAL_PROVIDER_SANDBOX',
    checkoutUrl: 'https://checkout.paystack.com/real_session_demo',
  };
}

function buildSamplePayload(
  action: TransactionTrustActionName,
  ledger: RuntimeLedgerState | null
): unknown {
  const activeOffer =
    ledger?.offerVersions.find((o) => o.id === ledger.transaction.currentOfferVersionId) ||
    ledger?.offerVersions[0];

  if (action === 'calculate_offer_totals') {
    return {
      lineItems: activeOffer?.lineItems || [
        {
          id: 'li_1',
          name: '5kVA Hybrid Smart Solar Inverter',
          description: 'Pure sine wave hybrid inverter',
          quantity: 1,
          unitPriceCents: 1450000,
        },
        {
          id: 'li_2',
          name: 'Master Electrician Certified Labour',
          description: 'Installation & DB integration',
          quantity: 6,
          unitPriceCents: 65000,
        },
      ],
      vatRate: 15,
      depositPercentage: 50,
      currency: 'ZAR',
    };
  }

  if (action === 'verify_offer_version') {
    return {
      offer: activeOffer || {
        id: 'ov_sample_v1',
        transactionId: 'tx_sample',
        versionNumber: 1,
        status: 'SUPERSEDED',
        contentHash: '0'.repeat(64),
      },
      activeOfferVersionId: ledger?.transaction.currentOfferVersionId || 'ov_sample_v2',
    };
  }

  if (action === 'check_settlement_boundary') {
    return buildBoundaryPreset('redirect', ledger);
  }

  if (action === 'redact_pii_popia') {
    return {
      customerId: ledger?.customer.id || 'cust_thabo_01',
      customers: ledger ? [ledger.customer] : [],
      messages: ledger?.messages || [],
      transactions: ledger ? [ledger.transaction] : [],
      obligations: ledger?.obligations || [],
      privacyRequests: ledger?.privacyRequests || [],
      auditEvents: ledger?.auditEvents || [],
      reason: 'POPIA Section 24 evaluator test (does not mutate live UI state)',
    };
  }

  return ledger?.auditEvents || [];
}

export default function AgentBridge({ ledger }: AgentBridgeProps) {
  const [selectedAction, setSelectedAction] =
    useState<TransactionTrustActionName>('check_settlement_boundary');
  const [activePreset, setActivePreset] = useState<BoundaryPreset>('redirect');
  const [payloadText, setPayloadText] = useState<string>(() =>
    JSON.stringify(buildSamplePayload('check_settlement_boundary', ledger), null, 2)
  );
  const [response, setResponse] = useState<AgentActionInvocationResult | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isInvoking, setIsInvoking] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [manifest, setManifest] = useState<ManifestSummary | null>(null);

  const handle = useMemo(() => {
    if (typeof window !== 'undefined' && window.__transactionTrustAgent) {
      return window.__transactionTrustAgent;
    }
    return registerTransactionTrustAgent();
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/.well-known/agent-card.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data) setManifest(data as ManifestSummary);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleSelectAction = (action: TransactionTrustActionName) => {
    setSelectedAction(action);
    if (action === 'check_settlement_boundary') setActivePreset('redirect');
    setPayloadText(JSON.stringify(buildSamplePayload(action, ledger), null, 2));
    setResponse(null);
    setParseError(null);
  };

  const handleSelectPreset = (preset: BoundaryPreset) => {
    setActivePreset(preset);
    setPayloadText(JSON.stringify(buildBoundaryPreset(preset, ledger), null, 2));
    setResponse(null);
    setParseError(null);
  };

  const handleInvoke = async () => {
    setParseError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(payloadText);
    } catch (err: any) {
      setParseError(`Invalid JSON input: ${err?.message || String(err)}`);
      setResponse(null);
      return;
    }

    setIsInvoking(true);
    try {
      const res = await handle.invoke(selectedAction, parsed);
      setResponse(res);
    } finally {
      setIsInvoking(false);
    }
  };

  const boundaryVerdict =
    response?.ok &&
    response.action === 'check_settlement_boundary' &&
    response.result &&
    typeof response.result === 'object'
      ? (response.result as {
          canSettle?: boolean;
          classification?: string;
          resultingObligationStatus?: string;
          reason?: string;
        })
      : null;

  const compactPayload = (() => {
    try {
      return JSON.stringify(JSON.parse(payloadText));
    } catch {
      return payloadText.trim();
    }
  })();

  const callerSnippet = `// Option 1: Registered browser hook (runnable as-is, no /api/* required)
const out = await window.__transactionTrustAgent.invoke(
  '${selectedAction}',
  ${compactPayload}
);
console.log(out);

// Option 2: Direct ES module import from /runtime.js
import { ${selectedAction} } from '/runtime.js';
const result = await ${selectedAction}(${compactPayload});`;

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Ignore clipboard failures in restricted iframes
    }
  };

  return (
    <section
      id="agent-bridge"
      className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal className="w-4 h-4 text-emerald-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-xs font-bold text-white uppercase tracking-wider">
              Agent Bridge & Runtime Hook
            </h2>
            <p className="text-[11px] text-slate-400">
              Test trust-boundary invariants directly in the browser — zero backend needed.
            </p>
          </div>
        </div>
        <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded whitespace-nowrap shrink-0">
          Hook Active
        </span>
      </div>

      {/* Inline /.well-known/agent-card.json Discovery Summary */}
      <div className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
          <span className="flex items-center gap-1.5 text-slate-200 font-semibold min-w-0">
            <Globe className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">/.well-known/agent-card.json</span>
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href="/.well-known/agent-card.json"
              target="_blank"
              rel="noreferrer"
              className="text-emerald-400 hover:text-emerald-300 flex items-center gap-0.5"
            >
              JSON <ExternalLink className="w-2.5 h-2.5" />
            </a>
            <a
              href="/runtime.js"
              target="_blank"
              rel="noreferrer"
              className="text-sky-400 hover:text-sky-300 flex items-center gap-0.5"
            >
              /runtime.js <ExternalLink className="w-2.5 h-2.5" />
            </a>
          </div>
        </div>
        {manifest ? (
          <div className="space-y-1.5 text-[10px] font-mono text-slate-400">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>spec: {manifest.specVersion}</span>
              <span>backend: {manifest.runtime?.requiresBackend ? 'yes' : 'none'}</span>
              <span>deps: {manifest.runtime?.dependencies?.length ?? 0}</span>
              <span>actions: {manifest.actions?.length ?? 0}</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {(manifest.actions || []).map((a) => (
                <span
                  key={a.name}
                  className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300"
                >
                  {a.name}
                </span>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-[10px] font-mono text-slate-500">
            Loading manifest metadata from /.well-known/agent-card.json…
          </p>
        )}
      </div>

      {/* Action Selector */}
      <div className="space-y-1.5">
        <label className="text-[10px] uppercase tracking-wide text-slate-400 font-medium block">
          Declared Runtime Action
        </label>
        <div className="flex flex-wrap gap-1.5">
          {ACTION_ORDER.map((action) => (
            <button
              key={action}
              onClick={() => handleSelectAction(action)}
              className={`text-[10px] font-mono px-2 py-1 rounded-lg border transition-colors ${
                selectedAction === action
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-semibold'
                  : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              {action}
            </button>
          ))}
        </div>
      </div>

      {/* Quick Presets for check_settlement_boundary */}
      {selectedAction === 'check_settlement_boundary' && (
        <div className="space-y-1.5">
          <span className="text-[10px] uppercase tracking-wide text-slate-400 font-medium block">
            1-Click Boundary Scenario
          </span>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              onClick={() => handleSelectPreset('redirect')}
              className={`text-[10px] font-semibold px-2 py-1.5 rounded-lg border transition-colors ${
                activePreset === 'redirect'
                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-200'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              Redirect (Blocked)
            </button>
            <button
              onClick={() => handleSelectPreset('emulator')}
              className={`text-[10px] font-semibold px-2 py-1.5 rounded-lg border transition-colors ${
                activePreset === 'emulator'
                  ? 'bg-rose-500/20 border-rose-500/40 text-rose-200'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              Emulator (Blocked)
            </button>
            <button
              onClick={() => handleSelectPreset('verified')}
              className={`text-[10px] font-semibold px-2 py-1.5 rounded-lg border transition-colors ${
                activePreset === 'verified'
                  ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              Verified (Allowed)
            </button>
          </div>
        </div>
      )}

      {/* JSON Input Editor */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-[10px] uppercase tracking-wide text-slate-400 font-medium">
            JSON Input Payload
          </label>
          <button
            onClick={() => handleSelectAction(selectedAction)}
            className="text-[10px] text-slate-400 hover:text-slate-200 font-mono"
          >
            Reset sample
          </button>
        </div>
        <textarea
          value={payloadText}
          onChange={(e) => setPayloadText(e.target.value)}
          rows={6}
          spellCheck={false}
          className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-[11px] font-mono text-slate-200 focus:outline-none focus:border-emerald-500/60"
        />
      </div>

      <button
        onClick={handleInvoke}
        disabled={isInvoking}
        className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold py-2 px-3 rounded-xl transition-colors flex items-center justify-center gap-1.5"
      >
        <Play className="w-3.5 h-3.5" />
        {isInvoking ? 'Invoking...' : `Invoke ${selectedAction}`}
      </button>

      {parseError && (
        <div className="bg-rose-950/30 border border-rose-500/40 rounded-xl p-2.5 text-[11px] text-rose-300 font-mono">
          {parseError}
        </div>
      )}

      {/* Verdict-First Result Summary */}
      {boundaryVerdict && (
        <div
          className={`rounded-xl p-3 border space-y-1 ${
            boundaryVerdict.canSettle
              ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
              : boundaryVerdict.classification === 'SUPPORTING_ONLY'
              ? 'bg-amber-950/40 border-amber-500/40 text-amber-200'
              : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
            <span className="flex items-center gap-1.5">
              {boundaryVerdict.canSettle ? (
                <ShieldCheck className="w-4 h-4 shrink-0" />
              ) : (
                <ShieldAlert className="w-4 h-4 shrink-0" />
              )}
              {boundaryVerdict.canSettle ? 'SETTLEMENT ALLOWED' : 'SETTLEMENT BLOCKED'} ·{' '}
              {boundaryVerdict.classification}
            </span>
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-950/70 whitespace-nowrap">
              → {boundaryVerdict.resultingObligationStatus}
            </span>
          </div>
          <p className="text-[11px] leading-relaxed whitespace-pre-wrap break-words opacity-95">
            {boundaryVerdict.reason}
          </p>
        </div>
      )}

      {response && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span
              className={`flex items-center gap-1 font-bold ${
                response.ok ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {response.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : (
                <XCircle className="w-3.5 h-3.5" />
              )}
              {response.ok ? 'Invocation OK' : 'Invocation ERROR'}
            </span>
            <span className="text-slate-400">{response.durationMs} ms · browser-esm</span>
          </div>
          <pre className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-[10px] font-mono text-slate-200 whitespace-pre-wrap break-words max-h-56 overflow-y-auto">
            {JSON.stringify(response, null, 2)}
          </pre>
        </div>
      )}

      {/* Copyable Full Caller Snippet */}
      <div className="space-y-1.5 pt-1 border-t border-slate-800">
        <div className="flex items-center justify-between">
          <span className="text-[10px] uppercase tracking-wide text-slate-400 font-medium">
            Runnable Caller Snippet (Full Payload)
          </span>
          <button
            onClick={() => copyText(callerSnippet, 'snippet')}
            className="text-[10px] font-mono text-emerald-400 hover:text-emerald-300 flex items-center gap-1"
          >
            {copiedKey === 'snippet' ? (
              <>
                <Check className="w-3 h-3" /> Copied
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" /> Copy
              </>
            )}
          </button>
        </div>
        <pre className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-[10px] font-mono text-slate-300 overflow-x-auto whitespace-pre max-h-40 overflow-y-auto">
          {callerSnippet}
        </pre>
      </div>
    </section>
  );
}

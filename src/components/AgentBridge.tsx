import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Play,
  Terminal,
  CheckCircle2,
  XCircle,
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

const ACTION_ORDER: TransactionTrustActionName[] = [
  'calculate_offer_totals',
  'verify_offer_version',
  'check_settlement_boundary',
  'redact_pii_popia',
  'verify_audit_chain',
];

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
    const sampleObligation = ledger?.obligations[0] || {
      id: 'obl_dep_demo',
      amountCents: 2409250,
      currency: 'ZAR',
      status: 'UNPAID',
    };
    return {
      provider: 'PAYSTACK',
      evidenceType: 'SUPPORTING_REDIRECT',
      mode: 'REAL_PROVIDER_SANDBOX',
      providerReference: 'pstk_demo_001',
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
    useState<TransactionTrustActionName>('calculate_offer_totals');
  const [payloadText, setPayloadText] = useState<string>(() =>
    JSON.stringify(buildSamplePayload('calculate_offer_totals', ledger), null, 2)
  );
  const [response, setResponse] = useState<AgentActionInvocationResult | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isInvoking, setIsInvoking] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handle = useMemo(() => {
    if (typeof window !== 'undefined' && window.__transactionTrustAgent) {
      return window.__transactionTrustAgent;
    }
    return registerTransactionTrustAgent();
  }, []);

  const handleSelectAction = (action: TransactionTrustActionName) => {
    setSelectedAction(action);
    setPayloadText(JSON.stringify(buildSamplePayload(action, ledger), null, 2));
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

  const callerSnippet = `// Option 1: Call registered browser hook (no /api/* required)
const out = await window.__transactionTrustAgent.invoke(
  '${selectedAction}',
  ${payloadText.split('\n').slice(0, 6).join('\n  ')}${payloadText.split('\n').length > 6 ? '\n  // ...' : ''}
);
console.log(out);

// Option 2: Direct ES module import from public/runtime.js
import { ${selectedAction} } from '/runtime.js';
const result = await ${selectedAction}(payload);`;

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
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-emerald-400 shrink-0" />
          <div>
            <h2 className="text-xs font-bold text-white uppercase tracking-wider">
              Agent Bridge & Runtime Hook
            </h2>
            <p className="text-[11px] text-slate-400">
              Invoke the zero-dependency browser runtime directly — no backend required.
            </p>
          </div>
        </div>
        <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded shrink-0">
          Hook Active
        </span>
      </div>

      {/* Discovery Links & Hook Status */}
      <div className="grid grid-cols-2 gap-2 text-[10px] font-mono">
        <a
          href="/.well-known/agent-card.json"
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-between gap-1.5 bg-slate-950 hover:bg-slate-800/80 border border-slate-800 rounded-lg px-2.5 py-2 text-slate-300 transition-colors"
        >
          <span className="flex items-center gap-1.5 truncate">
            <Globe className="w-3 h-3 text-emerald-400 shrink-0" />
            agent-card.json
          </span>
          <ExternalLink className="w-3 h-3 text-slate-500 shrink-0" />
        </a>
        <a
          href="/runtime.js"
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-between gap-1.5 bg-slate-950 hover:bg-slate-800/80 border border-slate-800 rounded-lg px-2.5 py-2 text-slate-300 transition-colors"
        >
          <span className="truncate">/runtime.js (ESM)</span>
          <ExternalLink className="w-3 h-3 text-slate-500 shrink-0" />
        </a>
      </div>

      <div className="text-[10px] font-mono text-slate-400 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
        <span className="truncate">Global: window.__transactionTrustAgent</span>
        <span className="text-slate-500 shrink-0">
          Adapters: {handle.registeredAdapters.length}
        </span>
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
          rows={7}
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
              {response.ok ? 'OK' : 'ERROR'}
            </span>
            <span className="text-slate-400">{response.durationMs} ms · browser-esm</span>
          </div>
          <pre className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-[10px] font-mono text-slate-200 overflow-x-auto max-h-56 overflow-y-auto">
            {JSON.stringify(response, null, 2)}
          </pre>
        </div>
      )}

      {/* Copyable Caller Snippet */}
      <div className="space-y-1.5 pt-1 border-t border-slate-800">
        <div className="flex items-center justify-between">
          <span className="text-[10px] uppercase tracking-wide text-slate-400 font-medium">
            External Caller Snippet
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
        <pre className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-[10px] font-mono text-slate-300 overflow-x-auto">
          {callerSnippet}
        </pre>
      </div>
    </section>
  );
}

import { calculate_offer_totals } from './pricing.ts';
import { verify_offer_version } from './workflow.ts';
import { check_settlement_boundary } from './settlementBoundary.ts';
import { redact_pii_popia } from './popia.ts';
import { verify_audit_chain } from './audit.ts';

export const TRANSACTION_TRUST_AGENT_ID = 'urn:agent:transaction-trust-agent:v1';
export const TRANSACTION_TRUST_AGENT_VERSION = '1.0.0';

export type TransactionTrustActionName =
  | 'calculate_offer_totals'
  | 'verify_offer_version'
  | 'check_settlement_boundary'
  | 'redact_pii_popia'
  | 'verify_audit_chain';

export interface AgentActionMap {
  calculate_offer_totals: typeof calculate_offer_totals;
  verify_offer_version: typeof verify_offer_version;
  check_settlement_boundary: typeof check_settlement_boundary;
  redact_pii_popia: typeof redact_pii_popia;
  verify_audit_chain: typeof verify_audit_chain;
}

export interface AgentActionInvocationResult {
  ok: boolean;
  action: string;
  result?: unknown;
  error?: string;
  durationMs: number;
  runtime: 'browser-esm';
}

export interface AgentActionMetadata {
  name: TransactionTrustActionName;
  async: boolean;
  summary: string;
}

export interface HostRegisterActionsAdapter {
  registerActions?: (actions: Record<string, (input: any) => any>) => unknown;
}

export interface TransactionTrustAgentHandle {
  id: string;
  name: string;
  version: string;
  agentCardUrl: string;
  runtimeModuleUrl: string;
  actions: AgentActionMap;
  listActions: () => AgentActionMetadata[];
  invoke: (actionName: string, input: any) => Promise<AgentActionInvocationResult>;
  registerInto: (adapter: HostRegisterActionsAdapter | ((actions: Record<string, (input: any) => any>) => unknown)) => boolean;
  registeredAdapters: string[];
}

export const RUNTIME_ACTIONS: AgentActionMap = {
  calculate_offer_totals,
  verify_offer_version,
  check_settlement_boundary,
  redact_pii_popia,
  verify_audit_chain,
};

const ACTION_METADATA: AgentActionMetadata[] = [
  {
    name: 'calculate_offer_totals',
    async: false,
    summary: 'BigInt integer-cent subtotal, VAT, total, deposit, and balance split.',
  },
  {
    name: 'verify_offer_version',
    async: true,
    summary: 'Active version pointer, lifecycle state, expiry, and SHA-256 digest check.',
  },
  {
    name: 'check_settlement_boundary',
    async: false,
    summary: 'Non-settlement redirect guard rejecting supporting or emulator proofs.',
  },
  {
    name: 'redact_pii_popia',
    async: true,
    summary: 'POPIA Sec 24 PII redaction preserving financial totals and audit chain.',
  },
  {
    name: 'verify_audit_chain',
    async: true,
    summary: 'Web Crypto SHA-256 verification across every hash-chained audit event.',
  },
];

declare global {
  interface Window {
    __transactionTrustAgent?: TransactionTrustAgentHandle;
    agenticWeb?: HostRegisterActionsAdapter;
    openAgenticWeb?: HostRegisterActionsAdapter;
    registerActions?: (actions: Record<string, (input: any) => any>) => unknown;
  }
}

export function createTransactionTrustAgentHandle(): TransactionTrustAgentHandle {
  const registeredAdapters: string[] = [];

  const invoke = async (actionName: string, input: any): Promise<AgentActionInvocationResult> => {
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const fn = (RUNTIME_ACTIONS as unknown as Record<string, ((arg: any) => any) | undefined>)[
      actionName
    ];
    if (typeof fn !== 'function') {
      const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return {
        ok: false,
        action: actionName,
        error: `UNKNOWN_ACTION: "${actionName}" is not exported by Transaction Trust Agent.`,
        durationMs: Math.round((end - start) * 100) / 100,
        runtime: 'browser-esm',
      };
    }
    try {
      const result = await fn(input);
      const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return {
        ok: true,
        action: actionName,
        result,
        durationMs: Math.round((end - start) * 100) / 100,
        runtime: 'browser-esm',
      };
    } catch (err: any) {
      const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return {
        ok: false,
        action: actionName,
        error: err?.message || String(err),
        durationMs: Math.round((end - start) * 100) / 100,
        runtime: 'browser-esm',
      };
    }
  };

  const registerInto: TransactionTrustAgentHandle['registerInto'] = (adapter) => {
    const map: Record<string, (input: any) => any> = { ...RUNTIME_ACTIONS };
    if (typeof adapter === 'function') {
      adapter(map);
      return true;
    }
    if (adapter && typeof adapter.registerActions === 'function') {
      adapter.registerActions(map);
      return true;
    }
    return false;
  };

  return {
    id: TRANSACTION_TRUST_AGENT_ID,
    name: 'Transaction Trust Agent',
    version: TRANSACTION_TRUST_AGENT_VERSION,
    agentCardUrl: '/.well-known/agent-card.json',
    runtimeModuleUrl: '/runtime.js',
    actions: RUNTIME_ACTIONS,
    listActions: () => ACTION_METADATA.map((item) => ({ ...item })),
    invoke,
    registerInto,
    registeredAdapters,
  };
}

/**
 * Register the Transaction Trust Agent runtime handlers on `window.__transactionTrustAgent`
 * and automatically attach to any Open Agentic Web `registerActions` host adapter if present.
 */
export function registerTransactionTrustAgent(): TransactionTrustAgentHandle {
  const handle = createTransactionTrustAgentHandle();
  if (typeof window === 'undefined') {
    return handle;
  }

  window.__transactionTrustAgent = handle;

  if (typeof window.agenticWeb?.registerActions === 'function') {
    handle.registerInto(window.agenticWeb);
    handle.registeredAdapters.push('window.agenticWeb.registerActions');
  }
  if (typeof window.openAgenticWeb?.registerActions === 'function') {
    handle.registerInto(window.openAgenticWeb);
    handle.registeredAdapters.push('window.openAgenticWeb.registerActions');
  }
  if (typeof window.registerActions === 'function') {
    handle.registerInto(window.registerActions);
    handle.registeredAdapters.push('window.registerActions');
  }

  try {
    window.dispatchEvent(
      new CustomEvent('transaction-trust-agent:ready', {
        detail: {
          id: handle.id,
          version: handle.version,
          actions: Object.keys(handle.actions),
          agentCardUrl: handle.agentCardUrl,
        },
      })
    );
  } catch {
    // Ignore environments without CustomEvent constructor
  }

  return handle;
}

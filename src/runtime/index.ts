// Standalone, zero-dependency, browser-loadable Transaction Trust Agent runtime.
// Contains zero Node built-ins, zero API keys, and zero server SDKs.

export {
  calculate_offer_totals,
  calculateFinancials,
  validateItemAgainstRateCards,
} from './pricing.ts';
export type { CalculationResult, OfferTotalsInput } from './pricing.ts';

export {
  verify_offer_version,
  verifyOfferVersion,
  updateOrCreateOfferVersion,
  ownerApproveOfferVersion,
  dispatchOfferVersion,
  customerAcceptOfferVersion,
} from './workflow.ts';
export type {
  OfferRevisionPayload,
  OfferVersionVerificationResult,
  VerifyOfferVersionInput,
} from './workflow.ts';

export {
  check_settlement_boundary,
  checkSettlementBoundary,
} from './settlementBoundary.ts';
export type {
  SettlementBoundaryInput,
  SettlementBoundaryResult,
  SettlementEvidenceType,
  SettlementProvider,
} from './settlementBoundary.ts';

export {
  verify_audit_chain,
  verifyAuditChain,
  appendAuditEvent,
  createAuditEvent,
  computeOfferContentHash,
  sha256Hex,
  GENESIS_PREVIOUS_HASH,
} from './audit.ts';
export type { AuditChainVerificationResult } from './audit.ts';

export {
  redact_pii_popia,
  redactCustomerPII,
  exportCustomerData,
} from './popia.ts';
export type {
  PopiaExportResult,
  RedactPiiPopiaInput,
  RedactPiiPopiaResult,
} from './popia.ts';

export {
  registerTransactionTrustAgent,
  createTransactionTrustAgentHandle,
  RUNTIME_ACTIONS,
  TRANSACTION_TRUST_AGENT_ID,
  TRANSACTION_TRUST_AGENT_VERSION,
} from './browserHook.ts';
export type {
  AgentActionInvocationResult,
  AgentActionMap,
  AgentActionMetadata,
  HostRegisterActionsAdapter,
  TransactionTrustActionName,
  TransactionTrustAgentHandle,
} from './browserHook.ts';

export type {
  Acceptance,
  AuditActor,
  AuditEvent,
  Business,
  ClarificationQuestion,
  CommercialStatus,
  Customer,
  FulfilmentMilestone,
  FulfilmentStatus,
  LineItem,
  LineItemInput,
  Message,
  ObligationStatus,
  ObligationType,
  OfferVersion,
  OfferVersionStatus,
  PaymentAttempt,
  PaymentAttemptMode,
  PaymentObligation,
  PaymentStatus,
  PrivacyRequest,
  RateCardItem,
  ReminderPolicy,
  RuntimeLedgerState,
  Transaction,
} from './types.ts';

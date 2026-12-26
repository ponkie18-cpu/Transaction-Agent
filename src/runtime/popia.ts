import { appendAuditEvent, sha256Hex } from './audit.ts';
import type {
  AuditEvent,
  Customer,
  Message,
  PaymentObligation,
  PrivacyRequest,
  Transaction,
} from './types.ts';

export interface PopiaExportResult {
  customer: Customer;
  messages: Message[];
  transactions: Transaction[];
  obligations: PaymentObligation[];
  auditEvents: AuditEvent[];
  updatedAuditEvents: AuditEvent[];
}

export interface RedactPiiPopiaInput {
  customerId: string;
  customers: Customer[];
  messages: Message[];
  transactions: Transaction[];
  obligations: PaymentObligation[];
  privacyRequests: PrivacyRequest[];
  auditEvents: AuditEvent[];
  reason?: string;
}

export interface RedactPiiPopiaResult {
  status: 'COMPLETED';
  customerId: string;
  pseudonymizedToken: string;
  redactedRecordsCount: number;
  preservedFinancialRecordsCount: number;
  preservedTotalCents: number;
  customers: Customer[];
  messages: Message[];
  obligations: PaymentObligation[];
  privacyRequests: PrivacyRequest[];
  auditEvents: AuditEvent[];
}

/**
 * POPIA Section 23: Data Subject Access / Structured Data Export.
 */
export async function exportCustomerData(params: {
  customerId: string;
  customers: Customer[];
  messages: Message[];
  transactions: Transaction[];
  obligations: PaymentObligation[];
  auditEvents: AuditEvent[];
}): Promise<PopiaExportResult> {
  const customer = params.customers.find((c) => c.id === params.customerId);
  if (!customer) {
    throw new Error(`Customer ${params.customerId} not found.`);
  }

  const customerTxs = params.transactions.filter((t) => t.customerId === params.customerId);
  const txIds = customerTxs.map((t) => t.id);

  const messages = params.messages.filter(
    (m) =>
      m.from === customer.phoneNumber ||
      m.to === customer.phoneNumber ||
      (m.matchedTransactionId && txIds.includes(m.matchedTransactionId))
  );
  const obligations = params.obligations.filter((o) => txIds.includes(o.transactionId));
  const relevantAudits = params.auditEvents.filter(
    (a) => a.transactionId && txIds.includes(a.transactionId)
  );

  const { events: updatedAuditEvents } = await appendAuditEvent(
    params.auditEvents,
    customer.businessId,
    'BACKEND_SERVER',
    'POPIA_DATA_SUBJECT_ACCESS_REQUEST_PROCESSED',
    `Processed POPIA Section 23 access request for customer ID: ${params.customerId}. Exported records.`,
    customerTxs[0]?.id
  );

  return {
    customer,
    messages,
    transactions: customerTxs,
    obligations,
    auditEvents: relevantAudits,
    updatedAuditEvents,
  };
}

/**
 * POPIA Section 24: De-identification / PII Redaction.
 * Uses Web Crypto SHA-256 to derive the exact same pseudonym token as the Express backend.
 * Redacts customer name, phone, email, address, and matching message text while strictly
 * preserving statutory financial obligations, totals, and SHA-256 audit chain integrity
 * (SARS Tax Administration Act Sec 29 5-year retention).
 */
export async function redactCustomerPII(
  input: RedactPiiPopiaInput
): Promise<RedactPiiPopiaResult> {
  const reason = input.reason ?? 'Data subject requested erasure under POPIA Section 24';
  const customers = input.customers.map((c) => ({ ...c }));
  const customerIdx = customers.findIndex((c) => c.id === input.customerId);
  if (customerIdx < 0) {
    throw new Error(`Customer ${input.customerId} not found.`);
  }

  const customer = customers[customerIdx];
  const originalPhone = customer.phoneNumber;
  const originalName = customer.name;
  const digest = await sha256Hex(input.customerId);
  const pseudonymizedToken = `REDACTED_${digest.substring(0, 8)}`;
  const nowIso = new Date().toISOString();

  customers[customerIdx] = {
    ...customer,
    name: `[DE-IDENTIFIED ${pseudonymizedToken}]`,
    phoneNumber: '+27000000000',
    email: `${pseudonymizedToken.toLowerCase()}@popia-deidentified.internal`,
    address: '[DE-IDENTIFIED]',
    optOutReminders: true,
    messagingConsent: false,
    updatedAt: nowIso,
  };

  let redactedMessages = 0;
  const messages = input.messages.map((msg) => {
    let changed = false;
    const next = { ...msg };
    if (next.from === originalPhone) {
      next.from = '+27000000000';
      next.text = '[MESSAGE TEXT REDACTED UNDER POPIA RIGHT TO BE FORGOTTEN]';
      changed = true;
      redactedMessages++;
    }
    if (next.to === originalPhone) {
      next.to = '+27000000000';
      changed = true;
      redactedMessages++;
    }
    return changed ? next : msg;
  });

  // Financial obligations are strictly preserved without mutation.
  const customerTxs = input.transactions.filter((t) => t.customerId === input.customerId);
  const txIds = customerTxs.map((t) => t.id);
  const preservedObligations = input.obligations.filter((o) => txIds.includes(o.transactionId));
  const preservedTotalCents = preservedObligations.reduce((sum, o) => sum + o.amountCents, 0);

  const privReq: PrivacyRequest = {
    id: `pr_${Date.now()}`,
    businessId: customer.businessId,
    customerId: input.customerId,
    requestType: 'DELETION_REDACTION',
    status: 'COMPLETED',
    requestedAt: nowIso,
    completedAt: nowIso,
    details: reason,
    redactedRecordsCount: redactedMessages + 1,
  };

  const { events: auditEvents } = await appendAuditEvent(
    input.auditEvents,
    customer.businessId,
    'BACKEND_SERVER',
    'POPIA_DATA_SUBJECT_DEIDENTIFICATION_EXECUTED',
    `POPIA Section 24 de-identification completed for customer ${originalName}. Customer personal data pseudonymized as ${pseudonymizedToken}. ${redactedMessages} messages sanitized. Financial obligations (${preservedObligations.length} items), tax/VAT line items, and cryptographically chained activity records were strictly preserved in accordance with SARS Tax Administration Act (Sec 29) 5-year retention requirements.`,
    customerTxs[0]?.id
  );

  return {
    status: 'COMPLETED',
    customerId: input.customerId,
    pseudonymizedToken,
    redactedRecordsCount: redactedMessages + 1,
    preservedFinancialRecordsCount: preservedObligations.length,
    preservedTotalCents,
    customers,
    messages,
    obligations: input.obligations.map((o) => ({ ...o })),
    privacyRequests: [...input.privacyRequests, privReq],
    auditEvents,
  };
}

export async function redact_pii_popia(
  input: RedactPiiPopiaInput
): Promise<RedactPiiPopiaResult> {
  return redactCustomerPII(input);
}

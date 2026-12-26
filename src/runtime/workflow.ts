import { appendAuditEvent, computeOfferContentHash } from './audit.ts';
import { calculateFinancials } from './pricing.ts';
import type {
  Acceptance,
  AuditActor,
  AuditEvent,
  Business,
  Customer,
  LineItemInput,
  Message,
  OfferVersion,
  PaymentObligation,
  Transaction,
} from './types.ts';

export interface OfferRevisionPayload {
  scopeSummary: string;
  deliverables: string[];
  exclusions: string[];
  changeRequestTerms: string;
  paymentTerms: string;
  lineItems: LineItemInput[];
  vatRate?: number;
  depositPercentage?: number;
  finalPaymentTrigger?: string;
  validityDays?: number;
}

export interface OfferVersionVerificationResult {
  isValid: boolean;
  reason?: string;
  code?:
    | 'OK'
    | 'OFFER_NOT_FOUND'
    | 'OFFER_SUPERSEDED'
    | 'NOT_ACTIVE_VERSION'
    | 'INVALID_STATUS'
    | 'OFFER_EXPIRED'
    | 'CONTENT_TAMPER_DETECTED';
  expectedDigest?: string;
  actualDigest?: string;
}

export interface VerifyOfferVersionInput {
  offer: OfferVersion | undefined;
  activeOfferVersionId?: string;
  expectedDigest?: string;
  requireStatus?: OfferVersion['status'];
  nowIso?: string;
}

/**
 * Pure version verification against active version pointer, lifecycle state,
 * expiry window, and recomputed SHA-256 content digest.
 */
export async function verifyOfferVersion(
  input: VerifyOfferVersionInput
): Promise<OfferVersionVerificationResult> {
  const { offer, activeOfferVersionId, expectedDigest, requireStatus, nowIso } = input;

  if (!offer) {
    return {
      isValid: false,
      code: 'OFFER_NOT_FOUND',
      reason: 'Offer version does not exist.',
    };
  }

  if (offer.status === 'SUPERSEDED') {
    return {
      isValid: false,
      code: 'OFFER_SUPERSEDED',
      reason: `Offer v${offer.versionNumber} has been superseded by a newer revision and cannot be used.`,
    };
  }

  if (activeOfferVersionId && offer.id !== activeOfferVersionId) {
    return {
      isValid: false,
      code: 'NOT_ACTIVE_VERSION',
      reason: `Offer v${offer.versionNumber} (${offer.id}) is not the active version (${activeOfferVersionId}).`,
    };
  }

  if (requireStatus && offer.status !== requireStatus) {
    return {
      isValid: false,
      code: 'INVALID_STATUS',
      reason: `Cannot proceed with offer in state ${offer.status}. Expected ${requireStatus}.`,
    };
  }

  const nowMs = nowIso ? new Date(nowIso).getTime() : Date.now();
  if (offer.validUntil && new Date(offer.validUntil).getTime() < nowMs) {
    return {
      isValid: false,
      code: 'OFFER_EXPIRED',
      reason: `OFFER_EXPIRED: Offer v${offer.versionNumber} expired on ${offer.validUntil}.`,
    };
  }

  const recomputedDigest = await computeOfferContentHash(offer);
  if (offer.contentHash !== recomputedDigest) {
    return {
      isValid: false,
      code: 'CONTENT_TAMPER_DETECTED',
      reason: 'CONTENT_TAMPER_DETECTED: Stored hash does not match recomputed content hash.',
      expectedDigest: offer.contentHash,
      actualDigest: recomputedDigest,
    };
  }

  if (expectedDigest && expectedDigest !== recomputedDigest) {
    return {
      isValid: false,
      code: 'CONTENT_TAMPER_DETECTED',
      reason: 'CONTENT_TAMPER_DETECTED: Provided digest does not match active offer content digest.',
      expectedDigest,
      actualDigest: recomputedDigest,
    };
  }

  return {
    isValid: true,
    code: 'OK',
    expectedDigest: offer.contentHash,
    actualDigest: recomputedDigest,
  };
}

export async function verify_offer_version(
  input: VerifyOfferVersionInput
): Promise<OfferVersionVerificationResult> {
  return verifyOfferVersion(input);
}

/**
 * Create or revise an offer version immutably.
 * If the current version is already OWNER_APPROVED, DISPATCHED, or CUSTOMER_ACCEPTED,
 * spawns a new DRAFT version and marks any prior non-accepted version as SUPERSEDED.
 */
export async function updateOrCreateOfferVersion(params: {
  business: Business;
  transaction: Transaction;
  offerVersions: OfferVersion[];
  auditEvents: AuditEvent[];
  payload: OfferRevisionPayload;
  actor?: AuditActor;
}): Promise<{
  transaction: Transaction;
  offer: OfferVersion;
  offerVersions: OfferVersion[];
  auditEvents: AuditEvent[];
  isNewVersion: boolean;
}> {
  const { business, transaction, payload, actor = 'OWNER' } = params;
  const offerVersions = params.offerVersions.map((o) => ({ ...o }));
  const currentIdx = offerVersions.findIndex((o) => o.id === transaction.currentOfferVersionId);
  const currentOffer = currentIdx >= 0 ? offerVersions[currentIdx] : undefined;

  const configuredVatRate = payload.vatRate ?? business.vatRate ?? 15;
  const configuredDepositPercentage =
    payload.depositPercentage ?? business.defaultDepositPercentage ?? 50;
  const configuredFinalTrigger =
    payload.finalPaymentTrigger ||
    business.defaultFinalPaymentTrigger ||
    'Final Deliverable Sign-off & Completion Handover';

  const financials = calculateFinancials(
    payload.lineItems,
    configuredVatRate,
    configuredDepositPercentage,
    business.currency || 'ZAR'
  );

  const nowIso = new Date().toISOString();
  const validityDays = payload.validityDays ?? 30;
  const validUntil = new Date(Date.now() + validityDays * 86400000).toISOString();

  let targetOffer: OfferVersion;
  let isNewVersion = false;
  let nextTx: Transaction = { ...transaction };
  let auditAction: string;
  let auditDetail: string;

  if (!currentOffer || currentOffer.status !== 'DRAFT') {
    const nextVersionNum = currentOffer ? currentOffer.versionNumber + 1 : 1;
    targetOffer = {
      id: `ov_${transaction.id}_v${nextVersionNum}`,
      transactionId: transaction.id,
      versionNumber: nextVersionNum,
      scopeSummary: payload.scopeSummary,
      deliverables: payload.deliverables,
      exclusions: payload.exclusions,
      changeRequestTerms: payload.changeRequestTerms,
      paymentTerms: payload.paymentTerms,
      lineItems: financials.lineItems,
      subtotalCents: financials.subtotalCents,
      vatRate: financials.vatRate,
      vatCents: financials.vatCents,
      totalCents: financials.totalCents,
      depositPercentage: financials.depositPercentage,
      depositCents: financials.depositCents,
      balanceCents: financials.balanceCents,
      currency: financials.currency,
      status: 'DRAFT',
      contentHash: '',
      finalPaymentTrigger: configuredFinalTrigger,
      validUntil,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    targetOffer.contentHash = await computeOfferContentHash(targetOffer);

    if (currentOffer && currentOffer.status !== 'CUSTOMER_ACCEPTED') {
      offerVersions[currentIdx] = {
        ...currentOffer,
        status: 'SUPERSEDED',
        supersededAt: nowIso,
      };
    }

    offerVersions.push(targetOffer);
    nextTx = {
      ...transaction,
      currentOfferVersionId: targetOffer.id,
      currentOfferVersionNumber: targetOffer.versionNumber,
      commercialStatus: 'OFFER_PENDING_APPROVAL',
      updatedAt: nowIso,
    };
    isNewVersion = true;
    auditAction = 'OFFER_VERSION_CREATED_DRAFT';
    auditDetail = `Offer version v${targetOffer.versionNumber} created in DRAFT (Deposit: ${targetOffer.depositPercentage}%, VAT: ${targetOffer.vatRate}%, Final Trigger: "${targetOffer.finalPaymentTrigger}"). Prior approval invalidated for revised scope.`;
  } else {
    targetOffer = {
      ...currentOffer,
      scopeSummary: payload.scopeSummary,
      deliverables: payload.deliverables,
      exclusions: payload.exclusions,
      changeRequestTerms: payload.changeRequestTerms,
      paymentTerms: payload.paymentTerms,
      lineItems: financials.lineItems,
      subtotalCents: financials.subtotalCents,
      vatRate: financials.vatRate,
      vatCents: financials.vatCents,
      totalCents: financials.totalCents,
      depositPercentage: financials.depositPercentage,
      depositCents: financials.depositCents,
      balanceCents: financials.balanceCents,
      finalPaymentTrigger: configuredFinalTrigger,
      validUntil,
      updatedAt: nowIso,
    };
    targetOffer.contentHash = await computeOfferContentHash(targetOffer);
    offerVersions[currentIdx] = targetOffer;
    nextTx = { ...transaction, updatedAt: nowIso };
    auditAction = 'OFFER_DRAFT_UPDATED';
    auditDetail = `Offer version v${targetOffer.versionNumber} draft modified. Subtotal: R${(financials.subtotalCents / 100).toFixed(2)}. Final Trigger: "${configuredFinalTrigger}".`;
  }

  const { events } = await appendAuditEvent(
    params.auditEvents,
    transaction.businessId,
    actor,
    auditAction,
    auditDetail,
    transaction.id
  );

  return {
    transaction: nextTx,
    offer: targetOffer,
    offerVersions,
    auditEvents: events,
    isNewVersion,
  };
}

export async function ownerApproveOfferVersion(params: {
  transaction: Transaction;
  offerVersions: OfferVersion[];
  offerVersionId: string;
  auditEvents: AuditEvent[];
}): Promise<{
  transaction: Transaction;
  offer: OfferVersion;
  offerVersions: OfferVersion[];
  auditEvents: AuditEvent[];
}> {
  const offerVersions = params.offerVersions.map((o) => ({ ...o }));
  const idx = offerVersions.findIndex((o) => o.id === params.offerVersionId);
  const offer = idx >= 0 ? offerVersions[idx] : undefined;

  const check = await verifyOfferVersion({
    offer,
    activeOfferVersionId: params.transaction.currentOfferVersionId,
    requireStatus: 'DRAFT',
  });
  if (!check.isValid || !offer) {
    throw new Error(check.reason || 'Offer approval validation failed.');
  }

  const nowIso = new Date().toISOString();
  const approved: OfferVersion = {
    ...offer,
    status: 'OWNER_APPROVED',
    ownerApprovedAt: nowIso,
    updatedAt: nowIso,
  };
  offerVersions[idx] = approved;

  const nextTx: Transaction = {
    ...params.transaction,
    commercialStatus: 'OFFER_PENDING_APPROVAL',
    updatedAt: nowIso,
  };

  const { events } = await appendAuditEvent(
    params.auditEvents,
    nextTx.businessId,
    'OWNER',
    'OFFER_VERSION_APPROVED',
    `Owner approved Offer v${approved.versionNumber} (Content hash: ${approved.contentHash}). Scope & financial terms locked.`,
    nextTx.id
  );

  return { transaction: nextTx, offer: approved, offerVersions, auditEvents: events };
}

export async function dispatchOfferVersion(params: {
  transaction: Transaction;
  customer: Customer;
  offerVersions: OfferVersion[];
  offerVersionId: string;
  messages: Message[];
  auditEvents: AuditEvent[];
  appUrl?: string;
}): Promise<{
  transaction: Transaction;
  offer: OfferVersion;
  offerVersions: OfferVersion[];
  messages: Message[];
  auditEvents: AuditEvent[];
}> {
  const offerVersions = params.offerVersions.map((o) => ({ ...o }));
  const idx = offerVersions.findIndex((o) => o.id === params.offerVersionId);
  const offer = idx >= 0 ? offerVersions[idx] : undefined;

  const check = await verifyOfferVersion({
    offer,
    activeOfferVersionId: params.transaction.currentOfferVersionId,
    requireStatus: 'OWNER_APPROVED',
  });
  if (!check.isValid || !offer) {
    throw new Error(check.reason || `Cannot dispatch offer in state ${offer?.status}. Must be OWNER_APPROVED.`);
  }

  const nowIso = new Date().toISOString();
  const dispatched: OfferVersion = {
    ...offer,
    status: 'DISPATCHED',
    dispatchedAt: nowIso,
    updatedAt: nowIso,
  };
  offerVersions[idx] = dispatched;

  const nextTx: Transaction = {
    ...params.transaction,
    commercialStatus: 'OFFER_DISPATCHED',
    updatedAt: nowIso,
  };

  const baseUrl = params.appUrl || (typeof window !== 'undefined' ? window.location.origin : '');
  const offerLink = `${baseUrl}/#customer-offer`;
  const copyableText = `Good day ${params.customer.name || 'Customer'},\n\nPlease review your formal proposal from Apex Energy (Offer v${dispatched.versionNumber}):\n${offerLink}\n\nTotal: R${(dispatched.totalCents / 100).toFixed(2)} (inc. ${dispatched.vatRate}% VAT). Required Deposit (${dispatched.depositPercentage}%): R${(dispatched.depositCents / 100).toFixed(2)}.\nValid Until: ${dispatched.validUntil ? dispatched.validUntil.split('T')[0] : '30 days'}.\n\nReply ACCEPT to proceed with the terms.`;

  const outbound: Message = {
    id: `msg_disp_${Date.now()}`,
    businessId: nextTx.businessId,
    providerMessageId: `manual_disp_${Date.now()}`,
    channel: 'MANUAL',
    direction: 'OUTBOUND',
    from: 'Apex Energy (Manual Dispatch)',
    to: `${params.customer.name} (${params.customer.phoneNumber})`,
    text: copyableText,
    isForwarded: false,
    matchedTransactionId: nextTx.id,
    matchingStatus: 'MATCHED',
    requiresVerification: false,
    deliveryStatus: 'NOT_CONNECTED',
    copyableText,
    actionLink: offerLink,
    timestamp: nowIso,
  };

  const { events } = await appendAuditEvent(
    params.auditEvents,
    nextTx.businessId,
    'OWNER',
    'OFFER_VERSION_DISPATCHED',
    `Dispatched Offer v${dispatched.versionNumber} for customer review. Manual dispatch mode active; queued pending message with copyable link.`,
    nextTx.id
  );

  return {
    transaction: nextTx,
    offer: dispatched,
    offerVersions,
    messages: [...params.messages, outbound],
    auditEvents: events,
  };
}

export async function customerAcceptOfferVersion(params: {
  business: Business;
  customer: Customer;
  transaction: Transaction;
  offerVersions: OfferVersion[];
  offerVersionId: string;
  acceptances: Acceptance[];
  obligations: PaymentObligation[];
  auditEvents: AuditEvent[];
  acceptedBy?: string;
  channel?: string;
  expectedDigest?: string;
}): Promise<{
  transaction: Transaction;
  offer: OfferVersion;
  offerVersions: OfferVersion[];
  acceptance: Acceptance;
  acceptances: Acceptance[];
  obligations: PaymentObligation[];
  auditEvents: AuditEvent[];
}> {
  const offerVersions = params.offerVersions.map((o) => ({ ...o }));
  const idx = offerVersions.findIndex((o) => o.id === params.offerVersionId);
  const offer = idx >= 0 ? offerVersions[idx] : undefined;

  const check = await verifyOfferVersion({
    offer,
    activeOfferVersionId: params.transaction.currentOfferVersionId,
    expectedDigest: params.expectedDigest,
    requireStatus: 'DISPATCHED',
  });
  if (!check.isValid || !offer) {
    throw new Error(check.reason || 'Offer acceptance validation failed.');
  }

  const nowIso = new Date().toISOString();
  const acceptor = params.acceptedBy || params.customer.name || 'Customer';
  const accepted: OfferVersion = {
    ...offer,
    status: 'CUSTOMER_ACCEPTED',
    acceptedAt: nowIso,
  };
  offerVersions[idx] = accepted;

  const nextTx: Transaction = {
    ...params.transaction,
    commercialStatus: 'OFFER_ACCEPTED',
    paymentStatus: 'DEPOSIT_REQUESTED',
    updatedAt: nowIso,
  };

  const acceptance: Acceptance = {
    id: `acc_${Date.now()}`,
    transactionId: nextTx.id,
    offerVersionId: accepted.id,
    offerVersionNumber: accepted.versionNumber,
    acceptedBy: acceptor,
    channel: params.channel || 'MANUAL_DISPATCH',
    acceptanceTimestamp: nowIso,
    explicitTermsDigest: `Customer ${acceptor} accepted terms of Offer v${accepted.versionNumber} (Content hash: ${accepted.contentHash}).`,
  };

  const finalTrigger =
    accepted.finalPaymentTrigger ||
    params.business.defaultFinalPaymentTrigger ||
    'Final Deliverable Sign-off & Completion Handover';

  const depositObligation: PaymentObligation = {
    id: `obl_dep_${nextTx.id}_v${accepted.versionNumber}`,
    transactionId: nextTx.id,
    offerVersionId: accepted.id,
    obligationType: 'DEPOSIT',
    title: `${accepted.depositPercentage}% Deposit for Offer v${accepted.versionNumber}`,
    amountCents: accepted.depositCents,
    currency: accepted.currency,
    status: 'UNPAID',
    paidAmountCents: 0,
    dueDate: new Date(Date.now() + 86400000 * 3).toISOString().split('T')[0],
    isPaymentRequestApprovedByOwner: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const balanceObligation: PaymentObligation = {
    id: `obl_bal_${nextTx.id}_v${accepted.versionNumber}`,
    transactionId: nextTx.id,
    offerVersionId: accepted.id,
    obligationType: 'FINAL_BALANCE',
    title: `Remaining Balance upon ${finalTrigger} for Offer v${accepted.versionNumber}`,
    amountCents: accepted.balanceCents,
    currency: accepted.currency,
    status: 'UNPAID',
    paidAmountCents: 0,
    dueDate: new Date(Date.now() + 86400000 * 14).toISOString().split('T')[0],
    isPaymentRequestApprovedByOwner: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const { events } = await appendAuditEvent(
    params.auditEvents,
    nextTx.businessId,
    'CUSTOMER',
    'OFFER_ACCEPTED_BY_CUSTOMER',
    `Customer ${acceptor} accepted Offer v${accepted.versionNumber}. Deposit obligation created for R${(accepted.depositCents / 100).toFixed(2)} (${accepted.depositPercentage}%). Final balance obligation created upon "${finalTrigger}". Requires owner approval before link dispatch.`,
    nextTx.id
  );

  return {
    transaction: nextTx,
    offer: accepted,
    offerVersions,
    acceptance,
    acceptances: [...params.acceptances, acceptance],
    obligations: [...params.obligations, depositObligation, balanceObligation],
    auditEvents: events,
  };
}

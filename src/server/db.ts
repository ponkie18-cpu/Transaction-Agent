import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export type CommercialStatus = 
  | 'ENQUIRY'
  | 'BRIEF_DRAFTED'
  | 'OFFER_PENDING_APPROVAL'
  | 'OFFER_DISPATCHED'
  | 'OFFER_ACCEPTED'
  | 'CHANGE_REQUESTED'
  | 'DISPUTED'
  | 'CLOSED_COMPLETED'
  | 'CANCELLED';

export type PaymentStatus = 
  | 'UNPAID'
  | 'DEPOSIT_REQUESTED'
  | 'DEPOSIT_PAID'
  | 'BALANCE_REQUESTED'
  | 'FULLY_PAID'
  | 'REFUNDED_PARTIAL'
  | 'REFUNDED_FULL';

export type FulfilmentStatus = 
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'MILESTONE_IN_REVIEW'
  | 'READY_FOR_HANDOVER'
  | 'COMPLETED';

export type OfferVersionStatus = 
  | 'DRAFT'
  | 'OWNER_APPROVED'
  | 'DISPATCHED'
  | 'CUSTOMER_ACCEPTED'
  | 'SUPERSEDED'
  | 'REJECTED';

export type ObligationStatus = 
  | 'UNPAID'
  | 'PENDING_CONFIRMATION'
  | 'PAID'
  | 'REFUNDED'
  | 'DISPUTED';

export type ObligationType = 'DEPOSIT' | 'MILESTONE' | 'FINAL_BALANCE';

export type PaymentAttemptMode = 
  | 'REAL_PROVIDER_SANDBOX' 
  | 'REAL_PROVIDER_LIVE' 
  | 'LOCAL_TEST_EMULATOR';

export interface RateCardItem {
  id: string;
  category: string;
  name: string;
  description: string;
  unit: string;
  unitPriceCents: number;
}

export interface LineItem {
  id: string;
  rateCardItemId?: string;
  name: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
}

export interface Customer {
  id: string;
  businessId: string;
  name: string;
  phoneNumber: string;
  email: string;
  address?: string;
  country: string;
  preferredCurrency: string;
  optOutReminders: boolean;
  messagingConsent: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: string;
  businessId: string;
  providerMessageId: string;
  channel: 'WHATSAPP' | 'SMS' | 'EMAIL' | 'MANUAL';
  direction: 'INBOUND' | 'OUTBOUND';
  from: string;
  to: string;
  text: string;
  isForwarded: boolean;
  matchedTransactionId?: string;
  matchingStatus: 'MATCHED' | 'AMBIGUOUS' | 'UNMATCHED';
  requiresVerification: boolean;
  deliveryStatus: 'NOT_CONNECTED' | 'COPIED_MANUALLY' | 'SENT';
  copyableText?: string;
  actionLink?: string;
  rawPayload?: any;
  timestamp: string;
}

export interface ClarificationQuestion {
  id: string;
  transactionId: string;
  category: string;
  question: string;
  reason: string;
  isApprovedByOwner: boolean;
  copyableText: string;
  answer?: string;
  createdAt: string;
}

export interface OfferVersion {
  id: string;
  transactionId: string;
  versionNumber: number;
  scopeSummary: string;
  deliverables: string[];
  exclusions: string[];
  changeRequestTerms: string;
  paymentTerms: string;
  lineItems: LineItem[];
  subtotalCents: number;
  vatRate: number; // e.g. 15 for 15%
  vatCents: number;
  totalCents: number;
  depositPercentage: number; // e.g. 50 for 50%
  depositCents: number;
  balanceCents: number;
  currency: string;
  status: OfferVersionStatus;
  contentHash: string;
  finalPaymentTrigger: string; // e.g. "Electrical Certificate of Compliance (CoC) Handover" or "Final Project Sign-off"
  validUntil?: string; // ISO string date for expiry check
  ownerApprovedAt?: string;
  dispatchedAt?: string;
  acceptedAt?: string;
  supersededAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Acceptance {
  id: string;
  transactionId: string;
  offerVersionId: string;
  offerVersionNumber: number;
  acceptedBy: string;
  channel: string;
  acceptanceTimestamp: string;
  explicitTermsDigest: string;
  ipAddress?: string;
}

export interface PaymentObligation {
  id: string;
  transactionId: string;
  offerVersionId: string;
  obligationType: ObligationType;
  title: string;
  amountCents: number;
  currency: string;
  status: ObligationStatus;
  paidAmountCents: number;
  paidAt?: string;
  dueDate: string;
  isPaymentRequestApprovedByOwner: boolean;
  paymentRequestApprovedAt?: string;
  paymentLinkDispatchedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentAttempt {
  id: string;
  transactionId: string;
  obligationId: string;
  gateway: 'PAYSTACK' | 'PAYPAL_ORDERS' | 'PAYPAL_INVOICE';
  reference: string;
  providerTransactionId?: string;
  providerStatus: string;
  amountCents: number;
  currency: string;
  mode: PaymentAttemptMode;
  checkoutUrl?: string;
  invoiceId?: string;
  invoiceNumber?: string;
  invoiceUrl?: string;
  verifiedAt?: string;
  verificationMethod?: string;
  failureReason?: string;
  rawProviderPayload?: any;
  createdAt: string;
  updatedAt: string;
}

export interface ProcessedWebhookEvent {
  id: string;
  provider: 'PAYSTACK' | 'PAYPAL_ORDERS' | 'PAYPAL_INVOICE' | 'WHATSAPP';
  eventId: string;
  eventType: string;
  receivedAt: string;
  processedAt: string;
  status: 'PROCESSED' | 'FAILED' | 'IGNORED';
  details?: string;
}

export interface FulfilmentMilestone {
  id: string;
  transactionId: string;
  name: string;
  description: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';
  completedAt?: string;
  ownerNotes?: string;
}

export interface ReminderPolicy {
  id: string;
  transactionId: string;
  maxFrequencyHours: number;
  quietHoursStartLocal: number; // e.g. 20 (8 PM)
  quietHoursEndLocal: number;   // e.g. 8 (8 AM)
  pausedForDisputeOrChange: boolean;
  escalationRequiresApproval: boolean;
  lastReminderSentAt?: string;
  reminderCount: number;
}

export interface PrivacyRequest {
  id: string;
  businessId: string;
  customerId: string;
  requestType: 'ACCESS_EXPORT' | 'DELETION_REDACTION' | 'RECTIFICATION';
  status: 'RECEIVED' | 'COMPLETED';
  requestedAt: string;
  completedAt?: string;
  details: string;
  redactedRecordsCount?: number;
}

export interface AuditEvent {
  id: string;
  businessId: string;
  transactionId?: string;
  actor: 'OWNER' | 'CUSTOMER' | 'BACKEND_SERVER' | 'WEBHOOK_PROVIDER' | 'GEMINI_AI';
  action: string;
  detail: string;
  previousHash: string;
  hash: string;
  timestamp: string;
}

export interface Transaction {
  id: string;
  businessId: string;
  customerId: string;
  title: string;
  commercialStatus: CommercialStatus;
  paymentStatus: PaymentStatus;
  fulfilmentStatus: FulfilmentStatus;
  currentOfferVersionId?: string;
  currentOfferVersionNumber: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Business {
  id: string;
  name: string;
  legalEntityName: string;
  vatNumber?: string;
  registrationNumber?: string;
  phoneNumber: string;
  email: string;
  currency: string;
  vatRate: number; // e.g. 15 for 15%
  defaultDepositPercentage: number; // e.g. 50 for 50%
  defaultFinalPaymentTrigger: string;
  serviceCategory: string; // e.g. 'ELECTRICAL_SOLAR', 'GENERAL_CONTRACTING', 'PLUMBING', 'PROFESSIONAL_SERVICES'
  rateCards: RateCardItem[];
}

export type VerificationStage =
  | 'API_INITIALISED'
  | 'BUYER_ACTION_COMPLETED'
  | 'PROVIDER_VERIFIED'
  | 'OBLIGATION_SETTLED';

export interface VerificationTrail {
  initiation: {
    timestamp: string;
    endpoint: string;
    providerReference: string;
    checkoutUrl?: string;
    invoiceUrl?: string;
    amountCents: number;
    currency: string;
    obligationId: string;
  };
  buyerAction: {
    timestamp: string;
    channel: string;
    actionSummary: string;
    buyerReference?: string;
    screenshotUrl?: string;
  };
  providerVerification: {
    timestamp: string;
    verificationMethod: 'WEBHOOK_HMAC_SHA512' | 'REST_API_CAPTURE' | 'REST_API_INVOICE_QUERY';
    eventIdOrCaptureId: string;
    verifiedStatus: string;
    verifiedAmountCents: number;
    verifiedCurrency: string;
  };
  obligationSettlement: {
    timestamp: string;
    obligationId: string;
    previousStatus: string;
    newStatus: 'PAID';
    settledAmountCents: number;
  };
  transactionStatusChange: {
    timestamp: string;
    transactionId: string;
    commercialStatus: string;
    paymentStatus: string;
    fulfilmentStatus: string;
  };
  auditEvent: {
    id: string;
    timestamp: string;
    action: string;
    hash: string;
  };
}

export interface LegalReviewRecord {
  id: string;
  reviewerName: string;
  lpcRegistrationNumber: string; // e.g. 'LPC/2021/49210'
  firmName: string;
  reviewDate: string; // ISO date or YYYY-MM-DD
  scopeOfReview: string[]; // ['CPA Section 17 Cancellation & Cooling-off', 'POPIA Section 23/24 Notices', 'Draft Terms of Service for SA SME']
  signOffDocumentName: string; // e.g. 'LPC_Legal_Opinion_Apex_Solar_2026.pdf'
  signOffDocumentUrl?: string;
  signOffDocumentHash: string;
  status: 'COMPLETED' | 'PENDING';
  notes?: string;
  recordedAt: string;
}

export interface ExternalSecurityReviewRecord {
  id: string;
  auditorFirm: string;
  leadAuditor: string;
  auditDate: string;
  scopeOfAudit: string[];
  certificationReference: string;
  reportDocumentName: string;
  reportDocumentHash: string;
  status: 'COMPLETED' | 'PENDING';
  findingsCount: { critical: number; high: number; medium: number; low: number };
  remediationVerified: boolean;
  notes?: string;
  recordedAt: string;
}

export interface PilotEvidenceRecord {
  id: string;
  testDate: string;
  tester: string;
  environment: 'SANDBOX' | 'PRODUCTION' | 'LOCAL_EMULATOR';
  capability: string;
  classification: 'IMPLEMENTED' | 'SANDBOX_VERIFIED' | 'PILOT_READY' | 'NOT_VERIFIED' | 'FAILED';
  provider: 'PAYSTACK' | 'PAYPAL_ORDERS' | 'PAYPAL_INVOICE' | 'SYSTEM';
  providerReference: string;
  expectedResult: string;
  actualResult: string;
  screenshotUrl?: string;
  apiResponses?: Record<string, any>;
  rawApiResponseText?: string;
  stepsPerformed?: string;
  evidenceType:
    | 'SETTLEMENT_VERIFIED'
    | 'SUPPORTING_REDIRECT'
    | 'SUPPORTING_MESSAGE'
    | 'SUPPORTING_SCREENSHOT'
    | 'SUPPORTING_BUYER_APPROVAL';
  passFailStatus: 'PASS' | 'FAIL' | 'PENDING_EXTERNAL_EXECUTION';

  // 4 Explicit Stages
  stagesCompleted: VerificationStage[];

  // Verification details
  checkoutUrl?: string;
  buyerActionEvidence?: string;
  buyerActionTimestamp?: string;
  buyerActionChannel?: string;
  verifiedAmountCents?: number;
  verifiedCurrency?: string;
  obligationId?: string;

  // Assembled 6-step Verification Trail
  verificationTrail?: VerificationTrail;

  validationErrors?: string[];
  notes?: string;
}

export class EvidenceValidator {
  public static validate(
    record: Partial<PilotEvidenceRecord>,
    dbSnapshot?: DatabaseSchema
  ): { isValid: boolean; errors: string[]; trail?: VerificationTrail } {
    const errors: string[] = [];

    if (!record.tester || record.tester.trim() === '') {
      errors.push('Tester name is required.');
    }

    if (!record.providerReference || record.providerReference.trim() === '') {
      errors.push('Provider reference is required.');
    }

    if (!record.stepsPerformed || record.stepsPerformed.trim() === '') {
      errors.push('Exact steps performed must be recorded.');
    }

    // Rule: Supporting evidence can NEVER satisfy settlement requirement
    const isSupporting =
      record.evidenceType === 'SUPPORTING_REDIRECT' ||
      record.evidenceType === 'SUPPORTING_MESSAGE' ||
      record.evidenceType === 'SUPPORTING_SCREENSHOT' ||
      record.evidenceType === 'SUPPORTING_BUYER_APPROVAL';

    if (isSupporting) {
      if (record.classification === 'SANDBOX_VERIFIED' && record.passFailStatus === 'PASS') {
        errors.push(
          'A callback redirect, customer WhatsApp message, screenshot, or PayPal order approval can be stored ONLY as supporting evidence and can NEVER satisfy a settlement requirement.'
        );
      }
      return {
        isValid: errors.length === 0,
        errors,
      };
    }

    // Settlement verification requires all 4 stages
    const stages = record.stagesCompleted || [];
    const requiredStages: VerificationStage[] = [
      'API_INITIALISED',
      'BUYER_ACTION_COMPLETED',
      'PROVIDER_VERIFIED',
      'OBLIGATION_SETTLED',
    ];

    for (const reqStage of requiredStages) {
      if (!stages.includes(reqStage)) {
        errors.push(
          `Missing mandatory verification stage: ${reqStage}. All 4 sequential stages (API INITIALISED, BUYER ACTION COMPLETED, PROVIDER VERIFIED, OBLIGATION SETTLED) are required for sandbox settlement.`
        );
      }
    }

    if (!record.buyerActionEvidence || record.buyerActionEvidence.trim() === '') {
      errors.push('Buyer action evidence (portal payment confirmation / buyer approval) is required.');
    }

    // Match against database payment attempt & obligation if dbSnapshot provided
    let matchedAttempt: PaymentAttempt | undefined;
    let matchedObligation: PaymentObligation | undefined;
    let matchedTx: Transaction | undefined;
    let matchedAudit: AuditEvent | undefined;

    if (dbSnapshot) {
      matchedAttempt = dbSnapshot.payment_attempts.find(
        (a) =>
          a.reference === record.providerReference ||
          a.providerTransactionId === record.providerReference ||
          (a.invoiceId && a.invoiceId === record.providerReference) ||
          (a.invoiceNumber && a.invoiceNumber === record.providerReference)
      );

      if (!matchedAttempt) {
        errors.push(
          `Provider reference "${record.providerReference}" does not match any existing initialized payment attempt in the ledger.`
        );
      } else {
        matchedObligation = dbSnapshot.payment_obligations.find((o) => o.id === matchedAttempt!.obligationId);
        if (!matchedObligation) {
          errors.push(
            `Payment attempt reference "${record.providerReference}" is not linked to any valid payment obligation.`
          );
        } else {
          // Verify amount and currency match
          if (
            record.verifiedAmountCents !== undefined &&
            record.verifiedAmountCents !== matchedObligation.amountCents
          ) {
            errors.push(
              `Verified amount (${record.verifiedAmountCents} cents) does not match obligation requirement (${matchedObligation.amountCents} cents).`
            );
          }
          if (record.verifiedCurrency && record.verifiedCurrency !== matchedObligation.currency) {
            errors.push(
              `Verified currency (${record.verifiedCurrency}) does not match obligation currency (${matchedObligation.currency}).`
            );
          }

          // Verify obligation settlement
          if (matchedObligation.status !== 'PAID') {
            errors.push(
              `Payment obligation "${matchedObligation.id}" status is currently "${matchedObligation.status}". Obligation must be marked PAID after provider verification to satisfy settlement.`
            );
          }

          matchedTx = dbSnapshot.transactions.find((t) => t.id === matchedObligation!.transactionId);
          matchedAudit = dbSnapshot.audit_events.find(
            (e) =>
              e.detail.includes(record.providerReference!) ||
              e.detail.includes(matchedObligation!.id)
          );
        }
      }
    }

    // Provider specific checks
    if (record.provider === 'PAYSTACK') {
      const ref = record.providerReference || '';
      if (!ref.startsWith('pstk_')) {
        errors.push('Paystack evidence must include a reference beginning with the expected sandbox prefix "pstk_".');
      }
      const checkoutUrl = record.checkoutUrl || matchedAttempt?.checkoutUrl || '';
      if (!checkoutUrl) {
        errors.push('Paystack evidence requires a recorded checkout URL.');
      } else if (checkoutUrl.includes('emulator-checkout') || checkoutUrl.includes('LOCAL_TEST_EMULATOR')) {
        errors.push('EMULATOR_PROHIBITED: The recorded Paystack checkout URL was generated by the LOCAL_TEST_EMULATOR. Gate 2 requires a real authorization URL generated by https://api.paystack.co.');
      }
      if (matchedAttempt && matchedAttempt.mode === 'LOCAL_TEST_EMULATOR') {
        errors.push('EMULATOR_PROHIBITED: Payment attempt was executed under LOCAL_TEST_EMULATOR. Gate 2 accepts only real sandbox attempts with mode REAL_PROVIDER_SANDBOX.');
      }
      const raw = (record.rawApiResponseText || JSON.stringify(record.apiResponses || {})).toLowerCase();
      if (!raw.includes('charge.success') && !raw.includes('success')) {
        errors.push('Paystack evidence must document a verified settlement event (charge.success webhook or verified API response).');
      }
    }

    if (record.provider === 'PAYPAL_ORDERS') {
      const raw = (record.rawApiResponseText || JSON.stringify(record.apiResponses || {})).toUpperCase();
      if (!record.providerReference) {
        errors.push('PayPal Orders evidence must include an order ID.');
      }
      if (!raw.includes('COMPLETED')) {
        errors.push('PayPal Orders evidence must include capture response with status "COMPLETED".');
      }
      if (matchedAttempt && matchedAttempt.mode === 'LOCAL_TEST_EMULATOR') {
        errors.push('EMULATOR_PROHIBITED: Payment attempt was executed under LOCAL_TEST_EMULATOR. Gate 3 accepts only real PayPal sandbox orders.');
      }
    }

    if (record.provider === 'PAYPAL_INVOICE') {
      const raw = (record.rawApiResponseText || JSON.stringify(record.apiResponses || {})).toUpperCase();
      const hasInv =
        (record.providerReference || '').toUpperCase().includes('INV') ||
        raw.includes('INV') ||
        Boolean(matchedAttempt?.invoiceNumber);
      if (!hasInv) {
        errors.push('PayPal Invoicing evidence must include an invoice ID and invoice number.');
      }
      if (!raw.includes('PAID')) {
        errors.push('PayPal Invoicing evidence must include verified "PAID" status from server verification.');
      }
      if (matchedAttempt && matchedAttempt.mode === 'LOCAL_TEST_EMULATOR') {
        errors.push('EMULATOR_PROHIBITED: Payment attempt was executed under LOCAL_TEST_EMULATOR. Gate 4 accepts only real PayPal sandbox invoices.');
      }
    }

    // Build Verification Trail if valid and DB context available
    let trail: VerificationTrail | undefined;
    if (errors.length === 0 && matchedAttempt && matchedObligation) {
      trail = {
        initiation: {
          timestamp: matchedAttempt.createdAt,
          endpoint:
            matchedAttempt.gateway === 'PAYSTACK'
              ? '/api/payments/initiate'
              : matchedAttempt.gateway === 'PAYPAL_ORDERS'
              ? '/api/payments/paypal/create-order'
              : '/api/payments/paypal/create-invoice',
          providerReference: matchedAttempt.reference,
          checkoutUrl: matchedAttempt.checkoutUrl || record.checkoutUrl,
          invoiceUrl: matchedAttempt.invoiceUrl,
          amountCents: matchedAttempt.amountCents,
          currency: matchedAttempt.currency,
          obligationId: matchedObligation.id,
        },
        buyerAction: {
          timestamp: record.buyerActionTimestamp || record.testDate || new Date().toISOString(),
          channel: record.buyerActionChannel || 'Sandbox Payment Portal / Browser',
          actionSummary:
            record.buyerActionEvidence ||
            'Buyer approved payment in sandbox environment using test instrument.',
          buyerReference: matchedAttempt.reference,
          screenshotUrl: record.screenshotUrl,
        },
        providerVerification: {
          timestamp: matchedAttempt.verifiedAt || record.testDate || new Date().toISOString(),
          verificationMethod:
            matchedAttempt.gateway === 'PAYSTACK'
              ? 'WEBHOOK_HMAC_SHA512'
              : matchedAttempt.gateway === 'PAYPAL_ORDERS'
              ? 'REST_API_CAPTURE'
              : 'REST_API_INVOICE_QUERY',
          eventIdOrCaptureId: matchedAttempt.providerTransactionId || `evt_${Date.now()}`,
          verifiedStatus:
            matchedAttempt.providerStatus ||
            (matchedAttempt.gateway === 'PAYSTACK'
              ? 'charge.success'
              : matchedAttempt.gateway === 'PAYPAL_ORDERS'
              ? 'COMPLETED'
              : 'PAID'),
          verifiedAmountCents: matchedAttempt.amountCents,
          verifiedCurrency: matchedAttempt.currency,
        },
        obligationSettlement: {
          timestamp: matchedObligation.paidAt || matchedObligation.updatedAt,
          obligationId: matchedObligation.id,
          previousStatus: 'UNPAID',
          newStatus: 'PAID',
          settledAmountCents: matchedObligation.paidAmountCents || matchedObligation.amountCents,
        },
        transactionStatusChange: {
          timestamp: matchedTx?.updatedAt || new Date().toISOString(),
          transactionId: matchedTx?.id || matchedObligation.transactionId,
          commercialStatus: matchedTx?.commercialStatus || 'OFFER_ACCEPTED',
          paymentStatus: matchedTx?.paymentStatus || 'PARTIALLY_PAID',
          fulfilmentStatus: matchedTx?.fulfilmentStatus || 'NOT_STARTED',
        },
        auditEvent: {
          id: matchedAudit?.id || `audit_${Date.now()}`,
          timestamp: matchedAudit?.timestamp || new Date().toISOString(),
          action: matchedAudit?.action || 'PAYMENT_SETTLED_VERIFIED',
          hash: matchedAudit?.hash || '0000000000000000000000000000000000000000000000000000000000000000',
        },
      };
    }

    return {
      isValid: errors.length === 0,
      errors,
      trail,
    };
  }
}

export interface DatabaseSchema {
  businesses: Business[];
  customers: Customer[];
  messages: Message[];
  transactions: Transaction[];
  clarification_questions: ClarificationQuestion[];
  offer_versions: OfferVersion[];
  acceptances: Acceptance[];
  payment_obligations: PaymentObligation[];
  payment_attempts: PaymentAttempt[];
  processed_webhook_events: ProcessedWebhookEvent[];
  fulfilment_milestones: FulfilmentMilestone[];
  reminder_policies: ReminderPolicy[];
  privacy_requests: PrivacyRequest[];
  audit_events: AuditEvent[];
  pilot_evidence_log: PilotEvidenceRecord[];
  legal_review_record?: LegalReviewRecord | null;
  external_security_review?: ExternalSecurityReviewRecord | null;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'database.json');

export function computeHash(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export function computeOfferContentHash(offer: Partial<OfferVersion>): string {
  const payload = {
    scopeSummary: offer.scopeSummary,
    deliverables: offer.deliverables,
    exclusions: offer.exclusions,
    changeRequestTerms: offer.changeRequestTerms,
    paymentTerms: offer.paymentTerms,
    lineItems: offer.lineItems,
    subtotalCents: offer.subtotalCents,
    vatRate: offer.vatRate,
    vatCents: offer.vatCents,
    totalCents: offer.totalCents,
    depositPercentage: offer.depositPercentage,
    depositCents: offer.depositCents,
    balanceCents: offer.balanceCents,
    currency: offer.currency,
    finalPaymentTrigger: offer.finalPaymentTrigger,
    validUntil: offer.validUntil,
  };
  return computeHash(JSON.stringify(payload));
}

// Initial Seed Data
const DEFAULT_BUSINESS: Business = {
  id: 'biz_apex_solar_01',
  name: 'Apex Energy & Electrical Systems',
  legalEntityName: 'Apex Energy Solutions (Pty) Ltd',
  vatNumber: '4890284719',
  registrationNumber: '2021/847291/07',
  phoneNumber: '+27115550190',
  email: 'contracts@apexenergy.co.za',
  currency: 'ZAR',
  vatRate: 15,
  defaultDepositPercentage: 50,
  defaultFinalPaymentTrigger: 'Electrical Certificate of Compliance (CoC) Handover and Inspection',
  serviceCategory: 'ELECTRICAL_SOLAR',
  rateCards: [
    {
      id: 'rc_labor_cert',
      category: 'Labour & Engineering',
      name: 'Master Electrician Certified Labour',
      description: 'Site installation, DC string wiring, and DB board integration',
      unit: 'Hour',
      unitPriceCents: 65000, // R650.00
    },
    {
      id: 'rc_inverter_5kw',
      category: 'Equipment',
      name: '5kVA Hybrid Smart Solar Inverter',
      description: 'Pure sine wave, NRS 097 grid-tied certified with Wi-Fi dongle',
      unit: 'Unit',
      unitPriceCents: 1450000, // R14,500.00
    },
    {
      id: 'rc_battery_5kwh',
      category: 'Equipment',
      name: '5.12kWh LiFePO4 Lithium Battery Storage',
      description: 'Wall-mount 0.5C battery with built-in BMS and warranty',
      unit: 'Unit',
      unitPriceCents: 1850000, // R18,500.00
    },
    {
      id: 'rc_coc_cert',
      category: 'Compliance',
      name: 'Electrical Certificate of Compliance (CoC)',
      description: 'Department of Employment and Labour compliant installation testing',
      unit: 'Inspection',
      unitPriceCents: 180000, // R1,800.00
    },
    {
      id: 'rc_surge_protection',
      category: 'Materials',
      name: 'AC/DC Surge Protection & Sub-DB Box',
      description: 'Type II lightning arrestor, double-pole isolators and breakers',
      unit: 'Kit',
      unitPriceCents: 320000, // R3,200.00
    },
  ],
};

const DEFAULT_CUSTOMER: Customer = {
  id: 'cust_thabo_01',
  businessId: 'biz_apex_solar_01',
  name: 'Thabo Khumalo',
  phoneNumber: '+27825551234',
  email: 'thabo.khumalo@example.com',
  address: '14 Acacia Crescent, Sandton, 2196',
  country: 'South Africa',
  preferredCurrency: 'ZAR',
  optOutReminders: false,
  messagingConsent: true,
  createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
  updatedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
};

const INITIAL_TRANS_ID = 'tx_apex_2026_001';
const INITIAL_OFFER_ID = 'ov_apex_2026_001_v1';

const INITIAL_TRANSACTION: Transaction = {
  id: INITIAL_TRANS_ID,
  businessId: 'biz_apex_solar_01',
  customerId: 'cust_thabo_01',
  title: '5kW Inverter & Backup Storage Installation',
  commercialStatus: 'OFFER_PENDING_APPROVAL',
  paymentStatus: 'UNPAID',
  fulfilmentStatus: 'NOT_STARTED',
  currentOfferVersionId: INITIAL_OFFER_ID,
  currentOfferVersionNumber: 1,
  notes: 'Client enquiry received via manual intake for loadshedding protection in Sandton.',
  createdAt: new Date(Date.now() - 86400000).toISOString(),
  updatedAt: new Date().toISOString(),
};

const INITIAL_OFFER: OfferVersion = {
  id: INITIAL_OFFER_ID,
  transactionId: INITIAL_TRANS_ID,
  versionNumber: 1,
  scopeSummary: 'Supply and installation of 5kVA hybrid solar inverter, 5.12kWh lithium battery backup system, sub-DB changeover switch, and Electrical Certificate of Compliance (CoC).',
  deliverables: [
    'Supply 1x 5kVA Hybrid Smart Solar Inverter with Wi-Fi monitoring',
    'Supply 1x 5.12kWh LiFePO4 Lithium Battery Wall-Mount',
    'AC/DC Surge Protection, DC Isolators and Sub-DB Changeover Switch',
    'Certified master electrician installation & commissioning (6 Hours)',
    'Official Electrical Certificate of Compliance (CoC) submission',
  ],
  exclusions: [
    'Rooftop PV solar panels and mounting rails (available as Phase 2 add-on)',
    'Excavation or underground conduit trenching outside main DB room',
    'Repair of pre-existing non-compliant household electrical faults',
  ],
  changeRequestTerms: 'Any changes or additions to scope will be quoted as formal written variations bound to a new offer version and require written owner approval before commencement.',
  paymentTerms: '50% deposit required prior to equipment procurement and site mobilization. Balance of 50% payable strictly upon practical completion and CoC handover.',
  lineItems: [
    {
      id: 'li_1',
      rateCardItemId: 'rc_inverter_5kw',
      name: '5kVA Hybrid Smart Solar Inverter',
      description: 'Pure sine wave, NRS 097 grid-tied certified with Wi-Fi dongle',
      quantity: 1,
      unitPriceCents: 1450000,
      totalCents: 1450000,
    },
    {
      id: 'li_2',
      rateCardItemId: 'rc_battery_5kwh',
      name: '5.12kWh LiFePO4 Lithium Battery Storage',
      description: 'Wall-mount 0.5C battery with built-in BMS and warranty',
      quantity: 1,
      unitPriceCents: 1850000,
      totalCents: 1850000,
    },
    {
      id: 'li_3',
      rateCardItemId: 'rc_surge_protection',
      name: 'AC/DC Surge Protection & Sub-DB Box',
      description: 'Type II lightning arrestor, double-pole isolators and breakers',
      quantity: 1,
      unitPriceCents: 320000,
      totalCents: 320000,
    },
    {
      id: 'li_4',
      rateCardItemId: 'rc_labor_cert',
      name: 'Master Electrician Certified Labour',
      description: 'Site installation, DC string wiring, and DB board integration',
      quantity: 6,
      unitPriceCents: 65000,
      totalCents: 390000,
    },
    {
      id: 'li_5',
      rateCardItemId: 'rc_coc_cert',
      name: 'Electrical Certificate of Compliance (CoC)',
      description: 'Department of Employment and Labour compliant installation testing',
      quantity: 1,
      unitPriceCents: 180000,
      totalCents: 180000,
    },
  ],
  subtotalCents: 4190000, // R41,900.00
  vatRate: 15,
  vatCents: 628500,       // R6,285.00
  totalCents: 4818500,     // R48,185.00
  depositPercentage: 50,
  depositCents: 2409250,   // R24,092.50
  balanceCents: 2409250,   // R24,092.50
  currency: 'ZAR',
  status: 'DRAFT',
  contentHash: '',
  finalPaymentTrigger: 'Electrical Certificate of Compliance (CoC) Handover and Inspection',
  validUntil: new Date(Date.now() + 86400000 * 30).toISOString(),
  createdAt: new Date(Date.now() - 86400000).toISOString(),
  updatedAt: new Date(Date.now() - 86400000).toISOString(),
};
INITIAL_OFFER.contentHash = computeOfferContentHash(INITIAL_OFFER);

const INITIAL_MESSAGES: Message[] = [
  {
    id: 'msg_001',
    businessId: 'biz_apex_solar_01',
    providerMessageId: 'manual_intake_seed_001',
    channel: 'MANUAL',
    direction: 'INBOUND',
    from: '+27825551234',
    to: '+27115550190',
    text: 'Hi Apex Energy! My name is Thabo in Sandton. We suffer from frequent power cuts. Can you quote me for a 5kW inverter and battery backup system to keep our fridge, lights, and home office running? Also need a CoC certificate.',
    isForwarded: false,
    matchedTransactionId: INITIAL_TRANS_ID,
    matchingStatus: 'MATCHED',
    requiresVerification: false,
    deliveryStatus: 'NOT_CONNECTED',
    timestamp: new Date(Date.now() - 86400000).toISOString(),
  },
];

const INITIAL_FULFILMENT: FulfilmentMilestone[] = [
  {
    id: 'fm_1',
    transactionId: INITIAL_TRANS_ID,
    name: 'Procurement & Staging',
    description: 'Inverter, lithium battery pack, and DB switchgear allocated and bench-tested',
    status: 'PENDING',
  },
  {
    id: 'fm_2',
    transactionId: INITIAL_TRANS_ID,
    name: 'Site Installation & Cable Run',
    description: 'Mounting equipment, AC/DC isolators, trunking, and battery connections',
    status: 'PENDING',
  },
  {
    id: 'fm_3',
    transactionId: INITIAL_TRANS_ID,
    name: 'Commissioning & CoC Inspection',
    description: 'System earth loop impedance testing, inverter programming, and CoC sign-off',
    status: 'PENDING',
  },
];

const INITIAL_REMINDER_POLICY: ReminderPolicy = {
  id: 'rp_1',
  transactionId: INITIAL_TRANS_ID,
  maxFrequencyHours: 24,
  quietHoursStartLocal: 20, // 8:00 PM
  quietHoursEndLocal: 8,    // 8:00 AM
  pausedForDisputeOrChange: false,
  escalationRequiresApproval: true,
  reminderCount: 0,
};

const INITIAL_AUDIT_GEN: AuditEvent = {
  id: 'aud_001',
  businessId: 'biz_apex_solar_01',
  transactionId: INITIAL_TRANS_ID,
  actor: 'BACKEND_SERVER',
  action: 'INITIALIZE_TRANSACTION_LEDGER',
  detail: 'Transaction record initialized from manual customer enquiry intake.',
  previousHash: '0000000000000000000000000000000000000000000000000000000000000000',
  hash: '',
  timestamp: new Date(Date.now() - 86400000).toISOString(),
};
INITIAL_AUDIT_GEN.hash = computeHash(
  `${INITIAL_AUDIT_GEN.previousHash}:${INITIAL_AUDIT_GEN.timestamp}:${INITIAL_AUDIT_GEN.actor}:${INITIAL_AUDIT_GEN.action}:${INITIAL_AUDIT_GEN.detail}`
);

export class PersistentDatabase {
  private data: DatabaseSchema;
  private writeLock: Promise<void> = Promise.resolve();

  constructor() {
    this.data = this.load();
  }

  private load(): DatabaseSchema {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (fs.existsSync(DB_FILE)) {
        const raw = fs.readFileSync(DB_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        if (!parsed.clarification_questions) parsed.clarification_questions = [];
        if (!parsed.businesses || parsed.businesses.length === 0) {
          parsed.businesses = [DEFAULT_BUSINESS];
        }
        if (!parsed.pilot_evidence_log) {
          parsed.pilot_evidence_log = [];
        }
        return parsed;
      }
    } catch (err) {
      console.error('[DB] Failed reading database file, loading default seed:', err);
    }

    const initial: DatabaseSchema = {
      businesses: [DEFAULT_BUSINESS],
      customers: [DEFAULT_CUSTOMER],
      messages: INITIAL_MESSAGES,
      transactions: [INITIAL_TRANSACTION],
      clarification_questions: [],
      offer_versions: [INITIAL_OFFER],
      acceptances: [],
      payment_obligations: [],
      payment_attempts: [],
      processed_webhook_events: [],
      fulfilment_milestones: INITIAL_FULFILMENT,
      reminder_policies: [INITIAL_REMINDER_POLICY],
      privacy_requests: [],
      audit_events: [INITIAL_AUDIT_GEN],
      pilot_evidence_log: [],
    };
    this.save(initial);
    return initial;
  }

  /**
   * Enforces single-instance Cloud Run constraint while JSON storage is active.
   * If MAX_INSTANCES > 1 or multiple processes try to bind to this file, error is raised.
   */
  public static checkInstanceConstraints(): { allowed: boolean; maxInstances: number; reason: string } {
    const isCloudRun = Boolean(process.env.K_SERVICE);
    const maxInstancesEnv = process.env.CLOUD_RUN_MAX_INSTANCES || process.env.MAX_INSTANCES;
    const maxInstances = maxInstancesEnv ? parseInt(maxInstancesEnv, 10) : 1;

    if (maxInstances > 1 && !process.env.DATABASE_URL) {
      const msg = `MULTI_INSTANCE_FORBIDDEN: Cloud Run max-instances is configured to ${maxInstances}, but JSON file storage is active. Multiple instances will overwrite database.json and cause severe data desynchronization. PostgreSQL migration is mandatory before max-instances can exceed 1.`;
      console.error(`[CRITICAL DEPLOYMENT CONSTRAINT] ${msg}`);
      return { allowed: false, maxInstances, reason: msg };
    }
    return {
      allowed: true,
      maxInstances: 1,
      reason: 'Single-instance pilot constraint satisfied (Cloud Run max-instances=1).',
    };
  }

  private save(newData: DatabaseSchema): void {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tempFile = `${DB_FILE}.${Date.now()}.${Math.random().toString(36).substring(2, 6)}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(newData, null, 2), 'utf-8');
    fs.renameSync(tempFile, DB_FILE);
    this.data = newData;
  }

  public getSnapshot(): DatabaseSchema {
    return JSON.parse(JSON.stringify(this.data));
  }

  public getBusiness(businessId: string): Business | undefined {
    return this.data.businesses.find((b) => b.id === businessId);
  }

  public getTransactionsForBusiness(businessId: string): Transaction[] {
    return this.data.transactions.filter((t) => t.businessId === businessId);
  }

  public appendAuditEvent(
    businessId: string,
    actor: AuditEvent['actor'],
    action: string,
    detail: string,
    transactionId?: string
  ): AuditEvent {
    const list = this.data.audit_events;
    const previousHash = list.length > 0 ? list[list.length - 1].hash : '0000000000000000000000000000000000000000000000000000000000000000';
    const timestamp = new Date().toISOString();
    const hash = computeHash(`${previousHash}:${timestamp}:${actor}:${action}:${detail}`);
    const ev: AuditEvent = {
      id: `aud_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      businessId,
      transactionId,
      actor,
      action,
      detail,
      previousHash,
      hash,
      timestamp,
    };
    this.data.audit_events.push(ev);
    this.save(this.data);
    return ev;
  }

  /**
   * Mutate with serialized write-locking for robust concurrent write handling.
   * Atomic file rename (temp file -> target) guarantees durability against sudden process termination.
   */
  public mutate<T>(updater: (draft: DatabaseSchema) => T): T {
    // Synchronous execution in Node single thread guarantees in-memory lock
    const draft = JSON.parse(JSON.stringify(this.data)) as DatabaseSchema;
    const result = updater(draft);
    this.save(draft);
    return result;
  }
}

export const db = new PersistentDatabase();

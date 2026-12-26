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

export type AuditActor =
  | 'OWNER'
  | 'CUSTOMER'
  | 'BACKEND_SERVER'
  | 'WEBHOOK_PROVIDER'
  | 'GEMINI_AI';

export interface RateCardItem {
  id: string;
  category: string;
  name: string;
  description: string;
  unit: string;
  unitPriceCents: number;
}

export interface LineItemInput {
  id?: string;
  rateCardItemId?: string;
  name: string;
  description: string;
  quantity: number;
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

export interface Business {
  id: string;
  name: string;
  legalEntityName: string;
  vatNumber?: string;
  registrationNumber?: string;
  phoneNumber: string;
  email: string;
  currency: string;
  vatRate: number;
  defaultDepositPercentage: number;
  defaultFinalPaymentTrigger: string;
  serviceCategory: string;
  rateCards: RateCardItem[];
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
  rawPayload?: unknown;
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
  vatRate: number;
  vatCents: number;
  totalCents: number;
  depositPercentage: number;
  depositCents: number;
  balanceCents: number;
  currency: string;
  status: OfferVersionStatus;
  contentHash: string;
  finalPaymentTrigger: string;
  validUntil?: string;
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
  rawProviderPayload?: unknown;
  createdAt: string;
  updatedAt: string;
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
  quietHoursStartLocal: number;
  quietHoursEndLocal: number;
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
  actor: AuditActor;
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

export interface RuntimeLedgerState {
  business: Business;
  customer: Customer;
  transaction: Transaction;
  offerVersions: OfferVersion[];
  acceptances: Acceptance[];
  obligations: PaymentObligation[];
  attempts: PaymentAttempt[];
  milestones: FulfilmentMilestone[];
  reminderPolicy: ReminderPolicy;
  clarificationQuestions: ClarificationQuestion[];
  messages: Message[];
  auditEvents: AuditEvent[];
  privacyRequests: PrivacyRequest[];
}

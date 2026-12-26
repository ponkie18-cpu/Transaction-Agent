import React, { useState, useEffect } from 'react';
import {
  Shield,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Send,
  FileText,
  CreditCard,
  MessageSquare,
  Lock,
  RefreshCw,
  Info,
  ChevronRight,
  ExternalLink,
  Sliders,
  DollarSign,
  UserCheck,
  Eye,
  AlertCircle,
  FileCheck,
  Check,
  Copy,
  Plus,
  Trash2,
  Sparkles,
  HelpCircle,
  PhoneOff,
  User,
  ArrowRight,
  Share2,
  Download,
  Terminal,
  Layers
} from 'lucide-react';
import PilotValidationDashboard from './PilotValidationDashboard.tsx';
import AgentBridge from './components/AgentBridge.tsx';
import LlmConfig, { DEFAULT_LLM_CONFIG } from './components/LlmConfig.tsx';
import type { ByokLlmConfig } from './components/LlmConfig.tsx';
import {
  calculate_offer_totals,
  check_settlement_boundary,
  customerAcceptOfferVersion,
  dispatchOfferVersion,
  exportCustomerData,
  ownerApproveOfferVersion,
  redact_pii_popia,
  updateOrCreateOfferVersion,
  verify_audit_chain,
  verify_offer_version,
} from './runtime/index.ts';
import type { RuntimeLedgerState } from './runtime/index.ts';
import {
  createApexEnergyDemoState,
  loadDemoState,
  resetDemoState,
  saveDemoState,
} from './fixtures/scenarios.ts';

interface Business {
  id: string;
  name: string;
  legalEntityName: string;
  vatNumber?: string;
  phoneNumber: string;
  email: string;
  currency: string;
  vatRate: number;
  defaultDepositPercentage?: number;
  defaultFinalPaymentTrigger?: string;
  serviceCategory?: string;
  rateCards: Array<{
    id: string;
    category: string;
    name: string;
    description: string;
    unit: string;
    unitPriceCents: number;
  }>;
}

interface Customer {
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
}

interface LineItem {
  id: string;
  rateCardItemId?: string;
  name: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
}

interface OfferVersion {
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
  status: 'DRAFT' | 'OWNER_APPROVED' | 'DISPATCHED' | 'CUSTOMER_ACCEPTED' | 'SUPERSEDED' | 'REJECTED';
  contentHash: string;
  ownerApprovedAt?: string;
  dispatchedAt?: string;
  acceptedAt?: string;
  supersededAt?: string;
  finalPaymentTrigger?: string;
  validUntil?: string;
  createdAt?: string;
  updatedAt?: string;
}

interface PaymentObligation {
  id: string;
  transactionId: string;
  offerVersionId: string;
  obligationType: 'DEPOSIT' | 'MILESTONE' | 'FINAL_BALANCE';
  title: string;
  amountCents: number;
  currency: string;
  status: 'UNPAID' | 'PENDING_CONFIRMATION' | 'PAID' | 'REFUNDED' | 'DISPUTED';
  paidAmountCents: number;
  paidAt?: string;
  dueDate: string;
  isPaymentRequestApprovedByOwner: boolean;
  paymentRequestApprovedAt?: string;
  paymentLinkDispatchedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

interface PaymentAttempt {
  id: string;
  transactionId: string;
  obligationId: string;
  gateway: 'PAYSTACK' | 'PAYPAL_ORDERS' | 'PAYPAL_INVOICE';
  reference: string;
  providerStatus: string;
  amountCents: number;
  currency: string;
  mode: 'REAL_PROVIDER_SANDBOX' | 'REAL_PROVIDER_LIVE' | 'LOCAL_TEST_EMULATOR';
  checkoutUrl?: string;
  invoiceId?: string;
  invoiceNumber?: string;
  invoiceUrl?: string;
  verifiedAt?: string;
  verificationMethod?: string;
}

interface ClarificationQuestion {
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

interface Message {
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
  timestamp: string;
}

interface AuditEvent {
  id: string;
  actor: 'OWNER' | 'CUSTOMER' | 'BACKEND_SERVER' | 'WEBHOOK_PROVIDER' | 'GEMINI_AI';
  action: string;
  detail: string;
  previousHash: string;
  hash: string;
  timestamp: string;
}

interface AppState {
  business: Business;
  transaction: any;
  currentOffer: OfferVersion;
  allOfferVersions: OfferVersion[];
  customer: Customer;
  obligations: PaymentObligation[];
  attempts: PaymentAttempt[];
  milestones: any[];
  reminderPolicy: any;
  clarificationQuestions: ClarificationQuestion[];
  messages: Message[];
  auditEvents: AuditEvent[];
  privacyRequests: any[];
  whatsapp: {
    isConnected: boolean;
    notice: string;
  };
  environment: {
    mode: 'SANDBOX' | 'PRODUCTION' | 'DEV_LOCAL';
    isSandbox: boolean;
    hasGeminiKey: boolean;
    hasPaystackSecret: boolean;
    hasPayPalCredentials: boolean;
    hasWhatsAppToken: boolean;
  };
}

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<
    | 'ENQUIRY'
    | 'OFFER'
    | 'CUSTOMER_VIEW'
    | 'PAYMENTS'
    | 'FULFILMENT'
    | 'REMINDERS_AUDIT'
    | 'AGENT_BRIDGE'
    | 'PILOT_VALIDATION'
  >('ENQUIRY');
  const [llmConfig, setLlmConfig] = useState<ByokLlmConfig>(DEFAULT_LLM_CONFIG);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Manual Enquiry Form State
  const [intakeName, setIntakeName] = useState<string>('Thabo Khumalo');
  const [intakePhone, setIntakePhone] = useState<string>('+27825551234');
  const [intakeEmail, setIntakeEmail] = useState<string>('thabo.khumalo@example.com');
  const [intakeCountry, setIntakeCountry] = useState<string>('South Africa');
  const [intakeCurrency, setIntakeCurrency] = useState<string>('ZAR');
  const [intakeAddress, setIntakeAddress] = useState<string>('14 Acacia Crescent, Sandton, 2196');
  const [intakeEnquiryText, setIntakeEnquiryText] = useState<string>(
    'Hi Apex Energy! My name is Thabo in Sandton. We suffer from frequent power cuts. Can you quote me for a 5kW inverter and battery backup system to keep our fridge, lights, and home office running? Also need a CoC certificate.'
  );

  // Gemini Brief State
  const [extractedBrief, setExtractedBrief] = useState<any>(null);
  const [isInterpretingBrief, setIsInterpretingBrief] = useState<boolean>(false);

  // Form / Edit State for Offer
  const [isEditingOffer, setIsEditingOffer] = useState<boolean>(false);
  const [editScopeSummary, setEditScopeSummary] = useState<string>('');
  const [editDeliverables, setEditDeliverables] = useState<string>('');
  const [editExclusions, setEditExclusions] = useState<string>('');
  const [editLineItems, setEditLineItems] = useState<LineItem[]>([]);
  const [editVatRate, setEditVatRate] = useState<number>(15);
  const [editDepositPercentage, setEditDepositPercentage] = useState<number>(50);
  const [editFinalPaymentTrigger, setEditFinalPaymentTrigger] = useState<string>(
    'Electrical Certificate of Compliance (CoC) Handover and Inspection'
  );

  // AI Scope Creep detector state
  const [scopeMessageInput, setScopeMessageInput] = useState<string>('Can we also add 4 solar panels to the roof?');
  const [scopeAnalysisResult, setScopeAnalysisResult] = useState<any>(null);

  // Test Runner state
  const [testReport, setTestReport] = useState<any>(null);
  const [isRunningTests, setIsRunningTests] = useState<boolean>(false);

  // Customer acceptance simulator state
  const [customerAcceptName, setCustomerAcceptName] = useState<string>('Thabo Khumalo');
  const [customerAcceptAgreed, setCustomerAcceptAgreed] = useState<boolean>(false);

  // Browser-runtime mode & audit verification state
  const [runtimeLedger, setRuntimeLedger] = useState<RuntimeLedgerState | null>(null);
  const [backendAvailable, setBackendAvailable] = useState<boolean>(false);
  const [auditVerification, setAuditVerification] = useState<{
    isValid: boolean;
    totalEvents: number;
    tamperedEventId?: string;
    details: string;
  } | null>(null);

  const buildAppStateFromLedger = (ledger: RuntimeLedgerState): AppState => {
    const currentOffer =
      ledger.offerVersions.find((o) => o.id === ledger.transaction.currentOfferVersionId) ||
      ledger.offerVersions[ledger.offerVersions.length - 1];
    return {
      business: ledger.business,
      transaction: ledger.transaction,
      currentOffer,
      allOfferVersions: ledger.offerVersions,
      customer: ledger.customer,
      obligations: ledger.obligations,
      attempts: ledger.attempts,
      milestones: ledger.milestones,
      reminderPolicy: ledger.reminderPolicy,
      clarificationQuestions: ledger.clarificationQuestions,
      messages: ledger.messages,
      auditEvents: ledger.auditEvents,
      privacyRequests: ledger.privacyRequests,
      whatsapp: {
        isConnected: false,
        notice: 'WhatsApp is disconnected. Running in local browser manual copy mode.',
      },
      environment: {
        mode: 'SANDBOX',
        isSandbox: true,
        hasGeminiKey: false,
        hasPaystackSecret: false,
        hasPayPalCredentials: false,
        hasWhatsAppToken: false,
      },
    };
  };

  const syncFormFieldsFromState = (data: AppState) => {
    if (data.customer) {
      setIntakeName(data.customer.name);
      setIntakePhone(data.customer.phoneNumber);
      setIntakeEmail(data.customer.email);
      setIntakeCountry(data.customer.country || 'South Africa');
      setIntakeCurrency(data.customer.preferredCurrency || 'ZAR');
      setIntakeAddress(data.customer.address || '');
    }
    if (data.currentOffer) {
      setEditScopeSummary(data.currentOffer.scopeSummary);
      setEditDeliverables(data.currentOffer.deliverables.join('\n'));
      setEditExclusions(data.currentOffer.exclusions.join('\n'));
      setEditLineItems(data.currentOffer.lineItems);
      setEditVatRate(data.currentOffer.vatRate ?? data.business?.vatRate ?? 15);
      setEditDepositPercentage(
        data.currentOffer.depositPercentage ?? data.business?.defaultDepositPercentage ?? 50
      );
      setEditFinalPaymentTrigger(
        data.currentOffer.finalPaymentTrigger ||
          data.business?.defaultFinalPaymentTrigger ||
          'Final Deliverable Sign-off & Completion Handover'
      );
    }
  };

  const applyLocalLedger = async (ledger: RuntimeLedgerState) => {
    setRuntimeLedger(ledger);
    saveDemoState(ledger);
    const appState = buildAppStateFromLedger(ledger);
    setState(appState);
    syncFormFieldsFromState(appState);
    const check = await verify_audit_chain(ledger.auditEvents);
    setAuditVerification(check);
  };

  const toLedgerFromAppState = (data: AppState): RuntimeLedgerState => {
    const nowIso = new Date().toISOString();
    return {
      business: {
        ...data.business,
        defaultDepositPercentage:
          data.business.defaultDepositPercentage ?? data.currentOffer?.depositPercentage ?? 50,
        defaultFinalPaymentTrigger:
          data.business.defaultFinalPaymentTrigger ||
          data.currentOffer?.finalPaymentTrigger ||
          'Electrical Certificate of Compliance (CoC) Handover and Inspection',
        serviceCategory: data.business.serviceCategory || 'ELECTRICAL_SOLAR',
      },
      customer: {
        ...data.customer,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      transaction: data.transaction,
      offerVersions: (data.allOfferVersions || (data.currentOffer ? [data.currentOffer] : [])).map(
        (o) => ({
          ...o,
          finalPaymentTrigger:
            o.finalPaymentTrigger ||
            data.business.defaultFinalPaymentTrigger ||
            'Electrical Certificate of Compliance (CoC) Handover and Inspection',
          createdAt: o.createdAt || nowIso,
          updatedAt: o.updatedAt || nowIso,
        })
      ),
      acceptances: [],
      obligations: (data.obligations || []).map((o) => ({
        ...o,
        createdAt: o.createdAt || nowIso,
        updatedAt: o.updatedAt || nowIso,
      })),
      attempts: (data.attempts || []).map((a) => ({
        ...a,
        createdAt: a.verifiedAt || nowIso,
        updatedAt: a.verifiedAt || nowIso,
      })),
      milestones: data.milestones || [],
      reminderPolicy: data.reminderPolicy,
      clarificationQuestions: data.clarificationQuestions || [],
      messages: data.messages || [],
      auditEvents: (data.auditEvents || []).map((ev) => ({
        ...ev,
        businessId: data.business.id,
      })),
      privacyRequests: data.privacyRequests || [],
    };
  };

  // Fetch full system state from optional Express backend, falling back cleanly to browser runtime
  const loadState = async () => {
    try {
      setLoading(true);
      // Probe optional Express backend only in dev mode or when explicitly opted in (?api=1)
      // so static deployments never emit a 404 /api/state network error.
      const shouldProbeBackend =
        typeof window !== 'undefined' &&
        (import.meta.env.DEV || window.location.search.includes('api=1'));
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1500);
      try {
        if (shouldProbeBackend) {
          const res = await fetch('/api/state', { signal: controller.signal });
          clearTimeout(timeout);
          if (res.ok) {
            const data = await res.json();
            if (data.success) {
              setBackendAvailable(true);
              setState(data);
              setRuntimeLedger(toLedgerFromAppState(data));
              syncFormFieldsFromState(data);
              const check = await verify_audit_chain(
                (data.auditEvents || []).map((ev: AuditEvent) => ({
                  ...ev,
                  businessId: data.business.id,
                }))
              );
              setAuditVerification(check);
              return;
            }
          }
        } else {
          clearTimeout(timeout);
        }
      } catch {
        clearTimeout(timeout);
      }

      // Graceful standalone browser runtime fallback
      setBackendAvailable(false);
      const existing = loadDemoState();
      const ledger = existing || (await createApexEnergyDemoState());
      await applyLocalLedger(ledger);
    } finally {
      setLoading(false);
    }
  };

  const handleResetDemo = async () => {
    const fresh = await resetDemoState();
    await applyLocalLedger(fresh);
    showNotice('✓ Demo ledger reset to fresh Apex Energy Solutions fixture (browser runtime).');
  };

  const handleVerifyAuditChainLocal = async () => {
    const events = (state?.auditEvents || []).map((ev) => ({
      ...ev,
      businessId: state?.business.id || 'biz_apex_solar_01',
    }));
    const check = await verify_audit_chain(events);
    setAuditVerification(check);
    showNotice(
      check.isValid
        ? `✓ Audit chain verified (${check.totalEvents} events intact via Web Crypto SHA-256).`
        : `⚠ Audit tamper detected at ${check.tamperedEventId}: ${check.details}`
    );
  };

  useEffect(() => {
    loadState();
  }, []);

  const showNotice = (msg: string) => {
    setBannerNotice(msg);
    setTimeout(() => setBannerNotice(null), 6000);
  };

  const copyToClipboard = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      showNotice('✓ Text copied to clipboard! Ready to paste into your messaging app.');
      setTimeout(() => setCopiedId(null), 3000);

      // Mark message as copied if applicable
      if (id.startsWith('msg_')) {
        await fetch('/api/messages/mark-copied', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messageId: id }),
        });
      }
    } catch (err) {
      console.warn('Clipboard write failed:', err);
    }
  };

  // 1. Save Manual Customer & Enquiry Intake
  const handleSaveManualIntake = async () => {
    try {
      setActionLoading(true);
      const res = await fetch('/api/enquiries/manual-intake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: intakeName,
          customerPhone: intakePhone,
          customerEmail: intakeEmail,
          customerAddress: intakeAddress,
          customerCountry: intakeCountry,
          customerCurrency: intakeCurrency,
          rawEnquiryText: intakeEnquiryText,
          intakeSource: 'PASTED_TEXT',
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);

      showNotice(`✓ Customer enquiry saved for ${data.customer.name}.`);
      await loadState();
    } catch (err: any) {
      alert(`Manual Intake Error: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // 2. Run Gemini Structured Extraction on Enquiry
  const handleRunGeminiIntake = async () => {
    try {
      setIsInterpretingBrief(true);
      const res = await fetch('/api/enquiries/interpret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageText: intakeEnquiryText,
          transactionId: state?.transaction?.id,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);

      setExtractedBrief(data.brief);
      showNotice('✓ Gemini parsed brief, detected missing requirements, and formulated clarification questions.');
      await loadState();
    } catch (err: any) {
      alert(`Gemini Brief Error: ${err.message}`);
    } finally {
      setIsInterpretingBrief(false);
    }
  };

  // 3. Approve Clarification Question
  const handleApproveClarification = async (questionId: string) => {
    try {
      setActionLoading(true);
      const res = await fetch('/api/clarifications/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);

      showNotice('✓ Clarification question approved and queued as copyable outbound message!');
      await loadState();
    } catch (err: any) {
      alert(`Approval Error: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // 4. Save/Propose Offer Draft (Browser runtime calculates totals & versions immutably)
  const handleSaveOfferDraft = async () => {
    if (!state?.transaction?.id || !runtimeLedger) return;
    try {
      setActionLoading(true);
      const payload = {
        scopeSummary: editScopeSummary,
        deliverables: editDeliverables.split('\n').filter((d) => d.trim()),
        exclusions: editExclusions.split('\n').filter((e) => e.trim()),
        changeRequestTerms: state.currentOffer?.changeRequestTerms || 'Formal written variation required.',
        paymentTerms: state.currentOffer?.paymentTerms || `${editDepositPercentage}% deposit, balance upon ${editFinalPaymentTrigger}.`,
        lineItems: editLineItems,
        vatRate: editVatRate,
        depositPercentage: editDepositPercentage,
        finalPaymentTrigger: editFinalPaymentTrigger,
      };

      // Execute deterministic BigInt pricing & version state machine in browser runtime first
      const totals = calculate_offer_totals({
        lineItems: payload.lineItems,
        vatRate: payload.vatRate,
        depositPercentage: payload.depositPercentage,
        currency: runtimeLedger.business.currency,
      });
      const result = await updateOrCreateOfferVersion({
        business: runtimeLedger.business,
        transaction: runtimeLedger.transaction,
        offerVersions: runtimeLedger.offerVersions,
        auditEvents: runtimeLedger.auditEvents,
        payload: { ...payload, lineItems: totals.lineItems },
      });

      const nextLedger: RuntimeLedgerState = {
        ...runtimeLedger,
        transaction: result.transaction,
        offerVersions: result.offerVersions,
        auditEvents: result.auditEvents,
      };
      await applyLocalLedger(nextLedger);

      // Optional backend adapter sync when Express is reachable
      if (backendAvailable) {
        fetch('/api/offers/propose', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transactionId: state.transaction.id, payload }),
        }).catch(() => {});
      }

      showNotice(
        result.isNewVersion
          ? `✓ Material scope revision: spawned Offer v${result.offer.versionNumber} in DRAFT. Prior approvals invalidated.`
          : `✓ Updated Offer v${result.offer.versionNumber} draft.`
      );
      setIsEditingOffer(false);
    } catch (err: any) {
      alert(`Save Offer Failed: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // 5. Owner Approve Offer Version (Verifies SHA-256 content digest in browser runtime)
  const handleOwnerApproveOffer = async () => {
    if (!state?.transaction?.id || !state?.currentOffer?.id || !runtimeLedger) return;
    try {
      setActionLoading(true);
      const result = await ownerApproveOfferVersion({
        transaction: runtimeLedger.transaction,
        offerVersions: runtimeLedger.offerVersions,
        offerVersionId: state.currentOffer.id,
        auditEvents: runtimeLedger.auditEvents,
      });
      await applyLocalLedger({
        ...runtimeLedger,
        transaction: result.transaction,
        offerVersions: result.offerVersions,
        auditEvents: result.auditEvents,
      });

      if (backendAvailable) {
        fetch('/api/offers/approve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            transactionId: state.transaction.id,
            offerVersionId: state.currentOffer.id,
          }),
        }).catch(() => {});
      }

      showNotice(`✓ Owner explicitly approved Offer v${result.offer.versionNumber}. Digest verified and locked.`);
    } catch (err: any) {
      alert(`Approval Failed: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // 6. Dispatch Offer to Customer (Validates active OWNER_APPROVED version in browser runtime)
  const handleDispatchOffer = async () => {
    if (!state?.transaction?.id || !state?.currentOffer?.id || !runtimeLedger) return;
    try {
      setActionLoading(true);
      const result = await dispatchOfferVersion({
        transaction: runtimeLedger.transaction,
        customer: runtimeLedger.customer,
        offerVersions: runtimeLedger.offerVersions,
        offerVersionId: state.currentOffer.id,
        messages: runtimeLedger.messages,
        auditEvents: runtimeLedger.auditEvents,
      });
      await applyLocalLedger({
        ...runtimeLedger,
        transaction: result.transaction,
        offerVersions: result.offerVersions,
        messages: result.messages,
        auditEvents: result.auditEvents,
      });

      if (backendAvailable) {
        fetch('/api/offers/dispatch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            transactionId: state.transaction.id,
            offerVersionId: state.currentOffer.id,
          }),
        }).catch(() => {});
      }

      showNotice(`✓ Offer v${result.offer.versionNumber} dispatched! Prepared copyable review link & message text.`);
    } catch (err: any) {
      alert(`Dispatch Failed: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // 7. Customer Accept Offer via Online Portal (Validates active version, expiry, and digest)
  const handleCustomerAcceptOffer = async () => {
    if (!state?.transaction?.id || !state?.currentOffer?.id || !runtimeLedger) return;
    if (!customerAcceptAgreed) {
      alert('Customer must confirm agreement with the terms and deliverables.');
      return;
    }
    try {
      setActionLoading(true);
      const activeCheck = await verify_offer_version({
        offer: runtimeLedger.offerVersions.find((o) => o.id === state.currentOffer.id),
        activeOfferVersionId: runtimeLedger.transaction.currentOfferVersionId,
        expectedDigest: state.currentOffer.contentHash,
        requireStatus: 'DISPATCHED',
      });
      if (!activeCheck.isValid) {
        throw new Error(activeCheck.reason || 'Offer version verification failed.');
      }

      const result = await customerAcceptOfferVersion({
        business: runtimeLedger.business,
        customer: runtimeLedger.customer,
        transaction: runtimeLedger.transaction,
        offerVersions: runtimeLedger.offerVersions,
        offerVersionId: state.currentOffer.id,
        acceptances: runtimeLedger.acceptances,
        obligations: runtimeLedger.obligations,
        auditEvents: runtimeLedger.auditEvents,
        acceptedBy: customerAcceptName,
      });
      await applyLocalLedger({
        ...runtimeLedger,
        transaction: result.transaction,
        offerVersions: result.offerVersions,
        acceptances: result.acceptances,
        obligations: result.obligations,
        auditEvents: result.auditEvents,
      });

      if (backendAvailable) {
        fetch('/api/offers/accept', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            transactionId: state.transaction.id,
            offerVersionId: state.currentOffer.id,
            acceptedBy: customerAcceptName,
          }),
        }).catch(() => {});
      }

      showNotice(
        `✓ Customer accepted Offer v${result.offer.versionNumber}! Deposit & final balance obligations created.`
      );
    } catch (err: any) {
      alert(`Acceptance Failed: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // 8. Owner Approve Payment Request
  const handleApprovePaymentRequest = async (obligationId: string) => {
    try {
      setActionLoading(true);
      const res = await fetch('/api/payments/approve-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ obligationId }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);

      showNotice('✓ Owner approved payment request. Payment link can now be generated.');
      await loadState();
    } catch (err: any) {
      alert(`Payment Request Approval Error: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // 9. Generate Payment Link (Paystack ZAR Sandbox, PayPal Orders, or PayPal Invoice)
  const handleInitiatePayment = async (
    obligationId: string,
    gateway: 'PAYSTACK' | 'PAYPAL_ORDERS' | 'PAYPAL_INVOICE'
  ) => {
    try {
      setActionLoading(true);
      const res = await fetch('/api/payments/initiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          obligationId,
          gateway,
          customerEmail: state?.customer?.email || 'thabo.khumalo@example.com',
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);

      // Now record dispatch which queues copyable pending message
      const linkToDispatch = data.payment.checkoutUrl || data.payment.invoiceUrl;
      await fetch('/api/payments/dispatch-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          obligationId,
          checkoutUrl: linkToDispatch,
        }),
      });

      showNotice(
        `✓ ${gateway} initialized [${data.payment.mode}]. Payment link queued as copyable message.`
      );
      await loadState();
    } catch (err: any) {
      alert(`Payment Link Error: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // 10. Simulate Verified Paystack Webhook (Guarded by browser runtime settlement boundary)
  const handleSimulateWebhook = async (obligationId: string, isDuplicateReplay: boolean) => {
    try {
      setActionLoading(true);
      const obligation = runtimeLedger?.obligations.find((o) => o.id === obligationId);
      if (obligation) {
        const boundary = check_settlement_boundary({
          provider: 'PAYSTACK',
          evidenceType: 'SUPPORTING_REDIRECT',
          mode: 'LOCAL_TEST_EMULATOR',
          obligation,
        });
        if (!backendAvailable) {
          showNotice(`Settlement Boundary Guard: ${boundary.reason}`);
          return;
        }
      }

      const res = await fetch('/api/sandbox/simulate-paystack-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ obligationId, isDuplicateReplay }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);

      showNotice(
        isDuplicateReplay
          ? `✓ Replay Guard Active: Webhook returned ${data.simulation.status} (duplicate event ${data.eventId} ignored).`
          : `✓ Verified Paystack Webhook Settled: ${data.simulation.message}`
      );
      await loadState();
    } catch (err: any) {
      alert(`Webhook Simulation Error: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // 11. Scope Creep Detection via Gemini
  const handleCheckScopeCreep = async () => {
    if (!state?.currentOffer?.id) return;
    try {
      setActionLoading(true);
      const res = await fetch('/api/gemini/check-scope-creep', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          newCustomerMessage: scopeMessageInput,
          offerId: state.currentOffer.id,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setScopeAnalysisResult(data.analysis);
    } catch (err: any) {
      alert(`Scope Check Error: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // 12. Run Scheduled Reminders Engine
  const handleRunReminders = async () => {
    try {
      setActionLoading(true);
      const res = await fetch('/api/reminders/run', { method: 'POST' });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);

      const decisionSummary = data.decisions
        .map((d: any) => `${d.action}: ${d.reason}`)
        .join(' | ');
      showNotice(`Reminder Evaluator: ${decisionSummary || 'No pending reminders needed.'}`);
      await loadState();
    } catch (err: any) {
      alert(`Reminder Run Error: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // 13. Run Full Automated Integration Test Suite
  const handleRunIntegrationTests = async () => {
    try {
      setIsRunningTests(true);
      const res = await fetch('/api/tests/run');
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setTestReport(data.report);
      showNotice(`✓ Tests Complete: ${data.report.passedCount}/${data.report.totalTests} passed.`);
    } catch (err: any) {
      alert(`Test Execution Failed: ${err.message}`);
    } finally {
      setIsRunningTests(false);
    }
  };

  // 14. POPIA Section 23 Export Customer Data (runs directly in browser runtime)
  const handleExportCustomerData = async () => {
    if (!runtimeLedger) return;
    try {
      setActionLoading(true);
      const exported = await exportCustomerData({
        customerId: runtimeLedger.customer.id,
        customers: [runtimeLedger.customer],
        messages: runtimeLedger.messages,
        transactions: [runtimeLedger.transaction],
        obligations: runtimeLedger.obligations,
        auditEvents: runtimeLedger.auditEvents,
      });
      await applyLocalLedger({
        ...runtimeLedger,
        auditEvents: exported.updatedAuditEvents,
      });
      const blob = new Blob(
        [
          JSON.stringify(
            {
              customer: exported.customer,
              messages: exported.messages,
              transactions: exported.transactions,
              obligations: exported.obligations,
              auditEvents: exported.auditEvents,
            },
            null,
            2
          ),
        ],
        { type: 'application/json' }
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `popia-export-${runtimeLedger.customer.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showNotice('✓ POPIA Section 23 customer data export downloaded (browser runtime).');
    } catch (err: any) {
      alert(`POPIA Export Error: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // 15. POPIA Section 24 Redact PII (runs directly in browser runtime using Web Crypto SHA-256)
  const handleRedactCustomerPII = async () => {
    if (!state?.customer?.id || !runtimeLedger) return;
    if (
      !confirm(
        'Execute POPIA Section 24 de-identification? Customer name, phone, and message contents will be permanently sanitized. Financial audit records will be retained.'
      )
    ) {
      return;
    }
    try {
      setActionLoading(true);
      const result = await redact_pii_popia({
        customerId: state.customer.id,
        customers: [runtimeLedger.customer],
        messages: runtimeLedger.messages,
        transactions: [runtimeLedger.transaction],
        obligations: runtimeLedger.obligations,
        privacyRequests: runtimeLedger.privacyRequests,
        auditEvents: runtimeLedger.auditEvents,
        reason: 'Customer requested de-identification under POPIA Section 24',
      });

      await applyLocalLedger({
        ...runtimeLedger,
        customer: result.customers[0],
        messages: result.messages,
        obligations: result.obligations,
        privacyRequests: result.privacyRequests,
        auditEvents: result.auditEvents,
      });

      if (backendAvailable) {
        fetch(`/api/privacy/redact/${state.customer.id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Customer requested de-identification under POPIA Section 24' }),
        }).catch(() => {});
      }

      showNotice(
        `✓ POPIA Section 24 executed: ${result.redactedRecordsCount} records sanitized; ${result.preservedFinancialRecordsCount} financial obligations preserved.`
      );
    } catch (err: any) {
      alert(`POPIA Redaction Error: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  const formatZAR = (cents: number) => {
    return `R ${(cents / 100).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  if (loading && !state) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-slate-300">
        <RefreshCw className="w-8 h-8 animate-spin text-emerald-400 mb-3" />
        <p className="text-sm font-medium tracking-wide">Loading Apex Energy Transaction Ledger...</p>
      </div>
    );
  }

  const tx = state?.transaction;
  const offer = state?.currentOffer;
  const depositObligation = state?.obligations.find((o) => o.obligationType === 'DEPOSIT');
  const balanceObligation = state?.obligations.find((o) => o.obligationType === 'FINAL_BALANCE');
  const pendingOutboundMessages = (state?.messages || []).filter((m) => m.direction === 'OUTBOUND');

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center pb-28">
      {/* Top Banner Notice */}
      {bannerNotice && (
        <div className="fixed top-0 left-0 right-0 z-50 bg-emerald-500 text-slate-950 font-semibold px-4 py-2.5 text-xs text-center shadow-lg flex items-center justify-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{bannerNotice}</span>
        </div>
      )}

      {/* Slim Non-Blocking Runtime & Discovery Strip */}
      <div className="w-full max-w-lg px-3 pt-2">
        <div className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5 text-[10px] text-slate-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                backendAvailable ? 'bg-emerald-400' : 'bg-sky-400'
              }`}
            />
            <span className="truncate font-mono">
              {backendAvailable ? 'Browser Runtime + Express' : 'Standalone Browser Runtime'}
              {' · '}
              {llmConfig.mode === 'BYOK' && llmConfig.apiKey.trim() ? 'BYOK LLM' : 'Offline Fallback'}
            </span>
          </div>
          <a
            href="/.well-known/agent-card.json"
            target="_blank"
            rel="noreferrer"
            className="text-emerald-400 hover:text-emerald-300 font-mono shrink-0 flex items-center gap-1"
          >
            agent-card.json <ExternalLink className="w-2.5 h-2.5" />
          </a>
        </div>
      </div>

      {/* Header Container */}
      <header className="w-full max-w-lg px-4 pt-3 pb-2 space-y-2 border-b border-slate-800 bg-slate-900/60 sticky top-0 z-40 backdrop-blur-md">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
              <Shield className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <h1 className="text-sm font-bold tracking-tight text-white truncate">
                  {state?.business.name}
                </h1>
                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 whitespace-nowrap shrink-0">
                  Trust Runtime
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate max-w-[230px]">
                {tx?.title || 'Solar & Inverter Installation'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() =>
                setActiveTab(activeTab === 'PILOT_VALIDATION' ? 'ENQUIRY' : 'PILOT_VALIDATION')
              }
              title="Open secondary Compliance / Pilot Spec view"
              className={`px-2 py-1.5 rounded-lg text-[10px] font-mono border whitespace-nowrap transition-colors ${
                activeTab === 'PILOT_VALIDATION'
                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
              }`}
            >
              {activeTab === 'PILOT_VALIDATION' ? '← Flow' : 'Pilot Spec'}
            </button>
            <button
              onClick={handleResetDemo}
              disabled={actionLoading}
              title="Reset demo state"
              className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-mono text-slate-300 whitespace-nowrap transition-colors"
            >
              Reset
            </button>
            <button
              onClick={loadState}
              disabled={actionLoading}
              title="Refresh ledger state"
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${actionLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Separated Three-Way Status Strip */}
        <div className="grid grid-cols-3 gap-1.5 text-[10px]">
          <div className="bg-slate-950/70 rounded-lg p-1.5 border border-slate-800">
            <span className="text-slate-400 block font-medium">Commercial</span>
            <span className="font-semibold text-emerald-400 truncate block">
              {tx?.commercialStatus || 'ENQUIRY'}
            </span>
          </div>
          <div className="bg-slate-950/70 rounded-lg p-1.5 border border-slate-800">
            <span className="text-slate-400 block font-medium">Payment</span>
            <span className="font-semibold text-amber-300 truncate block">
              {tx?.paymentStatus || 'UNPAID'}
            </span>
          </div>
          <div className="bg-slate-950/70 rounded-lg p-1.5 border border-slate-800">
            <span className="text-slate-400 block font-medium">Fulfilment</span>
            <span className="font-semibold text-blue-400 truncate block">
              {tx?.fulfilmentStatus || 'NOT_STARTED'}
            </span>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="w-full max-w-lg px-3 pt-3 space-y-3">
        {/* SECONDARY TAB: COMPLIANCE / PILOT SPEC */}
        {activeTab === 'PILOT_VALIDATION' && (
          <div className="space-y-3">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl px-4 py-3 flex items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-bold text-white">Compliance / Pilot Spec (Secondary View)</div>
                <p className="text-[11px] text-slate-400">
                  13-gate Go/No-Go checklist is informational and does not block browser exploration.
                </p>
              </div>
              <button
                onClick={() => setActiveTab('ENQUIRY')}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-mono shrink-0"
              >
                Close
              </button>
            </div>
            <PilotValidationDashboard
              environmentMode={state?.environment.mode || 'SANDBOX'}
              onNavigateToTab={(tab) => setActiveTab(tab as any)}
            />
          </div>
        )}

        {/* AGENT BRIDGE & BYOK LLM CONFIG */}
        {activeTab === 'AGENT_BRIDGE' && (
          <div className="space-y-3">
            <AgentBridge ledger={runtimeLedger} />
            <LlmConfig value={llmConfig} onChange={setLlmConfig} />
          </div>
        )}

        {/* TAB 1: MANUAL ENQUIRY INTAKE & BRIEF INTERPRETATION */}
        {activeTab === 'ENQUIRY' && (
          <div className="space-y-3">
            {/* Manual Intake Section */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <User className="w-4 h-4 text-emerald-400" />
                  <h2 className="text-xs font-bold text-white uppercase tracking-wider">
                    Manual Customer Intake
                  </h2>
                </div>
                <span className="text-[10px] bg-slate-800 text-slate-300 px-2 py-0.5 rounded border border-slate-700">
                  Step 1 of 5
                </span>
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Enter or confirm customer contact details and paste their message, transcript, or enquiry notes below.
              </p>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Customer Full Name</label>
                  <input
                    type="text"
                    value={intakeName}
                    onChange={(e) => setIntakeName(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                    placeholder="e.g. Thabo Khumalo"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">WhatsApp Number</label>
                  <input
                    type="text"
                    value={intakePhone}
                    onChange={(e) => setIntakePhone(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
                    placeholder="+27825551234"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Email Address</label>
                  <input
                    type="email"
                    value={intakeEmail}
                    onChange={(e) => setIntakeEmail(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                    placeholder="customer@example.com"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Preferred Currency</label>
                  <select
                    value={intakeCurrency}
                    onChange={(e) => setIntakeCurrency(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="ZAR">ZAR (South African Rand - Paystack)</option>
                    <option value="USD">USD (US Dollar - PayPal)</option>
                    <option value="EUR">EUR (Euro - PayPal)</option>
                    <option value="GBP">GBP (British Pound - PayPal)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-[10px] text-slate-400 block mb-1">Installation Address / Area</label>
                <input
                  type="text"
                  value={intakeAddress}
                  onChange={(e) => setIntakeAddress(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                  placeholder="e.g. 14 Acacia Crescent, Sandton, 2196"
                />
              </div>

              <div>
                <label className="text-[10px] text-slate-400 block mb-1">Customer Enquiry Transcript / Text</label>
                <textarea
                  rows={3}
                  value={intakeEnquiryText}
                  onChange={(e) => setIntakeEnquiryText(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-xs text-white focus:outline-none focus:border-emerald-500 font-sans leading-relaxed"
                  placeholder="Paste enquiry text or transcription here..."
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  onClick={handleSaveManualIntake}
                  disabled={actionLoading}
                  className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold py-2 px-3 rounded-xl transition-colors flex items-center justify-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  Save Customer & Enquiry
                </button>
                <button
                  onClick={handleRunGeminiIntake}
                  disabled={isInterpretingBrief}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold py-2 px-3 rounded-xl transition-colors flex items-center justify-center gap-1.5 shadow-md shadow-emerald-950"
                >
                  <Sparkles className={`w-3.5 h-3.5 ${isInterpretingBrief ? 'animate-spin' : ''}`} />
                  {isInterpretingBrief ? 'Analyzing...' : 'Gemini Brief & Questions'}
                </button>
              </div>
            </div>

            {/* Missing Information & Clarification Questions */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <HelpCircle className="w-4 h-4 text-amber-400" />
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                    Missing Information & Clarifications
                  </h3>
                </div>
                <span className="text-[10px] text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20 font-medium">
                  Owner Approved
                </span>
              </div>

              <p className="text-[11px] text-slate-400">
                Gemini identifies missing site parameters and formulates clarification questions. Approving a question generates copyable text for you to send to the customer.
              </p>

              {/* Detected Missing Items */}
              {extractedBrief?.missingInformation && extractedBrief.missingInformation.length > 0 && (
                <div className="bg-amber-950/20 border border-amber-500/30 rounded-xl p-2.5 space-y-1">
                  <span className="text-[10px] font-bold text-amber-300 uppercase tracking-wide block">
                    Detected Missing Parameters:
                  </span>
                  <ul className="text-xs text-amber-200/90 space-y-1 list-disc list-inside">
                    {extractedBrief.missingInformation.map((item: string, i: number) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Clarification Questions List */}
              <div className="space-y-2">
                {(state?.clarificationQuestions || []).length === 0 ? (
                  <p className="text-xs text-slate-500 italic p-3 text-center bg-slate-950/50 rounded-xl border border-slate-800">
                    No clarification questions yet. Click &ldquo;Gemini Brief & Questions&rdquo; to analyze the enquiry.
                  </p>
                ) : (
                  state?.clarificationQuestions.map((q) => (
                    <div
                      key={q.id}
                      className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-mono font-medium text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                          {q.category}
                        </span>
                        {q.isApprovedByOwner ? (
                          <span className="text-[10px] text-emerald-300 font-semibold flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 text-emerald-400" /> Approved
                          </span>
                        ) : (
                          <span className="text-[10px] text-amber-400 font-medium">
                            Pending Owner Approval
                          </span>
                        )}
                      </div>

                      <p className="font-medium text-white">{q.question}</p>
                      <p className="text-[11px] text-slate-400">
                        <strong>Reason:</strong> {q.reason}
                      </p>

                      <div className="pt-1 flex items-center gap-2">
                        {!q.isApprovedByOwner && (
                          <button
                            onClick={() => handleApproveClarification(q.id)}
                            disabled={actionLoading}
                            className="bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold py-1.5 px-2.5 rounded-lg transition-colors flex items-center gap-1"
                          >
                            <Check className="w-3 h-3" /> Approve Question
                          </button>
                        )}
                        <button
                          onClick={() => copyToClipboard(q.copyableText, q.id)}
                          className="bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium py-1.5 px-2.5 rounded-lg transition-colors flex items-center gap-1"
                        >
                          {copiedId === q.id ? (
                            <>
                              <CheckCircle2 className="w-3 h-3 text-emerald-400" /> Copied!
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3 text-slate-400" /> Copy Question Text
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Button to proceed to Offer tab */}
            <button
              onClick={() => setActiveTab('OFFER')}
              className="w-full bg-slate-900 hover:bg-slate-850 border border-slate-700 text-white font-medium py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-2 transition-colors"
            >
              <span>Continue to Offer Specification & Versioning</span>
              <ArrowRight className="w-4 h-4 text-emerald-400" />
            </button>
          </div>
        )}

        {/* TAB 2: OFFER CREATION, VERSIONING & OWNER APPROVAL */}
        {activeTab === 'OFFER' && (
          <div className="space-y-3">
            {/* Version Invalidation & Content Hash Badge */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-emerald-400" />
                  <h2 className="text-xs font-bold text-white uppercase tracking-wider">
                    Offer Specification v{offer?.versionNumber || 1}
                  </h2>
                </div>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded font-mono font-semibold uppercase border ${
                    offer?.status === 'OWNER_APPROVED'
                      ? 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                      : offer?.status === 'DISPATCHED'
                      ? 'bg-purple-500/20 text-purple-300 border-purple-500/30'
                      : offer?.status === 'CUSTOMER_ACCEPTED'
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                      : 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                  }`}
                >
                  {offer?.status || 'DRAFT'}
                </span>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-[10px] space-y-1 font-mono text-slate-400">
                <div className="flex justify-between items-center">
                  <span>SHA-256 Content Hash:</span>
                  <span className="text-emerald-400 font-bold truncate max-w-[200px]">
                    {offer?.contentHash || 'Generating...'}
                  </span>
                </div>
                <div className="text-[10px] text-slate-500 italic">
                  Rule: Any material scope edit invalidates prior approval and spawns next version in DRAFT.
                </div>
              </div>

              {/* Offer Summary & Financials */}
              {!isEditingOffer ? (
                <div className="space-y-3 pt-1">
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase tracking-wide font-medium block mb-1">
                      Scope Summary
                    </span>
                    <p className="text-xs text-slate-200 bg-slate-950/80 p-2.5 rounded-xl border border-slate-800 leading-relaxed">
                      {offer?.scopeSummary}
                    </p>
                  </div>

                  <div>
                    <span className="text-[10px] text-slate-400 uppercase tracking-wide font-medium block mb-1">
                      Deliverables ({offer?.deliverables.length})
                    </span>
                    <ul className="text-xs text-slate-300 space-y-1 bg-slate-950/80 p-2.5 rounded-xl border border-slate-800">
                      {offer?.deliverables.map((d, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                          <span>{d}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <span className="text-[10px] text-rose-400 uppercase tracking-wide font-medium block mb-1">
                      Exclusions ({offer?.exclusions.length})
                    </span>
                    <ul className="text-xs text-slate-400 space-y-1 bg-slate-950/80 p-2.5 rounded-xl border border-slate-800">
                      {offer?.exclusions.map((e, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <span className="text-rose-400 font-bold shrink-0">•</span>
                          <span>{e}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Line Items & Deterministic Pricing Table */}
                  <div className="space-y-1.5">
                    <span className="text-[10px] text-slate-400 uppercase tracking-wide font-medium block">
                      Deterministic Line Items (Rate Card Verified)
                    </span>
                    <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden text-xs">
                      <div className="p-2 space-y-2">
                        {offer?.lineItems.map((li) => (
                          <div key={li.id} className="flex justify-between items-center border-b border-slate-900 pb-1.5">
                            <div>
                              <div className="font-medium text-white">{li.name}</div>
                              <div className="text-[10px] text-slate-400">
                                {li.quantity} × {formatZAR(li.unitPriceCents)}
                              </div>
                            </div>
                            <div className="font-mono font-medium text-slate-200">
                              {formatZAR(li.totalCents)}
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Calculations in integer cents */}
                      <div className="bg-slate-900/80 p-3 border-t border-slate-800 space-y-1 text-xs">
                        <div className="flex justify-between text-slate-400 text-[11px]">
                          <span>Subtotal (excl. VAT)</span>
                          <span className="font-mono">{formatZAR(offer?.subtotalCents || 0)}</span>
                        </div>
                        <div className="flex justify-between text-slate-400 text-[11px]">
                          <span>VAT (15% South Africa)</span>
                          <span className="font-mono">{formatZAR(offer?.vatCents || 0)}</span>
                        </div>
                        <div className="flex justify-between font-bold text-white text-xs pt-1 border-t border-slate-800">
                          <span>Total Investment</span>
                          <span className="font-mono text-emerald-400">{formatZAR(offer?.totalCents || 0)}</span>
                        </div>
                        <div className="flex justify-between text-amber-300 font-medium text-[11px] pt-1">
                          <span>Required 50% Deposit</span>
                          <span className="font-mono">{formatZAR(offer?.depositCents || 0)}</span>
                        </div>
                        <div className="flex justify-between text-slate-400 text-[11px]">
                          <span>Final Balance on Handover</span>
                          <span className="font-mono">{formatZAR(offer?.balanceCents || 0)}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Actions Strip */}
                  <div className="space-y-2 pt-2">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setIsEditingOffer(true)}
                        className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold py-2 px-3 rounded-xl transition-colors"
                      >
                        Edit Scope / Items
                      </button>

                      {offer?.status === 'DRAFT' && (
                        <button
                          onClick={handleOwnerApproveOffer}
                          disabled={actionLoading}
                          className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold py-2 px-3 rounded-xl transition-colors flex items-center justify-center gap-1 shadow-md shadow-emerald-950"
                        >
                          <Lock className="w-3.5 h-3.5" /> Owner Approve
                        </button>
                      )}

                      {offer?.status === 'OWNER_APPROVED' && (
                        <button
                          onClick={handleDispatchOffer}
                          disabled={actionLoading}
                          className="flex-1 bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold py-2 px-3 rounded-xl transition-colors flex items-center justify-center gap-1 shadow-md shadow-purple-950"
                        >
                          <Send className="w-3.5 h-3.5" /> Dispatch Offer
                        </button>
                      )}
                    </div>

                    {offer?.status === 'DISPATCHED' && (
                      <div className="bg-purple-950/20 border border-purple-500/30 rounded-xl p-2.5 text-xs text-purple-200 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">Offer Dispatched</span>
                          <span className="text-[10px] text-purple-300 font-mono">Manual Mode</span>
                        </div>
                        <p className="text-[11px] text-purple-300/80">
                          WhatsApp is disconnected. Copy the offer review link to send to the customer:
                        </p>
                        <button
                          onClick={() =>
                            copyToClipboard(
                              `*Formal Offer v${offer.versionNumber} from Apex Energy*\n\nTotal: ${formatZAR(
                                offer.totalCents
                              )} (50% Deposit: ${formatZAR(offer.depositCents)})\n\nReview & accept online:\n${
                                window.location.origin
                              }/#customer-offer`,
                              'offer_link_btn'
                            )
                          }
                          className="w-full bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-semibold py-1.5 px-3 rounded-lg flex items-center justify-center gap-1.5"
                        >
                          {copiedId === 'offer_link_btn' ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" /> Copied Offer Link!
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" /> Copy Customer Offer Message & Link
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                /* Edit Offer Form (Material Revision) */
                <div className="space-y-3 pt-2">
                  <div className="bg-amber-500/10 border border-amber-500/20 p-2.5 rounded-xl text-[11px] text-amber-300 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                    <span>
                      Modifying an existing approved or dispatched offer will spawn a new version (e.g. v{(offer?.versionNumber || 1) + 1}) in DRAFT.
                    </span>
                  </div>

                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">Scope Summary</label>
                    <textarea
                      rows={2}
                      value={editScopeSummary}
                      onChange={(e) => setEditScopeSummary(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">Deliverables (one per line)</label>
                    <textarea
                      rows={4}
                      value={editDeliverables}
                      onChange={(e) => setEditDeliverables(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">Exclusions (one per line)</label>
                    <textarea
                      rows={3}
                      value={editExclusions}
                      onChange={(e) => setEditExclusions(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  {/* Add Rate Card Item helper */}
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">Add Pre-Approved Item from Rate Card</label>
                    <select
                      onChange={(e) => {
                        const rcId = e.target.value;
                        if (!rcId) return;
                        const rc = state?.business.rateCards.find((item) => item.id === rcId);
                        if (rc) {
                          setEditLineItems([
                            ...editLineItems,
                            {
                              id: `li_${Date.now()}`,
                              rateCardItemId: rc.id,
                              name: rc.name,
                              description: rc.description,
                              quantity: 1,
                              unitPriceCents: rc.unitPriceCents,
                              totalCents: rc.unitPriceCents,
                            },
                          ]);
                        }
                      }}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                      defaultValue=""
                    >
                      <option value="" disabled>Select item to add...</option>
                      {state?.business.rateCards.map((rc) => (
                        <option key={rc.id} value={rc.id}>
                          {rc.name} ({formatZAR(rc.unitPriceCents)})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <label className="text-[10px] text-slate-400 block mb-1">VAT Rate (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={editVatRate}
                        onChange={(e) => setEditVatRate(Number(e.target.value))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-400 block mb-1">Deposit Percentage (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={editDepositPercentage}
                        onChange={(e) => setEditDepositPercentage(Number(e.target.value))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">Final Payment Trigger (Template-Specific)</label>
                    <input
                      type="text"
                      value={editFinalPaymentTrigger}
                      onChange={(e) => setEditFinalPaymentTrigger(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                      placeholder="e.g. Electrical Certificate of Compliance (CoC) Handover / Final Client Sign-off"
                    />
                    <span className="text-[9px] text-slate-500 block mt-0.5">
                      Template-specific: e.g. CoC for electrical, Client Sign-off for consulting or non-electrical jobs.
                    </span>
                  </div>

                  <div className="flex items-center gap-2 pt-2">
                    <button
                      onClick={() => setIsEditingOffer(false)}
                      className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold py-2 rounded-xl transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={handleSaveOfferDraft}
                      disabled={actionLoading}
                      className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold py-2 rounded-xl transition-colors shadow-md shadow-emerald-950"
                    >
                      Save Version
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Version History Archive */}
            {(state?.allOfferVersions || []).length > 1 && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                  Version History Ledger
                </h3>
                <div className="space-y-1.5">
                  {state?.allOfferVersions.map((ov) => (
                    <div
                      key={ov.id}
                      className="flex items-center justify-between p-2 rounded-lg bg-slate-950 border border-slate-800 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-white">v{ov.versionNumber}</span>
                        <span className="text-[10px] text-slate-400 font-mono">
                          {formatZAR(ov.totalCents)}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono uppercase text-slate-400">
                        {ov.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: CUSTOMER PORTAL PREVIEW & ACCEPTANCE */}
        {activeTab === 'CUSTOMER_VIEW' && (
          <div className="space-y-3">
            <div className="bg-slate-900 border border-emerald-500/30 rounded-2xl p-4 space-y-4 shadow-xl">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <span className="text-[10px] text-emerald-400 font-mono tracking-widest uppercase">
                    Customer Acceptance Portal
                  </span>
                  <h2 className="text-base font-bold text-white">Apex Energy Proposal</h2>
                </div>
                <span className="text-xs font-mono bg-emerald-500/10 text-emerald-300 px-2 py-0.5 rounded border border-emerald-500/20">
                  Version {offer?.versionNumber}
                </span>
              </div>

              <div className="text-xs text-slate-300 space-y-2 leading-relaxed">
                <p>
                  <strong>Prepared for:</strong> {state?.customer.name} ({state?.customer.phoneNumber})
                </p>
                <p>
                  <strong>Address:</strong> {state?.customer.address || 'Sandton, Johannesburg'}
                </p>
                <p className="bg-slate-950 p-2.5 rounded-xl border border-slate-800">
                  {offer?.scopeSummary}
                </p>
              </div>

              {/* Deliverables & Exclusions */}
              <div className="space-y-2">
                <h4 className="text-[11px] font-bold text-white uppercase tracking-wider">
                  Agreed Deliverables:
                </h4>
                <ul className="text-xs text-slate-300 space-y-1">
                  {offer?.deliverables.map((d, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{d}</span>
                    </li>
                  ))}
                </ul>

                <h4 className="text-[11px] font-bold text-rose-400 uppercase tracking-wider pt-2">
                  Explicit Exclusions:
                </h4>
                <ul className="text-xs text-slate-400 space-y-1">
                  {offer?.exclusions.map((e, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <span className="text-rose-400 font-bold">•</span>
                      <span>{e}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Financial Breakdown */}
              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-1 text-xs">
                <div className="flex justify-between text-slate-400">
                  <span>Subtotal</span>
                  <span className="font-mono">{formatZAR(offer?.subtotalCents || 0)}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>VAT (15%)</span>
                  <span className="font-mono">{formatZAR(offer?.vatCents || 0)}</span>
                </div>
                <div className="flex justify-between font-bold text-white pt-1 border-t border-slate-800">
                  <span>Total Amount</span>
                  <span className="font-mono text-emerald-400">{formatZAR(offer?.totalCents || 0)}</span>
                </div>
                <div className="flex justify-between text-amber-300 font-semibold pt-1">
                  <span>Initial 50% Deposit Due</span>
                  <span className="font-mono">{formatZAR(offer?.depositCents || 0)}</span>
                </div>
              </div>

              {/* Acceptance Gate */}
              {offer?.status === 'CUSTOMER_ACCEPTED' ? (
                <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3 text-center space-y-1">
                  <div className="flex items-center justify-center gap-1.5 text-emerald-400 font-bold text-xs">
                    <CheckCircle2 className="w-4 h-4" /> Offer Accepted
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Terms accepted on {new Date(offer.acceptedAt || '').toLocaleDateString()}. Proceed to Payments tab for 50% deposit settlement.
                  </p>
                </div>
              ) : offer?.status === 'DISPATCHED' ? (
                <div className="space-y-3 pt-2 border-t border-slate-800">
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">Customer Signatory Name</label>
                    <input
                      type="text"
                      value={customerAcceptName}
                      onChange={(e) => setCustomerAcceptName(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <label className="flex items-start gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={customerAcceptAgreed}
                      onChange={(e) => setCustomerAcceptAgreed(e.target.checked)}
                      className="mt-0.5 rounded border-slate-700 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>
                      I accept the scope, deliverables, exclusions, and payment terms of Offer v{offer.versionNumber}.
                    </span>
                  </label>

                  <button
                    onClick={handleCustomerAcceptOffer}
                    disabled={actionLoading || !customerAcceptAgreed}
                    className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold py-2.5 px-4 rounded-xl text-xs transition-colors flex items-center justify-center gap-2 shadow-lg shadow-emerald-950"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Accept Offer v{offer.versionNumber} & Request Deposit
                  </button>
                </div>
              ) : (
                <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 text-center text-xs text-slate-400">
                  This offer is currently in <strong>{offer?.status}</strong> status. The owner must approve and dispatch the offer before customer acceptance can occur.
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: PAYMENTS & GATEWAYS (PAYSTACK SANDBOX & PAYPAL) */}
        {activeTab === 'PAYMENTS' && (
          <div className="space-y-3">
            {/* Payment Obligations Summary */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-emerald-400" />
                  <h2 className="text-xs font-bold text-white uppercase tracking-wider">
                    Payment Obligations
                  </h2>
                </div>
                <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                  Paystack Sandbox
                </span>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-[10px] text-slate-400 space-y-1">
                <div className="flex items-center gap-1.5 text-amber-300 font-semibold">
                  <Shield className="w-3.5 h-3.5" /> Strict Security Rules Enforced:
                </div>
                <ul className="list-disc list-inside space-y-0.5 text-slate-300">
                  <li>Owner must approve payment requests before checkout link generation.</li>
                  <li>Client redirects or screenshots NEVER mark payment as paid.</li>
                  <li>Only cryptographic HMAC-SHA512 webhook or server lookup verifies settlement.</li>
                  <li>Paid deposit marks ONLY the deposit obligation, not the whole job.</li>
                </ul>
              </div>

              {/* Deposit Obligation Card */}
              {depositObligation ? (
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-bold text-white block">{depositObligation.title}</span>
                      <span className="text-[10px] text-slate-400">Due: {depositObligation.dueDate}</span>
                    </div>
                    <div className="text-right">
                      <span className="font-mono font-bold text-white block">
                        {formatZAR(depositObligation.amountCents)}
                      </span>
                      <span
                        className={`text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded ${
                          depositObligation.status === 'PAID'
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                            : depositObligation.status === 'PENDING_CONFIRMATION'
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {depositObligation.status}
                      </span>
                    </div>
                  </div>

                  {/* Owner Approval Gate */}
                  {!depositObligation.isPaymentRequestApprovedByOwner && (
                    <button
                      onClick={() => handleApprovePaymentRequest(depositObligation.id)}
                      disabled={actionLoading}
                      className="w-full bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold py-2 px-3 rounded-lg transition-colors flex items-center justify-center gap-1.5"
                    >
                      <Lock className="w-3.5 h-3.5 text-amber-400" />
                      Approve Deposit Payment Request
                    </button>
                  )}

                  {/* Payment Link Generation Controls */}
                  {depositObligation.isPaymentRequestApprovedByOwner && depositObligation.status !== 'PAID' && (
                    <div className="space-y-2 pt-1 border-t border-slate-900">
                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          onClick={() => handleInitiatePayment(depositObligation.id, 'PAYSTACK')}
                          disabled={actionLoading}
                          className="bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-semibold py-2 px-1.5 rounded-lg transition-colors flex items-center justify-center gap-1 shadow-sm"
                        >
                          <CreditCard className="w-3 h-3" />
                          Paystack (ZAR)
                        </button>
                        <button
                          onClick={() => handleInitiatePayment(depositObligation.id, 'PAYPAL_ORDERS')}
                          disabled={actionLoading}
                          className="bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-semibold py-2 px-1.5 rounded-lg transition-colors flex items-center justify-center gap-1 shadow-sm"
                        >
                          <CreditCard className="w-3 h-3" />
                          PayPal Order
                        </button>
                        <button
                          onClick={() => handleInitiatePayment(depositObligation.id, 'PAYPAL_INVOICE')}
                          disabled={actionLoading}
                          className="bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-semibold py-2 px-1.5 rounded-lg transition-colors flex items-center justify-center gap-1 shadow-sm"
                        >
                          <FileText className="w-3 h-3" />
                          PayPal Invoice
                        </button>
                      </div>

                      {/* Webhook Sandbox Simulation Controls */}
                      <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 space-y-1.5">
                        <span className="text-[10px] text-slate-400 block font-semibold uppercase">
                          Sandbox Webhook Verification Test:
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleSimulateWebhook(depositObligation.id, false)}
                            disabled={actionLoading}
                            className="flex-1 bg-slate-800 hover:bg-slate-700 text-emerald-400 text-[10px] font-semibold py-1.5 px-2 rounded transition-colors flex items-center justify-center gap-1"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Simulate Verified Webhook
                          </button>
                          <button
                            onClick={() => handleSimulateWebhook(depositObligation.id, true)}
                            disabled={actionLoading}
                            className="flex-1 bg-slate-800 hover:bg-slate-700 text-amber-400 text-[10px] font-semibold py-1.5 px-2 rounded transition-colors flex items-center justify-center gap-1"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Test Replay Idempotency
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {depositObligation.status === 'PAID' && (
                    <div className="bg-emerald-500/10 border border-emerald-500/20 p-2 rounded-lg text-emerald-400 text-[11px] flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Deposit verified and settled. Job fulfilment now authorized.</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 text-center space-y-2 text-xs text-slate-400">
                  <p>
                    No payment obligations yet. Accept Offer v{offer?.versionNumber} in the{' '}
                    <span className="text-slate-200 font-semibold">Portal</span> tab to generate obligations.
                  </p>
                  <button
                    onClick={() => setActiveTab('CUSTOMER_VIEW')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold transition-colors"
                  >
                    Go to Portal <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Final Balance Obligation Card */}
              {balanceObligation && (
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-bold text-white block">{balanceObligation.title}</span>
                      <span className="text-[10px] text-slate-400">Due upon completion</span>
                    </div>
                    <div className="text-right">
                      <span className="font-mono font-bold text-white block">
                        {formatZAR(balanceObligation.amountCents)}
                      </span>
                      <span className="text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                        {balanceObligation.status}
                      </span>
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-500 italic">
                    Requires installation completion and handover verification before owner approval.
                  </p>
                </div>
              )}
            </div>

            {/* Payment Attempts History */}
            {(state?.attempts || []).length > 0 && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                  Payment Attempts & Gateway Links
                </h3>
                <div className="space-y-2">
                  {state?.attempts.map((att) => (
                    <div
                      key={att.id}
                      className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-emerald-400 font-semibold">{att.gateway}</span>
                          <span
                            className={`text-[9px] font-mono px-1.5 py-0.2 rounded border font-semibold ${
                              att.mode === 'REAL_PROVIDER_LIVE'
                                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                                : att.mode === 'REAL_PROVIDER_SANDBOX'
                                ? 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                                : 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                            }`}
                          >
                            {att.mode}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400">{att.providerStatus}</span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-400 truncate">
                        Ref: {att.reference} {att.invoiceNumber ? `| Inv #${att.invoiceNumber}` : ''}
                      </div>
                      {(att.checkoutUrl || att.invoiceUrl) && (
                        <div className="pt-1 flex items-center gap-2">
                          <button
                            onClick={() => copyToClipboard(att.checkoutUrl || att.invoiceUrl!, att.id)}
                            className="bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-medium py-1 px-2 rounded flex items-center gap-1"
                          >
                            {copiedId === att.id ? <CheckCircle2 className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                            Copy {att.gateway === 'PAYPAL_INVOICE' ? 'Invoice URL' : 'Checkout URL'}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 5: FULFILMENT & SCOPE CREEP DETECTOR */}
        {activeTab === 'FULFILMENT' && (
          <div className="space-y-3">
            {/* Milestones Card */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-blue-400" />
                  <h2 className="text-xs font-bold text-white uppercase tracking-wider">
                    Fulfilment Milestones
                  </h2>
                </div>
                <span className="text-[10px] font-semibold text-blue-300 bg-blue-500/10 px-2 py-0.5 rounded border border-blue-500/20">
                  Independent of Payment
                </span>
              </div>

              <div className="space-y-2">
                {(state?.milestones || []).map((m, idx) => (
                  <div
                    key={m.id}
                    className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <div className="font-semibold text-white">
                        {idx + 1}. {m.name}
                      </div>
                      <span
                        className={`text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded ${
                          m.status === 'COMPLETED'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : m.status === 'IN_PROGRESS'
                            ? 'bg-blue-500/20 text-blue-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {m.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">{m.description}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Gemini AI Scope Creep & Variation Detector */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                    AI Scope Creep & Variation Guard
                  </h3>
                </div>
                <span className="text-[10px] text-emerald-400 font-mono">Gemini 3.8 Flash</span>
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Paste an incoming customer request. Gemini verifies it against agreed deliverables and exclusions of Offer v{offer?.versionNumber}, checking the rate card to prevent unpriced work.
              </p>

              <div>
                <label className="text-[10px] text-slate-400 block mb-1">Incoming Message to Evaluate</label>
                <input
                  type="text"
                  value={scopeMessageInput}
                  onChange={(e) => setScopeMessageInput(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <button
                onClick={handleCheckScopeCreep}
                disabled={actionLoading}
                className="w-full bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold py-2 px-3 rounded-xl transition-colors flex items-center justify-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                Analyze Scope Compatibility
              </button>

              {scopeAnalysisResult && (
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-2 mt-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white">Analysis Result:</span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                        scopeAnalysisResult.isScopeChangeDetected
                          ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                          : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      }`}
                    >
                      {scopeAnalysisResult.isScopeChangeDetected ? 'Scope Change Detected' : 'Within Scope'}
                    </span>
                  </div>

                  <p className="text-slate-300 leading-relaxed text-[11px]">
                    {scopeAnalysisResult.conflictExplanation}
                  </p>

                  {scopeAnalysisResult.requiresOwnerPriceQuote && (
                    <div className="bg-amber-500/10 border border-amber-500/30 p-2 rounded-lg text-amber-300 text-[10px]">
                      ⚠️ Variation not in standard rate card. Owner must quote a custom price rather than guessing.
                    </div>
                  )}

                  <div className="pt-1">
                    <span className="text-[10px] text-slate-400 block mb-1 font-medium">
                      Recommended Owner Response (Copyable):
                    </span>
                    <div className="bg-slate-900 p-2.5 rounded-lg border border-slate-800 text-slate-200 text-[11px] leading-relaxed relative">
                      <p>{scopeAnalysisResult.draftOwnerResponse}</p>
                      <button
                        onClick={() => copyToClipboard(scopeAnalysisResult.draftOwnerResponse, 'scope_reply')}
                        className="mt-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-medium py-1 px-2 rounded flex items-center gap-1"
                      >
                        {copiedId === 'scope_reply' ? (
                          <>
                            <CheckCircle2 className="w-3 h-3 text-emerald-400" /> Copied!
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" /> Copy Response
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 6: REMINDERS, AUDIT & TESTS */}
        {activeTab === 'REMINDERS_AUDIT' && (
          <div className="space-y-3">
            {/* Outbound Copyable Messages Queue */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <PhoneOff className="w-4 h-4 text-amber-400" />
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                    Pending Outbound Messages Queue
                  </h3>
                </div>
                <span className="text-[10px] text-amber-300 font-mono bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                  {pendingOutboundMessages.length} Messages
                </span>
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Because WhatsApp is disconnected, all offers, clarification questions, payment links, and reminders are queued here as copyable text.
              </p>

              <div className="space-y-2">
                {pendingOutboundMessages.length === 0 ? (
                  <p className="text-xs text-slate-500 italic p-3 text-center bg-slate-950/50 rounded-xl border border-slate-800">
                    No pending outbound messages.
                  </p>
                ) : (
                  pendingOutboundMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-mono text-emerald-400 font-medium">To: {msg.to}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded font-mono font-semibold ${
                            msg.deliveryStatus === 'COPIED_MANUALLY'
                              ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                              : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                          }`}
                        >
                          {msg.deliveryStatus}
                        </span>
                      </div>

                      <p className="text-slate-200 whitespace-pre-wrap leading-relaxed bg-slate-900/60 p-2.5 rounded-lg border border-slate-850 font-sans text-[11px]">
                        {msg.copyableText || msg.text}
                      </p>

                      <div className="flex items-center gap-2 pt-1">
                        <button
                          onClick={() => copyToClipboard(msg.copyableText || msg.text, msg.id)}
                          className="bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold py-1.5 px-3 rounded-lg flex items-center gap-1.5 shadow-sm"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" /> Copied to Clipboard!
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" /> Copy Message Text
                            </>
                          )}
                        </button>

                        {msg.actionLink && (
                          <button
                            onClick={() => copyToClipboard(msg.actionLink!, `${msg.id}_link`)}
                            className="bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium py-1.5 px-2.5 rounded-lg flex items-center gap-1"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Copy Link Only
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Scheduled Reminders Engine */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                    Scheduled Reminder Engine
                  </h3>
                </div>
                <button
                  onClick={handleRunReminders}
                  disabled={actionLoading}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-semibold py-1 px-2 rounded-lg transition-colors"
                >
                  Evaluate Now
                </button>
              </div>

              <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800 text-[11px] text-slate-400 space-y-1">
                <div className="flex justify-between">
                  <span>Quiet Hours:</span>
                  <span className="font-mono text-slate-300">20:00 - 08:00 (SAST UTC+2)</span>
                </div>
                <div className="flex justify-between">
                  <span>Frequency Cap:</span>
                  <span className="font-mono text-slate-300">Max 1 reminder per 24 hours</span>
                </div>
                <div className="flex justify-between">
                  <span>Dispute / Scope Change Pause:</span>
                  <span className="text-emerald-400 font-semibold">Active</span>
                </div>
                <div className="flex justify-between">
                  <span>Escalation Rule:</span>
                  <span className="text-amber-400 font-semibold">Requires Owner Approval after 2 notices</span>
                </div>
              </div>
            </div>

            {/* Cryptographically Chained Activity Log */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                    Cryptographically Chained Activity Log
                  </h3>
                </div>
                <button
                  onClick={handleVerifyAuditChainLocal}
                  className={`text-[10px] font-mono px-2 py-0.5 rounded border transition-colors ${
                    auditVerification?.isValid === false
                      ? 'text-rose-300 bg-rose-500/10 border-rose-500/30'
                      : 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20 hover:bg-emerald-500/20'
                  }`}
                >
                  {auditVerification?.isValid === false ? 'Chain Tampered' : 'Verify SHA-256'}
                </button>
              </div>

              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {(state?.auditEvents || []).map((ev) => (
                  <div
                    key={ev.id}
                    className="p-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px] space-y-0.5"
                  >
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="font-bold text-emerald-400">{ev.action}</span>
                      <span className="text-slate-500 font-mono">
                        {new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <p className="text-slate-300 text-[10px]">{ev.detail}</p>
                    <div className="text-[9px] font-mono text-slate-500 truncate">
                      Hash: {ev.hash}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* POPIA Privacy Management */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-purple-400" />
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                    POPIA Section 23 / 24 Privacy
                  </h3>
                </div>
                <span className="text-[10px] text-purple-300 font-mono">South Africa</span>
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Export customer records or sanitize personal information under POPIA Section 24 while maintaining statutory financial audit compliance.
              </p>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleExportCustomerData}
                  disabled={actionLoading}
                  className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold py-2 px-3 rounded-xl transition-colors flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> Export Customer Data
                </button>
                <button
                  onClick={handleRedactCustomerPII}
                  disabled={actionLoading}
                  className="flex-1 bg-rose-950/40 hover:bg-rose-900/60 border border-rose-500/30 text-rose-300 text-xs font-semibold py-2 px-3 rounded-xl transition-colors flex items-center justify-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" /> De-identify PII
                </button>
              </div>
              {!backendAvailable && (
                <button
                  onClick={handleResetDemo}
                  className="w-full text-[10px] font-mono text-slate-400 hover:text-slate-200 py-1 border border-slate-800 rounded-lg transition-colors"
                >
                  Reset Local Demo Fixture
                </button>
              )}
            </div>

            {/* Secondary Link to Compliance / Pilot Spec */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="font-semibold text-slate-200">Compliance / Pilot Spec</div>
                <p className="text-[11px] text-slate-400 truncate">
                  View the 13-gate Go/No-Go checklist and optional sandbox evidence pack.
                </p>
              </div>
              <button
                onClick={() => setActiveTab('PILOT_VALIDATION')}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-mono shrink-0"
              >
                Open Spec →
              </button>
            </div>

            {/* Automated Integration Test Suite */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                    Evidence-Based Verification Test Suite
                  </h3>
                </div>
                <button
                  onClick={handleRunIntegrationTests}
                  disabled={isRunningTests}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold py-1.5 px-3 rounded-xl transition-colors flex items-center gap-1.5 shadow-md shadow-emerald-950"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRunningTests ? 'animate-spin' : ''}`} />
                  {isRunningTests ? 'Executing Test Suite...' : `Run All (${testReport?.totalTests || 16}) Tests`}
                </button>
              </div>

              {testReport && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-xs font-semibold p-2 rounded-lg bg-slate-950 border border-slate-800">
                    <span className="text-emerald-400">
                      Passed: {testReport.passedCount} / {testReport.totalTests}
                    </span>
                    <span className="text-slate-400 font-mono text-[10px]">
                      {new Date(testReport.timestamp).toLocaleTimeString()}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    {testReport.results.map((tr: any) => (
                      <div
                        key={tr.id}
                        className={`p-2.5 rounded-xl border text-xs space-y-1.5 ${
                          tr.passed
                            ? 'bg-emerald-950/10 border-emerald-500/20'
                            : 'bg-rose-950/20 border-rose-500/30'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-white">{tr.name}</span>
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase font-mono ${
                                tr.classification === 'SANDBOX VERIFIED'
                                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                  : tr.classification === 'PILOT_READY'
                                  ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                                  : tr.classification === 'NOT_VERIFIED'
                                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                  : 'bg-sky-500/20 text-sky-400 border border-sky-500/30'
                              }`}
                            >
                              {tr.classification || 'IMPLEMENTED'}
                            </span>
                            <span
                              className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase font-mono ${
                                tr.passed ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'
                              }`}
                            >
                              {tr.passed ? 'PASS' : 'FAIL'} ({tr.durationMs}ms)
                            </span>
                          </div>
                        </div>
                        <p className="text-[11px] text-slate-400">{tr.description}</p>
                        {tr.verificationEvidence && (
                          <div className="text-[10px] font-mono text-emerald-400/80 bg-slate-950/60 p-1.5 rounded border border-slate-800">
                            Evidence: {tr.verificationEvidence}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Legal Advisory Notice (South African SME Law) */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2 text-xs">
              <div className="flex items-center gap-2 text-slate-300 font-bold">
                <AlertCircle className="w-4 h-4 text-purple-400" />
                <span>Legal & Regulatory Advisory (Draft Specification)</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                All agreements, POPIA privacy notices, and cancellation terms presented in this prototype are draft models. Prior to customer-facing deployment, formal legal review and approval by an attorney admitted with the Legal Practice Council (LPC) of South Africa is required under the Consumer Protection Act 68 of 2008 and POPIA 4 of 2013.
              </p>
            </div>
          </div>
        )}
      </main>

      {/* Mobile-First Bottom Navigation Bar — Focused on Core Flow + Agent Bridge */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 bg-slate-900/95 border-t border-slate-800 backdrop-blur-md flex justify-center">
        <div className="w-full max-w-lg grid grid-cols-6 py-2 px-1 text-center">
          <button
            onClick={() => setActiveTab('ENQUIRY')}
            className={`flex flex-col items-center justify-center gap-1 py-1 rounded-lg transition-colors ${
              activeTab === 'ENQUIRY' ? 'text-emerald-400 font-bold' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <User className="w-4 h-4" />
            <span className="text-[9px]">Enquiry</span>
          </button>

          <button
            onClick={() => setActiveTab('OFFER')}
            className={`flex flex-col items-center justify-center gap-1 py-1 rounded-lg transition-colors ${
              activeTab === 'OFFER' ? 'text-emerald-400 font-bold' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span className="text-[9px]">Offer</span>
          </button>

          <button
            onClick={() => setActiveTab('CUSTOMER_VIEW')}
            className={`flex flex-col items-center justify-center gap-1 py-1 rounded-lg transition-colors ${
              activeTab === 'CUSTOMER_VIEW' ? 'text-emerald-400 font-bold' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Eye className="w-4 h-4" />
            <span className="text-[9px]">Portal</span>
          </button>

          <button
            onClick={() => setActiveTab('PAYMENTS')}
            className={`flex flex-col items-center justify-center gap-1 py-1 rounded-lg transition-colors ${
              activeTab === 'PAYMENTS' ? 'text-emerald-400 font-bold' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span className="text-[9px]">Settle</span>
          </button>

          <button
            onClick={() => setActiveTab('REMINDERS_AUDIT')}
            className={`flex flex-col items-center justify-center gap-1 py-1 rounded-lg transition-colors ${
              activeTab === 'REMINDERS_AUDIT' ? 'text-emerald-400 font-bold' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span className="text-[9px]">Audit</span>
          </button>

          <button
            onClick={() => setActiveTab('AGENT_BRIDGE')}
            className={`flex flex-col items-center justify-center gap-1 py-1 rounded-lg transition-colors ${
              activeTab === 'AGENT_BRIDGE' ? 'text-emerald-400 font-bold' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Terminal className="w-4 h-4" />
            <span className="text-[9px]">Agent</span>
          </button>
        </div>
      </nav>
    </div>
  );
}

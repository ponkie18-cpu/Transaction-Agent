import {
  GENESIS_PREVIOUS_HASH,
  calculate_offer_totals,
  computeOfferContentHash,
  createAuditEvent,
} from '../runtime/index.ts';
import type {
  Business,
  Customer,
  FulfilmentMilestone,
  Message,
  OfferVersion,
  ReminderPolicy,
  RuntimeLedgerState,
  Transaction,
} from '../runtime/index.ts';

export const APEX_BUSINESS_FIXTURE: Business = {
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
      unitPriceCents: 65000,
    },
    {
      id: 'rc_inverter_5kw',
      category: 'Equipment',
      name: '5kVA Hybrid Smart Solar Inverter',
      description: 'Pure sine wave, NRS 097 grid-tied certified with Wi-Fi dongle',
      unit: 'Unit',
      unitPriceCents: 1450000,
    },
    {
      id: 'rc_battery_5kwh',
      category: 'Equipment',
      name: '5.12kWh LiFePO4 Lithium Battery Storage',
      description: 'Wall-mount 0.5C battery with built-in BMS and warranty',
      unit: 'Unit',
      unitPriceCents: 1850000,
    },
    {
      id: 'rc_coc_cert',
      category: 'Compliance',
      name: 'Electrical Certificate of Compliance (CoC)',
      description: 'Department of Employment and Labour compliant installation testing',
      unit: 'Inspection',
      unitPriceCents: 180000,
    },
    {
      id: 'rc_surge_protection',
      category: 'Materials',
      name: 'AC/DC Surge Protection & Sub-DB Box',
      description: 'Type II lightning arrestor, double-pole isolators and breakers',
      unit: 'Kit',
      unitPriceCents: 320000,
    },
  ],
};

const DEMO_TRANSACTION_ID = 'tx_apex_2026_001';
const DEMO_OFFER_ID = 'ov_apex_2026_001_v1';

const DEMO_LINE_ITEMS = [
  {
    id: 'li_1',
    rateCardItemId: 'rc_inverter_5kw',
    name: '5kVA Hybrid Smart Solar Inverter',
    description: 'Pure sine wave, NRS 097 grid-tied certified with Wi-Fi dongle',
    quantity: 1,
    unitPriceCents: 1450000,
  },
  {
    id: 'li_2',
    rateCardItemId: 'rc_battery_5kwh',
    name: '5.12kWh LiFePO4 Lithium Battery Storage',
    description: 'Wall-mount 0.5C battery with built-in BMS and warranty',
    quantity: 1,
    unitPriceCents: 1850000,
  },
  {
    id: 'li_3',
    rateCardItemId: 'rc_surge_protection',
    name: 'AC/DC Surge Protection & Sub-DB Box',
    description: 'Type II lightning arrestor, double-pole isolators and breakers',
    quantity: 1,
    unitPriceCents: 320000,
  },
  {
    id: 'li_4',
    rateCardItemId: 'rc_labor_cert',
    name: 'Master Electrician Certified Labour',
    description: 'Site installation, DC string wiring, and DB board integration',
    quantity: 6,
    unitPriceCents: 65000,
  },
  {
    id: 'li_5',
    rateCardItemId: 'rc_coc_cert',
    name: 'Electrical Certificate of Compliance (CoC)',
    description: 'Department of Employment and Labour compliant installation testing',
    quantity: 1,
    unitPriceCents: 180000,
  },
];

const DEMO_STORAGE_KEY = 'tx_trust_agent_demo_state_v1';

/**
 * Create a fresh, cryptographically valid Apex Energy Solutions demo ledger state
 * completely in the browser using Web Crypto SHA-256 and BigInt minor-unit pricing.
 */
export async function createApexEnergyDemoState(): Promise<RuntimeLedgerState> {
  const now = Date.now();
  const createdIso = new Date(now - 86400000).toISOString();
  const customerCreatedIso = new Date(now - 86400000 * 2).toISOString();
  const validUntilIso = new Date(now + 86400000 * 30).toISOString();

  const business: Business = JSON.parse(JSON.stringify(APEX_BUSINESS_FIXTURE));

  const customer: Customer = {
    id: 'cust_thabo_01',
    businessId: business.id,
    name: 'Thabo Khumalo',
    phoneNumber: '+27825551234',
    email: 'thabo.khumalo@example.com',
    address: '14 Acacia Crescent, Sandton, 2196',
    country: 'South Africa',
    preferredCurrency: 'ZAR',
    optOutReminders: false,
    messagingConsent: true,
    createdAt: customerCreatedIso,
    updatedAt: customerCreatedIso,
  };

  const transaction: Transaction = {
    id: DEMO_TRANSACTION_ID,
    businessId: business.id,
    customerId: customer.id,
    title: '5kW Inverter & Backup Storage Installation',
    commercialStatus: 'OFFER_PENDING_APPROVAL',
    paymentStatus: 'UNPAID',
    fulfilmentStatus: 'NOT_STARTED',
    currentOfferVersionId: DEMO_OFFER_ID,
    currentOfferVersionNumber: 1,
    notes: 'Client enquiry received via manual intake for loadshedding protection in Sandton.',
    createdAt: createdIso,
    updatedAt: new Date(now).toISOString(),
  };

  const totals = calculate_offer_totals({
    lineItems: DEMO_LINE_ITEMS,
    vatRate: 15,
    depositPercentage: 50,
    currency: 'ZAR',
  });

  const offer: OfferVersion = {
    id: DEMO_OFFER_ID,
    transactionId: DEMO_TRANSACTION_ID,
    versionNumber: 1,
    scopeSummary:
      'Supply and installation of 5kVA hybrid solar inverter, 5.12kWh lithium battery backup system, sub-DB changeover switch, and Electrical Certificate of Compliance (CoC).',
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
    changeRequestTerms:
      'Any changes or additions to scope will be quoted as formal written variations bound to a new offer version and require written owner approval before commencement.',
    paymentTerms:
      '50% deposit required prior to equipment procurement and site mobilization. Balance of 50% payable strictly upon practical completion and CoC handover.',
    lineItems: totals.lineItems,
    subtotalCents: totals.subtotalCents,
    vatRate: totals.vatRate,
    vatCents: totals.vatCents,
    totalCents: totals.totalCents,
    depositPercentage: totals.depositPercentage,
    depositCents: totals.depositCents,
    balanceCents: totals.balanceCents,
    currency: totals.currency,
    status: 'DRAFT',
    contentHash: '',
    finalPaymentTrigger:
      'Electrical Certificate of Compliance (CoC) Handover and Inspection',
    validUntil: validUntilIso,
    createdAt: createdIso,
    updatedAt: createdIso,
  };
  offer.contentHash = await computeOfferContentHash(offer);

  const messages: Message[] = [
    {
      id: 'msg_001',
      businessId: business.id,
      providerMessageId: 'manual_intake_seed_001',
      channel: 'MANUAL',
      direction: 'INBOUND',
      from: '+27825551234',
      to: '+27115550190',
      text: 'Hi Apex Energy! My name is Thabo in Sandton. We suffer from frequent power cuts. Can you quote me for a 5kW inverter and battery backup system to keep our fridge, lights, and home office running? Also need a CoC certificate.',
      isForwarded: false,
      matchedTransactionId: DEMO_TRANSACTION_ID,
      matchingStatus: 'MATCHED',
      requiresVerification: false,
      deliveryStatus: 'NOT_CONNECTED',
      timestamp: createdIso,
    },
  ];

  const milestones: FulfilmentMilestone[] = [
    {
      id: 'fm_1',
      transactionId: DEMO_TRANSACTION_ID,
      name: 'Procurement & Staging',
      description: 'Inverter, lithium battery pack, and DB switchgear allocated and bench-tested',
      status: 'PENDING',
    },
    {
      id: 'fm_2',
      transactionId: DEMO_TRANSACTION_ID,
      name: 'Site Installation & Cable Run',
      description: 'Mounting equipment, AC/DC isolators, trunking, and battery connections',
      status: 'PENDING',
    },
    {
      id: 'fm_3',
      transactionId: DEMO_TRANSACTION_ID,
      name: 'Commissioning & CoC Inspection',
      description: 'System earth loop impedance testing, inverter programming, and CoC sign-off',
      status: 'PENDING',
    },
  ];

  const reminderPolicy: ReminderPolicy = {
    id: 'rp_1',
    transactionId: DEMO_TRANSACTION_ID,
    maxFrequencyHours: 24,
    quietHoursStartLocal: 20,
    quietHoursEndLocal: 8,
    pausedForDisputeOrChange: false,
    escalationRequiresApproval: true,
    reminderCount: 0,
  };

  const genesisAudit = await createAuditEvent({
    id: 'aud_001',
    businessId: business.id,
    transactionId: DEMO_TRANSACTION_ID,
    actor: 'BACKEND_SERVER',
    action: 'INITIALIZE_TRANSACTION_LEDGER',
    detail: 'Transaction record initialized from manual customer enquiry intake.',
    previousHash: GENESIS_PREVIOUS_HASH,
    timestamp: createdIso,
  });

  return {
    business,
    customer,
    transaction,
    offerVersions: [offer],
    acceptances: [],
    obligations: [],
    attempts: [],
    milestones,
    reminderPolicy,
    clarificationQuestions: [],
    messages,
    auditEvents: [genesisAudit],
    privacyRequests: [],
  };
}

/**
 * Reset the browser demo state to the clean Apex Energy Solutions fixture
 * and persist to localStorage when running in a browser.
 */
export async function resetDemoState(): Promise<RuntimeLedgerState> {
  const fresh = await createApexEnergyDemoState();
  saveDemoState(fresh);
  return fresh;
}

export function loadDemoState(): RuntimeLedgerState | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as RuntimeLedgerState;
  } catch {
    return null;
  }
}

export function saveDemoState(state: RuntimeLedgerState): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

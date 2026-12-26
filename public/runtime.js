// src/runtime/pricing.ts
function percentageToFraction(pct) {
  if (!Number.isFinite(pct) || pct < 0) {
    throw new Error(`INVALID_PERCENTAGE: Expected non-negative finite percentage, received ${pct}.`);
  }
  const raw = String(pct);
  const [intPart, fracPart = ""] = raw.split(".");
  const digits = `${intPart}${fracPart}`;
  const scale = 10n ** BigInt(fracPart.length);
  return {
    numerator: BigInt(digits),
    denominator: 100n * scale
  };
}
function mulDivRoundHalfUp(value, numerator, denominator) {
  const product = value * numerator;
  const half = denominator / 2n;
  return (product + half) / denominator;
}
function toSafeInt(value, label) {
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  const min = BigInt(Number.MIN_SAFE_INTEGER);
  if (value > max || value < min) {
    throw new Error(`INTEGER_OVERFLOW: ${label} exceeds JavaScript safe integer range.`);
  }
  return Number(value);
}
function calculateFinancials(items, vatRate = 15, depositPercentage = 50, currency = "ZAR") {
  let subtotal = 0n;
  const calculatedItems = items.map((item, idx) => {
    const qtyNum = Math.max(1, Math.round(item.quantity || 1));
    const unitPriceNum = Math.max(0, Math.round(item.unitPriceCents || 0));
    const qty = BigInt(qtyNum);
    const unitPrice = BigInt(unitPriceNum);
    const total2 = qty * unitPrice;
    subtotal += total2;
    return {
      id: item.id || `li_${idx + 1}_${Date.now()}`,
      rateCardItemId: item.rateCardItemId,
      name: item.name.trim(),
      description: item.description.trim(),
      quantity: toSafeInt(qty, "quantity"),
      unitPriceCents: toSafeInt(unitPrice, "unitPriceCents"),
      totalCents: toSafeInt(total2, "totalCents")
    };
  });
  const vatFrac = percentageToFraction(vatRate);
  const vat = mulDivRoundHalfUp(subtotal, vatFrac.numerator, vatFrac.denominator);
  const total = subtotal + vat;
  const depFrac = percentageToFraction(depositPercentage);
  const deposit = mulDivRoundHalfUp(total, depFrac.numerator, depFrac.denominator);
  const balance = total - deposit;
  return {
    lineItems: calculatedItems,
    subtotalCents: toSafeInt(subtotal, "subtotalCents"),
    vatRate,
    vatCents: toSafeInt(vat, "vatCents"),
    totalCents: toSafeInt(total, "totalCents"),
    depositPercentage,
    depositCents: toSafeInt(deposit, "depositCents"),
    balanceCents: toSafeInt(balance, "balanceCents"),
    currency: currency.toUpperCase()
  };
}
function calculate_offer_totals(input) {
  return calculateFinancials(
    input.lineItems,
    input.vatRate ?? 15,
    input.depositPercentage ?? 50,
    input.currency ?? "ZAR"
  );
}
function validateItemAgainstRateCards(name, rateCards) {
  const normalized = name.toLowerCase().trim();
  const match = rateCards.find(
    (rc) => rc.name.toLowerCase().includes(normalized) || normalized.includes(rc.name.toLowerCase())
  );
  if (match) {
    return { isMatched: true, matchedRate: match };
  }
  return { isMatched: false };
}

// src/runtime/audit.ts
var GENESIS_PREVIOUS_HASH = "0000000000000000000000000000000000000000000000000000000000000000";
function getSubtleCrypto() {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("WEB_CRYPTO_UNAVAILABLE: Standard Web Crypto API (crypto.subtle) is required.");
  }
  return subtle;
}
async function sha256Hex(content) {
  const encoder = new TextEncoder();
  const data = encoder.encode(content);
  const digest = await getSubtleCrypto().digest("SHA-256", data);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}
async function computeOfferContentHash(offer) {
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
    validUntil: offer.validUntil
  };
  return sha256Hex(JSON.stringify(payload));
}
async function createAuditEvent(params) {
  const timestamp = params.timestamp ?? (/* @__PURE__ */ new Date()).toISOString();
  const id = params.id ?? `aud_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const hash = await sha256Hex(
    `${params.previousHash}:${timestamp}:${params.actor}:${params.action}:${params.detail}`
  );
  return {
    id,
    businessId: params.businessId,
    transactionId: params.transactionId,
    actor: params.actor,
    action: params.action,
    detail: params.detail,
    previousHash: params.previousHash,
    hash,
    timestamp
  };
}
async function appendAuditEvent(events, businessId, actor, action, detail, transactionId) {
  const previousHash = events.length > 0 ? events[events.length - 1].hash : GENESIS_PREVIOUS_HASH;
  const event = await createAuditEvent({
    businessId,
    actor,
    action,
    detail,
    previousHash,
    transactionId
  });
  return {
    events: [...events, event],
    event
  };
}
async function verifyAuditChain(events) {
  if (events.length === 0) {
    return { isValid: true, totalEvents: 0, details: "Activity log is empty." };
  }
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const expectedPrevHash = i === 0 ? GENESIS_PREVIOUS_HASH : events[i - 1].hash;
    if (ev.previousHash !== expectedPrevHash) {
      return {
        isValid: false,
        totalEvents: events.length,
        tamperedEventId: ev.id,
        details: `Broken cryptographic chain at event ${ev.id}: previousHash does not match predecessor.`
      };
    }
    const recomputedHash = await sha256Hex(
      `${ev.previousHash}:${ev.timestamp}:${ev.actor}:${ev.action}:${ev.detail}`
    );
    if (ev.hash !== recomputedHash) {
      return {
        isValid: false,
        totalEvents: events.length,
        tamperedEventId: ev.id,
        details: `Hash tampering detected at event ${ev.id}: content has been modified. Expected ${recomputedHash}, found ${ev.hash}.`
      };
    }
  }
  return {
    isValid: true,
    totalEvents: events.length,
    details: "All cryptographic SHA-256 chain links and signatures in the activity log are intact and verified."
  };
}
async function verify_audit_chain(events) {
  return verifyAuditChain(events);
}

// src/runtime/workflow.ts
async function verifyOfferVersion(input) {
  const { offer, activeOfferVersionId, expectedDigest, requireStatus, nowIso } = input;
  if (!offer) {
    return {
      isValid: false,
      code: "OFFER_NOT_FOUND",
      reason: "Offer version does not exist."
    };
  }
  if (offer.status === "SUPERSEDED") {
    return {
      isValid: false,
      code: "OFFER_SUPERSEDED",
      reason: `Offer v${offer.versionNumber} has been superseded by a newer revision and cannot be used.`
    };
  }
  if (activeOfferVersionId && offer.id !== activeOfferVersionId) {
    return {
      isValid: false,
      code: "NOT_ACTIVE_VERSION",
      reason: `Offer v${offer.versionNumber} (${offer.id}) is not the active version (${activeOfferVersionId}).`
    };
  }
  if (requireStatus && offer.status !== requireStatus) {
    return {
      isValid: false,
      code: "INVALID_STATUS",
      reason: `Cannot proceed with offer in state ${offer.status}. Expected ${requireStatus}.`
    };
  }
  const nowMs = nowIso ? new Date(nowIso).getTime() : Date.now();
  if (offer.validUntil && new Date(offer.validUntil).getTime() < nowMs) {
    return {
      isValid: false,
      code: "OFFER_EXPIRED",
      reason: `OFFER_EXPIRED: Offer v${offer.versionNumber} expired on ${offer.validUntil}.`
    };
  }
  const recomputedDigest = await computeOfferContentHash(offer);
  if (offer.contentHash !== recomputedDigest) {
    return {
      isValid: false,
      code: "CONTENT_TAMPER_DETECTED",
      reason: "CONTENT_TAMPER_DETECTED: Stored hash does not match recomputed content hash.",
      expectedDigest: offer.contentHash,
      actualDigest: recomputedDigest
    };
  }
  if (expectedDigest && expectedDigest !== recomputedDigest) {
    return {
      isValid: false,
      code: "CONTENT_TAMPER_DETECTED",
      reason: "CONTENT_TAMPER_DETECTED: Provided digest does not match active offer content digest.",
      expectedDigest,
      actualDigest: recomputedDigest
    };
  }
  return {
    isValid: true,
    code: "OK",
    expectedDigest: offer.contentHash,
    actualDigest: recomputedDigest
  };
}
async function verify_offer_version(input) {
  return verifyOfferVersion(input);
}
async function updateOrCreateOfferVersion(params) {
  const { business, transaction, payload, actor = "OWNER" } = params;
  const offerVersions = params.offerVersions.map((o) => ({ ...o }));
  const currentIdx = offerVersions.findIndex((o) => o.id === transaction.currentOfferVersionId);
  const currentOffer = currentIdx >= 0 ? offerVersions[currentIdx] : void 0;
  const configuredVatRate = payload.vatRate ?? business.vatRate ?? 15;
  const configuredDepositPercentage = payload.depositPercentage ?? business.defaultDepositPercentage ?? 50;
  const configuredFinalTrigger = payload.finalPaymentTrigger || business.defaultFinalPaymentTrigger || "Final Deliverable Sign-off & Completion Handover";
  const financials = calculateFinancials(
    payload.lineItems,
    configuredVatRate,
    configuredDepositPercentage,
    business.currency || "ZAR"
  );
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const validityDays = payload.validityDays ?? 30;
  const validUntil = new Date(Date.now() + validityDays * 864e5).toISOString();
  let targetOffer;
  let isNewVersion = false;
  let nextTx = { ...transaction };
  let auditAction;
  let auditDetail;
  if (!currentOffer || currentOffer.status !== "DRAFT") {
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
      status: "DRAFT",
      contentHash: "",
      finalPaymentTrigger: configuredFinalTrigger,
      validUntil,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    targetOffer.contentHash = await computeOfferContentHash(targetOffer);
    if (currentOffer && currentOffer.status !== "CUSTOMER_ACCEPTED") {
      offerVersions[currentIdx] = {
        ...currentOffer,
        status: "SUPERSEDED",
        supersededAt: nowIso
      };
    }
    offerVersions.push(targetOffer);
    nextTx = {
      ...transaction,
      currentOfferVersionId: targetOffer.id,
      currentOfferVersionNumber: targetOffer.versionNumber,
      commercialStatus: "OFFER_PENDING_APPROVAL",
      updatedAt: nowIso
    };
    isNewVersion = true;
    auditAction = "OFFER_VERSION_CREATED_DRAFT";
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
      updatedAt: nowIso
    };
    targetOffer.contentHash = await computeOfferContentHash(targetOffer);
    offerVersions[currentIdx] = targetOffer;
    nextTx = { ...transaction, updatedAt: nowIso };
    auditAction = "OFFER_DRAFT_UPDATED";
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
    isNewVersion
  };
}
async function ownerApproveOfferVersion(params) {
  const offerVersions = params.offerVersions.map((o) => ({ ...o }));
  const idx = offerVersions.findIndex((o) => o.id === params.offerVersionId);
  const offer = idx >= 0 ? offerVersions[idx] : void 0;
  const check = await verifyOfferVersion({
    offer,
    activeOfferVersionId: params.transaction.currentOfferVersionId,
    requireStatus: "DRAFT"
  });
  if (!check.isValid || !offer) {
    throw new Error(check.reason || "Offer approval validation failed.");
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const approved = {
    ...offer,
    status: "OWNER_APPROVED",
    ownerApprovedAt: nowIso,
    updatedAt: nowIso
  };
  offerVersions[idx] = approved;
  const nextTx = {
    ...params.transaction,
    commercialStatus: "OFFER_PENDING_APPROVAL",
    updatedAt: nowIso
  };
  const { events } = await appendAuditEvent(
    params.auditEvents,
    nextTx.businessId,
    "OWNER",
    "OFFER_VERSION_APPROVED",
    `Owner approved Offer v${approved.versionNumber} (Content hash: ${approved.contentHash}). Scope & financial terms locked.`,
    nextTx.id
  );
  return { transaction: nextTx, offer: approved, offerVersions, auditEvents: events };
}
async function dispatchOfferVersion(params) {
  const offerVersions = params.offerVersions.map((o) => ({ ...o }));
  const idx = offerVersions.findIndex((o) => o.id === params.offerVersionId);
  const offer = idx >= 0 ? offerVersions[idx] : void 0;
  const check = await verifyOfferVersion({
    offer,
    activeOfferVersionId: params.transaction.currentOfferVersionId,
    requireStatus: "OWNER_APPROVED"
  });
  if (!check.isValid || !offer) {
    throw new Error(check.reason || `Cannot dispatch offer in state ${offer?.status}. Must be OWNER_APPROVED.`);
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const dispatched = {
    ...offer,
    status: "DISPATCHED",
    dispatchedAt: nowIso,
    updatedAt: nowIso
  };
  offerVersions[idx] = dispatched;
  const nextTx = {
    ...params.transaction,
    commercialStatus: "OFFER_DISPATCHED",
    updatedAt: nowIso
  };
  const baseUrl = params.appUrl || (typeof window !== "undefined" ? window.location.origin : "");
  const offerLink = `${baseUrl}/#customer-offer`;
  const copyableText = `Good day ${params.customer.name || "Customer"},

Please review your formal proposal from Apex Energy (Offer v${dispatched.versionNumber}):
${offerLink}

Total: R${(dispatched.totalCents / 100).toFixed(2)} (inc. ${dispatched.vatRate}% VAT). Required Deposit (${dispatched.depositPercentage}%): R${(dispatched.depositCents / 100).toFixed(2)}.
Valid Until: ${dispatched.validUntil ? dispatched.validUntil.split("T")[0] : "30 days"}.

Reply ACCEPT to proceed with the terms.`;
  const outbound = {
    id: `msg_disp_${Date.now()}`,
    businessId: nextTx.businessId,
    providerMessageId: `manual_disp_${Date.now()}`,
    channel: "MANUAL",
    direction: "OUTBOUND",
    from: "Apex Energy (Manual Dispatch)",
    to: `${params.customer.name} (${params.customer.phoneNumber})`,
    text: copyableText,
    isForwarded: false,
    matchedTransactionId: nextTx.id,
    matchingStatus: "MATCHED",
    requiresVerification: false,
    deliveryStatus: "NOT_CONNECTED",
    copyableText,
    actionLink: offerLink,
    timestamp: nowIso
  };
  const { events } = await appendAuditEvent(
    params.auditEvents,
    nextTx.businessId,
    "OWNER",
    "OFFER_VERSION_DISPATCHED",
    `Dispatched Offer v${dispatched.versionNumber} for customer review. Manual dispatch mode active; queued pending message with copyable link.`,
    nextTx.id
  );
  return {
    transaction: nextTx,
    offer: dispatched,
    offerVersions,
    messages: [...params.messages, outbound],
    auditEvents: events
  };
}
async function customerAcceptOfferVersion(params) {
  const offerVersions = params.offerVersions.map((o) => ({ ...o }));
  const idx = offerVersions.findIndex((o) => o.id === params.offerVersionId);
  const offer = idx >= 0 ? offerVersions[idx] : void 0;
  const check = await verifyOfferVersion({
    offer,
    activeOfferVersionId: params.transaction.currentOfferVersionId,
    expectedDigest: params.expectedDigest,
    requireStatus: "DISPATCHED"
  });
  if (!check.isValid || !offer) {
    throw new Error(check.reason || "Offer acceptance validation failed.");
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const acceptor = params.acceptedBy || params.customer.name || "Customer";
  const accepted = {
    ...offer,
    status: "CUSTOMER_ACCEPTED",
    acceptedAt: nowIso
  };
  offerVersions[idx] = accepted;
  const nextTx = {
    ...params.transaction,
    commercialStatus: "OFFER_ACCEPTED",
    paymentStatus: "DEPOSIT_REQUESTED",
    updatedAt: nowIso
  };
  const acceptance = {
    id: `acc_${Date.now()}`,
    transactionId: nextTx.id,
    offerVersionId: accepted.id,
    offerVersionNumber: accepted.versionNumber,
    acceptedBy: acceptor,
    channel: params.channel || "MANUAL_DISPATCH",
    acceptanceTimestamp: nowIso,
    explicitTermsDigest: `Customer ${acceptor} accepted terms of Offer v${accepted.versionNumber} (Content hash: ${accepted.contentHash}).`
  };
  const finalTrigger = accepted.finalPaymentTrigger || params.business.defaultFinalPaymentTrigger || "Final Deliverable Sign-off & Completion Handover";
  const depositObligation = {
    id: `obl_dep_${nextTx.id}_v${accepted.versionNumber}`,
    transactionId: nextTx.id,
    offerVersionId: accepted.id,
    obligationType: "DEPOSIT",
    title: `${accepted.depositPercentage}% Deposit for Offer v${accepted.versionNumber}`,
    amountCents: accepted.depositCents,
    currency: accepted.currency,
    status: "UNPAID",
    paidAmountCents: 0,
    dueDate: new Date(Date.now() + 864e5 * 3).toISOString().split("T")[0],
    isPaymentRequestApprovedByOwner: false,
    createdAt: nowIso,
    updatedAt: nowIso
  };
  const balanceObligation = {
    id: `obl_bal_${nextTx.id}_v${accepted.versionNumber}`,
    transactionId: nextTx.id,
    offerVersionId: accepted.id,
    obligationType: "FINAL_BALANCE",
    title: `Remaining Balance upon ${finalTrigger} for Offer v${accepted.versionNumber}`,
    amountCents: accepted.balanceCents,
    currency: accepted.currency,
    status: "UNPAID",
    paidAmountCents: 0,
    dueDate: new Date(Date.now() + 864e5 * 14).toISOString().split("T")[0],
    isPaymentRequestApprovedByOwner: false,
    createdAt: nowIso,
    updatedAt: nowIso
  };
  const { events } = await appendAuditEvent(
    params.auditEvents,
    nextTx.businessId,
    "CUSTOMER",
    "OFFER_ACCEPTED_BY_CUSTOMER",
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
    auditEvents: events
  };
}

// src/runtime/settlementBoundary.ts
var SUPPORTING_TYPES = [
  "SUPPORTING_REDIRECT",
  "SUPPORTING_MESSAGE",
  "SUPPORTING_SCREENSHOT",
  "SUPPORTING_BUYER_APPROVAL"
];
function checkSettlementBoundary(input) {
  const errors = [];
  const currentStatus = input.obligation.status;
  if (SUPPORTING_TYPES.includes(input.evidenceType)) {
    const msg = "NON_SETTLEMENT_GUARD: A callback redirect, customer WhatsApp message, screenshot, or PayPal order approval is supporting evidence only and can NEVER transition an obligation to PAID.";
    return {
      canSettle: false,
      resultingObligationStatus: currentStatus === "PAID" ? "PAID" : currentStatus,
      classification: "SUPPORTING_ONLY",
      errors: [msg],
      reason: msg
    };
  }
  if (input.mode === "LOCAL_TEST_EMULATOR") {
    errors.push(
      "EMULATOR_PROHIBITED: Payment attempt was executed under LOCAL_TEST_EMULATOR. Only REAL_PROVIDER_SANDBOX or REAL_PROVIDER_LIVE proofs may settle an obligation."
    );
  }
  if (!input.mode) {
    errors.push(
      "MISSING_EXECUTION_MODE: Explicit execution mode (REAL_PROVIDER_SANDBOX or REAL_PROVIDER_LIVE) is required."
    );
  }
  if (input.checkoutUrl && (input.checkoutUrl.includes("emulator-checkout") || input.checkoutUrl.includes("LOCAL_TEST_EMULATOR"))) {
    errors.push(
      "EMULATOR_PROHIBITED: Checkout URL was generated by LOCAL_TEST_EMULATOR and cannot satisfy real settlement verification."
    );
  }
  if (input.serverVerified !== true) {
    errors.push(
      "SERVER_VERIFICATION_REQUIRED: Obligation settlement requires explicit server-verified provider proof (webhook HMAC or server-side REST verification)."
    );
  }
  const ref = (input.providerReference || "").trim();
  if (!ref) {
    errors.push("MISSING_REFERENCE: Provider reference is required.");
  }
  if (input.verifiedAmountCents === void 0 || !Number.isInteger(input.verifiedAmountCents) || input.verifiedAmountCents !== input.obligation.amountCents) {
    errors.push(
      `AMOUNT_MISMATCH: Verified amount (${input.verifiedAmountCents ?? "undefined"} cents) does not match obligation amount (${input.obligation.amountCents} cents).`
    );
  }
  const expectedCurrency = input.obligation.currency.toUpperCase();
  const actualCurrency = (input.verifiedCurrency || "").toUpperCase();
  if (!actualCurrency || actualCurrency !== expectedCurrency) {
    errors.push(
      `CURRENCY_MISMATCH: Verified currency (${actualCurrency || "undefined"}) does not match obligation currency (${expectedCurrency}).`
    );
  }
  const statusUpper = (input.verifiedStatus || "").toUpperCase();
  const rawUpper = (input.rawPayloadText || "").toUpperCase();
  if (input.provider === "PAYSTACK") {
    if (ref && !ref.startsWith("pstk_")) {
      errors.push(
        'INVALID_PAYSTACK_REFERENCE: Paystack settlement reference must start with "pstk_".'
      );
    }
    const isPaystackSettled = statusUpper === "CHARGE.SUCCESS" || statusUpper === "SUCCESS" || rawUpper.includes("CHARGE.SUCCESS");
    if (!isPaystackSettled) {
      errors.push(
        `PAYSTACK_NOT_SETTLED: Verified status "${input.verifiedStatus || ""}" does not confirm charge.success / success.`
      );
    }
  } else if (input.provider === "PAYPAL_ORDERS") {
    const isCaptured = statusUpper === "COMPLETED" || rawUpper.includes("COMPLETED");
    if (!isCaptured) {
      errors.push(
        `PAYPAL_ORDER_NOT_CAPTURED: PayPal Order status "${input.verifiedStatus || ""}" is not COMPLETED. Buyer approval alone never settles an obligation.`
      );
    }
  } else if (input.provider === "PAYPAL_INVOICE") {
    const isInvoicePaid = statusUpper === "PAID" || statusUpper === "MARKED_AS_PAID" || rawUpper.includes('"PAID"') || rawUpper.includes("MARKED_AS_PAID");
    if (!isInvoicePaid) {
      errors.push(
        `PAYPAL_INVOICE_UNPAID: PayPal Invoice status "${input.verifiedStatus || ""}" is not PAID.`
      );
    }
  }
  if (errors.length > 0) {
    return {
      canSettle: false,
      resultingObligationStatus: currentStatus,
      classification: "REJECTED",
      errors,
      reason: errors[0]
    };
  }
  return {
    canSettle: true,
    resultingObligationStatus: "PAID",
    classification: "SETTLEMENT_ALLOWED",
    errors: [],
    reason: `Server-verified ${input.provider} [${input.mode}] proof accepted for obligation ${input.obligation.id}.`
  };
}
function check_settlement_boundary(input) {
  return checkSettlementBoundary(input);
}

// src/runtime/popia.ts
async function exportCustomerData(params) {
  const customer = params.customers.find((c) => c.id === params.customerId);
  if (!customer) {
    throw new Error(`Customer ${params.customerId} not found.`);
  }
  const customerTxs = params.transactions.filter((t) => t.customerId === params.customerId);
  const txIds = customerTxs.map((t) => t.id);
  const messages = params.messages.filter(
    (m) => m.from === customer.phoneNumber || m.to === customer.phoneNumber || m.matchedTransactionId && txIds.includes(m.matchedTransactionId)
  );
  const obligations = params.obligations.filter((o) => txIds.includes(o.transactionId));
  const relevantAudits = params.auditEvents.filter(
    (a) => a.transactionId && txIds.includes(a.transactionId)
  );
  const { events: updatedAuditEvents } = await appendAuditEvent(
    params.auditEvents,
    customer.businessId,
    "BACKEND_SERVER",
    "POPIA_DATA_SUBJECT_ACCESS_REQUEST_PROCESSED",
    `Processed POPIA Section 23 access request for customer ID: ${params.customerId}. Exported records.`,
    customerTxs[0]?.id
  );
  return {
    customer,
    messages,
    transactions: customerTxs,
    obligations,
    auditEvents: relevantAudits,
    updatedAuditEvents
  };
}
async function redactCustomerPII(input) {
  const reason = input.reason ?? "Data subject requested erasure under POPIA Section 24";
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
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  customers[customerIdx] = {
    ...customer,
    name: `[DE-IDENTIFIED ${pseudonymizedToken}]`,
    phoneNumber: "+27000000000",
    email: `${pseudonymizedToken.toLowerCase()}@popia-deidentified.internal`,
    address: "[DE-IDENTIFIED]",
    optOutReminders: true,
    messagingConsent: false,
    updatedAt: nowIso
  };
  let redactedMessages = 0;
  const messages = input.messages.map((msg) => {
    let changed = false;
    const next = { ...msg };
    if (next.from === originalPhone) {
      next.from = "+27000000000";
      next.text = "[MESSAGE TEXT REDACTED UNDER POPIA RIGHT TO BE FORGOTTEN]";
      changed = true;
      redactedMessages++;
    }
    if (next.to === originalPhone) {
      next.to = "+27000000000";
      changed = true;
      redactedMessages++;
    }
    return changed ? next : msg;
  });
  const customerTxs = input.transactions.filter((t) => t.customerId === input.customerId);
  const txIds = customerTxs.map((t) => t.id);
  const preservedObligations = input.obligations.filter((o) => txIds.includes(o.transactionId));
  const preservedTotalCents = preservedObligations.reduce((sum, o) => sum + o.amountCents, 0);
  const privReq = {
    id: `pr_${Date.now()}`,
    businessId: customer.businessId,
    customerId: input.customerId,
    requestType: "DELETION_REDACTION",
    status: "COMPLETED",
    requestedAt: nowIso,
    completedAt: nowIso,
    details: reason,
    redactedRecordsCount: redactedMessages + 1
  };
  const { events: auditEvents } = await appendAuditEvent(
    input.auditEvents,
    customer.businessId,
    "BACKEND_SERVER",
    "POPIA_DATA_SUBJECT_DEIDENTIFICATION_EXECUTED",
    `POPIA Section 24 de-identification completed for customer ${originalName}. Customer personal data pseudonymized as ${pseudonymizedToken}. ${redactedMessages} messages sanitized. Financial obligations (${preservedObligations.length} items), tax/VAT line items, and cryptographically chained activity records were strictly preserved in accordance with SARS Tax Administration Act (Sec 29) 5-year retention requirements.`,
    customerTxs[0]?.id
  );
  return {
    status: "COMPLETED",
    customerId: input.customerId,
    pseudonymizedToken,
    redactedRecordsCount: redactedMessages + 1,
    preservedFinancialRecordsCount: preservedObligations.length,
    preservedTotalCents,
    customers,
    messages,
    obligations: input.obligations.map((o) => ({ ...o })),
    privacyRequests: [...input.privacyRequests, privReq],
    auditEvents
  };
}
async function redact_pii_popia(input) {
  return redactCustomerPII(input);
}

// src/runtime/browserHook.ts
var TRANSACTION_TRUST_AGENT_ID = "urn:agent:transaction-trust-agent:v1";
var TRANSACTION_TRUST_AGENT_VERSION = "1.0.0";
var RUNTIME_ACTIONS = {
  calculate_offer_totals,
  verify_offer_version,
  check_settlement_boundary,
  redact_pii_popia,
  verify_audit_chain
};
var ACTION_METADATA = [
  {
    name: "calculate_offer_totals",
    async: false,
    summary: "BigInt integer-cent subtotal, VAT, total, deposit, and balance split."
  },
  {
    name: "verify_offer_version",
    async: true,
    summary: "Active version pointer, lifecycle state, expiry, and SHA-256 digest check."
  },
  {
    name: "check_settlement_boundary",
    async: false,
    summary: "Non-settlement redirect guard rejecting supporting or emulator proofs."
  },
  {
    name: "redact_pii_popia",
    async: true,
    summary: "POPIA Sec 24 PII redaction preserving financial totals and audit chain."
  },
  {
    name: "verify_audit_chain",
    async: true,
    summary: "Web Crypto SHA-256 verification across every hash-chained audit event."
  }
];
function createTransactionTrustAgentHandle() {
  const registeredAdapters = [];
  const invoke = async (actionName, input) => {
    const start = typeof performance !== "undefined" ? performance.now() : Date.now();
    const fn = RUNTIME_ACTIONS[actionName];
    if (typeof fn !== "function") {
      const end = typeof performance !== "undefined" ? performance.now() : Date.now();
      return {
        ok: false,
        action: actionName,
        error: `UNKNOWN_ACTION: "${actionName}" is not exported by Transaction Trust Agent.`,
        durationMs: Math.round((end - start) * 100) / 100,
        runtime: "browser-esm"
      };
    }
    try {
      const result = await fn(input);
      const end = typeof performance !== "undefined" ? performance.now() : Date.now();
      return {
        ok: true,
        action: actionName,
        result,
        durationMs: Math.round((end - start) * 100) / 100,
        runtime: "browser-esm"
      };
    } catch (err) {
      const end = typeof performance !== "undefined" ? performance.now() : Date.now();
      return {
        ok: false,
        action: actionName,
        error: err?.message || String(err),
        durationMs: Math.round((end - start) * 100) / 100,
        runtime: "browser-esm"
      };
    }
  };
  const registerInto = (adapter) => {
    const map = { ...RUNTIME_ACTIONS };
    if (typeof adapter === "function") {
      adapter(map);
      return true;
    }
    if (adapter && typeof adapter.registerActions === "function") {
      adapter.registerActions(map);
      return true;
    }
    return false;
  };
  return {
    id: TRANSACTION_TRUST_AGENT_ID,
    name: "Transaction Trust Agent",
    version: TRANSACTION_TRUST_AGENT_VERSION,
    agentCardUrl: "/.well-known/agent-card.json",
    runtimeModuleUrl: "/runtime.js",
    actions: RUNTIME_ACTIONS,
    listActions: () => ACTION_METADATA.map((item) => ({ ...item })),
    invoke,
    registerInto,
    registeredAdapters
  };
}
function registerTransactionTrustAgent() {
  const handle = createTransactionTrustAgentHandle();
  if (typeof window === "undefined") {
    return handle;
  }
  window.__transactionTrustAgent = handle;
  if (typeof window.agenticWeb?.registerActions === "function") {
    handle.registerInto(window.agenticWeb);
    handle.registeredAdapters.push("window.agenticWeb.registerActions");
  }
  if (typeof window.openAgenticWeb?.registerActions === "function") {
    handle.registerInto(window.openAgenticWeb);
    handle.registeredAdapters.push("window.openAgenticWeb.registerActions");
  }
  if (typeof window.registerActions === "function") {
    handle.registerInto(window.registerActions);
    handle.registeredAdapters.push("window.registerActions");
  }
  try {
    window.dispatchEvent(
      new CustomEvent("transaction-trust-agent:ready", {
        detail: {
          id: handle.id,
          version: handle.version,
          actions: Object.keys(handle.actions),
          agentCardUrl: handle.agentCardUrl
        }
      })
    );
  } catch {
  }
  return handle;
}
export {
  GENESIS_PREVIOUS_HASH,
  RUNTIME_ACTIONS,
  TRANSACTION_TRUST_AGENT_ID,
  TRANSACTION_TRUST_AGENT_VERSION,
  appendAuditEvent,
  calculateFinancials,
  calculate_offer_totals,
  checkSettlementBoundary,
  check_settlement_boundary,
  computeOfferContentHash,
  createAuditEvent,
  createTransactionTrustAgentHandle,
  customerAcceptOfferVersion,
  dispatchOfferVersion,
  exportCustomerData,
  ownerApproveOfferVersion,
  redactCustomerPII,
  redact_pii_popia,
  registerTransactionTrustAgent,
  sha256Hex,
  updateOrCreateOfferVersion,
  validateItemAgainstRateCards,
  verifyAuditChain,
  verifyOfferVersion,
  verify_audit_chain,
  verify_offer_version
};

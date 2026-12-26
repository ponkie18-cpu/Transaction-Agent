import {
  db,
  computeOfferContentHash
} from './db.ts';
import type {
  OfferVersion,
  Transaction,
  PaymentObligation,
  Acceptance,
  AuditEvent,
  ClarificationQuestion,
  Business
} from './db.ts';
import { calculateFinancials } from './pricing.ts';

export class WorkflowEngine {
  /**
   * Modifies or proposes a revised offer.
   * If current version is already OWNER_APPROVED, DISPATCHED, or CUSTOMER_ACCEPTED,
   * a material change MUST create a new DRAFT version (e.g. v2) and invalidate prior approvals.
   * VAT rate and deposit percentage are configurable per business and per offer.
   */
  public static updateOrCreateOfferVersion(
    transactionId: string,
    payload: {
      scopeSummary: string;
      deliverables: string[];
      exclusions: string[];
      changeRequestTerms: string;
      paymentTerms: string;
      lineItems: Array<{
        name: string;
        description: string;
        quantity: number;
        unitPriceCents: number;
        rateCardItemId?: string;
      }>;
      vatRate?: number;
      depositPercentage?: number;
      finalPaymentTrigger?: string;
      validityDays?: number;
    },
    actor: AuditEvent['actor'] = 'OWNER'
  ): { transaction: Transaction; offer: OfferVersion; isNewVersion: boolean } {
    return db.mutate((draft) => {
      const tx = draft.transactions.find((t) => t.id === transactionId);
      if (!tx) throw new Error(`Transaction ${transactionId} not found.`);

      const business = draft.businesses.find((b) => b.id === tx.businessId) || draft.businesses[0];
      const configuredVatRate = payload.vatRate ?? (business ? business.vatRate : 15);
      const configuredDepositPercentage = payload.depositPercentage ?? (business ? business.defaultDepositPercentage : 50);
      const configuredFinalTrigger = payload.finalPaymentTrigger || 
        (business ? business.defaultFinalPaymentTrigger : 'Final Deliverable Sign-off & Completion Handover');

      const currentOffer = draft.offer_versions.find((o) => o.id === tx.currentOfferVersionId);
      const financials = calculateFinancials(
        payload.lineItems,
        configuredVatRate,
        configuredDepositPercentage,
        business?.currency || 'ZAR'
      );

      let targetOffer: OfferVersion;
      let isNewVersion = false;

      const validityDays = payload.validityDays ?? 30;
      const validUntil = new Date(Date.now() + validityDays * 86400000).toISOString();

      // Rule: If no offer or offer is locked/approved/accepted, material edit spawns next version in DRAFT
      if (!currentOffer || currentOffer.status !== 'DRAFT') {
        const nextVersionNum = currentOffer ? currentOffer.versionNumber + 1 : 1;
        const newOfferId = `ov_${tx.id}_v${nextVersionNum}`;
        targetOffer = {
          id: newOfferId,
          transactionId: tx.id,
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
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        targetOffer.contentHash = computeOfferContentHash(targetOffer);

        // Invalidate prior offer if active
        if (currentOffer && currentOffer.status !== 'CUSTOMER_ACCEPTED') {
          currentOffer.status = 'SUPERSEDED';
          currentOffer.supersededAt = new Date().toISOString();
        }

        draft.offer_versions.push(targetOffer);
        tx.currentOfferVersionId = targetOffer.id;
        tx.currentOfferVersionNumber = targetOffer.versionNumber;
        tx.commercialStatus = 'OFFER_PENDING_APPROVAL';
        tx.updatedAt = new Date().toISOString();
        isNewVersion = true;

        db.appendAuditEvent(
          tx.businessId,
          actor,
          'OFFER_VERSION_CREATED_DRAFT',
          `Offer version v${targetOffer.versionNumber} created in DRAFT (Deposit: ${targetOffer.depositPercentage}%, VAT: ${targetOffer.vatRate}%, Final Trigger: "${targetOffer.finalPaymentTrigger}"). Prior approval invalidated for revised scope.`,
          tx.id
        );
      } else {
        // Updating an existing DRAFT version
        currentOffer.scopeSummary = payload.scopeSummary;
        currentOffer.deliverables = payload.deliverables;
        currentOffer.exclusions = payload.exclusions;
        currentOffer.changeRequestTerms = payload.changeRequestTerms;
        currentOffer.paymentTerms = payload.paymentTerms;
        currentOffer.lineItems = financials.lineItems;
        currentOffer.subtotalCents = financials.subtotalCents;
        currentOffer.vatRate = financials.vatRate;
        currentOffer.vatCents = financials.vatCents;
        currentOffer.totalCents = financials.totalCents;
        currentOffer.depositPercentage = financials.depositPercentage;
        currentOffer.depositCents = financials.depositCents;
        currentOffer.balanceCents = financials.balanceCents;
        currentOffer.finalPaymentTrigger = configuredFinalTrigger;
        currentOffer.validUntil = validUntil;
        currentOffer.updatedAt = new Date().toISOString();
        currentOffer.contentHash = computeOfferContentHash(currentOffer);

        targetOffer = currentOffer;
        tx.updatedAt = new Date().toISOString();

        db.appendAuditEvent(
          tx.businessId,
          actor,
          'OFFER_DRAFT_UPDATED',
          `Offer version v${currentOffer.versionNumber} draft modified. Subtotal: R${(financials.subtotalCents / 100).toFixed(2)}. Final Trigger: "${configuredFinalTrigger}".`,
          tx.id
        );
      }

      return { transaction: tx, offer: targetOffer, isNewVersion };
    });
  }

  /**
   * 1. Owner Offer Approval: Binds approval to the exact offer version and content hash.
   */
  public static ownerApproveOffer(transactionId: string, offerVersionId: string): OfferVersion {
    return db.mutate((draft) => {
      const tx = draft.transactions.find((t) => t.id === transactionId);
      if (!tx) throw new Error(`Transaction ${transactionId} not found.`);

      const offer = draft.offer_versions.find((o) => o.id === offerVersionId);
      if (!offer) throw new Error(`Offer version ${offerVersionId} not found.`);

      // Verify content hash matches recalculation to ensure tamper resistance
      const currentHash = computeOfferContentHash(offer);
      if (offer.contentHash !== currentHash) {
        throw new Error('CONTENT_TAMPER_DETECTED: Stored hash does not match recomputed content hash.');
      }

      offer.status = 'OWNER_APPROVED';
      offer.ownerApprovedAt = new Date().toISOString();
      offer.updatedAt = new Date().toISOString();

      tx.commercialStatus = 'OFFER_PENDING_APPROVAL'; // remains pending dispatch
      tx.updatedAt = new Date().toISOString();

      db.appendAuditEvent(
        tx.businessId,
        'OWNER',
        'OFFER_VERSION_APPROVED',
        `Owner approved Offer v${offer.versionNumber} (Content hash: ${offer.contentHash}). Scope & financial terms locked.`,
        tx.id
      );

      return offer;
    });
  }

  /**
   * 2. Dispatch Offer: Transition from OWNER_APPROVED -> DISPATCHED.
   * When WhatsApp is disconnected, creates a pending outbound message with status 'NOT_CONNECTED'
   * and prepares copyable review text.
   */
  public static dispatchOffer(transactionId: string, offerVersionId: string): OfferVersion {
    return db.mutate((draft) => {
      const tx = draft.transactions.find((t) => t.id === transactionId);
      if (!tx) throw new Error(`Transaction ${transactionId} not found.`);

      const offer = draft.offer_versions.find((o) => o.id === offerVersionId);
      if (!offer) throw new Error(`Offer version ${offerVersionId} not found.`);

      if (offer.status !== 'OWNER_APPROVED') {
        throw new Error(`Cannot dispatch offer in state ${offer.status}. Must be OWNER_APPROVED.`);
      }

      offer.status = 'DISPATCHED';
      offer.dispatchedAt = new Date().toISOString();
      offer.updatedAt = new Date().toISOString();

      tx.commercialStatus = 'OFFER_DISPATCHED';
      tx.updatedAt = new Date().toISOString();

      const customer = draft.customers.find((c) => c.id === tx.customerId);
      const appUrl = process.env.APP_URL || 'http://localhost:3000';
      const offerLink = `${appUrl}/#customer-offer`;

      const copyableText = `Good day ${customer?.name || 'Customer'},\n\nPlease review your formal proposal from Apex Energy (Offer v${offer.versionNumber}):\n${offerLink}\n\nTotal: R${(offer.totalCents / 100).toFixed(2)} (inc. ${offer.vatRate}% VAT). Required Deposit (${offer.depositPercentage}%): R${(offer.depositCents / 100).toFixed(2)}.\nValid Until: ${offer.validUntil ? offer.validUntil.split('T')[0] : '30 days'}.\n\nReply ACCEPT to proceed with the terms.`;

      draft.messages.push({
        id: `msg_disp_${Date.now()}`,
        businessId: tx.businessId,
        providerMessageId: `manual_disp_${Date.now()}`,
        channel: 'WHATSAPP',
        direction: 'OUTBOUND',
        from: 'Apex Energy (Manual Dispatch)',
        to: customer ? `${customer.name} (${customer.phoneNumber})` : 'Customer',
        text: copyableText,
        isForwarded: false,
        matchedTransactionId: tx.id,
        matchingStatus: 'MATCHED',
        requiresVerification: false,
        deliveryStatus: 'NOT_CONNECTED',
        copyableText,
        actionLink: offerLink,
        timestamp: new Date().toISOString(),
      });

      db.appendAuditEvent(
        tx.businessId,
        'OWNER',
        'OFFER_VERSION_DISPATCHED',
        `Dispatched Offer v${offer.versionNumber} for customer review. WhatsApp is disconnected; queued pending message with copyable link.`,
        tx.id
      );

      return offer;
    });
  }

  /**
   * 3. Customer Acceptance of Offer:
   * Validates expiry date, locks terms, transitions to OFFER_ACCEPTED, and creates
   * DEPOSIT and FINAL_BALANCE payment obligations with template-specific trigger.
   */
  public static customerAcceptOffer(
    transactionId: string,
    offerVersionId: string,
    channel: string = 'MANUAL_DISPATCH',
    acceptedBy?: string
  ): { acceptance: Acceptance; obligation: PaymentObligation } {
    return db.mutate((draft) => {
      const tx = draft.transactions.find((t) => t.id === transactionId);
      if (!tx) throw new Error(`Transaction ${transactionId} not found.`);

      const offer = draft.offer_versions.find((o) => o.id === offerVersionId);
      if (!offer) throw new Error(`Offer version ${offerVersionId} not found.`);

      // Expiry validation check
      if (offer.validUntil && new Date(offer.validUntil).getTime() < Date.now()) {
        throw new Error(`OFFER_EXPIRED: Offer v${offer.versionNumber} expired on ${offer.validUntil}. Customer cannot accept an expired offer.`);
      }

      if (offer.status !== 'DISPATCHED') {
        throw new Error(`Cannot accept offer unless it is in DISPATCHED state. Current status: ${offer.status}.`);
      }

      const customer = draft.customers.find((c) => c.id === tx.customerId);
      const business = draft.businesses.find((b) => b.id === tx.businessId) || draft.businesses[0];
      const acceptor = acceptedBy || (customer ? customer.name : 'Customer');

      offer.status = 'CUSTOMER_ACCEPTED';
      offer.acceptedAt = new Date().toISOString();

      tx.commercialStatus = 'OFFER_ACCEPTED';
      tx.paymentStatus = 'DEPOSIT_REQUESTED';
      tx.updatedAt = new Date().toISOString();

      const acceptance: Acceptance = {
        id: `acc_${Date.now()}`,
        transactionId: tx.id,
        offerVersionId: offer.id,
        offerVersionNumber: offer.versionNumber,
        acceptedBy: acceptor,
        channel,
        acceptanceTimestamp: new Date().toISOString(),
        explicitTermsDigest: `Customer ${acceptor} accepted terms of Offer v${offer.versionNumber} (Content hash: ${offer.contentHash}).`,
      };
      draft.acceptances.push(acceptance);

      // Create DEPOSIT Payment Obligation (Starts unapproved for link generation)
      const depositObligation: PaymentObligation = {
        id: `obl_dep_${tx.id}_v${offer.versionNumber}`,
        transactionId: tx.id,
        offerVersionId: offer.id,
        obligationType: 'DEPOSIT',
        title: `${offer.depositPercentage}% Deposit for Offer v${offer.versionNumber}`,
        amountCents: offer.depositCents,
        currency: offer.currency,
        status: 'UNPAID',
        paidAmountCents: 0,
        dueDate: new Date(Date.now() + 86400000 * 3).toISOString().split('T')[0],
        isPaymentRequestApprovedByOwner: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      // Create FINAL_BALANCE Payment Obligation with template-specific finalPaymentTrigger
      const finalTrigger = offer.finalPaymentTrigger || 
        business?.defaultFinalPaymentTrigger || 
        'Final Deliverable Sign-off & Completion Handover';

      const balanceObligation: PaymentObligation = {
        id: `obl_bal_${tx.id}_v${offer.versionNumber}`,
        transactionId: tx.id,
        offerVersionId: offer.id,
        obligationType: 'FINAL_BALANCE',
        title: `Remaining Balance upon ${finalTrigger} for Offer v${offer.versionNumber}`,
        amountCents: offer.balanceCents,
        currency: offer.currency,
        status: 'UNPAID',
        paidAmountCents: 0,
        dueDate: new Date(Date.now() + 86400000 * 14).toISOString().split('T')[0],
        isPaymentRequestApprovedByOwner: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      draft.payment_obligations.push(depositObligation, balanceObligation);

      db.appendAuditEvent(
        tx.businessId,
        'CUSTOMER',
        'OFFER_ACCEPTED_BY_CUSTOMER',
        `Customer ${acceptor} accepted Offer v${offer.versionNumber}. Deposit obligation created for R${(offer.depositCents / 100).toFixed(2)} (${offer.depositPercentage}%). Final balance obligation created upon "${finalTrigger}". Requires owner approval before link dispatch.`,
        tx.id
      );

      return { acceptance, obligation: depositObligation };
    });
  }

  /**
   * 4. Owner Payment-Request Approval:
   * Explicit gate before any payment link can be generated or sent.
   */
  public static approvePaymentRequest(obligationId: string): PaymentObligation {
    return db.mutate((draft) => {
      const obligation = draft.payment_obligations.find((o) => o.id === obligationId);
      if (!obligation) throw new Error(`Obligation ${obligationId} not found.`);

      const tx = draft.transactions.find((t) => t.id === obligation.transactionId);
      if (!tx) throw new Error(`Transaction ${obligation.transactionId} not found.`);

      obligation.isPaymentRequestApprovedByOwner = true;
      obligation.paymentRequestApprovedAt = new Date().toISOString();
      obligation.updatedAt = new Date().toISOString();

      db.appendAuditEvent(
        tx.businessId,
        'OWNER',
        'PAYMENT_REQUEST_APPROVED',
        `Owner approved payment request for obligation: ${obligation.title} (Amount: R${(obligation.amountCents / 100).toFixed(2)}). Payment link can now be issued.`,
        tx.id
      );

      return obligation;
    });
  }

  /**
   * 5. Record Payment Link Dispatch:
   * When WhatsApp is disconnected, creates a pending outbound message with status 'NOT_CONNECTED'
   * and copyable payment link and text.
   */
  public static recordPaymentLinkDispatched(obligationId: string, checkoutUrl: string): PaymentObligation {
    return db.mutate((draft) => {
      const obligation = draft.payment_obligations.find((o) => o.id === obligationId);
      if (!obligation) throw new Error(`Obligation ${obligationId} not found.`);

      if (!obligation.isPaymentRequestApprovedByOwner) {
        throw new Error('Cannot dispatch payment link without explicit owner payment-request approval!');
      }

      obligation.paymentLinkDispatchedAt = new Date().toISOString();
      obligation.updatedAt = new Date().toISOString();

      const tx = draft.transactions.find((t) => t.id === obligation.transactionId);
      const customer = draft.customers.find((c) => c.id === tx?.customerId);

      const copyableText = `Good day ${customer?.name || 'Customer'},\n\nPlease find your secure payment link for ${obligation.title} (R${(obligation.amountCents / 100).toFixed(2)}):\n${checkoutUrl}\n\nDue Date: ${obligation.dueDate}. Thank you for choosing Apex Energy!`;

      draft.messages.push({
        id: `msg_pay_${Date.now()}`,
        businessId: tx?.businessId || 'biz_apex_solar_01',
        providerMessageId: `manual_pay_${Date.now()}`,
        channel: 'WHATSAPP',
        direction: 'OUTBOUND',
        from: 'Apex Energy (Manual Dispatch)',
        to: customer ? `${customer.name} (${customer.phoneNumber})` : 'Customer',
        text: copyableText,
        isForwarded: false,
        matchedTransactionId: tx?.id,
        matchingStatus: 'MATCHED',
        requiresVerification: false,
        deliveryStatus: 'NOT_CONNECTED',
        copyableText,
        actionLink: checkoutUrl,
        timestamp: new Date().toISOString(),
      });

      if (tx) {
        db.appendAuditEvent(
          tx.businessId,
          'OWNER',
          'PAYMENT_LINK_DISPATCHED',
          `Dispatched payment link for ${obligation.title}. WhatsApp disconnected; queued copyable text and URL: ${checkoutUrl}`,
          tx.id
        );
      }

      return obligation;
    });
  }

  /**
   * 6. Owner Clarification Question Approval:
   * Owner approves a suggested clarification question, which creates a copyable outbound message.
   */
  public static ownerApproveClarificationQuestion(questionId: string): ClarificationQuestion {
    return db.mutate((draft) => {
      const q = draft.clarification_questions.find((item) => item.id === questionId);
      if (!q) throw new Error(`Clarification question ${questionId} not found.`);

      q.isApprovedByOwner = true;

      const tx = draft.transactions.find((t) => t.id === q.transactionId);
      const customer = draft.customers.find((c) => c.id === tx?.customerId);

      draft.messages.push({
        id: `msg_cq_${Date.now()}`,
        businessId: tx?.businessId || 'biz_apex_solar_01',
        providerMessageId: `manual_cq_${Date.now()}`,
        channel: 'WHATSAPP',
        direction: 'OUTBOUND',
        from: 'Apex Energy (Manual Dispatch)',
        to: customer ? `${customer.name} (${customer.phoneNumber})` : 'Customer',
        text: q.copyableText,
        isForwarded: false,
        matchedTransactionId: q.transactionId,
        matchingStatus: 'MATCHED',
        requiresVerification: false,
        deliveryStatus: 'NOT_CONNECTED',
        copyableText: q.copyableText,
        timestamp: new Date().toISOString(),
      });

      db.appendAuditEvent(
        tx?.businessId || 'biz_apex_solar_01',
        'OWNER',
        'CLARIFICATION_QUESTION_APPROVED',
        `Owner approved clarification question: "${q.question}". Queued as copyable text for manual dispatch.`,
        q.transactionId
      );

      return q;
    });
  }
}

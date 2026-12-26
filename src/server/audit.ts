import crypto from 'crypto';
import { db } from './db.ts';
import type { AuditEvent, PrivacyRequest } from './db.ts';

export class AuditAndPrivacyService {
  /**
   * Verify the integrity of the cryptographically chained activity log (SHA-256 hash chain)
   */
  public static verifyLedgerIntegrity(): {
    isValid: boolean;
    totalEvents: number;
    tamperedEventId?: string;
    details: string;
  } {
    const events = db.getSnapshot().audit_events;
    if (events.length === 0) {
      return { isValid: true, totalEvents: 0, details: 'Activity log is empty.' };
    }

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const expectedPrevHash =
        i === 0
          ? '0000000000000000000000000000000000000000000000000000000000000000'
          : events[i - 1].hash;

      if (ev.previousHash !== expectedPrevHash) {
        return {
          isValid: false,
          totalEvents: events.length,
          tamperedEventId: ev.id,
          details: `Broken cryptographic chain at event ${ev.id}: previousHash does not match predecessor.`,
        };
      }

      const recomputedHash = crypto
        .createHash('sha256')
        .update(`${ev.previousHash}:${ev.timestamp}:${ev.actor}:${ev.action}:${ev.detail}`)
        .digest('hex');

      if (ev.hash !== recomputedHash) {
        return {
          isValid: false,
          totalEvents: events.length,
          tamperedEventId: ev.id,
          details: `Hash tampering detected at event ${ev.id}: content has been modified. Expected ${recomputedHash}, found ${ev.hash}.`,
        };
      }
    }

    return {
      isValid: true,
      totalEvents: events.length,
      details: 'All cryptographic SHA-256 chain links and signatures in the activity log are intact and verified.',
    };
  }

  /**
   * POPIA Section 23: Data Subject Access / Export Request
   */
  public static exportCustomerData(customerId: string): {
    customer: any;
    messages: any[];
    transactions: any[];
    obligations: any[];
    auditEvents: AuditEvent[];
  } {
    const snap = db.getSnapshot();
    const customer = snap.customers.find((c) => c.id === customerId);
    if (!customer) throw new Error(`Customer ${customerId} not found.`);

    const customerTxs = snap.transactions.filter((t) => t.customerId === customerId);
    const txIds = customerTxs.map((t) => t.id);

    const messages = snap.messages.filter(
      (m) => m.from === customer.phoneNumber || m.to === customer.phoneNumber || (m.matchedTransactionId && txIds.includes(m.matchedTransactionId))
    );

    const obligations = snap.payment_obligations.filter((o) => txIds.includes(o.transactionId));
    const audits = snap.audit_events.filter((a) => a.transactionId && txIds.includes(a.transactionId));

    db.appendAuditEvent(
      customer.businessId,
      'BACKEND_SERVER',
      'POPIA_DATA_SUBJECT_ACCESS_REQUEST_PROCESSED',
      `Processed POPIA Section 23 access request for customer ID: ${customerId}. Exported records.`,
      customerTxs[0]?.id
    );

    return { customer, messages, transactions: customerTxs, obligations, auditEvents: audits };
  }

  /**
   * POPIA Section 24: Right of Correction / De-identification Workflow
   * Redacts PII (phone number, personal name, personal email, street address)
   * while strictly preserving statutory financial audit integrity, payment obligations,
   * invoice references, and tax records in accordance with South African Revenue Service
   * (SARS) Tax Administration Act Section 29 5-year statutory retention obligations.
   */
  public static redactCustomerPII(
    customerId: string,
    reason: string = 'Data subject requested erasure under POPIA Section 24'
  ): { status: string; customerId: string; redactedRecordsCount: number; preservedFinancialRecordsCount: number } {
    return db.mutate((draft) => {
      const customer = draft.customers.find((c) => c.id === customerId);
      if (!customer) throw new Error(`Customer ${customerId} not found.`);

      const originalPhone = customer.phoneNumber;
      const originalName = customer.name;
      const pseudonymizedToken = `REDACTED_${crypto.createHash('sha256').update(customerId).digest('hex').substring(0, 8)}`;

      customer.name = `[DE-IDENTIFIED ${pseudonymizedToken}]`;
      customer.phoneNumber = '+27000000000';
      customer.email = `${pseudonymizedToken.toLowerCase()}@popia-deidentified.internal`;
      customer.address = '[DE-IDENTIFIED]';
      customer.optOutReminders = true;
      customer.messagingConsent = false;
      customer.updatedAt = new Date().toISOString();

      let redactedMessages = 0;
      // Redact PII in message records
      for (const msg of draft.messages) {
        if (msg.from === originalPhone) {
          msg.from = '+27000000000';
          msg.text = '[MESSAGE TEXT REDACTED UNDER POPIA RIGHT TO BE FORGOTTEN]';
          redactedMessages++;
        }
        if (msg.to === originalPhone) {
          msg.to = '+27000000000';
          redactedMessages++;
        }
      }

      // Count preserved financial records
      const customerTxs = draft.transactions.filter((t) => t.customerId === customerId);
      const txIds = customerTxs.map((t) => t.id);
      const preservedObligations = draft.payment_obligations.filter((o) => txIds.includes(o.transactionId));

      // Record Privacy Request
      const privReq: PrivacyRequest = {
        id: `pr_${Date.now()}`,
        businessId: customer.businessId,
        customerId,
        requestType: 'DELETION_REDACTION',
        status: 'COMPLETED',
        requestedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        details: reason,
        redactedRecordsCount: redactedMessages + 1,
      };
      draft.privacy_requests.push(privReq);

      db.appendAuditEvent(
        customer.businessId,
        'BACKEND_SERVER',
        'POPIA_DATA_SUBJECT_DEIDENTIFICATION_EXECUTED',
        `POPIA Section 24 de-identification completed for customer ${originalName}. Customer personal data pseudonymized as ${pseudonymizedToken}. ${redactedMessages} messages sanitized. Financial obligations (${preservedObligations.length} items), tax/VAT line items, and cryptographically chained activity records were strictly preserved in accordance with SARS Tax Administration Act (Sec 29) 5-year retention requirements.`,
        customerTxs[0]?.id
      );

      return {
        status: 'COMPLETED',
        customerId,
        redactedRecordsCount: redactedMessages + 1,
        preservedFinancialRecordsCount: preservedObligations.length,
      };
    });
  }
}

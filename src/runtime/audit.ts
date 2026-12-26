import type { AuditActor, AuditEvent, OfferVersion } from './types.ts';

export const GENESIS_PREVIOUS_HASH =
  '0000000000000000000000000000000000000000000000000000000000000000';

export interface AuditChainVerificationResult {
  isValid: boolean;
  totalEvents: number;
  tamperedEventId?: string;
  details: string;
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WEB_CRYPTO_UNAVAILABLE: Standard Web Crypto API (crypto.subtle) is required.');
  }
  return subtle;
}

/**
 * Compute lowercase hex SHA-256 digest using the standard Web Crypto API.
 * Zero Node built-in imports; works identically in browsers and modern runtimes.
 */
export async function sha256Hex(content: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(content);
  const digest = await getSubtleCrypto().digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Compute canonical offer content digest matching the backend payload structure exactly.
 */
export async function computeOfferContentHash(offer: Partial<OfferVersion>): Promise<string> {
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
  return sha256Hex(JSON.stringify(payload));
}

export async function createAuditEvent(params: {
  businessId: string;
  actor: AuditActor;
  action: string;
  detail: string;
  previousHash: string;
  transactionId?: string;
  id?: string;
  timestamp?: string;
}): Promise<AuditEvent> {
  const timestamp = params.timestamp ?? new Date().toISOString();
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
    timestamp,
  };
}

export async function appendAuditEvent(
  events: AuditEvent[],
  businessId: string,
  actor: AuditActor,
  action: string,
  detail: string,
  transactionId?: string
): Promise<{ events: AuditEvent[]; event: AuditEvent }> {
  const previousHash = events.length > 0 ? events[events.length - 1].hash : GENESIS_PREVIOUS_HASH;
  const event = await createAuditEvent({
    businessId,
    actor,
    action,
    detail,
    previousHash,
    transactionId,
  });
  return {
    events: [...events, event],
    event,
  };
}

/**
 * Verify every SHA-256 chain link and event digest across the activity log.
 */
export async function verifyAuditChain(events: AuditEvent[]): Promise<AuditChainVerificationResult> {
  if (events.length === 0) {
    return { isValid: true, totalEvents: 0, details: 'Activity log is empty.' };
  }

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const expectedPrevHash = i === 0 ? GENESIS_PREVIOUS_HASH : events[i - 1].hash;

    if (ev.previousHash !== expectedPrevHash) {
      return {
        isValid: false,
        totalEvents: events.length,
        tamperedEventId: ev.id,
        details: `Broken cryptographic chain at event ${ev.id}: previousHash does not match predecessor.`,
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

export async function verify_audit_chain(events: AuditEvent[]): Promise<AuditChainVerificationResult> {
  return verifyAuditChain(events);
}

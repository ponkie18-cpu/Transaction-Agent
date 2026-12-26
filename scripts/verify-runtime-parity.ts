import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { calculateFinancials as serverCalculateFinancials } from '../src/server/pricing.ts';
import {
  GENESIS_PREVIOUS_HASH,
  calculate_offer_totals,
  check_settlement_boundary,
  computeOfferContentHash,
  customerAcceptOfferVersion,
  dispatchOfferVersion,
  ownerApproveOfferVersion,
  redact_pii_popia,
  sha256Hex,
  updateOrCreateOfferVersion,
  verify_audit_chain,
  verify_offer_version,
} from '../src/runtime/index.ts';
import { createApexEnergyDemoState } from '../src/fixtures/scenarios.ts';

async function main() {
  console.log('=== Transaction Trust Agent Runtime Parity Verification ===\n');

  // 0. Static check: zero Node built-in imports anywhere in src/runtime/
  const runtimeDir = path.resolve(process.cwd(), 'src/runtime');
  const runtimeFiles = fs.readdirSync(runtimeDir).filter((f) => f.endsWith('.ts'));
  const forbiddenImportRe =
    /from\s+['"](?:node:)?(?:fs|path|crypto|express|dotenv|child_process|http|https|os|stream|buffer|util)['"]/;
  for (const file of runtimeFiles) {
    const content = fs.readFileSync(path.join(runtimeDir, file), 'utf-8');
    assert.equal(
      forbiddenImportRe.test(content),
      false,
      `Forbidden Node built-in import found in src/runtime/${file}`
    );
  }
  console.log(`[PASS] Zero Node built-in imports across ${runtimeFiles.length} runtime files (${runtimeFiles.join(', ')})`);

  // 1. Exact integer-cent VAT / deposit / balance split parity
  const apexItems = [
    { id: 'li_1', name: '5kVA Hybrid Smart Solar Inverter', description: 'Inverter', quantity: 1, unitPriceCents: 1450000 },
    { id: 'li_2', name: '5.12kWh LiFePO4 Lithium Battery Storage', description: 'Battery', quantity: 1, unitPriceCents: 1850000 },
    { id: 'li_3', name: 'AC/DC Surge Protection & Sub-DB Box', description: 'Protection', quantity: 1, unitPriceCents: 320000 },
    { id: 'li_4', name: 'Master Electrician Certified Labour', description: 'Labour', quantity: 6, unitPriceCents: 65000 },
    { id: 'li_5', name: 'Electrical Certificate of Compliance (CoC)', description: 'CoC', quantity: 1, unitPriceCents: 180000 },
  ];
  const serverApex = serverCalculateFinancials(apexItems, 15, 50, 'ZAR');
  const runtimeApex = calculate_offer_totals({ lineItems: apexItems, vatRate: 15, depositPercentage: 50, currency: 'ZAR' });
  assert.equal(runtimeApex.subtotalCents, serverApex.subtotalCents);
  assert.equal(runtimeApex.vatCents, serverApex.vatCents);
  assert.equal(runtimeApex.totalCents, serverApex.totalCents);
  assert.equal(runtimeApex.depositCents, serverApex.depositCents);
  assert.equal(runtimeApex.balanceCents, serverApex.balanceCents);
  assert.equal(runtimeApex.depositCents + runtimeApex.balanceCents, runtimeApex.totalCents);

  // Odd-cent & fractional VAT parity
  const oddItems = [{ id: 'li_odd', name: 'Odd Cent Test', description: 'Odd', quantity: 1, unitPriceCents: 101 }];
  const serverOdd = serverCalculateFinancials(oddItems, 15, 50, 'ZAR');
  const runtimeOdd = calculate_offer_totals({ lineItems: oddItems, vatRate: 15, depositPercentage: 50, currency: 'ZAR' });
  assert.equal(runtimeOdd.vatCents, serverOdd.vatCents);
  assert.equal(runtimeOdd.totalCents, serverOdd.totalCents);
  assert.equal(runtimeOdd.depositCents, serverOdd.depositCents);
  assert.equal(runtimeOdd.balanceCents, serverOdd.balanceCents);
  assert.equal(runtimeOdd.depositCents + runtimeOdd.balanceCents, runtimeOdd.totalCents);
  console.log(
    `[PASS] Pricing parity: Apex subtotal=${runtimeApex.subtotalCents} vat=${runtimeApex.vatCents} total=${runtimeApex.totalCents} deposit=${runtimeApex.depositCents} balance=${runtimeApex.balanceCents}; Odd total=${runtimeOdd.totalCents} split=${runtimeOdd.depositCents}/${runtimeOdd.balanceCents}`
  );

  // 2. Superseded offer version rejection + digest verification
  const demo = await createApexEnergyDemoState();
  const v1 = demo.offerVersions[0];
  const nodeOfferHash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        scopeSummary: v1.scopeSummary,
        deliverables: v1.deliverables,
        exclusions: v1.exclusions,
        changeRequestTerms: v1.changeRequestTerms,
        paymentTerms: v1.paymentTerms,
        lineItems: v1.lineItems,
        subtotalCents: v1.subtotalCents,
        vatRate: v1.vatRate,
        vatCents: v1.vatCents,
        totalCents: v1.totalCents,
        depositPercentage: v1.depositPercentage,
        depositCents: v1.depositCents,
        balanceCents: v1.balanceCents,
        currency: v1.currency,
        finalPaymentTrigger: v1.finalPaymentTrigger,
        validUntil: v1.validUntil,
      })
    )
    .digest('hex');
  assert.equal(v1.contentHash, nodeOfferHash, 'Offer content hash must match Node SHA-256 exactly');

  const approved = await ownerApproveOfferVersion({
    transaction: demo.transaction,
    offerVersions: demo.offerVersions,
    offerVersionId: v1.id,
    auditEvents: demo.auditEvents,
  });
  const revised = await updateOrCreateOfferVersion({
    business: demo.business,
    transaction: approved.transaction,
    offerVersions: approved.offerVersions,
    auditEvents: approved.auditEvents,
    payload: {
      scopeSummary: 'Revised scope with extra surge kit',
      deliverables: v1.deliverables,
      exclusions: v1.exclusions,
      changeRequestTerms: v1.changeRequestTerms,
      paymentTerms: v1.paymentTerms,
      lineItems: [...v1.lineItems, { name: 'Extra Surge Kit', description: 'Add-on', quantity: 1, unitPriceCents: 100000 }],
    },
  });
  assert.equal(revised.isNewVersion, true);
  const supersededV1 = revised.offerVersions.find((o) => o.id === v1.id)!;
  assert.equal(supersededV1.status, 'SUPERSEDED');

  const checkOld = await verify_offer_version({
    offer: supersededV1,
    activeOfferVersionId: revised.transaction.currentOfferVersionId,
  });
  assert.equal(checkOld.isValid, false);
  assert.equal(checkOld.code, 'OFFER_SUPERSEDED');

  const checkTamperedV2 = await verify_offer_version({
    offer: { ...revised.offer, totalCents: revised.offer.totalCents - 100 },
    activeOfferVersionId: revised.transaction.currentOfferVersionId,
  });
  assert.equal(checkTamperedV2.isValid, false);
  assert.equal(checkTamperedV2.code, 'CONTENT_TAMPER_DETECTED');

  const approvedV2 = await ownerApproveOfferVersion({
    transaction: revised.transaction,
    offerVersions: revised.offerVersions,
    offerVersionId: revised.offer.id,
    auditEvents: revised.auditEvents,
  });
  const dispatchedV2 = await dispatchOfferVersion({
    transaction: approvedV2.transaction,
    customer: demo.customer,
    offerVersions: approvedV2.offerVersions,
    offerVersionId: revised.offer.id,
    messages: demo.messages,
    auditEvents: approvedV2.auditEvents,
  });
  const acceptedV2 = await customerAcceptOfferVersion({
    business: demo.business,
    customer: demo.customer,
    transaction: dispatchedV2.transaction,
    offerVersions: dispatchedV2.offerVersions,
    offerVersionId: revised.offer.id,
    acceptances: demo.acceptances,
    obligations: demo.obligations,
    auditEvents: dispatchedV2.auditEvents,
  });
  assert.equal(acceptedV2.obligations.length, 2);
  console.log('[PASS] Offer versioning: v1 superseded & rejected, tampered v2 rejected, active v2 accepted');

  // 3. Callback redirect / screenshot / buyer-approval / emulator non-settlement enforcement
  const depositObl = acceptedV2.obligations[0];
  for (const supportingType of [
    'SUPPORTING_REDIRECT',
    'SUPPORTING_MESSAGE',
    'SUPPORTING_SCREENSHOT',
    'SUPPORTING_BUYER_APPROVAL',
  ] as const) {
    const res = check_settlement_boundary({
      provider: 'PAYSTACK',
      evidenceType: supportingType,
      mode: 'REAL_PROVIDER_SANDBOX',
      providerReference: 'pstk_real_001',
      verifiedStatus: 'charge.success',
      verifiedAmountCents: depositObl.amountCents,
      verifiedCurrency: depositObl.currency,
      serverVerified: true,
      obligation: depositObl,
    });
    assert.equal(res.canSettle, false);
    assert.equal(res.resultingObligationStatus, 'UNPAID');
    assert.equal(res.classification, 'SUPPORTING_ONLY');
  }

  const emulatorRes = check_settlement_boundary({
    provider: 'PAYSTACK',
    evidenceType: 'SETTLEMENT_VERIFIED',
    mode: 'LOCAL_TEST_EMULATOR',
    providerReference: 'pstk_emu_001',
    checkoutUrl: 'https://checkout.paystack.com/emulator-checkout?ref=pstk_emu_001',
    verifiedStatus: 'charge.success',
    verifiedAmountCents: depositObl.amountCents,
    verifiedCurrency: depositObl.currency,
    serverVerified: true,
    obligation: depositObl,
  });
  assert.equal(emulatorRes.canSettle, false);
  assert.equal(emulatorRes.resultingObligationStatus, 'UNPAID');

  const validSandboxRes = check_settlement_boundary({
    provider: 'PAYSTACK',
    evidenceType: 'SETTLEMENT_VERIFIED',
    mode: 'REAL_PROVIDER_SANDBOX',
    providerReference: 'pstk_real_sandbox_001',
    checkoutUrl: 'https://checkout.paystack.com/real_session_xyz',
    verifiedStatus: 'charge.success',
    verifiedAmountCents: depositObl.amountCents,
    verifiedCurrency: depositObl.currency,
    serverVerified: true,
    obligation: depositObl,
  });
  assert.equal(validSandboxRes.canSettle, true);
  assert.equal(validSandboxRes.resultingObligationStatus, 'PAID');
  console.log('[PASS] Settlement boundary: redirects/screenshots/approvals/emulator blocked; verified REAL_PROVIDER_SANDBOX allowed');

  // 4. Web Crypto SHA-256 parity with Node crypto & tamper detection
  const testPayload = `${GENESIS_PREVIOUS_HASH}:2026-01-01T00:00:00.000Z:OWNER:TEST:detail`;
  const webDigest = await sha256Hex(testPayload);
  const nodeDigest = crypto.createHash('sha256').update(testPayload).digest('hex');
  assert.equal(webDigest, nodeDigest);

  const validChain = await verify_audit_chain(acceptedV2.auditEvents);
  assert.equal(validChain.isValid, true);

  const tamperedEvents = acceptedV2.auditEvents.map((ev, i) =>
    i === 1 ? { ...ev, detail: `${ev.detail} [TAMPERED]` } : ev
  );
  const tamperedChain = await verify_audit_chain(tamperedEvents);
  assert.equal(tamperedChain.isValid, false);
  assert.equal(tamperedChain.tamperedEventId, acceptedV2.auditEvents[1].id);
  console.log('[PASS] Audit chain: Web Crypto SHA-256 matches Node crypto; tamper detected cleanly');

  // 5. POPIA Section 24 redaction preserving financial totals & audit integrity
  const preTotalCents = acceptedV2.obligations.reduce((s, o) => s + o.amountCents, 0);
  const expectedToken = `REDACTED_${crypto.createHash('sha256').update(demo.customer.id).digest('hex').substring(0, 8)}`;

  const popiaRes = await redact_pii_popia({
    customerId: demo.customer.id,
    customers: [demo.customer],
    messages: dispatchedV2.messages,
    transactions: [acceptedV2.transaction],
    obligations: acceptedV2.obligations,
    privacyRequests: demo.privacyRequests,
    auditEvents: acceptedV2.auditEvents,
  });
  assert.equal(popiaRes.status, 'COMPLETED');
  assert.equal(popiaRes.pseudonymizedToken, expectedToken);
  assert.equal(popiaRes.customers[0].name, `[DE-IDENTIFIED ${expectedToken}]`);
  assert.equal(popiaRes.customers[0].phoneNumber, '+27000000000');
  assert.equal(popiaRes.customers[0].messagingConsent, false);
  assert.equal(popiaRes.customers[0].optOutReminders, true);
  assert.equal(popiaRes.preservedFinancialRecordsCount, 2);
  assert.equal(popiaRes.preservedTotalCents, preTotalCents);
  assert.equal(
    popiaRes.obligations.reduce((s, o) => s + o.amountCents, 0),
    preTotalCents
  );

  const postPopiaChain = await verify_audit_chain(popiaRes.auditEvents);
  assert.equal(postPopiaChain.isValid, true);
  console.log(
    `[PASS] POPIA Section 24: token=${popiaRes.pseudonymizedToken}, redacted=${popiaRes.redactedRecordsCount}, preserved=${popiaRes.preservedFinancialRecordsCount} obligations (${popiaRes.preservedTotalCents} cents), audit chain valid=${postPopiaChain.isValid}`
  );

  console.log('\nALL 5 PARITY CHECKS PASSED.');
}

main().catch((err) => {
  console.error('PARITY VERIFICATION FAILED:', err);
  process.exit(1);
});
